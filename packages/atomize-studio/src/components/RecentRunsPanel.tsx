// Recent Generation Runs (#377): the runs the Work Project's identity made recently, newest first,
// each with an Undo button; "Look further back" widens the window beyond the default 30 days.
import { For, Show } from "solid-js";
import { describeRunTemplate, formatWhen, LOOKBACK_STEPS, nextLookbackStep, taskCount, type UndoRunSummaryWire } from "../undo/undo";

export type RecentRunsState =
  | { kind: "loading" }
  | { kind: "ready"; runs: UndoRunSummaryWire[] }
  | { kind: "error"; message: string };

export function RecentRunsPanel(props: {
  state: RecentRunsState;
  /** Index into `LOOKBACK_STEPS` of the window being shown. */
  lookback: number;
  onUndo: (runId: string) => void;
  onLookFurtherBack: (step: number) => void;
  onRefresh: () => void;
}) {
  const further = () => nextLookbackStep(props.lookback);
  return (
    <section class="mt-6 rounded-2xl border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900" aria-label="Recent Generation Runs">
      <div class="flex items-center justify-between border-b border-slate-100 px-5 py-4 dark:border-slate-800">
        <div>
          <p class="text-xs font-bold tracking-widest text-slate-400 uppercase">Recent Generation Runs</p>
          <p class="mt-1 text-sm text-slate-500 dark:text-slate-400">Runs you made in the {LOOKBACK_STEPS[props.lookback]?.label}. Undo removes only Tasks nobody has changed.</p>
        </div>
        <button type="button" class="text-xs font-semibold text-indigo-600 hover:underline dark:text-indigo-400" onClick={props.onRefresh}>Refresh</button>
      </div>
      <div class="p-2">
        {props.state.kind === "loading" && (
          <div role="status" aria-busy="true" class="p-3">
            <p class="mb-3 text-sm text-slate-500 dark:text-slate-400">Loading runs…</p>
            <div aria-hidden="true" class="animate-pulse space-y-3 motion-reduce:animate-none">
              <For each={[0, 1, 2]}>
                {() => (
                  <div class="flex items-center justify-between gap-4">
                    <div class="min-w-0 flex-1">
                      <div class="h-4 w-1/2 rounded bg-slate-200 dark:bg-slate-700" />
                      <div class="mt-2 h-3 w-3/4 rounded bg-slate-200 dark:bg-slate-700" />
                    </div>
                    <div class="h-7 w-14 rounded-lg bg-slate-200 dark:bg-slate-700" />
                  </div>
                )}
              </For>
            </div>
          </div>
        )}
        {props.state.kind === "error" && <p class="p-3 text-sm text-rose-600">{props.state.message}</p>}
        <Show when={props.state.kind === "ready" ? props.state : undefined}>
          {(ready) => (
            <>
              <Show when={ready().runs.length === 0}>
                <p class="p-3 text-sm text-slate-600 dark:text-slate-300">No Generation Runs by you in this period.</p>
              </Show>
              <For each={ready().runs}>
                {(run) => (
                  <div class="flex items-center justify-between gap-4 rounded-xl p-3 hover:bg-slate-50 dark:hover:bg-slate-800/50">
                    <div class="min-w-0">
                      <p class="truncate text-sm font-semibold text-slate-950 dark:text-white">{describeRunTemplate(run.template)}</p>
                      <p class="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                        {formatWhen(run.lastCreatedAt)} · {taskCount(run.taskCount)} on {run.parentIds.length} {run.parentIds.length === 1 ? "Parent Work Item" : "Parent Work Items"} · <code class="font-mono">{run.runId}</code>
                      </p>
                    </div>
                    <button type="button" class="shrink-0 rounded-lg border border-rose-200 px-3 py-1.5 text-xs font-bold text-rose-700 !shadow-none hover:bg-rose-50 dark:border-rose-900 dark:text-rose-300 dark:hover:bg-rose-950/30" onClick={() => props.onUndo(run.runId)}>Undo</button>
                  </div>
                )}
              </For>
            </>
          )}
        </Show>
        <Show when={further() !== undefined && props.state.kind !== "loading"}>
          <button type="button" class="m-3 text-sm font-semibold text-indigo-600 hover:underline dark:text-indigo-400" onClick={() => props.onLookFurtherBack(further() as number)}>
            Look further back ({LOOKBACK_STEPS[further() as number]?.label})
          </button>
        </Show>
      </div>
    </section>
  );
}
