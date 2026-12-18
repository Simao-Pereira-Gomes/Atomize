import { supportsUndo } from '@sppg2001/atomize-core/platforms/interfaces/undo-platform';
import { workItemEditUrl } from '@sppg2001/atomize-core/utils/url';
import type { UndoRunSummary } from '@sppg2001/atomize-core/core/undo';
import * as vscode from 'vscode';
import { getDefaultProfile } from '../config/atomize-configuration.js';
import type { CredentialResolver } from '../profiles/credential-resolver.js';
import { pickProfile } from '../profiles/profile-picker.js';
import type { ProfileStore } from '../profiles/profile-store.js';
import { telemetry } from '../telemetry/extension-telemetry.js';
import { coreUndoOperations, UndoPanel, type UndoOperations } from './undo-panel.js';
import { templateLabel, type TaskLink } from './undo-html.js';

export const UNDO_UNSUPPORTED_MESSAGE = 'Undo is not available for this connection: its platform does not support it yet.';

/** A Task's page, built from the profile's organization and project; none when the profile is gone. */
export function taskLinkFor(store: ProfileStore, profile: string): TaskLink {
	const meta = store.getByName(profile);
	if (!meta) return () => undefined;
	return id => workItemEditUrl(meta.organizationUrl, meta.project, id);
}

type RunItem = vscode.QuickPickItem & { run?: UndoRunSummary; further?: true };

const FURTHER_BACK = [
	{ label: 'Last 90 days', days: 90 },
	{ label: 'Last year', days: 365 },
	{ label: 'Last 3 years', days: 1095 },
];

const DAY_MS = 24 * 60 * 60 * 1000;

function runItems(runs: UndoRunSummary[]): RunItem[] {
	const items: RunItem[] = runs.map(run => ({
		label: templateLabel(run.template),
		description: `${run.taskCount} Task${run.taskCount === 1 ? '' : 's'} · ${run.lastCreatedAt.toLocaleString()}`,
		detail: `Run ${run.runId}`,
		run,
	}));
	items.push({ label: '', kind: vscode.QuickPickItemKind.Separator });
	items.push({ label: '$(history) Look further back…', further: true });
	return items;
}

export interface UndoCommandDeps {
	store: ProfileStore;
	credentialResolver: CredentialResolver;
	ops?: UndoOperations;
}

/** "Atomize: Undo a Generation Run": picks a Connection Profile, lists its recent runs, previews the one chosen. */
export async function undoGenerationRun(deps: UndoCommandDeps): Promise<void> {
	const ops = deps.ops ?? coreUndoOperations;
	const profile = await pickProfile(deps.store, deps.credentialResolver, { title: 'Atomize: Undo a Generation Run', allowOffline: false, defaultProfile: getDefaultProfile() });
	if (profile == null) return;

	let platform: unknown;
	try {
		platform = await deps.credentialResolver.resolveByName(profile);
	} catch (error) {
		void vscode.window.showErrorMessage(`Atomize: ${error instanceof Error ? error.message : String(error)}`);
		return;
	}
	if (!supportsUndo(platform as object)) {
		void vscode.window.showInformationMessage(UNDO_UNSUPPORTED_MESSAGE);
		return;
	}
	const undoPlatform = platform as Parameters<UndoOperations['listRuns']>[0];

	let since: Date | undefined;
	for (;;) {
		const startedAt = Date.now();
		let runs: UndoRunSummary[];
		try {
			runs = await vscode.window.withProgress(
				{ location: vscode.ProgressLocation.Notification, title: 'Atomize: Finding Generation Runs…' },
				() => ops.listRuns(undoPlatform, since ? { since } : {}),
			);
		} catch (error) {
			telemetry.finished('undo.list', { runCount: 0 }, { error }, startedAt);
			void vscode.window.showErrorMessage(`Atomize: could not list Generation Runs: ${error instanceof Error ? error.message : String(error)}`);
			return;
		}
		telemetry.finished('undo.list', { runCount: Math.min(runs.length, 1_000_000) }, { outcome: 'success' }, startedAt);

		const picked = await vscode.window.showQuickPick(runItems(runs), {
			title: 'Atomize: Undo a Generation Run',
			placeHolder: runs.length === 0 ? 'No Generation Runs by you in this period' : 'Pick the Generation Run to undo',
		});
		if (!picked) return;
		if (picked.run) {
			await UndoPanel.open({ platform: undoPlatform, profile, link: taskLinkFor(deps.store, profile), ops }, picked.run.runId, since);
			return;
		}
		const period = await vscode.window.showQuickPick(FURTHER_BACK.map(p => ({ label: p.label, days: p.days })), { title: 'Atomize: Undo a Generation Run', placeHolder: 'How far back?' });
		if (!period) return;
		since = new Date(Date.now() - period.days * DAY_MS);
	}
}
