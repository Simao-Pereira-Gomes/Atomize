/** Skeleton placeholders for loading screens, in `--vscode-*` theme variables only; the pulse stops under `prefers-reduced-motion`. */
export const SKELETON_CSS = `.skeleton-region{margin-top:4px}
.skeleton-caption{margin:0 0 14px;color:var(--vscode-descriptionForeground);font-size:.84em}
.skeleton{display:block;border-radius:3px;background:color-mix(in srgb,var(--vscode-descriptionForeground) 22%,transparent);animation:skeleton-pulse 1.4s ease-in-out infinite}
.skeleton-summary{height:14px;width:45%;margin-bottom:8px}
.skeleton-meta{height:10px;width:30%;margin-bottom:16px}
.skeleton-card{display:flex;align-items:center;gap:8px;padding:8px 10px;border:1px solid var(--vscode-panel-border,#3d3d3d);border-radius:3px;margin-bottom:3px}
.skeleton-chip{height:14px;flex-shrink:0}
.skeleton-title{height:12px}
.skeleton-parent{padding:10px 12px;border:1px solid var(--vscode-panel-border,#3d3d3d);border-radius:3px;margin-bottom:8px}
.skeleton-parent-title{height:13px;width:55%;margin-bottom:12px}
.skeleton-task{height:10px;margin-bottom:8px}
@keyframes skeleton-pulse{0%,100%{opacity:.5}50%{opacity:1}}
@media (prefers-reduced-motion: reduce){.skeleton{animation:none}}`;

/** Placeholder Parent cards (title bar plus Task rows) shaped like a Generate or Live Preview result; every block is `aria-hidden`. */
export function skeletonParentCards(count = 3, taskWidths: readonly number[] = [78, 64, 70]): string {
	const tasks = taskWidths.map(w => `<span class="skeleton skeleton-task" style="width:${w}%"></span>`).join('');
	return Array.from({ length: count }, () => `<div class="skeleton-parent" aria-hidden="true"><span class="skeleton skeleton-parent-title"></span>${tasks}</div>`).join('');
}

/** A busy status region: a visible muted caption (already escaped HTML) over the given skeleton blocks. */
export function skeletonRegion(captionHtml: string, blocksHtml: string): string {
	return `<div class="skeleton-region" role="status" aria-busy="true"><p class="muted skeleton-caption">${captionHtml}</p>${blocksHtml}</div>`;
}

/** Buttons, badges, tags, cards and the progress bar shared by the Generate and Undo panels, in `--vscode-*` theme variables only. */
export const PANEL_CSS = `.btn-primary{background:var(--vscode-button-background);color:var(--vscode-button-foreground);border:none;padding:6px 14px;border-radius:2px;font-family:var(--vscode-font-family);font-size:var(--vscode-font-size);cursor:pointer;display:inline-flex;align-items:center;gap:6px}
.btn-primary:hover:not(:disabled){background:var(--vscode-button-hoverBackground)}
.btn-primary:disabled{opacity:.5;cursor:default}
.btn-secondary{display:inline-flex;align-items:center;gap:6px;background:transparent;color:var(--vscode-editor-foreground);border:1px solid color-mix(in srgb,var(--vscode-editor-foreground) 35%,transparent);padding:5px 13px;border-radius:2px;font-family:var(--vscode-font-family);font-size:var(--vscode-font-size);cursor:pointer;transition:background .08s,border-color .08s}
.btn-secondary:hover{background:color-mix(in srgb,var(--vscode-editor-foreground) 8%,transparent);border-color:color-mix(in srgb,var(--vscode-editor-foreground) 60%,transparent)}
.btn-secondary:focus-visible{outline:1px solid var(--vscode-focusBorder);outline-offset:2px}
.btn-secondary__icon{font-size:1.05em;line-height:1;opacity:.85}
.live-card{border:1px solid var(--vscode-panel-border,#3d3d3d);border-radius:4px;padding:10px 12px;background:rgba(255,255,255,.02)}
.btn-stop{flex-shrink:0;background:transparent;color:var(--vscode-errorForeground,#f48771);border:1px solid var(--vscode-errorForeground,#f48771);padding:4px 12px;border-radius:2px;font-family:var(--vscode-font-family);font-size:.88em;font-weight:600;cursor:pointer}
.btn-stop:hover:not(:disabled){background:rgba(241,76,76,.1)}
.btn-stop:disabled{opacity:.55;cursor:default}
.tag{display:inline-block;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.12);border-radius:3px;padding:0 5px;font-size:.75em;color:var(--vscode-descriptionForeground);line-height:1.6}
.generate-badge{font-size:.78em;font-weight:700;background:rgba(115,201,145,.12);border:1px solid rgba(115,201,145,.28);color:var(--vscode-testing-iconPassed);border-radius:10px;padding:1px 9px;letter-spacing:.04em}
.dry-run-badge{font-size:.78em;font-weight:700;background:rgba(0,122,204,.12);border:1px solid rgba(0,122,204,.28);color:var(--vscode-focusBorder);border-radius:10px;padding:1px 9px;letter-spacing:.04em}
.live-badge{font-size:.78em;font-weight:700;background:rgba(115,201,145,.12);border:1px solid rgba(115,201,145,.28);color:var(--vscode-testing-iconPassed);border-radius:10px;padding:1px 9px;letter-spacing:.04em}
.partial-badge{font-size:.78em;font-weight:700;background:rgba(241,76,76,.1);border:1px solid rgba(241,76,76,.2);color:var(--vscode-testing-iconFailed);border-radius:10px;padding:1px 9px;letter-spacing:.04em}
.spinner{display:inline-block;width:14px;height:14px;border:2px solid rgba(255,255,255,.15);border-top-color:var(--vscode-focusBorder);border-radius:50%;animation:spin .7s linear infinite;flex-shrink:0}
@keyframes spin{to{transform:rotate(360deg)}}
.progress-track{height:3px;background:rgba(255,255,255,.09);border-radius:2px;overflow:hidden;flex:1}
.progress-fill{height:100%;background:var(--vscode-focusBorder);border-radius:2px;transition:width .45s ease}
${SKELETON_CSS}`;
