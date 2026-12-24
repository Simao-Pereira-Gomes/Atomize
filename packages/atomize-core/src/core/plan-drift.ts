import type { WorkItem } from "../platforms/interfaces/work-item.interface";
import type { TaskTemplate } from "../templates/schema";
import type { CalculatedTask } from "./estimation-calculator";
import {
  formatProvenanceMarker,
  type ProvenanceTemplate,
  parseProvenanceMarker,
  provenanceTemplateOf,
  type TemplateSource,
} from "./provenance";
import { matchExistingTasks } from "./resume-matcher";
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

/** The run's Template in the form a marker records it (ADR-0075 sanitises what it writes). */
function recordedForm(template: ProvenanceTemplate): ProvenanceTemplate {
  return parseProvenanceMarker(formatProvenanceMarker({ template, runId: "-" }))?.template ?? template;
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
): PlanDrift | undefined {
  const marked = (parent.children ?? []).flatMap((child) => {
    const provenance = parseProvenanceMarker(child.parentLinkComment);
    return provenance ? [{ child, provenance }] : [];
  });
  if (marked.length === 0) return undefined;

  const current = recordedForm(provenanceTemplateOf(templateSource, template.name));
  const own: WorkItem[] = [];
  const otherTemplates = new Set<string>();
  for (const { child, provenance } of marked) {
    if (sameTemplate(provenance.template, current)) own.push(child);
    else otherTemplates.add(describeTemplate(provenance.template));
  }

  const { unresolvedEstimate } = plan;
  const match = own.length > 0 && unresolvedEstimate?.action !== "skip" ? matchExistingTasks(plan.calculatedTasks, own) : undefined;
  return {
    estimate: [],
    missing: (match?.missing ?? []).map((task) => ({ title: task.title })),
    notInPlan: (match?.notInPlan ?? []).map(driftedTask),
    otherTemplates: [...otherTemplates],
    ...(unresolvedEstimate && own.length > 0 ? { unresolvedEstimate } : {}),
  };
}

function driftedTask(child: WorkItem): DriftedTask {
  return { title: child.title, workItemId: child.id, ...(child.url ? { url: child.url } : {}) };
}
