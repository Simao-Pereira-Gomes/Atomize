// The Studio-wide session of Recent Generation Runs: owned by the shell so the Generate Area's result
// screen (can this run be undone?) and the Runs Area (the list) agree. Not part of Navigation History.
import { type Accessor, createSignal } from "solid-js";
import { listUndoRuns } from "../sidecar/sidecar-client";
import type { RecentRunsState } from "../components/RecentRunsPanel";
import { lookbackSince, runsNeedLoad } from "./undo";

export type RunsSession = ReturnType<typeof createRunsSession>;

export function createRunsSession(inputs: { sidecarAvailable: Accessor<boolean>; profile: Accessor<string | undefined> }) {
  const [supported, setSupported] = createSignal(false);
  const [state, setState] = createSignal<RecentRunsState>({ kind: "loading" });
  const [lookback, setLookbackStep] = createSignal(0);
  const [stale, setStale] = createSignal(false);
  const [loadedFor, setLoadedFor] = createSignal<string>();
  let request = 0;

  const load = async (step = lookback()) => {
    const profile = inputs.sidecarAvailable() ? inputs.profile() : undefined;
    const current = ++request;
    if (!profile) { setSupported(false); setLoadedFor(undefined); return; }
    setState({ kind: "loading" });
    setStale(false);
    try {
      const result = await listUndoRuns(profile, lookbackSince(step));
      if (current !== request) return;
      setSupported(result.supported);
      setLoadedFor(profile);
      setState({ kind: "ready", runs: result.runs });
    } catch (error) {
      if (current !== request) return;
      // Whether Undo is supported is unknown, so the Runs Area shows what went wrong.
      setSupported(false);
      setLoadedFor(profile);
      setState({ kind: "error", message: error instanceof Error ? error.message : "We could not load your recent Generation Runs." });
    }
  };

  return {
    supported,
    state,
    lookback,
    load,
    /** A new Work Project or companion state: start over at the default window. */
    reset: () => { setLookbackStep(0); void load(0); },
    lookFurtherBack: (step: number) => { setLookbackStep(step); void load(step); },
    /** A Generation Run or an Undo changed what the list should show; it reloads when next needed. */
    invalidate: () => setStale(true),
    /** Called when the Runs Area opens: reload only if first time, other Work Project, or stale. */
    ensureFresh: () => {
      if (runsNeedLoad({ profile: inputs.sidecarAvailable() ? inputs.profile() : undefined, loadedFor: loadedFor(), stale: stale(), state: state() })) void load();
    },
  };
}
