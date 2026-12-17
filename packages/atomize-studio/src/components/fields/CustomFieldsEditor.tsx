import { createEffect, createSignal, For, onCleanup, Show } from "solid-js";
import { Portal } from "solid-js/web";
import { coerceGroundedTaskValue, type GroundedTaskField } from "../../grounding/grounding-service";

export type Scalar = string | number | boolean;

export const DATE_MACRO_LABELS: Record<string, string> = {
  "@Today": "Today", "@StartOfWeek": "Start of this week", "@StartOfMonth": "Start of this month", "@StartOfYear": "Start of this year",
};

// Renders a datetime field's value for display — either a friendly date or, for one of the
// @Today/@StartOfWeek/@StartOfMonth/@StartOfYear macros custom-field-verifier.ts validates,
// its plain-English label.
export function friendlyDate(value: string): string {
  const macroLabel = DATE_MACRO_LABELS[value];
  if (macroLabel !== undefined) return macroLabel;
  const date = new Date(`${value}T00:00:00`);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

function monthMatrix(year: number, month: number): Array<number | undefined> {
  const firstWeekday = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const cells: Array<number | undefined> = Array.from({ length: firstWeekday }, () => undefined);
  for (let day = 1; day <= daysInMonth; day++) cells.push(day);
  return cells;
}

const DATE_POPOVER_WIDTH = 256;
const DATE_POPOVER_HEIGHT_ESTIMATE = 380;

function DatePicker(props: { value: string; onChange: (next: string) => void }) {
  const pad = (n: number) => String(n).padStart(2, "0");
  const isMacro = () => props.value in DATE_MACRO_LABELS;
  const selected = () => (props.value && !isMacro() ? new Date(`${props.value}T00:00:00`) : undefined);
  const [open, setOpen] = createSignal(false);
  const [coords, setCoords] = createSignal({ top: 0, left: 0 });
  const [viewYear, setViewYear] = createSignal(selected()?.getFullYear() ?? new Date().getFullYear());
  const [viewMonth, setViewMonth] = createSignal(selected()?.getMonth() ?? new Date().getMonth());
  let triggerRef: HTMLButtonElement | undefined;
  let popoverRef: HTMLDivElement | undefined;
  const formatted = () => (props.value ? friendlyDate(props.value) : "Set date");
  const shiftMonth = (delta: number) => { const next = new Date(viewYear(), viewMonth() + delta, 1); setViewYear(next.getFullYear()); setViewMonth(next.getMonth()); };
  const pickDay = (day: number) => { props.onChange(`${viewYear()}-${pad(viewMonth() + 1)}-${pad(day)}`); setOpen(false); };
  const isSelected = (day: number) => {
    const selectedDate = selected();
    return selectedDate?.getFullYear() === viewYear() && selectedDate.getMonth() === viewMonth() && selectedDate.getDate() === day;
  };
  const openPicker = () => {
    const rect = triggerRef?.getBoundingClientRect();
    if (rect) {
      const container = triggerRef?.closest('[role="dialog"]')?.getBoundingClientRect();
      const minLeft = (container?.left ?? 0) + 8;
      const maxLeft = (container?.right ?? window.innerWidth) - DATE_POPOVER_WIDTH - 8;
      const left = Math.min(Math.max(minLeft, rect.left), Math.max(minLeft, maxLeft));
      const top = rect.bottom + DATE_POPOVER_HEIGHT_ESTIMATE + 4 > window.innerHeight ? Math.max(8, rect.top - DATE_POPOVER_HEIGHT_ESTIMATE - 4) : rect.bottom + 4;
      setCoords({ top, left });
    }
    setOpen(true);
  };
  const reposition = () => {
    const rect = triggerRef?.getBoundingClientRect();
    const popRect = popoverRef?.getBoundingClientRect();
    if (!rect || !popRect) return;
    const container = triggerRef?.closest('[role="dialog"]')?.getBoundingClientRect();
    const minLeft = (container?.left ?? 0) + 8;
    const maxLeft = (container?.right ?? window.innerWidth) - popRect.width - 8;
    const left = Math.min(Math.max(minLeft, rect.left), Math.max(minLeft, maxLeft));
    const fitsBelow = popRect.height + 4 <= window.innerHeight - rect.bottom;
    const top = fitsBelow ? rect.bottom + 4 : Math.max(8, rect.top - popRect.height - 4);
    setCoords({ top, left });
  };
  createEffect(() => {
    if (!open()) return;
    viewMonth(); viewYear(); // re-measure when navigating to a month with a different row count
    queueMicrotask(reposition);
  });
  createEffect(() => {
    if (!open()) return;
    const dismiss = () => setOpen(false);
    const clickOutside = (event: MouseEvent) => { const target = event.target as Node; if (!triggerRef?.contains(target) && !popoverRef?.contains(target)) dismiss(); };
    document.addEventListener("mousedown", clickOutside, true);
    window.addEventListener("scroll", dismiss, true);
    window.addEventListener("resize", dismiss);
    onCleanup(() => { document.removeEventListener("mousedown", clickOutside, true); window.removeEventListener("scroll", dismiss, true); window.removeEventListener("resize", dismiss); });
  });
  return (
    <>
      <button ref={triggerRef} type="button" class="flex w-full items-center gap-2 rounded border border-slate-300 bg-white px-2 py-2 text-left text-sm dark:border-slate-600 dark:bg-slate-900" onClick={() => (open() ? setOpen(false) : openPicker())}>
        <span aria-hidden="true">📅</span>{formatted()}
      </button>
      <Show when={open()}>
        <Portal>
          <div
            ref={popoverRef}
            role="dialog"
            class="fixed z-50 w-64 rounded-lg border border-slate-200 bg-white p-3 shadow-xl dark:border-slate-700 dark:bg-slate-900"
            onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); setOpen(false); } }}
            style={{ top: `${coords().top}px`, left: `${coords().left}px` }}
          >
            <div class="flex items-center justify-between">
              <button type="button" class="rounded px-2 py-1 text-sm hover:bg-slate-100 dark:hover:bg-slate-800" aria-label="Previous month" onClick={() => shiftMonth(-1)}>‹</button>
              <span class="text-sm font-semibold">{new Date(viewYear(), viewMonth(), 1).toLocaleDateString(undefined, { month: "long", year: "numeric" })}</span>
              <button type="button" class="rounded px-2 py-1 text-sm hover:bg-slate-100 dark:hover:bg-slate-800" aria-label="Next month" onClick={() => shiftMonth(1)}>›</button>
            </div>
            <div class="mt-2 grid grid-cols-7 gap-1 text-center text-xs">
              <For each={["S", "M", "T", "W", "T", "F", "S"]}>{(d) => <span class="py-1 font-semibold text-slate-400">{d}</span>}</For>
              <For each={monthMatrix(viewYear(), viewMonth())}>{(day) => (
                <Show when={day} keyed fallback={<span />}>
                  {(selectedDay) => <button type="button" class={`rounded py-1 text-sm ${isSelected(selectedDay) ? "bg-indigo-600 font-bold text-white" : "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"}`} onClick={() => pickDay(selectedDay)}>{selectedDay}</button>}
                </Show>
              )}</For>
            </div>
            <div class="mt-3 flex flex-wrap items-center gap-1 border-t border-slate-100 pt-3 dark:border-slate-800">
              <For each={Object.keys(DATE_MACRO_LABELS)}>{(macro) => (
                <button
                  type="button"
                  class={`rounded-full px-2 py-1 text-xs font-semibold ${props.value === macro ? "bg-indigo-600 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"}`}
                  title={props.value === macro ? "Click to remove this macro and pick a date below" : undefined}
                  onClick={() => {
                    const next = props.value === macro ? "" : macro;
                    props.onChange(next);
                    if (next) setOpen(false);
                  }}
                >
                  {DATE_MACRO_LABELS[macro]}
                </button>
              )}</For>
              <Show when={props.value}>
                <button
                  type="button"
                  class="ml-auto rounded-full px-2 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-50 dark:text-rose-300 dark:hover:bg-rose-950/40"
                  onClick={() => props.onChange("")}
                >
                  Clear
                </button>
              </Show>
            </div>
          </div>
        </Portal>
      </Show>
    </>
  );
}

export function GroundedValueInput(props: { field: GroundedTaskField; value: Scalar; onCommit: (value: Scalar) => void }) {
  const [draft, setDraft] = createSignal(props.field.type === "datetime" ? String(props.value).split("T")[0] ?? "" : String(props.value));
  const commit = () => props.onCommit(coerceGroundedTaskValue(props.field, draft()));
  if (props.field.allowedValues?.length) return <select class="rounded border border-slate-300 bg-white px-2 py-2 text-sm dark:border-slate-600 dark:bg-slate-900" value={String(props.value)} onInput={(event) => props.onCommit(coerceGroundedTaskValue(props.field, event.currentTarget.value))}><For each={props.field.allowedValues}>{(option) => <option value={option}>{option}</option>}</For></select>;
  if (props.field.type === "boolean") return <select class="rounded border border-slate-300 bg-white px-2 py-2 text-sm dark:border-slate-600 dark:bg-slate-900" value={String(props.value)} onInput={(event) => props.onCommit(coerceGroundedTaskValue(props.field, event.currentTarget.value))}><option value="true">Yes</option><option value="false">No</option></select>;
  if (props.field.type === "datetime") return <DatePicker value={draft()} onChange={(next) => { setDraft(next); props.onCommit(coerceGroundedTaskValue(props.field, next)); }} />;
  return <input class="rounded border border-slate-300 bg-white px-2 py-2 text-sm dark:border-slate-600 dark:bg-slate-900" type={props.field.type === "integer" || props.field.type === "decimal" ? "number" : "text"} step={props.field.type === "decimal" ? "any" : undefined} value={draft()} onInput={(event) => setDraft(event.currentTarget.value)} onBlur={commit} onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }} />;
}

// Human labels for the field-type badge below. allowedValues takes priority over the raw
// schema type: a picklist field is still typed "string" in Azure DevOps, but its control
// (a <select>, via GroundedValueInput) is what users need to recognize at a glance.
const GROUNDED_TYPE_LABELS: Record<GroundedTaskField["type"], string> = {
  string: "String", integer: "Integer", decimal: "Decimal", boolean: "Boolean", identity: "Identity", datetime: "Date & time",
};
function groundedFieldKindLabel(field: GroundedTaskField): string {
  return field.allowedValues?.length ? "Picklist" : GROUNDED_TYPE_LABELS[field.type];
}

function CustomFieldRow(props: { name: string; value: () => Scalar; field?: GroundedTaskField; options: string[]; onChange: (name: string, value: Scalar) => void; onRename: (name: string, nextName: string) => void; onRemove: (name: string) => void }) {
  const value = () => props.value();
  return <div class="grid gap-2 rounded-lg border border-slate-200 p-3 sm:grid-cols-[1fr_8rem_1fr_auto] dark:border-slate-700"><Show when={props.field} fallback={<><input class="rounded border border-slate-300 bg-white px-2 py-2 text-sm dark:border-slate-600 dark:bg-slate-900" value={props.name} placeholder="Custom.Field" onInput={(event) => props.onRename(props.name, event.currentTarget.value)} /><select class="rounded border border-slate-300 bg-white px-2 py-2 text-sm dark:border-slate-600 dark:bg-slate-900" value={typeof value()} onInput={(event) => { const type = event.currentTarget.value; props.onChange(props.name, type === "number" ? Number(value()) || 0 : type === "boolean" ? value() === true : String(value())); }}><option value="string">String</option><option value="number">Number</option><option value="boolean">Boolean</option></select><Show when={props.options.length} fallback={<input class="rounded border border-slate-300 bg-white px-2 py-2 text-sm dark:border-slate-600 dark:bg-slate-900" type={typeof value() === "number" ? "number" : "text"} value={String(value())} onInput={(event) => props.onChange(props.name, typeof value() === "number" ? Number(event.currentTarget.value) : event.currentTarget.value)} />}><select class="rounded border border-slate-300 bg-white px-2 py-2 text-sm dark:border-slate-600 dark:bg-slate-900" value={String(value())} onInput={(event) => props.onChange(props.name, event.currentTarget.value)}><For each={props.options}>{(option) => <option value={option}>{option}</option>}</For></select></Show></>}>
    {(field) => <><div class="rounded border border-slate-200 bg-slate-50 px-2 py-2 text-sm dark:border-slate-700 dark:bg-slate-800"><span class="block font-medium">{field().name}</span><span class="block truncate text-xs text-slate-500">{field().referenceName}</span></div><div class="flex items-center"><span class="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">{groundedFieldKindLabel(field())}</span></div><GroundedValueInput field={field()} value={value()} onCommit={(next) => props.onChange(props.name, next)} /></>}
  </Show><button class="rounded px-2 text-sm font-semibold text-rose-700 hover:bg-rose-50 dark:text-rose-300" type="button" onClick={() => props.onRemove(props.name)}>Remove</button></div>;
}

export function CustomFieldsEditor(props: { fields: () => Record<string, Scalar> | undefined; groundedFields: GroundedTaskField[]; groundedFieldOptions: Record<string, string[]>; onChange: (fields: Record<string, Scalar> | undefined) => void }) {
  const fields = () => props.fields() ?? {};
  const [adding, setAdding] = createSignal(false);
  const [draft, setDraft] = createSignal("");
  const update = (name: string, value: Scalar) => props.onChange({ ...fields(), [name]: value });
  const groundedField = (referenceName: string) => props.groundedFields.find((field) => field.referenceName === referenceName);
  const rename = (name: string, nextName: string) => { const value = fields()[name]; if (value === undefined) return; const next = { ...fields() }; delete next[name]; next[nextName] = value; props.onChange(next); };
  const remove = (name: string) => { const next = { ...fields() }; delete next[name]; props.onChange(Object.keys(next).length ? next : undefined); };
  // A single entry point replaces the old two-block layout (a big "connected project"
  // callout plus a separate "add manually" button): typing a name that matches a
  // connected field (via the datalist) adds it grounded; anything else becomes a manual
  // Custom.* field, same as before but named up front instead of renamed after adding.
  const commitAdd = () => {
    const raw = draft().trim();
    setDraft(""); setAdding(false);
    if (!raw) return;
    const matched = props.groundedFields.find((field) => field.name.toLowerCase() === raw.toLowerCase() || field.referenceName.toLowerCase() === raw.toLowerCase());
    if (matched) { update(matched.referenceName, matched.type === "boolean" ? false : matched.type === "integer" || matched.type === "decimal" ? 0 : ""); return; }
    update(raw.startsWith("Custom.") ? raw : `Custom.${raw}`, "");
  };
  return <div class="space-y-2">
    <For each={Object.keys(fields())}>{(name) => <CustomFieldRow name={name} value={() => fields()[name] ?? ""} field={groundedField(name)} options={props.groundedFieldOptions[name] ?? []} onChange={update} onRename={rename} onRemove={remove} />}</For>
    <Show when={adding()} fallback={<button type="button" class="text-sm font-semibold text-indigo-600 hover:underline dark:text-indigo-300" onClick={() => setAdding(true)}>+ Add field</button>}>
      <input
        autofocus
        list="custom-field-suggestions"
        class="w-full rounded-lg border border-indigo-300 px-3 py-2 text-sm outline-none dark:border-indigo-700 dark:bg-slate-900"
        placeholder={props.groundedFields.length ? "Search connected fields or type a new one..." : "Type a field name..."}
        value={draft()}
        onInput={(event) => setDraft(event.currentTarget.value)}
        onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); commitAdd(); } if (event.key === "Escape") { setDraft(""); setAdding(false); } }}
        onBlur={commitAdd}
      />
      <datalist id="custom-field-suggestions"><For each={props.groundedFields.filter((field) => !(field.referenceName in fields()))}>{(field) => <option value={field.name} />}</For></datalist>
    </Show>
  </div>;
}
