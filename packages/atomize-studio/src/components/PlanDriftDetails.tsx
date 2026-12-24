// A Parent Work Item's Plan Drift in the Preview, grouped by kind. Report-only: the one action is Resume.
import { For, Show } from "solid-js";
import type { GeneratePlanDrift } from "../generate/live";
import { planDriftView } from "../generate/plan-drift";
import { ExternalLink } from "../links/ExternalLink";

export function PlanDriftDetails(props: {
  drift: GeneratePlanDrift;
  /** Starts a Resume of this Parent Work Item; absent when the previewed run already is one. */
  onResume?: () => void;
}) {
  const view = () => planDriftView(props.drift);
  return (
    <Show when={!view().upToDate} fallback={<p class="mt-2 text-xs font-semibold text-emerald-700 dark:text-emerald-300">No Plan Drift</p>}>
      <div class="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-100">
        <p class="font-bold">Plan Drift</p>
        <For each={view().notes}>{(note) => <p class="mt-1">{note}</p>}</For>
        <For each={view().groups}>
          {(group) => (
            <div class="mt-1">
              <p class="font-semibold">{group.heading}</p>
              <ul class="ml-3 space-y-0.5">
                <For each={group.items}>
                  {(item) => (
                    <li>
                      {item.text}
                      <Show when={item.task}>
                        {(task) => (
                          <>
                            {" "}
                            <Show when={task().url} fallback={`#${task().workItemId}`}>
                              <ExternalLink href={task().url as string} title="Open in Azure DevOps" class="text-indigo-600 hover:underline dark:text-indigo-400">
                                #{task().workItemId} ↗
                              </ExternalLink>
                            </Show>
                          </>
                        )}
                      </Show>
                    </li>
                  )}
                </For>
              </ul>
            </div>
          )}
        </For>
        <Show when={view().canResume && props.onResume}>
          <button type="button" class="mt-2 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-bold text-white !shadow-none" onClick={() => props.onResume?.()}>
            Add missing Tasks (Resume) →
          </button>
        </Show>
      </div>
    </Show>
  );
}
