import { TemplateDocument } from "@sppg2001/atomize-core/templates/template-document";
import {
  CURRENT_TEMPLATE_FORMAT_VERSION,
  copyCount,
  type EstimationConfig,
  type FilterCriteria,
  isConvertibleParentEstimate,
  type Metadata,
  normalizeEstimationPercentages,
  type TaskDefaults,
  TaskDefaultsSchema,
  type TaskDefinition,
  type TaskTemplate,
  TaskTemplateSchema,
  type ValidationConfig,
} from "@sppg2001/atomize-schema";
import { createSignal } from "solid-js";
import { createStore, reconcile } from "solid-js/store";

export type SectionId = "basic-info" | "filter" | "task-defaults" | "tasks" | "estimation" | "validation" | "metadata" | "review";
export type AuthoringSectionId = Exclude<SectionId, "review">;
export type Errors = Partial<Record<string, string>>;

export const SECTION_META: { id: SectionId; label: string; description: string }[] = [
  { id: "basic-info", label: "Basic Info", description: "Name the template and add the metadata people need before using it." },
  { id: "filter", label: "Filter", description: "Define which Azure DevOps work items this template can apply to." },
  { id: "task-defaults", label: "Task Defaults", description: "Set tags, assignment, priority, activity and custom fields once for every Task." },
  { id: "tasks", label: "Tasks", description: "Define the child work items this template generates." },
  { id: "estimation", label: "Estimation", description: "Map parent estimates into generated task estimates." },
  { id: "validation", label: "Validation", description: "Set the guardrails that keep generated tasks within expected bounds." },
  { id: "metadata", label: "Metadata", description: "Add classification and guidance for template discovery and review." },
  { id: "review", label: "Review", description: "Review the completed Template and its Atomize YAML before saving." },
];

type BasicInfoFields = {
  name: string;
  description: string;
  category: string;
  author: string;
  tags: string[];
  version: string;
};

type BasicInfoAdvanced = Pick<TaskTemplate, "formatVersion" | "created" | "lastModified" | "extends" | "mixins" | "origin" | "taskType">;

type FilterFields = {
  filterMode: "build" | "query";
  workItemTypes: string[];
  states: string[];
  statesExclude: string[];
  team: string;
  areaPaths: string[];
  iterations: string[];
  tagsInclude: string[];
  tagsExclude: string[];
  excludeIfHasTasks: boolean;
  assignedTo: string[];
  savedQueryIds: string[];
};

type FilterAdvanced = Omit<
  FilterCriteria,
  | "workItemTypes"
  | "states"
  | "statesExclude"
  | "team"
  | "areaPaths"
  | "iterations"
  | "tags"
  | "excludeIfHasTasks"
  | "assignedTo"
  | "savedQuery"
>;

type TaskFields = {
  id: string;
  title: string;
  description: string;
  estimationPercent: string;
  tags: string[];
  /** How many identical Tasks the definition generates; blank means one. */
  repeat: string;
};

export type EditableTask = {
  /** UI-only identity: never serialised as the Atomize task id. */
  key: string;
  fields: TaskFields;
  advanced: Omit<TaskDefinition, keyof TaskFields>;
};

type TasksFields = {
  items: EditableTask[];
};

function isRepeatCount(value: string): boolean {
  const numeric = optionalNumber(value);
  return numeric === undefined || (Number.isInteger(numeric) && numeric >= 1);
}

/** The `repeat` a task writes: undefined for a single Task, so one copy never appears in the YAML. */
function repeatValue(task: EditableTask): number | undefined {
  const numeric = optionalNumber(task.fields.repeat);
  return numeric === undefined || numeric === 1 ? undefined : numeric;
}

/** How many Tasks the definition generates; an invalid count is reported by validate() and counts once. */
export function taskCopies(task: EditableTask): number {
  return isRepeatCount(task.fields.repeat) ? copyCount({ repeat: repeatValue(task) }) : 1;
}

/** The percent the tasks allocate, counting each copy of a repeated task. */
export function tasksPercentageTotal(items: readonly EditableTask[]): number {
  return items.reduce((sum, task) => sum + (Number(task.fields.estimationPercent) || 0) * taskCopies(task), 0);
}

/** Task IDs the task with `key` may depend on: every other identified task that isn't repeated. */
export function dependencyCandidates(items: readonly EditableTask[], key: string): string[] {
  return items
    .filter((item) => item.key !== key && item.fields.id && taskCopies(item) === 1)
    .map((item) => item.fields.id);
}

export type ConversionKind = "none" | "factor" | "table";
export type ConversionRow = { key: string; hours: string };

type EstimationFields = {
  strategy: "percentage";
  source: string;
  conversionKind: ConversionKind;
  factor: string;
  tableRows: ConversionRow[];
  multipliers: boolean;
  /** "custom" when the Template overrides the child type or the Task estimate fields. */
  targetMode: "default" | "custom";
  targetFields: string[];
  /** "" means the default ("auto"), so nothing is written to the Template. */
  normalize: "" | "auto" | "always" | "never";
  rounding: "none" | "nearest" | "up" | "down";
  minimumTaskEstimate: string;
  ifParentHasNoEstimation: "" | "skip" | "warn" | "use-default";
  defaultParentEstimation: string;
};

type EstimationAdvanced = Omit<
  EstimationConfig,
  keyof EstimationFields | "strategy" | "conversion" | "minimumTaskPoints"
>;

export type CustomFieldValue = string | number | boolean;

type TaskDefaultsFields = {
  tags: string[];
  assignTo: string;
  priority: string;
  activity: string;
  customFields: Record<string, CustomFieldValue>;
};

type RequiredTaskFields = { title: string; id: string };

type ValidationFields = {
  mode: "" | "strict" | "lenient";
  totalEstimationMustBe: string;
  totalEstimationRangeMin: string;
  totalEstimationRangeMax: string;
  minTasks: string;
  maxTasks: string;
  maxRepeat: string;
  taskEstimationRangeMin: string;
  taskEstimationRangeMax: string;
  requiredTasks: RequiredTaskFields[];
};

type ValidationAdvanced = Omit<
  ValidationConfig,
  | "mode"
  | "totalEstimationMustBe"
  | "totalEstimationRange"
  | "minTasks"
  | "maxTasks"
  | "maxRepeat"
  | "taskEstimationRange"
  | "requiredTasks"
>;

type MetadataFields = {
  estimationGuidelines: string;
  notes: string;
};

type MetadataAdvanced = Omit<Metadata, keyof MetadataFields>;

const defaultBasicInfo = (): BasicInfoFields => ({
  name: "",
  description: "",
  category: "",
  author: "",
  tags: [],
  version: "",
});

const defaultFilter = (): FilterFields => ({
  filterMode: "build",
  workItemTypes: [],
  states: [],
  statesExclude: [],
  team: "",
  areaPaths: [],
  iterations: [],
  tagsInclude: [],
  tagsExclude: [],
  excludeIfHasTasks: true,
  assignedTo: [],
  savedQueryIds: [],
});

const defaultTask = (): EditableTask => ({
  key: crypto.randomUUID(),
  fields: {
    id: "",
    title: "",
    description: "",
    estimationPercent: "",
    tags: [],
    repeat: "",
  },
  advanced: {},
});

const defaultTasks = (): TasksFields => ({
  items: [defaultTask()],
});

const defaultTaskDefaults = (): TaskDefaultsFields => ({
  tags: [],
  assignTo: "",
  priority: "",
  activity: "",
  customFields: {},
});

const defaultEstimation = (): EstimationFields => ({
  strategy: "percentage",
  source: "",
  conversionKind: "none",
  factor: "",
  tableRows: [],
  multipliers: false,
  targetMode: "default",
  targetFields: [],
  normalize: "",
  rounding: "none",
  minimumTaskEstimate: "",
  ifParentHasNoEstimation: "",
  defaultParentEstimation: "",
});

const defaultValidation = (): ValidationFields => ({
  mode: "",
  totalEstimationMustBe: "",
  totalEstimationRangeMin: "",
  totalEstimationRangeMax: "",
  minTasks: "",
  maxTasks: "",
  maxRepeat: "",
  taskEstimationRangeMin: "",
  taskEstimationRangeMax: "",
  requiredTasks: [],
});

const defaultMetadata = (): MetadataFields => ({
  estimationGuidelines: "",
  notes: "",
});

function nonEmpty(value: string): string | undefined {
  const trimmed = value.trim();
  return trimmed === "" ? undefined : trimmed;
}

function nonEmptyArray<T>(value: T[]): T[] | undefined {
  return value.length > 0 ? value : undefined;
}

function optionalNumber(value: string): number | undefined {
  const trimmed = value.trim();
  return trimmed === "" ? undefined : Number(trimmed);
}

/** A Parent Estimate typed into a text field: numbers stay numeric, anything else is a category such as "M". */
function optionalParentEstimate(value: string): number | string | undefined {
  const trimmed = value.trim();
  if (trimmed === "") return undefined;
  const numeric = Number(trimmed);
  return Number.isFinite(numeric) ? numeric : trimmed;
}

function isNonNegativeNumber(value: string): boolean {
  const numeric = optionalNumber(value);
  return numeric === undefined || (!Number.isNaN(numeric) && numeric >= 0);
}

function isPercentage(value: string): boolean {
  const numeric = optionalNumber(value);
  return numeric === undefined || (!Number.isNaN(numeric) && numeric >= 0 && numeric <= 100);
}

function isNonNegativeEstimationTotal(value: string): boolean {
  const numeric = optionalNumber(value);
  return numeric === undefined || (!Number.isNaN(numeric) && numeric >= 0);
}

function isOrderedRange(min: string, max: string): boolean {
  const minValue = optionalNumber(min);
  const maxValue = optionalNumber(max);
  return minValue === undefined || maxValue === undefined || minValue <= maxValue;
}

function isNonNegativeInteger(value: string): boolean {
  const numeric = optionalNumber(value);
  return numeric === undefined || (Number.isInteger(numeric) && numeric >= 0);
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function clearErrors(errors: Errors, setErrors: (value: Errors) => void) {
  if (Object.keys(errors).length > 0) setErrors({});
}

function makeBasicInfo() {
  const [fields, set] = createStore(defaultBasicInfo());
  const [advanced, setAdvanced] = createStore<BasicInfoAdvanced>({});
  const [errors, setErrors] = createStore<Errors>({});
  const replace = (next: BasicInfoFields, nextAdvanced: BasicInfoAdvanced = {}) => {
    set(reconcile(next));
    setAdvanced(reconcile(nextAdvanced));
    clearErrors(errors, (value) => setErrors(reconcile(value)));
  };
  const validate = () => setErrors("name", fields.name.trim() === "" ? "Name is required" : undefined);
  const isValid = () => !errors.name && fields.name.trim() !== "";
  return { fields, set, advanced, setAdvanced, replace, errors, validate, isValid };
}

function makeFilter() {
  const [fields, set] = createStore(defaultFilter());
  const [advanced, setAdvanced] = createStore<FilterAdvanced>({});
  const [errors, setErrors] = createStore<Errors>({});
  const replace = (next: FilterFields, nextAdvanced: FilterAdvanced = {}) => {
    set(reconcile(next));
    setAdvanced(reconcile(nextAdvanced));
    clearErrors(errors, (value) => setErrors(reconcile(value)));
  };
  const validate = () => {
    setErrors(
      "savedQueryIds",
      fields.filterMode === "query" && fields.savedQueryIds.length !== 1 ? "Select exactly one saved query" : undefined,
    );
  };
  const isValid = () => fields.filterMode === "build" || fields.savedQueryIds.length === 1;
  return { fields, set, advanced, setAdvanced, replace, errors, validate, isValid };
}

/** The Task Defaults block the fields describe, or undefined when nothing is set so it is never written empty. */
function buildTaskDefaults(fields: TaskDefaultsFields, advanced: Record<string, unknown>): TaskDefaults | undefined {
  const customFields = Object.keys(fields.customFields).length > 0 ? { ...fields.customFields } : undefined;
  const block = omitUndefined({
    ...advanced,
    tags: nonEmptyArray([...fields.tags]),
    assignTo: nonEmpty(fields.assignTo),
    priority: optionalNumber(fields.priority),
    activity: nonEmpty(fields.activity),
    customFields,
  });
  return Object.keys(block).length > 0 ? (block as TaskDefaults) : undefined;
}

function makeTaskDefaults() {
  const [fields, set] = createStore(defaultTaskDefaults());
  const [advanced, setAdvanced] = createStore<Record<string, unknown>>({});
  const [errors, setErrors] = createStore<Errors>({});
  const replace = (next: TaskDefaultsFields, nextAdvanced: Record<string, unknown> = {}) => {
    set(reconcile(next));
    setAdvanced(reconcile(nextAdvanced));
    clearErrors(errors, (value) => setErrors(reconcile(value)));
  };
  /** Replaces every custom field at once: a store setter would merge, so a removed field would stay. */
  const setCustomFields = (next: Record<string, CustomFieldValue> | undefined) => set("customFields", reconcile(next ?? {}));
  /** Problems keyed by the field they are about, so the section shows each beside its field. */
  const problems = (): Errors => {
    const found: Errors = {};
    const result = TaskDefaultsSchema.safeParse(buildTaskDefaults(fields, advanced) ?? {});
    if (result.success) return found;
    for (const issue of result.error.issues) {
      const key = typeof issue.path[0] === "string" ? issue.path[0] : "block";
      found[key] ??= issue.message;
    }
    return found;
  };
  const validate = () => {
    const found = problems();
    setErrors(reconcile({
      ...found,
      priority: !isNonNegativeNumber(fields.priority) || Number.isNaN(optionalNumber(fields.priority)) ? "Must be a number" : found.priority,
    }));
  };
  const isValid = () => Object.keys(problems()).length === 0 && !Number.isNaN(optionalNumber(fields.priority));
  /** What each Task inherits from the block, for greyed placeholders. Never written into Tasks. */
  const inherited = (): InheritedTaskDefaults => ({
    tags: [...fields.tags],
    assignTo: fields.assignTo.trim() || undefined,
    priority: fields.priority.trim() || undefined,
    activity: fields.activity.trim() || undefined,
    customFields: { ...(fields.customFields ?? {}) },
  });
  return { fields, set, setCustomFields, advanced, replace, errors, validate, isValid, inherited };
}

/** What every Task inherits from the Task Defaults block. */
export type InheritedTaskDefaults = {
  tags: string[];
  assignTo: string | undefined;
  priority: string | undefined;
  activity: string | undefined;
  customFields: Record<string, CustomFieldValue>;
};

/** Inherited values when there is no Task Defaults block. */
export const NO_INHERITED_DEFAULTS: InheritedTaskDefaults = { tags: [], customFields: {}, assignTo: undefined, priority: undefined, activity: undefined };

/** Inherited custom fields a Task has not set itself: the ones still shown as placeholders. */
export function inheritedCustomFields(inherited: Record<string, CustomFieldValue>, own: Record<string, CustomFieldValue> | undefined): Record<string, CustomFieldValue> {
  return Object.fromEntries(Object.entries(inherited).filter(([name]) => !(own && name in own)));
}

function makeTasks() {
  const [fields, set] = createStore(defaultTasks());
  const [errors, setErrors] = createStore<Errors>({});
  const replace = (next: TasksFields) => {
    set(reconcile(next));
    clearErrors(errors, (value) => setErrors(reconcile(value)));
  };
  const addTask = () => set("items", fields.items.length, defaultTask());
  const removeTask = (index: number) => {
    const removedId = fields.items[index]?.fields.id.trim();
    set("items", (items) =>
      items
        .filter((_, itemIndex) => itemIndex !== index)
        .map((task) => ({
          ...task,
          advanced: {
            ...task.advanced,
            dependsOn: removedId
              ? task.advanced.dependsOn?.filter((dependency) => dependency !== removedId)
              : task.advanced.dependsOn,
          },
        })),
    );
  };
  const updateTaskId = (index: number, value: string) => {
    const previous = fields.items[index]?.fields.id.trim();
    const next = value.trim();
    set("items", index, "fields", "id", value);
    if (!previous || previous === next) return;
    set("items", (items) =>
      items.map((task) => ({
        ...task,
        advanced: {
          ...task.advanced,
          dependsOn: task.advanced.dependsOn?.map((dependency) => dependency === previous ? next : dependency),
        },
      })),
    );
  };
  const moveTask = (from: number, to: number) => {
    if (to < 0 || to >= fields.items.length || from === to) return;
    set("items", (items) => { const next = [...items]; const [task] = next.splice(from, 1); if (task) next.splice(to, 0, task); return next; });
    validate();
  };
  const updatePercentage = (index: number, value: string, autoNormalize = false) => {
    set("items", index, "fields", "estimationPercent", value);
    const parsed = optionalNumber(value);
    if (!autoNormalize || parsed === undefined || Number.isNaN(parsed) || parsed < 0 || parsed > 100 || fields.items.length <= 1) return;
    // Rebalancing definitions to 100% is wrong once a definition stands for several Tasks.
    if (fields.items.some((task) => taskCopies(task) > 1)) return;
    const siblings = fields.items
      .filter((_, itemIndex) => itemIndex !== index)
      .filter((task) => {
        const percentage = optionalNumber(task.fields.estimationPercent);
        return percentage !== undefined && !Number.isNaN(percentage) && percentage >= 0 && percentage <= 100;
      });
    if (siblings.length === 0) return;
    const normalized = siblings.map((task) => ({ task, estimationPercent: optionalNumber(task.fields.estimationPercent) ?? 0 }));
    normalizeEstimationPercentages(normalized, { skipIfAlreadyNormalized: false, targetTotal: 100 - parsed });
    normalized.forEach(({ task, estimationPercent }) => {
      set("items", fields.items.findIndex((item) => item.key === task.key), "fields", "estimationPercent", String(estimationPercent));
    });
  };
  /** Sets a task's copy count; a repeated task takes no dependencies, so its own are removed. */
  const updateRepeat = (index: number, value: string) => {
    set("items", index, "fields", "repeat", value);
    const task = fields.items[index];
    if (task && taskCopies(task) > 1) set("items", index, "advanced", "dependsOn", undefined);
    validate();
  };
  const repeatedIds = () => new Set(fields.items.filter((task) => taskCopies(task) > 1 && task.fields.id).map((task) => task.fields.id));
  const dependsOnRepeated = (task: EditableTask, repeated: Set<string>) =>
    task.advanced.dependsOn?.find((dependency) => repeated.has(dependency));
  const validate = () => {
    const nextErrors: Errors = {};
    const repeated = repeatedIds();
    fields.items.forEach((task, index) => {
      if (task.fields.title.trim() === "") nextErrors[`tasks.${index}.title`] = "Title is required";
      if (!isPercentage(task.fields.estimationPercent)) {
        nextErrors[`tasks.${index}.estimationPercent`] = "Must be 0-100";
      }
      if (!isRepeatCount(task.fields.repeat)) nextErrors[`tasks.${index}.repeat`] = "Must be a whole number of at least 1";
      const repeatedDependency = dependsOnRepeated(task, repeated);
      if (repeatedDependency) nextErrors[`tasks.${index}.dependsOn`] = `“${repeatedDependency}” repeats, so no task can depend on it`;
    });
    setErrors(reconcile(nextErrors));
  };
  const isValid = () => {
    const repeated = repeatedIds();
    return (
      fields.items.length > 0 &&
      fields.items.every(
        (task) =>
          task.fields.title.trim() !== "" &&
          isPercentage(task.fields.estimationPercent) &&
          isRepeatCount(task.fields.repeat) &&
          !dependsOnRepeated(task, repeated),
      )
    );
  };
  return { fields, set, replace, errors, addTask, removeTask, updateTaskId, moveTask, updatePercentage, updateRepeat, validate, isValid };
}

function makeEstimation() {
  const [fields, set] = createStore(defaultEstimation());
  const [advanced, setAdvanced] = createStore<EstimationAdvanced>({});
  const [errors, setErrors] = createStore<Errors>({});
  const replace = (next: EstimationFields, nextAdvanced: EstimationAdvanced = {}) => {
    set(reconcile(next));
    setAdvanced(reconcile(nextAdvanced));
    clearErrors(errors, (value) => setErrors(reconcile(value)));
  };
  const defaultEstimateError = (): string | undefined => {
    const value = optionalParentEstimate(fields.defaultParentEstimation);
    if (typeof value === "number" && value < 0) return "Must be 0 or greater";
    if (fields.ifParentHasNoEstimation !== "use-default") return undefined;
    if (value === undefined) return "A default estimate is required";
    const conversion = buildConversion(fields);
    return isConvertibleParentEstimate(value, conversion)
      ? undefined
      : conversion?.table
        ? "Must be one of the conversion table's values"
        : "Must be a number unless a conversion table is set";
  };
  const conversionErrors = (): Errors => {
    if (fields.conversionKind === "factor") {
      const factor = optionalNumber(fields.factor);
      return { factor: factor === undefined || Number.isNaN(factor) || factor <= 0 ? "Must be a number greater than 0" : undefined };
    }
    if (fields.conversionKind !== "table") return {};
    const next: Errors = {};
    const seen = new Set<string>();
    fields.tableRows.forEach((row, index) => {
      const key = row.key.trim();
      if (key === "") next[`tableRows.${index}.key`] = "Required";
      else if (seen.has(key)) next[`tableRows.${index}.key`] = "Already in the table";
      seen.add(key);
      if (!isNonNegativeNumber(row.hours) || row.hours.trim() === "") next[`tableRows.${index}.hours`] = "0 or more";
    });
    if (fields.tableRows.length === 0) next.tableRows = "Add at least one value";
    return next;
  };
  const validate = () => {
    setErrors(reconcile({
      ...conversionErrors(),
      minimumTaskEstimate: !isNonNegativeNumber(fields.minimumTaskEstimate) ? "Must be 0 or greater" : undefined,
      defaultParentEstimation: defaultEstimateError(),
    }));
  };
  const isValid = () =>
    isNonNegativeNumber(fields.minimumTaskEstimate) &&
    defaultEstimateError() === undefined &&
    Object.values(conversionErrors()).every((error) => error === undefined);
  return { fields, set, advanced, setAdvanced, replace, errors, validate, isValid };
}

function makeValidation() {
  const [fields, set] = createStore(defaultValidation());
  const [advanced, setAdvanced] = createStore<ValidationAdvanced>({});
  const [errors, setErrors] = createStore<Errors>({});
  const replace = (next: ValidationFields, nextAdvanced: ValidationAdvanced = {}) => {
    set(reconcile(next));
    setAdvanced(reconcile(nextAdvanced));
    clearErrors(errors, (value) => setErrors(reconcile(value)));
  };
  const validate = () => {
    const nextErrors: Errors = {};
    if (!isNonNegativeEstimationTotal(fields.totalEstimationMustBe)) {
      nextErrors.totalEstimationMustBe = "Must be 0 or greater";
    }
    if (!isNonNegativeInteger(fields.minTasks)) {
      nextErrors.minTasks = "Must be a whole number 0 or greater";
    }
    if (!isNonNegativeInteger(fields.maxTasks)) {
      nextErrors.maxTasks = "Must be a whole number 0 or greater";
    }
    if (!isRepeatCount(fields.maxRepeat)) {
      nextErrors.maxRepeat = "Must be a whole number of at least 1";
    }
    const validateRange = (min: string, max: string, prefix: string) => {
      if (!isPercentage(min)) nextErrors[`${prefix}Min`] = "Must be 0-100";
      if (!isPercentage(max)) nextErrors[`${prefix}Max`] = "Must be 0-100";
      const minValue = optionalNumber(min);
      const maxValue = optionalNumber(max);
      if (minValue !== undefined && maxValue !== undefined && minValue > maxValue) {
        nextErrors[`${prefix}Max`] = "Must be greater than or equal to the minimum";
      }
    };
    const validateTotalRange = (min: string, max: string) => {
      if (!isNonNegativeEstimationTotal(min)) nextErrors.totalEstimationRangeMin = "Must be 0 or greater";
      if (!isNonNegativeEstimationTotal(max)) nextErrors.totalEstimationRangeMax = "Must be 0 or greater";
      const minValue = optionalNumber(min);
      const maxValue = optionalNumber(max);
      if (minValue !== undefined && maxValue !== undefined && minValue > maxValue) {
        nextErrors.totalEstimationRangeMax = "Must be greater than or equal to the minimum";
      }
    };
    validateTotalRange(fields.totalEstimationRangeMin, fields.totalEstimationRangeMax);
    validateRange(fields.taskEstimationRangeMin, fields.taskEstimationRangeMax, "taskEstimationRange");
    fields.requiredTasks.forEach((task, index) => {
      if (task.title.trim() === "") nextErrors[`requiredTasks.${index}.title`] = "Title is required";
    });
    const minTasks = optionalNumber(fields.minTasks);
    const maxTasks = optionalNumber(fields.maxTasks);
    if (
      minTasks !== undefined &&
      maxTasks !== undefined &&
      Number.isInteger(minTasks) &&
      Number.isInteger(maxTasks) &&
      minTasks > maxTasks
    ) {
      nextErrors.maxTasks = "Must be greater than or equal to min tasks";
    }
    setErrors(reconcile(nextErrors));
  };
  const isValid = () => {
    const minTasks = optionalNumber(fields.minTasks);
    const maxTasks = optionalNumber(fields.maxTasks);
    return (
      isNonNegativeEstimationTotal(fields.totalEstimationMustBe) &&
      isNonNegativeInteger(fields.minTasks) &&
      isNonNegativeInteger(fields.maxTasks) &&
      isRepeatCount(fields.maxRepeat) &&
      (minTasks === undefined || maxTasks === undefined || minTasks <= maxTasks) &&
      isNonNegativeEstimationTotal(fields.totalEstimationRangeMin) &&
      isNonNegativeEstimationTotal(fields.totalEstimationRangeMax) &&
      isPercentage(fields.taskEstimationRangeMin) &&
      isPercentage(fields.taskEstimationRangeMax) &&
      isOrderedRange(fields.totalEstimationRangeMin, fields.totalEstimationRangeMax) &&
      isOrderedRange(fields.taskEstimationRangeMin, fields.taskEstimationRangeMax) &&
      fields.requiredTasks.every((task) => task.title.trim() !== "")
    );
  };
  const addRequiredTask = () => set("requiredTasks", fields.requiredTasks.length, { title: "", id: "" });
  const removeRequiredTask = (index: number) => set("requiredTasks", (tasks) => tasks.filter((_, i) => i !== index));
  return { fields, set, advanced, setAdvanced, replace, errors, validate, isValid, addRequiredTask, removeRequiredTask };
}

function makeMetadata() {
  const [fields, set] = createStore(defaultMetadata());
  const [advanced, setAdvanced] = createStore<MetadataAdvanced>({});
  const [errors, setErrors] = createStore<Errors>({});
  const replace = (next: MetadataFields, nextAdvanced: MetadataAdvanced = {}) => {
    set(reconcile(next));
    setAdvanced(reconcile(nextAdvanced));
    clearErrors(errors, (value) => setErrors(reconcile(value)));
  };
  const validate = () => {};
  const isValid = () => true;
  return { fields, set, advanced, setAdvanced, replace, errors, validate, isValid };
}

export type BasicInfoStore = ReturnType<typeof makeBasicInfo>;
export type FilterStore = ReturnType<typeof makeFilter>;
export type TaskDefaultsStore = ReturnType<typeof makeTaskDefaults>;
export type TasksStore = ReturnType<typeof makeTasks>;
export type EstimationStore = ReturnType<typeof makeEstimation>;
export type ValidationStore = ReturnType<typeof makeValidation>;
export type MetadataStore = ReturnType<typeof makeMetadata>;

export type AuthoringSectionStores = {
  "basic-info": BasicInfoStore;
  filter: FilterStore;
  "task-defaults": TaskDefaultsStore;
  tasks: TasksStore;
  estimation: EstimationStore;
  validation: ValidationStore;
  metadata: MetadataStore;
};

export type AuthoringStore = AuthoringSectionStores & {
  reset: () => void;
  /** `sourceFile` is the file text the Template was read from, kept so saving writes through its Template Document. */
  loadTemplate: (template: TaskTemplate, sourceFile?: string, flattened?: boolean) => void;
  /** Whether the file this Template was opened from used extends or Mixins, so Save writes its flattened form. */
  isFlattened: () => boolean;
  /** The text the loaded Template was read from, if it came from a file. */
  sourceText: () => string | undefined;
  toTemplate: () => TaskTemplate;
  serialise: () => string;
  previewYaml: () => { ok: true; yaml: string } | { ok: false; problems: string[] };
};

export function isAuthoringStoreReadyForReview(store: AuthoringSectionStores): boolean {
  return [
    store["basic-info"],
    store.filter,
    store["task-defaults"],
    store.tasks,
    store.estimation,
    store.validation,
    store.metadata,
  ].every((section) => section.isValid());
}

function buildFilter(store: FilterStore): FilterCriteria {
  if (store.fields.filterMode === "query") {
    const savedQueryRef = store.fields.savedQueryIds[0] ?? "";

    return {
      ...store.advanced,
      savedQuery: isUuid(savedQueryRef) ? { id: savedQueryRef } : { path: savedQueryRef },
      workItemTypes: nonEmptyArray(store.fields.workItemTypes),
      excludeIfHasTasks: store.fields.excludeIfHasTasks,
    };
  }

  const tags =
    store.fields.tagsInclude.length > 0 || store.fields.tagsExclude.length > 0
      ? {
          include: nonEmptyArray(store.fields.tagsInclude),
          exclude: nonEmptyArray(store.fields.tagsExclude),
        }
      : undefined;

  return {
    ...store.advanced,
    workItemTypes: nonEmptyArray(store.fields.workItemTypes),
    states: nonEmptyArray(store.fields.states),
    statesExclude: nonEmptyArray(store.fields.statesExclude),
    team: nonEmpty(store.fields.team),
    areaPaths: nonEmptyArray(store.fields.areaPaths),
    iterations: nonEmptyArray(store.fields.iterations),
    tags,
    excludeIfHasTasks: store.fields.excludeIfHasTasks,
    assignedTo: nonEmptyArray(store.fields.assignedTo),
  };
}

function buildTasks(store: TasksStore): TaskDefinition[] {
  return store.fields.items.map((task) => ({
    ...task.advanced,
    id: nonEmpty(task.fields.id),
    title: task.fields.title.trim(),
    description: nonEmpty(task.fields.description),
    estimationPercent: optionalNumber(task.fields.estimationPercent),
    tags: nonEmptyArray(task.fields.tags),
    repeat: repeatValue(task),
  }));
}

/** The conversion the estimation fields describe, or undefined for one-to-one. */
export function buildConversion(fields: EstimationFields): EstimationConfig["conversion"] {
  if (fields.conversionKind === "factor") {
    const factor = optionalNumber(fields.factor);
    return factor === undefined ? undefined : { factor };
  }
  if (fields.conversionKind !== "table") return undefined;
  const table = Object.fromEntries(
    fields.tableRows
      .filter((row) => row.key.trim() !== "" && row.hours.trim() !== "")
      .map((row) => [row.key.trim(), Number(row.hours)]),
  );
  return { table, ...(fields.multipliers ? { multipliers: true } : {}) };
}

function buildEstimation(store: EstimationStore): EstimationConfig | undefined {
  const conversion = buildConversion(store.fields);
  const targetFields = store.fields.targetMode === "custom" ? nonEmptyArray(store.fields.targetFields) : undefined;
  const estimation: EstimationConfig = {
    ...store.advanced,
    strategy: "percentage",
    source: nonEmpty(store.fields.source),
    conversion,
    targetFields,
    normalize: store.fields.normalize || undefined,
    rounding: store.fields.rounding,
    minimumTaskEstimate: optionalNumber(store.fields.minimumTaskEstimate),
    ifParentHasNoEstimation: store.fields.ifParentHasNoEstimation || undefined,
    defaultParentEstimation: optionalParentEstimate(store.fields.defaultParentEstimation),
  };

  const hasMeaningfulValue =
    estimation.source !== undefined ||
    conversion !== undefined ||
    targetFields !== undefined ||
    estimation.normalize !== undefined ||
    estimation.minimumTaskEstimate !== undefined ||
    estimation.ifParentHasNoEstimation !== undefined ||
    estimation.defaultParentEstimation !== undefined ||
    store.fields.rounding !== "none" ||
    Object.keys(store.advanced).length > 0;

  return hasMeaningfulValue ? estimation : undefined;
}

function buildValidation(store: ValidationStore): ValidationConfig | undefined {
  const validation: ValidationConfig = {
    ...store.advanced,
    mode: store.fields.mode === "" ? undefined : store.fields.mode,
    totalEstimationMustBe: optionalNumber(store.fields.totalEstimationMustBe),
    totalEstimationRange:
      store.fields.totalEstimationRangeMin !== "" || store.fields.totalEstimationRangeMax !== ""
        ? { min: optionalNumber(store.fields.totalEstimationRangeMin) ?? 0, max: optionalNumber(store.fields.totalEstimationRangeMax) ?? 100 }
        : undefined,
    minTasks: optionalNumber(store.fields.minTasks),
    maxTasks: optionalNumber(store.fields.maxTasks),
    maxRepeat: optionalNumber(store.fields.maxRepeat),
    taskEstimationRange:
      store.fields.taskEstimationRangeMin !== "" || store.fields.taskEstimationRangeMax !== ""
        ? { min: optionalNumber(store.fields.taskEstimationRangeMin) ?? 0, max: optionalNumber(store.fields.taskEstimationRangeMax) ?? 100 }
        : undefined,
    requiredTasks: nonEmptyArray(store.fields.requiredTasks.map((task) => ({
      title: task.title.trim(),
      id: nonEmpty(task.id),
    }))),
  };
  return Object.values(validation).some((value) => value !== undefined) ? validation : undefined;
}

function buildMetadata(store: MetadataStore, category: string): Metadata | undefined {
  const metadata: Metadata = {
    ...store.advanced,
    category: nonEmpty(category),
    estimationGuidelines: nonEmpty(store.fields.estimationGuidelines),
    notes: nonEmpty(store.fields.notes),
  };
  return Object.values(metadata).some((value) => value !== undefined) ? metadata : undefined;
}

function omitUndefined<T extends Record<string, unknown>>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined)) as T;
}

function toTaskFields(task: TaskDefinition): EditableTask {
  const { id, title, description, estimationPercent, tags, repeat, ...advanced } = task;
  return {
    key: crypto.randomUUID(),
    fields: {
      id: id ?? "",
      title,
      description: description ?? "",
      estimationPercent: estimationPercent === undefined ? "" : String(estimationPercent),
      tags: tags ?? [],
      repeat: repeat === undefined ? "" : String(repeat),
    },
    advanced,
  };
}

export function createAuthoringStore(): AuthoringStore {
  const basicInfo = makeBasicInfo();
  const filter = makeFilter();
  const taskDefaults = makeTaskDefaults();
  const tasks = makeTasks();
  const estimation = makeEstimation();
  const validation = makeValidation();
  const metadata = makeMetadata();

  const stores: AuthoringSectionStores = {
    "basic-info": basicInfo,
    filter,
    "task-defaults": taskDefaults,
    tasks,
    estimation,
    validation,
    metadata,
  };

  let sourceText: string | undefined;
  const [flattened, setFlattened] = createSignal(false);

  const reset = () => {
    sourceText = undefined;
    setFlattened(false);
    basicInfo.replace(defaultBasicInfo());
    filter.replace(defaultFilter());
    taskDefaults.replace(defaultTaskDefaults());
    tasks.replace(defaultTasks());
    estimation.replace(defaultEstimation());
    validation.replace(defaultValidation());
    metadata.replace(defaultMetadata());
  };

  const loadTemplate = (template: TaskTemplate, sourceFile?: string, wasFlattened = false) => {
    sourceText = sourceFile;
    setFlattened(wasFlattened);
    const { formatVersion, created, lastModified, extends: parent, mixins, origin, taskType } = template;
    basicInfo.replace(
      {
        version: template.version ?? "",
        name: template.name,
        description: template.description ?? "",
        category: template.metadata?.category ?? "",
        author: template.author ?? "",
        tags: template.tags ?? [],
      },
      omitUndefined({ formatVersion, created, lastModified, extends: parent, mixins, origin, taskType }),
    );

    const {
      workItemTypes,
      states,
      statesExclude,
      team,
      areaPaths,
      iterations,
      tags: filterTags,
      excludeIfHasTasks,
      assignedTo,
      savedQuery,
      ...advancedFilter
    } = template.filter;
    filter.replace(
      {
        filterMode: savedQuery ? "query" : "build",
        workItemTypes: workItemTypes ?? [],
        states: states ?? [],
        statesExclude: statesExclude ?? [],
        team: team ?? "",
        areaPaths: areaPaths ?? [],
        iterations: iterations ?? [],
        tagsInclude: filterTags?.include ?? [],
        tagsExclude: filterTags?.exclude ?? [],
        excludeIfHasTasks: excludeIfHasTasks ?? true,
        assignedTo: assignedTo ?? [],
        savedQueryIds: savedQuery?.id || savedQuery?.path ? [savedQuery.id ?? savedQuery.path ?? ""] : [],
      },
      advancedFilter,
    );

    const { tags: defaultTags, assignTo, priority, activity, customFields, ...advancedDefaults } = (template.taskDefaults ?? {}) as Record<string, unknown>;
    taskDefaults.replace(
      {
        tags: Array.isArray(defaultTags) ? defaultTags.map(String) : [],
        assignTo: assignTo === undefined ? "" : String(assignTo),
        priority: priority === undefined ? "" : String(priority),
        activity: activity === undefined ? "" : String(activity),
        customFields: typeof customFields === "object" && customFields !== null ? (customFields as Record<string, CustomFieldValue>) : {},
      },
      advancedDefaults,
    );

    tasks.replace({ items: template.tasks.map(toTaskFields) });

    const {
      strategy,
      source,
      conversion,
      targetFields,
      normalize,
      rounding,
      minimumTaskEstimate,
      minimumTaskPoints,
      ifParentHasNoEstimation,
      defaultParentEstimation,
      ...advancedEstimation
    } = template.estimation ?? {};
    estimation.replace(
      {
        strategy: strategy ?? "percentage",
        source: source ?? "",
        conversionKind: conversion?.table ? "table" : conversion?.factor !== undefined ? "factor" : "none",
        factor: conversion?.factor === undefined ? "" : String(conversion.factor),
        tableRows: Object.entries(conversion?.table ?? {}).map(([key, hours]) => ({ key, hours: String(hours) })),
        multipliers: conversion?.multipliers === true,
        targetMode: template.taskType || targetFields?.length ? "custom" : "default",
        targetFields: targetFields ?? [],
        normalize: normalize ?? "",
        rounding: rounding ?? "none",
        minimumTaskEstimate: String(minimumTaskEstimate ?? minimumTaskPoints ?? ""),
        ifParentHasNoEstimation: ifParentHasNoEstimation ?? "",
        defaultParentEstimation: defaultParentEstimation === undefined ? "" : String(defaultParentEstimation),
      },
      advancedEstimation,
    );

    const {
      mode,
      totalEstimationMustBe,
      totalEstimationRange,
      minTasks,
      maxTasks,
      maxRepeat,
      taskEstimationRange,
      requiredTasks,
      ...advancedValidation
    } = template.validation ?? {};
    validation.replace(
      {
        mode: mode ?? "",
        totalEstimationMustBe: totalEstimationMustBe === undefined ? "" : String(totalEstimationMustBe),
        totalEstimationRangeMin: totalEstimationRange?.min === undefined ? "" : String(totalEstimationRange.min),
        totalEstimationRangeMax: totalEstimationRange?.max === undefined ? "" : String(totalEstimationRange.max),
        minTasks: minTasks === undefined ? "" : String(minTasks),
        maxTasks: maxTasks === undefined ? "" : String(maxTasks),
        maxRepeat: maxRepeat === undefined ? "" : String(maxRepeat),
        taskEstimationRangeMin: taskEstimationRange?.min === undefined ? "" : String(taskEstimationRange.min),
        taskEstimationRangeMax: taskEstimationRange?.max === undefined ? "" : String(taskEstimationRange.max),
        requiredTasks: requiredTasks?.map((task) => ({ title: task.title, id: task.id ?? "" })) ?? [],
      },
      advancedValidation,
    );

    const {
      estimationGuidelines,
      notes,
      ...advancedMetadata
    } = template.metadata ?? {};
    metadata.replace(
      {
        estimationGuidelines: estimationGuidelines ?? "",
        notes: notes ?? "",
      },
      advancedMetadata,
    );
    for (const store of Object.values(stores)) store.validate();
  };

  const buildCandidate = () => {
    for (const store of Object.values(stores)) store.validate();
    if (!isAuthoringStoreReadyForReview(stores)) {
      throw new Error("Template contains invalid section data");
    }

    return omitUndefined({
      formatVersion: basicInfo.advanced.formatVersion ?? CURRENT_TEMPLATE_FORMAT_VERSION,
      version: nonEmpty(basicInfo.fields.version),
      name: basicInfo.fields.name.trim(),
      description: nonEmpty(basicInfo.fields.description),
      metadata: buildMetadata(metadata, basicInfo.fields.category),
      author: nonEmpty(basicInfo.fields.author),
      tags: nonEmptyArray(basicInfo.fields.tags),
      created: basicInfo.advanced.created,
      lastModified: basicInfo.advanced.lastModified,
      filter: buildFilter(filter),
      taskDefaults: buildTaskDefaults(taskDefaults.fields, taskDefaults.advanced),
      tasks: buildTasks(tasks),
      taskType: basicInfo.advanced.taskType,
      estimation: buildEstimation(estimation),
      validation: buildValidation(validation),
      extends: basicInfo.advanced.extends,
      mixins: basicInfo.advanced.mixins,
      origin: basicInfo.advanced.origin,
    });
  };

  const toTemplate = (): TaskTemplate => TaskTemplateSchema.parse(buildCandidate());

  /** Writes the Template through its Template Document, so comments, anchors and key order from the source file survive. */
  const writeDocument = (template: TaskTemplate) => {
    const base = sourceText === undefined ? undefined : parseSource(sourceText);
    return (base ?? TemplateDocument.create(template)).withValue(template).toString();
  };

  const serialise = () => writeDocument(toTemplate());

  /** The Template's YAML, or its whole-Template problems when it doesn't validate as a whole. */
  const previewYaml: AuthoringStore["previewYaml"] = () => {
    // Review renders this inside a memo, where a thrown error breaks the whole Studio, so an
    // invalid section is reported rather than raised the way buildCandidate() raises it.
    for (const store of Object.values(stores)) store.validate();
    if (!isAuthoringStoreReadyForReview(stores)) {
      return { ok: false, problems: ["Some sections have invalid values. Fix the sections marked as needing attention."] };
    }
    const result = TaskTemplateSchema.safeParse(buildCandidate());
    if (result.success) return { ok: true, yaml: writeDocument(result.data) };
    return { ok: false, problems: describeTemplateIssues(result.error.issues, tasks.fields.items) };
  };

  return {
    ...stores,
    reset,
    loadTemplate,
    sourceText: () => sourceText,
    isFlattened: flattened,
    toTemplate,
    serialise,
    previewYaml,
  };
}

/** The source file as a Template Document, or undefined when it no longer parses (the Template is then written fresh). */
function parseSource(text: string): TemplateDocument | undefined {
  try {
    return TemplateDocument.parse(text);
  } catch {
    return undefined;
  }
}

/** Names the task an issue is about, since Studio shows tasks by position and title, not by path. */
function describeTemplateIssues(
  issues: ReadonlyArray<{ path: ReadonlyArray<PropertyKey>; message: string }>,
  items: readonly EditableTask[],
): string[] {
  return issues.map(({ path, message }) => {
    const [section, index] = path;
    if (section === "taskDefaults") return `Task Defaults: ${message}`;
    if (section !== "tasks" || typeof index !== "number") return message;
    const title = items[index]?.fields.title.trim();
    return `Task ${index + 1}${title ? ` “${title}”` : ""}: ${message}`;
  });
}

export const useSectionStores = createAuthoringStore;
export type SectionStores = AuthoringStore;
