import { logger } from "../logger";
import type { FilterCriteria } from "../platforms/interfaces/filter.interface";
import type { GenerationPlatform } from "../platforms/interfaces/platform-capabilities";
import type { ParentEstimate, WorkItem } from "../platforms/interfaces/work-item.interface";
import type {
  TaskTemplate,
  TaskDefinition as TemplateTaskDefinition,
} from "../templates/schema";
import { applyTaskDefaults } from "../templates/task-defaults";
import { runWithConcurrency } from "../utils/concurrency";
import { GenerationTimeoutError, getErrorMessage } from "../utils/errors";
import { type ParentOutcome, type RunTimings, timePhase } from "../utils/run-timings";
import { DependencyResolver } from "./dependency-resolver.js";
import type { CalculatedTask } from "./estimation-calculator";
import { FilterEngine } from "./filter-engine";
import { ParentProcessor } from "./parent-processor";
import { hasPlanDrift, type ParentPlanDrift, type PlanDrift } from "./plan-drift";
import { formatProvenanceMarker, newRunId, provenanceTemplateOf, type TemplateSource } from "./provenance";
import { differingTemplateWarnings } from "./resume-template";

/**
 * Progress event types
 */
export type ProgressEventType =
  | "query_start"
  | "query_complete"
  | "parent_start"
  | "parent_complete"
  | "parent_error"
  | "task_created";

/**
 * Progress event data
 */
export interface ProgressEvent {
  type: ProgressEventType;
  /** Current Parent Work Item index (0-based) */
  parentIndex?: number;
  /** Total number of Parent Work Items */
  totalParents?: number;
  /** Number of Parent Work Items completed so far */
  completedParents?: number;
  /** Current Parent Work Item being processed */
  parent?: WorkItem;
  /** Number of tasks created so far */
  tasksCreated?: number;
  /** Error message if type is parent_error */
  error?: string;
  /** The task that was just created (type: task_created) */
  task?: WorkItem;
  /** The Generation Run these events belong to; absent for a dry run. */
  runId?: string;
}

/**
 * Progress callback function
 */
export type ProgressCallback = (event: ProgressEvent) => void;

/**
 * Atomization options
 */
export interface AtomizationOptions {
  /** Dry run mode - don't actually create tasks */
  dryRun?: boolean;

  /** Project name override */
  project?: string;

  /** Stop on first error or continue */
  continueOnError?: boolean;

  /** Maximum concurrent Parent Work Items to process (default: DEFAULT_PARENT_CONCURRENCY) */
  parentConcurrency?: number;

  /** Maximum concurrent dependency links to create (default: 5) */
  dependencyConcurrency?: number;

  /** Cap the number of work items processed (useful for testing) */
  limit?: number;

  /** Progress callback for reporting progress */
  onProgress?: ProgressCallback;

  /** Force normalisation of task estimations to 100% even when total exceeds 100% */
  forceNormalize?: boolean;

  /** Fetch these specific work item IDs directly, bypassing the template filter (excludeIfHasTasks still applies) */
  parentIds?: string[];

  /**
   * Resume each of `parentIds` as a Partly Created Parent: create only the planned Tasks whose title
   * isn't already among the Parent's child Tasks. Ignores excludeIfHasTasks for those Parent Work Items.
   */
  resume?: boolean;

  /** Cancels the run: no further Parent Work Item or Task starts once aborted; requests already sent finish and created Tasks are kept (see ADR-0057). */
  signal?: AbortSignal;

  /**
   * How long the run may go without progress (a Parent query, Parent Work Item or Task finishing) before it is
   * given up as stuck: the run's signal is aborted, so no new Parent Work Item or Task work starts, and `atomize`
   * resolves with what was done so far (`stopped.reason: "timedOut"`), or rejects with a
   * GenerationTimeoutError if it was still querying Parent Work Items. A run that keeps making progress never times out, however
   * long it takes. No deadline when omitted.
   */
  stallTimeoutMs?: number;

  /**
   * Where the Template came from, recorded on every Task the run creates. A Catalog ref, or a file;
   * omitted means a file, recorded by the Template's name.
   */
  templateSource?: TemplateSource;

  /** Records where the run spends its time (`generate --timings`): the Parent query, Parent processing, and each Parent Work Item. */
  timings?: RunTimings;
}

/** What every Parent Work Item in one run is processed with. */
interface ParentRun {
  orderedTasks: TemplateTaskDefinition[];
  template: TaskTemplate;
  connectUserEmail: string;
  options: AtomizationOptions;
  warnings: string[];
  /** The provenance marker for this run's Tasks; absent for a dry run. */
  parentLinkComment?: string;
}

/** A Parent Work Item the run has started and not finished: what it plans to create and has created so far. */
interface InFlightParent {
  planned?: CalculatedTask[];
  created: WorkItem[];
}

/** What a run has done so far, kept outside it so a run given up on can still be reported. */
interface RunState {
  /** The Generation Run's id: made when a live run starts, never for a dry run. */
  runId?: string;
  startTime: number;
  queried: boolean;
  parents: WorkItem[];
  results: Array<ParentAtomizationResult | undefined>;
  inFlight: Map<number, InFlightParent>;
  started: Set<number>;
  errors: Array<{ parentId: string; error: string }>;
  warnings: string[];
  partlyCreated: AtomizationReport["partlyCreated"];
  skippedPlanDrift: NonNullable<AtomizationReport["skippedPlanDrift"]>;
  /** Resume only: a note per Parent whose Tasks record a different Template than the one named. Also in `warnings`. */
  templateWarnings: string[];
}

function newRunState(options: AtomizationOptions): RunState {
  return {
    ...(options.dryRun ? {} : { runId: newRunId() }),
    startTime: Date.now(),
    queried: false,
    parents: [],
    results: [],
    inFlight: new Map(),
    started: new Set(),
    errors: [],
    warnings: [],
    partlyCreated: [],
    skippedPlanDrift: [],
    templateWarnings: [],
  };
}

/** Which Parent Work Items a run covers: specific Parent IDs, or the Template's filter. */
export type ParentScopeOptions = Pick<AtomizationOptions, "parentIds" | "limit" | "resume"> & {
  /** Keep Parent Work Items that already have Tasks (ignore excludeIfHasTasks), to pick Partly Created Parents to finish. */
  withTasks?: boolean;
};

/**
 * The stall deadline surfaces use for an interactive Generation Run. Longer than the longest wait
 * the Azure DevOps throttle makes before retrying (five minutes), so a throttled run isn't taken
 * for a stuck one.
 */
export const DEFAULT_GENERATION_STALL_TIMEOUT_MS = 6 * 60 * 1_000;

/**
 * How many Parent Work Items a Generation Run works on at once unless told otherwise. Azure DevOps creates each
 * Parent's Tasks in one batch request, so this is how many requests are in flight; 10 was measured
 * fastest with no throttling (#337).
 */
export const DEFAULT_PARENT_CONCURRENCY = 10;

/**
 * The shape of the report and of the CLI's JSON stream. Raise it when a field is renamed, removed or
 * changes meaning (ADR-0082). Reports without it are version 1, which said "story" for Parent Work Item.
 */
export const REPORT_SCHEMA_VERSION = 2;

/**
 * Result for a single Parent Work Item
 */
export interface ParentAtomizationResult {
  parent: WorkItem;
  tasksCalculated: CalculatedTask[];
  tasksCreated: WorkItem[];
  tasksSkipped?: Array<{
    templateTask: TemplateTaskDefinition;
    reason: string;
  }>;
  success: boolean;
  error?: string;
  /** Present when the Parent Work Item was skipped because its Parent Estimate could not be resolved. */
  skipReason?: string;
  /**
   * Present when the Parent Work Item was resumed: the planned Tasks a child Task already stands for (the rest
   * are `tasksCalculated`), the child Tasks no planned Task matched, and whether nothing was missing.
   */
  resume?: {
    /** `url` opens the Work Item, so the user can check it is the right Task. */
    existing: Array<{ title: string; workItemId: string; url?: string }>;
    notInPlan: Array<{ title: string; workItemId: string; url?: string }>;
    complete: boolean;
  };
  /** True when the run was cancelled or timed out before all of this Parent's Tasks were created; those created are kept. */
  stoppedEarly?: boolean;
  /**
   * Dry runs only: how the Parent's Atomize-created Tasks differ from today's plan. Absent when it has
   * none; present and empty means no drift.
   */
  planDrift?: PlanDrift;
  /** Why the Parent Estimate could not be resolved, and whether Task Estimates were left blank or the Parent Work Item skipped. */
  unresolvedEstimate?: { action: "blank" | "skip"; reason: string };
  /** Unit of the Task Estimates when they go to the platform's default fields (e.g. "hours"); absent when the unit is unknown. */
  estimateUnit?: string;
  /** The raw Parent Estimate as read through the effective source (e.g. "L" from an overridden size field); absent when the Parent Work Item has none. */
  parentEstimate?: ParentEstimate;
  estimationSummary?: {
    parentEstimation: number;
    totalTaskEstimation: number;
    difference: number;
    percentageUsed: number;
  };
}

/**
 * Overall atomization report
 */
export interface AtomizationReport {
  /** {@link REPORT_SCHEMA_VERSION} */
  schemaVersion: number;

  /** Template used */
  templateName: string;

  /** Number of parents processed */
  parentsProcessed: number;

  /** Number of Parent Work Items successfully atomized */
  parentsSuccess: number;

  /** Number of Parent Work Items that failed */
  parentsFailed: number;

  /** Total tasks calculated */
  tasksCalculated: number;

  /** Total tasks created */
  tasksCreated: number;

  /** Total tasks skipped (conditional tasks not met) */
  tasksSkipped: number;

  /** Results for each Parent Work Item */
  results: ParentAtomizationResult[];

  /** Errors encountered */
  errors: Array<{ parentId: string; error: string }>;

  /** Warnings */
  warnings: string[];

  /**
   * Present when the run stopped before finishing: cancelled through `signal`, or given up after
   * `stallTimeoutMs` without progress. Parent Work Items it was working on are in `results` with `stoppedEarly`.
   */
  stopped?: {
    reason: "cancelled" | "timedOut";
    message: string;
    /** Parent Work Items the query matched that the run never started. */
    parentsNotStarted: string[];
  };

  /** Parent Work Items excludeIfHasTasks skipped that look partly created: some planned Tasks exist, some are missing. */
  partlyCreated: Array<{ parentId: string; title: string; tasksExisting: number; tasksPlanned: number }>;
  /**
   * Dry runs only: the Plan Drift of Parent Work Items excludeIfHasTasks skipped (they have no entry in
   * `results`) that have Atomize-created Tasks. Absent when there are none.
   */
  skippedPlanDrift?: ParentPlanDrift[];
  /**
   * Dry runs only: how many matched Parent Work Items, skipped ones included, have any Plan Drift.
   */
  parentsWithDrift?: number;
  /**
   * Resume only: one note per Parent whose Tasks record a different Template than the one named
   * (also in `warnings`). Absent when there are none.
   */
  templateWarnings?: string[];

  /** Execution time in ms */
  executionTime: number;

  /** Dry run mode */
  dryRun: boolean;

  /** The Generation Run's id, written on every Task it created; absent for a dry run. */
  runId?: string;
}

/**
 * Atomizer
 * Main orchestrator that generates tasks from Work Items based on templates
 */
export class Atomizer {
  private readonly filterEngine = new FilterEngine();
  private readonly dependencyResolver = new DependencyResolver();
  private readonly parentProcessor: ParentProcessor;

  constructor(private readonly platform: GenerationPlatform) {
    this.parentProcessor = new ParentProcessor(platform);
  }

  /**
   * Atomize Work Items into tasks
   */
  async atomize(
    template: TaskTemplate,
    options: AtomizationOptions = {},
  ): Promise<AtomizationReport> {
    const { stallTimeoutMs } = options;
    if (stallTimeoutMs === undefined) return await this.run(template, options, newRunState(options));

    const deadline = new AbortController();
    const signal = options.signal ? AbortSignal.any([options.signal, deadline.signal]) : deadline.signal;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let rejectStalled: (error: Error) => void = () => undefined;
    const stalled = new Promise<never>((_, reject) => {
      rejectStalled = reject;
    });
    // Every progress event pushes the deadline back, so only a run that has stopped moving times out.
    const restartDeadline = () => {
      if (deadline.signal.aborted) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        deadline.abort();
        rejectStalled(new GenerationTimeoutError(stallTimeoutMs));
      }, stallTimeoutMs);
    };
    const onProgress = (event: ProgressEvent) => {
      restartDeadline();
      options.onProgress?.(event);
    };

    restartDeadline();
    const state = newRunState(options);
    const run = this.run(template, { ...options, signal, onProgress }, state);
    // A run still winding down after the deadline settles later; its outcome is no longer reported.
    run.catch(() => undefined);
    try {
      return await Promise.race([run, stalled]);
    } catch (error) {
      // Stuck before any Parent Work Item was found: there is nothing to report.
      if (!(error instanceof GenerationTimeoutError) || !state.queried) throw error;
      return this.buildReport(template, options, state, { reason: "timedOut", message: error.message });
    } finally {
      clearTimeout(timer);
    }
  }

  private async run(
    template: TaskTemplate,
    options: AtomizationOptions,
    state: RunState,
  ): Promise<AtomizationReport> {
    const { runId } = state;
    if (runId && options.onProgress) {
      const forward = options.onProgress;
      options = { ...options, onProgress: (event) => forward({ ...event, runId }) };
    }
    logger.info("Starting atomization process...");
    logger.info(`Template: ${template.name}`);
    logger.info(`Dry run: ${options.dryRun ? "Yes" : "No"}`);

    const connectUserEmail = await this.platform.getConnectUserEmail();
    const platformFilter = this.parentQuery(template, options, connectUserEmail, options.dryRun === true);

    const onProgress = options.onProgress;

    // Query Work Items
    logger.info("Querying Work Items...");
    onProgress?.({ type: "query_start" });
    const excluded: WorkItem[] = [];
    const missing: number[] = [];
    const query = () =>
      this.platform.queryWorkItems(platformFilter, {
        onExcluded: (parent) => excluded.push(parent),
        onMissing: (ids) => missing.push(...ids),
      });
    const parents = await timePhase(options.timings, "parentQuery", query);
    state.parents = parents;
    state.queried = true;
    logger.info(`Found ${parents.length} Parent Work Items`);
    onProgress?.({ type: "query_complete", totalParents: parents.length });

    if (parents.length === 0) {
      logger.warn("No Parent Work Items found matching filter criteria");
    }

    const warnings = state.warnings;
    for (const id of missing) warnings.push(`${id}: Parent Work Item not found, or not visible to this account; skipped`);
    if (options.resume) {
      state.templateWarnings = differingTemplateWarnings(parents, options.templateSource ?? { kind: "file" }, template.name);
      warnings.push(...state.templateWarnings);
    }

    // Resolve task dependencies once (same for all Parent Work Items)
    const orderedTasks = this.dependencyResolver.resolveDependencies(
      applyTaskDefaults(template).tasks,
    );
    logger.debug(`Resolved ${orderedTasks.length} tasks in dependency order`);

    for (const parent of excluded) {
      try {
        const { partlyCreated: partly, planDrift } = this.parentProcessor.describeExcluded(parent, orderedTasks, template, connectUserEmail, options);
        // --limit bounds how many skipped Parents' Plan Drift is reported; partlyCreated is not bounded by it.
        if (planDrift && state.skippedPlanDrift.length < (platformFilter.limit || Number.POSITIVE_INFINITY)) {
          state.skippedPlanDrift.push({ parentId: parent.id, title: parent.title, planDrift });
        }
        if (!partly) continue;
        warnings.push(
          `${parent.id} skipped (excludeIfHasTasks): ${partly.tasksExisting} of ${partly.tasksPlanned} planned Tasks exist; resume it to create the rest`,
        );
        state.partlyCreated.push({ parentId: parent.id, title: parent.title, ...partly });
      } catch (error) {
        // The Parent Work Item is skipped either way, so failing to plan it must not fail the run.
        warnings.push(`${parent.id} skipped (excludeIfHasTasks): its Tasks could not be compared with the plan: ${getErrorMessage(error)}`);
      }
    }

    const parentConcurrency = options.parentConcurrency ?? DEFAULT_PARENT_CONCURRENCY;
    logger.info(
      `Processing ${parents.length} Parent Work Items (concurrency: ${parentConcurrency})`,
    );
    options.timings?.setRun({
      template: template.name,
      dryRun: options.dryRun === true,
      parentConcurrency,
      taskConcurrency: this.platform.taskConcurrency ?? 5,
      dependencyConcurrency: options.dependencyConcurrency ?? 5,
      taskCreation: this.platform.createsTasksInBatch ? "batch" : "single",
      parents: parents.length,
    });

    const process = () =>
      this.processParents(
        parents,
        { orderedTasks, template, connectUserEmail, options, warnings, ...provenanceOf(template, options, state.runId) },
        parentConcurrency,
        state,
      );
    await timePhase(options.timings, "processParents", process);

    const report = this.buildReport(
      template,
      options,
      state,
      options.signal?.aborted ? { reason: "cancelled", message: "The run was cancelled." } : undefined,
    );
    this.logReport(report);
    return report;
  }

  /**
   * The report for what `state` holds. A Parent Work Item still in flight (the run stopped while it was
   * creating Tasks) is reported as stopped early with the Tasks it got so far.
   */
  private buildReport(
    template: TaskTemplate,
    options: AtomizationOptions,
    state: RunState,
    stopped?: { reason: "cancelled" | "timedOut"; message: string },
  ): AtomizationReport {
    const results = state.parents.flatMap((parent, index): ParentAtomizationResult[] => {
      const finished = state.results[index];
      if (finished) return [finished];
      const inFlight = state.inFlight.get(index);
      if (!inFlight) return [];
      return [
        { parent, tasksCalculated: inFlight.planned ?? [], tasksCreated: [...inFlight.created], success: true, stoppedEarly: true },
      ];
    });
    const sum = (count: (r: ParentAtomizationResult) => number) => results.reduce((total, r) => total + count(r), 0);
    // Without excludeIfHasTasks, a dry run reads child Tasks only for Plan Drift: keep them off the report's
    // Parents, so its shape doesn't change.
    const childrenReadForDrift = options.dryRun && !options.resume && !template.filter.excludeIfHasTasks;
    const reported = childrenReadForDrift ? results.map((r) => ({ ...r, parent: withoutChildren(r.parent) })) : results;
    const parentsNotStarted = state.parents.filter((_, index) => !state.started.has(index)).map((parent) => parent.id);

    return {
      schemaVersion: REPORT_SCHEMA_VERSION,
      templateName: template.name,
      parentsProcessed: state.parents.length,
      parentsSuccess: results.filter((r) => r.success).length,
      parentsFailed: results.filter((r) => !r.success).length,
      tasksCalculated: sum((r) => r.tasksCalculated.length),
      tasksCreated: sum((r) => r.tasksCreated.length),
      tasksSkipped: sum((r) => r.tasksSkipped?.length || 0),
      results: reported,
      errors: [...state.errors],
      warnings: [...state.warnings],
      partlyCreated: state.partlyCreated,
      ...(state.skippedPlanDrift.length > 0 ? { skippedPlanDrift: state.skippedPlanDrift } : {}),
      ...(options.dryRun ? { parentsWithDrift: countDrifted([...results, ...state.skippedPlanDrift]) } : {}),
      ...(state.templateWarnings.length > 0 ? { templateWarnings: [...state.templateWarnings] } : {}),
      ...(stopped ? { stopped: { ...stopped, parentsNotStarted } } : {}),
      executionTime: Date.now() - state.startTime,
      dryRun: options.dryRun || false,
      ...(state.runId ? { runId: state.runId } : {}),
    };
  }

  private logReport(report: AtomizationReport): void {
    logger.info(`\n${"=".repeat(60)}`);
    logger.info("ATOMIZATION COMPLETE");
    logger.info("=".repeat(60));
    logger.info(`Template:          ${report.templateName}`);
    logger.info(`Parents processed: ${report.parentsProcessed}`);
    logger.info(`Parents success:   ${report.parentsSuccess}`);
    logger.info(`Parents failed:    ${report.parentsFailed}`);
    logger.info(`Tasks calculated:  ${report.tasksCalculated}`);
    logger.info(`Tasks created:     ${report.tasksCreated}`);
    logger.info(`Tasks skipped:     ${report.tasksSkipped}`);
    logger.info(`Execution time:    ${report.executionTime}ms`);
    logger.info(`Mode:              ${report.dryRun ? "DRY RUN" : "LIVE"}`);
    logger.info("=".repeat(60));

    if (report.errors.length > 0) {
      logger.error(`\n${report.errors.length} error(s) encountered:`);
      for (const err of report.errors) logger.error(`  • ${err.parentId}: ${err.error}`);
    }

    if (report.warnings.length > 0) {
      logger.warn(`\n${report.warnings.length} warning(s):`);
      for (const warn of report.warnings) logger.warn(`  • ${warn}`);
    }
  }

  /**
   * Processes Parent Work Items through a concurrency pool: the next Parent Work Item starts as soon as a slot frees
   * up. Stops starting Parent Work Items on the first failure (unless continueOnError) or once the signal is
   * aborted; Parent Work Items already started still finish.
   */
  private async processParents(
    parents: WorkItem[],
    run: ParentRun,
    concurrency: number,
    state: RunState,
  ): Promise<void> {
    const results = state.results;
    const errors = state.errors;
    let stopProcessing = false;
    let completedParents = 0;
    let totalTasksCreated = 0;
    const onProgress = run.options.onProgress;
    const signal = run.options.signal;
    const isCancelled = () => stopProcessing || signal?.aborted === true;
    const timings = run.options.timings;
    const readyAt = timings?.now();

    await runWithConcurrency(
      parents,
      concurrency,
      async (parent, parentIndex) => {
        state.started.add(parentIndex);
        const timer = timings?.startParent(parent.id, readyAt as number);
        const inFlight: InFlightParent = { created: [] };
        state.inFlight.set(parentIndex, inFlight);
        onProgress?.({ type: "parent_start", parentIndex, totalParents: parents.length, parent });

        const onTaskCreated = (task: WorkItem) => {
          inFlight.created.push(task);
          totalTasksCreated++;
          onProgress?.({
            type: "task_created",
            task,
            parent,
            parentIndex,
            totalParents: parents.length,
            completedParents,
            tasksCreated: totalTasksCreated,
          });
        };

        try {
          const result = await this.parentProcessor.process(
            parent,
            run.orderedTasks,
            run.template,
            run.connectUserEmail,
            {
              ...run.options,
              ...(run.parentLinkComment !== undefined ? { parentLinkComment: run.parentLinkComment } : {}),
              onTaskCreated,
              onPlanned: (planned) => {
                inFlight.planned = planned;
                timer?.planned();
              },
            },
            run.warnings,
          );
          results[parentIndex] = result;
          state.inFlight.delete(parentIndex);
          completedParents++;
          timer?.end(outcomeOf(result));

          onProgress?.({
            type: "parent_complete",
            parentIndex,
            totalParents: parents.length,
            completedParents,
            parent,
            tasksCreated: totalTasksCreated,
          });
        } catch (error) {
          const failedResult = this.buildFailedResult(parent, error);
          errors.push({ parentId: parent.id, error: failedResult.error ?? "" });
          results[parentIndex] = failedResult;
          state.inFlight.delete(parentIndex);
          timer?.end("failed");

          completedParents++;
          onProgress?.({
            type: "parent_error",
            parentIndex,
            totalParents: parents.length,
            completedParents,
            parent,
            error: failedResult.error,
          });

          if (!run.options.continueOnError) {
            logger.error("Stopping on first error (continueOnError=false)");
            stopProcessing = true;
          }
        }
      },
      { shouldStop: isCancelled },
    );
  }

  private buildFailedResult(
    parent: WorkItem,
    error: unknown,
  ): ParentAtomizationResult {
    const errorMessage = getErrorMessage(error);
    logger.error(`Error processing Parent Work Item ${parent.id}: ${errorMessage}`);

    return {
      parent,
      tasksCalculated: [],
      tasksCreated: [],
      success: false,
      error: errorMessage,
    };
  }

  /**
   * The Parent Work Items a run with these options would process: the given Parent IDs, or the Template's
   * filter (validated, and capped by `limit`). The same step `atomize` starts with.
   */
  async queryParents(
    template: TaskTemplate,
    options: ParentScopeOptions = {},
  ): Promise<WorkItem[]> {
    const connectUserEmail = await this.platform.getConnectUserEmail();
    return await this.platform.queryWorkItems(this.parentQuery(template, options, connectUserEmail));
  }

  /** The Work Item type this Template's Tasks are created as, when the Template or platform names one. */
  private taskWorkItemTypes(template: TaskTemplate): { taskWorkItemTypes?: string[] } {
    const type = template.taskType ?? this.platform.getEstimationDefaults?.()?.taskWorkItemType;
    return type ? { taskWorkItemTypes: [type] } : {};
  }

  private parentQuery(
    template: TaskTemplate,
    options: ParentScopeOptions,
    connectUserEmail: string,
    /** A dry run reads every Parent's child Tasks and their parent-link comments, for Plan Drift. */
    withPlanDrift = false,
  ): FilterCriteria {
    const taskWorkItemTypes = this.taskWorkItemTypes(template);
    const hasParentIds = options.parentIds !== undefined && options.parentIds.length > 0;
    if (options.resume) {
      if (!hasParentIds) throw new Error("Resume needs specific Parent IDs (--parent)");
      logger.info(`Resuming ${options.parentIds?.length} specific work item(s) by ID`);
      return { workItemIds: options.parentIds, includeTaskChildren: true, ...taskWorkItemTypes };
    }
    // Under excludeIfHasTasks the child count is the Task count, with or without Plan Drift.
    const drift = withPlanDrift
      ? { includeTaskChildren: true, ...taskWorkItemTypes, ...(template.filter.excludeIfHasTasks ? {} : { keepChildCount: true }) }
      : {};
    if (hasParentIds) {
      logger.info(`Fetching ${options.parentIds?.length} specific work item(s) by ID`);
      return {
        workItemIds: options.parentIds,
        excludeIfHasTasks: template.filter.excludeIfHasTasks,
        ...(template.filter.excludeIfHasTasks ? taskWorkItemTypes : {}),
        ...drift,
      };
    }

    const filterValidation = this.filterEngine.validateFilter(template.filter);
    if (!filterValidation.valid) {
      throw new Error(`Invalid filter: ${filterValidation.errors.join(", ")}`);
    }
    const platformFilter = this.filterEngine.convertFilter(template.filter, connectUserEmail);
    if (options.withTasks) delete platformFilter.excludeIfHasTasks;
    if (options.limit !== undefined) platformFilter.limit = options.limit;
    if (platformFilter.excludeIfHasTasks) Object.assign(platformFilter, taskWorkItemTypes);
    return Object.assign(platformFilter, drift);
  }
}

function withoutChildren({ children, ...parent }: WorkItem): WorkItem {
  return parent;
}

function countDrifted(entries: Array<{ planDrift?: PlanDrift }>): number {
  return entries.filter((entry) => entry.planDrift && hasPlanDrift(entry.planDrift)).length;
}

/** How a processed Parent Work Item ended, for its timings. */
function outcomeOf(result: ParentAtomizationResult): ParentOutcome {
  if (result.stoppedEarly) return "stopped";
  if (result.skipReason !== undefined) return "skipped";
  return result.success ? "success" : "failed";
}

/** The parent-link comment for a live run's Tasks: its provenance marker (ADR-0075). */
function provenanceOf(template: TaskTemplate, options: AtomizationOptions, runId: string | undefined): { parentLinkComment?: string } {
  if (!runId) return {};
  const provenanceTemplate = provenanceTemplateOf(options.templateSource, template.name);
  return { parentLinkComment: formatProvenanceMarker({ template: provenanceTemplate, revision: template.version, runId }) };
}
