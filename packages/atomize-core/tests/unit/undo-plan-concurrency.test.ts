import { describe, expect, test } from "bun:test";
import { planUndo } from "@sppg2001/atomize-core/core/undo";
import { formatProvenanceMarker } from "@sppg2001/atomize-core/core/provenance";
import type { TaskRevision, UndoPlatform } from "@sppg2001/atomize-core/platforms/interfaces/undo-platform";
import type { WorkItem } from "@sppg2001/atomize-core/platforms/interfaces/work-item.interface";

const RUN = "abcd1234";
const marker = formatProvenanceMarker({ template: { kind: "file", name: "T" }, runId: RUN });
const DELAY = 20;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const task = (id: string, parentId: string): WorkItem =>
  ({ id, title: `Task ${id}`, parentId: parentId, parentLinkComment: marker, createdDate: new Date(2026, 0, 1) }) as WorkItem;

/** 5 Parent Work Items; each has 3 own Tasks and 1 child created by someone else (found only via getChildren). Some are changed. */
function fakePlatform(options: { failOn?: string } = {}) {
  const parents = ["S1", "S2", "S3", "S4", "S5"];
  const own = parents.flatMap((s) => [1, 2, 3].map((n) => task(`${s}-own${n}`, s)));
  const others = parents.map((s) => task(`${s}-other`, s));
  const stats = { inFlight: 0, peak: 0 };
  const track = async <T>(value: () => T): Promise<T> => {
    stats.peak = Math.max(stats.peak, ++stats.inFlight);
    await sleep(DELAY);
    stats.inFlight--;
    return value();
  };
  const platform: UndoPlatform = {
    getCurrentIdentity: async () => "me",
    listTasksCreatedSince: async () => own,
    getChildren: (id) =>
      track(() => {
        if (options.failOn === id) throw new Error(`boom ${id}`);
        return [...own, ...others].filter((t) => t.parentId === id);
      }),
    getTaskRevisions: (id) =>
      track((): TaskRevision[] => {
        if (options.failOn === id) throw new Error(`boom ${id}`);
        const creator = id.endsWith("-other") ? "someone" : "me";
        const revs: TaskRevision[] = [{ rev: 1, changedBy: creator, changedDate: new Date(0) }];
        if (id.endsWith("own2")) revs.push({ rev: 2, changedBy: "me", changedDate: new Date(1) });
        return revs;
      }),
    deleteTaskToRecycleBin: async () => {},
  };
  return { platform, stats, own, others };
}

describe("planUndo concurrency", () => {
  test("reads Parent Work Items and revisions in parallel, within the concurrency option, and faster than sequentially", async () => {
    const { platform, stats } = fakePlatform();
    const started = Date.now();
    await planUndo(platform, RUN, { concurrency: 4 });
    const elapsed = Date.now() - started;
    expect(stats.peak).toBeGreaterThan(1);
    expect(stats.peak).toBeLessThanOrEqual(4);
    // 5 getChildren + 20 revisions sequentially is 25 * 20 ms = 500 ms.
    expect(elapsed).toBeLessThan(350);
  });

  test("defaults to at most 5 in flight", async () => {
    const { platform, stats } = fakePlatform();
    await planUndo(platform, RUN);
    expect(stats.peak).toBeGreaterThan(1);
    expect(stats.peak).toBeLessThanOrEqual(5);
  });

  test("gives the same plan in the same order as one request at a time: own Tasks, then others per Parent", async () => {
    const parallel = await planUndo(fakePlatform().platform, RUN, { concurrency: 5 });
    const sequential = await planUndo(fakePlatform().platform, RUN, { concurrency: 1 });
    expect(parallel).toEqual(sequential);
    expect(parallel.removable.map((t) => t.id)).toEqual(["S1-own1", "S1-own3", "S2-own1", "S2-own3", "S3-own1", "S3-own3", "S4-own1", "S4-own3", "S5-own1", "S5-own3"]);
    expect(parallel.kept.map((t) => t.id)).toEqual(["S1-own2", "S2-own2", "S3-own2", "S4-own2", "S5-own2", "S1-other", "S2-other", "S3-other", "S4-other", "S5-other"]);
  });

  test("an error reading a Parent's children fails the plan", async () => {
    await expect(planUndo(fakePlatform({ failOn: "S3" }).platform, RUN)).rejects.toThrow("boom S3");
  });

  test("an error reading a Task's revisions fails the plan", async () => {
    await expect(planUndo(fakePlatform({ failOn: "S4-own3" }).platform, RUN)).rejects.toThrow("boom S4-own3");
  });
});
