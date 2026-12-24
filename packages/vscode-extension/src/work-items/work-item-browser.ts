import { requireProjectMetadataReader } from '@sppg2001/atomize-core/platforms/capabilities';
import type { IPlatformAdapter } from '@sppg2001/atomize-core/platforms/interfaces/platform.interface';
import {
	listSprintParents,
	type ParentSummary,
	searchWorkItems,
	WORK_ITEM_SEARCH_LIMIT,
	WORK_ITEM_SEARCH_MAX,
} from '@sppg2001/atomize-core/services/work-item-search';
import * as vscode from 'vscode';
import { resolveDocumentPath } from '../catalog/catalog-document-path.js';
import { createTemplateLibrary } from '../core-library.js';
import type { CredentialResolver } from '../profiles/credential-resolver.js';
import {
	browserTitle,
	canLoadMore,
	emptyFilters,
	filterTooltip,
	finishTooltip,
	hasTasksTooltip,
	listStatus,
	parentDescription,
	parentLabel,
	parseParentIds,
	switchModeTooltip,
	toWorkItemSearch,
	type WorkItemBrowserFilters,
	type WorkItemBrowserModeKind,
	withSelectedFirst,
} from './work-item-browser-model.js';

export interface WorkItemBrowserOptions {
	/** Prefix for the QuickPick title, e.g. "Atomize: Generate". */
	title: string;
	adapter: IPlatformAdapter;
	/**
	 * The view the browser opens on, with Search one button away: `sprint` lists Parent Work Items of these
	 * types in the current or next sprint with no Tasks yet (or, with `tasks: 'any'`, with or without
	 * Tasks) and not closed. Omit to open straight in Search.
	 */
	defaultView?: DefaultView;
	canPickMany: boolean;
	placeholder: string;
	/**
	 * Offers a title-bar toggle to finish Partly Created Parents (a Resume) instead. While it's on,
	 * the sprint view lists Parent Work Items with or without Tasks, this placeholder replaces `placeholder`,
	 * and at least one Parent Work Item must be picked, since a Resume applies only to Parent Work Items the user names.
	 */
	finish?: { placeholder: string };
	/** With `canPickMany`: Enter needs at least one Parent Work Item ticked, instead of resolving with none. */
	requirePick?: boolean;
}

/** The Parent Work Items picked, and whether to finish them (a Resume) rather than generate for them. */
export interface ParentPick {
	ids: string[];
	resume: boolean;
}

export type DefaultView = { kind: 'sprint'; workItemTypes?: string[]; tasks?: 'none' | 'any' };

type ParentItem = vscode.QuickPickItem & { parent: ParentSummary };
type Action = 'switchMode' | 'enterIds' | 'type' | 'state' | 'area' | 'iteration' | 'hasTasks' | 'finish';
type ActionButton = vscode.QuickInputButton & { action: Action | 'loadMore' };
type Outcome = { kind: 'done'; ids: string[] } | { kind: 'cancelled' } | { kind: 'action'; action: Action };

const SEARCH_DEBOUNCE_MS = 300;

/**
 * The VS Code Work Item Browser (see CONTEXT.md): a QuickPick that lists a default set of Parent Work Items or
 * runs a Work Item Search as the user types, narrowed by title-bar filters. Further pages load from a
 * title-bar button, never a list row that a multi-select would tick, and another button types Parent Work Item
 * IDs directly. Resolves with the chosen Parent IDs (possibly none), or undefined when dismissed;
 * with `finish`, also whether the user switched to finishing them.
 */
export async function browseWorkItems(options: WorkItemBrowserOptions): Promise<ParentPick | undefined> {
	const state = {
		mode: (options.defaultView?.kind ?? 'search') as WorkItemBrowserModeKind,
		filters: emptyFilters(false),
		selected: new Map<string, ParentSummary>(),
		limit: WORK_ITEM_SEARCH_LIMIT,
		finishing: false,
	};
	const metadata = new ProjectChoices(options.adapter);

	// Sub-pickers can't open while the browser is visible, so each action hides it, asks, and
	// reopens the browser with the same mode, filters, and selection.
	while (true) {
		const outcome = await showBrowser();
		if (outcome.kind === 'done') return { ids: outcome.ids, resume: state.finishing };
		if (outcome.kind === 'cancelled') return undefined;
		if (outcome.action === 'enterIds') {
			const typed = await enterIds();
			if (typed) return { ids: options.canPickMany ? [...new Set([...state.selected.keys(), ...typed])] : typed.slice(0, 1), resume: state.finishing };
			continue;
		}
		await runAction(outcome.action);
	}

	/** The sprint view in effect: finishing lists Parent Work Items with or without Tasks. */
	function currentView(): DefaultView | undefined {
		const view = options.defaultView;
		return view && state.finishing ? { ...view, tasks: 'any' } : view;
	}

	function showBrowser(): Promise<Outcome> {
		return new Promise(resolve => {
			const picker = vscode.window.createQuickPick<ParentItem>();
			let settled = false;
			let applyingItems = false;
			let searchTimer: ReturnType<typeof setTimeout> | undefined;
			let loadGeneration = 0;
			const finish = (outcome: Outcome) => {
				if (settled) return;
				settled = true;
				if (searchTimer) clearTimeout(searchTimer);
				resolve(outcome);
				picker.hide();
			};

			const view = currentView();
			const baseTitle = state.finishing ? `${options.title} · Finish partly created Parent Work Items` : options.title;
			const title = browserTitle(baseTitle, state.mode, state.filters, { sprintTasks: view?.tasks });
			picker.title = title;
			const placeholder = state.finishing && options.finish ? options.finish.placeholder : options.placeholder;
			picker.placeholder = state.mode !== 'search'
				? `${placeholder} Type to narrow the list, search all Parent Work Items, or enter IDs from the buttons above.`
				: `${placeholder} Type an ID or part of a title, or enter IDs from the buttons above.`;
			picker.canSelectMany = options.canPickMany;
			picker.matchOnDescription = true;
			const baseButtons = buttonsFor(state.mode, state.filters, view, options.finish ? { finishing: state.finishing } : undefined);
			picker.buttons = baseButtons;
			picker.value = state.filters.text;

			const showParents = (parents: ParentSummary[], focusFrom?: number) => {
				applyingItems = true;
				// Search results come from the server, so VS Code must not filter them again by the typed text.
				const items: ParentItem[] = withSelectedFirst(parents, state.selected).map(parent => toItem(parent, state.mode === 'search'));
				picker.items = items;
				if (options.canPickMany) picker.selectedItems = items.filter(item => state.selected.has(item.parent.id));
				// After Load more, move to the first new Parent Work Item so the user sees what arrived.
				const firstNew = focusFrom === undefined ? undefined : items[focusFrom];
				if (firstNew) picker.activeItems = [firstNew];
				applyingItems = false;
			};

			const load = async (more = false) => {
				const generation = ++loadGeneration;
				const shownBefore = picker.items.length;
				picker.busy = true;
				// The busy bar alone is easy to miss, so the title says Parent Work Items are loading too.
				picker.title = `${title} · ${more ? 'Loading more Parent Work Items…' : 'Loading Parent Work Items…'}`;
				picker.buttons = baseButtons;
				let loaded = 0;
				try {
					const parents = state.mode === 'search' || !view
						? await searchWorkItems(options.adapter, { ...toWorkItemSearch(state.filters), limit: state.limit })
						: await listSprintParents(options.adapter, { workItemTypes: view.workItemTypes, limit: state.limit, tasks: view.tasks });
					loaded = parents.length;
					if (generation === loadGeneration && !settled) showParents(parents, more ? shownBefore : undefined);
				} catch (error) {
					if (generation === loadGeneration && !settled) {
						showParents([]);
						void vscode.window.showErrorMessage(`Atomize could not load Parent Work Items: ${error instanceof Error ? error.message : String(error)}`);
					}
				} finally {
					if (generation === loadGeneration) {
						picker.busy = false;
						picker.title = `${title}${listStatus(loaded, state.limit, WORK_ITEM_SEARCH_MAX)}`;
						if (canLoadMore(loaded, state.limit, WORK_ITEM_SEARCH_MAX)) {
							picker.buttons = [loadMoreButton(loaded), ...baseButtons];
						}
					}
				}
			};

			picker.onDidChangeValue(value => {
				state.filters.text = value;
				if (state.mode !== 'search') return;
				state.limit = WORK_ITEM_SEARCH_LIMIT;
				if (searchTimer) clearTimeout(searchTimer);
				searchTimer = setTimeout(() => { void load(); }, SEARCH_DEBOUNCE_MS);
			});
			picker.onDidChangeSelection(items => {
				if (applyingItems || !options.canPickMany) return;
				for (const item of picker.items) state.selected.delete(item.parent.id);
				for (const item of items) state.selected.set(item.parent.id, item.parent);
			});
			picker.onDidAccept(() => {
				const active = picker.activeItems[0];
				if (options.canPickMany) {
					// A Resume applies only to Parent Work Items the user names, never to the whole filter.
					if ((state.finishing || options.requirePick) && state.selected.size === 0) {
						picker.placeholder = state.finishing ? 'Tick at least one Parent Work Item to finish.' : 'Tick at least one Parent Work Item.';
						return;
					}
					finish({ kind: 'done', ids: [...state.selected.keys()] });
					return;
				}
				const chosen = picker.selectedItems[0]?.parent ?? active?.parent;
				if (chosen) finish({ kind: 'done', ids: [chosen.id] });
			});
			picker.onDidTriggerButton(button => {
				const action = (button as ActionButton).action;
				if (action !== 'loadMore') {
					finish({ kind: 'action', action });
					return;
				}
				// Loads in place: the browser stays open with the selection and typed text intact.
				state.limit = Math.min(state.limit + WORK_ITEM_SEARCH_LIMIT, WORK_ITEM_SEARCH_MAX);
				void load(true);
			});
			picker.onDidHide(() => {
				finish({ kind: 'cancelled' });
				picker.dispose();
			});

			picker.show();
			void load();
		});
	}

	async function enterIds(): Promise<string[] | undefined> {
		const value = await vscode.window.showInputBox({
			title: `${options.title} · Enter Parent IDs`,
			prompt: options.canPickMany ? 'Parent IDs, separated by commas or spaces' : 'The Parent ID',
			placeHolder: options.canPickMany ? '123, 456, 789' : '123',
			validateInput: (input): string | undefined => {
				const parsed = parseParentIds(input);
				if ('error' in parsed) return parsed.error;
				if (!options.canPickMany && parsed.ids.length > 1) return 'Enter a single Parent ID';
				return undefined;
			},
		});
		if (value === undefined) return undefined;
		const parsed = parseParentIds(value);
		return 'ids' in parsed ? parsed.ids : undefined;
	}

	async function runAction(action: Exclude<Action, 'enterIds'>): Promise<void> {
		const filters = state.filters;
		state.limit = WORK_ITEM_SEARCH_LIMIT;
		try {
			switch (action) {
				case 'switchMode':
					state.mode = state.mode === 'search' ? (options.defaultView?.kind ?? 'search') : 'search';
					return;
				case 'hasTasks':
					filters.hasTasks = !filters.hasTasks;
					return;
				case 'finish':
					state.finishing = !state.finishing;
					return;
				case 'type':
					filters.workItemTypes = await pickMany('Work Item types', metadata.types(), filters.workItemTypes) ?? filters.workItemTypes;
					return;
				case 'state':
					filters.states = await pickMany('States', metadata.states(filters.workItemTypes), filters.states) ?? filters.states;
					return;
				case 'area':
					filters.areaPaths = await pickMany('Area paths (each includes its sub-areas)', metadata.areaPaths(), filters.areaPaths) ?? filters.areaPaths;
					return;
				case 'iteration':
					filters.iterations = await pickMany('Iterations (each includes its sub-iterations)', metadata.iterations(), filters.iterations) ?? filters.iterations;
					return;
			}
		} catch (error) {
			void vscode.window.showErrorMessage(`Atomize could not load filter choices: ${error instanceof Error ? error.message : String(error)}`);
		}
	}

	/** Opens straight away, busy and saying so, while the project's choices load; rejects if they fail to. */
	function pickMany(title: string, choices: Promise<string[]>, current: string[]): Promise<string[] | undefined> {
		return new Promise((resolve, reject) => {
			const picker = vscode.window.createQuickPick();
			let settled = false;
			const finish = (value: string[] | undefined) => {
				if (settled) return;
				settled = true;
				resolve(value);
				picker.hide();
			};
			picker.title = `${options.title} · ${title}`;
			picker.canSelectMany = true;
			picker.busy = true;
			picker.enabled = false;
			picker.placeholder = `Loading ${title.replace(/ \(.*\)$/, '').toLowerCase()}…`;
			picker.onDidAccept(() => finish(picker.selectedItems.map(item => item.label)));
			picker.onDidHide(() => {
				finish(undefined);
				picker.dispose();
			});
			picker.show();
			choices.then(
				loaded => {
					if (settled) return;
					const items = loaded.map(choice => ({ label: choice }));
					picker.items = items;
					picker.selectedItems = items.filter(item => current.includes(item.label));
					picker.placeholder = 'Type to filter; select none to remove this filter';
					picker.busy = false;
					picker.enabled = true;
				},
				error => {
					if (settled) return;
					settled = true;
					picker.hide();
					reject(error);
				},
			);
		});
	}

}

/**
 * Resolves the profile's adapter and the Template's Work Item types that a Generate or Live Preview
 * Work Item Browser needs, or undefined when either fails — callers then fall back to their own flow,
 * whose error views explain the problem.
 */
export async function prepareTemplateWorkItemBrowser(
	credentialResolver: CredentialResolver,
	profile: string,
	fileUri: vscode.Uri,
): Promise<{ adapter: IPlatformAdapter; defaultView: DefaultView } | undefined> {
	try {
		const adapter = await credentialResolver.resolveByName(profile);
		const { template } = await createTemplateLibrary().loadSource(resolveDocumentPath(fileUri));
		return { adapter, defaultView: { kind: 'sprint', workItemTypes: template.filter.workItemTypes, tasks: 'none' } };
	} catch {
		return undefined;
	}
}

function toItem(parent: ParentSummary, alwaysShow: boolean): ParentItem {
	return { label: parentLabel(parent), description: parentDescription(parent), alwaysShow, parent };
}

function loadMoreButton(shown: number): ActionButton {
	return { action: 'loadMore', iconPath: new vscode.ThemeIcon('fold-down'), tooltip: `Load more: load the next ${WORK_ITEM_SEARCH_LIMIT} Parent Work Items (showing ${shown})` };
}

function buttonsFor(
	mode: WorkItemBrowserModeKind,
	filters: WorkItemBrowserFilters,
	defaultView: DefaultView | undefined,
	finish: { finishing: boolean } | undefined,
): ActionButton[] {
	const buttons: ActionButton[] = [];
	if (finish) {
		buttons.push({
			action: 'finish',
			iconPath: new vscode.ThemeIcon(finish.finishing ? 'check-all' : 'tasklist'),
			tooltip: finishTooltip(finish.finishing),
		});
	}
	if (defaultView) {
		buttons.push({
			action: 'switchMode',
			iconPath: new vscode.ThemeIcon(mode !== 'search' ? 'search' : 'history'),
			tooltip: switchModeTooltip(mode, { sprintTasks: defaultView.tasks }),
		});
	}
	buttons.push({ action: 'enterIds', iconPath: new vscode.ThemeIcon('edit'), tooltip: 'Enter Parent IDs: type IDs directly instead of picking from the list' });
	if (mode === 'search') {
		buttons.push(
			{ action: 'type', iconPath: new vscode.ThemeIcon('symbol-class'), tooltip: filterTooltip('type', filters) },
			{ action: 'state', iconPath: new vscode.ThemeIcon('pulse'), tooltip: filterTooltip('state', filters) },
			{ action: 'area', iconPath: new vscode.ThemeIcon('folder'), tooltip: filterTooltip('area', filters) },
			{ action: 'iteration', iconPath: new vscode.ThemeIcon('calendar'), tooltip: filterTooltip('iteration', filters) },
			{
				action: 'hasTasks',
				iconPath: new vscode.ThemeIcon(filters.hasTasks ? 'pass-filled' : 'circle-large-outline'),
				tooltip: hasTasksTooltip(filters.hasTasks),
			},
		);
	}
	return buttons;
}

/** Project metadata for the filter sub-pickers, fetched once per Work Item Browser. */
class ProjectChoices {
	private cache = new Map<string, Promise<string[]>>();

	constructor(private readonly adapter: IPlatformAdapter) {}

	types(): Promise<string[]> {
		return this.cached('types', () => requireProjectMetadataReader(this.adapter).getWorkItemTypes());
	}

	areaPaths(): Promise<string[]> {
		return this.cached('areas', () => requireProjectMetadataReader(this.adapter).getAreaPaths());
	}

	iterations(): Promise<string[]> {
		return this.cached('iterations', () => requireProjectMetadataReader(this.adapter).getIterationPaths());
	}

	/** States of the chosen types, or of every type when none is chosen. */
	async states(types: string[]): Promise<string[]> {
		const reader = requireProjectMetadataReader(this.adapter);
		const forTypes = types.length ? types : await this.types();
		const lists = await Promise.all(forTypes.map(type => this.cached(`states:${type}`, () => reader.getStatesForWorkItemType(type))));
		return [...new Set(lists.flat())].sort();
	}

	private cached(key: string, load: () => Promise<string[]>): Promise<string[]> {
		let entry = this.cache.get(key);
		if (!entry) {
			entry = load();
			entry.catch(() => this.cache.delete(key));
			this.cache.set(key, entry);
		}
		return entry;
	}
}
