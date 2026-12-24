import { describe, expect, it } from "vitest";
import {
  describeKeptReason,
  describeRunTemplate,
  initialUndoFlow,
  LOOKBACK_STEPS,
  lookbackSince,
  nextLookbackStep,
  runsAreaView,
  runsNeedLoad,
  summariseUndoResult,
  transitionUndoFlow,
  type UndoFlowEvent,
  type UndoPlanWire,
  type UndoResultWire,
} from "../undo";

const task = (id: string) => ({ id, title: `Task ${id}`, parentId: "S1", createdAt: "2026-05-01T10:00:00.000Z", url: `https://dev.azure.com/o/P/_workitems/edit/${id}` });
const plan = (removable: string[], kept: string[] = []): UndoPlanWire => ({
  runId: "r1",
  template: { kind: "catalog", ref: "team/delivery" },
  removable: removable.map(task),
  kept: kept.map((id) => ({ ...task(id), reason: { kind: "changed" as const, by: "alex", at: "2026-05-02T09:00:00.000Z" } })),
});
const result = (overrides: Partial<UndoResultWire> = {}): UndoResultWire => ({ runId: "r1", removed: [], kept: [], failed: [], notAttempted: [], cancelled: false, ...overrides });

describe("Undo flow", () => {
  it("goes from planning to a preview, then to executing only on confirm", () => {
    const previewing = transitionUndoFlow(initialUndoFlow, { type: "planned", plan: plan(["1", "2"]) });
    expect(previewing.kind).toBe("preview");
    expect(transitionUndoFlow(previewing, { type: "confirm" })).toMatchObject({ kind: "executing", done: 0, total: 2, cancelling: false });
  });
  it("cannot execute from planning, or when the plan removes nothing", () => {
    expect(transitionUndoFlow(initialUndoFlow, { type: "confirm" })).toBe(initialUndoFlow);
    const nothing = transitionUndoFlow(initialUndoFlow, { type: "planned", plan: plan([], ["2"]) });
    expect(transitionUndoFlow(nothing, { type: "confirm" })).toBe(nothing);
  });
  it("tracks progress and a cancel request while executing, then ends on the result", () => {
    let state = transitionUndoFlow(transitionUndoFlow(initialUndoFlow, { type: "planned", plan: plan(["1", "2"]) }), { type: "confirm" });
    state = transitionUndoFlow(state, { type: "progress", done: 1, total: 2 });
    state = transitionUndoFlow(state, { type: "cancelRequested" });
    expect(state).toMatchObject({ kind: "executing", done: 1, total: 2, cancelling: true });
    const done = transitionUndoFlow(state, { type: "finished", result: result({ cancelled: true }) });
    expect(done).toMatchObject({ kind: "done", result: { cancelled: true } });
  });
  it("keeps the plan when execution fails, and ignores events that don't apply", () => {
    const executing = transitionUndoFlow(transitionUndoFlow(initialUndoFlow, { type: "planned", plan: plan(["1"]) }), { type: "confirm" });
    expect(transitionUndoFlow(executing, { type: "failed", message: "nope" })).toMatchObject({ kind: "error", message: "nope", plan: { runId: "r1" } });
    const planFailure = transitionUndoFlow(initialUndoFlow, { type: "failed", message: "nope" });
    expect(planFailure).toEqual({ kind: "error", message: "nope" });
    const stray: UndoFlowEvent[] = [{ type: "progress", done: 1, total: 1 }, { type: "confirm" }, { type: "planned", plan: plan(["1"]) }];
    for (const event of stray) expect(transitionUndoFlow(planFailure, event)).toBe(planFailure);
  });
});

describe("Undo wording", () => {
  it("names a run's Template", () => {
    expect(describeRunTemplate({ kind: "catalog", ref: "team/delivery" })).toBe("team/delivery");
    expect(describeRunTemplate({ kind: "file", name: "Release" })).toBe("Release (file)");
  });
  it("explains why a Task is kept", () => {
    expect(describeKeptReason({ kind: "not-yours", createdBy: "sam" })).toBe("Created by sam, not you");
    expect(describeKeptReason({ kind: "changed", by: "alex", at: "2026-05-02T09:00:00.000Z" })).toMatch(/^Changed by alex on /);
  });
  it("summarises a result, including a cancelled one", () => {
    expect(summariseUndoResult(result({ removed: [task("1")] }))).toBe("1 Task removed.");
    expect(summariseUndoResult(result({ removed: [task("1"), task("2")], kept: [task("3")] as never, failed: [task("4")] as never }))).toBe("2 Tasks removed, 1 kept, 1 failed.");
    expect(summariseUndoResult(result({ cancelled: true, removed: [task("1")], notAttempted: [task("2")] }))).toBe("Stopped: 1 Task removed, 1 not reached.");
  });
});

describe("Recent Generation Runs lookback", () => {
  const now = new Date("2026-12-01T00:00:00.000Z");
  it("uses the default window first, then looks further back", () => {
    expect(lookbackSince(0, now)).toBeUndefined();
    expect(lookbackSince(1, now)).toBe("2026-09-02T00:00:00.000Z");
    expect(lookbackSince(2, now)).toBe("2025-12-01T00:00:00.000Z");
  });
  it("steps back until the furthest window", () => {
    expect(nextLookbackStep(0)).toBe(1);
    expect(nextLookbackStep(LOOKBACK_STEPS.length - 1)).toBeUndefined();
  });
});

describe("runsAreaView", () => {
  const ready = { kind: "ready" as const, runs: [] };
  const base = { sidecarAvailable: true, hasProject: true, supported: true, state: ready };
  it("explains a missing companion process first", () => {
    expect(runsAreaView({ ...base, sidecarAvailable: false, hasProject: false })).toBe("no-sidecar");
  });
  it("asks for a Work Project when none is connected", () => {
    expect(runsAreaView({ ...base, hasProject: false })).toBe("no-project");
  });
  it("shows loading and error before judging support, so a failure is seen", () => {
    expect(runsAreaView({ ...base, supported: false, state: { kind: "loading" } })).toBe("loading");
    expect(runsAreaView({ ...base, supported: false, state: { kind: "error", message: "x" } })).toBe("error");
  });
  it("says Undo is unavailable when the adapter does not support it", () => {
    expect(runsAreaView({ ...base, supported: false })).toBe("unsupported");
  });
  it("lists runs otherwise", () => {
    expect(runsAreaView(base)).toBe("list");
  });
});

describe("runsNeedLoad", () => {
  const ready = { kind: "ready" as const, runs: [] };
  it("loads nothing without a Work Project", () => {
    expect(runsNeedLoad({ profile: undefined, loadedFor: undefined, stale: true, state: ready })).toBe(false);
  });
  it("loads the first time and when the Work Project changed", () => {
    expect(runsNeedLoad({ profile: "a", loadedFor: undefined, stale: false, state: ready })).toBe(true);
    expect(runsNeedLoad({ profile: "b", loadedFor: "a", stale: false, state: ready })).toBe(true);
  });
  it("loads when invalidated by a run or an Undo, not when fresh", () => {
    expect(runsNeedLoad({ profile: "a", loadedFor: "a", stale: true, state: ready })).toBe(true);
    expect(runsNeedLoad({ profile: "a", loadedFor: "a", stale: false, state: ready })).toBe(false);
  });
  it("does not pile a second load on one in flight", () => {
    expect(runsNeedLoad({ profile: "a", loadedFor: "a", stale: true, state: { kind: "loading" } })).toBe(false);
  });
});
