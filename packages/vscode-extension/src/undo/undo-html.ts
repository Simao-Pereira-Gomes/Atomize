import type { ProvenanceTemplate } from '@sppg2001/atomize-core/core/provenance';
import type { KeptReason, UndoPlan, UndoResult, UndoTask } from '@sppg2001/atomize-core/core/undo';

/** Links a Task to its page on the platform; undefined when the profile gives none. */
export type TaskLink = (taskId: string) => string | undefined;

const CSS = `body{color:var(--vscode-editor-foreground);background:var(--vscode-editor-background);font-family:var(--vscode-font-family);font-size:var(--vscode-font-size);margin:0;padding:12px 18px 60px;line-height:1.6}
h2{font-size:1.1em;margin:0 0 4px}h3{font-size:.95em;margin:18px 0 6px}
.muted{color:var(--vscode-descriptionForeground);font-size:.84em}
.row{display:flex;gap:8px;align-items:baseline;padding:3px 0;border-bottom:1px solid var(--vscode-panel-border,#3d3d3d)}
.row .title{flex:1}.row .why{color:var(--vscode-descriptionForeground);font-size:.82em}
.err{color:var(--vscode-errorForeground,#f48771)}
.btn-primary{background:var(--vscode-button-background);color:var(--vscode-button-foreground);border:none;padding:6px 14px;border-radius:2px;cursor:pointer;font-family:inherit;font-size:inherit}
.btn-stop{background:transparent;color:var(--vscode-errorForeground,#f48771);border:1px solid var(--vscode-errorForeground,#f48771);padding:4px 12px;border-radius:2px;cursor:pointer;font-family:inherit}
.btn-stop:disabled{opacity:.55;cursor:default}
.track{height:3px;background:rgba(255,255,255,.09);border-radius:2px;overflow:hidden;margin:10px 0}
.fill{height:100%;background:var(--vscode-focusBorder);width:0%}
a{color:var(--vscode-textLink-foreground);cursor:pointer;text-decoration:none}`;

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

function taskRows(tasks: UndoTask[], link: TaskLink, why: (task: UndoTask) => string = () => ''): string {
	return tasks.map(task => `<div class="row"><span>${taskLink(task, link)}</span><span class="title">${esc(task.title)}</span><span class="why">${esc(why(task))}</span></div>`).join('');
}

export function renderUndoLoading(profile: string, message: string): string {
	return page('Atomize: Undo', `<h2>Undo a Generation Run</h2><div class="muted">${esc(message)} (${esc(profile)})</div>`);
}

export function renderUndoError(profile: string, message: string): string {
	return page('Atomize: Undo · Error', `<h2>Undo a Generation Run</h2><div class="muted">${esc(profile)}</div><p class="err">${esc(message)}</p>`);
}

export function renderUndoPreview(plan: UndoPlan, profile: string, link: TaskLink): string {
	const { removable, kept } = plan;
	const revision = plan.revision ? ` · ${esc(plan.revision)}` : '';
	const action = removable.length > 0
		? `<p><button class="btn-primary" id="btn-undo">Remove ${plural(removable.length, 'Task', 'Tasks')}</button></p><div class="muted">Removed Tasks go to the platform's recycle bin.</div>`
		: `<p class="muted">Nothing can be removed: every Task of this run is kept.</p>`;
	const body = `<h2>Undo a Generation Run</h2>
<div class="muted">Run <code>${esc(plan.runId)}</code> · Template ${esc(templateLabel(plan.template))}${revision} · ${esc(profile)}</div>
<h3>Will be removed (${removable.length})</h3>${taskRows(removable, link) || '<div class="muted">None</div>'}
<h3>Will be kept (${kept.length})</h3>${taskRows(kept, link, task => describeKeptReason((task as UndoPlan['kept'][number]).reason)) || '<div class="muted">None</div>'}
${action}`;
	return page('Atomize: Undo · Preview', body, `var b = document.getElementById('btn-undo');
if (b) b.addEventListener('click', function() { vscode.postMessage({ type: 'confirmUndo' }); });`);
}

export function renderUndoRunning(plan: UndoPlan, profile: string): string {
	const body = `<h2>Undo a Generation Run</h2>
<div class="muted">Removing Tasks of run <code>${esc(plan.runId)}</code> in ${esc(profile)}</div>
<div class="track"><div class="fill" id="fill"></div></div>
<div class="muted" id="status">0 / ${plan.removable.length} Tasks dealt with</div>
<p><button class="btn-stop" id="btn-cancel">Cancel</button></p>`;
	return page('Atomize: Undo · Removing…', body, `var cancel = document.getElementById('btn-cancel');
cancel.addEventListener('click', function() { if (cancel.disabled) return; cancel.disabled = true; cancel.textContent = 'Stopping…'; vscode.postMessage({ type: 'cancelUndo' }); });
window.addEventListener('message', function(e) {
  var m = e.data; if (!m || m.type !== 'undoProgress') return;
  document.getElementById('status').textContent = m.done + ' / ' + m.total + ' Tasks dealt with';
  document.getElementById('fill').style.width = (m.total > 0 ? m.done / m.total * 100 : 0) + '%';
});`);
}

export function renderUndoResult(result: UndoResult, profile: string, link: TaskLink): string {
	const cancelled = result.cancelled ? `<p class="muted">Cancelled: ${plural(result.notAttempted.length, 'Task was', 'Tasks were')} not attempted and remain.</p>` : '';
	const body = `<h2>Undo a Generation Run</h2>
<div class="muted">Run <code>${esc(result.runId)}</code> · ${esc(profile)} · removed ${result.removed.length}, kept ${result.kept.length}, failed ${result.failed.length}</div>
${cancelled}
<h3>Removed (${result.removed.length})</h3>${taskRows(result.removed, link) || '<div class="muted">None</div>'}
<h3>Kept (${result.kept.length})</h3>${taskRows(result.kept, link, task => describeKeptReason((task as UndoResult['kept'][number]).reason)) || '<div class="muted">None</div>'}
<h3>Failed (${result.failed.length})</h3>${taskRows(result.failed, link, task => (task as UndoResult['failed'][number]).error) || '<div class="muted">None</div>'}`;
	return page(result.cancelled ? 'Atomize: Undo · Cancelled' : 'Atomize: Undo · Done', body);
}
