import { beforeEach, describe, expect, test } from "bun:test";
import { Atomizer } from "@sppg2001/atomize-core/core/atomizer";
import { executeUndo, listRuns, planUndo } from "@sppg2001/atomize-core/core/undo";
import { MockPlatformAdapter } from "@sppg2001/atomize-core/platforms/adapters/mock/mock.adapter";
import type { TaskTemplate } from "@sppg2001/atomize-core/templates/schema";

const template = (extra: Partial<TaskTemplate> = {}): TaskTemplate => ({
  version: "1.2",
  name: "Backend API",
  filter: { workItemTypes: ["User Story"] },
  tasks: [
    { title: "Design", estimationPercent: 50 },
    { title: "Build", estimationPercent: 50 },
  ],
  ...extra,
});

const DAY = 24 * 60 * 60 * 1000;

describe("Undo: listing Generation Runs", () => {
  let platform: MockPlatformAdapter;
  let atomizer: Atomizer;
  beforeEach(async () => {
    platform = new MockPlatformAdapter();
    await platform.authenticate();
    atomizer = new Atomizer(platform);
  });

  test("groups the current identity's Tasks by run id with the run's Parent Work Item, task count and Template", async () => {
    const first = await atomizer.atomize(template(), { parentIds: ["STORY-001"], templateSource: { kind: "catalog", ref: "backend-api" } });
    const second = await atomizer.atomize(template({ name: "Other" }), { parentIds: ["STORY-002", "STORY-003"] });

    const runs = await listRuns(platform);

    expect(runs.map((run) => run.runId).sort()).toEqual([first.runId, second.runId].sort() as string[]);
    const a = runs.find((run) => run.runId === first.runId);
    expect(a).toMatchObject({ template: { kind: "catalog", ref: "backend-api" }, revision: "1.2", parentIds: ["STORY-001"], taskCount: 2 });
    const b = runs.find((run) => run.runId === second.runId);
    expect(b).toMatchObject({ template: { kind: "file", name: "Other" }, taskCount: 4 });
    expect(b?.parentIds.sort()).toEqual(["STORY-002", "STORY-003"]);
    expect(a?.firstCreatedAt.getTime()).toBeLessThanOrEqual(a?.lastCreatedAt.getTime() as number);
  });

  test("lists runs of the last 30 days, older ones only since an explicit date, newest first", async () => {
    const old = await atomizer.atomize(template(), { parentIds: ["STORY-001"] });
    for (const task of await platform.getChildren("STORY-001")) platform.backdateTask(task.id, new Date(Date.now() - 45 * DAY));
    const recent = await atomizer.atomize(template(), { parentIds: ["STORY-002"] });

    expect((await listRuns(platform)).map((run) => run.runId)).toEqual([recent.runId as string]);
    const since = await listRuns(platform, { since: new Date(Date.now() - 60 * DAY) });
    expect(since.map((run) => run.runId)).toEqual([recent.runId as string, old.runId as string]);
  });

  test("ignores Tasks by another identity, hand-made children and Tasks without a marker", async () => {
    platform.asIdentity("colleague@example.com");
    await atomizer.atomize(template(), { parentIds: ["STORY-001"] });
    platform.asIdentity("me@example.com");
    await platform.createTask("STORY-002", { title: "hand made" });
    await platform.createTask("STORY-002", { title: "old marker", parentLinkComment: "Parent link" });

    expect(await listRuns(platform)).toEqual([]);
  });
});

describe("Undo: planning a run", () => {
  let platform: MockPlatformAdapter;
  let atomizer: Atomizer;
  let runId: string;
  beforeEach(async () => {
    platform = new MockPlatformAdapter();
    await platform.authenticate();
    atomizer = new Atomizer(platform);
    runId = (await atomizer.atomize(template(), { parentIds: ["STORY-001"] })).runId as string;
  });
  const ids = (tasks: Array<{ id: string }>) => tasks.map((t) => t.id).sort();

  test("an untouched run is entirely removable", async () => {
    const plan = await planUndo(platform, runId);
    expect(plan.runId).toBe(runId);
    expect(plan.removable.map((t) => t.title).sort()).toEqual(["Build", "Design"]);
    expect(plan.kept).toEqual([]);
  });

  test("a Task changed by another identity is kept with who and when; the rest stay removable", async () => {
    const [design, build] = await platform.getChildren("STORY-001");
    await platform.editTaskAs("colleague@example.com", design?.id as string, { state: "Active" });

    const plan = await planUndo(platform, runId);

    expect(ids(plan.removable)).toEqual([build?.id as string]);
    expect(plan.kept).toHaveLength(1);
    expect(plan.kept[0]).toMatchObject({ id: design?.id, reason: { kind: "changed", by: "colleague@example.com" } });
    expect(plan.kept[0]?.reason.kind === "changed" && plan.kept[0].reason.at).toBeInstanceOf(Date);
  });

  test("logged work, a state change by me and an edited link comment all keep a Task", async () => {
    const [a, b] = await platform.getChildren("STORY-001");
    await platform.editTaskAs("me@example.com", a?.id as string, { customFields: { completedWork: 2 } });
    await platform.editParentLinkComment(b?.id as string, `Atomize 1 · template:x · rev 9 · run ${runId}`);

    const plan = await planUndo(platform, runId);

    expect(plan.removable).toEqual([]);
    expect(ids(plan.kept)).toEqual(ids([a, b] as Array<{ id: string }>));
  });

  test("a Task another identity created is kept as not yours, however it is marked", async () => {
    const [mine] = await platform.getChildren("STORY-001");
    platform.asIdentity("colleague@example.com");
    const forged = await platform.createTask("STORY-001", { title: "Forged", parentLinkComment: mine?.parentLinkComment as string });
    platform.asIdentity("me@example.com");

    const plan = await planUndo(platform, runId);

    expect(plan.removable.map((t) => t.id)).not.toContain(forged.id);
    expect(plan.kept).toEqual([expect.objectContaining({ id: forged.id, reason: { kind: "not-yours", createdBy: "colleague@example.com" } })]);
  });

  test("hand-made children and Tasks of other runs are never part of the plan", async () => {
    await platform.createTask("STORY-001", { title: "hand made" });
    await atomizer.atomize(template(), { parentIds: ["STORY-002"] });

    const plan = await planUndo(platform, runId);

    expect(plan.removable.map((t) => t.title).sort()).toEqual(["Build", "Design"]);
    expect(plan.kept).toEqual([]);
  });

  test("an unknown run, or one older than the window, is not found", async () => {
    await expect(planUndo(platform, "00000000")).rejects.toThrow(/00000000/);
    for (const task of await platform.getChildren("STORY-001")) platform.backdateTask(task.id, new Date(Date.now() - 45 * DAY));
    await expect(planUndo(platform, runId)).rejects.toThrow(runId);
    expect((await planUndo(platform, runId, { since: new Date(Date.now() - 60 * DAY) })).removable).toHaveLength(2);
  });
});

describe("Undo: executing a plan", () => {
  let platform: MockPlatformAdapter;
  let atomizer: Atomizer;
  let runId: string;
  beforeEach(async () => {
    platform = new MockPlatformAdapter();
    await platform.authenticate();
    atomizer = new Atomizer(platform);
    runId = (await atomizer.atomize(template(), { parentIds: ["STORY-001", "STORY-002"] })).runId as string;
  });

  test("removes the run's Tasks to the recycle bin and a rerun with excludeIfHasTasks works again", async () => {
    const guarded = template({ filter: { workItemTypes: ["User Story"], excludeIfHasTasks: true } });
    const parentsOf = async () => (await atomizer.atomize(guarded, { dryRun: true })).results.map((r) => r.parent.id);
    expect(await parentsOf()).not.toContain("STORY-001");

    const result = await executeUndo(platform, await planUndo(platform, runId));

    expect(result.removed).toHaveLength(4);
    expect(result.kept).toEqual([]);
    expect(result.failed).toEqual([]);
    expect(result.cancelled).toBe(false);
    expect(platform.getRecycleBin().map((t) => t.id).sort()).toEqual(result.removed.map((t) => t.id).sort());
    expect(await platform.getChildren("STORY-001")).toEqual([]);
    expect(await listRuns(platform)).toEqual([]);
    expect(await parentsOf()).toContain("STORY-001");
  });

  test("re-checks each Task just before deleting: one edited after the plan is kept", async () => {
    const plan = await planUndo(platform, runId);
    const [first] = plan.removable;
    await platform.editTaskAs("colleague@example.com", first?.id as string, { state: "Active" });

    const result = await executeUndo(platform, plan);

    expect(result.removed).toHaveLength(3);
    expect(result.kept).toEqual([expect.objectContaining({ id: first?.id, reason: expect.objectContaining({ kind: "changed", by: "colleague@example.com" }) })]);
    expect((await platform.getChildren(first?.parentId as string)).map((t) => t.id)).toContain(first?.id as string);
  });

  test("carries the plan's kept Tasks into the result and never deletes them", async () => {
    const [victim] = await platform.getChildren("STORY-001");
    await platform.editTaskAs("colleague@example.com", victim?.id as string, { state: "Active" });
    const result = await executeUndo(platform, await planUndo(platform, runId));
    expect(result.removed).toHaveLength(3);
    expect(result.kept.map((t) => t.id)).toEqual([victim?.id as string]);
    expect(platform.getRecycleBin().map((t) => t.id)).not.toContain(victim?.id as string);
  });

  test("continues past a failed delete and reports it", async () => {
    const plan = await planUndo(platform, runId);
    const doomed = plan.removable[1]?.id as string;
    const original = platform.deleteTaskToRecycleBin.bind(platform);
    platform.deleteTaskToRecycleBin = async (id) => {
      if (id === doomed) throw new Error("TF401289: no permission to delete");
      await original(id);
    };

    const result = await executeUndo(platform, plan);

    expect(result.removed).toHaveLength(3);
    expect(result.failed).toEqual([expect.objectContaining({ id: doomed, error: expect.stringContaining("no permission") })]);
  });

  test("a cancelled execute stops starting deletes and reports the rest as not attempted", async () => {
    const plan = await planUndo(platform, runId);
    const controller = new AbortController();
    const original = platform.deleteTaskToRecycleBin.bind(platform);
    platform.deleteTaskToRecycleBin = async (id) => {
      await original(id);
      controller.abort();
    };

    const result = await executeUndo(platform, plan, { concurrency: 1, signal: controller.signal });

    expect(result.cancelled).toBe(true);
    expect(result.removed).toHaveLength(1);
    expect(result.notAttempted).toHaveLength(3);
    expect(platform.getRecycleBin()).toHaveLength(1);
  });

  test("an abort that arrives once every delete has started still reports cancelled", async () => {
    const plan = await planUndo(platform, runId);
    const controller = new AbortController();
    const original = platform.deleteTaskToRecycleBin.bind(platform);
    platform.deleteTaskToRecycleBin = async (id) => {
      controller.abort();
      await original(id);
    };

    const result = await executeUndo(platform, plan, { concurrency: plan.removable.length, signal: controller.signal });

    expect(result.cancelled).toBe(true);
    expect(result.notAttempted).toHaveLength(0);
    expect(result.removed).toHaveLength(plan.removable.length);
  });

  test("deletes with the bounded concurrency it was given", async () => {
    const plan = await planUndo(platform, runId);
    let inFlight = 0;
    let peak = 0;
    const original = platform.deleteTaskToRecycleBin.bind(platform);
    platform.deleteTaskToRecycleBin = async (id) => {
      peak = Math.max(peak, ++inFlight);
      await new Promise((resolve) => setTimeout(resolve, 5));
      await original(id);
      inFlight--;
    };
    await executeUndo(platform, plan, { concurrency: 2 });
    expect(peak).toBe(2);
  });
});
