import type { TaskTemplate } from "@sppg2001/atomize-schema";
import { type Accessor, createEffect, createSignal, For, on, onCleanup, onMount, Show } from "solid-js";
import type { CatalogItem } from "../catalog/catalog-item";
import { addAzureDevOpsProfile, removeConnectionProfile, rotateAzureDevOpsToken, setDefaultConnectionProfile } from "../connections/connection-client";
import { loadOriginBaseline, type OriginBaselineSession, type OriginBaselineState, shouldLoadBaseline } from "../diff/origin-baseline";
import {
  type AzureDevOpsProfile,
  type GroundedFieldOptions,
  listAzureDevOpsProfiles,
  loadGroundedFieldOptions,
} from "../grounding/grounding-service";
import { cancelOnlineValidation } from "../sidecar/sidecar-client";
import { toCatalogClone } from "../starting-paths/catalog-clone";
import { createNavigationHistory } from "../stores/navigation-history";
import { createAuthoringStore, type SectionId } from "../stores/sections";
import { STUDIO_AREAS, type StudioAreaId } from "../stores/studio-areas";
import { reportFinished, setNudgeListener, setTelemetryConsent } from "../telemetry/telemetry";
import { createRunsSession } from "../undo/runs-session";
import { AtomizeStudio } from "./AtomizeStudio";
import { CatalogArea } from "./CatalogArea";
import { dismissOverlay } from "./dismiss-overlay";
import { GenerateArea } from "./GenerateArea";
import { type GroundingSession, GroundingSettings } from "./GroundingSettings";
import { RunsArea } from "./RunsArea";
import { StartingPathPicker } from "./StartingPathPicker";
import { openTemplateReference, StudioSchemaReference, studioFieldPermalink } from "./StudioSchemaReference";
import { SchemaReferenceNavigation } from "./schema-reference-navigation";
import type { OnlineValidationSession, StoredOnlineValidation } from "./sections/ReviewSection";
import { TelemetryBanner } from "./TelemetryBanner";
import { UsageDataSettings } from "./UsageDataSettings";

type PendingStart =
  | { kind: "scratch" }
  | { kind: "clone"; item: Extract<CatalogItem, { kind: "template" }> }
  | { kind: "ai-draft"; template: TaskTemplate; workProject: string; groundingOptions?: GroundedFieldOptions }
  | { kind: "open"; template: TaskTemplate; path: string; source: string; flattened: boolean };

function AreaRail(props: { active: StudioAreaId; onSelect: (id: StudioAreaId) => void; collapsed: boolean; onToggleCollapsed: () => void; canGoBack: boolean; onBack: () => void }) {
  return (
    <nav
      class={`flex shrink-0 flex-col overflow-y-auto border-r border-slate-200 bg-white transition-[width] duration-150 dark:border-slate-800 dark:bg-slate-900 ${props.collapsed ? "w-16 items-center py-4" : "w-56 p-3"}`}
    >
      <button
        type="button"
        title={props.collapsed ? "Expand sidebar" : "Collapse sidebar"}
        aria-label={props.collapsed ? "Expand sidebar" : "Collapse sidebar"}
        class={`mb-2 grid place-items-center rounded-xl !border-0 !bg-transparent text-slate-400 !shadow-none hover:!bg-slate-100 dark:hover:!bg-slate-800 ${props.collapsed ? "size-11 self-center" : "size-9 self-end"}`}
        onClick={props.onToggleCollapsed}
      >
        {props.collapsed ? "»" : "«"}
      </button>
      <button
        type="button"
        title="Back"
        aria-label="Back"
        disabled={!props.canGoBack}
        class={`mb-3 flex items-center gap-2 rounded-xl !border-0 !bg-transparent text-sm font-semibold text-slate-600 !shadow-none transition hover:!bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:!bg-transparent dark:text-slate-300 dark:hover:!bg-slate-800 ${props.collapsed ? "size-11 justify-center self-center" : "px-3 py-2"}`}
        onClick={props.onBack}
      >
        <span aria-hidden="true">←</span>
        <Show when={!props.collapsed}>
          <span>Back</span>
        </Show>
      </button>
      <div class={`flex flex-col gap-1 ${props.collapsed ? "items-center" : ""}`}>
        <For each={STUDIO_AREAS}>
          {(area) => (
            <button
              type="button"
              title={props.collapsed ? area.label : undefined}
              aria-label={area.label}
              class={`flex items-center rounded-xl !border-0 !shadow-none transition ${props.collapsed ? "size-11 justify-center" : "gap-3 px-3 py-3 text-left"} ${props.active === area.id ? "!bg-indigo-50 font-semibold text-indigo-700 dark:!bg-indigo-950/60 dark:text-indigo-200" : "!bg-transparent text-slate-600 hover:!bg-slate-100 dark:text-slate-300 dark:hover:!bg-slate-800"}`}
              onClick={() => props.onSelect(area.id)}
            >
              <span class="text-lg">{area.icon}</span>
              <Show when={!props.collapsed}>
                <span class="text-sm">{area.label}</span>
              </Show>
            </button>
          )}
        </For>
      </div>
    </nav>
  );
}

function ShellHeader(props: { grounding: GroundingSession; sidecarAvailable: Accessor<boolean>; theme: Accessor<"light" | "dark">; onToggleTheme: () => void; manageProjectRequest: Accessor<number>; settingsRequest: Accessor<number>; onOpenSchemaReference: () => void }) {
  const [settingsOpen, setSettingsOpen] = createSignal(false);
  const [helpOpen, setHelpOpen] = createSignal(false);
  const [helpError, setHelpError] = createSignal("");
  createEffect(() => { if (props.manageProjectRequest() > 0) setSettingsOpen(true); });
  createEffect(() => { if (props.settingsRequest() > 0) setSettingsOpen(true); });
  let triggerRef: HTMLButtonElement | undefined;
  let panelRef: HTMLDivElement | undefined;
  let helpTriggerRef: HTMLButtonElement | undefined;
  let helpPanelRef: HTMLDivElement | undefined;
  dismissOverlay(settingsOpen, () => setSettingsOpen(false), () => [triggerRef, panelRef]);
  dismissOverlay(helpOpen, () => setHelpOpen(false), () => [helpTriggerRef, helpPanelRef]);
  return (
    <header class="flex h-[4.5rem] shrink-0 items-center justify-between gap-3 border-b border-slate-200 bg-white px-5 dark:border-slate-800 dark:bg-slate-900 sm:px-7">
      <div class="flex min-w-0 items-center gap-3">
        <div class="grid size-8 shrink-0 place-items-center rounded-lg bg-indigo-600 text-sm font-black text-white">A</div>
        <div class="min-w-0">
          <p class="truncate font-semibold tracking-tight text-slate-950 dark:text-white">Atomize</p>
          <p class="hidden text-xs text-slate-500 dark:text-slate-400 sm:block">Atomize Studio</p>
        </div>
      </div>
      <div class="flex items-center gap-3">
        <div class="relative">
          <button
            ref={triggerRef}
            class="flex items-center gap-2 rounded-xl !border-0 !bg-slate-100 px-3 py-2 text-sm font-semibold text-slate-700 !shadow-none hover:!bg-slate-200 dark:!bg-slate-800 dark:text-slate-200 dark:hover:!bg-slate-700"
            type="button"
            onClick={() => { setHelpOpen(false); setSettingsOpen((value) => !value); }}
            aria-expanded={settingsOpen()}
          >
            ⚙ Global Settings
          </button>
          <Show when={settingsOpen()}>
            <div ref={panelRef} class="absolute right-0 top-12 z-50 w-72 space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-2xl dark:border-slate-700 dark:bg-slate-900">
              <div>
                <p class="mb-2 text-xs font-bold tracking-widest text-slate-400 uppercase">Work project</p>
                <GroundingSettings session={props.grounding} sidecarAvailable={props.sidecarAvailable} openManagerRequest={props.manageProjectRequest} />
              </div>
              <div class="border-t border-slate-100 pt-3 dark:border-slate-800">
                <p class="mb-2 text-xs font-bold tracking-widest text-slate-400 uppercase">Usage data</p>
                <UsageDataSettings />
              </div>
              <div class="flex items-center justify-between border-t border-slate-100 pt-3 dark:border-slate-800">
                <span class="text-sm text-slate-600 dark:text-slate-300">Theme</span>
                <button
                  class="grid size-9 place-items-center rounded-lg !border-0 !bg-slate-100 text-slate-600 !shadow-none hover:!bg-slate-200 dark:!bg-slate-800 dark:text-slate-300 dark:hover:!bg-slate-700"
                  type="button"
                  onClick={props.onToggleTheme}
                  title="Toggle light/dark mode"
                  aria-label="Toggle light/dark mode"
                >
                  {props.theme() === "dark" ? "☀" : "☾"}
                </button>
              </div>
            </div>
          </Show>
        </div>
        <div class="relative">
          <button
            ref={helpTriggerRef}
            class="grid size-9 place-items-center rounded-xl !border-0 !bg-slate-100 text-sm font-bold text-slate-700 !shadow-none hover:!bg-slate-200 dark:!bg-slate-800 dark:text-slate-200 dark:hover:!bg-slate-700"
            type="button"
            aria-label="Help"
            title="Help"
            aria-expanded={helpOpen()}
            onClick={() => { setSettingsOpen(false); setHelpOpen((value) => !value); }}
          >?</button>
          <Show when={helpOpen()}>
            <div ref={helpPanelRef} class="absolute right-0 top-12 z-50 w-64 space-y-2 rounded-2xl border border-slate-200 bg-white p-3 shadow-2xl dark:border-slate-700 dark:bg-slate-900">
              <p class="px-2 pb-1 text-xs font-bold tracking-widest text-slate-400 uppercase">Help</p>
              <button
                class="flex w-full items-center justify-between rounded-lg !border-0 !bg-transparent px-3 py-2 text-left text-sm font-semibold text-slate-700 !shadow-none hover:!bg-slate-100 dark:text-slate-200 dark:hover:!bg-slate-800"
                type="button"
                onClick={() => { setHelpOpen(false); props.onOpenSchemaReference(); }}
              >Schema Reference <span aria-hidden="true">→</span></button>
              <button
                class="flex w-full items-center justify-between rounded-lg !border-0 !bg-transparent px-3 py-2 text-left text-sm font-semibold text-slate-700 !shadow-none hover:!bg-slate-100 dark:text-slate-200 dark:hover:!bg-slate-800"
                type="button"
                onClick={() => {
                  setHelpError("");
                  void openTemplateReference().then(() => setHelpOpen(false)).catch(() => setHelpError("We could not open the Template Reference in your browser. Try again."));
                }}
              >Template Reference <span aria-hidden="true">↗</span></button>
              <Show when={helpError()}><p role="alert" class="px-3 text-sm text-rose-700 dark:text-rose-300">{helpError()}</p></Show>
            </div>
          </Show>
        </div>
      </div>
    </header>
  );
}

export function StudioShell(props: { sidecarAvailable: Accessor<boolean>; diagnosticInitialSection?: SectionId }) {
  const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
  const [theme, setTheme] = createSignal<"light" | "dark">(prefersDark ? "dark" : "light");
  const toggleTheme = () => setTheme((value) => (value === "dark" ? "light" : "dark"));

  // Reflect the theme onto <html> so the App.css design tokens (used by .ui-input and the
  // Kobalte-backed controls) resolve to their dark values everywhere — including the Select
  // and Combobox listboxes, which Kobalte portals to <body>, outside this component's tree.
  createEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = theme();
    root.classList.toggle("dark", theme() === "dark");
  });

  const [activeArea, setActiveArea] = createSignal<StudioAreaId>("templates");
  const [railCollapsed, setRailCollapsed] = createSignal(true);

  const [surface, setSurface] = createSignal<"starting-paths" | "builder">(props.diagnosticInitialSection ? "builder" : "starting-paths");
  const [schemaReferenceOpen, setSchemaReferenceOpen] = createSignal(false);
  const [schemaReferenceTarget, setSchemaReferenceTarget] = createSignal<string>();
  let referenceReturnFocus: HTMLElement | undefined;
  let referenceReturnScroll = 0;
  let contentScroller: HTMLDivElement | undefined;
  const [isAIDraft, setIsAIDraft] = createSignal(false);
  const [openFilePath, setOpenFilePath] = createSignal<string>();
  const [hasActiveDraft, setHasActiveDraft] = createSignal(!!props.diagnosticInitialSection);
  const [pendingStart, setPendingStart] = createSignal<PendingStart>();
  const stores = createAuthoringStore();
  const history = createNavigationHistory();
  const [onlineValidationResult, setOnlineValidationResult] = createSignal<StoredOnlineValidation>();
  const [onlineValidationError, setOnlineValidationError] = createSignal("");
  const [onlineValidationRunning, setOnlineValidationRunning] = createSignal(false);
  const [activeValidationId, setActiveValidationId] = createSignal<string>();
  const [manageProjectRequest, setManageProjectRequest] = createSignal(0);
  const [settingsRequest, setSettingsRequest] = createSignal(0);
  const [nudgeVisible, setNudgeVisible] = createSignal(false);
  onMount(() => {
    setNudgeListener(() => setNudgeVisible(true));
    onCleanup(() => setNudgeListener(undefined));
  });
  const onlineValidation: OnlineValidationSession = {
    result: onlineValidationResult,
    error: onlineValidationError,
    running: onlineValidationRunning,
    activeId: activeValidationId,
    start: (id) => { setActiveValidationId(id); setOnlineValidationRunning(true); setOnlineValidationError(""); },
    complete: (value) => { setOnlineValidationResult(value); setOnlineValidationRunning(false); setActiveValidationId(undefined); },
    fail: (message) => { setOnlineValidationResult((current) => current ? { ...current, stale: true } : current); setOnlineValidationError(message); setOnlineValidationRunning(false); setActiveValidationId(undefined); },
    dismiss: () => { setOnlineValidationResult(undefined); setOnlineValidationError(""); },
  };
  // Template Diff baseline — fetched once per `origin` and cached for the authoring session,
  // reset (like Online Validation) whenever a Starting Path replaces the Authoring Store.
  const [originBaselineState, setOriginBaselineState] = createSignal<OriginBaselineState>({ phase: "idle" });
  let originBaselineToken = 0;
  const loadBaseline = async (origin: string) => {
    const token = ++originBaselineToken;
    setOriginBaselineState({ phase: "loading" });
    try {
      const result = await loadOriginBaseline(origin);
      if (token !== originBaselineToken) return;
      setOriginBaselineState(
        result.status === "resolved"
          ? { phase: "resolved", ref: origin, baseline: result.template }
          : { phase: "not-in-catalog", ref: origin },
      );
    } catch (error) {
      if (token !== originBaselineToken) return;
      setOriginBaselineState({ phase: "error", message: error instanceof Error ? error.message : "We could not load the original to compare against." });
    }
  };
  const clearOriginBaseline = () => {
    originBaselineToken++;
    setOriginBaselineState({ phase: "idle" });
  };
  const originBaseline: OriginBaselineSession = {
    state: originBaselineState,
    ensure: (origin) => {
      if (shouldLoadBaseline(originBaselineState(), origin)) void loadBaseline(origin);
    },
    refresh: (origin) => void loadBaseline(origin),
  };

  const clearOnlineValidation = () => {
    const id = activeValidationId();
    if (id) void cancelOnlineValidation(id);
    setActiveValidationId(undefined);
    setOnlineValidationRunning(false);
    setOnlineValidationResult(undefined);
    setOnlineValidationError("");
    clearOriginBaseline();
  };

  const currentLocation = () => ({ activeArea: activeArea(), surface: surface(), schemaReferenceOpen: schemaReferenceOpen(), schemaReferenceTarget: schemaReferenceTarget() });
  const openSchemaReference = (permalink?: string) => {
    if (!schemaReferenceOpen()) {
      referenceReturnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
      referenceReturnScroll = contentScroller?.scrollTop ?? 0;
      history.record(currentLocation());
    }
    setSchemaReferenceTarget(permalink);
    setSchemaReferenceOpen(true);
    reportFinished("schemaReference.open", {}, { outcome: "success" }, Date.now());
  };
  const navigateToArea = (id: StudioAreaId) => {
    if (id === activeArea() && !schemaReferenceOpen()) return;
    history.record(currentLocation());
    setSchemaReferenceOpen(false);
    setActiveArea(id);
  };
  const goBack = () => {
    const previous = history.goBack();
    if (!previous) return;
    const returningFromReference = schemaReferenceOpen() && !previous.schemaReferenceOpen;
    setActiveArea(previous.activeArea);
    setSurface(previous.surface);
    setSchemaReferenceTarget(previous.schemaReferenceTarget);
    setSchemaReferenceOpen(previous.schemaReferenceOpen ?? false);
    if (returningFromReference) requestAnimationFrame(() => {
      if (referenceReturnFocus?.isConnected) referenceReturnFocus.focus({ preventScroll: true });
      contentScroller?.scrollTo({ top: referenceReturnScroll, behavior: "instant" });
    });
  };
  // Entering a new draft invalidates any history accumulated by a previous one — the
  // only entry that still means anything afterward is where this draft was started from.
  const enterBuilderFrom = () => {
    history.clear();
    history.record(currentLocation());
  };
  // Back can leave an active draft parked at Starting Paths with the history stack exhausted
  // (e.g. after backing out through several Area switches) — with no Forward control, that
  // draft would otherwise become unreachable except through the discard-confirmation dialog.
  // This re-enters the builder the same way goBack would, without touching the Authoring Store.
  const resumeDraft = () => {
    history.record(currentLocation());
    setSurface("builder");
  };

  const [profiles, setProfiles] = createSignal<AzureDevOpsProfile[]>([]);
  const [grounded, setGrounded] = createSignal<GroundedFieldOptions>();
  const [selectedProfile, setSelectedProfile] = createSignal("");
  // Recent Generation Runs outlive any one area: Generate's result screen and the Runs Area share them.
  const runs = createRunsSession({ sidecarAvailable: props.sidecarAvailable, profile: () => selectedProfile() || undefined });
  createEffect(on(() => [props.sidecarAvailable(), selectedProfile()] as const, () => runs.reset()));
  const [groundingState, setGroundingState] = createSignal<"idle" | "loading" | "ready" | "error">("idle");
  const [groundingError, setGroundingError] = createSignal("");

  onMount(async () => {
    try { setProfiles(await listAzureDevOpsProfiles()); } catch { /* Connecting is optional. */ }
  });

  const loadGrounding = async (profile = selectedProfile()) => {
    if (!profile) { setGrounded(undefined); setGroundingState("idle"); return true; }
    if (!props.sidecarAvailable()) { setGroundingState("error"); setGroundingError("Grounding is unavailable while the companion process recovers."); return false; }
    setGroundingState("loading"); setGroundingError("");
    try { setGrounded(await loadGroundedFieldOptions(profile)); setGroundingState("ready"); return true; }
    catch (error) { setGroundingState("error"); setGroundingError(error instanceof Error ? error.message : "We could not get project choices right now."); return false; }
  };
  const grounding: GroundingSession = {
    profiles,
    selectedProfile,
    options: grounded,
    state: groundingState,
    error: groundingError,
    selectProfile: async (profile) => { setSelectedProfile(profile); return loadGrounding(profile); },
    refresh: () => loadGrounding(),
    addProject: async (project) => {
      await addAzureDevOpsProfile(project);
      const available = await listAzureDevOpsProfiles();
      setProfiles(available);
      setSelectedProfile(project.name);
      // `loadGrounding` reports its own failures through `groundingState`/`groundingError`
      // instead of throwing, so a credential-store failure right after adding the profile
      // would otherwise be swallowed here and never reach the Manage Projects form.
      if (!(await loadGrounding(project.name))) throw new Error(groundingError());
    },
    rotateToken: async (name, pat) => { await rotateAzureDevOpsToken(name, pat); },
    setDefault: async (name) => { await setDefaultConnectionProfile(name); setProfiles(await listAzureDevOpsProfiles()); },
    removeProject: async (name) => {
      await removeConnectionProfile(name);
      const available = await listAzureDevOpsProfiles();
      setProfiles(available);
      if (selectedProfile() === name) { setSelectedProfile(""); setGrounded(undefined); setGroundingState("idle"); }
    },
  };

  const startScratch = () => { clearOnlineValidation(); enterBuilderFrom(); setIsAIDraft(false); setOpenFilePath(undefined); stores.reset(); setSurface("builder"); setHasActiveDraft(true); };
  const startCatalogClone = (item: Extract<CatalogItem, { kind: "template" }>) => { clearOnlineValidation(); enterBuilderFrom(); setIsAIDraft(false); setOpenFilePath(undefined); stores.loadTemplate(toCatalogClone(item)); setSurface("builder"); setActiveArea("templates"); setHasActiveDraft(true); };
  const startAIDraft = (template: TaskTemplate, workProject: string, groundingOptions?: GroundedFieldOptions) => {
    clearOnlineValidation();
    enterBuilderFrom();
    setIsAIDraft(true);
    setOpenFilePath(undefined);
    stores.loadTemplate(template);
    if (workProject) {
      setSelectedProfile(workProject);
      // The AI draft flow already resolved this profile's token and fetched grounding once;
      // reuse that result instead of triggering a second OS credential-store read here.
      if (groundingOptions) { setGrounded(groundingOptions); setGroundingState("ready"); }
      else void loadGrounding(workProject);
    }
    setSurface("builder");
    setHasActiveDraft(true);
  };
  const startOpen = (template: TaskTemplate, path: string, source: string, flattened: boolean) => { clearOnlineValidation(); enterBuilderFrom(); setIsAIDraft(false); setOpenFilePath(path); stores.loadTemplate(template, flattened ? undefined : source, flattened); setSurface("builder"); setHasActiveDraft(true); };
  const discardDraft = () => { clearOnlineValidation(); history.clear(); setIsAIDraft(false); setOpenFilePath(undefined); stores.reset(); setSurface("starting-paths"); setHasActiveDraft(false); };

  const runPendingStart = (start: PendingStart) => {
    if (start.kind === "scratch") startScratch();
    else if (start.kind === "clone") startCatalogClone(start.item);
    else if (start.kind === "ai-draft") startAIDraft(start.template, start.workProject, start.groundingOptions);
    else startOpen(start.template, start.path, start.source, start.flattened);
  };
  // Every Starting Path replaces the Authoring Store's content the same way Discard does, so
  // any of them reachable while a draft is already active — not just Catalog Clone via the
  // Catalog Area — needs the same discard confirmation before it overwrites in-progress work.
  const requestStart = (start: PendingStart) => {
    if (hasActiveDraft()) { setPendingStart(start); return; }
    runPendingStart(start);
  };
  const requestScratch = () => requestStart({ kind: "scratch" });
  const requestCatalogClone = (item: Extract<CatalogItem, { kind: "template" }>) => requestStart({ kind: "clone", item });
  const requestAIDraft = (template: TaskTemplate, workProject: string, groundingOptions?: GroundedFieldOptions) => requestStart({ kind: "ai-draft", template, workProject, groundingOptions });
  const requestOpen = (template: TaskTemplate, path: string, source: string, flattened: boolean) => requestStart({ kind: "open", template, path, source, flattened });

  return (
    <div class={`flex h-screen flex-col overflow-hidden bg-slate-100 text-slate-900 dark:bg-slate-950 dark:text-slate-100 ${theme() === "dark" ? "dark" : ""}`} data-theme={theme()}>
      <ShellHeader grounding={grounding} sidecarAvailable={props.sidecarAvailable} theme={theme} onToggleTheme={toggleTheme} manageProjectRequest={manageProjectRequest} settingsRequest={settingsRequest} onOpenSchemaReference={openSchemaReference} />
      <Show when={nudgeVisible()}>
        <TelemetryBanner
          onEnable={() => { setNudgeVisible(false); void setTelemetryConsent("enable").catch(() => undefined); }}
          onNotNow={() => setNudgeVisible(false)}
          onSettings={() => { setNudgeVisible(false); setSettingsRequest((request) => request + 1); }}
        />
      </Show>
      {/* The header and Area Rail stay put; only the content column scrolls. */}
      <div class="flex min-h-0 flex-1">
        <AreaRail active={activeArea()} onSelect={navigateToArea} collapsed={railCollapsed()} onToggleCollapsed={() => setRailCollapsed((value) => !value)} canGoBack={history.canGoBack()} onBack={goBack} />
        <div ref={contentScroller} class="min-w-0 flex-1 overflow-y-auto" style={{ "--sr-viewport-height": "calc(100dvh - 4.5rem)" }}>
          <Show when={schemaReferenceOpen()}>
            <StudioSchemaReference permalink={schemaReferenceTarget()} />
          </Show>
          <div hidden={schemaReferenceOpen()}>
          <Show when={activeArea() === "templates"}>
            <Show
              when={surface() === "builder"}
              fallback={
                <StartingPathPicker
                  onScratch={requestScratch}
                  onBrowseCatalog={() => navigateToArea("catalog")}
                  onAIDraft={requestAIDraft}
                  onOpen={requestOpen}
                  catalogAvailable={props.sidecarAvailable}
                  hasActiveDraft={hasActiveDraft}
                  activeDraftName={() => stores["basic-info"].fields.name}
                  onResumeDraft={resumeDraft}
                />
              }
            >
              <SchemaReferenceNavigation.Provider value={{ open: (path, tab) => openSchemaReference(studioFieldPermalink(path, tab)) }}>
              <AtomizeStudio
                stores={stores}
                onDiscard={discardDraft}
                initialSection={props.diagnosticInitialSection}
                aiDraftReady={isAIDraft()}
                openFilePath={openFilePath()}
                grounding={grounding}
                sidecarAvailable={props.sidecarAvailable}
                onlineValidation={onlineValidation}
                originBaseline={originBaseline}
                onManageProjects={() => setManageProjectRequest((request) => request + 1)}
              />
              </SchemaReferenceNavigation.Provider>
            </Show>
          </Show>
          <Show when={activeArea() === "generate"}>
            <GenerateArea sidecarAvailable={props.sidecarAvailable} grounding={grounding} runs={runs} />
          </Show>
          <Show when={activeArea() === "runs"}>
            <RunsArea sidecarAvailable={props.sidecarAvailable} grounding={grounding} runs={runs} onManageProjects={() => setManageProjectRequest((request) => request + 1)} />
          </Show>
          <Show when={activeArea() === "catalog"}>
            <CatalogArea sidecarAvailable={props.sidecarAvailable} onClone={requestCatalogClone} />
          </Show>
          </div>
        </div>
      </div>
      <Show when={pendingStart()}>
        {(startAccessor) => {
          const start = startAccessor();
          return (
            <div class="fixed inset-0 z-50 grid place-items-center bg-slate-950/50 p-5" role="presentation">
              <section class="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl dark:bg-slate-900" role="dialog" aria-modal="true" aria-labelledby="new-draft-reset-title">
                <h2 id="new-draft-reset-title" class="text-xl font-bold text-slate-950 dark:text-white">Discard your in-progress Template?</h2>
                <p class="mt-2 text-sm leading-6 text-slate-600 dark:text-slate-300">
                  {start.kind === "clone"
                    ? `Cloning "${start.item.displayName}" replaces everything you have entered. This cannot be undone.`
                    : "Starting a new Template replaces everything you have entered. This cannot be undone."}
                </p>
                <div class="mt-6 flex justify-end gap-3">
                  <button class="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold dark:border-slate-700" type="button" onClick={() => setPendingStart(undefined)}>Cancel</button>
                  <button class="rounded-lg !border-0 !bg-rose-600 px-4 py-2 text-sm font-semibold !text-white !shadow-none hover:!bg-rose-500" type="button" onClick={() => { runPendingStart(start); setPendingStart(undefined); }}>Discard and continue</button>
                </div>
              </section>
            </div>
          );
        }}
      </Show>
    </div>
  );
}
