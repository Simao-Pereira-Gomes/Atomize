import type { ProvenanceTemplate } from '@sppg2001/atomize-core/core/provenance';
import { PANEL_CSS } from '../webview/panel-css.js';
import type { KeptReason, UndoPlan, UndoResult, UndoTask } from '@sppg2001/atomize-core/core/undo';

/** Links a Task to its page on the platform; undefined when the profile gives none. */
export type TaskLink = (taskId: string) => string | undefined;

const CSS = `${PANEL_CSS}
body{color:var(--vscode-editor-foreground);background:var(--vscode-editor-background);font-family:var(--vscode-font-family);font-size:var(--vscode-font-size);margin:0;padding:0 18px 90px;line-height:1.625}
h2{font-size:1.1em;margin:0}
h3{font-size:.95em;margin:0;display:flex;align-items:center;gap:8px;padding:7px 0;border-bottom:1px solid var(--vscode-panel-border,#3d3d3d);margin-bottom:8px}
.muted{color:var(--vscode-descriptionForeground);font-size:.84em}
.head{padding-top:16px;margin-bottom:12px;border-bottom:1px solid var(--vscode-panel-border,#3d3d3d);padding-bottom:12px}
.head-line{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:5px}
.summary{font-weight:600}
.meta{font-size:.8em;color:var(--vscode-descriptionForeground)}
.undo-badge{font-size:.78em;font-weight:700;background:rgba(241,76,76,.1);border:1px solid rgba(241,76,76,.2);color:var(--vscode-testing-iconFailed);border-radius:10px;padding:1px 9px;letter-spacing:.04em}
.skeleton-region{margin-top:4px}
.skeleton-caption{margin:0 0 14px}
.skeleton{display:block;border-radius:3px;background:color-mix(in srgb,var(--vscode-descriptionForeground) 22%,transparent);animation:skeleton-pulse 1.4s ease-in-out infinite}
.skeleton-summary{height:14px;width:45%;margin-bottom:8px}
.skeleton-meta{height:10px;width:30%;margin-bottom:16px}
.skeleton-card{display:flex;align-items:center;gap:8px;padding:8px 10px;border:1px solid var(--vscode-panel-border,#3d3d3d);border-radius:3px;margin-bottom:3px}
.skeleton-chip{height:14px;flex-shrink:0}
.skeleton-title{height:12px}
@keyframes skeleton-pulse{0%,100%{opacity:.5}50%{opacity:1}}
@media (prefers-reduced-motion: reduce){.skeleton{animation:none}}
.group{margin-bottom:14px}
.count{font-weight:400;color:var(--vscode-descriptionForeground)}
.card{padding:6px 10px;background:rgba(255,255,255,.03);border:1px solid rgba(255,255,255,.07);border-radius:3px;margin-bottom:3px;display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.card.kept{border-style:dashed;color:var(--vscode-descriptionForeground)}
.card .title{font-size:.88em;font-weight:600;flex:1;min-width:10em}
.card .story{font-size:.78em;color:var(--vscode-descriptionForeground)}
.tag.err{color:var(--vscode-errorForeground,#f48771);border-color:var(--vscode-errorForeground,#f48771)}
.tag.warn{color:var(--vscode-editorWarning-foreground,#cca700)}
.empty{font-size:.84em;color:var(--vscode-descriptionForeground)}
.notice{margin:0 0 14px;padding:10px 12px;background:rgba(204,167,0,.06);border-left:2px solid rgba(204,167,0,.5);border-radius:2px;font-size:.84em}
.err-text{color:var(--vscode-errorForeground,#f48771)}
.action-bar{position:sticky;bottom:0;display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin:18px -18px 0;padding:10px 18px;background:var(--vscode-editor-background);border-top:1px solid var(--vscode-panel-border,#3d3d3d)}
.progress-line{display:flex;align-items:center;gap:10px;margin:10px 0}
a{color:var(--vscode-textLink-foreground,var(--vscode-focusBorder));cursor:pointer;text-decoration:none}
a:hover{text-decoration:underline}
button:focus-visible,a:focus-visible{outline:1px solid var(--vscode-focusBorder);outline-offset:2px}`;

/** The Template a run used, as its marker names it. */
export function templateLabel(template: ProvenanceTemplate): string {
	return template.kind === 'catalog' ? template.ref : template.name;
}

function esc(s: unknown): string {
	return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

const plural = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`;

function page(title: string, body: string, script = ''): string {
	return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline';">
<title>${esc(title)}</title>
<style>${CSS}</style>
</head>
<body>
${body}
<script>
var vscode = acquireVsCodeApi();
document.addEventListener('click', function(e) {
  var el = e.target.closest('[data-url]');
  if (el) { e.preventDefault(); vscode.postMessage({ type: 'openLink', url: el.getAttribute('data-url') }); }
});
${script}
</script>
</body>
</html>`;
}

function taskLink(task: UndoTask, link: TaskLink): string {
	const url = link(task.id);
	return url ? `<a data-url="${esc(url)}">#${esc(task.id)} ↗</a>` : `#${esc(task.id)}`;
}

/** Why Undo keeps a Task, in words for the person reading the preview or result. */
export function describeKeptReason(reason: KeptReason): string {
	if (reason.kind === 'changed') return `changed by ${reason.by} on ${reason.at.toISOString().slice(0, 10)}`;
	if (reason.kind === 'not-previewed') return 'not in the preview you confirmed';
	return `created by ${reason.createdBy}, not you`;
}

const day = (date: Date): string => date.toISOString().slice(0, 10);

const chip = (text: string, kind = ''): string => `<span class="tag${kind ? ` ${kind}` : ''}">${esc(text)}</span>`;

/** One Task: its link, title, Story and, when given, a chip for why it is kept or failed. */
function taskCard(task: UndoTask, link: TaskLink, chips = '', kept = false): string {
	return `<div class="card${kept ? ' kept' : ''}"><span>${taskLink(task, link)}</span><span class="title">${esc(task.title)}</span><span class="story">Story #${esc(task.storyId)}</span>${chips}</div>`;
}

/** A titled group of Task cards; an empty group still says so. */
function group(heading: string, tasks: UndoTask[], link: TaskLink, chips: (task: UndoTask) => string = () => '', kept = false): string {
	const cards = tasks.map(task => taskCard(task, link, chips(task), kept)).join('') || '<div class="empty">None</div>';
	return `<section class="group" aria-label="${esc(heading)}"><h3>${esc(heading)} <span class="count">(${tasks.length})</span></h3>${cards}</section>`;
}

const keptChip = (task: UndoTask): string => chip(describeKeptReason((task as UndoPlan['kept'][number]).reason), 'warn');
const failedChip = (task: UndoTask): string => chip((task as UndoResult['failed'][number]).error, 'err');

function header(summary: string, meta: string): string {
	return `<header class="head"><div class="head-line"><span class="undo-badge">UNDO</span><h2>Undo a Generation Run</h2></div>${summary ? `<div class="summary">${summary}</div>` : ''}<div class="meta">${meta}</div></header>`;
}

const SKELETON_ROWS: ReadonlyArray<readonly [number, number]> = [[44, 62], [52, 48], [40, 70], [48, 55], [44, 38]];

export function renderUndoLoading(profile: string, message: string): string {
	const rows = SKELETON_ROWS.map(([chipWidth, titleWidth]) => `<div class="skeleton-card" aria-hidden="true"><span class="skeleton skeleton-chip" style="width:${chipWidth}px"></span><span class="skeleton skeleton-title" style="width:${titleWidth}%"></span></div>`).join('');
	return page('Atomize: Undo', `${header('', esc(profile))}<div class="skeleton-region" role="status" aria-busy="true"><p class="muted skeleton-caption">${esc(message)}</p><div class="skeleton skeleton-summary" aria-hidden="true"></div><div class="skeleton skeleton-meta" aria-hidden="true"></div>${rows}</div>`);
}

export function renderUndoError(profile: string, message: string): string {
	return page('Atomize: Undo · Error', `${header('', esc(profile))}<div class="notice" role="alert"><span class="err-text">${esc(message)}</span></div>`);
}

export function renderUndoPreview(plan: UndoPlan, profile: string, link: TaskLink): string {
	const { removable, kept } = plan;
	const revision = plan.revision ? ` · ${esc(plan.revision)}` : '';
	const created = [...removable, ...kept].map(task => task.createdAt).filter(at => at.getTime() > 0).sort((a, b) => a.getTime() - b.getTime())[0];
	const when = created ? ` · created ${day(created)}` : '';
	const summary = `${esc(plural(removable.length, 'Task', 'Tasks'))} to remove · ${kept.length} kept`;
	const meta = `Template ${esc(templateLabel(plan.template))}${revision} · Run <code>${esc(plan.runId)}</code>${when} · ${esc(profile)}`;
	const action = removable.length > 0
		? `<button class="btn-primary" id="btn-undo">Remove ${esc(plural(removable.length, 'Task', 'Tasks'))}</button><button class="btn-secondary" id="btn-cancel">Cancel</button><span class="muted">Removed Tasks go to the platform's recycle bin.</span>`
		: `<span class="muted">Nothing can be removed: every Task of this run is kept.</span><button class="btn-secondary" id="btn-cancel">Close</button>`;
	const body = `${header(summary, meta)}
${group('Will be removed', removable, link)}
${group('Will be kept', kept, link, keptChip, true)}
<div class="action-bar">${action}</div>`;
	return page('Atomize: Undo · Preview', body, `var b = document.getElementById('btn-undo');
if (b) b.addEventListener('click', function() { vscode.postMessage({ type: 'confirmUndo' }); });
document.getElementById('btn-cancel').addEventListener('click', function() { vscode.postMessage({ type: 'closeUndo' }); });`);
}

export function renderUndoRunning(plan: UndoPlan, profile: string): string {
	const body = `${header(`Removing ${esc(plural(plan.removable.length, 'Task', 'Tasks'))}`, `Run <code>${esc(plan.runId)}</code> · ${esc(profile)}`)}
<div class="live-card">
<div class="progress-line"><div class="progress-track" role="progressbar" aria-label="Undo progress" aria-valuemin="0" aria-valuemax="${plan.removable.length}" aria-valuenow="0" id="track"><div class="progress-fill" id="fill" style="width:0%"></div></div></div>
<div class="muted" id="status" role="status">0 / ${plan.removable.length} Tasks dealt with</div>
</div>
<div class="action-bar"><button class="btn-stop" id="btn-cancel">Cancel</button></div>`;
	return page('Atomize: Undo · Removing…', body, `var cancel = document.getElementById('btn-cancel');
cancel.addEventListener('click', function() { if (cancel.disabled) return; cancel.disabled = true; cancel.textContent = 'Stopping…'; vscode.postMessage({ type: 'cancelUndo' }); });
window.addEventListener('message', function(e) {
  var m = e.data; if (!m || m.type !== 'undoProgress') return;
  document.getElementById('status').textContent = m.done + ' / ' + m.total + ' Tasks dealt with';
  document.getElementById('fill').style.width = (m.total > 0 ? m.done / m.total * 100 : 0) + '%';
  document.getElementById('track').setAttribute('aria-valuenow', String(m.done));
});`);
}

export function renderUndoResult(result: UndoResult, profile: string, link: TaskLink): string {
	const summary = `${result.removed.length} removed · ${result.kept.length} kept · ${result.failed.length} failed${result.cancelled ? ` · ${result.notAttempted.length} not reached` : ''}`;
	const cancelled = result.cancelled ? `<div class="notice" role="status">Cancelled: ${esc(plural(result.notAttempted.length, 'Task was', 'Tasks were'))} not attempted and remain.</div>` : '';
	const notReached = result.cancelled ? group('Not reached', result.notAttempted, link) : '';
	const body = `${header(esc(summary), `Run <code>${esc(result.runId)}</code> · ${esc(profile)}`)}
${cancelled}
${group('Removed', result.removed, link)}
${group('Kept', result.kept, link, keptChip, true)}
${group('Failed', result.failed, link, failedChip)}
${notReached}`;
	return page(result.cancelled ? 'Atomize: Undo · Cancelled' : 'Atomize: Undo · Done', body);
}
