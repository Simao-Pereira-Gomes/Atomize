import { basename } from 'node:path';
import { Atomizer } from '@sppg2001/atomize-core';
import { type AtomizationReport, DEFAULT_GENERATION_STALL_TIMEOUT_MS } from '@sppg2001/atomize-core/core/atomizer';
import { AuthError } from '@sppg2001/atomize-core/utils/errors';
import * as vscode from 'vscode';
import { resolveDocumentPath } from '../catalog/catalog-document-path.js';
import { templateSourceOfDocument } from '../catalog/template-source.js';
import { getDefaultProfile, getPreviewLayout } from '../config/atomize-configuration.js';
import { createTemplateLibrary } from '../core-library.js';
import { authFailureDetail } from '../profiles/auth-failure.js';
import type { CredentialResolver } from '../profiles/credential-resolver.js';
import { pickProfile } from '../profiles/profile-picker.js';
import type { ProfileStore } from '../profiles/profile-store.js';
import { browseWorkItems, prepareTemplateWorkItemBrowser } from '../work-items/work-item-browser.js';
import { renderLivePreviewError, renderLivePreviewLoading, renderLivePreviewResults } from './live-preview-html.js';

interface SwitchModeMessage { type: 'switchMode'; mode: 'default' | 'compact'; }
interface RerunMessage { type: 'rerun'; }
interface OpenTemplateMessage { type: 'openTemplate'; }
interface ManageProfilesMessage { type: 'manageProfiles'; }
interface OpenLinkMessage { type: 'openLink'; url: string; }
/** Resume the previewed Parent Work Item, to create the Tasks Plan Drift reports missing. */
interface FinishParentsMessage { type: 'finishParents'; parentIds: string[]; }
type WebviewMessage = SwitchModeMessage | RerunMessage | OpenTemplateMessage | ManageProfilesMessage | OpenLinkMessage | FinishParentsMessage;

/**
 * Picks the one Parent Work Item to preview with the Work Item Browser, falling back to typing its ID when the
 * browser can't load, so the panel's own auth and not-found views still report the problem.
 */
async function pickPreviewParent(credentialResolver: CredentialResolver, profile: string, fileUri: vscode.Uri): Promise<string | null> {
	const source = await prepareTemplateWorkItemBrowser(credentialResolver, profile, fileUri);
	if (!source) return pickParentId();
	const pick = await browseWorkItems({
		...source,
		title: 'Atomize: Live Preview',
		canPickMany: false,
		placeholder: 'Choose the Parent Work Item to preview against.',
	});
	return pick?.ids[0] ?? null;
}

async function pickParentId(): Promise<string | null> {
	const value = await vscode.window.showInputBox({
		title: 'Atomize: Live Preview',
		prompt: 'Work item ID to preview against',
		validateInput: v => /^\d+$/.test(v.trim()) ? undefined : 'Enter a numeric work item ID',
	});
	return value?.trim() ?? null;
}

async function runLivePreview(
	credentialResolver: CredentialResolver,
	profile: string,
	fileUri: vscode.Uri,
	parentId: string,
): Promise<{ report: AtomizationReport } | { error: 'auth' | 'notfound'; detail: string }> {
	try {
		const adapter = await credentialResolver.resolveByName(profile);
		const library = createTemplateLibrary();
		const path = resolveDocumentPath(fileUri);
		const { template } = await library.loadSource(path);
		const templateSource = await templateSourceOfDocument(library, path);
		const atomizer = new Atomizer(adapter);
		const report = await atomizer.atomize(template, { dryRun: true, templateSource, parentIds: [parentId], stallTimeoutMs: DEFAULT_GENERATION_STALL_TIMEOUT_MS });
		return { report };
	} catch (err) {
		if (err instanceof AuthError) {
			return { error: 'auth', detail: authFailureDetail(err) };
		}
		return { error: 'notfound', detail: err instanceof Error ? err.message : String(err) };
	}
}

export class LivePreviewPanel {
	private static _instance: LivePreviewPanel | undefined;

	private _panel: vscode.WebviewPanel;
	private _fileUri: vscode.Uri;
	private _mode: 'default' | 'compact';
	private _lastReport: AtomizationReport | undefined;
	private _profile: string | undefined;

	private constructor(
		panel: vscode.WebviewPanel,
		fileUri: vscode.Uri,
		private readonly _store: ProfileStore,
		private readonly _credentialResolver: CredentialResolver,
		mode: 'default' | 'compact',
	) {
		this._panel = panel;
		this._fileUri = fileUri;
		this._mode = mode;

		panel.onDidDispose(() => { LivePreviewPanel._instance = undefined; });
		panel.webview.onDidReceiveMessage((msg: unknown) => { void this._handleMessage(msg); });
	}

	static async open(fileUri: vscode.Uri, store: ProfileStore, credentialResolver: CredentialResolver): Promise<void> {
		const mode = getPreviewLayout(fileUri);
		const defaultProfile = getDefaultProfile(fileUri);

		const profile = await pickProfile(store, credentialResolver, { title: 'Atomize: Live Preview', allowOffline: false, defaultProfile });
		if (profile == null) return;

		const parentId = await pickPreviewParent(credentialResolver, profile, fileUri);
		if (parentId === null) return;

		const fileName = basename(fileUri.fsPath);

		let panel: LivePreviewPanel;
		if (LivePreviewPanel._instance) {
			const inst = LivePreviewPanel._instance;
			inst._fileUri = fileUri;
			inst._mode = mode;
			inst._lastReport = undefined;
			inst._panel.title = `Atomize: ${fileName} (Live Preview · Dry Run)`;
			inst._panel.reveal(vscode.ViewColumn.Beside, true);
			panel = inst;
		} else {
			const webviewPanel = vscode.window.createWebviewPanel(
				'atomize.livePreview',
				`Atomize: ${fileName} (Live Preview · Dry Run)`,
				{ viewColumn: vscode.ViewColumn.Beside, preserveFocus: true },
				{ enableScripts: true, retainContextWhenHidden: true },
			);
			panel = new LivePreviewPanel(webviewPanel, fileUri, store, credentialResolver, mode);
			LivePreviewPanel._instance = panel;
		}

		await panel._run(parentId, profile);
	}

	private async _run(parentId: string, profile: string): Promise<void> {
		const fileName = basename(this._fileUri.fsPath);
		this._profile = profile;
		this._panel.webview.html = renderLivePreviewLoading(fileName);

		const outcome = await runLivePreview(this._credentialResolver, profile, this._fileUri, parentId);

		if ('error' in outcome) {
			this._panel.webview.html = renderLivePreviewError(outcome.error, outcome.detail, fileName);
		} else {
			this._lastReport = outcome.report;
			this._panel.webview.html = renderLivePreviewResults(outcome.report, this._mode, fileName);
		}
	}

	private async _handleMessage(msg: unknown): Promise<void> {
		if (typeof msg !== 'object' || msg === null) return;
		const message = msg as WebviewMessage;

		if (message.type === 'switchMode') {
			this._mode = message.mode;
			if (this._lastReport) {
				const fileName = basename(this._fileUri.fsPath);
				this._panel.webview.html = renderLivePreviewResults(this._lastReport, this._mode, fileName);
			}
		} else if (message.type === 'rerun') {
			LivePreviewPanel._instance?._panel.dispose();
			await LivePreviewPanel.open(this._fileUri, this._store, this._credentialResolver);
		} else if (message.type === 'openTemplate') {
			await vscode.commands.executeCommand('vscode.open', this._fileUri);
		} else if (message.type === 'manageProfiles') {
			await vscode.commands.executeCommand('atomize.manageProfiles');
		} else if (message.type === 'openLink') {
			await vscode.env.openExternal(vscode.Uri.parse(message.url));
		} else if (message.type === 'finishParents') {
			const parentIds = Array.isArray(message.parentIds) ? message.parentIds.filter((id): id is string => typeof id === 'string') : [];
			if (!this._profile || parentIds.length === 0) return;
			const { GeneratePanel } = await import('../generate/generate-panel.js');
			await GeneratePanel.finish(this._fileUri, this._store, this._credentialResolver, this._profile, parentIds);
		}
	}

	static dispose(): void {
		LivePreviewPanel._instance?._panel.dispose();
	}
}
