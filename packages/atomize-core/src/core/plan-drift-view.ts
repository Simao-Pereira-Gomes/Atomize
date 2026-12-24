/**
 * What every surface says about Plan Drift, grouped by kind; each renders it its own way. Imports types only,
 * so a browser bundle (Atomize Studio) can use it.
 */
import type { DriftedTask, PlanDrift } from "./plan-drift";

export const PLAN_DRIFT_HEADING = "Plan Drift";
export const NO_PLAN_DRIFT = "No Plan Drift";
export const SKIPPED_PLAN_DRIFT_NOTE = "Skipped by excludeIfHasTasks: their existing Tasks compared with today's plan";

export interface PlanDriftItem {
  title: string;
  /** Set for an entry about an existing child Task, so it can be opened. */
  task?: DriftedTask;
  detail?: string;
}

export interface PlanDriftView {
  /** Nothing differs, and nothing was left uncompared. */
  upToDate: boolean;
  /** Tasks are missing, which a Resume creates. */
  canResume: boolean;
  groups: Array<{ heading: "Estimates" | "Revision" | "Missing" | "Not in plan"; items: PlanDriftItem[] }>;
  /** What was not compared, and why. */
  notes: string[];
}

const openable = ({ title, workItemId, url }: DriftedTask): DriftedTask => ({ title, workItemId, ...(url ? { url } : {}) });

export function planDriftView(drift: PlanDrift, amount: (value: number, unit?: string) => string): PlanDriftView {
  const { estimateUnit, revision, unresolvedEstimate } = drift;
  const value = (estimate: number) => amount(estimate, estimateUnit);
  const groups: PlanDriftView["groups"] = [
    {
      heading: "Estimates",
      items: drift.estimate.map((entry) => ({
        title: entry.title,
        task: openable(entry),
        detail: `${entry.current === undefined ? "none" : value(entry.current)} now, ${value(entry.planned)} planned`,
      })),
    },
    {
      heading: "Revision",
      items: revision
        ? [{ title: `Tasks from ${revision.recorded.map((r) => r ?? "an unrecorded Revision").join(", ")}; the Template is at ${revision.current}` }]
        : [],
    },
    { heading: "Missing", items: drift.missing.map((task) => ({ title: task.title })) },
    { heading: "Not in plan", items: drift.notInPlan.map((task) => ({ title: task.title, task: openable(task) })) },
  ];
  const notes = [
    ...(unresolvedEstimate ? [`${unresolvedEstimate.reason}; ${unresolvedEstimate.action === "skip" ? "Tasks" : "estimates"} not compared`] : []),
    ...drift.otherTemplates.map((name) => `Made by ${name} (not compared)`),
  ];
  const shown = groups.filter((group) => group.items.length > 0);
  return { upToDate: shown.length === 0 && notes.length === 0, canResume: drift.missing.length > 0, groups: shown, notes };
}

export function planDriftCountLine(count: number): string {
  return `${count} ${count === 1 ? "Parent Work Item has" : "Parent Work Items have"} ${PLAN_DRIFT_HEADING}`;
}

/** A Resume's "not in the plan" children minus those its Plan Drift already covers. */
export function resumeTasksNotInPlan<T extends { workItemId: string }>(
  resume: { notInPlan: T[] } | undefined,
  drift: Pick<PlanDrift, "notInPlan" | "coveredNotInPlan"> | undefined,
): T[] {
  const covered = new Set([...(drift?.notInPlan.map((task) => task.workItemId) ?? []), ...(drift?.coveredNotInPlan ?? [])]);
  return (resume?.notInPlan ?? []).filter((task) => !covered.has(task.workItemId));
}
