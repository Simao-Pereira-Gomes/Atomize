import type { MixinTemplate, TaskDefinition, TaskTemplate } from "./schema";
import { applyDefaultsToTask, mergeTaskDefaults } from "./task-defaults";

/**
 * Authoritative rules for Template composition.
 *
 * Both the TemplateComposer (behavioural) and TemplateValidator (structural) call
 * into this module so they can never contradict each other.
 */

/**
 * Merges two task arrays using id-based override.
 *
 * Tasks with matching ids are replaced by the incoming task.
 * Tasks without ids or with new ids are appended.
 * The relative order of base tasks is preserved; overrides are applied in-place.
 */
export function mergeTasks(
  baseTasks: TaskDefinition[],
  incomingTasks: TaskDefinition[],
): TaskDefinition[] {
  const result = [...baseTasks];
  const indexById = new Map<string, number>();
  baseTasks.forEach((task, i) => {
    if (task.id) indexById.set(task.id, i);
  });

  for (const incoming of incomingTasks) {
    const existingIndex = incoming.id ? indexById.get(incoming.id) : undefined;
    if (existingIndex !== undefined) {
      result[existingIndex] = incoming;
    } else {
      result.push(incoming);
      if (incoming.id) {
        indexById.set(incoming.id, result.length - 1);
      }
    }
  }

  return result;
}

/**
 * Merges two template objects. Child fields always win over base fields.
 *
 * Conflict resolution rules:
 * - Scalar fields (name, description, author, …): child wins if defined, otherwise base
 * - version: the child's own revision, never inherited — a child is a different template from its parent
 * - filter, estimation, validation, metadata: child replaces base entirely when defined
 * - tasks: merged by id — child tasks override matching base tasks in-place, new tasks appended
 * - tags: combined and deduplicated
 * - taskDefaults: child wins the single values; tags combine; custom fields combine, child winning per key
 * - extends / mixins: stripped from result (composition metadata, not execution data)
 */
export function mergeTemplates(
  base: TaskTemplate,
  child: Partial<TaskTemplate>,
): TaskTemplate {
  const mergedTags = Array.from(
    new Set([...(base.tags ?? []), ...(child.tags ?? [])]),
  );

  return {
    formatVersion: child.formatVersion ?? base.formatVersion,
    version: child.version,
    name: child.name ?? base.name,
    description: child.description ?? base.description,
    author: child.author ?? base.author,
    tags: mergedTags.length > 0 ? mergedTags : undefined,
    created: child.created ?? base.created,
    lastModified: child.lastModified ?? base.lastModified,

    filter: child.filter ?? base.filter,
    tasks: mergeTasks(base.tasks, child.tasks ?? []),

    taskDefaults: mergeTaskDefaults(base.taskDefaults, child.taskDefaults),
    taskType: child.taskType ?? base.taskType,
    estimation: child.estimation ?? base.estimation,
    validation: child.validation ?? base.validation,
    metadata: child.metadata ?? base.metadata,
  };
}

/**
 * Applies a mixin's tasks onto a template.
 * Only tasks from mixins are merged; other mixin fields are ignored, except that the Mixin's
 * Task Defaults are written into its own Tasks (the block itself is not carried over).
 */
export function applyMixin(base: TaskTemplate, mixin: MixinTemplate): TaskTemplate {
  const mixinTasks = mixin.tasks.map((task) => applyDefaultsToTask(task, mixin.taskDefaults));
  return {
    ...base,
    tasks: mergeTasks(base.tasks, mixinTasks),
  };
}

/**
 * Returns ids that appear more than once in the task list.
 * Duplicate ids cause silent overwrites during inheritance; they are almost always a mistake.
 */
export function findDuplicateTaskIds(tasks: TaskDefinition[]): string[] {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const task of tasks) {
    if (task.id) {
      if (seen.has(task.id)) duplicates.add(task.id);
      else seen.add(task.id);
    }
  }
  return [...duplicates];
}
