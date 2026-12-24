import type { PlanDrift } from '@sppg2001/atomize-core/core/plan-drift';
import { fmtEstimate, withUnit } from '../estimate-format.js';
import { PANEL_CSS, skeletonParentCards, skeletonRegion } from '../webview/panel-css.js';
import { planDriftBlock, type SkippedPlanDrift, skippedPlanDriftBlock, workItemLink } from '../webview/plan-drift-html.js';
import css from '../webview/styles.generated.css';

// Types matching CLI AtomizationReport JSON output

export interface GenerateTask {
	title: string;
	estimation?: number;
	estimationPercent?: number;
	tags?: string[];
	priority?: number;
	dependsOn?: string[];
}

export interface GenerateParent {
	id: string;
	title: string;
	url?: string;
	estimation?: number;
}

export interface GenerateCreatedTask {
	id: string;
	title: string;
	url?: string;
}

export interface GenerateSkippedTask {
	templateTask: { title: string };
	reason: string;
}

export interface GenerateResult {
	parent: GenerateParent;
	tasksCalculated: GenerateTask[];
	tasksCreated: GenerateCreatedTask[];
	tasksSkipped?: GenerateSkippedTask[];
	success: boolean;
	error?: string;
	estimateUnit?: string;
	estimationSummary?: {
		parentEstimation: number;
		totalTaskEstimation: number;
		percentageUsed: number;
	};
	/** The run stopped while this Parent's Tasks were being created; those created are kept. */
	stoppedEarly?: boolean;
	/** A resumed Parent Work Item: planned Tasks that already exist (the rest are `tasksCalculated`), and children not in the plan. */
	resume?: {
		/** `url` opens the Work Item, so the user can check it is the right Task. */
		existing: Array<{ title: string; workItemId: string; url?: string }>;
		notInPlan: Array<{ title: string; workItemId: string; url?: string }>;
		complete: boolean;
	};
	/** Dry runs only; absent when the Parent Work Item has no Atomize-created Tasks. */
	planDrift?: PlanDrift;
}

export interface GenerateReport {
	templateName: string;
	parentsProcessed: number;
	parentsSuccess: number;
	parentsFailed: number;
	tasksCalculated: number;
	tasksCreated: number;
	tasksSkipped: number;
	dryRun: boolean;
	results: GenerateResult[];
	errors: Array<{ parentId: string; error: string }>;
	warnings: string[];
	executionTime: number;
	/** Present when the run was cancelled or timed out before it finished. */
	stopped?: { reason: 'cancelled' | 'timedOut'; message: string; parentsNotStarted: string[] };
	/** The Generation Run's id, written on every Task it created; absent for a dry run. */
	runId?: string;
	/** Resume only: a note per Parent whose Tasks record a different Template than the one used. Absent when none. */
	templateWarnings?: string[];
	/** Parent Work Items excludeIfHasTasks skipped that look partly created. Absent in reports from before #331. */
	partlyCreated?: Array<{ parentId: string; title: string; tasksExisting: number; tasksPlanned: number }>;
	/** Dry runs only: the Plan Drift of the Parent Work Items excludeIfHasTasks skipped. Absent when none. */
	skippedPlanDrift?: SkippedPlanDrift[];
	/** Dry runs only: how many matched Parent Work Items, skipped ones included, have any Plan Drift. */
	parentsWithDrift?: number;
}

// Shared utilities

function esc(s: unknown): string {
	return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

const plural = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`;

/** A resumed Parent's Tasks that already exist, and its children no planned Task matched, each linked to its Work Item. */
function resumeLines(result: GenerateResult): string {
	const resume = result.resume;
	if (!resume) return '';
	const existing = resume.existing.map(task => `
<div style="padding:6px 10px;border:1px dashed rgba(255,255,255,.12);border-radius:3px;margin-bottom:3px;display:flex;align-items:center;gap:8px;color:var(--vscode-descriptionForeground)">
  <span style="font-size:.88em;flex:1">${esc(task.title)}</span>
  <span style="font-size:.78em;font-weight:600">Exists · ${workItemLink(task)}</span>
</div>`).join('');
	const complete = resume.complete
		? `<div style="margin:4px 0 8px;font-size:.82em;color:var(--vscode-testing-iconPassed)">Already complete: every planned Task exists</div>`
		: '';
	// Plan Drift lists the Atomize-created ones itself.
	const drifted = new Set(result.planDrift?.notInPlan.map(task => task.workItemId));
	const others = resume.notInPlan.filter(child => !drifted.has(child.workItemId));
	const notInPlan = others.length > 0
		? `<div style="margin:4px 0 8px;font-size:.8em;color:var(--vscode-descriptionForeground)">Not in the plan, left as they are: ${others.map(child => `${esc(child.title)} (${workItemLink(child)})`).join(', ')}</div>`
		: '';
	return complete + existing + notInPlan;
}

/** In a Resume, Create already adds the missing Tasks. */
function parentDrift(result: GenerateResult): string {
	return result.planDrift ? planDriftBlock(result.parent.id, result.planDrift, { resumable: !result.resume }) : '';
}

/** How many Parent Work Items have Plan Drift; empty when none do. */
function driftSummary(report: GenerateReport): string {
	const count = report.parentsWithDrift ?? 0;
	if (count === 0) return '';
	return `<div style="margin-bottom:10px;font-size:.84em;color:#cca700">${count} ${count === 1 ? 'Parent Work Item has' : 'Parent Work Items have'} Plan Drift</div>`;
}

/** Resume only: the Parent Work Items whose Tasks record a different Template than the one this run used. */
function templateWarningsBlock(report: GenerateReport): string {
	const warnings = report.templateWarnings ?? [];
	if (warnings.length === 0) return '';
	return noticeBox(`<div style="font-weight:600;margin-bottom:4px">Resuming with a different Template than the one recorded</div>${warnings.map(w => `<div>${esc(w)}</div>`).join('')}`);
}

function finishButton(parentIds: string[], label: string): string {
	return `<button class="btn-primary" style="margin-top:8px" data-finish="${esc(parentIds.join(','))}">${esc(label)}</button>`;
}

/** One Parent Work Item the user can tick or untick before finishing; the block's button takes the ticked ones. */
function selectableParent(parentId: string, text: string, ticked = true): string {
	return `<label style="display:flex;align-items:center;gap:6px;padding:2px 0;cursor:pointer"><input type="checkbox"${ticked ? ' checked' : ''} data-parent="${esc(parentId)}">${text}</label>`;
}

function noticeBox(content: string): string {
	return `<div style="margin:0 0 14px;padding:10px 12px;background:rgba(204,167,0,.06);border-left:2px solid rgba(204,167,0,.5);border-radius:2px;font-size:.84em">${content}</div>`;
}

/**
 * Parent Work Items excludeIfHasTasks skipped that look partly created. In a dry run that previewed other
 * Parent Work Items, they can be ticked to join it: the run becomes one Resume of the previewed Parent Work Items and the
 * ticked ones (a Resume of a Parent Work Item with no Tasks creates all of them). Otherwise they are finished on
 * their own.
 */
function partlyCreatedBlock(report: GenerateReport): string {
	const parents = report.partlyCreated ?? [];
	if (parents.length === 0) return '';
	const previewed = report.dryRun ? report.results.filter(result => result.success).map(result => result.parent.id) : [];
	const joining = previewed.length > 0;
	const rows = parents.map(parent => selectableParent(
		parent.parentId,
		`${esc(parent.parentId)} · ${esc(parent.title)}: ${parent.tasksExisting} of ${parent.tasksPlanned} planned Tasks exist`,
		!joining,
	)).join('');
	const ids = esc(parents.map(parent => parent.parentId).join(','));
	const action = joining
		? `<button class="btn-primary" style="margin-top:8px" data-finish="${ids}" data-base="${esc(previewed.join(','))}">Include in this run</button>
<div style="margin-top:4px;color:var(--vscode-descriptionForeground)">Tick the Parent Work Items to finish along with the ones above. The preview runs again with only the missing Tasks.</div>`
		: finishButton(parents.map(parent => parent.parentId), 'Finish selected Parent Work Items');
	return noticeBox(`<div style="font-weight:600;margin-bottom:4px;color:#cca700">Skipped as already having Tasks, but they look partly created</div>${rows}${action}`);
}

/**
 * Why a run stopped, and one list of the Parent Work Items it left part-way through and those it never
 * started: a Resume finishes both, since for a Parent Work Item with no Tasks it creates all of them.
 */
function stoppedBlock(report: GenerateReport): string {
	const stopped = report.stopped;
	if (!stopped) return '';
	const stoppedEarly = report.results.filter(result => result.stoppedEarly);
	const title = stopped.reason === 'timedOut' ? stopped.message : 'Run cancelled. Tasks already created were kept.';
	const rows = [
		...stoppedEarly.map(result => selectableParent(result.parent.id, `${esc(result.parent.id)} · ${esc(result.parent.title)}: ${result.tasksCreated.length} of ${result.tasksCalculated.length} Tasks created`)),
		...stopped.parentsNotStarted.map(id => selectableParent(id, `${esc(id)}: not started`)),
	].join('');
	const ids = [...stoppedEarly.map(result => result.parent.id), ...stopped.parentsNotStarted];
	const finish = ids.length > 0 ? finishButton(ids, 'Finish selected Parent Work Items') : '';
	return noticeBox(`<div style="font-weight:600;margin-bottom:4px;color:#cca700">${esc(title)}</div>${rows}${finish}`);
}

function pctColor(pct: number): string {
	if (pct > 100) return 'var(--vscode-notificationsErrorIcon-foreground)';
	if (pct > 80) return '#cca700';
	return 'var(--vscode-testing-iconPassed)';
}

function fmtPct(pct: number): string {
	return pct.toLocaleString(undefined, { maximumFractionDigits: 2 });
}

const GEN_CSS = `${css}
${PANEL_CSS}
body{color:var(--vscode-editor-foreground);background:var(--vscode-editor-background);font-family:var(--vscode-font-family);font-size:var(--vscode-font-size);margin:0;padding:0 18px 90px;line-height:1.625}
.stale-notice{font-size:.84em;color:var(--vscode-editorWarning-foreground,#cca700);margin-bottom:10px}
.live-status{display:flex;align-items:center;gap:10px;margin-bottom:10px}
.live-progress{padding-left:24px}
.chev{display:inline-block;width:14px;text-align:center;font-size:.9em;color:var(--vscode-descriptionForeground);transition:transform .15s ease}
details[open]>summary .chev{transform:rotate(90deg)}
summary{list-style:none;cursor:pointer;user-select:none}
summary::-webkit-details-marker{display:none}
details:not([open])>summary{border-bottom:none!important;margin-bottom:0!important}
.view-toggle{display:inline-flex;align-items:center;gap:12px;flex-shrink:0;margin-top:1px}
.view-toggle__option{appearance:none;position:relative;border:0;background:transparent;color:var(--vscode-descriptionForeground);opacity:.58;font-family:var(--vscode-font-family);font-size:.78em;font-weight:500;line-height:1;padding:3px 0 7px;cursor:pointer}
.view-toggle__option:hover{opacity:.86;color:var(--vscode-editor-foreground)}
.view-toggle__option[aria-selected="true"]{opacity:1;color:var(--vscode-editor-foreground);font-weight:600}
.view-toggle__option[aria-selected="true"]::after{content:"";position:absolute;left:50%;bottom:0;width:4px;height:4px;border-radius:50%;background:var(--vscode-testing-iconPassed);transform:translateX(-50%)}
.action-zone{border-top:1px solid var(--vscode-panel-border,#3d3d3d);margin-top:18px;padding-top:14px}
.split-btn{display:inline-flex;border-radius:2px}
.split-btn__main{border-radius:2px 0 0 2px}
.split-btn__arrow{border-radius:0 2px 2px 0;border-left:1px solid rgba(255,255,255,.22)!important;padding:6px 10px;font-size:.9em;line-height:1}
.split-btn__arrow:hover{background:var(--vscode-button-hoverBackground)}
.split-menu{display:none;position:absolute;top:calc(100% + 8px);right:0;left:auto;min-width:240px;background:var(--vscode-menu-background,#252526);border:1px solid rgba(255,255,255,.12);border-radius:3px;padding:4px 0;z-index:200;box-shadow:0 6px 24px rgba(0,0,0,.65),0 1px 4px rgba(0,0,0,.4)}
.split-menu.open{display:block}
.split-menu::before{content:'';position:absolute;top:-7px;right:7px;width:0;height:0;border-left:7px solid transparent;border-right:7px solid transparent;border-bottom:7px solid rgba(255,255,255,.12)}
.split-menu::after{content:'';position:absolute;top:-6px;right:8px;width:0;height:0;border-left:6px solid transparent;border-right:6px solid transparent;border-bottom:6px solid var(--vscode-menu-background,#252526)}
.menu-row{display:flex;align-items:flex-start;gap:8px;cursor:pointer;padding:6px 12px;margin:0;width:100%;box-sizing:border-box;transition:background .08s}
.menu-row:hover{background:rgba(255,255,255,.07)}`;

function panelHeader(
	mode: 'default' | 'compact',
	showToggle: boolean,
	shortFile: string,
	profile: string,
	filterLabel?: string,
	parentIds?: string[],
): string {
	const toggleHtml = showToggle
		? `<div class="view-toggle" role="tablist" aria-label="Panel layout">
    <button type="button" role="tab" aria-selected="${mode === 'default'}" class="view-toggle__option" onclick="switchMode('default')">Standard</button>
    <button type="button" role="tab" aria-selected="${mode === 'compact'}" class="view-toggle__option" onclick="switchMode('compact')">Compact</button>
  </div>`
		: '';

	const subtitle = filterLabel
		? `<span style="font-size:.78em;color:var(--vscode-descriptionForeground)">${esc(filterLabel)}</span>
       <span style="font-size:.78em;color:var(--vscode-descriptionForeground)">·</span>
       <span style="font-size:.78em;font-weight:600">${esc(profile)}</span>`
		: `<span style="font-size:.78em;font-weight:600">${esc(profile)}</span>`;

	const parentFilterHtml = parentIds && parentIds.length > 0
		? `<div style="font-size:.75em;color:var(--vscode-focusBorder);margin-top:3px">Parent Work Items: ${esc(parentIds.join(', '))}</div>`
		: '';

	return `
<div style="padding-top:16px;margin-bottom:12px">
  <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:16px">
    <div style="min-width:0;flex:1">
      <div style="display:flex;align-items:center;gap:8px;margin-bottom:5px;flex-wrap:wrap">
        <span class="generate-badge">GENERATE</span>
        ${subtitle}
      </div>
      <div style="font-size:.8em;color:var(--vscode-descriptionForeground);font-family:var(--vscode-editor-font-family,monospace)">${esc(shortFile)}</div>
      ${parentFilterHtml}
    </div>
    ${toggleHtml}
  </div>
</div>
<div style="border-top:1px solid var(--vscode-panel-border,#3d3d3d);margin-bottom:14px"></div>`;
}

function dryRunKpis(report: GenerateReport): string {
	const totalH = report.results.reduce((s, r) => s + (r.estimationSummary?.totalTaskEstimation ?? 0), 0);
	const totalBudget = report.results.reduce((s, r) => s + (r.estimationSummary?.parentEstimation ?? 0), 0);
	const pct = totalBudget > 0 ? (totalH / totalBudget) * 100 : 0;
	const col = pctColor(pct);

	const kpis: [string, string, string][] = [
		['Parent Work Items', String(report.parentsSuccess), 'var(--vscode-editor-foreground)'],
		['Tasks', String(report.tasksCalculated), 'var(--vscode-editor-foreground)'],
		['Total', withUnit(totalH, report.results[0]?.estimateUnit), 'var(--vscode-testing-iconPassed)'],
		['Budget', totalBudget > 0 ? `${fmtPct(pct)}%` : '—', col],
	];

	return `
<div style="margin-bottom:14px">
  <div style="display:flex;align-items:center;gap:8px;margin-bottom:10px">
    <span class="dry-run-badge">DRY RUN</span>
    <span style="font-size:.82em;color:var(--vscode-descriptionForeground)">Simulated: no tasks created yet</span>
  </div>
  <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:8px">
    ${kpis.map(([l, v, c]) => `
    <div style="padding:9px 10px;background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.08);border-radius:3px;text-align:center">
      <div style="font-size:1.4em;font-weight:700;color:${c};line-height:1.2">${esc(v)}</div>
      <div style="font-size:.75em;color:var(--vscode-descriptionForeground);margin-top:2px">${esc(l)}</div>
    </div>`).join('')}
  </div>
</div>`;
}

function parentSection(result: GenerateResult): string {
	const { parent, tasksCalculated: tasks, tasksSkipped } = result;
	const u = result.estimateUnit;
	const parentH = result.estimationSummary?.totalTaskEstimation ?? tasks.reduce((s, t) => s + (t.estimation ?? 0), 0);
	const skippedCount = tasksSkipped?.length ?? 0;

	const parentLink = parent.url
		? `<a data-url="${esc(parent.url)}" onclick="event.stopPropagation()" style="color:var(--vscode-focusBorder);text-decoration:none;cursor:pointer">#${esc(parent.id)} ↗</a>`
		: `<span style="color:var(--vscode-focusBorder)">#${esc(parent.id)}</span>`;

	const warningHtml = skippedCount > 0
		? `<div style="margin:4px 0 8px;padding:5px 10px;background:rgba(204,167,0,.06);border-left:2px solid rgba(204,167,0,.35);border-radius:1px;font-size:.82em;color:#cca700">${skippedCount} task${skippedCount === 1 ? '' : 's'} skipped${tasksSkipped?.[0] ? `: ${esc(tasksSkipped[0].reason)}` : ''}</div>`
		: (!result.success && result.error
			? `<div style="margin:4px 0 8px;padding:5px 10px;background:rgba(241,76,76,.06);border-left:2px solid rgba(241,76,76,.2);border-radius:1px;font-size:.82em;color:var(--vscode-errorForeground,#f48771)">${esc(result.error)}</div>`
			: '');

	const taskItems = tasks.map((t, i) => `
<div style="padding:6px 10px;background:rgba(255,255,255,.03);border:1px solid rgba(255,255,255,.07);border-radius:3px;margin-bottom:3px;display:flex;align-items:center;gap:8px">
  <span style="font-size:.75em;color:var(--vscode-descriptionForeground);min-width:18px;text-align:right">${i + 1}.</span>
  <span style="font-size:.88em;font-weight:600;flex:1">${esc(t.title)}</span>
  ${(t.tags ?? []).map(tag => `<span class="tag">${esc(tag)}</span>`).join('')}
  ${t.priority != null ? `<span class="tag" style="color:#cca700">P${t.priority}</span>` : ''}
  <span style="font-size:.88em;font-weight:700;color:var(--vscode-testing-iconPassed)">${fmtEstimate(t.estimation, u)}</span>
</div>`).join('');

	return `
<details open style="margin-bottom:10px">
  <summary style="display:flex;align-items:center;gap:8px;padding:7px 0;border-bottom:1px solid var(--vscode-panel-border,#3d3d3d);margin-bottom:8px">
    <span class="chev">›</span>
    <div style="font-size:.88em;font-weight:600;flex:1">${esc(parent.title)}</div>
    <div style="display:flex;align-items:center;gap:10px;font-size:.78em;color:var(--vscode-descriptionForeground)">
      ${parentLink}
      <span>${tasks.length} task${tasks.length !== 1 ? 's' : ''}</span>
      <span style="color:var(--vscode-testing-iconPassed);font-weight:700">${withUnit(parentH, u)}</span>
    </div>
  </summary>
  ${warningHtml}${parentDrift(result)}${resumeLines(result)}${taskItems}
</details>`;
}

function parentSectionCompact(result: GenerateResult): string {
	const { parent, tasksCalculated: tasks, tasksSkipped } = result;
	const u = result.estimateUnit;
	const parentH = result.estimationSummary?.totalTaskEstimation ?? tasks.reduce((s, t) => s + (t.estimation ?? 0), 0);
	const skippedCount = tasksSkipped?.length ?? 0;

	const parentLink = parent.url
		? `<a data-url="${esc(parent.url)}" onclick="event.stopPropagation()" style="color:var(--vscode-focusBorder);text-decoration:none;cursor:pointer">#${esc(parent.id)} ↗</a>`
		: `<span style="color:var(--vscode-focusBorder)">#${esc(parent.id)}</span>`;

	const warningHtml = skippedCount > 0
		? `<div style="margin-bottom:5px;font-size:.78em;color:#cca700">⚠ ${skippedCount} task${skippedCount === 1 ? '' : 's'} skipped${tasksSkipped?.[0] ? `: ${esc(tasksSkipped[0].reason)}` : ''}</div>`
		: (!result.success && result.error
			? `<div style="margin-bottom:5px;font-size:.78em;color:var(--vscode-errorForeground,#f48771)">✗ ${esc(result.error)}</div>`
			: '');

	const rows = tasks.map((t, i) => `
<tr style="border-bottom:1px solid rgba(255,255,255,.04)">
  <td style="padding:4px 8px 4px 0;color:var(--vscode-descriptionForeground);text-align:right;vertical-align:top">${i + 1}</td>
  <td style="padding:4px 8px;font-weight:600;vertical-align:top">${esc(t.title)}</td>
  <td style="padding:4px 8px;text-align:right;color:var(--vscode-testing-iconPassed);font-weight:700;vertical-align:top">${fmtEstimate(t.estimation, u)}</td>
  <td style="padding:4px 0;vertical-align:top">${(t.tags ?? []).map(tag => `<span class="tag">${esc(tag)}</span>`).join(' ')}</td>
</tr>`).join('');

	return `
<details open style="margin-bottom:10px">
  <summary style="display:flex;align-items:center;gap:8px;padding:5px 0;border-bottom:1px solid var(--vscode-panel-border,#3d3d3d);margin-bottom:6px">
    <span class="chev">›</span>
    <span style="font-size:.85em;font-weight:600;flex:1">${esc(parent.title)}</span>
    <span style="font-size:.78em;color:var(--vscode-descriptionForeground)">
      ${parentLink} · ${tasks.length} tasks · <strong style="color:var(--vscode-testing-iconPassed)">${withUnit(parentH, u)}</strong>
    </span>
  </summary>
  ${warningHtml}${parentDrift(result)}${resumeLines(result)}<div style="overflow-x:auto">
    <table style="width:100%;border-collapse:collapse;font-size:.83em">
      <thead><tr>
        <th style="text-align:right;padding:3px 8px 5px 0;font-size:.78em;text-transform:uppercase;letter-spacing:.06em;color:var(--vscode-descriptionForeground);border-bottom:1px solid var(--vscode-panel-border,#3d3d3d)">#</th>
        <th style="text-align:left;padding:3px 8px 5px;font-size:.78em;text-transform:uppercase;letter-spacing:.06em;color:var(--vscode-descriptionForeground);border-bottom:1px solid var(--vscode-panel-border,#3d3d3d)">Task</th>
        <th style="text-align:right;padding:3px 8px 5px;font-size:.78em;text-transform:uppercase;letter-spacing:.06em;color:var(--vscode-descriptionForeground);border-bottom:1px solid var(--vscode-panel-border,#3d3d3d)">Est</th>
        <th style="text-align:left;padding:3px 0 5px;font-size:.78em;text-transform:uppercase;letter-spacing:.06em;color:var(--vscode-descriptionForeground);border-bottom:1px solid var(--vscode-panel-border,#3d3d3d)">Tags</th>
      </tr></thead>
      <tbody>${rows}</tbody>
    </table>
  </div>
</details>`;
}

/** Runs the dry run again with the same profile, Parent Work Items, and Finish setting. */
function rerunButton(): string {
	return `<button type="button" class="btn-secondary" data-rerun title="Run the dry run again with the same profile, Parent Work Items, and Finish setting"><span class="btn-secondary__icon" aria-hidden="true">↻</span>Re-run dry run</button>`;
}

/**
 * The Create button, its runtime settings, and Re-run. When an Atomize file was saved since the dry
 * run, Create is disabled: it would create Tasks from a plan nobody has previewed.
 */
function splitButton(nTasks: number, profile: string, stale = false): string {
	const disabled = stale ? ' disabled' : '';
	const staleNotice = stale
		? `<div class="stale-notice" id="stale-notice">⚠ An Atomize file was saved after this dry run, so the plan may have changed. Re-run the dry run to create Tasks.</div>`
		: '';
	return `
<div class="action-zone">
  ${staleNotice}
  <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
  <div style="position:relative;display:inline-block" id="split-container">
    <div class="split-btn">
      <button class="btn-primary split-btn__main" id="btn-create"${disabled}>Create ${nTasks} Task${nTasks === 1 ? '' : 's'} in ${esc(profile)}…</button>
      <button class="btn-primary split-btn__arrow" id="split-arrow" onclick="toggleMenu(event)" title="Runtime settings" aria-haspopup="true" aria-expanded="false"${disabled}>▾</button>
    </div>
    <div class="split-menu" id="split-menu" role="menu">
      <label class="menu-row">
        <input type="checkbox" id="coe-check"
          style="margin-top:2px;flex-shrink:0;width:13px;height:13px;cursor:pointer;accent-color:var(--vscode-focusBorder)">
        <div>
          <div style="font-size:.87em">Continue on task failure</div>
          <div style="font-size:.78em;color:var(--vscode-descriptionForeground);margin-top:2px;line-height:1.4">
            If a task fails to create, the tool will skip it and attempt the rest.
          </div>
        </div>
      </label>
    </div>
  </div>
  ${rerunButton()}
  </div>
</div>`;
}

function collapsedDryRun(dryReport: GenerateReport): string {
	const totalH = dryReport.results.reduce((s, r) => s + (r.estimationSummary?.totalTaskEstimation ?? 0), 0);

	const parentRows = dryReport.results.map(r => {
		const { parent, tasksCalculated: tasks } = r;
		const u = r.estimateUnit;
		const parentH = r.estimationSummary?.totalTaskEstimation ?? tasks.reduce((s, t) => s + (t.estimation ?? 0), 0);

		const parentLink = parent.url
			? `<a data-url="${esc(parent.url)}" onclick="event.stopPropagation()" style="color:var(--vscode-focusBorder);text-decoration:none;cursor:pointer">#${esc(parent.id)} ↗</a>`
			: `<span style="color:var(--vscode-focusBorder)">#${esc(parent.id)}</span>`;

		const taskItems = tasks.map((t, i) => `
<div style="display:flex;align-items:center;gap:8px;padding:3px 0 3px 20px;font-size:.81em">
  <span style="color:var(--vscode-descriptionForeground);min-width:16px;text-align:right;flex-shrink:0">${i + 1}.</span>
  <span style="flex:1;min-width:0">${esc(t.title)}</span>
  ${(t.tags ?? []).map(tag => `<span class="tag">${esc(tag)}</span>`).join('')}
  <span style="color:var(--vscode-testing-iconPassed);font-weight:600;flex-shrink:0">${fmtEstimate(t.estimation, u)}</span>
</div>`).join('');

		return `
<details style="margin-bottom:2px">
  <summary style="display:flex;align-items:center;gap:8px;padding:5px 0;border-bottom:1px solid rgba(255,255,255,.05);font-size:.84em">
    <span class="chev" style="font-size:.8em">›</span>
    <span style="color:var(--vscode-testing-iconPassed);flex-shrink:0">✓</span>
    <span style="flex:1;min-width:0">${esc(parent.title)}</span>
    <span style="flex-shrink:0;color:var(--vscode-descriptionForeground)">
      ${parentLink} · ${tasks.length} tasks · <span style="color:var(--vscode-testing-iconPassed);font-weight:600">${withUnit(parentH, u)}</span>
    </span>
  </summary>
  <div style="padding:4px 0 8px">${taskItems}</div>
</details>`;
	}).join('');

	return `
<details style="margin-bottom:14px">
  <summary style="display:flex;align-items:center;gap:8px;padding:7px 0;border-bottom:1px solid var(--vscode-panel-border,#3d3d3d)">
    <span class="chev">›</span>
    <span class="dry-run-badge" style="opacity:.7">DRY RUN</span>
    <span style="font-size:.82em;color:var(--vscode-descriptionForeground)">${dryReport.parentsSuccess} ${dryReport.parentsSuccess === 1 ? 'Parent Work Item' : 'Parent Work Items'} · ${dryReport.tasksCalculated} tasks · ${withUnit(totalH, dryReport.results[0]?.estimateUnit)}</span>
  </summary>
  <div style="padding:4px 0 8px;opacity:.75">${parentRows}</div>
</details>`;
}

function execParentResult(result: GenerateResult): string {
	const { parent } = result;
	const parentLink = parent.url
		? `<a data-url="${esc(parent.url)}" onclick="event.stopPropagation()" style="color:var(--vscode-focusBorder);text-decoration:none;cursor:pointer">#${esc(parent.id)} ↗</a>`
		: `<span style="color:var(--vscode-focusBorder)">#${esc(parent.id)}</span>`;

	if (result.success) {
		const tasks = result.tasksCreated;
		const taskRows = tasks.map(task => {
			const taskRef = task.url
				? `<a data-url="${esc(task.url)}" onclick="event.stopPropagation()" style="color:var(--vscode-focusBorder);text-decoration:none;cursor:pointer">#${esc(task.id)}</a>`
				: `<span style="color:var(--vscode-focusBorder)">#${esc(task.id)}</span>`;
			return `
  <div style="padding:4px 10px;font-size:.83em;display:flex;align-items:center;gap:8px;margin-bottom:2px">
    <span style="color:var(--vscode-testing-iconPassed);flex-shrink:0">✓</span>
    ${taskRef}
    <span style="color:var(--vscode-descriptionForeground)">${esc(task.title)}</span>
  </div>`;
		}).join('');
		return `
<details open style="margin-bottom:10px">
  <summary style="display:flex;align-items:center;gap:8px;padding:7px 0;border-bottom:1px solid rgba(115,201,145,.2);margin-bottom:8px">
    <span style="color:var(--vscode-testing-iconPassed)">✓</span>
    <div style="font-size:.88em;font-weight:600;flex:1">${esc(parent.title)}</div>
    <div style="font-size:.78em;color:var(--vscode-descriptionForeground)">
      ${parentLink} · <span style="color:var(--vscode-testing-iconPassed);font-weight:600">${tasks.length} created</span>
    </div>
  </summary>
  ${taskRows}
</details>`;
	}

	const nCreated = result.tasksCreated.length;
	return `
<details open style="margin-bottom:10px">
  <summary style="display:flex;align-items:center;gap:8px;padding:7px 0;border-bottom:1px solid rgba(241,76,76,.2);margin-bottom:8px">
    <span style="color:var(--vscode-testing-iconFailed)">✗</span>
    <div style="font-size:.88em;font-weight:600;flex:1">${esc(parent.title)}</div>
    <div style="font-size:.78em;color:var(--vscode-descriptionForeground)">
      ${parentLink}${nCreated > 0 ? ` · <span style="color:var(--vscode-testing-iconPassed);font-weight:600">${nCreated} created</span>` : ''} · <span style="color:var(--vscode-testing-iconFailed);font-weight:600">failed</span>
    </div>
  </summary>
  <div style="padding:7px 10px;background:rgba(241,76,76,.06);border:1px solid rgba(241,76,76,.15);border-radius:3px;font-size:.82em;color:var(--vscode-descriptionForeground)">${esc(result.error ?? 'Unknown error')}</div>
</details>`;
}

function execParentResultCompact(result: GenerateResult): string {
	const { parent } = result;
	const parentLink = parent.url
		? `<a data-url="${esc(parent.url)}" onclick="event.stopPropagation()" style="color:var(--vscode-focusBorder);text-decoration:none;cursor:pointer">#${esc(parent.id)} ↗</a>`
		: `<span style="color:var(--vscode-focusBorder)">#${esc(parent.id)}</span>`;

	if (result.success) {
		const tasks = result.tasksCreated;
		const idLinks = tasks.map(t =>
			t.url
				? `<a data-url="${esc(t.url)}" onclick="event.stopPropagation()" style="color:var(--vscode-focusBorder);text-decoration:none;cursor:pointer">#${esc(t.id)}</a>`
				: `<span style="color:var(--vscode-focusBorder)">#${esc(t.id)}</span>`,
		).join(' ');
		return `
<div style="display:flex;align-items:baseline;gap:10px;padding:5px 0;border-bottom:1px solid rgba(255,255,255,.05)">
  <span style="color:var(--vscode-testing-iconPassed);flex-shrink:0;font-size:.85em">✓</span>
  <div style="font-size:.85em;font-weight:600;flex:1;min-width:0">${esc(parent.title)}</div>
  <div style="font-size:.78em;flex-shrink:0;display:flex;align-items:center;gap:8px">
    ${parentLink}
    <span style="color:var(--vscode-testing-iconPassed);font-weight:600">${tasks.length} created</span>
  </div>
</div>
<div style="padding:3px 0 6px 20px;font-size:.78em;color:var(--vscode-descriptionForeground);display:flex;gap:6px;flex-wrap:wrap">
  ${idLinks}
</div>`;
	}

	return `
<div style="display:flex;align-items:baseline;gap:10px;padding:5px 0;border-bottom:1px solid rgba(255,255,255,.05)">
  <span style="color:var(--vscode-testing-iconFailed);flex-shrink:0;font-size:.85em">✗</span>
  <div style="font-size:.85em;font-weight:600;flex:1;min-width:0">${esc(parent.title)}</div>
  <div style="font-size:.78em;flex-shrink:0;display:flex;align-items:center;gap:8px">
    ${parentLink}
    <span style="color:var(--vscode-testing-iconFailed);font-weight:600">failed</span>
  </div>
</div>
<div style="padding:3px 0 6px 20px;font-size:.78em;color:var(--vscode-descriptionForeground)">${esc(result.error ?? 'Unknown error')}</div>`;
}

function iconBubble(icon: string, isError: boolean): string {
	const bg = isError ? 'rgba(241,76,76,.1)' : 'rgba(204,167,0,.1)';
	const border = isError ? 'rgba(241,76,76,.2)' : 'rgba(204,167,0,.2)';
	const color = isError ? 'var(--vscode-errorForeground,#f48771)' : '#cca700';
	return `<div style="width:32px;height:32px;border-radius:50%;background:${bg};border:1px solid ${border};display:flex;align-items:center;justify-content:center;font-size:1em;color:${color};flex-shrink:0">${esc(icon)}</div>`;
}

function errorBubble(icon: string, title: string, body: string, isError: boolean, ctaHtml: string): string {
	return `
<div style="display:flex;gap:14px;align-items:flex-start;padding:8px 0">
  ${iconBubble(icon, isError)}
  <div>
    <div style="font-weight:600;margin-bottom:6px;font-size:.95em">${esc(title)}</div>
    <div style="font-size:.84em;color:var(--vscode-descriptionForeground);margin-bottom:${ctaHtml ? 12 : 0}px">${esc(body)}</div>
    ${ctaHtml}
  </div>
</div>`;
}

function page(title: string, body: string, script: string): string {
	return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline';">
<title>${esc(title)}</title>
<style>${GEN_CSS}</style>
</head>
<body>
${body}
<script>
var vscode = acquireVsCodeApi();
document.addEventListener('click', function(e) {
  var el = e.target.closest('[data-url]');
  if (el) { e.stopPropagation(); e.preventDefault(); var url = el.getAttribute('data-url'); if (url) vscode.postMessage({ type: 'openLink', url: url }); }
}, true);
${script}
document.addEventListener('click', function(e) {
  if (e.target.closest('[data-undo]')) vscode.postMessage({ type: 'undoRun' });
});
document.addEventListener('click', function(e) {
  if (e.target.closest('[data-rerun]')) vscode.postMessage({ type: 'rerunDryRun' });
});
document.addEventListener('click', function(e) {
  var finish = e.target.closest('[data-finish]');
  if (finish) {
    var boxes = finish.parentElement.querySelectorAll('input[data-parent]');
    var ticked = boxes.length > 0
      ? Array.prototype.filter.call(boxes, function(box) { return box.checked; }).map(function(box) { return box.getAttribute('data-parent'); })
      : finish.getAttribute('data-finish').split(',');
    var base = finish.getAttribute('data-base');
    var ids = (base ? base.split(',') : []).concat(ticked);
    if (ticked.length > 0) vscode.postMessage({ type: 'finishParents', parentIds: ids });
  }
});
</script>
</body>
</html>`;
}


const SWITCH_MODE_SCRIPT = `function switchMode(m) { vscode.postMessage({ type: 'switchMode', mode: m }); }`;

const LIVE_PROGRESS_SCRIPT = `window.addEventListener('message', function(e) {
  var msg = e.data;
  if (!msg || msg.type !== 'liveProgress') return;
  var parentsEl = document.getElementById('live-parents');
  var tasksEl   = document.getElementById('live-tasks');
  var fillEl    = document.getElementById('progress-fill');
  if (!parentsEl || !tasksEl) return;
  var total = msg.totalParents;
  var done  = msg.parentsCompleted;
  var tasks = msg.tasksCreated;
  parentsEl.textContent = done + ' / ' + total + ' Parent Work Items';
  if (tasks !== undefined) tasksEl.textContent = String(tasks);
  if (fillEl) fillEl.style.width = (total > 0 ? (done / total) * 100 : 0) + '%';
  [
    { el: parentsEl, color: 'var(--vscode-descriptionForeground)' },
    { el: tasksEl,   color: 'var(--vscode-testing-iconPassed)' },
  ].forEach(function(item) {
    item.el.style.transition = 'none';
    item.el.style.color = '#ffffff';
    requestAnimationFrame(function() {
      item.el.style.transition = 'color 0.5s ease-out';
      item.el.style.color = item.color;
    });
  });
});`;

const SPLIT_BUTTON_SCRIPT = `
${SWITCH_MODE_SCRIPT}
function toggleMenu(e) {
  e.stopPropagation();
  var menu = document.getElementById('split-menu');
  var arrow = document.getElementById('split-arrow');
  if (!menu) return;
  var open = menu.classList.toggle('open');
  if (arrow) arrow.setAttribute('aria-expanded', String(open));
}
document.addEventListener('click', function(e) {
  if (!e.target.closest('#split-container')) {
    var menu = document.getElementById('split-menu');
    var arrow = document.getElementById('split-arrow');
    if (menu) menu.classList.remove('open');
    if (arrow) arrow.setAttribute('aria-expanded', 'false');
  }
});
var btn = document.getElementById('btn-create');
if (btn) {
  btn.addEventListener('click', function() {
    var coe = document.getElementById('coe-check');
    vscode.postMessage({ type: 'createTasks', continueOnError: coe ? coe.checked : false });
  });
}`;

export function renderGenerateLoading(fileName: string, profile: string, parentIds?: string[]): string {
	const shortFile = fileName.split(/[/\\]/).pop() ?? fileName;
	const header = panelHeader('default', false, shortFile, profile, undefined, parentIds);
	const fetchingNote = parentIds && parentIds.length > 0
		? `Fetching ${parentIds.length} specific ${parentIds.length === 1 ? 'Parent Work Item' : 'Parent Work Items'} by ID`
		: 'Fetching matching Parent Work Items from template filter';
	const caption = `Running dry run against <strong>${esc(profile)}</strong>…<br>${fetchingNote}`;
	const body = `${header}${skeletonRegion(caption, `<div class="skeleton skeleton-summary" aria-hidden="true"></div><div class="skeleton skeleton-meta" aria-hidden="true"></div>${skeletonParentCards()}`)}`;
	return page('Atomize: Generate · Dry Run', body, '');
}

/** `stale`: an Atomize file was saved after this dry run, so Create is disabled until it runs again. */
export interface DryRunViewOptions { stale?: boolean; }

export function renderGenerateDrySuccess(
	report: GenerateReport,
	mode: 'default' | 'compact',
	fileName: string,
	profile: string,
	parentIds?: string[],
	options: DryRunViewOptions = {},
): string {
	const shortFile = fileName.split(/[/\\]/).pop() ?? fileName;
	const header = panelHeader(mode, true, shortFile, profile, report.templateName, parentIds);
	const kpis = dryRunKpis(report);
	const parents = mode === 'default'
		? report.results.map(parentSection).join('')
		: report.results.map(parentSectionCompact).join('');
	const body = header + kpis + driftSummary(report) + templateWarningsBlock(report) + partlyCreatedBlock(report) + parents + skippedPlanDriftBlock(report.skippedPlanDrift) + splitButton(report.tasksCalculated, profile, options.stale);
	return page('Atomize: Generate', body, SPLIT_BUTTON_SCRIPT);
}

export function renderGenerateDryWarnings(
	report: GenerateReport,
	mode: 'default' | 'compact',
	fileName: string,
	profile: string,
	parentIds?: string[],
	options: DryRunViewOptions = {},
): string {
	const shortFile = fileName.split(/[/\\]/).pop() ?? fileName;
	const header = panelHeader(mode, true, shortFile, profile, report.templateName, parentIds);
	const kpis = dryRunKpis(report);
	const parents = mode === 'default'
		? report.results.map(parentSection).join('')
		: report.results.map(parentSectionCompact).join('');
	const action = report.parentsFailed === 0
		? splitButton(report.tasksCalculated, profile, options.stale)
		: `<div class="action-zone"><div style="font-size:.84em;color:var(--vscode-descriptionForeground);margin-bottom:10px">⚠ ${report.parentsFailed} ${report.parentsFailed === 1 ? 'Parent Work Item' : 'Parent Work Items'} failed. Fix errors before creating tasks.</div>${rerunButton()}</div>`;
	const body = header + kpis + driftSummary(report) + templateWarningsBlock(report) + partlyCreatedBlock(report) + parents + skippedPlanDriftBlock(report.skippedPlanDrift) + action;
	return page('Atomize: Generate', body, report.parentsFailed === 0 ? SPLIT_BUTTON_SCRIPT : SWITCH_MODE_SCRIPT);
}

export function renderGenerateBlocked(
	kind: 'auth' | 'no-matches' | 'no-tasks' | 'exec-error',
	detail: string,
	fileName: string,
	profile: string,
	parentIds?: string[],
	/** The dry run's report, so Parent Work Items excludeIfHasTasks skipped that look partly created can still be finished. */
	report?: GenerateReport,
): string {
	const shortFile = fileName.split(/[/\\]/).pop() ?? fileName;
	const header = panelHeader('default', false, shortFile, profile, undefined, parentIds);

	// Nothing to create, but what exists may still have drifted.
	const notices = report
		? driftSummary(report) + templateWarningsBlock(report) + partlyCreatedBlock(report)
			+ report.results.filter(result => result.planDrift).map(result => `<div style="font-size:.85em;font-weight:600">${esc(result.parent.id)} · ${esc(result.parent.title)}</div>${parentDrift(result)}`).join('')
			+ skippedPlanDriftBlock(report.skippedPlanDrift)
		: '';

	if (kind === 'auth') {
		const ctaHtml = `<button id="btn-manage-profiles" class="btn-primary" style="margin-top:4px">Manage Profiles</button> ${rerunButton()}`;
		const body = header + errorBubble('⚠', 'Authentication failed', detail, true, ctaHtml);
		const script = `document.getElementById('btn-manage-profiles').addEventListener('click', function() { vscode.postMessage({ type: 'manageProfiles' }); });`;
		return page('Atomize: Generate · Auth Error', body, script);
	}

	if (kind === 'exec-error') {
		const body = header + errorBubble('⚠', 'Task creation failed', detail, true, rerunButton());
		return page('Atomize: Generate · Error', body, '');
	}

	if (kind === 'no-matches') {
		const body = header
			+ `<div style="margin-bottom:14px"><span class="dry-run-badge">DRY RUN</span></div>`
			+ errorBubble('○', report?.skippedPlanDrift ? 'Nothing to generate' : 'No matching Parent Work Items', detail, false, rerunButton())
			+ notices;
		return page('Atomize: Generate · No Matches', body, '');
	}

	// no-tasks
	const body = header
		+ `<div style="margin-bottom:14px"><span class="dry-run-badge">DRY RUN</span></div>`
		+ errorBubble('○', 'No tasks to create', detail, false, rerunButton())
		+ notices;
	return page('Atomize: Generate · No Tasks', body, '');
}

export function renderGenerateLiveRunning(
	dryReport: GenerateReport,
	fileName: string,
	profile: string,
	parentIds?: string[],
): string {
	const shortFile = fileName.split(/[/\\]/).pop() ?? fileName;
	const header = panelHeader('default', false, shortFile, profile, dryReport.templateName, parentIds);
	const collapsed = collapsedDryRun(dryReport);
	const totalParents = dryReport.parentsSuccess;
	const body = `${header}${collapsed}
<div style="border-top:1px solid var(--vscode-panel-border,#3d3d3d);margin-bottom:14px"></div>
<div class="live-card">
<div class="live-status">
  <div class="spinner"></div>
  <span id="live-status-text" style="flex:1;min-width:0;font-size:.9em;color:var(--vscode-descriptionForeground)">Creating tasks in <strong style="color:var(--vscode-editor-foreground)">${esc(profile)}</strong>…</span>
  <button id="btn-cancel-run" class="btn-stop">Cancel run</button>
</div>
<div class="live-progress">
  <div style="display:flex;align-items:center;gap:8px;margin-bottom:6px">
    <div class="progress-track" style="flex:1">
      <div class="progress-fill" id="progress-fill" style="width:0%"></div>
    </div>
    <span id="live-parents" style="font-size:.78em;color:var(--vscode-descriptionForeground);flex-shrink:0">0 / ${totalParents} Parent Work Items</span>
  </div>
  <div style="font-size:.78em;color:var(--vscode-descriptionForeground)">
    <span style="color:var(--vscode-testing-iconPassed)">✓</span>
    <span id="live-tasks" style="font-weight:600;color:var(--vscode-testing-iconPassed)">0</span>
    <span> tasks created</span>
  </div>
</div>
</div>`;
	return page('Atomize: Generate · Creating…', body, `${LIVE_PROGRESS_SCRIPT}
var btn = document.getElementById('btn-cancel-run');
btn.addEventListener('click', function() {
  if (btn.disabled) return;
  btn.disabled = true;
  btn.textContent = 'Stopping…';
  document.getElementById('live-status-text').textContent = 'Stopping: no new work will start. Waiting for the requests already sent…';
  vscode.postMessage({ type: 'cancelRun' });
});`);
}

/** The Generation Run's id, for finding the run later (Undo, the CLI); empty when the report has none. */
function runIdNote(report: GenerateReport): string {
	return report.runId ? ` · Run id <code>${esc(report.runId)}</code>` : '';
}

/** What a live result may offer beyond the report. */
export interface LiveResultOptions {
	/** The connected adapter supports Undo, so the result offers "Undo this run". */
	canUndo?: boolean;
}

/** "Undo this run", only when Tasks were created, the run has an id and the adapter supports Undo. */
function undoButton(report: GenerateReport, options: LiveResultOptions): string {
	if (!options.canUndo || !report.runId || report.tasksCreated === 0) return '';
	return '<button class="btn-secondary" data-undo style="margin-left:auto">Undo this run</button>';
}

export function renderGenerateLiveSuccess(
	dryReport: GenerateReport,
	execReport: GenerateReport,
	mode: 'default' | 'compact',
	fileName: string,
	profile: string,
	parentIds?: string[],
	options: LiveResultOptions = {},
): string {
	const shortFile = fileName.split(/[/\\]/).pop() ?? fileName;
	const header = panelHeader(mode, true, shortFile, profile, execReport.templateName, parentIds);
	const collapsed = collapsedDryRun(dryReport);
	const parents = mode === 'default'
		? execReport.results.map(execParentResult).join('')
		: execReport.results.map(execParentResultCompact).join('');
	const body = `${header}${collapsed}
<div style="border-top:1px solid var(--vscode-panel-border,#3d3d3d);margin-bottom:14px"></div>
<div>
  <div style="display:flex;align-items:center;gap:8px;margin-bottom:12px">
    <span class="live-badge">CREATED</span>
    <span style="font-size:.82em;color:var(--vscode-descriptionForeground)">${execReport.tasksCreated} task${execReport.tasksCreated === 1 ? '' : 's'} created across ${execReport.parentsSuccess} ${execReport.parentsSuccess === 1 ? 'Parent Work Item' : 'Parent Work Items'} in ${esc(profile)}${runIdNote(execReport)}</span>
    ${undoButton(execReport, options)}
  </div>
  ${templateWarningsBlock(execReport) + partlyCreatedBlock(execReport)}
  ${parents}
</div>`;
	return page('Atomize: Generate · Done', body, SWITCH_MODE_SCRIPT);
}

export function renderGenerateLivePartial(
	dryReport: GenerateReport,
	execReport: GenerateReport,
	mode: 'default' | 'compact',
	fileName: string,
	profile: string,
	parentIds?: string[],
	options: LiveResultOptions = {},
): string {
	const shortFile = fileName.split(/[/\\]/).pop() ?? fileName;
	const header = panelHeader(mode, true, shortFile, profile, execReport.templateName, parentIds);
	const collapsed = collapsedDryRun(dryReport);
	const parents = mode === 'default'
		? execReport.results.map(execParentResult).join('')
		: execReport.results.map(execParentResultCompact).join('');
	const body = `${header}${collapsed}
<div style="border-top:1px solid var(--vscode-panel-border,#3d3d3d);margin-bottom:14px"></div>
<div>
  <div style="display:flex;align-items:center;gap:8px;margin-bottom:12px">
    <span class="partial-badge">PARTIAL</span>
    <span style="font-size:.82em;color:var(--vscode-descriptionForeground)">${execReport.tasksCreated} task${execReport.tasksCreated === 1 ? '' : 's'} created · ${execReport.parentsFailed} ${execReport.parentsFailed === 1 ? 'Parent Work Item' : 'Parent Work Items'} failed${runIdNote(execReport)}</span>
    ${undoButton(execReport, options)}
  </div>
  ${templateWarningsBlock(execReport) + partlyCreatedBlock(execReport)}
  ${parents}
</div>`;
	return page('Atomize: Generate · Done', body, SWITCH_MODE_SCRIPT);
}

export function renderGenerateLiveStopped(
	dryReport: GenerateReport,
	execReport: GenerateReport,
	mode: 'default' | 'compact',
	fileName: string,
	profile: string,
	parentIds?: string[],
	options: LiveResultOptions = {},
): string {
	const shortFile = fileName.split(/[/\\]/).pop() ?? fileName;
	const header = panelHeader(mode, true, shortFile, profile, execReport.templateName, parentIds);
	const collapsed = collapsedDryRun(dryReport);
	const parents = mode === 'default'
		? execReport.results.map(execParentResult).join('')
		: execReport.results.map(execParentResultCompact).join('');
	const body = `${header}${collapsed}
<div style="border-top:1px solid var(--vscode-panel-border,#3d3d3d);margin-bottom:14px"></div>
<div>
  <div style="display:flex;align-items:center;gap:8px;margin-bottom:12px">
    <span class="partial-badge">STOPPED</span>
    <span style="font-size:.82em;color:var(--vscode-descriptionForeground)">${plural(execReport.tasksCreated, 'task', 'tasks')} created in ${esc(profile)}${runIdNote(execReport)}</span>
    ${undoButton(execReport, options)}
  </div>
  ${stoppedBlock(execReport)}
  ${templateWarningsBlock(execReport) + partlyCreatedBlock(execReport)}
  ${parents}
</div>`;
	return page('Atomize: Generate · Stopped', body, SWITCH_MODE_SCRIPT);
}
