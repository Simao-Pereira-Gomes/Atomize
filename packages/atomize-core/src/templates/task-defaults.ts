import type { TaskDefaults, TaskDefinition, TaskTemplate } from "./schema";

/**
 * Task Defaults, applied in one place. Generation (Mock Preview, Live Preview, dry runs, execution)
 * and the Resolved Template views (`template resolve`) all go through `applyTaskDefaults`, so they
 * cannot disagree.
 *
 * Field rules: `tags` and `customFields` are combined (the closest value wins per custom field key);
 * `assignTo`, `priority` and `activity` fill in only where unset.
 */

/** A Mixin included by a Template, identified by its reference, with the Task Defaults block it declares. */
export interface MixinTaskDefaults {
  ref: string;
  taskDefaults?: TaskDefaults;
}

function combineTags(...lists: Array<readonly string[] | undefined>): string[] | undefined {
  const combined = [...new Set(lists.flatMap((list) => list ?? []))];
  return combined.length > 0 ? combined : undefined;
}

function combineCustomFields<T extends Record<string, unknown>>(farther: T | undefined, closer: T | undefined): T | undefined {
  if (!farther && !closer) return undefined;
  return { ...farther, ...closer } as T;
}

/** Merges two Task Defaults blocks: `closer` wins the single values, tags combine, custom fields combine with `closer` winning per key. */
export function mergeTaskDefaults(farther: TaskDefaults | undefined, closer: TaskDefaults | undefined): TaskDefaults | undefined {
  if (!farther) return closer;
  if (!closer) return farther;
  const merged: TaskDefaults = {};
  const tags = combineTags(closer.tags, farther.tags);
  if (tags) merged.tags = tags;
  const assignTo = closer.assignTo ?? farther.assignTo;
  if (assignTo !== undefined) merged.assignTo = assignTo;
  const priority = closer.priority ?? farther.priority;
  if (priority !== undefined) merged.priority = priority;
  const activity = closer.activity ?? farther.activity;
  if (activity !== undefined) merged.activity = activity;
  const customFields = combineCustomFields(farther.customFields, closer.customFields);
  if (customFields) merged.customFields = customFields;
  return merged;
}

/** One Task with the given defaults applied: the Task's own values win and its own tags come first. */
export function applyDefaultsToTask(task: TaskDefinition, defaults: TaskDefaults | undefined): TaskDefinition {
  if (!defaults) return task;
  const effective: TaskDefinition = { ...task };
  const tags = combineTags(task.tags, defaults.tags);
  if (tags) effective.tags = tags;
  if (task.assignTo === undefined && defaults.assignTo !== undefined) effective.assignTo = defaults.assignTo;
  if (task.priority === undefined && defaults.priority !== undefined) effective.priority = defaults.priority;
  if (task.activity === undefined && defaults.activity !== undefined) effective.activity = defaults.activity;
  const customFields = combineCustomFields(defaults.customFields, task.customFields);
  if (customFields) effective.customFields = customFields;
  return effective;
}

/**
 * A Template whose Tasks carry their effective values, without the `taskDefaults` block, so applying
 * it again changes nothing.
 */
export function applyTaskDefaults<T extends Pick<TaskTemplate, "tasks" | "taskDefaults">>(
  template: T,
): Omit<T, "taskDefaults"> {
  const { taskDefaults, ...rest } = template;
  return { ...rest, tasks: template.tasks.map((task) => applyDefaultsToTask(task, taskDefaults)) };
}
