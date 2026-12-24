// Plan Drift (#380) as HTML, shared by the Generate dry run and Live Preview.

import type { ParentPlanDrift, PlanDrift } from '@sppg2001/atomize-core/core/plan-drift';
import { NO_PLAN_DRIFT, PLAN_DRIFT_HEADING, type PlanDriftItem, type PlanDriftView, planDriftView, SKIPPED_PLAN_DRIFT_NOTE } from '@sppg2001/atomize-core/core/plan-drift-view';
import { withUnit } from '../estimate-format.js';

function esc(s: unknown): string {
	return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** `#id ↗`, opening the Work Item when it has a link (the page's click handler sends `openLink`). */
export function workItemLink(item: { workItemId: string; url?: string }): string {
	return item.url
		? `<a data-url="${esc(item.url)}" title="Open in Azure DevOps" style="color:var(--vscode-textLink-foreground,var(--vscode-focusBorder));text-decoration:none;cursor:pointer">#${esc(item.workItemId)} ↗</a>`
		: `#${esc(item.workItemId)}`;
}

function driftLines({ notes, groups }: PlanDriftView): string {
	const line = ({ title, task, detail }: PlanDriftItem) =>
		`${esc(title)}${task ? ` (${workItemLink(task)})` : ''}${detail ? `: ${esc(detail)}` : ''}`;
	return [
		...notes.map(note => `<div>${esc(note)}</div>`),
		...groups.map(({ heading, items }) =>
			`<div style="font-weight:600;margin-top:4px">${heading}</div>${items.map(item => `<div style="padding-left:12px">${line(item)}</div>`).join('')}`),
	].join('');
}

/**
 * One Parent Work Item's Plan Drift, grouped by kind. `resumable` offers a Resume (the page sends
 * `finishParents`) when Tasks are missing.
 */
export function planDriftBlock(parentId: string, drift: PlanDrift, options: { resumable: boolean }): string {
	const view = planDriftView(drift, withUnit);
	if (view.upToDate) return `<div style="margin:4px 0 8px;font-size:.8em;color:var(--vscode-descriptionForeground)">${NO_PLAN_DRIFT}</div>`;
	const resume = options.resumable && view.canResume
		? `<button class="btn-primary" style="margin-top:8px" data-finish="${esc(parentId)}">Resume to create missing Tasks</button>`
		: '';
	return `<div style="margin:4px 0 8px;padding:8px 10px;background:rgba(204,167,0,.06);border-left:2px solid rgba(204,167,0,.5);border-radius:2px;font-size:.82em">
<div style="font-weight:700;color:#cca700">${PLAN_DRIFT_HEADING}</div>${driftLines(view)}${resume}
</div>`;
}

/** The Plan Drift of the Parent Work Items excludeIfHasTasks skipped, which have no result of their own. */
export function skippedPlanDriftBlock(entries: ParentPlanDrift[] | undefined): string {
	if (!entries || entries.length === 0) return '';
	const parents = entries.map(entry => `
<div style="font-size:.85em;font-weight:600">${esc(entry.parentId)} · ${esc(entry.title)}</div>
${planDriftBlock(entry.parentId, entry.planDrift, { resumable: true })}`).join('');
	return `<div style="margin-bottom:14px">
<div style="font-size:.8em;color:var(--vscode-descriptionForeground);margin-bottom:6px">${SKIPPED_PLAN_DRIFT_NOTE}</div>${parents}
</div>`;
}
