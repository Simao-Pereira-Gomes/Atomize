import type { WorkItem } from "../platforms/interfaces/work-item.interface";
import type { TaskTemplate } from "../templates/schema";
import type { CalculatedTask } from "./estimation-calculator";
import type { EstimationFieldMapping } from "./estimation-field-mapping";
import {
  formatProvenanceMarker,
  type ProvenanceTemplate,
  parseProvenanceMarker,
  provenanceTemplateOf,
  type TemplateSource,
} from "./provenance";
import { type ExistingTaskMatch, matchExistingTasks } from "./resume-matcher";
import { describeTemplate, sameTemplate } from "./resume-template";

/** A child Task a Plan Drift entry is about; `url` opens it. */
export interface DriftedTask {
  title: string;
  workItemId: string;
  url?: string;
}

/**
 * How a Parent Work Item's Atomize-created Tasks differ from the plan the Template would make for it today.
 * Report-only. Present with nothing in it means "no drift"; see {@link hasPlanDrift}.
 */
export interface PlanDrift {
  /** Matched Tasks whose planned estimate differs from today's plan. `current` is absent when the Task has none. */
  estimate: Array<DriftedTask & { current?: number; planned: number }>;
  /** Unit of the values in `estimate`; absent when unknown. */
  estimateUnit?: string;
  /** Present when Tasks came from another Revision. `recorded` lists those that differ; null is a Task recording none. */
  revision?: { current: string; recorded: Array<string | null> };
  /** Planned Tasks no child Task stands for; Resume creates them. */
  missing: Array<{ title: string }>;
  /** Atomize-created Tasks today's plan no longer has. */
  notInPlan: DriftedTask[];
  /** Other Templates ("template:x", `file "name"`) that made some of the Tasks; those are not compared. */
  otherTemplates: string[];
  /**
   * Present when the Parent Estimate could not be resolved. `blank`: estimates were not compared.
   * `skip`: there is no plan, so neither estimates nor `missing`/`notInPlan` were compared.
   */
  unresolvedEstimate?: { action: "blank" | "skip"; reason: string };
  /**
   * Resume dry runs only: IDs of the children in `resume.notInPlan` that Atomize created, which this Plan Drift
   * covers (compared, or named under `otherTemplates`). Absent when there are none.
   */
  coveredNotInPlan?: string[];
}

/** A Parent Work Item and its Plan Drift. */
export interface ParentPlanDrift {
  parentId: string;
  title: string;
  planDrift: PlanDrift;
}

/** Whether there is anything to act on. An Unresolvable Parent Estimate alone is not drift. */
export function hasPlanDrift(drift: PlanDrift): boolean {
  return (
    drift.estimate.length > 0 ||
    drift.revision !== undefined ||
    drift.missing.length > 0 ||
    drift.notInPlan.length > 0 ||
    drift.otherTemplates.length > 0
  );
}

/** The run's Template and Revision in the form a marker records it (ADR-0075 sanitises what it writes). */
function recordedForm(template: ProvenanceTemplate, revision: string | undefined): { template: ProvenanceTemplate; revision?: string } {
  return parseProvenanceMarker(formatProvenanceMarker({ template, revision, runId: "-" })) ?? { template, revision };
}

/**
 * The Plan Drift of `parent`, whose `children` must hold its child Tasks with their parent-link comments;
 * undefined when none of them carries a readable Atomize marker.
 */
export function planDriftOf(
  parent: WorkItem,
  template: TaskTemplate,
  templateSource: TemplateSource | undefined,
  plan: { calculatedTasks: CalculatedTask[]; unresolvedEstimate?: PlanDrift["unresolvedEstimate"] },
  /** Where a Task's planned estimate is read from; without it, estimates aren't compared. */
  fieldMapping?: EstimationFieldMapping,
): PlanDrift | undefined {
  const marked = (parent.children ?? []).flatMap((child) => {
    const provenance = parseProvenanceMarker(child.parentLinkComment);
    return provenance ? [{ child, provenance }] : [];
  });
  if (marked.length === 0) return undefined;

  const current = recordedForm(provenanceTemplateOf(templateSource, template.name), template.version);
  const own: WorkItem[] = [];
  const recordedRevisions = new Set<string | null>();
  const otherTemplates = new Set<string>();
  for (const { child, provenance } of marked) {
    if (sameTemplate(provenance.template, current.template)) {
      own.push(child);
      recordedRevisions.add(provenance.revision ?? null);
    } else otherTemplates.add(describeTemplate(provenance.template));
  }

  const { unresolvedEstimate } = plan;
  const planned = plan.calculatedTasks;
  const match = own.length > 0 && unresolvedEstimate?.action !== "skip" ? matchExistingTasks(planned, own) : undefined;
  // A title any other child covers (hand-made, or another Template's) isn't missing: Resume wouldn't create
  // it. This Template's children go first, so another child never takes the place of one of them.
  const others = (parent.children ?? []).filter((child) => !own.includes(child));
  const missing = match ? matchExistingTasks(planned, [...own, ...others]).missing : [];
  const estimate = match && !unresolvedEstimate && fieldMapping ? estimateDriftOf(planned, match, fieldMapping.plannedEstimateField) : [];
  const older = current.revision === undefined ? [] : [...recordedRevisions].filter((revision) => revision !== current.revision);

  return {
    estimate,
    ...(estimate.length > 0 && fieldMapping?.unitLabel ? { estimateUnit: fieldMapping.unitLabel } : {}),
    ...(current.revision !== undefined && older.length > 0 ? { revision: { current: current.revision, recorded: older } } : {}),
    missing: missing.map((task) => ({ title: task.title })),
    notInPlan: (match?.notInPlan ?? []).map(driftedTask),
    otherTemplates: [...otherTemplates],
    ...(unresolvedEstimate && own.length > 0 ? { unresolvedEstimate } : {}),
  };
}

/** The matched Tasks whose planned estimate differs from today's; ambiguous matches aren't compared. */
function estimateDriftOf(planned: CalculatedTask[], match: ExistingTaskMatch, field: string): PlanDrift["estimate"] {
  return planned.flatMap((task, index) => {
    const child = match.existing[index];
    if (!child || match.ambiguous.has(index) || task.estimation === undefined) return [];
    const current = estimateIn(child, field);
    if (current !== undefined && Math.abs(current - task.estimation) < 0.005) return [];
    return [{ ...driftedTask(child), ...(current === undefined ? {} : { current }), planned: task.estimation }];
  });
}

/** The number in the field, whose reference name Azure DevOps treats case-insensitively. */
function estimateIn(workItem: WorkItem, field: string): number | undefined {
  const wanted = field.toLowerCase();
  const value = Object.entries(workItem.customFields ?? {}).find(([name]) => name.toLowerCase() === wanted)?.[1];
  const number = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  return typeof number === "number" && Number.isFinite(number) ? number : undefined;
}

function driftedTask(child: WorkItem): DriftedTask {
  return { title: child.title, workItemId: child.id, ...(child.url ? { url: child.url } : {}) };
}
