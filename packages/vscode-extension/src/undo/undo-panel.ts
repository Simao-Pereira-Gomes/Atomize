import type { ExecuteUndoOptions, ListRunsOptions, UndoPlan, UndoResult, UndoRunSummary } from '@sppg2001/atomize-core/core/undo';
import * as undoCore from '@sppg2001/atomize-core/core/undo';
import type { UndoPlatform } from '@sppg2001/atomize-core/platforms/interfaces/undo-platform';
import * as vscode from 'vscode';
import { telemetry } from '../telemetry/extension-telemetry.js';
import { renderUndoError, renderUndoLoading, renderUndoPreview, renderUndoResult, renderUndoRunning, type TaskLink } from './undo-html.js';

/** The core Undo operations; tests substitute fakes. */
export interface UndoOperations {
	listRuns(platform: UndoPlatform, options?: ListRunsOptions): Promise<UndoRunSummary[]>;
	planUndo(platform: UndoPlatform, runId: string, options?: ListRunsOptions): Promise<UndoPlan>;
	executeUndo(platform: UndoPlatform, plan: UndoPlan, options?: ExecuteUndoOptions): Promise<UndoResult>;
}

export const coreUndoOperations: UndoOperations = undoCore;

export interface UndoTarget {
	platform: UndoPlatform;
	profile: string;
	link: TaskLink;
	ops?: UndoOperations;
}

const clamp = (n: number): number => Math.max(0, Math.min(1_000_000, Math.trunc(n)));
const errorMessage = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** Preview, confirmation, progress, cancellation and result of undoing one Generation Run. */
export class UndoPanel {
	private static _instance: UndoPanel | undefined;

	private _plan: UndoPlan | undefined;
	private _run: AbortController | undefined;
	private _busy = false;
	private _target: UndoTarget;

	private constructor(private readonly _panel: vscode.WebviewPanel, target: UndoTarget) {
		this._target = target;
		_panel.onDidDispose(() => { UndoPanel._instance = undefined; });
		_panel.webview.onDidReceiveMessage((msg: unknown) => { void this._handle(msg); });
	}

	private get ops(): UndoOperations { return this._target.ops ?? coreUndoOperations; }

	/** Plans the run and shows the preview. `since` reaches runs older than the default window. */
	static async open(target: UndoTarget, runId: string, since?: Date): Promise<void> {
		if (UndoPanel._instance?._busy) {
			UndoPanel._instance._panel.reveal(vscode.ViewColumn.Beside, true);
			return;
		}
		let panel = UndoPanel._instance;
		if (panel) {
			panel._target = target;
			panel._panel.reveal(vscode.ViewColumn.Beside, true);
		} else {
			const webviewPanel = vscode.window.createWebviewPanel('atomize.undo', 'Atomize: Undo a Generation Run', { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true }, { enableScripts: true, retainContextWhenHidden: true });
			panel = new UndoPanel(webviewPanel, target);
			UndoPanel._instance = panel;
		}
		await panel._showPlan(runId, since);
	}

	private async _showPlan(runId: string, since?: Date): Promise<void> {
		this._busy = true;
		this._plan = undefined;
		const startedAt = Date.now();
		const { profile } = this._target;
		this._panel.webview.html = renderUndoLoading(profile, 'Checking the run’s Tasks…');
		try {
			const plan = await this.ops.planUndo(this._target.platform, runId, since ? { since } : {});
			this._plan = plan;
			telemetry.finished('undo.plan', { removableCount: clamp(plan.removable.length), keptCount: clamp(plan.kept.length) }, { outcome: 'success' }, startedAt);
			this._panel.webview.html = renderUndoPreview(plan, profile, this._target.link);
		} catch (error) {
			telemetry.finished('undo.plan', { removableCount: 0, keptCount: 0 }, { error }, startedAt);
			this._panel.webview.html = renderUndoError(profile, errorMessage(error));
		} finally {
			this._busy = false;
		}
	}

	private async _execute(): Promise<void> {
		const plan = this._plan;
		if (!plan || this._busy || plan.removable.length === 0) return;
		const n = plan.removable.length;
		const confirmed = await vscode.window.showWarningMessage(
			`Remove ${n} Task${n === 1 ? '' : 's'} from run ${plan.runId} in "${this._target.profile}"? They go to the platform's recycle bin.`,
			{ modal: true },
			'Remove Tasks',
		);
		if (confirmed !== 'Remove Tasks' || this._busy) return;

		this._busy = true;
		const run = new AbortController();
		this._run = run;
		const startedAt = Date.now();
		const { profile } = this._target;
		this._panel.webview.html = renderUndoRunning(plan, profile);
		try {
			const result = await this.ops.executeUndo(this._target.platform, plan, {
				signal: run.signal,
				onProgress: event => { void this._panel.webview.postMessage({ type: 'undoProgress', done: event.done, total: event.total }); },
			});
			const props = { removedCount: clamp(result.removed.length), keptCount: clamp(result.kept.length), failedCount: clamp(result.failed.length) };
			telemetry.finished('undo.execute', props, result.cancelled ? { outcome: 'cancelled' } : result.failed.length > 0 ? { outcome: 'failure' } : { outcome: 'success' }, startedAt);
			this._plan = undefined;
			this._panel.webview.html = renderUndoResult(result, profile, this._target.link);
		} catch (error) {
			telemetry.finished('undo.execute', { removedCount: 0, keptCount: 0, failedCount: 0 }, { error }, startedAt);
			this._panel.webview.html = renderUndoError(profile, errorMessage(error));
		} finally {
			this._run = undefined;
			this._busy = false;
		}
	}

	private async _handle(msg: unknown): Promise<void> {
		if (typeof msg !== 'object' || msg === null) return;
		const message = msg as { type?: string; url?: string };
		if (message.type === 'confirmUndo') await this._execute();
		else if (message.type === 'cancelUndo') this._run?.abort();
		else if (message.type === 'closeUndo' && !this._busy) this._panel.dispose();
		else if (message.type === 'openLink' && typeof message.url === 'string') await vscode.env.openExternal(vscode.Uri.parse(message.url));
	}

	static dispose(): void {
		UndoPanel._instance?._panel.dispose();
	}
}
