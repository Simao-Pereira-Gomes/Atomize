import { type Accessor, createSignal, Match, onMount, Show, Switch } from "solid-js";
import type { RunsSession } from "../undo/runs-session";
import { lookbackSince, runsAreaView } from "../undo/undo";
import type { GroundingSession } from "./GroundingSettings";
import { RecentRunsPanel } from "./RecentRunsPanel";
import { UndoRunPanel } from "./UndoRunPanel";

/** The Runs Area: Recent Generation Runs and Undo. Always reachable; explains why when there is nothing to show. */
export function RunsArea(props: { sidecarAvailable: Accessor<boolean>; grounding: GroundingSession; runs: RunsSession; onManageProjects: () => void }) {
  const [undoRunId, setUndoRunId] = createSignal<string>();
  onMount(() => props.runs.ensureFresh());
  const view = () => runsAreaView({ sidecarAvailable: props.sidecarAvailable(), hasProject: !!props.grounding.selectedProfile(), supported: props.runs.supported(), state: props.runs.state() });
  const state = () => props.runs.state();
  return (
    <div class="p-6 lg:p-8">
      <section class="mx-auto max-w-4xl">
        <h1 class="text-2xl font-bold tracking-tight text-slate-950 dark:text-white">Runs</h1>
        <p class="mt-2 text-sm text-slate-500 dark:text-slate-400">Your recent Generation Runs, and Undo for the Tasks they created.</p>
        <Switch>
          <Match when={view() === "no-sidecar"}>
            <EmptyState title="The companion process isn't available" detail="Studio needs it to read your Generation Runs. Use Retry in the recovery banner, then come back." />
          </Match>
          <Match when={view() === "no-project"}>
            <EmptyState title="Connect a Work Project to see your Generation Runs" detail="Runs are read from the Work Project you generated Tasks in." action="Connect a Work Project" onAction={props.onManageProjects} />
          </Match>
          <Match when={view() === "unsupported"}>
            <EmptyState title="Undo isn't available for this connection" detail="This Work Project's platform doesn't support Undo, so there are no Generation Runs to show." action="Switch Work Project" onAction={props.onManageProjects} />
          </Match>
          <Match when={true}>
            <RecentRunsPanel
              state={state()}
              lookback={props.runs.lookback()}
              onUndo={setUndoRunId}
              onLookFurtherBack={props.runs.lookFurtherBack}
              onRefresh={() => void props.runs.load()}
            />
          </Match>
        </Switch>
        <Show when={view() === "error"}>
          <button type="button" class="mt-3 text-sm font-semibold text-indigo-600 hover:underline dark:text-indigo-400" onClick={() => void props.runs.load()}>Retry</button>
        </Show>
        <Show when={undoRunId()}>
          {(runId) => (
            <Show when={props.grounding.selectedProfile()}>
              {(profile) => (
                <UndoRunPanel
                  runId={runId()}
                  profile={profile()}
                  since={lookbackSince(props.runs.lookback())}
                  onClose={(changed) => { setUndoRunId(undefined); if (changed) void props.runs.load(); }}
                />
              )}
            </Show>
          )}
        </Show>
      </section>
    </div>
  );
}

function EmptyState(props: { title: string; detail: string; action?: string; onAction?: () => void }) {
  return (
    <div class="mt-6 rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center dark:border-slate-700 dark:bg-slate-900" role="status">
      <p class="text-base font-semibold text-slate-950 dark:text-white">{props.title}</p>
      <p class="mx-auto mt-2 max-w-md text-sm text-slate-500 dark:text-slate-400">{props.detail}</p>
      <Show when={props.action}>
        <button type="button" class="mt-4 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700" onClick={() => props.onAction?.()}>{props.action}</button>
      </Show>
    </div>
  );
}
