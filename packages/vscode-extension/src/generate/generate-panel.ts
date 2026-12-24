import { basename } from 'node:path';
import { Atomizer } from '@sppg2001/atomize-core';
import { type AtomizationReport, DEFAULT_GENERATION_STALL_TIMEOUT_MS, type ProgressEvent } from '@sppg2001/atomize-core/core/atomizer';
import { supportsUndo } from '@sppg2001/atomize-core/platforms/interfaces/undo-platform';
import { AuthError } from '@sppg2001/atomize-core/utils/errors';
import * as vscode from 'vscode';
import { isAtomizeDocument } from '../authoring/language-detection.js';
import { resolveDocumentPath } from '../catalog/catalog-document-path.js';
import { templateSourceOfDocument } from '../catalog/template-source.js';
import { getDefaultProfile, getPreviewLayout } from '../config/atomize-configuration.js';
import { createTemplateLibrary } from '../core-library.js';
import { authFailureDetail } from '../profiles/auth-failure.js';
import type { CredentialResolver } from '../profiles/credential-resolver.js';
import { pickProfile } from '../profiles/profile-picker.js';
import type { ProfileStore } from '../profiles/profile-store.js';
import { type Ending, telemetry } from '../telemetry/extension-telemetry.js';
import { browseWorkItems, type ParentPick, prepareTemplateWorkItemBrowser } from '../work-items/work-item-browser.js';
import { parseParentIds } from '../work-items/work-item-browser-model.js';
import type { GenerateReport } from './generate-html.js';
import {
	renderGenerateBlocked,
	renderGenerateDrySuccess,
	renderGenerateDryWarnings,
	renderGenerateLivePartial,
	renderGenerateLiveRunning,
	renderGenerateLiveStopped,
	renderGenerateLiveSuccess,
	renderGenerateLoading,
} from './generate-html.js';

interface SwitchModeMessage { type: 'switchMode'; mode: 'default' | 'compact'; }
interface CreateTasksMessage { type: 'createTasks'; continueOnError: boolean; }
interface ManageProfilesMessage { type: 'manageProfiles'; }
interface OpenLinkMessage { type: 'openLink'; url: string; }
/** Finish these Partly Created Parents: a resume dry run of them. */
interface FinishParentsMessage { type: 'finishParents'; parentIds: string[]; }
/** Stop the live run: no new Parent Work Item or Task starts, and the result shows what was done. */
interface CancelRunMessage { type: 'cancelRun'; }
/** Run the dry run again with the same profile, Parent Work Items, and Finish setting. */
interface RerunDryRunMessage { type: 'rerunDryRun'; }
/** Open Undo, previewing this panel's finished run. */
interface UndoRunMessage { type: 'undoRun'; }
type WebviewMessage = SwitchModeMessage | CreateTasksMessage | ManageProfilesMessage | OpenLinkMessage | FinishParentsMessage | CancelRunMessage | RerunDryRunMessage | UndoRunMessage;

type GenerateOutcome = { report: AtomizationReport } | { error: 'auth' | 'blocked'; detail: string };

function errorDetail(err: unknown): string {
	return err instanceof Error ? err.message : String(err);
}

async function runAtomize(
	credentialResolver: CredentialResolver,
	profile: string,
	fileUri: vscode.Uri,
	options: { dryRun: boolean; continueOnError?: boolean; parentIds?: string[]; resume?: boolean; signal?: AbortSignal; onProgress?: (event: ProgressEvent) => void },
): Promise<GenerateOutcome> {
	const startedAt = Date.now();
	try {
		const adapter = await credentialResolver.resolveByName(profile);
		const library = createTemplateLibrary();
		const path = resolveDocumentPath(fileUri);
		const { template } = await library.loadSource(path);
		const templateSource = await templateSourceOfDocument(library, path);
		const atomizer = new Atomizer(adapter);
		const report = await atomizer.atomize(template, { ...options, templateSource, stallTimeoutMs: DEFAULT_GENERATION_STALL_TIMEOUT_MS });
		reportGenerationRun(options, report, undefined, startedAt);
		return { report };
	} catch (err) {
		reportGenerationRun(options, undefined, err, startedAt);
		if (err instanceof AuthError) return { error: 'auth', detail: authFailureDetail(err) };
		return { error: 'blocked', detail: errorDetail(err) };
	}
}

const clampCount = (value: number): number => Math.max(0, Math.min(1_000_000, Math.trunc(value)));

/** Reports one Generation Run (a dry run or a live one) as it ends, with counts only. */
function reportGenerationRun(
	options: { dryRun: boolean; continueOnError?: boolean; resume?: boolean },
	report: AtomizationReport | undefined,
	error: unknown,
	startedAt: number,
): void {
	const props = {
		mode: options.dryRun ? 'dry-run' as const : 'execute' as const,
		output: 'human' as const,
		continueOnError: options.continueOnError === true,
		parentCount: clampCount(report?.parentsProcessed ?? 0),
		taskCount: clampCount((options.dryRun ? report?.tasksCalculated : report?.tasksCreated) ?? 0),
		failedParentCount: clampCount(report?.parentsFailed ?? 0),
	};
	const ending: Ending = report
		? report.stopped
			? report.stopped.reason === 'timedOut' ? { outcome: 'failure', errorCategory: 'timeout' } : { outcome: 'cancelled' }
			: report.parentsFailed > 0 ? { outcome: 'failure' } : { outcome: 'success' }
		: { error };
	if (options.resume) telemetry.finished('generate.resume', props, ending, startedAt);
	else telemetry.finished('generate', props, ending, startedAt);
}

type GenerateScope = 'filter' | 'parents';
type ScopeItem = vscode.QuickPickItem & { scope: GenerateScope };

/** The scope chosen last in this VS Code session, offered first next time. */
let lastScope: GenerateScope = 'filter';

/** Asks whether to run on every Parent Work Item the Template's filter matches or on Parent Work Items the user picks. */
function pickGenerateScope(): Promise<GenerateScope | undefined> {
	return new Promise(resolve => {
		const items: ScopeItem[] = [
			{ scope: 'filter', label: "$(filter) Use the Template's filter", detail: 'Dry run on every Parent Work Item the Template matches.' },
			{ scope: 'parents', label: '$(checklist) Pick Parent Work Items…', detail: 'Choose Parent Work Items in the Work Item Browser, or finish ones a stopped run left partly created.' },
		];
		const picker = vscode.window.createQuickPick<ScopeItem>();
		picker.title = 'Atomize: Generate';
		picker.placeholder = 'Which Parent Work Items should this run use?';
		picker.items = items;
		picker.activeItems = items.filter(item => item.scope === lastScope);
		let settled = false;
		picker.onDidAccept(() => {
			const chosen = picker.activeItems[0]?.scope;
			if (!chosen) return;
			settled = true;
			lastScope = chosen;
			resolve(chosen);
			picker.hide();
		});
		picker.onDidHide(() => {
			if (!settled) resolve(undefined);
			picker.dispose();
		});
		picker.show();
	});
}

/** Typed Parent IDs, when the Work Item Browser can't load; the dry run then reports why. */
async function enterGenerateParentIds(): Promise<string[] | undefined> {
	const value = await vscode.window.showInputBox({
		title: 'Atomize: Generate',
		prompt: 'Parent IDs, separated by commas or spaces',
		placeHolder: '123, 456',
		validateInput: (input): string | undefined => {
			const parsed = parseParentIds(input);
			return 'error' in parsed ? parsed.error : undefined;
		},
	});
	if (value === undefined) return undefined;
	const parsed = parseParentIds(value);
	return 'ids' in parsed ? parsed.ids : undefined;
}

/**
 * Asks for the run's scope: the Template's filter (no Parent IDs), or at least one Parent Work Item picked in
 * the Work Item Browser, whose Finish toggle makes the run a Resume. Resolves undefined when dismissed.
 */
async function pickGenerateParents(credentialResolver: CredentialResolver, profile: string, fileUri: vscode.Uri): Promise<ParentPick | undefined> {
	const scope = await pickGenerateScope();
	if (scope === undefined) return undefined;
	if (scope === 'filter') return { ids: [], resume: false };
	const source = await prepareTemplateWorkItemBrowser(credentialResolver, profile, fileUri);
	if (!source) {
		const ids = await enterGenerateParentIds();
		return ids ? { ids, resume: false } : undefined;
	}
	return browseWorkItems({
		...source,
		title: 'Atomize: Generate',
		canPickMany: true,
		requirePick: true,
		placeholder: 'Tick the Parent Work Items to generate for.',
		finish: { placeholder: 'Tick the Parent Work Items to finish: only the Tasks each one is missing are created.' },
	});
}

export class GeneratePanel {
	private static _instance: GeneratePanel | undefined;

	private _panel: vscode.WebviewPanel;
	private _fileUri: vscode.Uri;
	private _mode: 'default' | 'compact';
	private _profile: string;
	private _parentIds: string[] | undefined;
	private _dryRunReport: GenerateReport | undefined;
	private _execReport: GenerateReport | undefined;
	private _continueOnError: boolean = false;
	private _isExecuting: boolean = false;
	/** Finishing Partly Created Parents: only the Tasks each one is missing are created. */
	private _resume: boolean = false;
	/** Cancels the live run in progress, if any. */
	private _liveRun: AbortController | undefined;
	/**
	 * An Atomize file was saved after the dry run loaded the Template: the Template, or a Mixin it
	 * builds on, may have changed, so the plan shown may not be what Create would make.
	 */
	private _stale: boolean = false;

	/** The finished run's connection supports Undo, so its result offers it. */
	private _canUndo: boolean = false;

	private constructor(
		panel: vscode.WebviewPanel,
		fileUri: vscode.Uri,
		private readonly _credentialResolver: CredentialResolver,
		private readonly _store: ProfileStore,
		mode: 'default' | 'compact',
		profile: string,
		parentIds: string[] | undefined,
	) {
		this._panel = panel;
		this._fileUri = fileUri;
		this._mode = mode;
		this._profile = profile;
		this._parentIds = parentIds;

		const saves = vscode.workspace.onDidSaveTextDocument(doc => this._onDocumentSaved(doc));
		panel.onDidDispose(() => {
			saves.dispose();
			GeneratePanel._instance = undefined;
		});
		panel.webview.onDidReceiveMessage((msg: unknown) => { void this._handleMessage(msg); });
	}

	static async open(fileUri: vscode.Uri, store: ProfileStore, credentialResolver: CredentialResolver): Promise<void> {
		const mode = getPreviewLayout(fileUri);
		const defaultProfile = getDefaultProfile(fileUri);

		if (GeneratePanel._instance?._isExecuting) {
			GeneratePanel._instance._panel.reveal(vscode.ViewColumn.Beside, true);
			return;
		}

		const profile = await pickProfile(store, credentialResolver, { title: 'Atomize: Generate', allowOffline: false, defaultProfile });
		if (profile == null) return;

		const pick = await pickGenerateParents(credentialResolver, profile, fileUri);
		if (pick === undefined) return;
		// A resume finishes only the Parent Work Items named; there is no filter-wide resume.
		const resume = pick.resume;
		if (resume && pick.ids.length === 0) return;
		const parentIds = pick.ids.length > 0 ? pick.ids : undefined;

		await GeneratePanel._show(fileUri, store, credentialResolver, { mode, profile, parentIds, resume });
	}

	/** A Resume dry run of `parentIds`, for another panel that found Tasks missing on them. */
	static async finish(fileUri: vscode.Uri, store: ProfileStore, credentialResolver: CredentialResolver, profile: string, parentIds: string[]): Promise<void> {
		if (GeneratePanel._instance?._isExecuting) {
			GeneratePanel._instance._panel.reveal(vscode.ViewColumn.Beside, true);
			return;
		}
		await GeneratePanel._show(fileUri, store, credentialResolver, { mode: getPreviewLayout(fileUri), profile, parentIds, resume: true });
	}

	/** Opens (or reuses) the panel for one run's scope and dry runs it. */
	private static async _show(
		fileUri: vscode.Uri,
		store: ProfileStore,
		credentialResolver: CredentialResolver,
		{ mode, profile, parentIds, resume }: { mode: 'default' | 'compact'; profile: string; parentIds: string[] | undefined; resume: boolean },
	): Promise<void> {
		const fileName = basename(fileUri.fsPath);

		let panel: GeneratePanel;
		if (GeneratePanel._instance) {
			const inst = GeneratePanel._instance;
			inst._fileUri = fileUri;
			inst._mode = mode;
			inst._profile = profile;
			inst._parentIds = parentIds;
			inst._dryRunReport = undefined;
			inst._execReport = undefined;
			inst._continueOnError = false;
			inst._resume = resume;
			inst._canUndo = false;
			inst._panel.title = `Atomize: ${fileName} (Generate · Dry Run)`;
			inst._panel.reveal(vscode.ViewColumn.Beside, true);
			panel = inst;
		} else {
			const webviewPanel = vscode.window.createWebviewPanel(
				'atomize.generate',
				`Atomize: ${fileName} (Generate · Dry Run)`,
				{ viewColumn: vscode.ViewColumn.Beside, preserveFocus: true },
				{ enableScripts: true, retainContextWhenHidden: true },
			);
			panel = new GeneratePanel(webviewPanel, fileUri, credentialResolver, store, mode, profile, parentIds);
			panel._resume = resume;
			GeneratePanel._instance = panel;
		}

		await panel._runDryRun();
	}

	private _onDocumentSaved(doc: vscode.TextDocument): void {
		if (doc.uri.toString() !== this._fileUri.toString() && !isAtomizeDocument(doc)) return;
		this._stale = true;
		// A dry run in progress shows its result as stale when it ends; a live run's result has no Create.
		if (!this._isExecuting && this._dryRunReport && !this._execReport) this._renderDryRun(this._dryRunReport);
	}

	/** The dry run's report with Create, or its warnings, in the current layout. */
	private _renderDryRun(report: GenerateReport): void {
		const fileName = basename(this._fileUri.fsPath);
		const options = { stale: this._stale };
		this._panel.webview.html = report.tasksSkipped > 0 || report.parentsFailed > 0
			? renderGenerateDryWarnings(report, this._mode, fileName, this._profile, this._parentIds, options)
			: renderGenerateDrySuccess(report, this._mode, fileName, this._profile, this._parentIds, options);
	}

	private async _runDryRun(): Promise<void> {
		this._isExecuting = true;
		// Saves from here on may or may not reach this run's Template load, so they still mark it stale.
		this._stale = false;
		try {
			const fileName = basename(this._fileUri.fsPath);
			this._panel.webview.html = renderGenerateLoading(fileName, this._profile, this._parentIds);

			const outcome = await runAtomize(this._credentialResolver, this._profile, this._fileUri, {
				dryRun: true,
				parentIds: this._parentIds,
				...(this._resume ? { resume: true } : {}),
			});

			if ('error' in outcome) {
				this._panel.webview.html = renderGenerateBlocked(
					outcome.error === 'auth' ? 'auth' : 'no-matches',
					outcome.error === 'auth' ? outcome.detail : (outcome.detail || 'Check that the template file is valid.'),
					fileName,
					this._profile,
					this._parentIds,
				);
				return;
			}

			const report = outcome.report as GenerateReport;
			this._dryRunReport = report;
			this._panel.title = `Atomize: ${fileName} (Generate)`;

			if (report.stopped) {
				this._panel.webview.html = renderGenerateBlocked('exec-error', report.stopped.message, fileName, this._profile, this._parentIds);
				return;
			}

			if (report.parentsProcessed === 0) {
				const partlyCreated = (report.partlyCreated ?? []).length > 0;
				const skippedAll = 'Every matching Parent Work Item already has Tasks, so excludeIfHasTasks skipped them all.';
				const noMatchMsg = partlyCreated
					? `${skippedAll} The Parent Work Items below look partly created: finish them to create only their missing Tasks.`
					: report.skippedPlanDrift ? skippedAll
					: this._parentIds
						? `None of the specified parent IDs were found, or all were excluded by the template's excludeIfHasTasks filter. Verify the IDs are correct and accessible via the "${this._profile}" profile.`
						: 'The filter returned no work items. Check your YAML filter conditions and verify the profile has access to the configured project.';
				this._panel.webview.html = renderGenerateBlocked('no-matches', noMatchMsg, fileName, this._profile, this._parentIds, report);
				return;
			}

			if (report.tasksCalculated === 0 && this._resume) {
				this._panel.webview.html = renderGenerateBlocked(
					'no-tasks',
					'Every planned Task already exists on these Parent Work Items, so there is nothing to finish.',
					fileName,
					this._profile,
					this._parentIds,
					report,
				);
				return;
			}

			if (report.tasksCalculated === 0) {
				const n = report.parentsProcessed;
				this._panel.webview.html = renderGenerateBlocked(
					'no-tasks',
					`${n} ${n === 1 ? 'Parent Work Item' : 'Parent Work Items'} matched but all tasks were filtered out by template conditions. Review your template conditions and re-run.`,
					fileName,
					this._profile,
					this._parentIds,
					report,
				);
				return;
			}

			this._renderDryRun(report);
		} finally {
			this._isExecuting = false;
		}
	}

	private async _runLive(): Promise<void> {
		const dryReport = this._dryRunReport;
		if (!dryReport) return;

		this._isExecuting = true;
		const liveRun = new AbortController();
		this._liveRun = liveRun;
		try {
			const fileName = basename(this._fileUri.fsPath);
			this._panel.title = `Atomize: ${fileName} (Generate · Creating…)`;
			this._panel.webview.html = renderGenerateLiveRunning(dryReport, fileName, this._profile, this._parentIds);

			const outcome = await runAtomize(this._credentialResolver, this._profile, this._fileUri, {
				dryRun: false,
				continueOnError: this._continueOnError,
				parentIds: previewedParentIds(this._parentIds, dryReport),
				...(this._resume ? { resume: true } : {}),
				signal: liveRun.signal,
				onProgress: event => {
					if (event.type !== 'parent_complete' && event.type !== 'parent_error') return;
					this._panel.webview.postMessage({
						type: 'liveProgress',
						parentsCompleted: event.completedParents,
						totalParents: event.totalParents,
						tasksCreated: event.tasksCreated,
					});
				},
			});

			this._panel.title = `Atomize: ${fileName} (Generate · Done)`;

			if ('error' in outcome) {
				this._panel.webview.html = renderGenerateBlocked(
					outcome.error === 'auth' ? 'auth' : 'exec-error',
					outcome.error === 'auth' ? outcome.detail : (outcome.detail || 'Error during task creation.'),
					fileName,
					this._profile,
					this._parentIds,
				);
				return;
			}

			// A run on the Template's filter fetches only the previewed Parent Work Items live, so the partly
			// created ones its dry run found and skipped come from the dry run.
			const liveReport = outcome.report as GenerateReport;
			const execReport = (liveReport.partlyCreated ?? []).length > 0
				? liveReport
				: { ...liveReport, partlyCreated: dryReport.partlyCreated ?? [] };
			this._execReport = execReport;
			this._canUndo = await this._adapterSupportsUndo();
			if (execReport.stopped) this._panel.title = `Atomize: ${fileName} (Generate · Stopped)`;
			this._panel.webview.html = this._renderLiveResult(dryReport, execReport, fileName);
		} finally {
			this._liveRun = undefined;
			this._isExecuting = false;
		}
	}

	private async _adapterSupportsUndo(): Promise<boolean> {
		try {
			return supportsUndo(await this._credentialResolver.resolveByName(this._profile));
		} catch {
			return false;
		}
	}

	private async _handleMessage(msg: unknown): Promise<void> {
		if (typeof msg !== 'object' || msg === null) return;
		const message = msg as WebviewMessage;

		if (message.type === 'switchMode') {
			this._mode = message.mode;
			const fileName = basename(this._fileUri.fsPath);

			// Live phase: re-render live result
			if (this._execReport && this._dryRunReport) {
				this._panel.webview.html = this._renderLiveResult(this._dryRunReport, this._execReport, fileName);
				return;
			}

			// Dry-run phase: re-render dry result
			if (this._dryRunReport) this._renderDryRun(this._dryRunReport);
		} else if (message.type === 'createTasks') {
			const report = this._dryRunReport;
			if (!report || report.parentsFailed > 0 || report.tasksCalculated === 0 || this._stale || this._isExecuting) return;

			this._continueOnError = message.continueOnError;

			const nTasks = report.tasksCalculated;
			const nParents = report.parentsSuccess;
			const coeNote = this._continueOnError ? '\n\nContinue on task failure is enabled: if a task fails to create, remaining tasks will still be attempted.' : '';

			const confirmed = await vscode.window.showInformationMessage(
				`Create ${nTasks} task${nTasks === 1 ? '' : 's'} for ${nParents} ${nParents === 1 ? 'Parent Work Item' : 'Parent Work Items'} using profile "${this._profile}"?${coeNote}`,
				{ modal: true },
				'Create Tasks',
			);

			if (confirmed !== 'Create Tasks') return;
			// Saved while the dialog was open: the plan confirmed is no longer the one Create would make.
			if (this._stale) return;
			await this._runLive();
		} else if (message.type === 'cancelRun') {
			this._liveRun?.abort();
		} else if (message.type === 'rerunDryRun') {
			if (this._isExecuting) return;
			this._dryRunReport = undefined;
			this._execReport = undefined;
			this._continueOnError = false;
			await this._runDryRun();
		} else if (message.type === 'finishParents') {
			if (this._isExecuting || !Array.isArray(message.parentIds) || message.parentIds.length === 0) return;
			this._parentIds = message.parentIds.filter((id): id is string => typeof id === 'string');
			this._resume = true;
			this._dryRunReport = undefined;
			this._execReport = undefined;
			this._continueOnError = false;
			await this._runDryRun();
		} else if (message.type === 'undoRun') {
			const runId = this._execReport?.runId;
			if (!runId || !this._canUndo || this._isExecuting) return;
			try {
				const platform = await this._credentialResolver.resolveByName(this._profile);
				if (!supportsUndo(platform)) return;
				const { UndoPanel } = await import('../undo/undo-panel.js');
				const { taskLinkFor } = await import('../undo/undo-command.js');
				await UndoPanel.open({ platform, profile: this._profile, link: taskLinkFor(this._store, this._profile) }, runId);
			} catch (err) {
				void vscode.window.showErrorMessage(`Atomize: could not open Undo: ${errorDetail(err)}`);
			}
		} else if (message.type === 'manageProfiles') {
			await vscode.commands.executeCommand('atomize.manageProfiles');
		} else if (message.type === 'openLink') {
			await vscode.env.openExternal(vscode.Uri.parse(message.url));
		}
	}

	private _renderLiveResult(dryReport: GenerateReport, execReport: GenerateReport, fileName: string): string {
		if (execReport.stopped) return renderGenerateLiveStopped(dryReport, execReport, this._mode, fileName, this._profile, this._parentIds, { canUndo: this._canUndo });
		if (execReport.parentsFailed > 0) return renderGenerateLivePartial(dryReport, execReport, this._mode, fileName, this._profile, this._parentIds, { canUndo: this._canUndo });
		return renderGenerateLiveSuccess(dryReport, execReport, this._mode, fileName, this._profile, this._parentIds, { canUndo: this._canUndo });
	}

	static dispose(): void {
		GeneratePanel._instance?._panel.dispose();
	}
}

/**
 * The Parent Work Items a live run creates Tasks for: the ones picked, or, for a run on the Template's filter,
 * exactly the Parent Work Items the dry run previewed. Querying the filter again could match Parent Work Items nobody
 * previewed.
 */
export function previewedParentIds(picked: string[] | undefined, dryReport: GenerateReport): string[] | undefined {
	if (picked && picked.length > 0) return picked;
	return dryReport.results.map(result => result.parent.id);
}
