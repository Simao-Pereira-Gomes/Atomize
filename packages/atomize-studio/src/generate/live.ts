// Real Generate types/parsers for Live Preview + Execute (issue #138) — the sidecar-agnostic
// counterpart to preview.ts's Mock Preview types. Frontend-local mirrors of atomize-core's
// WorkItem/AtomizationReport/ProgressEvent shapes, since atomize-studio doesn't depend on atomize-core.

/** `taskCount`: how many child Tasks the Parent Work Item has, when Azure DevOps reported it. */
export type GenerateWorkItem = { id: string; title: string; url?: string; type?: string; state?: string; areaPath?: string; taskCount?: number };

/** A Task a dry run would create; atomize-core reports these as `tasksCalculated`, leaving `tasksCreated` empty. */
export type GeneratePlannedTask = { title: string; estimation?: number };

/** A child Task a resume found for a planned Task, or a child no planned Task matched. `url` opens it. */
export type GenerateExistingTask = { title: string; workItemId: string; url?: string };

/** A resumed Parent Work Item: the planned Tasks that already exist (the rest are `tasksPlanned`), children not in the plan, and whether nothing was missing. */
export type GenerateResumePlan = { existing: GenerateExistingTask[]; notInPlan: GenerateExistingTask[]; complete: boolean };

/** A child Task a Plan Drift entry is about; `url` opens it. */
export type GenerateDriftedTask = { title: string; workItemId: string; url?: string };

/**
 * atomize-core's PlanDrift: how a Parent Work Item's Atomize-created Tasks differ from today's plan.
 * Present with nothing in it means "no drift".
 */
export type GeneratePlanDrift = {
  estimate: Array<GenerateDriftedTask & { current?: number; planned: number }>;
  estimateUnit?: string;
  /** `recorded`: the other Revisions the Tasks came from; null is a Task recording none. */
  revision?: { current: string; recorded: Array<string | null> };
  missing: Array<{ title: string }>;
  notInPlan: GenerateDriftedTask[];
  /** Other Templates that made some of the Tasks; those are not compared. */
  otherTemplates: string[];
  unresolvedEstimate?: { action: "blank" | "skip"; reason: string };
};

/** A Parent Work Item excludeIfHasTasks skipped, which has no result row, and its Plan Drift. */
export type GenerateSkippedDrift = { parentId: string; title: string; planDrift: GeneratePlanDrift };

export type GenerateResultRow = {
  parent: GenerateWorkItem;
  tasksCreated: GenerateWorkItem[];
  tasksPlanned: GeneratePlannedTask[];
  success: boolean;
  error?: string;
  estimateUnit?: string;
  /** The run stopped while this Parent's Tasks were being created; those created are kept. */
  stoppedEarly?: boolean;
  resume?: GenerateResumePlan;
  /** Dry runs only; absent when the Parent Work Item has no Atomize-created Tasks. */
  planDrift?: GeneratePlanDrift;
};

/** Why a run stopped before finishing, and the Parent Work Items it never started. */
export type GenerateStopped = { reason: "cancelled" | "timedOut"; message: string; parentsNotStarted: string[] };

/** A Parent Work Item excludeIfHasTasks skipped that looks partly created: some planned Tasks exist, some don't. */
export type GeneratePartlyCreated = { parentId: string; title: string; tasksExisting: number; tasksPlanned: number };

export type GenerateReport = {
  parentsProcessed: number;
  parentsSuccess: number;
  parentsFailed: number;
  tasksCreated: number;
  tasksPlanned: number;
  results: GenerateResultRow[];
  stopped?: GenerateStopped;
  partlyCreated: GeneratePartlyCreated[];
  skippedPlanDrift: GenerateSkippedDrift[];
  /** Dry runs only: how many matched Parent Work Items, skipped ones included, have any Plan Drift. */
  parentsWithDrift?: number;
  /** Resume only: a note per Parent whose Tasks record a different Template than the one used. Absent when none. */
  templateWarnings?: string[];
  /** The Generation Run's id, written on every Task it created; absent for a dry run. */
  runId?: string;
};

export type GenerateProgressEventType =
  | "query_start" | "query_complete" | "parent_start" | "parent_complete" | "parent_error" | "task_created";

export type GenerateProgressEvent = {
  type: GenerateProgressEventType;
  parent?: GenerateWorkItem;
  task?: GenerateWorkItem;
  error?: string;
  totalParents?: number;
  completedParents?: number;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function parseWorkItem(value: unknown): GenerateWorkItem | undefined {
  if (!isRecord(value) || typeof value.id !== "string" || typeof value.title !== "string") return undefined;
  return {
    id: value.id,
    title: value.title,
    url: typeof value.url === "string" ? value.url : undefined,
    type: typeof value.type === "string" ? value.type : undefined,
    state: typeof value.state === "string" ? value.state : undefined,
    areaPath: typeof value.areaPath === "string" ? value.areaPath : undefined,
    ...(typeof value.childCount === "number" ? { taskCount: value.childCount } : {}),
  };
}

function parseWorkItems(value: unknown): GenerateWorkItem[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const parsed = parseWorkItem(item);
    return parsed ? [parsed] : [];
  });
}

/** Parses `generate_query_parents`' response into the Parent Work Items a Generate Scope's Work Item Browser can pick from. */
export function parseGenerateParents(value: unknown): GenerateWorkItem[] {
  if (!isRecord(value) || !Array.isArray(value.parents)) {
    throw new Error("Atomize Studio received an unexpected response while fetching Parent Work Items.");
  }
  return parseWorkItems(value.parents);
}

function parsePlannedTasks(value: unknown): GeneratePlannedTask[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((task) => isRecord(task) && typeof task.title === "string"
    ? [{ title: task.title, estimation: typeof task.estimation === "number" ? task.estimation : undefined }]
    : []);
}

function parseExistingTasks(value: unknown): GenerateExistingTask[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((task) => isRecord(task) && typeof task.title === "string" && typeof task.workItemId === "string"
    ? [{ title: task.title, workItemId: task.workItemId, ...(typeof task.url === "string" ? { url: task.url } : {}) }]
    : []);
}

function parseResumePlan(value: unknown): GenerateResumePlan | undefined {
  if (!isRecord(value)) return undefined;
  return { existing: parseExistingTasks(value.existing), notInPlan: parseExistingTasks(value.notInPlan), complete: value.complete === true };
}

function parseDriftedTask(value: unknown): GenerateDriftedTask | undefined {
  return parseExistingTasks([value])[0];
}

function parsePlanDrift(value: unknown): GeneratePlanDrift | undefined {
  if (!isRecord(value)) return undefined;
  const list = (items: unknown): unknown[] => (Array.isArray(items) ? items : []);
  const { revision, unresolvedEstimate: unresolved } = value;
  return {
    estimate: list(value.estimate).flatMap((entry) => {
      const task = parseDriftedTask(entry);
      if (!task || !isRecord(entry) || typeof entry.planned !== "number") return [];
      return [{ ...task, ...(typeof entry.current === "number" ? { current: entry.current } : {}), planned: entry.planned }];
    }),
    ...(typeof value.estimateUnit === "string" ? { estimateUnit: value.estimateUnit } : {}),
    ...(isRecord(revision) && typeof revision.current === "string"
      ? { revision: { current: revision.current, recorded: list(revision.recorded).filter((r): r is string | null => r === null || typeof r === "string") } }
      : {}),
    missing: list(value.missing).flatMap((task) => (isRecord(task) && typeof task.title === "string" ? [{ title: task.title }] : [])),
    notInPlan: parseExistingTasks(value.notInPlan),
    otherTemplates: list(value.otherTemplates).filter((name): name is string => typeof name === "string"),
    ...(isRecord(unresolved) && (unresolved.action === "blank" || unresolved.action === "skip") && typeof unresolved.reason === "string"
      ? { unresolvedEstimate: { action: unresolved.action, reason: unresolved.reason } }
      : {}),
  };
}

function parseSkippedDrift(value: unknown): GenerateSkippedDrift[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((parent) => {
    if (!isRecord(parent) || typeof parent.parentId !== "string" || typeof parent.title !== "string") return [];
    const planDrift = parsePlanDrift(parent.planDrift);
    return planDrift ? [{ parentId: parent.parentId, title: parent.title, planDrift }] : [];
  });
}

function parseStopped(value: unknown): GenerateStopped | undefined {
  if (!isRecord(value) || (value.reason !== "cancelled" && value.reason !== "timedOut")) return undefined;
  return {
    reason: value.reason,
    message: typeof value.message === "string" ? value.message : "",
    parentsNotStarted: Array.isArray(value.parentsNotStarted) ? value.parentsNotStarted.filter((id): id is string => typeof id === "string") : [],
  };
}

function parsePartlyCreated(value: unknown): GeneratePartlyCreated[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((parent) => isRecord(parent)
    && typeof parent.parentId === "string" && typeof parent.title === "string"
    && typeof parent.tasksExisting === "number" && typeof parent.tasksPlanned === "number"
    ? [{ parentId: parent.parentId, title: parent.title, tasksExisting: parent.tasksExisting, tasksPlanned: parent.tasksPlanned }]
    : []);
}

function parseTemplateWarnings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((note): note is string => typeof note === "string") : [];
}

function parseResultRow(value: unknown): GenerateResultRow | undefined {
  if (!isRecord(value)) return undefined;
  const parent = parseWorkItem(value.parent);
  if (!parent) return undefined;
  const planDrift = parsePlanDrift(value.planDrift);
  return {
    parent,
    tasksCreated: parseWorkItems(value.tasksCreated),
    tasksPlanned: parsePlannedTasks(value.tasksCalculated),
    success: value.success === true,
    error: typeof value.error === "string" ? value.error : undefined,
    estimateUnit: typeof value.estimateUnit === "string" ? value.estimateUnit : undefined,
    ...(value.stoppedEarly === true ? { stoppedEarly: true } : {}),
    ...(parseResumePlan(value.resume) ? { resume: parseResumePlan(value.resume) } : {}),
    ...(planDrift ? { planDrift } : {}),
  };
}

/** Parses `generate_run`'s response (dry-run or live) into a Generate Report. */
export function parseGenerateReport(value: unknown): GenerateReport {
  if (!isRecord(value) || !isRecord(value.report)) {
    throw new Error("Atomize Studio received an unexpected response while running Generate.");
  }
  const report = value.report;
  const results = Array.isArray(report.results)
    ? report.results.flatMap((row) => { const parsed = parseResultRow(row); return parsed ? [parsed] : []; })
    : [];
  return {
    parentsProcessed: typeof report.parentsProcessed === "number" ? report.parentsProcessed : results.length,
    parentsSuccess: typeof report.parentsSuccess === "number" ? report.parentsSuccess : results.filter((row) => row.success).length,
    parentsFailed: typeof report.parentsFailed === "number" ? report.parentsFailed : results.filter((row) => !row.success).length,
    tasksCreated: typeof report.tasksCreated === "number" ? report.tasksCreated : results.reduce((sum, row) => sum + row.tasksCreated.length, 0),
    tasksPlanned: typeof report.tasksCalculated === "number" ? report.tasksCalculated : results.reduce((sum, row) => sum + row.tasksPlanned.length, 0),
    results,
    ...(parseStopped(report.stopped) ? { stopped: parseStopped(report.stopped) } : {}),
    partlyCreated: parsePartlyCreated(report.partlyCreated),
    skippedPlanDrift: parseSkippedDrift(report.skippedPlanDrift),
    ...(typeof report.parentsWithDrift === "number" ? { parentsWithDrift: report.parentsWithDrift } : {}),
    ...(parseTemplateWarnings(report.templateWarnings).length > 0 ? { templateWarnings: parseTemplateWarnings(report.templateWarnings) } : {}),
    ...(typeof report.runId === "string" && report.runId !== "" ? { runId: report.runId } : {}),
  };
}

/** Parses one `generate-run-progress` event payload, tolerating unknown/malformed shapes by returning undefined. */
export function parseGenerateProgressEvent(value: unknown): GenerateProgressEvent | undefined {
  if (!isRecord(value) || typeof value.type !== "string") return undefined;
  return {
    type: value.type as GenerateProgressEventType,
    parent: parseWorkItem(value.parent),
    task: parseWorkItem(value.task),
    error: typeof value.error === "string" ? value.error : undefined,
    totalParents: typeof value.totalParents === "number" ? value.totalParents : undefined,
    completedParents: typeof value.completedParents === "number" ? value.completedParents : undefined,
  };
}
