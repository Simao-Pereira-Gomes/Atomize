// Undo a Generation Run (CONTEXT.md, "Undo"): the pure side of the Generate Area's Undo flow, so
// the screens stay thin. Wire shapes come from the shared sidecar contract.
import type { KeptReasonWire, UndoPlanWire, UndoResultWire, UndoRunSummaryWire } from "@sppg2001/atomize-sidecar/contract";

export type { KeptReasonWire, KeptTaskWire, UndoPlanWire, UndoResultWire, UndoRunSummaryWire, UndoTaskWire } from "@sppg2001/atomize-sidecar/contract";

/** "1 Task", "2 Tasks". */
export const taskCount = (count: number): string => `${count} ${count === 1 ? "Task" : "Tasks"}`;

/** Where a run's Template came from, as a person would name it. */
export function describeRunTemplate(template: UndoRunSummaryWire["template"]): string {
  return template.kind === "catalog" ? template.ref : `${template.name} (file)`;
}

/** Why Undo keeps a Task (ADR-0076): someone changed it after the run, or someone else created it. */
export function describeKeptReason(reason: KeptReasonWire): string {
  if (reason.kind === "changed") return `Changed by ${reason.by} on ${formatWhen(reason.at)}`;
  if (reason.kind === "not-previewed") return "Not in the preview you confirmed";
  return `Created by ${reason.createdBy}, not you`;
}

/** A date-time for a list row; the raw text when it isn't a date. */
export function formatWhen(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** How far back Recent Generation Runs looks: the default 30 days first, then further back on request. */
export const LOOKBACK_STEPS = [
  { days: 30, label: "last 30 days" },
  { days: 90, label: "last 3 months" },
  { days: 365, label: "last year" },
] as const;

/** The `since` to send for a step: none for the default window, which the sidecar already applies. */
export function lookbackSince(step: number, now: Date = new Date()): string | undefined {
  const entry = LOOKBACK_STEPS[step];
  return step === 0 || !entry ? undefined : new Date(now.getTime() - entry.days * DAY_MS).toISOString();
}

/** The next step further back, or undefined at the furthest. */
export const nextLookbackStep = (step: number): number | undefined => (step + 1 < LOOKBACK_STEPS.length ? step + 1 : undefined);

/** The loaded state of Recent Generation Runs. */
export type RecentRunsListState = { kind: "loading" } | { kind: "ready"; runs: readonly unknown[] } | { kind: "error"; message: string };

/** What the Runs Area shows: the list, or the reason there isn't one. The area itself is always reachable. */
export type RunsAreaView = "no-sidecar" | "no-project" | "loading" | "error" | "unsupported" | "list";

export function runsAreaView(input: { sidecarAvailable: boolean; hasProject: boolean; supported: boolean; state: RecentRunsListState }): RunsAreaView {
  if (!input.sidecarAvailable) return "no-sidecar";
  if (!input.hasProject) return "no-project";
  if (input.state.kind !== "ready") return input.state.kind;
  return input.supported ? "list" : "unsupported";
}

/** Whether the Runs list should be (re)loaded now: first time, other Work Project, or invalidated by a run or Undo. */
export function runsNeedLoad(input: { profile: string | undefined; loadedFor: string | undefined; stale: boolean; state: RecentRunsListState }): boolean {
  if (!input.profile || input.state.kind === "loading") return false;
  return input.loadedFor !== input.profile || input.stale;
}

/**
 * One Undo, from planning to its result. Execution always follows a shown plan and an explicit
 * confirmation, and only `preview` can start it, as the Generate flow's Live Execution Confirmation does.
 */
export type UndoFlowState =
  | { kind: "planning" }
  | { kind: "preview"; plan: UndoPlanWire }
  | { kind: "executing"; plan: UndoPlanWire; done: number; total: number; cancelling: boolean }
  | { kind: "done"; plan: UndoPlanWire; result: UndoResultWire }
  | { kind: "error"; message: string; plan?: UndoPlanWire };

export type UndoFlowEvent =
  | { type: "planned"; plan: UndoPlanWire }
  | { type: "confirm" }
  | { type: "progress"; done: number; total: number }
  | { type: "cancelRequested" }
  | { type: "finished"; result: UndoResultWire }
  | { type: "failed"; message: string };

export const initialUndoFlow: UndoFlowState = { kind: "planning" };

/** Pure transition; an event that doesn't apply to the current state changes nothing. */
export function transitionUndoFlow(state: UndoFlowState, event: UndoFlowEvent): UndoFlowState {
  switch (state.kind) {
    case "planning":
      if (event.type === "planned") return { kind: "preview", plan: event.plan };
      if (event.type === "failed") return { kind: "error", message: event.message };
      return state;
    case "preview":
      if (event.type === "confirm" && state.plan.removable.length > 0) return { kind: "executing", plan: state.plan, done: 0, total: state.plan.removable.length, cancelling: false };
      return state;
    case "executing":
      if (event.type === "progress") return { ...state, done: event.done, total: event.total };
      if (event.type === "cancelRequested") return { ...state, cancelling: true };
      if (event.type === "finished") return { kind: "done", plan: state.plan, result: event.result };
      if (event.type === "failed") return { kind: "error", message: event.message, plan: state.plan };
      return state;
    default:
      return state;
  }
}

/** The one line a result opens with. */
export function summariseUndoResult(result: UndoResultWire): string {
  const parts = [`${taskCount(result.removed.length)} removed`];
  if (result.kept.length > 0) parts.push(`${result.kept.length} kept`);
  if (result.failed.length > 0) parts.push(`${result.failed.length} failed`);
  if (result.cancelled) parts.push(`${result.notAttempted.length} not reached`);
  return `${result.cancelled ? "Stopped: " : ""}${parts.join(", ")}.`;
}
