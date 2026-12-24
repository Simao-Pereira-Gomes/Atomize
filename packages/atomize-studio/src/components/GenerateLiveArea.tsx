// Generate Area's Live Preview + Execute — issue #138. Scope (Work Item Browser or Template filter,
// see ADR-0056) → dry-run Preview → Live Execution Confirmation (gated by the pure FSM in
// generate/live-execution-confirmation.ts, see ADR-0055) → Execute, with live per-Parent progress
// and a final grouped, navigable result list mirroring the VS Code extension's Generate Panel.
import { planDriftCountLine, resumeTasksNotInPlan } from "@sppg2001/atomize-core/core/plan-drift-view";
import { createSignal, For, Match, Show, Switch } from "solid-js";
import type { GenerateReport, GenerateResultRow as GenerateResultRowData, GenerateWorkItem } from "../generate/live";
import { parseGenerateParents, parseGenerateProgressEvent, parseGenerateReport } from "../generate/live";
import type { GenerateScope, LiveExecutionEvent } from "../generate/live-execution-confirmation";
import { initialLiveExecutionState, transitionLiveExecution } from "../generate/live-execution-confirmation";
import { formatEstimateAmount, formatTaskEstimate, type PreviewSource, previewSourceValue } from "../generate/preview";
import { ExternalLink } from "../links/ExternalLink";
import { cancelGenerate, listenGenerateProgress, queryGenerateParents, runGenerate, SidecarRequestError } from "../sidecar/sidecar-client";
import { GenerateResultRow } from "./GenerateResultRow";
import { PlanDriftDetails } from "./PlanDriftDetails";

type Step = 1 | 2 | 3;

/** `#id ↗` opening the Work Item in Azure DevOps, so the user can check it is the right Task; plain `#id` without a link. */
function workItemLink(item: { workItemId: string; url?: string }) {
  return item.url
    ? <ExternalLink href={item.url} title="Open in Azure DevOps" class="text-indigo-600 hover:underline dark:text-indigo-400">#{item.workItemId} ↗</ExternalLink>
    : `#${item.workItemId}`;
}

/** "1 Parent Work Item", "2 Parent Work Items". */
const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;
type ParentsState = { kind: "idle" } | { kind: "loading" } | { kind: "ready"; parents: GenerateWorkItem[] } | { kind: "error"; message: string };
type DryRunState = { kind: "idle" } | { kind: "loading" } | { kind: "ready"; report: GenerateReport } | { kind: "error"; message: string };

export function GenerateLiveArea(props: {
  source: PreviewSource;
  profile: () => string;
  /** Whether the connected adapter supports Undo; "Undo this run" is hidden otherwise. */
  canUndo: () => boolean;
  onUndoRun: (runId: string) => void;
  /** An Execute finished, so Recent Generation Runs can refresh. */
  onRunFinished: () => void;
}) {
  const [step, setStep] = createSignal<Step>(1);
  const [browsing, setBrowsing] = createSignal(false);
  const [search, setSearch] = createSignal("");
  const [parentsState, setParentsState] = createSignal<ParentsState>({ kind: "idle" });
  const [selectedIds, setSelectedIds] = createSignal<string[]>([]);
  const [resumeSelected, setResumeSelected] = createSignal(false);
  const [scope, setScope] = createSignal<GenerateScope>();
  const [dryRun, setDryRun] = createSignal<DryRunState>({ kind: "idle" });

  const [fsm, setFsm] = createSignal(initialLiveExecutionState);
  const dispatch = (event: LiveExecutionEvent) => setFsm((current) => transitionLiveExecution(current, event));
  const [ack, setAck] = createSignal(false);

  const [execRows, setExecRows] = createSignal<GenerateResultRowData[]>([]);
  const [execPending, setExecPending] = createSignal<Map<string, GenerateResultRowData>>(new Map());
  const [execReport, setExecReport] = createSignal<GenerateReport>();
  const [execError, setExecError] = createSignal({ message: "", code: "" });
  const [activeRunId, setActiveRunId] = createSignal("");
  const [stopping, setStopping] = createSignal(false);
  const [collapsedIds, setCollapsedIds] = createSignal<Set<string>>(new Set());

  const platformLabel = () => `Azure DevOps · ${props.profile()}`;
  const isRowOpen = (id: string) => !collapsedIds().has(id);
  const toggleRow = (id: string) => setCollapsedIds((prev) => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const expandAll = () => setCollapsedIds(new Set<string>());
  const collapseAll = (rows: GenerateResultRowData[]) => setCollapsedIds(new Set(rows.map((row) => row.parent.id)));

  const loadParents = async () => {
    if (parentsState().kind !== "idle") return;
    setParentsState({ kind: "loading" });
    try {
      const result = await queryGenerateParents(previewSourceValue(props.source), props.profile(), resumeSelected());
      setParentsState({ kind: "ready", parents: parseGenerateParents(result) });
    } catch (error) {
      setParentsState({ kind: "error", message: error instanceof SidecarRequestError ? error.message : "We could not fetch Parent Work Items from Azure DevOps." });
    }
  };
  const filteredParents = () => (parentsState().kind === "ready" ? (parentsState() as Extract<ParentsState, { kind: "ready" }>).parents : [])
    .filter((parent) => parent.title.toLowerCase().includes(search().toLowerCase()) || parent.id.includes(search()));
  const toggleParent = (id: string) => setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  const advanceToPreview = async (nextScope: GenerateScope) => {
    setScope(nextScope);
    setStep(2);
    setDryRun({ kind: "loading" });
    try {
      const result = await runGenerate(crypto.randomUUID(), previewSourceValue(props.source), props.profile(), true, nextScope, false);
      setDryRun({ kind: "ready", report: parseGenerateReport(result) });
    } catch (error) {
      setDryRun({ kind: "error", message: error instanceof SidecarRequestError ? error.message : "We could not run this preview." });
    }
  };

  // A blank Task Estimate is unknown, so a Parent's total is only shown when every planned Task has one.
  const plannedTotal = (row: GenerateResultRowData) => row.tasksPlanned.every((task) => task.estimation !== undefined)
    ? row.tasksPlanned.reduce((sum, task) => sum + (task.estimation ?? 0), 0)
    : undefined;

  const scopeSummary = () => {
    const s = scope();
    if (!s) return "";
    if (s.kind === "filter") return "All Parent Work Items matching this Template's filter";
    const count = plural(s.parentIds.length, "Parent Work Item", "Parent Work Items");
    return s.resume ? `${count} to finish (only the missing Tasks)` : `${count} selected`;
  };

  const confirmExecution = () => {
    const s = scope();
    if (!s) return;
    setAck(false);
    dispatch({ type: "confirm", payload: { template: props.source, scope: s, platform: platformLabel() } });
  };

  const runLiveExecution = async () => {
    const s = scope();
    if (!s) return;
    dispatch({ type: "proceed" });
    setExecRows([]);
    setExecPending(new Map());
    setExecReport(undefined);
    setExecError({ message: "", code: "" });
    setStopping(false);
    const runId = crypto.randomUUID();
    setActiveRunId(runId);

    const unlisten = await listenGenerateProgress((progress) => {
      if (progress.runId !== runId) return;
      const event = parseGenerateProgressEvent(progress.event);
      if (!event) return;
      if (event.type === "parent_start" && event.parent) {
        const parent = event.parent;
        setExecPending((prev) => new Map(prev).set(parent.id, { parent, tasksCreated: [], tasksPlanned: [], success: false }));
      } else if (event.type === "task_created" && event.task && event.parent) {
        const parent = event.parent;
        const task = event.task;
        setExecPending((prev) => {
          const next = new Map(prev);
          const row = next.get(parent.id);
          if (row) next.set(parent.id, { ...row, tasksCreated: [...row.tasksCreated, task] });
          return next;
        });
      } else if (event.type === "parent_complete" && event.parent) {
        const parent = event.parent;
        const pending = execPending().get(parent.id);
        setExecRows((prev) => [...prev, { parent, tasksCreated: pending?.tasksCreated ?? [], tasksPlanned: [], success: true }]);
        setExecPending((prev) => { const next = new Map(prev); next.delete(parent.id); return next; });
      } else if (event.type === "parent_error" && event.parent) {
        const parent = event.parent;
        const pending = execPending().get(parent.id);
        setExecRows((prev) => [...prev, { parent, tasksCreated: pending?.tasksCreated ?? [], tasksPlanned: [], success: false, error: event.error }]);
        setExecPending((prev) => { const next = new Map(prev); next.delete(parent.id); return next; });
      }
    });

    try {
      const result = await runGenerate(runId, previewSourceValue(props.source), props.profile(), false, s, false);
      const report = parseGenerateReport(result);
      setExecReport(report);
      setCollapsedIds(new Set<string>());
      dispatch({ type: "succeed" });
      props.onRunFinished();
    } catch (error) {
      const message = error instanceof SidecarRequestError ? error.message : "We could not complete this Generate run.";
      const code = error instanceof SidecarRequestError ? error.code : "";
      setExecError({ message, code });
      dispatch({ type: "fail", message });
    } finally {
      unlisten();
      setActiveRunId("");
      setStopping(false);
    }
  };

  // The run stops starting new work and answers with what it did, so the screen waits for that report.
  const cancelRun = () => {
    const id = activeRunId();
    if (!id || stopping()) return;
    setStopping(true);
    void cancelGenerate(id);
  };

  /** Starts over at the Preview with these Parent Work Items: resumed (only their missing Tasks), or as a plain run. */
  const rerun = (parentIds: string[], resume: boolean) => {
    dispatch({ type: "reset" });
    setUnticked(new Set<string>());
    setIncluded(new Set<string>());
    void advanceToPreview({ kind: "parents", parentIds, ...(resume ? { resume: true } : {}) });
  };

  // Parent Work Items unticked in a report's "finish" list; the rest are finished.
  const [unticked, setUnticked] = createSignal<Set<string>>(new Set());
  const toggleTicked = (id: string) => setUnticked((prev) => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const ticked = (ids: string[]) => ids.filter((id) => !unticked().has(id));
  const selectableParent = (id: string, text: string) => (
    <li>
      <label class="flex cursor-pointer items-center gap-2">
        <input type="checkbox" checked={!unticked().has(id)} onChange={() => toggleTicked(id)} />
        <span>{text}</span>
      </label>
    </li>
  );
  const finishButton = (ids: string[]) => (
    <button type="button" class="mt-2 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-bold text-white !shadow-none disabled:opacity-40" disabled={ticked(ids).length === 0} onClick={() => rerun(ticked(ids), true)}>Finish selected Parent Work Items →</button>
  );

  // Partly created Parent Work Items ticked to join a previewed run (unticked until chosen).
  const [included, setIncluded] = createSignal<Set<string>>(new Set());
  const toggleIncluded = (id: string) => setIncluded((prev) => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next; });

  /**
   * Parent Work Items excludeIfHasTasks skipped that look partly created. When the Preview has other Parent Work Items
   * (`previewed`), they can be ticked to join it: the run becomes one Resume of both, since a Resume
   * of a Parent Work Item with no Tasks creates all of them. Otherwise they are finished on their own.
   */
  /** Resume only: the Parent Work Items whose Tasks record a different Template than the one this run used. */
  const templateWarningsBlock = (report: GenerateReport) => (
    <Show when={(report.templateWarnings ?? []).length > 0}>
      <div class="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-100">
        <p class="font-semibold">Resuming with a different Template than the one recorded:</p>
        <ul class="mt-1 space-y-0.5">
          <For each={report.templateWarnings}>{(note) => <li>{note}</li>}</For>
        </ul>
      </div>
    </Show>
  );

  const partlyCreatedBlock = (report: GenerateReport, previewed: string[] = []) => (
    <Show when={report.partlyCreated.length > 0}>
      <div class="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-100">
        <p class="font-semibold">Skipped as already having Tasks, but they look partly created:</p>
        <Show
          when={previewed.length > 0}
          fallback={
            <>
              <ul class="mt-1 space-y-0.5">
                <For each={report.partlyCreated}>{(parent) => selectableParent(parent.parentId, `${parent.parentId} · ${parent.title}: ${parent.tasksExisting} of ${parent.tasksPlanned} planned Tasks exist`)}</For>
              </ul>
              {finishButton(report.partlyCreated.map((parent) => parent.parentId))}
            </>
          }
        >
          <ul class="mt-1 space-y-0.5">
            <For each={report.partlyCreated}>
              {(parent) => (
                <li>
                  <label class="flex cursor-pointer items-center gap-2">
                    <input type="checkbox" checked={included().has(parent.parentId)} onChange={() => toggleIncluded(parent.parentId)} />
                    <span>{parent.parentId} · {parent.title}: {parent.tasksExisting} of {parent.tasksPlanned} planned Tasks exist</span>
                  </label>
                </li>
              )}
            </For>
          </ul>
          <button
            type="button"
            class="mt-2 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-bold text-white !shadow-none disabled:opacity-40"
            disabled={included().size === 0}
            onClick={() => rerun([...previewed, ...included()], true)}
          >
            Include in this run →
          </button>
          <p class="mt-1 text-xs">Tick the Parent Work Items to finish along with the ones above. The Preview runs again with only the missing Tasks.</p>
        </Show>
      </div>
    </Show>
  );

  /** The Resume action for a Parent Work Item's missing Tasks; none when the previewed run already creates them. */
  const resumeAction = (parentId: string) => {
    const s = scope();
    return s?.kind === "parents" && s.resume ? undefined : () => rerun([parentId], true);
  };

  /** Plan Drift of the Parent Work Items excludeIfHasTasks skipped, which have no result row. */
  const skippedDriftBlock = (report: GenerateReport) => (
    <Show when={report.skippedPlanDrift.length > 0}>
      <p class="mt-4 text-sm font-semibold text-slate-700 dark:text-slate-200">Skipped as already having Tasks:</p>
      <div class="mt-2 overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-700">
        <For each={report.skippedPlanDrift}>
          {(parent) => (
            <div class="border-b border-slate-100 p-4 last:border-0 dark:border-slate-800">
              <p class="truncate font-semibold text-slate-950 dark:text-white">{parent.parentId} · {parent.title}</p>
              <PlanDriftDetails drift={parent.planDrift} onResume={resumeAction(parent.parentId)} />
            </div>
          )}
        </For>
      </div>
    </Show>
  );

  const stoppedBlock = (report: GenerateReport) => {
    const stopped = report.stopped;
    if (!stopped) return null;
    const stoppedEarly = report.results.filter((row) => row.stoppedEarly);
    return (
      <div class="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-100">
        <p class="font-semibold">{stopped.reason === "timedOut" ? "Run timed out" : "Run cancelled"}: Tasks already created were kept.</p>
        <Show when={stopped.reason === "timedOut"}><p class="mt-1">{stopped.message}</p></Show>
        {/* One list: a Resume finishes both, since for a Parent Work Item with no Tasks it creates all of them. */}
        <Show when={stoppedEarly.length + stopped.parentsNotStarted.length > 0}>
          <ul class="mt-2 space-y-0.5">
            <For each={stoppedEarly}>{(row) => selectableParent(row.parent.id, `${row.parent.id} · ${row.parent.title}: ${row.tasksCreated.length} of ${row.tasksPlanned.length} Tasks created`)}</For>
            <For each={stopped.parentsNotStarted}>{(id) => selectableParent(id, `${id}: not started`)}</For>
          </ul>
          {finishButton([...stoppedEarly.map((row) => row.parent.id), ...stopped.parentsNotStarted])}
        </Show>
      </div>
    );
  };

  const retry = () => {
    dispatch({ type: "reset" });
    setStep(2);
  };

  /** Back to the Scope step with nothing carried over, after a run finished, stopped, or failed. */
  const startOver = () => {
    dispatch({ type: "reset" });
    setScope(undefined);
    setDryRun({ kind: "idle" });
    setExecRows([]);
    setExecPending(new Map());
    setExecReport(undefined);
    setExecError({ message: "", code: "" });
    setSelectedIds([]);
    setResumeSelected(false);
    setBrowsing(false);
    setSearch("");
    setParentsState({ kind: "idle" });
    setUnticked(new Set<string>());
    setIncluded(new Set<string>());
    setStep(1);
  };

  const newRunButton = () => (
    <button type="button" class="text-sm font-semibold text-indigo-600 hover:underline dark:text-indigo-400" onClick={startOver}>
      ← New run
    </button>
  );

  const rowsList = (rows: GenerateResultRowData[]) => (
    <div class="mt-3">
      <Show when={rows.length > 1}>
        <div class="mb-2 flex justify-end gap-3 text-xs font-semibold text-slate-500 dark:text-slate-400">
          <button type="button" class="hover:underline" onClick={expandAll}>Expand all</button>
          <button type="button" class="hover:underline" onClick={() => collapseAll(rows)}>Collapse all</button>
        </div>
      </Show>
      <For each={rows}>{(row) => <GenerateResultRow row={row} open={isRowOpen(row.parent.id)} onToggleOpen={() => toggleRow(row.parent.id)} />}</For>
    </div>
  );

  return (
    <div class="mt-6 max-w-3xl">
      <div class="mb-6 flex items-center gap-2">
        <For each={[{ n: 1, label: "Scope" }, { n: 2, label: "Preview" }, { n: 3, label: "Execute" }]}>
          {(item, i) => (
            <>
              <div class={`flex items-center gap-2 rounded-full px-3 py-1.5 text-sm font-bold ${step() === item.n ? "bg-indigo-600 text-white" : step() > item.n ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200" : "bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400"}`}>
                <span>{step() > item.n ? "✓" : item.n}</span><span>{item.label}</span>
              </div>
              <Show when={i() < 2}><span class="text-slate-300 dark:text-slate-600">──</span></Show>
            </>
          )}
        </For>
      </div>

      <Show when={step() === 1}>
        <div class="grid grid-cols-2 gap-4">
          <button type="button" class={`rounded-2xl border-2 p-5 text-left ${browsing() ? "border-indigo-600 bg-indigo-50 dark:bg-indigo-950/30" : "border-slate-200 bg-white hover:border-indigo-300 dark:border-slate-700 dark:bg-slate-900"}`} onClick={() => { setBrowsing(true); void loadParents(); }}>
            <p class="text-2xl">📋</p><p class="mt-2 font-bold text-slate-950 dark:text-white">Browse Parent Work Items</p><p class="mt-1 text-sm text-slate-500 dark:text-slate-400">Pick specific Parent Work Items to generate for.</p>
          </button>
          <button type="button" class="rounded-2xl border-2 border-slate-200 bg-white p-5 text-left hover:border-indigo-300 dark:border-slate-700 dark:bg-slate-900" onClick={() => void advanceToPreview({ kind: "filter" })}>
            <p class="text-2xl">🔍</p><p class="mt-2 font-bold text-slate-950 dark:text-white">Use Template filter</p><p class="mt-1 text-sm text-slate-500 dark:text-slate-400">Full batch run against every matching Parent Work Item.</p>
          </button>
        </div>

        <Show when={browsing()}>
          <Switch>
            <Match when={parentsState().kind === "loading"}>
              <p class="mt-5 text-sm text-slate-600 dark:text-slate-300">Fetching Parent Work Items from Azure DevOps…</p>
            </Match>
            <Match when={parentsState().kind === "error"}>
              <p class="mt-5 text-sm text-rose-600">{(parentsState() as Extract<ParentsState, { kind: "error" }>).message}</p>
            </Match>
            <Match when={parentsState().kind === "ready"}>
              <div class="mt-5 overflow-hidden rounded-2xl border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900">
                <div class="border-b border-slate-100 p-3 dark:border-slate-800">
                  <input class="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-white" placeholder="Search Parent Work Items…" value={search()} onInput={(e) => setSearch(e.currentTarget.value)} />
                </div>
                <div class="max-h-72 overflow-y-auto p-2">
                  <For each={filteredParents()}>
                    {(parent) => (
                      <label class="flex cursor-pointer items-start gap-3 rounded-xl p-3 hover:bg-indigo-50 dark:hover:bg-indigo-950/30">
                        <input type="checkbox" class="mt-1" checked={selectedIds().includes(parent.id)} onChange={() => toggleParent(parent.id)} />
                        <div class="min-w-0"><p class="font-semibold text-slate-950 dark:text-white">{parent.id} · {parent.title}</p><p class="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{[parent.type, parent.state, parent.areaPath, parent.taskCount === undefined ? "" : plural(parent.taskCount, "Task", "Tasks")].filter(Boolean).join(" · ")}</p></div>
                      </label>
                    )}
                  </For>
                </div>
                <div class="flex items-center justify-between gap-4 border-t border-slate-100 px-4 py-3 dark:border-slate-800">
                  <p class="text-sm text-slate-500 dark:text-slate-400">{selectedIds().length} selected</p>
                  <label class="ml-auto flex items-center gap-2 text-sm text-slate-600 dark:text-slate-300" title="Create only the Tasks each Parent Work Item is missing, for Parent Work Items a stopped run left partly created. Ignores excludeIfHasTasks for them.">
                    <input
                      type="checkbox"
                      checked={resumeSelected()}
                      onChange={(e) => {
                        // Parent Work Items to finish already have Tasks, which the Template's excludeIfHasTasks would hide: list them instead.
                        setResumeSelected(e.currentTarget.checked);
                        setSelectedIds([]);
                        setParentsState({ kind: "idle" });
                        void loadParents();
                      }}
                    />
                    Finish partly created Parent Work Items
                  </label>
                  <button type="button" class="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-bold text-white !shadow-none disabled:opacity-40" disabled={selectedIds().length === 0} onClick={() => void advanceToPreview({ kind: "parents", parentIds: selectedIds(), ...(resumeSelected() ? { resume: true } : {}) })}>Continue →</button>
                </div>
              </div>
            </Match>
          </Switch>
        </Show>
      </Show>

      <Show when={step() === 2}>
        <Switch>
          <Match when={dryRun().kind === "loading"}><p class="text-slate-600 dark:text-slate-300">Running dry run…</p></Match>
          <Match when={dryRun().kind === "error"}><p class="text-sm text-rose-600">{(dryRun() as Extract<DryRunState, { kind: "error" }>).message}</p></Match>
          <Match when={dryRun().kind === "ready"}>
            {(() => {
              const report = (dryRun() as Extract<DryRunState, { kind: "ready" }>).report;
              return (
                <div>
                  <div class="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-100">
                    DRY RUN: nothing has been created yet{(() => { const s = scope(); return s?.kind === "parents" && s.resume ? ". Only the Tasks each Parent Work Item is missing will be created." : ""; })()}
                  </div>
                  <div class="mt-4 overflow-hidden rounded-2xl border border-slate-200 empty:hidden dark:border-slate-700">
                    <For each={report.results}>
                      {(row) => (
                        <div class="border-b border-slate-100 p-4 last:border-0 dark:border-slate-800">
                          <div class="flex items-baseline justify-between gap-4">
                            <p class="min-w-0 truncate font-semibold text-slate-950 dark:text-white">{row.parent.id} · {row.parent.title}</p>
                            <Show when={row.tasksPlanned.length > 0}>
                              <p class="shrink-0 text-xs font-semibold text-slate-500 dark:text-slate-400">
                                {row.tasksPlanned.length} Task{row.tasksPlanned.length === 1 ? "" : "s"}
                                {plannedTotal(row) === undefined ? "" : ` · ${formatEstimateAmount(plannedTotal(row) as number, row.estimateUnit)}`}
                              </p>
                            </Show>
                          </div>
                          <Show when={row.error}><p class="mt-1 text-xs text-rose-600">{row.error}</p></Show>
                          <Show when={row.resume?.complete}><p class="mt-1 text-xs font-semibold text-emerald-700 dark:text-emerald-300">Already complete: every planned Task exists</p></Show>
                          <Show when={(row.resume?.existing.length ?? 0) > 0}>
                            <ul class="mt-2 space-y-1">
                              <For each={row.resume?.existing}>
                                {(task) => (
                                  <li class="flex items-center justify-between gap-4 rounded-lg border border-dashed border-slate-200 px-3 py-2 text-sm text-slate-500 dark:border-slate-700 dark:text-slate-400">
                                    <span class="min-w-0 truncate">{task.title}</span>
                                    <span class="shrink-0 text-xs font-semibold">exists · {workItemLink(task)}</span>
                                  </li>
                                )}
                              </For>
                            </ul>
                          </Show>
                          <Show when={row.tasksPlanned.length > 0}>
                            <ul class="mt-2 space-y-1">
                              <For each={row.tasksPlanned}>
                                {(task) => (
                                  <li class="flex items-center justify-between gap-4 rounded-lg border border-slate-200 px-3 py-2 text-sm dark:border-slate-700">
                                    <span class="min-w-0 truncate text-slate-950 dark:text-white">{task.title}</span>
                                    <span class="shrink-0 text-slate-500 dark:text-slate-400">{formatTaskEstimate(task.estimation, row.estimateUnit)}</span>
                                  </li>
                                )}
                              </For>
                            </ul>
                          </Show>
                          <Show when={resumeTasksNotInPlan(row.resume, row.planDrift).length > 0}>
                            <p class="mt-2 text-xs text-slate-500 dark:text-slate-400">
                              Not in the plan, left as they are:{" "}
                              <For each={resumeTasksNotInPlan(row.resume, row.planDrift)}>
                                {(child, i) => (
                                  <>
                                    {i() > 0 ? ", " : ""}
                                    {child.title} ({workItemLink(child)})
                                  </>
                                )}
                              </For>
                            </p>
                          </Show>
                          <Show when={row.planDrift}>{(drift) => <PlanDriftDetails drift={drift()} onResume={resumeAction(row.parent.id)} />}</Show>
                        </div>
                      )}
                    </For>
                  </div>
                  <p class="mt-3 text-sm text-slate-500 dark:text-slate-400">{plural(report.parentsProcessed, "Parent Work Item", "Parent Work Items")} · {plural(report.tasksPlanned, "Task", "Tasks")} {(() => { const s = scope(); return s?.kind === "parents" && s.resume ? "to create" : "total"; })()}{report.parentsWithDrift ? ` · ${planDriftCountLine(report.parentsWithDrift)}` : ""}</p>
                  {skippedDriftBlock(report)}
                  {templateWarningsBlock(report)}
                  {partlyCreatedBlock(report, report.results.filter((row) => row.success).map((row) => row.parent.id))}
                  <div class="mt-4 flex gap-3">
                    <button type="button" class="text-sm font-semibold text-slate-600 hover:underline dark:text-slate-300" onClick={() => setStep(1)}>← Back</button>
                    <button type="button" class="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-bold text-white !shadow-none" onClick={() => { setStep(3); confirmExecution(); }}>Continue to Execute →</button>
                  </div>
                </div>
              );
            })()}
          </Match>
        </Switch>
      </Show>

      <Show when={step() === 3}>
        <Switch>
          <Match when={fsm().kind === "confirming"}>
            <div class="rounded-2xl border-2 border-rose-300 bg-rose-50 p-5 dark:border-rose-900 dark:bg-rose-950/30">
              <p class="text-xs font-bold tracking-widest text-rose-700 uppercase dark:text-rose-300">Live Execution Confirmation</p>
              <dl class="mt-3 space-y-1 text-sm text-rose-950 dark:text-rose-100">
                <div><dt class="inline font-semibold">Scope: </dt><dd class="inline">{scopeSummary()}</dd></div>
                <div><dt class="inline font-semibold">Platform: </dt><dd class="inline">{platformLabel()}</dd></div>
                <div><dt class="inline font-semibold">Tasks to create: </dt><dd class="inline">{dryRun().kind === "ready" ? (dryRun() as Extract<DryRunState, { kind: "ready" }>).report.tasksPlanned : "—"}</dd></div>
              </dl>
              <label class="mt-4 flex items-start gap-2 rounded-xl border border-rose-200 bg-white/60 p-3 text-sm text-rose-950 dark:border-rose-900 dark:bg-slate-900/40 dark:text-rose-100">
                <input type="checkbox" class="mt-0.5" checked={ack()} onChange={(e) => setAck(e.currentTarget.checked)} />
                I understand this will create real Work Items in Azure DevOps and this cannot be undone from here.
              </label>
              <div class="mt-4 flex gap-3">
                <button type="button" class="rounded-lg !border-0 bg-white px-4 py-2 text-sm font-bold text-rose-700 !shadow-none hover:bg-rose-100 dark:bg-slate-900 dark:text-rose-200" onClick={() => { dispatch({ type: "cancel" }); setStep(2); }}>Cancel</button>
                <button type="button" class="rounded-lg !border-0 bg-rose-600 px-4 py-2 text-sm font-bold text-white !shadow-none disabled:opacity-40 hover:bg-rose-700" disabled={!ack()} onClick={() => void runLiveExecution()}>Execute: create Work Items</button>
              </div>
            </div>
          </Match>
          <Match when={fsm().kind === "executing"}>
            <div>
              {/* The status bar, and Cancel run in it, stay in place at the top while finished Parent Work Items pile up below. */}
              <div class="sticky top-0 z-10 flex items-center gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm dark:border-slate-700 dark:bg-slate-900">
                <span class="size-4 shrink-0 animate-spin rounded-full border-2 border-indigo-600 border-t-transparent" />
                <span class="min-w-0 flex-1 truncate text-sm text-slate-600 dark:text-slate-300">
                  {stopping()
                    ? "Stopping: no new work will start…"
                    : execPending().size > 0 ? `Creating tasks for ${[...execPending().values()].map((row) => row.parent.id).join(", ")}…` : "Creating tasks…"}
                </span>
                <span class="shrink-0 text-xs font-semibold text-slate-500 dark:text-slate-400">{execRows().length} done</span>
                <button
                  type="button"
                  class="shrink-0 rounded-lg !border !border-rose-300 bg-white px-3 py-1.5 text-xs font-bold text-rose-700 !shadow-none hover:bg-rose-50 disabled:cursor-default disabled:opacity-50 dark:!border-rose-800 dark:bg-slate-900 dark:text-rose-300 dark:hover:bg-rose-950/40"
                  disabled={stopping()}
                  onClick={cancelRun}
                >
                  {stopping() ? "Stopping…" : "Cancel run"}
                </button>
              </div>
              <Show when={execRows().length > 0}>{rowsList(execRows())}</Show>
            </div>
          </Match>
          <Match when={fsm().kind === "error"}>
            {(() => {
              const err = execError();
              const cancelled = err.code === "REQUEST_CANCELLED";
              return (
                <div>
                  <div class={`rounded-xl border px-4 py-3 text-sm font-semibold ${cancelled ? "border-slate-300 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200" : "border-rose-200 bg-rose-50 text-rose-900 dark:border-rose-900 dark:bg-rose-950/30 dark:text-rose-100"}`}>
                    {cancelled ? "Run cancelled. Parent Work Items already sent to Azure DevOps were not rolled back." : err.message}
                  </div>
                  <Show when={execRows().length > 0}>{rowsList(execRows())}</Show>
                  <div class="mt-3 flex items-center gap-4">
                    <button type="button" class="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-bold text-white !shadow-none" onClick={retry}>Try again</button>
                    {newRunButton()}
                  </div>
                </div>
              );
            })()}
          </Match>
          <Match when={fsm().kind === "done"}>
            {(() => {
              const report = execReport();
              if (!report) return null;
              const partial = report.parentsFailed > 0;
              return (
                <div>
                  <div class="mb-3 flex justify-end">{newRunButton()}</div>
                  <Show
                    when={report.stopped}
                    fallback={
                      <div class={`rounded-xl border px-4 py-3 text-sm font-semibold ${partial ? "border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-100" : "border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/30 dark:text-emerald-100"}`}>
                        {partial
                          ? `Partially completed: ${report.parentsFailed} of ${plural(report.parentsProcessed, "Parent Work Item", "Parent Work Items")} failed.`
                          : `Done: ${plural(report.parentsSuccess, "Parent Work Item", "Parent Work Items")}, ${plural(report.tasksCreated, "Work Item", "Work Items")} created.`}
                      </div>
                    }
                  >
                    {stoppedBlock(report)}
                  </Show>
                  <Show when={report.runId}>
                    <div class="mt-2 flex items-center justify-between gap-3">
                      <p class="text-xs text-slate-500 dark:text-slate-400">Run id <code class="font-mono">{report.runId}</code></p>
                      <Show when={props.canUndo() && report.tasksCreated > 0}>
                        <button type="button" class="rounded-lg border border-rose-200 px-3 py-1.5 text-xs font-bold text-rose-700 !shadow-none hover:bg-rose-50 dark:border-rose-900 dark:text-rose-300 dark:hover:bg-rose-950/30" onClick={() => props.onUndoRun(report.runId as string)}>Undo this run</button>
                      </Show>
                    </div>
                  </Show>
                  {templateWarningsBlock(report)}
                  {partlyCreatedBlock(report)}
                  {rowsList(report.results)}
                </div>
              );
            })()}
          </Match>
        </Switch>
      </Show>
    </div>
  );
}
