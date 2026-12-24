import { createMemo, Show } from "solid-js";
import { editableTaskFields, activityField as groundedActivityField } from "../../grounding/grounding-service";
import type { TaskDefaultsStore } from "../../stores/sections";
import { TagChipInput, TextField } from "../fields";
import { CustomFieldsEditor, GroundedValueInput } from "../fields/CustomFieldsEditor";
import type { GroundingSession } from "../GroundingSettings";
import { SchemaInfo } from "../schema-reference-navigation";

/**
 * Edits the Template's `taskDefaults` block. Custom fields are picked from the project when a
 * Connection Profile is selected and typed in otherwise.
 */
export function TaskDefaultsSection(props: { store: TaskDefaultsStore; grounding?: GroundingSession }) {
  const s = props.store;
  const groundedFields = createMemo(() => editableTaskFields(props.grounding?.options()));
  const activityField = createMemo(() => groundedActivityField(props.grounding?.options()));
  const groundedFieldOptions = createMemo<Record<string, string[]>>(() =>
    Object.fromEntries((props.grounding?.options()?.taskFields ?? []).flatMap((field) => field.allowedValues?.length ? [[field.referenceName, field.allowedValues]] : [])),
  );
  const error = (key: string) => s.errors[key];
  return (
    <div class="space-y-7">
      <p class="text-sm text-slate-500 dark:text-slate-400">
        Declared once and applied to every Task this Template produces. Tags and custom fields are added to a Task's own; assignment, priority and activity fill in only where a Task leaves them unset.
      </p>
      <TagChipInput label="Tags" schemaPath="taskDefaults.tags" value={s.fields.tags} onChange={(value) => s.set("tags", value)} placeholder="Add a tag for every Task…" />
      <Show when={error("tags")}><p class="text-xs text-rose-600">{error("tags")}</p></Show>
      <div class="grid gap-5 sm:grid-cols-2">
        <div>
          <TextField label="Assignee" schemaPath="taskDefaults.assignTo" listId="task-defaults-assignee-directives" value={s.fields.assignTo} error={error("assignTo")} onInput={(value) => s.set("assignTo", value)} placeholder="@ParentAssignee, @Me, or email" />
          <datalist id="task-defaults-assignee-directives">
            <option value="@ParentAssignee">Inherit the Parent Work Item assignee</option>
            <option value="@Me">Assign to the connected user</option>
            <option value="@Unassigned">Leave unassigned</option>
          </datalist>
        </div>
        <TextField label="Priority" schemaPath="taskDefaults.priority" value={s.fields.priority} error={error("priority")} onInput={(value) => s.set("priority", value)} placeholder="1" />
        <Show when={activityField()} fallback={<TextField label="Activity" schemaPath="taskDefaults.activity" value={s.fields.activity} error={error("activity")} onInput={(value) => s.set("activity", value)} placeholder="Development" />}>
          {(field) => <div class="ui-field"><span class="ui-label">Activity</span><GroundedValueInput field={field()} value={s.fields.activity} onCommit={(value) => s.set("activity", value === "" ? "" : String(value))} /></div>}
        </Show>
      </div>
      <div>
        <p class="mb-2 flex items-center gap-2 text-sm font-semibold">Custom fields <SchemaInfo path="taskDefaults.customFields" label="Custom fields" /></p>
        <CustomFieldsEditor fields={() => s.fields.customFields} groundedFields={groundedFields()} groundedFieldOptions={groundedFieldOptions()} onChange={s.setCustomFields} />
        <Show when={error("customFields")}><p class="mt-2 text-xs text-rose-600">{error("customFields")}</p></Show>
      </div>
      <Show when={error("block")}><p class="text-xs text-rose-600">{error("block")}</p></Show>
    </div>
  );
}
