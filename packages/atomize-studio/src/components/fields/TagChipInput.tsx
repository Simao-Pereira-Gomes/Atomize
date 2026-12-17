import { createSignal, createUniqueId, For, type JSX, Show } from "solid-js";
import { SchemaInfo } from "../schema-reference-navigation";

export function TagChipInput(props: {
  label: string;
  schemaPath?: string;
  value: string[];
  /** Tags the field inherits (e.g. from Task Defaults): shown greyed, never part of `value`. */
  inherited?: string[];
  /** Hover text for an inherited tag, naming where it comes from. */
  inheritedTitle?: string;
  placeholder?: string;
  onChange: (v: string[]) => void;
  /** Rendered next to the label, e.g. a compact format-toggle pill. */
  labelExtra?: JSX.Element;
}) {
  const inputId = createUniqueId();
  const [draft, setDraft] = createSignal("");
  let inputRef: HTMLInputElement | undefined;

  const commit = () => {
    const val = draft().trim().replace(/,$/, "");
    if (val && !props.value.includes(val)) props.onChange([...props.value, val]);
    setDraft("");
  };

  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Enter" || e.key === ",") { e.preventDefault(); commit(); }
    if (e.key === "Backspace" && draft() === "" && props.value.length > 0)
      props.onChange(props.value.slice(0, -1));
  };

  return (
    <div class="ui-field">
      <div class="flex items-center justify-between">
        <div class="flex items-center gap-2"><label class="ui-label" for={inputId}>{props.label}</label><SchemaInfo path={props.schemaPath} label={props.label} /></div>
        <Show when={props.labelExtra}>{props.labelExtra}</Show>
      </div>
      <div class="sk-combobox-control tag-control">
        <div class="sk-combobox-value">
          <For each={(props.inherited ?? []).filter((tag) => !props.value.includes(tag))}>
            {(tag) => <span class="ms-chip opacity-50" title={props.inheritedTitle ?? "Inherited"} data-inherited="true">{tag}</span>}
          </For>
          <For each={props.value}>
            {(tag) => (
              <span class="ms-chip">
                {tag}
                <button
                  class="ms-chip-remove"
                  type="button"
                  onPointerDown={(e) => e.preventDefault()}
                  onClick={(e) => { e.stopPropagation(); props.onChange(props.value.filter((t) => t !== tag)); }}
                >
                  ×
                </button>
              </span>
            )}
          </For>
          <input
            id={inputId}
            ref={inputRef}
            class="sk-combobox-input tag-input-field"
            type="text"
            value={draft()}
            placeholder={props.value.length === 0 ? (props.placeholder ?? "Type and press Enter...") : ""}
            onInput={(e) => setDraft(e.currentTarget.value)}
            onKeyDown={onKey}
            onBlur={commit}
          />
        </div>
        <Show when={props.value.length > 0}>
          <button
            class="sk-combobox-clear"
            type="button"
            onPointerDown={(e) => e.preventDefault()}
            onClick={(e) => { e.stopPropagation(); props.onChange([]); setDraft(""); inputRef?.focus(); }}
          >
            Clear
          </button>
        </Show>
      </div>
      <p class="tag-helper">Press Enter or comma to add a tag.</p>
    </div>
  );
}
