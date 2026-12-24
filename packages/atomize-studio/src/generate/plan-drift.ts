// What the Generate Area's Preview says about a Parent Work Item's Plan Drift, grouped by kind.
import type { GenerateDriftedTask, GeneratePlanDrift, GenerateResumePlan } from "./live";
import { formatEstimateAmount } from "./preview";

/** `task` is set for an entry about an existing child Task, so it can be opened. */
export type PlanDriftItem = { text: string; task?: GenerateDriftedTask };

export type PlanDriftView = {
  /** Nothing differs, and nothing was left uncompared. */
  upToDate: boolean;
  /** Tasks are missing, which a Resume creates. */
  canResume: boolean;
  groups: Array<{ heading: "Estimates" | "Revision" | "Missing" | "Not in plan"; items: PlanDriftItem[] }>;
  /** What was not compared, and why. */
  notes: string[];
};

const openable = ({ title, workItemId, url }: GenerateDriftedTask): GenerateDriftedTask => ({ title, workItemId, ...(url ? { url } : {}) });

export function planDriftView(drift: GeneratePlanDrift): PlanDriftView {
  const { estimateUnit, revision, unresolvedEstimate } = drift;
  const amount = (value: number) => formatEstimateAmount(value, estimateUnit);
  const groups: PlanDriftView["groups"] = [
    {
      heading: "Estimates",
      items: drift.estimate.map((entry) => ({
        text: `${entry.title}: ${entry.current === undefined ? "none" : amount(entry.current)} now, ${amount(entry.planned)} planned`,
        task: openable(entry),
      })),
    },
    {
      heading: "Revision",
      items: revision
        ? [{ text: `Tasks from ${revision.recorded.map((r) => r ?? "an unrecorded Revision").join(", ")}; the Template is at ${revision.current}` }]
        : [],
    },
    { heading: "Missing", items: drift.missing.map((task) => ({ text: task.title })) },
    { heading: "Not in plan", items: drift.notInPlan.map((task) => ({ text: task.title, task: openable(task) })) },
  ];
  const notes = [
    ...(unresolvedEstimate ? [`${unresolvedEstimate.reason}; ${unresolvedEstimate.action === "skip" ? "Tasks" : "estimates"} not compared`] : []),
    ...drift.otherTemplates.map((name) => `Made by ${name} (not compared)`),
  ];
  const shown = groups.filter((group) => group.items.length > 0);
  return { upToDate: shown.length === 0 && notes.length === 0, canResume: drift.missing.length > 0, groups: shown, notes };
}

/** A Resume's "not in the plan" children minus those Plan Drift already reports, leaving the hand-made ones. */
export function handMadeNotInPlan(resume: GenerateResumePlan | undefined, drift: GeneratePlanDrift | undefined): GenerateDriftedTask[] {
  const reported = new Set(drift?.notInPlan.map((task) => task.workItemId));
  return (resume?.notInPlan ?? []).filter((task) => !reported.has(task.workItemId));
}
