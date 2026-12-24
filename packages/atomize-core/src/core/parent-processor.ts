import { logger } from "../logger";
import type { EstimationDefaults } from "../platforms/interfaces/estimation-defaults.interface";
import type { GenerationPlatform } from "../platforms/interfaces/platform-capabilities";
import type { ParentEstimate, WorkItem } from "../platforms/interfaces/work-item.interface";
import type { TaskTemplate, TaskDefinition as TemplateTaskDefinition } from "../templates/schema";
import type { AtomizationOptions, ParentAtomizationResult } from "./atomizer";
import { type CalculatedTask, EstimationCalculator } from "./estimation-calculator";
import { type EstimationFieldMapping, resolveEstimationFieldMapping } from "./estimation-field-mapping";
import { type PlanDrift, planDriftOf } from "./plan-drift";
import { parseProvenanceMarker } from "./provenance";
import { type ExistingTaskMatch, matchExistingTasks } from "./resume-matcher";
import { TaskMaterializer } from "./task-materializer";

/**
 * Handles the per-Parent transformation: condition evaluation → estimation calculation →
 * task creation → dependency linking.
 *
 * Atomizer owns batching and concurrency; ParentProcessor owns what happens to one Parent Work Item.
 */
export class ParentProcessor {
  private readonly estimationCalculator = new EstimationCalculator();
  private readonly taskMaterializer: TaskMaterializer;
  private readonly estimationDefaults: EstimationDefaults | undefined;

  constructor(platform: GenerationPlatform) {
    this.taskMaterializer = new TaskMaterializer(platform);
    this.estimationDefaults = platform.getEstimationDefaults?.();
  }

  /**
   * What a Parent Work Item already skipped by excludeIfHasTasks says about its plan. `partlyCreated` is set
   * when some child Tasks match planned Tasks and some planned Tasks are missing; `planDrift` only on a dry run.
   */
  describeExcluded(
    parent: WorkItem,
    orderedTasks: TemplateTaskDefinition[],
    template: TaskTemplate,
    connectUserEmail: string,
    options: Pick<AtomizationOptions, "dryRun" | "forceNormalize" | "templateSource">,
  ): { partlyCreated?: { tasksExisting: number; tasksPlanned: number }; planDrift?: PlanDrift } {
    const plan = this.plan(parent, orderedTasks, template, connectUserEmail, options.forceNormalize);
    const planned = plan.calculatedTasks;
    const tasksExisting = planned.length - matchExistingTasks(planned, parent.children ?? []).missing.length;
    const planDrift = options.dryRun ? planDriftOf(parent, template, options.templateSource, plan, this.fieldMapping(template)) : undefined;
    return {
      ...(tasksExisting > 0 && tasksExisting < planned.length ? { partlyCreated: { tasksExisting, tasksPlanned: planned.length } } : {}),
      ...(planDrift ? { planDrift } : {}),
    };
  }

  private fieldMapping(template: TaskTemplate): EstimationFieldMapping | undefined {
    return this.estimationDefaults
      ? resolveEstimationFieldMapping(this.estimationDefaults, {
          source: template.estimation?.source,
          taskType: template.taskType,
          targetFields: template.estimation?.targetFields,
        })
      : undefined;
  }

  private plan(
    parent: WorkItem,
    orderedTasks: TemplateTaskDefinition[],
    template: TaskTemplate,
    connectUserEmail: string,
    forceNormalize?: boolean,
  ) {
    return this.estimationCalculator.estimate(parent, {
      tasks: orderedTasks,
      connectUserEmail,
      estimation: template.estimation,
      forceNormalize,
      fieldMapping: this.fieldMapping(template),
      taskEstimationRange: template.validation?.taskEstimationRange,
    });
  }

  async process(
    parent: WorkItem,
    orderedTasks: TemplateTaskDefinition[],
    template: TaskTemplate,
    connectUserEmail: string,
    options: Pick<AtomizationOptions, "dryRun" | "forceNormalize" | "dependencyConcurrency" | "signal" | "resume" | "templateSource"> & {
      /** The provenance marker written on every Task this Parent Work Item creates. */
      parentLinkComment?: string;
      onTaskCreated?: (task: WorkItem) => void;
      /** Receives the Tasks this Parent Work Item will create, just before creating them. */
      onPlanned?: (tasks: CalculatedTask[]) => void;
    },
    warnings: string[],
  ): Promise<ParentAtomizationResult> {
    logger.info(`Processing: ${parent.id} - ${parent.title}`);

    const fieldMapping = this.fieldMapping(template);
    const estimation = this.plan(parent, orderedTasks, template, connectUserEmail, options.forceNormalize);
    const { skippedTasks, unresolvedEstimate, defaultEstimateReason } = estimation;
    const match = options.resume ? matchExistingTasks(estimation.calculatedTasks, parent.children ?? []) : undefined;
    const calculatedTasks = match ? match.missing : estimation.calculatedTasks;
    if (match) {
      warnings.push(...unlinkedWarnings(parent.id, estimation.calculatedTasks, orderedTasks, match));
      const totals = fieldMapping ? resumeEstimateWarning(estimation.calculatedTasks, match, fieldMapping) : undefined;
      if (totals) warnings.push(`${parent.id}: ${totals}`);
    }
    const reported = {
      ...(fieldMapping?.unitLabel ? { estimateUnit: fieldMapping.unitLabel } : {}),
      ...withParentEstimate(estimation.parentEstimate),
    };
    const planDrift = options.dryRun ? planDriftOf(parent, template, options.templateSource, estimation, fieldMapping) : undefined;
    const drift = planDrift ? { planDrift: match ? { ...planDrift, ...coveredNotInPlan(match) } : planDrift } : {};

    logger.info(
      `Generated ${calculatedTasks.length} tasks, skipped ${skippedTasks.length} conditional tasks`,
    );

    if (unresolvedEstimate?.action === "skip") {
      const skipReason = `${unresolvedEstimate.reason}; Parent Work Item skipped (ifParentHasNoEstimation: skip)`;
      warnings.push(`${parent.id}: ${skipReason}`);
      return {
        parent,
        tasksCalculated: [],
        tasksCreated: [],
        tasksSkipped: [],
        success: true,
        unresolvedEstimate,
        ...reported,
        ...drift,
        skipReason,
      };
    }
    if (unresolvedEstimate?.action === "blank") {
      warnings.push(`${parent.id}: ${unresolvedEstimate.reason}; Task Estimates left blank`);
    }
    if (defaultEstimateReason) {
      warnings.push(`${parent.id}: ${defaultEstimateReason}; used defaultParentEstimation`);
    }

    for (const skipped of skippedTasks) {
      logger.debug(`  Skipped: "${skipped.templateTask.title}" - ${skipped.reason}`);
    }
    for (const warning of estimation.warnings) {
      logger.warn(warning);
      warnings.push(`${parent.id}: ${warning}`);
    }

    logger.debug("Estimation summary:", estimation.summary);

    let tasksCreated: WorkItem[] = [];
    let stoppedEarly = false;

    if (match && calculatedTasks.length === 0) {
      logger.info(`${parent.id}: every planned Task already exists; nothing to resume`);
    } else if (options.dryRun) {
      logger.info(`DRY RUN: Would create ${calculatedTasks.length} tasks`);
    } else {
      logger.info(`Creating ${calculatedTasks.length} tasks...`);
      options.onPlanned?.(calculatedTasks);
      tasksCreated = await this.taskMaterializer.materialize(
        parent.id,
        estimation.calculatedTasks,
        orderedTasks,
        {
          dependencyConcurrency: options.dependencyConcurrency,
          signal: options.signal,
          onTaskCreated: options.onTaskCreated,
          ...(options.parentLinkComment !== undefined ? { parentLinkComment: options.parentLinkComment } : {}),
          ...(match ? { existing: match.existing, unlinkable: match.ambiguous } : {}),
        },
      );
      logger.info(`Created ${tasksCreated.length} tasks`);
      stoppedEarly = options.signal?.aborted === true && tasksCreated.length < calculatedTasks.length;
      // Reported through the result's `stoppedEarly` and the report's `stopped`, not as a warning.
      if (stoppedEarly) logger.info(`${parent.id}: the run stopped after ${tasksCreated.length} of ${calculatedTasks.length} Tasks were created`);
    }

    return {
      parent,
      tasksCalculated: calculatedTasks,
      tasksCreated,
      tasksSkipped: skippedTasks,
      success: true,
      ...(match ? { resume: resumeSummary(estimation.calculatedTasks, match) } : {}),
      ...(stoppedEarly ? { stoppedEarly } : {}),
      ...(unresolvedEstimate ? { unresolvedEstimate } : {}),
      ...reported,
      ...drift,
      estimationSummary: estimation.summary,
    };
  }
}

/** The Atomize-created children a Resume lists as not in the plan, which Plan Drift already covers. */
function coveredNotInPlan(match: ExistingTaskMatch): Pick<PlanDrift, "coveredNotInPlan"> {
  const ids = match.notInPlan.filter((child) => parseProvenanceMarker(child.parentLinkComment)).map((child) => child.id);
  return ids.length > 0 ? { coveredNotInPlan: ids } : {};
}

/**
 * Compares the existing Tasks' estimates with what the plan gives the planned Tasks they stand for.
 * Resume doesn't rebalance, so a difference (the Parent Estimate or Template changed) is only reported.
 * Only matched Tasks where both sides have an estimate count.
 */
function resumeEstimateWarning(planned: CalculatedTask[], match: ExistingTaskMatch, fieldMapping: EstimationFieldMapping): string | undefined {
  let existingTotal = 0;
  let plannedTotal = 0;
  planned.forEach((task, index) => {
    const workItem = match.existing[index];
    const actual = workItem ? taskEstimate(workItem, fieldMapping.taskTarget.fields) : undefined;
    if (actual === undefined || task.estimation === undefined) return;
    existingTotal += actual;
    plannedTotal += task.estimation;
  });
  if (Math.abs(existingTotal - plannedTotal) < 0.005) return undefined;
  const unit = fieldMapping.unitLabel ? ` ${fieldMapping.unitLabel}` : "";
  return `the existing Tasks' estimates total ${round(existingTotal)}${unit}; the plan expects ${round(plannedTotal)}${unit} for them`;
}

function taskEstimate(workItem: WorkItem, fields: readonly string[]): number | undefined {
  for (const field of fields) {
    const value = workItem.customFields?.[field];
    if (typeof value === "number") return value;
  }
  return undefined;
}

const round = (value: number) => Math.round(value * 100) / 100;

function resumeSummary(planned: CalculatedTask[], match: ExistingTaskMatch): NonNullable<ParentAtomizationResult["resume"]> {
  const link = (workItem: WorkItem) => (workItem.url ? { url: workItem.url } : {});
  return {
    existing: planned.flatMap((task, index) => {
      const workItem = match.existing[index];
      return workItem ? [{ title: task.title, workItemId: workItem.id, ...link(workItem) }] : [];
    }),
    notInPlan: match.notInPlan.map((child) => ({ title: child.title, workItemId: child.id, ...link(child) })),
    complete: match.missing.length === 0,
  };
}

/** A warning for each dependency link resume can't make because the existing side's title is shared. */
function unlinkedWarnings(
  parentId: string,
  planned: CalculatedTask[],
  templateTasks: TemplateTaskDefinition[],
  match: ExistingTaskMatch,
): string[] {
  // dependsOn tasks are never repeated, so a Template task ID names at most one planned Task.
  const indexById = new Map(planned.flatMap((task, index) => (task.templateId ? [[task.templateId, index] as const] : [])));
  return templateTasks.flatMap((templateTask) => {
    const dependent = templateTask.id === undefined ? undefined : indexById.get(templateTask.id);
    if (dependent === undefined) return [];
    const dependentTitle = planned[dependent]?.title as string;
    return (templateTask.dependsOn ?? []).flatMap((depId) => {
      const predecessor = indexById.get(depId);
      if (predecessor === undefined) return [];
      // A link between two existing Tasks is left alone, so there is nothing to warn about.
      if (match.existing[dependent] && match.existing[predecessor]) return [];
      const predecessorTitle = planned[predecessor]?.title as string;
      const shared = match.ambiguous.has(predecessor) ? predecessorTitle : match.ambiguous.has(dependent) ? dependentTitle : undefined;
      if (shared === undefined) return [];
      const count = match.childrenTitled.get(shared) ?? 0;
      return shared === predecessorTitle
        ? [`${parentId}: ${count} child Tasks are titled "${shared}", so "${dependentTitle}" was not linked to it`]
        : [`${parentId}: ${count} child Tasks are titled "${shared}", so it was not linked to "${predecessorTitle}"`];
    });
  });
}

function withParentEstimate(estimate: ParentEstimate | undefined): { parentEstimate?: ParentEstimate } {
  return estimate === undefined ? {} : { parentEstimate: estimate };
}
