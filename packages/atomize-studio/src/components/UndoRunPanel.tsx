// Undo a Generation Run (#377): plan preview, explicit confirmation, progress with cancel, then a
// result of removed, kept and failed Tasks. The same steps as the Generate flow's Execute.
import { createSignal, For, type JSX, Match, onCleanup, onMount, Show, Switch } from "solid-js";
import { ExternalLink } from "../links/ExternalLink";
import { cancelUndoExecute, cancelUndoPlan, executeUndo, listenUndoProgress, planUndo, SidecarRequestError } from "../sidecar/sidecar-client";
import {
  describeKeptReason,
  describeRunTemplate,
  initialUndoFlow,
  summariseUndoResult,
  taskCount,
  transitionUndoFlow,
  type UndoFlowEvent,
  type UndoTaskWire,
} from "../undo/undo";

/** `#id ↗` opening the Task in Azure DevOps, plain `#id` without a link. */
function TaskLink(props: { task: UndoTaskWire }) {
  return (
    <Show when={props.task.url} fallback={<span class="shrink-0 font-semibold text-slate-500 dark:text-slate-400">#{props.task.id}</span>}>
      <ExternalLink href={props.task.url as string} title="Open in Azure DevOps" class="shrink-0 font-semibold text-indigo-600 hover:underline dark:text-indigo-400">
        #{props.task.id} ↗
      </ExternalLink>
    </Show>
  );
}

function TaskList<T extends UndoTaskWire>(props: { title: string; tone: string; tasks: T[]; note?: (task: T) => string }) {
  return (
    <Show when={props.tasks.length > 0}>
      <div class="mt-4">
        <p class={`text-xs font-bold tracking-widest uppercase ${props.tone}`}>{props.title} · {props.tasks.length}</p>
        <ul class="mt-2 divide-y divide-slate-100 rounded-xl border border-slate-100 dark:divide-slate-800 dark:border-slate-800">
          <For each={props.tasks}>
            {(task) => (
              <li class="flex flex-wrap items-baseline gap-x-2 px-3 py-2 text-sm">
                <TaskLink task={task} />
                <span class="min-w-0 flex-1 truncate text-slate-700 dark:text-slate-200">{task.title}</span>
                <Show when={props.note}>
                  <span class="text-xs text-slate-500 dark:text-slate-400">{props.note?.(task)}</span>
                </Show>
              </li>
            )}
          </For>
        </ul>
      </div>
    </Show>
  );
}

const button = "rounded-lg px-4 py-2 text-sm font-bold !shadow-none";

/** Chip width (px) and title width (%) of each placeholder Task row, varied so the skeleton reads like a list. */
const SKELETON_ROWS: ReadonlyArray<readonly [number, number]> = [[44, 62], [52, 48], [40, 70], [48, 55], [44, 38]];

export function UndoRunPanel(props: {
  runId: string;
  profile: string;
  /** The window the run was listed in, so older runs are found again. */
  since?: string;
  /** `changed` is true once Tasks were removed, so the runs list refreshes. */
  onClose: (changed: boolean) => void;
}) {
  const [flow, setFlow] = createSignal(initialUndoFlow);
  const dispatch = (event: UndoFlowEvent) => setFlow((current) => transitionUndoFlow(current, event));
  const planId = crypto.randomUUID();
  const undoId = crypto.randomUUID();
  let unlisten: (() => void) | undefined;
  let closed = false;

  const messageOf = (error: unknown, fallback: string) => (error instanceof SidecarRequestError ? error.message : fallback);

  onMount(async () => {
    try {
      const { plan } = await planUndo(planId, props.runId, props.profile, props.since);
      if (!closed) dispatch({ type: "planned", plan });
    } catch (error) {
      if (!closed) dispatch({ type: "failed", message: messageOf(error, "We could not check this Generation Run.") });
    }
  });
  onCleanup(() => { closed = true; unlisten?.(); });

  const confirm = async () => {
    const current = flow();
    if (current.kind !== "preview") return;
    const previewedTaskIds = current.plan.removable.map((task) => task.id);
    dispatch({ type: "confirm" });
    unlisten = await listenUndoProgress((progress) => {
      if (progress.undoId === undoId) dispatch({ type: "progress", done: progress.done, total: progress.total });
    });
    try {
      const { result } = await executeUndo(undoId, props.runId, props.profile, previewedTaskIds, props.since);
      dispatch({ type: "finished", result });
    } catch (error) {
      dispatch({ type: "failed", message: messageOf(error, "We could not undo this Generation Run.") });
    } finally {
      unlisten?.();
      unlisten = undefined;
    }
  };

  // The Undo stops starting deletes and answers with what it did, so the screen waits for that result.
  const cancelExecute = () => {
    const state = flow();
    if (state.kind !== "executing" || state.cancelling) return;
    dispatch({ type: "cancelRequested" });
    void cancelUndoExecute(undoId);
  };

  const close = () => {
    const state = flow();
    if (state.kind === "executing") return;
    if (state.kind === "planning") void cancelUndoPlan(planId);
    props.onClose(state.kind === "done" && state.result.removed.length > 0);
  };

  const planSummary = (): JSX.Element => {
    const state = flow();
    if (state.kind !== "preview") return null;
    const { plan } = state;
    return (
      <div>
        <p class="text-sm text-slate-600 dark:text-slate-300">
          Run <code class="font-mono">{plan.runId}</code> from <span class="font-semibold">{describeRunTemplate(plan.template)}</span>
          <Show when={plan.revision}> (Revision {plan.revision})</Show>.
        </p>
        <Show
          when={plan.removable.length > 0}
          fallback={<p class="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-100">Nothing can be removed: every Task of this run was changed or was not created by you.</p>}
        >
          <p class="mt-3 text-sm font-semibold text-slate-950 dark:text-white">
            {taskCount(plan.removable.length)} will be removed to the Azure DevOps recycle bin.
          </p>
        </Show>
        <TaskList title="Will be removed" tone="text-rose-600 dark:text-rose-300" tasks={plan.removable} />
        <TaskList title="Will be kept" tone="text-slate-500" tasks={plan.kept} note={(task) => describeKeptReason(task.reason)} />
        <div class="mt-5 flex items-center justify-end gap-3">
          <button type="button" class={`${button} text-slate-600 hover:underline dark:text-slate-300`} onClick={close}>Back</button>
          <Show when={plan.removable.length > 0}>
            <button type="button" class={`${button} bg-rose-600 text-white hover:bg-rose-700`} onClick={() => void confirm()}>Remove {taskCount(plan.removable.length)}</button>
          </Show>
        </div>
      </div>
    );
  };

  return (
    <div class="fixed inset-0 z-50 grid place-items-center bg-slate-950/40 p-4" role="dialog" aria-modal="true" aria-label="Undo this run">
      <div class="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-700 dark:bg-slate-900">
        <p class="text-xs font-bold tracking-widest text-rose-600 uppercase">Undo</p>
        <h2 class="mt-1 text-xl font-bold tracking-tight text-slate-950 dark:text-white">Undo this Generation Run</h2>
        <p class="mt-1 mb-4 text-sm text-slate-500 dark:text-slate-400">Only Tasks you created and nobody has changed are removed. Everything else is kept.</p>
        <Switch>
          <Match when={flow().kind === "planning"}>
            <div role="status" aria-busy="true">
              <p class="mb-4 text-sm text-slate-500 dark:text-slate-400">Checking which Tasks can be removed…</p>
              <div aria-hidden="true" class="animate-pulse motion-reduce:animate-none">
                <div class="h-4 w-2/5 rounded bg-slate-200 dark:bg-slate-700" />
                <div class="mt-2 h-3 w-1/4 rounded bg-slate-200 dark:bg-slate-700" />
                <div class="mt-4 space-y-2">
                  <For each={SKELETON_ROWS}>
                    {([chip, title]) => (
                      <div class="flex items-center gap-3 rounded-xl border border-slate-200 p-3 dark:border-slate-800">
                        <div class="h-4 rounded bg-slate-200 dark:bg-slate-700" style={{ width: `${chip}px` }} />
                        <div class="h-3 rounded bg-slate-200 dark:bg-slate-700" style={{ width: `${title}%` }} />
                      </div>
                    )}
                  </For>
                </div>
              </div>
            </div>
            <div class="mt-4 flex justify-end"><button type="button" class={`${button} text-slate-600 hover:underline dark:text-slate-300`} onClick={close}>Cancel</button></div>
          </Match>
          <Match when={flow().kind === "preview"}>{planSummary()}</Match>
          <Match when={flow().kind === "executing"}>
            {(() => {
              const state = flow();
              if (state.kind !== "executing") return null;
              return (
                <div>
                  <p class="text-sm font-semibold text-slate-950 dark:text-white">{state.cancelling ? "Stopping…" : `Removing Tasks… ${state.done} of ${state.total}`}</p>
                  <progress class="mt-3 w-full" max={state.total} value={state.done} />
                  <div class="mt-4 flex justify-end">
                    <button type="button" class={`${button} border border-slate-200 text-slate-700 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200`} disabled={state.cancelling} onClick={cancelExecute}>Cancel</button>
                  </div>
                </div>
              );
            })()}
          </Match>
          <Match when={flow().kind === "done"}>
            {(() => {
              const state = flow();
              if (state.kind !== "done") return null;
              const { result } = state;
              const clean = !result.cancelled && result.failed.length === 0;
              return (
                <div>
                  <div class={`rounded-xl border px-4 py-3 text-sm font-semibold ${clean ? "border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-100" : "border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-100"}`}>
                    {summariseUndoResult(result)}
                  </div>
                  <TaskList title="Removed" tone="text-emerald-700 dark:text-emerald-300" tasks={result.removed} />
                  <TaskList title="Kept" tone="text-slate-500" tasks={result.kept} note={(task) => describeKeptReason(task.reason)} />
                  <TaskList title="Failed" tone="text-rose-600 dark:text-rose-300" tasks={result.failed} note={(task) => task.error} />
                  <TaskList title="Not reached" tone="text-amber-700 dark:text-amber-300" tasks={result.notAttempted} />
                  <div class="mt-5 flex justify-end"><button type="button" class={`${button} bg-indigo-600 text-white hover:bg-indigo-700`} onClick={close}>Close</button></div>
                </div>
              );
            })()}
          </Match>
          <Match when={flow().kind === "error"}>
            <p class="text-sm text-rose-600">{(flow() as Extract<ReturnType<typeof flow>, { kind: "error" }>).message}</p>
            <div class="mt-4 flex justify-end"><button type="button" class={`${button} bg-indigo-600 text-white hover:bg-indigo-700`} onClick={close}>Close</button></div>
          </Match>
        </Switch>
      </div>
    </div>
  );
}
