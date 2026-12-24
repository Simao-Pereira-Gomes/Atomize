import { confirm, multiselect, text } from "@clack/prompts";
import type { ADoFieldSchema } from "@sppg2001/atomize-core/platforms/interfaces/field-schema.interface";
import type { TaskDefaults } from "@sppg2001/atomize-core/templates/schema";
import { assertNotCancelled, Filters, Validators } from "@/cli/utilities/prompt-utilities";
import { configureCustomFields } from "./custom-fields-wizard";
import { configureTaskActivity, configureTaskAssignment } from "./task-configuration";

type DefaultKey = keyof TaskDefaults;

const DEFAULT_OPTIONS: Array<{ label: string; value: DefaultKey }> = [
  { label: "Tags (added to every Task's own tags)", value: "tags" },
  { label: "Assigned to (for Tasks that set none)", value: "assignTo" },
  { label: "Priority (for Tasks that set none)", value: "priority" },
  { label: "Activity (for Tasks that set none)", value: "activity" },
  { label: "Custom fields (set on every Task)", value: "customFields" },
];

/**
 * Configure the Template's Task Defaults: values declared once and applied to every Task.
 * Returns undefined when the user declines or picks nothing, so no block is written.
 * When `defaults` is supplied the existing block is pre-selected and each prompt pre-filled;
 * declining removes it.
 */
export async function configureTaskDefaults(
  fieldSchemas: ADoFieldSchema[],
  parentFieldSchemas: ADoFieldSchema[],
  defaults?: TaskDefaults,
): Promise<TaskDefaults | undefined> {
  const wanted = assertNotCancelled(
    await confirm({
      message: "Declare Task Defaults (tags, assignee, priority, activity or custom fields shared by every Task)?",
      initialValue: !!defaults,
    }),
  );
  if (!wanted) return undefined;

  const existing = DEFAULT_OPTIONS.map((o) => o.value).filter((k) => defaults?.[k] !== undefined);
  const chosen = assertNotCancelled(
    await multiselect<DefaultKey>({
      message: "Which defaults should every Task share?",
      options: DEFAULT_OPTIONS,
      initialValues: existing,
      required: false,
    }),
  ) as DefaultKey[];

  const result: TaskDefaults = {};

  if (chosen.includes("tags")) {
    const raw = assertNotCancelled(
      await text({
        message: "Tags added to every Task (comma-separated):",
        placeholder: "e.g. team-payments, backend",
        initialValue: defaults?.tags?.join(", ") ?? "",
      }),
    );
    const tags = Filters.commaSeparated(raw);
    if (tags.length > 0) result.tags = tags;
  }

  if (chosen.includes("assignTo")) {
    const assignTo = await configureTaskAssignment();
    if (assignTo) result.assignTo = assignTo;
  }

  if (chosen.includes("priority")) {
    const raw = assertNotCancelled(
      await text({
        message: "Default priority (1-4):",
        placeholder: "e.g. 2",
        initialValue: defaults?.priority !== undefined ? String(defaults.priority) : "",
        validate: Validators.priorityRange,
      }),
    );
    if (raw.trim()) result.priority = Number(raw);
  }

  if (chosen.includes("activity")) {
    const activity = await configureTaskActivity(fieldSchemas, defaults?.activity);
    if (activity) result.activity = activity;
  }

  if (chosen.includes("customFields")) {
    const kept = defaults?.customFields ?? {};
    let keep = false;
    if (Object.keys(kept).length > 0) {
      keep = assertNotCancelled(
        await confirm({
          message: `Keep the existing default custom fields (${Object.keys(kept).join(", ")}) and add more?`,
          initialValue: true,
        }),
      );
    }
    const added = await configureCustomFields(fieldSchemas, parentFieldSchemas, "every Task");
    const customFields = { ...(keep ? kept : {}), ...added };
    if (Object.keys(customFields).length > 0) result.customFields = customFields;
  }

  return Object.keys(result).length > 0 ? result : undefined;
}
