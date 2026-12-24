import { afterEach, describe, expect, it, mock } from 'bun:test';
import { renderGenerateLiveSuccess } from '../generate/generate-html.js';
import { baseVscodeMock } from './vscode-test-helpers.js';

let importCounter = 0;

interface FakePanel {
	webview: { html: string; postMessage: (m: unknown) => Promise<boolean>; onDidReceiveMessage: (cb: (m: unknown) => void) => { dispose(): void } };
	messages: unknown[];
	receive: ((m: unknown) => void) | undefined;
	disposed?: boolean;
}

function createFakePanel(): FakePanel {
	const panel: FakePanel = {
		messages: [], receive: undefined,
		webview: {
			html: '',
			postMessage: (m: unknown) => { panel.messages.push(m); return Promise.resolve(true); },
			onDidReceiveMessage: (cb: (m: unknown) => void) => { panel.receive = cb; return { dispose() {} }; },
		},
	};
	return panel;
}

async function waitFor(check: () => boolean, timeoutMs = 2000): Promise<void> {
	const start = Date.now();
	while (!check()) {
		if (Date.now() - start > timeoutMs) throw new Error('timed out waiting for condition');
		await new Promise(resolve => setTimeout(resolve, 5));
	}
}

const finished: Array<{ action: string; props: unknown; ending: unknown }> = [];
let confirmAnswer: string | undefined = 'Remove Tasks';
let quickPicks: Array<(items: Array<Record<string, unknown>>) => unknown> = [];
const shown: { info: string[] } = { info: [] };

function setup(panel: FakePanel): void {
	finished.length = 0;
	shown.info = [];
	mock.module('vscode', () => ({
		...baseVscodeMock(),
		Uri: { parse: (u: string) => u },
		window: {
			createWebviewPanel: mock(() => ({ ...panel, onDidDispose: () => ({ dispose() {} }), reveal: () => {}, dispose: () => { panel.disposed = true; } })),
			showWarningMessage: mock(async () => confirmAnswer),
			showInformationMessage: mock(async (m: string) => { shown.info.push(m); return undefined; }),
			showErrorMessage: mock(async () => undefined),
			showQuickPick: mock(async (items: Array<Record<string, unknown>>) => quickPicks.shift()?.(items)),
			withProgress: mock(async (_o: unknown, task: () => unknown) => task()),
		},
		env: { openExternal: mock(() => undefined) },
		workspace: { getConfiguration: () => ({ get: () => undefined }) },
	}));
	mock.module('../telemetry/extension-telemetry.js', () => ({
		telemetry: { finished: (action: string, props: unknown, ending: unknown) => { finished.push({ action, props, ending }); } },
	}));
}

const task = (id: string) => ({ id, title: `Task ${id}`, parentId: '1', createdAt: new Date(0) });
const plan = {
	runId: 'run-1', template: { kind: 'file' as const, name: 'my.atomize.yaml' },
	removable: [task('10'), task('11')],
	kept: [{ ...task('12'), reason: { kind: 'changed' as const, by: 'Ana', at: new Date('2026-01-02T00:00:00Z') } }, { ...task('13'), reason: { kind: 'not-yours' as const, createdBy: 'Bob' } }],
};
const target = (ops: unknown) => ({ platform: {} as never, profile: 'work', link: (id: string) => `https://x/${id}`, ops: ops as never });

describe('UndoPanel', () => {
	afterEach(() => mock.restore());

	it('previews removable and kept Tasks with reasons and reports undo.plan', async () => {
		const panel = createFakePanel();
		setup(panel);
		const { UndoPanel } = await import(`../undo/undo-panel.js?t=${importCounter++}`);
		await UndoPanel.open(target({ planUndo: async () => plan }), 'run-1');
		const html = panel.webview.html;
		expect(html).toContain('2 Tasks to remove · 2 kept');
		expect(html).toContain('Template my.atomize.yaml');
		expect(html).toContain('Run <code>run-1</code>');
		expect(html).toContain('aria-label="Will be removed"');
		expect(html).toContain('aria-label="Will be kept"');
		expect(html).toContain('Parent Work Item #1');
		expect(html).toContain('<span class="tag warn">changed by Ana on 2026-01-02</span>');
		expect(html).toContain('class="action-bar"');
		expect(html).toContain('id="btn-cancel"');
		expect(panel.webview.html).toContain('changed by Ana on 2026-01-02');
		expect(panel.webview.html).toContain('created by Bob, not you');
		expect(panel.webview.html).toContain('Remove 2 Tasks');
		expect(finished[0]).toMatchObject({ action: 'undo.plan', props: { removableCount: 2, keptCount: 2 } });
	});

	it('executes only after confirmation, shows progress and lists the result with links', async () => {
		const panel = createFakePanel();
		setup(panel);
		const { UndoPanel } = await import(`../undo/undo-panel.js?t=${importCounter++}`);
		const ops = {
			planUndo: async () => plan,
			executeUndo: async (_p: unknown, _plan: unknown, opts: { onProgress: (e: unknown) => void }) => {
				opts.onProgress({ outcome: 'removed', task: task('10'), done: 1, total: 2 });
				return { runId: 'run-1', removed: [task('10')], kept: plan.kept, failed: [{ ...task('11'), error: 'denied' }], notAttempted: [], cancelled: false };
			},
		};
		await UndoPanel.open(target(ops), 'run-1');
		panel.receive?.({ type: 'confirmUndo' });
		await waitFor(() => panel.webview.html.includes('aria-label="Failed"'));
		expect(panel.messages).toContainEqual({ type: 'undoProgress', done: 1, total: 2 });
		expect(panel.webview.html).toContain('data-url="https://x/10"');
		expect(panel.webview.html).toContain('<span class="tag err">denied</span>');
		expect(panel.webview.html).toContain('1 removed · 2 kept · 1 failed');
		expect(finished.at(-1)).toMatchObject({ action: 'undo.execute', props: { removedCount: 1, keptCount: 2, failedCount: 1 }, ending: { outcome: 'failure' } });
	});

	it('does not execute when the confirmation is declined', async () => {
		const panel = createFakePanel();
		setup(panel);
		confirmAnswer = undefined;
		const { UndoPanel } = await import(`../undo/undo-panel.js?t=${importCounter++}`);
		let executed = false;
		await UndoPanel.open(target({ planUndo: async () => plan, executeUndo: async () => { executed = true; } }), 'run-1');
		panel.receive?.({ type: 'confirmUndo' });
		await new Promise(r => setTimeout(r, 30));
		confirmAnswer = 'Remove Tasks';
		expect(executed).toBe(false);
		expect(panel.webview.html).toContain('Will be removed');
	});

	it('cancels a run in flight through the abort signal and reports it cancelled', async () => {
		const panel = createFakePanel();
		setup(panel);
		const { UndoPanel } = await import(`../undo/undo-panel.js?t=${importCounter++}`);
		const ops = {
			planUndo: async () => plan,
			executeUndo: (_p: unknown, _plan: unknown, opts: { signal: AbortSignal }) => new Promise(resolve => {
				opts.signal.addEventListener('abort', () => resolve({ runId: 'run-1', removed: [task('10')], kept: [], failed: [], notAttempted: [task('11')], cancelled: true }));
			}),
		};
		await UndoPanel.open(target(ops), 'run-1');
		panel.receive?.({ type: 'confirmUndo' });
		await waitFor(() => panel.webview.html.includes('btn-cancel'));
		panel.receive?.({ type: 'cancelUndo' });
		await waitFor(() => panel.webview.html.includes('Cancelled'));
		expect(finished.at(-1)).toMatchObject({ action: 'undo.execute', ending: { outcome: 'cancelled' } });
	});

	it('lists Tasks not reached as their own group when cancelled', async () => {
		const panel = createFakePanel();
		setup(panel);
		const { UndoPanel } = await import(`../undo/undo-panel.js?t=${importCounter++}`);
		const ops = {
			planUndo: async () => plan,
			executeUndo: async () => ({ runId: 'run-1', removed: [], kept: [], failed: [], notAttempted: [task('11')], cancelled: true }),
		};
		await UndoPanel.open(target(ops), 'run-1');
		panel.receive?.({ type: 'confirmUndo' });
		await waitFor(() => panel.webview.html.includes('Cancelled'));
		expect(panel.webview.html).toContain('aria-label="Not reached"');
		expect(panel.webview.html).toContain('1 not reached');
	});

	it('escapes dynamic strings in the preview and the failure chips', async () => {
		const panel = createFakePanel();
		setup(panel);
		const { UndoPanel } = await import(`../undo/undo-panel.js?t=${importCounter++}`);
		const evil = { ...plan, template: { kind: 'file' as const, name: '<b>t</b>' }, removable: [{ ...task('10'), title: '<img src=x onerror=1>' }] };
		await UndoPanel.open(target({ planUndo: async () => evil }), 'run-1');
		expect(panel.webview.html).not.toContain('<img src=x');
		expect(panel.webview.html).toContain('&lt;img src=x onerror=1&gt;');
		expect(panel.webview.html).toContain('&lt;b&gt;t&lt;/b&gt;');
	});

	it('closes the panel when the preview is cancelled', async () => {
		const panel = createFakePanel();
		setup(panel);
		const { UndoPanel } = await import(`../undo/undo-panel.js?t=${importCounter++}`);
		await UndoPanel.open(target({ planUndo: async () => plan }), 'run-1');
		panel.receive?.({ type: 'closeUndo' });
		await new Promise(r => setTimeout(r, 10));
		expect(panel.disposed).toBe(true);
	});

	it('shows the error when the run is not found', async () => {
		const panel = createFakePanel();
		setup(panel);
		const { UndoPanel } = await import(`../undo/undo-panel.js?t=${importCounter++}`);
		await UndoPanel.open(target({ planUndo: async () => { throw new Error('No Generation Run run-9'); } }), 'run-9');
		expect(panel.webview.html).toContain('No Generation Run run-9');
	});
});

describe('Undo a Generation Run command', () => {
	afterEach(() => mock.restore());

	const runs = [{ runId: 'run-1', template: { kind: 'file', name: 't.yaml' }, firstCreatedAt: new Date(), lastCreatedAt: new Date(), parentIds: ['1'], taskCount: 2 }];
	const store = { getByName: () => ({ organizationUrl: 'https://dev.azure.com/o/', project: 'P Q' }) };

	function mockPicker(panel: FakePanel, supported: boolean): void {
		setup(panel);
		mock.module('../profiles/profile-picker.js', () => ({ pickProfile: async () => 'work' }));
		mock.module('../config/atomize-configuration.js', () => ({ getDefaultProfile: () => undefined, getPreviewLayout: () => 'default' }));
		void supported;
	}

	const supportedAdapter = { getCurrentIdentity() {}, listTasksCreatedSince() {}, getTaskRevisions() {}, deleteTaskToRecycleBin() {}, getChildren() {} };

	it('lists runs for the picked profile and previews the one chosen', async () => {
		const panel = createFakePanel();
		mockPicker(panel, true);
		quickPicks = [items => items.find(i => i.run)];
		const { undoGenerationRun } = await import(`../undo/undo-command.js?t=${importCounter++}`);
		const planned: string[] = [];
		await undoGenerationRun({
			store: store as never,
			credentialResolver: { resolveByName: async () => supportedAdapter } as never,
			ops: { listRuns: async () => runs, planUndo: async (_p: unknown, id: string) => { planned.push(id); return plan; } } as never,
		});
		expect(planned).toEqual(['run-1']);
		expect(finished[0]).toMatchObject({ action: 'undo.list', props: { runCount: 1 } });
		expect(panel.webview.html).toContain('https://dev.azure.com/o/P%20Q/_workitems/edit/10');
	});

	it('looks further back when asked', async () => {
		const panel = createFakePanel();
		mockPicker(panel, true);
		quickPicks = [items => items.find(i => i.further), items => items.find(i => i.days === 365), () => undefined];
		const { undoGenerationRun } = await import(`../undo/undo-command.js?t=${importCounter++}`);
		const sinces: Array<Date | undefined> = [];
		await undoGenerationRun({
			store: store as never,
			credentialResolver: { resolveByName: async () => supportedAdapter } as never,
			ops: { listRuns: async (_p: unknown, o: { since?: Date }) => { sinces.push(o.since); return runs; } } as never,
		});
		expect(sinces[0]).toBeUndefined();
		expect(Date.now() - (sinces[1]?.getTime() ?? 0)).toBeGreaterThan(300 * 24 * 3600 * 1000);
	});

	it('says Undo is unavailable when the adapter does not support it', async () => {
		const panel = createFakePanel();
		mockPicker(panel, false);
		const { undoGenerationRun } = await import(`../undo/undo-command.js?t=${importCounter++}`);
		let listed = false;
		await undoGenerationRun({
			store: store as never,
			credentialResolver: { resolveByName: async () => ({}) } as never,
			ops: { listRuns: async () => { listed = true; return []; } } as never,
		});
		expect(listed).toBe(false);
		expect(shown.info[0]).toContain('not available');
	});
});

describe('Generate result "Undo this run"', () => {
	const report = { templateName: 't', parentsProcessed: 1, parentsSuccess: 1, parentsFailed: 0, tasksCalculated: 1, tasksCreated: 1, tasksSkipped: 0, dryRun: false, results: [], errors: [], warnings: [], executionTime: 1, runId: 'run-1' };
	it('is offered only when the adapter supports Undo', () => {
		expect(renderGenerateLiveSuccess(report, report, 'default', 'a.yaml', 'work', undefined, { canUndo: true })).toContain('>Undo this run<');
		expect(renderGenerateLiveSuccess(report, report, 'default', 'a.yaml', 'work')).not.toContain('>Undo this run<');
	});
	it('is not offered when no Tasks were created', () => {
		const none = { ...report, tasksCreated: 0 };
		expect(renderGenerateLiveSuccess(none, none, 'default', 'a.yaml', 'work', undefined, { canUndo: true })).not.toContain('>Undo this run<');
	});
});

describe('Undo loading state', () => {
	it('shows a spaced caption over a skeleton of the preview, with no spinner, announced as busy', async () => {
		const { renderUndoLoading } = await import(`../undo/undo-html.js?t=${importCounter++}`);
		const html: string = renderUndoLoading('work', 'Checking the run’s Tasks…');
		expect(html).toContain('UNDO');
		expect(html).toContain('work');
		expect(html).toMatch(/<div class="skeleton-region" role="status" aria-busy="true">/);
		expect(html).toContain('<p class="muted skeleton-caption">Checking the run’s Tasks…</p>');
		expect(html).toContain('class="skeleton skeleton-summary" aria-hidden="true"');
		expect(html).toContain('class="skeleton skeleton-meta" aria-hidden="true"');
		expect(html.match(/class="skeleton-card" aria-hidden="true"/g)).toHaveLength(5);
		expect(html).toContain('prefers-reduced-motion: reduce');
		expect(html).not.toContain('class="spinner"');
		expect(html).not.toContain('<span class="spinner"');
	});
});
