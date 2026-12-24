// One collapsible Parent Work Item section per Generate result — mirrors the VS Code extension's
// execParentResult (generate-html.ts): task rows link out to the real created Work Item.
import { For, Show } from "solid-js";
import type { GenerateResultRow as GenerateResultRowData } from "../generate/live";
import { ExternalLink } from "../links/ExternalLink";

export function GenerateResultRow(props: { row: GenerateResultRowData; open: boolean; onToggleOpen: () => void }) {
  const failed = () => !props.row.success;
  const stoppedEarly = () => props.row.stoppedEarly === true;
  return (
    <div class={`mb-2 overflow-hidden rounded-xl border ${failed() ? "border-rose-200 dark:border-rose-900" : "border-slate-100 dark:border-slate-800"}`}>
      <button
        type="button"
        class="flex w-full items-center gap-2 !border-0 !bg-transparent px-3 py-2.5 text-left !shadow-none"
        onClick={props.onToggleOpen}
        aria-expanded={props.open}
      >
        <span class={`shrink-0 text-[10px] text-slate-400 transition-transform duration-150 ${props.open ? "rotate-90" : ""}`}>▸</span>
        <span class={failed() ? "text-rose-600" : stoppedEarly() ? "text-amber-600" : "text-emerald-600"}>{failed() ? "✗" : stoppedEarly() ? "◐" : "✓"}</span>
        <span class="flex-1 truncate text-sm font-semibold text-slate-950 dark:text-white">{props.row.parent.title}</span>
        <Show when={props.row.parent.url} fallback={<span class="shrink-0 text-xs font-semibold text-slate-500 dark:text-slate-400">{props.row.parent.id}</span>}>
          <ExternalLink
            href={props.row.parent.url as string}
            title="Open in Azure DevOps"
            class="shrink-0 text-xs font-semibold text-indigo-600 hover:underline dark:text-indigo-400"
          >
            {props.row.parent.id} ↗
          </ExternalLink>
        </Show>
        <span class={`shrink-0 text-xs font-semibold ${failed() ? "text-rose-700 dark:text-rose-300" : stoppedEarly() ? "text-amber-700 dark:text-amber-300" : "text-emerald-700 dark:text-emerald-300"}`}>
          {failed() ? "failed" : stoppedEarly() ? `stopped · ${props.row.tasksCreated.length} of ${props.row.tasksPlanned.length} created` : `${props.row.tasksCreated.length} created`}
        </span>
      </button>
      <Show when={props.open}>
        <div class="px-3 pb-3">
          <Show
            when={!failed()}
            fallback={<div class="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800 dark:border-rose-900 dark:bg-rose-950/30 dark:text-rose-200">{props.row.error}</div>}
          >
            <For each={props.row.tasksCreated}>
              {(task) => (
                <div class="flex items-center gap-2 py-1 text-sm">
                  <span class="shrink-0 text-emerald-600">✓</span>
                  <Show when={task.url} fallback={<span class="shrink-0 font-semibold text-slate-500 dark:text-slate-400">#{task.id}</span>}>
                    <ExternalLink href={task.url as string} title="Open in Azure DevOps" class="shrink-0 font-semibold text-indigo-600 hover:underline dark:text-indigo-400">
                      #{task.id}
                    </ExternalLink>
                  </Show>
                  <span class="truncate text-slate-600 dark:text-slate-300">{task.title}</span>
                </div>
              )}
            </For>
          </Show>
        </div>
      </Show>
    </div>
  );
}
