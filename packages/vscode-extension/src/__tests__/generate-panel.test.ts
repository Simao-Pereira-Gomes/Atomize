import { afterEach, describe, expect, it, mock } from 'bun:test';
import * as realAtomizeCore from '@sppg2001/atomize-core';
import { AuthError } from '@sppg2001/atomize-core/utils/errors';
import { baseVscodeMock } from './vscode-test-helpers.js';

function mockAtomizeCore(overrides: { Atomizer?: unknown }): void {
	mock.module('@sppg2001/atomize-core', () => ({ ...realAtomizeCore, ...overrides }));
}

function mockTemplateLibrary(): void {
	mock.module('../core-library.js', () => ({
		createTemplateLibrary: () => ({ async loadSource() { return { template: {} }; } }),
	}));
}

// Date.now() has millisecond resolution and these tests run well under 1ms apart,
// so a plain counter is needed to force a fresh module (and fresh GeneratePanel
// singleton) on every dynamic import.
let importCounter = 0;

function makeReport(overrides?: Record<string, unknown>) {
	return {
		templateName: 'default',
		parentsProcessed: 2,
		parentsSuccess: 2,
		parentsFailed: 0,
		tasksCalculated: 4,
		tasksCreated: 4,
		tasksSkipped: 0,
		dryRun: true,
		results: [],
		errors: [],
		warnings: [],
		executionTime: 1000,
		...overrides,
	};
}

interface FakePanel {
	title: string;
	webview: {
		html: string;
		postMessage: (msg: unknown) => Promise<boolean>;
		onDidReceiveMessage: (cb: (msg: unknown) => void) => { dispose(): void };
	};
	messages: unknown[];
	receive: ((msg: unknown) => void) | undefined;
}

function createFakePanel(): FakePanel {
	const panel: FakePanel = {
		title: '',
		messages: [],
		receive: undefined,
		webview: {
			html: '',
			postMessage: (msg: unknown) => { panel.messages.push(msg); return Promise.resolve(true); },
			onDidReceiveMessage: (cb: (msg: unknown) => void) => { panel.receive = cb; return { dispose() {} }; },
		},
	};
	return panel;
}

/** Fires VS Code's save event for a document, as the panel's save watcher sees it. */
let saveDocument: (doc: { uri: { toString(): string }; languageId: string; fileName: string; getText(): string }) => void = () => {};

/** The scope the user chooses in Generate's first picker; undefined dismisses it. */
let scopeChoice: 'filter' | 'parents' | undefined = 'filter';
/** What the scope picker offered, in order, and which one it highlighted. */
let scopePicker: { scopes: string[]; active?: string } = { scopes: [] };

function fakeScopePicker() {
	let accept: () => void = () => {};
	let hide: () => void = () => {};
	const picker = {
		title: '', placeholder: '',
		items: [] as Array<{ scope: string }>,
		activeItems: [] as Array<{ scope: string }>,
		onDidAccept: (cb: () => void) => { accept = cb; },
		onDidHide: (cb: () => void) => { hide = cb; },
		show: () => {
			scopePicker = { scopes: picker.items.map(item => item.scope), active: picker.activeItems[0]?.scope };
			const chosen = picker.items.find(item => item.scope === scopeChoice);
			if (!chosen) { hide(); return; }
			picker.activeItems = [chosen];
			accept();
		},
		hide: () => hide(),
		dispose: () => {},
	};
	return picker;
}

function setupVscodeMock(panel: FakePanel, opts: { confirm?: string } = {}): void {
	saveDocument = () => {};
	mock.module('vscode', () => ({
		...baseVscodeMock(),
		window: {
			createQuickPick: fakeScopePicker,
			createWebviewPanel: mock(() => ({
				...panel,
				onDidDispose: () => ({ dispose() {} }),
				reveal: () => {},
				dispose: () => {},
			})),
			showInformationMessage: mock(async () => opts.confirm ?? 'Create Tasks'),
		},
		workspace: {
			asRelativePath: (uri: { fsPath: string }) => uri.fsPath,
			onDidSaveTextDocument: (cb: typeof saveDocument) => { saveDocument = cb; return { dispose() {} }; },
		},
		env: { openExternal: mock(() => undefined) },
		commands: { executeCommand: mock(() => undefined) },
	}));
}

/** What the panel last asked the Work Item Browser for. */
let lastBrowse: { browse?: Record<string, unknown> } = {};

/** `resume`: the user switched the Work Item Browser's Finish toggle on before accepting. */
function setupSupportMocks(opts: { pickedParentIds?: string[]; resume?: boolean; scope?: 'filter' | 'parents' | null } = {}): void {
	lastBrowse = {};
	// Picking Parent Work Items, or finishing them, goes through "Pick Parent Work Items…"; otherwise the Template's filter.
	scopeChoice = opts.scope === null ? undefined : opts.scope ?? (opts.pickedParentIds?.length || opts.resume ? 'parents' : 'filter');
	mock.module('../work-items/work-item-browser.js', () => ({
		prepareTemplateWorkItemBrowser: async () => ({ adapter: {}, defaultView: { kind: 'sprint' } }),
		browseWorkItems: async (options: Record<string, unknown>) => {
			lastBrowse.browse = options;
			return { ids: opts.pickedParentIds ?? [], resume: opts.resume === true };
		},
	}));
	mock.module('../config/atomize-configuration.js', () => ({
		getDefaultProfile: () => undefined,
		getPreviewLayout: () => 'default',
	}));
	mock.module('../profiles/profile-picker.js', () => ({
		pickProfile: async () => 'work',
	}));
}

async function waitFor(check: () => boolean, timeoutMs = 2000): Promise<void> {
	const start = Date.now();
	while (!check()) {
		if (Date.now() - start > timeoutMs) throw new Error('timed out waiting for condition');
		await new Promise(resolve => setTimeout(resolve, 5));
	}
}

function htmlTitle(html: string): string {
	return /<title>(.*?)<\/title>/.exec(html)?.[1] ?? '';
}

const templateUri = { fsPath: '/tmp/a.atomize.yaml', toString: () => 'file:///tmp/a.atomize.yaml' };
const savedTemplate = { uri: templateUri, languageId: 'atomize-yaml', fileName: '/tmp/a.atomize.yaml', getText: () => '' };
const savedOtherFile = { uri: { toString: () => 'file:///tmp/notes.md' }, languageId: 'markdown', fileName: '/tmp/notes.md', getText: () => '# notes' };

const fakeCredentialResolver = { resolveByName: async () => ({}) };
const fakeStore = { list: () => [] };

describe('GeneratePanel', () => {
	afterEach(() => {
		mock.restore();
	});

	it('renders the dry-run success state when Atomizer returns a clean report', async () => {
		const panel = createFakePanel();
		setupVscodeMock(panel);
		setupSupportMocks();
		mockTemplateLibrary();
		mockAtomizeCore({
			Atomizer: class {
				async atomize() { return makeReport(); }
			},
		});

		const { GeneratePanel } = await import(`../generate/generate-panel.js?t=${importCounter++}`);
		await GeneratePanel.open({ fsPath: '/tmp/a.atomize.yaml' }, fakeStore, fakeCredentialResolver);

		const vscode = await import('vscode');
		expect(vscode.window.createWebviewPanel).toHaveBeenCalledWith(
			'atomize.generate', 'Atomize: a.atomize.yaml (Generate · Dry Run)', expect.anything(), expect.anything(),
		);
		expect(panel.webview.html).not.toContain('/tmp/a.atomize.yaml');
		expect(htmlTitle(panel.webview.html)).toBe('Atomize: Generate');
	});

	it('scopes the run to the Parent Work Items picked in the Work Item Browser', async () => {
		const panel = createFakePanel();
		setupVscodeMock(panel);
		setupSupportMocks({ pickedParentIds: ['12', '34'] });
		mockTemplateLibrary();
		const received: unknown[] = [];
		mockAtomizeCore({
			Atomizer: class {
				async atomize(_template: unknown, options: { parentIds?: string[] }) { received.push(options.parentIds); return makeReport(); }
			},
		});

		const { GeneratePanel } = await import(`../generate/generate-panel.js?t=${importCounter++}`);
		await GeneratePanel.open({ fsPath: '/tmp/a.atomize.yaml' }, fakeStore, fakeCredentialResolver);

		expect(received).toEqual([['12', '34']]);
	});

	it("uses the Template's filter when that scope is chosen, without opening the Work Item Browser", async () => {
		const panel = createFakePanel();
		setupVscodeMock(panel);
		setupSupportMocks({ scope: 'filter' });
		mockTemplateLibrary();
		const received: unknown[] = [];
		mockAtomizeCore({
			Atomizer: class {
				async atomize(_template: unknown, options: { parentIds?: string[] }) { received.push(options.parentIds); return makeReport(); }
			},
		});

		const { GeneratePanel } = await import(`../generate/generate-panel.js?t=${importCounter++}`);
		await GeneratePanel.open({ fsPath: '/tmp/a.atomize.yaml' }, fakeStore, fakeCredentialResolver);

		expect(received).toEqual([undefined]);
		expect(lastBrowse.browse).toBeUndefined();
	});

	it('asks for the scope first, and requires a Parent Work Item picked when picking Parent Work Items', async () => {
		const panel = createFakePanel();
		setupVscodeMock(panel);
		setupSupportMocks({ pickedParentIds: ['12'] });
		mockTemplateLibrary();
		mockAtomizeCore({ Atomizer: class { async atomize() { return makeReport(); } } });

		const { GeneratePanel } = await import(`../generate/generate-panel.js?t=${importCounter++}`);
		await GeneratePanel.open({ fsPath: '/tmp/a.atomize.yaml' }, fakeStore, fakeCredentialResolver);

		expect(scopePicker.scopes).toEqual(['filter', 'parents']);
		expect(lastBrowse.browse?.requirePick).toBe(true);
	});

	it('offers the scope chosen last first, the next time Generate runs', async () => {
		const panel = createFakePanel();
		setupVscodeMock(panel);
		setupSupportMocks({ pickedParentIds: ['12'] });
		mockTemplateLibrary();
		mockAtomizeCore({ Atomizer: class { async atomize() { return makeReport(); } } });

		const { GeneratePanel } = await import(`../generate/generate-panel.js?t=${importCounter++}`);
		await GeneratePanel.open({ fsPath: '/tmp/a.atomize.yaml' }, fakeStore, fakeCredentialResolver);
		expect(scopePicker.active).toBe('filter');
		await GeneratePanel.open({ fsPath: '/tmp/a.atomize.yaml' }, fakeStore, fakeCredentialResolver);
		expect(scopePicker.active).toBe('parents');
	});

	it('does nothing when the scope picker is dismissed', async () => {
		const panel = createFakePanel();
		setupVscodeMock(panel);
		setupSupportMocks({ scope: null });
		mockTemplateLibrary();
		const received: unknown[] = [];
		mockAtomizeCore({ Atomizer: class { async atomize() { received.push(1); return makeReport(); } } });

		const { GeneratePanel } = await import(`../generate/generate-panel.js?t=${importCounter++}`);
		await GeneratePanel.open({ fsPath: '/tmp/a.atomize.yaml' }, fakeStore, fakeCredentialResolver);

		expect(received).toEqual([]);
	});

	it('renders an auth-error blocked state when Atomizer throws AuthError', async () => {
		const panel = createFakePanel();
		setupVscodeMock(panel);
		setupSupportMocks();
		mockTemplateLibrary();
		mockAtomizeCore({
			Atomizer: class {
				async atomize() { throw new AuthError('Authentication failed: token expired', 'azure-devops'); }
			},
		});

		const { GeneratePanel } = await import(`../generate/generate-panel.js?t=${importCounter++}`);
		await GeneratePanel.open({ fsPath: '/tmp/a.atomize.yaml' }, fakeStore, fakeCredentialResolver);

		expect(htmlTitle(panel.webview.html)).toBe('Atomize: Generate · Auth Error');
		expect(panel.webview.html).toContain('token expired');
	});

	it('renders a no-matches blocked state when no Parent Work Items are found', async () => {
		const panel = createFakePanel();
		setupVscodeMock(panel);
		setupSupportMocks();
		mockTemplateLibrary();
		mockAtomizeCore({
			Atomizer: class {
				async atomize() { return makeReport({ parentsProcessed: 0, parentsSuccess: 0, tasksCalculated: 0 }); }
			},
		});

		const { GeneratePanel } = await import(`../generate/generate-panel.js?t=${importCounter++}`);
		await GeneratePanel.open({ fsPath: '/tmp/a.atomize.yaml' }, fakeStore, fakeCredentialResolver);

		expect(htmlTitle(panel.webview.html)).toBe('Atomize: Generate · No Matches');
	});

	it('forwards parent_complete progress events to the webview during a live run', async () => {
		const panel = createFakePanel();
		setupVscodeMock(panel);
		setupSupportMocks();
		mockTemplateLibrary();
		mockAtomizeCore({
			Atomizer: class {
				async atomize(_template: unknown, options: { dryRun: boolean; onProgress?: (e: unknown) => void }) {
					if (options.dryRun) return makeReport();
					options.onProgress?.({ type: 'parent_complete', completedParents: 1, totalParents: 2, tasksCreated: 2 });
					options.onProgress?.({ type: 'query_start' }); // should be ignored
					return makeReport({ dryRun: false, parentsFailed: 0 });
				}
			},
		});

		const { GeneratePanel } = await import(`../generate/generate-panel.js?t=${importCounter++}`);
		await GeneratePanel.open({ fsPath: '/tmp/a.atomize.yaml' }, fakeStore, fakeCredentialResolver);
		expect(htmlTitle(panel.webview.html)).toBe('Atomize: Generate');

		panel.receive?.({ type: 'createTasks', continueOnError: false });
		await waitFor(() => htmlTitle(panel.webview.html) === 'Atomize: Generate · Done');

		expect(panel.messages).toEqual([
			{ type: 'liveProgress', parentsCompleted: 1, totalParents: 2, tasksCreated: 2 },
		]);
	});
});

// ─── Partly Created Parents (#331) ──────────────────────────────────────────

describe('GeneratePanel and Partly Created Parents', () => {
	afterEach(() => {
		mock.restore();
	});

	const parent = (id: string) => ({ id, title: `Parent Work Item ${id}` });
	const task = (title: string) => ({ title, estimation: 1 });

	async function openPanel(reports: unknown[], opts: { pickedParentIds?: string[]; resume?: boolean } = {}) {
		const panel = createFakePanel();
		setupVscodeMock(panel);
		setupSupportMocks({ pickedParentIds: opts.pickedParentIds, resume: opts.resume });
		mockTemplateLibrary();
		const calls: Array<{ dryRun?: boolean; parentIds?: string[]; resume?: boolean }> = [];
		const sources: unknown[] = [];
		mockAtomizeCore({
			Atomizer: class {
				async atomize(_template: unknown, options: { dryRun?: boolean; parentIds?: string[]; resume?: boolean; templateSource?: unknown }) {
					sources.push(options.templateSource);
					calls.push({ dryRun: options.dryRun, parentIds: options.parentIds, resume: options.resume });
					return reports[Math.min(calls.length - 1, reports.length - 1)];
				}
			},
		});
		const { GeneratePanel } = await import(`../generate/generate-panel.js?t=${importCounter++}`);
		await GeneratePanel.open({ fsPath: '/tmp/a.atomize.yaml' }, fakeStore, fakeCredentialResolver);
		return { panel, calls, sources };
	}

	const dryReport = makeReport({
		results: [{ parent: parent('1'), tasksCalculated: [task('A'), task('B'), task('C')], tasksCreated: [], success: true }],
		tasksCalculated: 3,
		partlyCreated: [],
	});

	it('after a cancelled run, lists the Parent Work Items it stopped part-way through and offers to finish them', async () => {
		const stopped = makeReport({
			dryRun: false,
			results: [{ parent: parent('1'), tasksCalculated: [task('A'), task('B'), task('C')], tasksCreated: [{ id: 'T1', title: 'A' }], success: true, stoppedEarly: true }],
			stopped: { reason: 'timedOut', message: 'Generation timed out: no progress for 6 min.', parentsNotStarted: ['2'] },
			partlyCreated: [],
		});
		const { panel, calls } = await openPanel([dryReport, stopped, dryReport]);

		panel.receive?.({ type: 'createTasks', continueOnError: false });
		await waitFor(() => panel.webview.html.includes('Generation timed out'));

		expect(htmlTitle(panel.webview.html)).toBe('Atomize: Generate · Stopped');
		expect(panel.webview.html).toContain('1 of 3 Tasks created');
		// One list, one button: a Resume of a Parent Work Item with no Tasks creates all of them.
		expect(panel.webview.html).toContain('<input type="checkbox" checked data-parent="1">');
		expect(panel.webview.html).toContain('<input type="checkbox" checked data-parent="2">');
		expect(panel.webview.html).toContain('2: not started');
		expect(panel.webview.html).not.toContain('Run it now');

		panel.receive?.({ type: 'finishParents', parentIds: ['1'] });
		await waitFor(() => calls.length === 3);
		expect(calls[2]).toEqual({ dryRun: true, parentIds: ['1'], resume: true });
	});

	it('tells the run the Template’s origin, so Catalog Tasks are not reported as another Template’s', async () => {
		const { calls, sources } = await openPanel([dryReport]);

		expect(calls).toHaveLength(1);
		expect(sources).toEqual([{ kind: 'file' }]);
	});

	it('shows the Plan Drift of Parent Work Items excludeIfHasTasks skipped when nothing else was matched', async () => {
		const { panel } = await openPanel([makeReport({
			parentsProcessed: 0, parentsSuccess: 0, tasksCalculated: 0, partlyCreated: [],
			skippedPlanDrift: [{ parentId: '9', title: 'Skipped one', planDrift: { estimate: [], missing: [{ title: 'Docs' }], notInPlan: [], otherTemplates: [] } }],
		})]);

		expect(panel.webview.html).toContain('excludeIfHasTasks skipped them all');
		expect(panel.webview.html).toContain('Skipped one');
		expect(panel.webview.html).toContain('data-finish="9"');
	});

	it('still reports Plan Drift when a Resume has nothing left to create', async () => {
		const { panel } = await openPanel([makeReport({
			tasksCalculated: 0, partlyCreated: [],
			results: [{
				parent: parent('1'), tasksCalculated: [], tasksCreated: [], success: true,
				resume: { existing: [], notInPlan: [], complete: true },
				planDrift: { estimate: [], revision: { current: '2', recorded: ['1'] }, missing: [], notInPlan: [], otherTemplates: [] },
			}],
		})], { pickedParentIds: ['1'], resume: true });

		expect(panel.webview.html).toContain('nothing to finish');
		expect(panel.webview.html).toContain('the Template is at 2');
	});

	it('Live Preview’s Resume runs a Generate dry run that finishes that Parent Work Item', async () => {
		const panel = createFakePanel();
		setupVscodeMock(panel);
		setupSupportMocks({ pickedParentIds: ['7'] });
		mockTemplateLibrary();
		const calls: unknown[] = [];
		mockAtomizeCore({
			Atomizer: class {
				async atomize(_template: unknown, options: { dryRun?: boolean; parentIds?: string[]; resume?: boolean }) {
					calls.push({ dryRun: options.dryRun, parentIds: options.parentIds, resume: options.resume });
					return dryReport;
				}
			},
		});
		const { LivePreviewPanel } = await import(`../preview/live-preview-panel.js?t=${importCounter++}`);
		await LivePreviewPanel.open(templateUri, fakeStore, fakeCredentialResolver);

		panel.receive?.({ type: 'finishParents', parentIds: ['7'] });
		await waitFor(() => calls.length === 2);

		expect(calls[1]).toEqual({ dryRun: true, parentIds: ['7'], resume: true });
	});

	it('a Resume warns for each Parent Work Item whose Tasks record a different Template', async () => {
		const note = '7: its Tasks record template:backend-api, but this Resume uses file "Release"';
		const { panel } = await openPanel([{ ...dryReport, templateWarnings: [note] }], { pickedParentIds: ['7'], resume: true });

		expect(panel.webview.html).toContain('Resuming with a different Template than the one recorded');
		expect(panel.webview.html).toContain('7: its Tasks record template:backend-api, but this Resume uses file &quot;Release&quot;');
	});

	it('a dry run offers to include the partly created Parent Work Items excludeIfHasTasks skipped in the same run', async () => {
		const { panel, calls } = await openPanel([{ ...dryReport, partlyCreated: [{ parentId: '7', title: 'Login', tasksExisting: 2, tasksPlanned: 6 }] }, dryReport]);

		expect(panel.webview.html).toContain('2 of 6 planned Tasks exist');
		expect(panel.webview.html).toContain('<input type="checkbox" data-parent="7">');
		expect(panel.webview.html).toContain('data-base="1"');
		expect(panel.webview.html).toContain('Include in this run');

		// The webview sends the previewed Parent Work Items plus the ticked ones.
		panel.receive?.({ type: 'finishParents', parentIds: ['1', '7'] });
		await waitFor(() => calls.length === 2);
		expect(calls[1]).toEqual({ dryRun: true, parentIds: ['1', '7'], resume: true });
	});

	it('with Finish switched on in the Work Item Browser, resumes the picked ones and shows what already exists', async () => {
		const resumed = makeReport({
			results: [{
				parent: parent('1'), tasksCalculated: [task('B')], tasksCreated: [], success: true,
				resume: { existing: [{ title: 'A', workItemId: 'E1' }], notInPlan: [{ title: 'Spike', workItemId: 'E9' }], complete: false },
			}],
			tasksCalculated: 1,
			partlyCreated: [],
		});
		const { panel, calls } = await openPanel([resumed], { pickedParentIds: ['1'], resume: true });

		expect(calls).toEqual([{ dryRun: true, parentIds: ['1'], resume: true }]);
		expect(panel.webview.html).toContain('Exists · #E1');  // no link: the child had no url
		expect(panel.webview.html).toContain('Not in the plan');
	});

	it('lets each partly created Parent Work Item be ticked or unticked before finishing, when nothing else was previewed', async () => {
		const { panel } = await openPanel([{
			...dryReport,
			parentsProcessed: 0, parentsSuccess: 0, tasksCalculated: 0, results: [],
			partlyCreated: [
				{ parentId: '7', title: 'Login', tasksExisting: 2, tasksPlanned: 6 },
				{ parentId: '8', title: 'Logout', tasksExisting: 1, tasksPlanned: 6 },
			],
		}]);

		expect(panel.webview.html).toContain('<input type="checkbox" checked data-parent="7">');
		expect(panel.webview.html).toContain('<input type="checkbox" checked data-parent="8">');
		expect(panel.webview.html).toContain('Finish selected Parent Work Items');
	});

	it('the report after a live run still lists the partly created Parent Work Items excludeIfHasTasks skipped', async () => {
		const created = makeReport({
			dryRun: false,
			results: [{ parent: parent('1'), tasksCalculated: [task('A')], tasksCreated: [{ id: 'T1', title: 'A' }], success: true }],
			partlyCreated: [{ parentId: '7', title: 'Login', tasksExisting: 2, tasksPlanned: 6 }],
		});
		const { panel } = await openPanel([dryReport, created]);

		panel.receive?.({ type: 'createTasks', continueOnError: false });
		await waitFor(() => htmlTitle(panel.webview.html) === 'Atomize: Generate · Done');

		expect(panel.webview.html).toContain('2 of 6 planned Tasks exist');
		expect(panel.webview.html).toContain('data-parent="7"');
	});

	it("offers finishing partly created Parent Work Items from Generate's Work Item Browser", async () => {
		await openPanel([dryReport], { pickedParentIds: ['1'] });

		expect(lastBrowse.browse?.title).toBe('Atomize: Generate');
		expect(lastBrowse.browse?.finish).toEqual({ placeholder: expect.stringContaining('only the Tasks each one is missing') });
	});

	it('with Finish left off, generates for the picked Parent Work Items without a Resume', async () => {
		const { calls } = await openPanel([dryReport], { pickedParentIds: ['1'] });

		expect(calls).toEqual([{ dryRun: true, parentIds: ['1'], resume: undefined }]);
	});

	it('links each existing Task and child not in the plan to its Work Item, to check it is the right one', async () => {
		const resumed = makeReport({
			results: [{
				parent: parent('1'), tasksCalculated: [task('B')], tasksCreated: [], success: true,
				resume: {
					existing: [{ title: 'A', workItemId: 'E1', url: 'https://dev.azure.com/org/P/_workitems/edit/E1' }],
					notInPlan: [{ title: 'Spike', workItemId: 'E9', url: 'https://dev.azure.com/org/P/_workitems/edit/E9' }],
					complete: false,
				},
			}],
			tasksCalculated: 1,
			partlyCreated: [],
		});
		const { panel } = await openPanel([resumed], { pickedParentIds: ['1'], resume: true });

		expect(panel.webview.html).toContain('data-url="https://dev.azure.com/org/P/_workitems/edit/E1"');
		expect(panel.webview.html).toContain('data-url="https://dev.azure.com/org/P/_workitems/edit/E9"');
	});

	it('with Finish switched on in the Work Item Browser, does nothing when no Parent Work Item is picked', async () => {
		const { calls } = await openPanel([dryReport], { pickedParentIds: [], resume: true });

		expect(calls).toEqual([]);
	});

	it('lists partly created Parent Work Items even when excludeIfHasTasks skipped every Parent Work Item', async () => {
		const allSkipped = makeReport({
			parentsProcessed: 0, parentsSuccess: 0, tasksCalculated: 0, results: [],
			partlyCreated: [{ parentId: '7', title: 'Login', tasksExisting: 2, tasksPlanned: 6 }],
		});
		const { panel } = await openPanel([allSkipped]);

		expect(panel.webview.html).toContain('2 of 6 planned Tasks exist');
		expect(panel.webview.html).toContain('data-finish="7"');
	});

	it('a live run can be cancelled: no new work starts, and the result lists what stopped part-way', async () => {
		let signal: AbortSignal | undefined;
		const panel = createFakePanel();
		setupVscodeMock(panel);
		setupSupportMocks();
		mockTemplateLibrary();
		const stopped = makeReport({
			dryRun: false,
			results: [{ parent: parent('1'), tasksCalculated: [task('A'), task('B')], tasksCreated: [{ id: 'T1', title: 'A' }], success: true, stoppedEarly: true }],
			stopped: { reason: 'cancelled', message: 'The run was cancelled.', parentsNotStarted: [] },
			partlyCreated: [],
		});
		mockAtomizeCore({
			Atomizer: class {
				async atomize(_template: unknown, options: { dryRun?: boolean; signal?: AbortSignal }) {
					if (options.dryRun) return dryReport;
					signal = options.signal;
					await new Promise((resolve) => options.signal?.addEventListener('abort', resolve));
					return stopped;
				}
			},
		});
		const { GeneratePanel } = await import(`../generate/generate-panel.js?t=${importCounter++}`);
		await GeneratePanel.open({ fsPath: '/tmp/a.atomize.yaml' }, fakeStore, fakeCredentialResolver);

		panel.receive?.({ type: 'createTasks', continueOnError: false });
		await waitFor(() => signal !== undefined);
		expect(panel.webview.html).toContain('id="btn-cancel-run"');

		panel.receive?.({ type: 'cancelRun' });
		await waitFor(() => htmlTitle(panel.webview.html) === 'Atomize: Generate · Stopped');
		expect(signal?.aborted).toBe(true);
		expect(panel.webview.html).toContain('Run cancelled');
		expect(panel.webview.html).toContain('1 of 2 Tasks created');
	});

	it('says so when every planned Task of the resumed Parent Work Items already exists', async () => {
		const complete = makeReport({
			results: [{ parent: parent('1'), tasksCalculated: [], tasksCreated: [], success: true, resume: { existing: [{ title: 'A', workItemId: 'E1' }], notInPlan: [], complete: true } }],
			tasksCalculated: 0,
			partlyCreated: [],
		});
		const { panel } = await openPanel([complete], { pickedParentIds: ['1'], resume: true });

		expect(panel.webview.html).toContain('Every planned Task already exists');
	});
});

// ─── The live run creates what the dry run previewed ────────────────────────

describe('GeneratePanel keeps Create to the previewed plan', () => {
	afterEach(() => {
		mock.restore();
	});

	const parent = (id: string) => ({ id, title: `Parent Work Item ${id}` });
	const previewed = makeReport({
		results: [
			{ parent: parent('1'), tasksCalculated: [{ title: 'A', estimation: 1 }], tasksCreated: [], success: true },
			{ parent: parent('2'), tasksCalculated: [{ title: 'B', estimation: 1 }], tasksCreated: [], success: true },
		],
		tasksCalculated: 2,
		partlyCreated: [],
	});

	async function openPanel(opts: { pickedParentIds?: string[]; resume?: boolean } = {}) {
		const panel = createFakePanel();
		setupVscodeMock(panel);
		setupSupportMocks(opts);
		mockTemplateLibrary();
		const calls: Array<{ dryRun?: boolean; parentIds?: string[]; resume?: boolean }> = [];
		mockAtomizeCore({
			Atomizer: class {
				async atomize(_template: unknown, options: { dryRun?: boolean; parentIds?: string[]; resume?: boolean }) {
					calls.push({ dryRun: options.dryRun, parentIds: options.parentIds, resume: options.resume });
					return options.dryRun ? previewed : makeReport({ dryRun: false, partlyCreated: [] });
				}
			},
		});
		const { GeneratePanel } = await import(`../generate/generate-panel.js?t=${importCounter++}`);
		await GeneratePanel.open(templateUri, fakeStore, fakeCredentialResolver);
		return { panel, calls };
	}

	it("a run on the Template's filter creates Tasks only for the Parent Work Items the dry run previewed", async () => {
		const { panel, calls } = await openPanel();

		panel.receive?.({ type: 'createTasks', continueOnError: false });
		await waitFor(() => calls.length === 2);

		expect(calls[0]?.parentIds).toBeUndefined();
		expect(calls[1]).toEqual({ dryRun: false, parentIds: ['1', '2'], resume: undefined });
	});

	it('saving the Template after the dry run disables Create until the dry run runs again', async () => {
		const { panel, calls } = await openPanel();
		expect(panel.webview.html).not.toContain('id="stale-notice"');

		saveDocument(savedTemplate);

		expect(panel.webview.html).toContain('id="stale-notice"');
		expect(panel.webview.html).toContain('id="btn-create" disabled');
		panel.receive?.({ type: 'createTasks', continueOnError: false });
		await new Promise(resolve => setTimeout(resolve, 20));
		expect(calls).toHaveLength(1);

		panel.receive?.({ type: 'rerunDryRun' });
		await waitFor(() => calls.length === 2);
		await waitFor(() => !panel.webview.html.includes('Running dry run'));
		expect(panel.webview.html).not.toContain('id="stale-notice"');
		expect(panel.webview.html).not.toContain('id="btn-create" disabled');
	});

	it('saving a file that is not Atomize YAML leaves the dry run usable', async () => {
		const { panel } = await openPanel();

		saveDocument(savedOtherFile);

		expect(panel.webview.html).not.toContain('id="stale-notice"');
	});

	it('Re-run dry run keeps the picked Parent Work Items and the Finish setting', async () => {
		const { panel, calls } = await openPanel({ pickedParentIds: ['7'], resume: true });
		expect(panel.webview.html).toContain('data-rerun');

		panel.receive?.({ type: 'rerunDryRun' });
		await waitFor(() => calls.length === 2);

		expect(calls[1]).toEqual({ dryRun: true, parentIds: ['7'], resume: true });
	});
});
