import { runWithConcurrency } from "../utils/concurrency";
import { parseProvenanceMarker, type ProvenanceTemplate } from "./provenance";
import type { UndoPlatform } from "../platforms/interfaces/undo-platform";
import type { WorkItem } from "../platforms/interfaces/work-item.interface";

/** How far back Undo lists Generation Runs unless asked for older ones. */
export const UNDO_WINDOW_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface ListRunsOptions {
  /** Lists runs from this date on; default: the last 30 days. */
  since?: Date;
  /** The current time, for the default window (tests). */
  now?: Date;
}

/** One Generation Run, as found from the Tasks the current identity created. */
export interface UndoRunSummary {
  runId: string;
  firstCreatedAt: Date;
  lastCreatedAt: Date;
  template: ProvenanceTemplate;
  /** The Template's own Revision, when the marker has one. */
  revision?: string;
  /** The Parent Work Items the run's Tasks hang under. */
  parentIds: string[];
  taskCount: number;
}

export function undoWindowStart(options: ListRunsOptions = {}): Date {
  return options.since ?? new Date((options.now ?? new Date()).getTime() - UNDO_WINDOW_DAYS * DAY_MS);
}

/** The current identity's Tasks that carry a readable marker, by run id. */
function groupByRun(tasks: WorkItem[]): Map<string, { marker: NonNullable<ReturnType<typeof parseProvenanceMarker>>; tasks: WorkItem[] }> {
  const runs = new Map<string, { marker: NonNullable<ReturnType<typeof parseProvenanceMarker>>; tasks: WorkItem[] }>();
  for (const task of tasks) {
    const marker = parseProvenanceMarker(task.parentLinkComment);
    if (!marker) continue;
    const run = runs.get(marker.runId);
    if (run) run.tasks.push(task);
    else runs.set(marker.runId, { marker, tasks: [task] });
  }
  return runs;
}

/**
 * The Generation Runs the current identity made in the window, newest first. Provenance is a hint
 * (ADR-0075): Tasks without a readable marker are never part of a run.
 */
export async function listRuns(platform: UndoPlatform, options: ListRunsOptions = {}): Promise<UndoRunSummary[]> {
  const tasks = await platform.listTasksCreatedSince(undoWindowStart(options));
  const summaries = [...groupByRun(tasks)].map(([runId, { marker, tasks: runTasks }]): UndoRunSummary => {
    const times = runTasks.map((task) => task.createdDate?.getTime() ?? 0);
    return {
      runId,
      firstCreatedAt: new Date(Math.min(...times)),
      lastCreatedAt: new Date(Math.max(...times)),
      template: marker.template,
      ...(marker.revision !== undefined ? { revision: marker.revision } : {}),
      parentIds: [...new Set(runTasks.flatMap((task) => (task.parentId ? [task.parentId] : [])))],
      taskCount: runTasks.length,
    };
  });
  return summaries.sort((a, b) => b.lastCreatedAt.getTime() - a.lastCreatedAt.getTime());
}

const DEFAULT_UNDO_CONCURRENCY = 5;

/** A Task of a run, as Undo names it. */
export interface UndoTask {
  id: string;
  title: string;
  parentId: string;
  createdAt: Date;
}

/** Why a Task stays: someone changed it after the run wrote it, or someone else created it. */
export type KeptReason = { kind: "changed"; by: string; at: Date } | { kind: "not-yours"; createdBy: string }
  /** Planned for removal now but absent from the preview the user confirmed (set by a caller that replays a preview, never by `planUndo`). */
  | { kind: "not-previewed" };

export interface KeptTask extends UndoTask {
  reason: KeptReason;
}

export interface PlanUndoOptions extends ListRunsOptions {
  /** Reads (Parent Work Item children, Task histories) in flight at once (default 5). */
  concurrency?: number;
}

export interface UndoPlan {
  runId: string;
  template: ProvenanceTemplate;
  revision?: string;
  removable: UndoTask[];
  kept: KeptTask[];
}

export class UndoRunNotFoundError extends Error {
  constructor(readonly runId: string) {
    super(`No Generation Run ${runId} found among the Tasks you created in this period. Older runs need an earlier --since date.`);
    this.name = "UndoRunNotFoundError";
  }
}

const toUndoTask = (task: WorkItem): UndoTask => ({
  id: task.id,
  title: task.title,
  parentId: task.parentId ?? "",
  createdAt: task.createdDate ?? new Date(0),
});

/**
 * What a Task's history says about removing it (ADR-0076): removable only when the current identity
 * created it and no revision followed its creation; otherwise the reason it stays.
 */
async function classify(platform: UndoPlatform, identity: string, id: string): Promise<KeptReason | undefined> {
  const [creation, ...later] = await platform.getTaskRevisions(id);
  if (creation && creation.changedBy !== identity) return { kind: "not-yours", createdBy: creation.changedBy };
  const change = later[0];
  return change ? { kind: "changed", by: change.changedBy, at: change.changedDate } : undefined;
}

/**
 * Sorts a run's Tasks into those Undo would remove and those it keeps. The run is found from the
 * current identity's Tasks in the window; Tasks others made under the same marker are found under
 * the same Parent Work Items and kept (a marker proves nothing). Tasks without the run's marker are ignored.
 */
export async function planUndo(platform: UndoPlatform, runId: string, options: PlanUndoOptions = {}): Promise<UndoPlan> {
  const own = (await platform.listTasksCreatedSince(undoWindowStart(options))).filter((task) => parseProvenanceMarker(task.parentLinkComment)?.runId === runId);
  const marker = parseProvenanceMarker(own[0]?.parentLinkComment);
  if (!marker) throw new UndoRunNotFoundError(runId);

  const concurrency = options.concurrency ?? DEFAULT_UNDO_CONCURRENCY;
  const parents = [...new Set(own.flatMap((task) => (task.parentId ? [task.parentId] : [])))];
  const childrenByParent: WorkItem[][] = [];
  await runWithConcurrency(parents, concurrency, async (parentId, index) => {
    childrenByParent[index] = await platform.getChildren(parentId);
  });

  // Own Tasks first, then the Tasks found under each Parent Work Item in Parent Work Item order, whatever order the reads finished in.
  const candidates = new Map(own.map((task) => [task.id, task]));
  for (const children of childrenByParent) {
    for (const child of children) {
      if (parseProvenanceMarker(child.parentLinkComment)?.runId === runId && !candidates.has(child.id)) candidates.set(child.id, child);
    }
  }

  const identity = await platform.getCurrentIdentity();
  const tasks = [...candidates.values()];
  const reasons: (KeptReason | undefined)[] = [];
  await runWithConcurrency(tasks, concurrency, async (task, index) => {
    reasons[index] = await classify(platform, identity, task.id);
  });
  const removable: UndoTask[] = [];
  const kept: KeptTask[] = [];
  tasks.forEach((task, index) => {
    const reason = reasons[index];
    if (reason) kept.push({ ...toUndoTask(task), reason });
    else removable.push(toUndoTask(task));
  });
  return { runId, template: marker.template, ...(marker.revision !== undefined ? { revision: marker.revision } : {}), removable, kept };
}

export interface FailedTask extends UndoTask {
  error: string;
}

export interface ExecuteUndoOptions {
  /** Deletes in flight at once (default 5). */
  concurrency?: number;
  /** Once aborted no further delete starts; those already sent finish. */
  signal?: AbortSignal;
  /** Called after each Task is dealt with. */
  onProgress?: (event: { outcome: "removed" | "kept" | "failed"; task: UndoTask; done: number; total: number }) => void;
}

export interface UndoResult {
  runId: string;
  removed: UndoTask[];
  /** The plan's kept Tasks plus any that changed between the plan and their delete. */
  kept: KeptTask[];
  failed: FailedTask[];
  /** Removable Tasks never reached because the run was cancelled. */
  notAttempted: UndoTask[];
  /** True when the signal was aborted by the time the run ended, even if every delete had already started and so finished. */
  cancelled: boolean;
}

/**
 * Removes a plan's removable Tasks to the recycle bin. Each Task is classified again just before its
 * delete (someone may have edited it since the plan). One Task failing never stops the others.
 */
export async function executeUndo(platform: UndoPlatform, plan: UndoPlan, options: ExecuteUndoOptions = {}): Promise<UndoResult> {
  const identity = await platform.getCurrentIdentity();
  const removed: UndoTask[] = [];
  const kept: KeptTask[] = [...plan.kept];
  const failed: FailedTask[] = [];
  const started = new Set<string>();
  const total = plan.removable.length;
  let done = 0;
  const finish = (outcome: "removed" | "kept" | "failed", task: UndoTask) => options.onProgress?.({ outcome, task, done: ++done, total });

  await runWithConcurrency(
    plan.removable,
    options.concurrency ?? DEFAULT_UNDO_CONCURRENCY,
    async (task) => {
      started.add(task.id);
      try {
        const reason = await classify(platform, identity, task.id);
        if (reason) {
          kept.push({ ...task, reason });
          finish("kept", task);
          return;
        }
        await platform.deleteTaskToRecycleBin(task.id);
        removed.push(task);
        finish("removed", task);
      } catch (error) {
        failed.push({ ...task, error: error instanceof Error ? error.message : String(error) });
        finish("failed", task);
      }
    },
    { shouldStop: () => options.signal?.aborted === true },
  );

  return {
    runId: plan.runId,
    removed,
    kept,
    failed,
    notAttempted: plan.removable.filter((task) => !started.has(task.id)),
    cancelled: options.signal?.aborted === true,
  };
}
