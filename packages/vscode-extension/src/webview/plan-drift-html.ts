// Plan Drift (#380) as HTML, shared by the Generate dry run and Live Preview.

import type { PlanDrift } from '@sppg2001/atomize-core/core/plan-drift';
import { withUnit } from '../estimate-format.js';

/** A Parent Work Item excludeIfHasTasks skipped that has Atomize-created Tasks. */
export interface SkippedPlanDrift {
	parentId: string;
	title: string;
	planDrift: PlanDrift;
}

function esc(s: unknown): string {
	return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** `#id ↗`, opening the Work Item when it has a link (the page's click handler sends `openLink`). */
export function workItemLink(item: { workItemId: string; url?: string }): string {
	return item.url
		? `<a data-url="${esc(item.url)}" title="Open in Azure DevOps" style="color:var(--vscode-textLink-foreground,var(--vscode-focusBorder));text-decoration:none;cursor:pointer">#${esc(item.workItemId)} ↗</a>`
		: `#${esc(item.workItemId)}`;
}

function group(heading: string, items: string[]): string {
	if (items.length === 0) return '';
	return `<div style="font-weight:600;margin-top:4px">${heading}</div>${items.map(item => `<div style="padding-left:12px">${item}</div>`).join('')}`;
}

function driftLines(drift: PlanDrift): string {
	const value = (estimate: number) => esc(withUnit(estimate, drift.estimateUnit));
	const task = (item: { title: string; workItemId: string; url?: string }) => `${esc(item.title)} (${workItemLink(item)})`;
	const { unresolvedEstimate, revision } = drift;

	return [
		unresolvedEstimate
			? `<div>${esc(unresolvedEstimate.reason)}; ${unresolvedEstimate.action === 'skip' ? 'Tasks' : 'estimates'} not compared</div>`
			: '',
		group('Estimates', drift.estimate.map(e => `${task(e)}: ${e.current === undefined ? 'none' : value(e.current)} now, ${value(e.planned)} planned`)),
		revision
			? group('Revision', [`Tasks from ${revision.recorded.map(r => (r === null ? 'an unrecorded Revision' : esc(r))).join(', ')}; the Template is at ${esc(revision.current)}`])
			: '',
		group('Missing', drift.missing.map(m => esc(m.title))),
		group('Not in plan', drift.notInPlan.map(task)),
		...drift.otherTemplates.map(name => `<div>Made by ${esc(name)} (not compared)</div>`),
	].join('');
}

/**
 * One Parent Work Item's Plan Drift, grouped by kind. `resumable` offers a Resume (the page sends
 * `finishParents`) when Tasks are missing.
 */
export function planDriftBlock(parentId: string, drift: PlanDrift, options: { resumable: boolean }): string {
	const lines = driftLines(drift);
	if (!lines) return `<div style="margin:4px 0 8px;font-size:.8em;color:var(--vscode-descriptionForeground)">No Plan Drift</div>`;
	const resume = options.resumable && drift.missing.length > 0
		? `<button class="btn-primary" style="margin-top:8px" data-finish="${esc(parentId)}">Resume to create missing Tasks</button>`
		: '';
	return `<div style="margin:4px 0 8px;padding:8px 10px;background:rgba(204,167,0,.06);border-left:2px solid rgba(204,167,0,.5);border-radius:2px;font-size:.82em">
<div style="font-weight:700;color:#cca700">Plan Drift</div>${lines}${resume}
</div>`;
}

/** The Plan Drift of the Parent Work Items excludeIfHasTasks skipped, which have no result of their own. */
export function skippedPlanDriftBlock(entries: SkippedPlanDrift[] | undefined): string {
	if (!entries || entries.length === 0) return '';
	const parents = entries.map(entry => `
<div style="font-size:.85em;font-weight:600">${esc(entry.parentId)} · ${esc(entry.title)}</div>
${planDriftBlock(entry.parentId, entry.planDrift, { resumable: true })}`).join('');
	return `<div style="margin-bottom:14px">
<div style="font-size:.8em;color:var(--vscode-descriptionForeground);margin-bottom:6px">Skipped by excludeIfHasTasks: their existing Tasks compared with today's plan</div>${parents}
</div>`;
}
