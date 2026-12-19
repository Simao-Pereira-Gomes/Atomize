import { logger } from "../logger";
import type { FilterCriteria } from "../platforms/interfaces/filter.interface";
import type { GenerationPlatform } from "../platforms/interfaces/platform-capabilities";
import type { StoryEstimate, WorkItem } from "../platforms/interfaces/work-item.interface";
import type {
  TaskTemplate,
  TaskDefinition as TemplateTaskDefinition,
} from "../templates/schema";
import { applyTaskDefaults } from "../templates/task-defaults";
import { runWithConcurrency } from "../utils/concurrency";
import { GenerationTimeoutError, getErrorMessage } from "../utils/errors";
import { type RunTimings, type StoryOutcome, timePhase } from "../utils/run-timings";
import { differingTemplateWarnings } from "./resume-template";
import { formatProvenanceMarker, newRunId, type ProvenanceTemplate, type TemplateSource } from "./provenance";
import { DependencyResolver } from "./dependency-resolver.js";
import type { CalculatedTask } from "./estimation-calculator";
import { FilterEngine } from "./filter-engine";
import { StoryProcessor } from "./story-processor";

/**
 * Progress event types
 */
export type ProgressEventType =
  | "query_start"
  | "query_complete"
  | "story_start"
  | "story_complete"
  | "story_error"
  | "task_created";

/**
 * Progress event data
 */
export interface ProgressEvent {
  type: ProgressEventType;
  /** Current story index (0-based) */
  storyIndex?: number;
  /** Total number of stories */
  totalStories?: number;
  /** Number of stories completed so far */
  completedStories?: number;
  /** Current story being processed */
  story?: WorkItem;
  /** Number of tasks created so far */
  tasksCreated?: number;
  /** Error message if type is story_error */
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

  /** Maximum concurrent stories to process (default: DEFAULT_STORY_CONCURRENCY) */
  storyConcurrency?: number;

  /** Maximum concurrent dependency links to create (default: 5) */
  dependencyConcurrency?: number;

  /** Cap the number of work items processed (useful for testing) */
  limit?: number;

  /** Progress callback for reporting progress */
  onProgress?: ProgressCallback;

  /** Force normalisation of task estimations to 100% even when total exceeds 100% */
  forceNormalize?: boolean;

  /** Fetch these specific work item IDs directly, bypassing the template filter (excludeIfHasTasks still applies) */
  storyIds?: string[];

  /**
   * Resume each of `storyIds` as a Partly Created Story: create only the planned Tasks whose title
   * isn't already among the Story's child Tasks. Ignores excludeIfHasTasks for those Stories.
   */
  resume?: boolean;

  /** Cancels the run: no further Story or Task starts once aborted; requests already sent finish and created Tasks are kept (see ADR-0057). */
  signal?: AbortSignal;

  /**
   * How long the run may go without progress (a Story query, Story or Task finishing) before it is
   * given up as stuck: the run's signal is aborted, so no new Story or Task work starts, and `atomize`
   * resolves with what was done so far (`stopped.reason: "timedOut"`), or rejects with a
   * GenerationTimeoutError if it was still querying Stories. A run that keeps making progress never times out, however
   * long it takes. No deadline when omitted.
   */
  stallTimeoutMs?: number;

  /**
   * Where the Template came from, recorded on every Task the run creates. A Catalog ref, or a file;
   * omitted means a file, recorded by the Template's name.
   */
  templateSource?: TemplateSource;

  /** Records where the run spends its time (`generate --timings`): the Story query, Story processing, and each Story. */
  timings?: RunTimings;
}

/** What every Story in one run is processed with. */
interface StoryRun {
  orderedTasks: TemplateTaskDefinition[];
  template: TaskTemplate;
  connectUserEmail: string;
  options: AtomizationOptions;
  warnings: string[];
  /** The provenance marker for this run's Tasks; absent for a dry run. */
  parentLinkComment?: string;
}

/** A Story the run has started and not finished: what it plans to create and has created so far. */
interface InFlightStory {
  planned?: CalculatedTask[];
  created: WorkItem[];
}

/** What a run has done so far, kept outside it so a run given up on can still be reported. */
interface RunState {
  /** The Generation Run's id: made when a live run starts, never for a dry run. */
  runId?: string;
  startTime: number;
  queried: boolean;
  stories: WorkItem[];
  results: Array<StoryAtomizationResult | undefined>;
  inFlight: Map<number, InFlightStory>;
  started: Set<number>;
  errors: Array<{ storyId: string; error: string }>;
  warnings: string[];
  partlyCreated: AtomizationReport["partlyCreated"];
  /** Resume only: a note per Story whose Tasks record a different Template than the one named. Also in `warnings`. */
  templateWarnings: string[];
}

function newRunState(options: AtomizationOptions): RunState {
  return {
    ...(options.dryRun ? {} : { runId: newRunId() }),
    startTime: Date.now(),
    queried: false,
    stories: [],
    results: [],
    inFlight: new Map(),
    started: new Set(),
    errors: [],
    warnings: [],
    partlyCreated: [],
    templateWarnings: [],
  };
}

/** Which Stories a run covers: specific Story IDs, or the Template's filter. */
export type StoryScopeOptions = Pick<AtomizationOptions, "storyIds" | "limit" | "resume"> & {
  /** Keep Stories that already have Tasks (ignore excludeIfHasTasks), to pick Partly Created Stories to finish. */
  withTasks?: boolean;
};

/**
 * The stall deadline surfaces use for an interactive Generation Run. Longer than the longest wait
 * the Azure DevOps throttle makes before retrying (five minutes), so a throttled run isn't taken
 * for a stuck one.
 */
export const DEFAULT_GENERATION_STALL_TIMEOUT_MS = 6 * 60 * 1_000;

/**
 * How many Stories a Generation Run works on at once unless told otherwise. Azure DevOps creates each
 * Story's Tasks in one batch request, so this is how many requests are in flight; 10 was measured
 * fastest with no throttling (#337).
 */
export const DEFAULT_STORY_CONCURRENCY = 10;

/**
 * Result for a single story
 */
export interface StoryAtomizationResult {
  story: WorkItem;
  tasksCalculated: CalculatedTask[];
  tasksCreated: WorkItem[];
  tasksSkipped?: Array<{
    templateTask: TemplateTaskDefinition;
    reason: string;
  }>;
  success: boolean;
  error?: string;
  /** Present when the Story was skipped because its Story Estimate could not be resolved. */
  skipReason?: string;
  /**
   * Present when the Story was resumed: the planned Tasks a child Task already stands for (the rest
   * are `tasksCalculated`), the child Tasks no planned Task matched, and whether nothing was missing.
   */
  resume?: {
    /** `url` opens the Work Item, so the user can check it is the right Task. */
    existing: Array<{ title: string; workItemId: string; url?: string }>;
    notInPlan: Array<{ title: string; workItemId: string; url?: string }>;
    complete: boolean;
  };
  /** True when the run was cancelled or timed out before all of this Story's Tasks were created; those created are kept. */
  stoppedEarly?: boolean;
  /** Why the Story Estimate could not be resolved, and whether Task Estimates were left blank or the Story skipped. */
  unresolvedEstimate?: { action: "blank" | "skip"; reason: string };
  /** Unit of the Task Estimates when they go to the platform's default fields (e.g. "hours"); absent when the unit is unknown. */
  estimateUnit?: string;
  /** The raw Story Estimate as read through the effective source (e.g. "L" from an overridden size field); absent when the Story has none. */
  storyEstimate?: StoryEstimate;
  estimationSummary?: {
    storyEstimation: number;
    totalTaskEstimation: number;
    difference: number;
    percentageUsed: number;
  };
}

/**
 * Overall atomization report
 */
export interface AtomizationReport {
  /** Template used */
  templateName: string;

  /** Number of stories processed */
  storiesProcessed: number;

  /** Number of stories successfully atomized */
  storiesSuccess: number;

  /** Number of stories that failed */
  storiesFailed: number;

  /** Total tasks calculated */
  tasksCalculated: number;

  /** Total tasks created */
  tasksCreated: number;

  /** Total tasks skipped (conditional tasks not met) */
  tasksSkipped: number;

  /** Results for each story */
  results: StoryAtomizationResult[];

  /** Errors encountered */
  errors: Array<{ storyId: string; error: string }>;

  /** Warnings */
  warnings: string[];

  /**
   * Present when the run stopped before finishing: cancelled through `signal`, or given up after
   * `stallTimeoutMs` without progress. Stories it was working on are in `results` with `stoppedEarly`.
   */
  stopped?: {
    reason: "cancelled" | "timedOut";
    message: string;
    /** Stories the query matched that the run never started. */
    storiesNotStarted: string[];
  };

  /** Stories excludeIfHasTasks skipped that look partly created: some planned Tasks exist, some are missing. */
  partlyCreated: Array<{ storyId: string; title: string; tasksExisting: number; tasksPlanned: number }>;
  /**
   * Resume only: one note per Story whose Tasks record a different Template than the one named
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
 * Main orchestrator that generates tasks from user stories based on templates
 */
export class Atomizer {
  private readonly filterEngine = new FilterEngine();
  private readonly dependencyResolver = new DependencyResolver();
  private readonly storyProcessor: StoryProcessor;

  constructor(private readonly platform: GenerationPlatform) {
    this.storyProcessor = new StoryProcessor(platform);
  }

  /**
   * Atomize user stories into tasks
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
      // Stuck before any Story was found: there is nothing to report.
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
    const platformFilter = this.storyQuery(template, options, connectUserEmail);

    const onProgress = options.onProgress;

    // Query user stories
    logger.info("Querying user stories...");
    onProgress?.({ type: "query_start" });
    const excluded: WorkItem[] = [];
    const missing: number[] = [];
    const query = () =>
      this.platform.queryWorkItems(platformFilter, {
        onExcluded: (story) => excluded.push(story),
        onMissing: (ids) => missing.push(...ids),
      });
    const stories = await timePhase(options.timings, "storyQuery", query);
    state.stories = stories;
    state.queried = true;
    logger.info(`Found ${stories.length} stories`);
    onProgress?.({ type: "query_complete", totalStories: stories.length });

    if (stories.length === 0) {
      logger.warn("No stories found matching filter criteria");
    }

    const warnings = state.warnings;
    for (const id of missing) warnings.push(`${id}: Story not found, or not visible to this account; skipped`);
    if (options.resume) {
      state.templateWarnings = differingTemplateWarnings(stories, options.templateSource ?? { kind: "file" }, template.name);
      warnings.push(...state.templateWarnings);
    }

    // Resolve task dependencies once (same for all stories)
    const orderedTasks = this.dependencyResolver.resolveDependencies(
      applyTaskDefaults(template).tasks,
    );
    logger.debug(`Resolved ${orderedTasks.length} tasks in dependency order`);

    state.partlyCreated = excluded.flatMap((story) => {
      const partly = this.storyProcessor.partlyCreated(story, orderedTasks, template, connectUserEmail, options.forceNormalize);
      if (!partly) return [];
      warnings.push(
        `${story.id} skipped (excludeIfHasTasks): ${partly.tasksExisting} of ${partly.tasksPlanned} planned Tasks exist; resume it to create the rest`,
      );
      return [{ storyId: story.id, title: story.title, ...partly }];
    });

    const storyConcurrency = options.storyConcurrency ?? DEFAULT_STORY_CONCURRENCY;
    logger.info(
      `Processing ${stories.length} stories (concurrency: ${storyConcurrency})`,
    );
    options.timings?.setRun({
      template: template.name,
      dryRun: options.dryRun === true,
      storyConcurrency,
      taskConcurrency: this.platform.taskConcurrency ?? 5,
      dependencyConcurrency: options.dependencyConcurrency ?? 5,
      taskCreation: this.platform.createsTasksInBatch ? "batch" : "single",
      stories: stories.length,
    });

    const process = () =>
      this.processStories(
        stories,
        { orderedTasks, template, connectUserEmail, options, warnings, ...provenanceOf(template, options, state.runId) },
        storyConcurrency,
        state,
      );
    await timePhase(options.timings, "processStories", process);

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
   * The report for what `state` holds. A Story still in flight (the run stopped while it was
   * creating Tasks) is reported as stopped early with the Tasks it got so far.
   */
  private buildReport(
    template: TaskTemplate,
    options: AtomizationOptions,
    state: RunState,
    stopped?: { reason: "cancelled" | "timedOut"; message: string },
  ): AtomizationReport {
    const results = state.stories.flatMap((story, index): StoryAtomizationResult[] => {
      const finished = state.results[index];
      if (finished) return [finished];
      const inFlight = state.inFlight.get(index);
      if (!inFlight) return [];
      return [
        { story, tasksCalculated: inFlight.planned ?? [], tasksCreated: [...inFlight.created], success: true, stoppedEarly: true },
      ];
    });
    const sum = (count: (r: StoryAtomizationResult) => number) => results.reduce((total, r) => total + count(r), 0);
    const storiesNotStarted = state.stories.filter((_, index) => !state.started.has(index)).map((story) => story.id);

    return {
      templateName: template.name,
      storiesProcessed: state.stories.length,
      storiesSuccess: results.filter((r) => r.success).length,
      storiesFailed: results.filter((r) => !r.success).length,
      tasksCalculated: sum((r) => r.tasksCalculated.length),
      tasksCreated: sum((r) => r.tasksCreated.length),
      tasksSkipped: sum((r) => r.tasksSkipped?.length || 0),
      results,
      errors: [...state.errors],
      warnings: [...state.warnings],
      partlyCreated: state.partlyCreated,
      ...(state.templateWarnings.length > 0 ? { templateWarnings: [...state.templateWarnings] } : {}),
      ...(stopped ? { stopped: { ...stopped, storiesNotStarted } } : {}),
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
    logger.info(`Stories processed: ${report.storiesProcessed}`);
    logger.info(`Stories success:   ${report.storiesSuccess}`);
    logger.info(`Stories failed:    ${report.storiesFailed}`);
    logger.info(`Tasks calculated:  ${report.tasksCalculated}`);
    logger.info(`Tasks created:     ${report.tasksCreated}`);
    logger.info(`Tasks skipped:     ${report.tasksSkipped}`);
    logger.info(`Execution time:    ${report.executionTime}ms`);
    logger.info(`Mode:              ${report.dryRun ? "DRY RUN" : "LIVE"}`);
    logger.info("=".repeat(60));

    if (report.errors.length > 0) {
      logger.error(`\n${report.errors.length} error(s) encountered:`);
      for (const err of report.errors) logger.error(`  • ${err.storyId}: ${err.error}`);
    }

    if (report.warnings.length > 0) {
      logger.warn(`\n${report.warnings.length} warning(s):`);
      for (const warn of report.warnings) logger.warn(`  • ${warn}`);
    }
  }

  /**
   * Processes Stories through a concurrency pool: the next Story starts as soon as a slot frees
   * up. Stops starting Stories on the first failure (unless continueOnError) or once the signal is
   * aborted; Stories already started still finish.
   */
  private async processStories(
    stories: WorkItem[],
    run: StoryRun,
    concurrency: number,
    state: RunState,
  ): Promise<void> {
    const results = state.results;
    const errors = state.errors;
    let stopProcessing = false;
    let completedStories = 0;
    let totalTasksCreated = 0;
    const onProgress = run.options.onProgress;
    const signal = run.options.signal;
    const isCancelled = () => stopProcessing || signal?.aborted === true;
    const timings = run.options.timings;
    const readyAt = timings?.now();

    await runWithConcurrency(
      stories,
      concurrency,
      async (story, storyIndex) => {
        state.started.add(storyIndex);
        const timer = timings?.startStory(story.id, readyAt as number);
        const inFlight: InFlightStory = { created: [] };
        state.inFlight.set(storyIndex, inFlight);
        onProgress?.({ type: "story_start", storyIndex, totalStories: stories.length, story });

        const onTaskCreated = (task: WorkItem) => {
          inFlight.created.push(task);
          totalTasksCreated++;
          onProgress?.({
            type: "task_created",
            task,
            story,
            storyIndex,
            totalStories: stories.length,
            completedStories,
            tasksCreated: totalTasksCreated,
          });
        };

        try {
          const result = await this.storyProcessor.process(
            story,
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
          results[storyIndex] = result;
          state.inFlight.delete(storyIndex);
          completedStories++;
          timer?.end(outcomeOf(result));

          onProgress?.({
            type: "story_complete",
            storyIndex,
            totalStories: stories.length,
            completedStories,
            story,
            tasksCreated: totalTasksCreated,
          });
        } catch (error) {
          const failedResult = this.buildFailedResult(story, error);
          errors.push({ storyId: story.id, error: failedResult.error ?? "" });
          results[storyIndex] = failedResult;
          state.inFlight.delete(storyIndex);
          timer?.end("failed");

          completedStories++;
          onProgress?.({
            type: "story_error",
            storyIndex,
            totalStories: stories.length,
            completedStories,
            story,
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
    story: WorkItem,
    error: unknown,
  ): StoryAtomizationResult {
    const errorMessage = getErrorMessage(error);
    logger.error(`Error processing story ${story.id}: ${errorMessage}`);

    return {
      story,
      tasksCalculated: [],
      tasksCreated: [],
      success: false,
      error: errorMessage,
    };
  }

  /**
   * The Stories a run with these options would process: the given Story IDs, or the Template's
   * filter (validated, and capped by `limit`). The same step `atomize` starts with.
   */
  async queryStories(
    template: TaskTemplate,
    options: StoryScopeOptions = {},
  ): Promise<WorkItem[]> {
    const connectUserEmail = await this.platform.getConnectUserEmail();
    return await this.platform.queryWorkItems(this.storyQuery(template, options, connectUserEmail));
  }

  /** The Work Item type this Template's Tasks are created as, when the Template or platform names one. */
  private taskWorkItemTypes(template: TaskTemplate): { taskWorkItemTypes?: string[] } {
    const type = template.taskType ?? this.platform.getEstimationDefaults?.()?.taskWorkItemType;
    return type ? { taskWorkItemTypes: [type] } : {};
  }

  private storyQuery(
    template: TaskTemplate,
    options: StoryScopeOptions,
    connectUserEmail: string,
  ): FilterCriteria {
    const taskWorkItemTypes = this.taskWorkItemTypes(template);
    const hasStoryIds = options.storyIds !== undefined && options.storyIds.length > 0;
    if (options.resume) {
      if (!hasStoryIds) throw new Error("Resume needs specific Story IDs (--story)");
      logger.info(`Resuming ${options.storyIds?.length} specific work item(s) by ID`);
      return { workItemIds: options.storyIds, includeTaskChildren: true, ...taskWorkItemTypes };
    }
    if (hasStoryIds) {
      logger.info(`Fetching ${options.storyIds?.length} specific work item(s) by ID`);
      return {
        workItemIds: options.storyIds,
        excludeIfHasTasks: template.filter.excludeIfHasTasks,
        ...(template.filter.excludeIfHasTasks ? taskWorkItemTypes : {}),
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
    return platformFilter;
  }
}

/** How a processed Story ended, for its timings. */
function outcomeOf(result: StoryAtomizationResult): StoryOutcome {
  if (result.stoppedEarly) return "stopped";
  if (result.skipReason !== undefined) return "skipped";
  return result.success ? "success" : "failed";
}

/** The parent-link comment for a live run's Tasks: its provenance marker (ADR-0075). */
function provenanceOf(template: TaskTemplate, options: AtomizationOptions, runId: string | undefined): { parentLinkComment?: string } {
  if (!runId) return {};
  const source = options.templateSource;
  const provenanceTemplate: ProvenanceTemplate =
    source?.kind === "catalog" ? { kind: "catalog", ref: source.ref } : { kind: "file", name: template.name };
  return { parentLinkComment: formatProvenanceMarker({ template: provenanceTemplate, revision: template.version, runId }) };
}
