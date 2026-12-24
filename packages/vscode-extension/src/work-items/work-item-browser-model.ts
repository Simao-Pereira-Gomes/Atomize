import type { WorkItemSearch } from '@sppg2001/atomize-core/platforms/interfaces/work-item-search.interface';
import type { ParentSummary } from '@sppg2001/atomize-core/services/work-item-search';

/** The Work Item Search narrowing a user has chosen in the Work Item Browser. */
export interface WorkItemBrowserFilters {
	text: string;
	workItemTypes: string[];
	states: string[];
	areaPaths: string[];
	iterations: string[];
	hasTasks: boolean;
}

/** `sprint`: the default view for generation; `search`: a Work Item Search across the project. */
export type WorkItemBrowserModeKind = 'sprint' | 'search';

export function emptyFilters(hasTasks: boolean): WorkItemBrowserFilters {
	return { text: '', workItemTypes: [], states: [], areaPaths: [], iterations: [], hasTasks };
}

export function toWorkItemSearch(filters: WorkItemBrowserFilters): Omit<WorkItemSearch, 'limit'> {
	return {
		...(filters.text.trim() ? { text: filters.text.trim() } : {}),
		...(filters.workItemTypes.length ? { workItemTypes: filters.workItemTypes } : {}),
		...(filters.states.length ? { states: filters.states } : {}),
		...(filters.areaPaths.length ? { areaPaths: filters.areaPaths } : {}),
		...(filters.iterations.length ? { iterations: filters.iterations } : {}),
		...(filters.hasTasks ? { hasTasks: true } : {}),
	};
}

export function parentLabel(parent: ParentSummary): string {
	return `#${parent.id} ${parent.title}`;
}

export function parentDescription(parent: ParentSummary): string {
	const tasks = `${parent.taskCount} ${parent.taskCount === 1 ? 'task' : 'tasks'}`;
	return [parent.type, parent.state, tasks].filter(Boolean).join(' · ');
}

/** The QuickPick title: which mode is active and, in Search mode, every filter in effect. */
export function browserTitle(
	base: string,
	mode: WorkItemBrowserModeKind,
	filters: WorkItemBrowserFilters,
	options: { sprintTasks?: 'none' | 'any' } = {},
): string {
	if (mode === 'sprint') return `${base} · Current and next sprint${options.sprintTasks === 'any' ? '' : ', no Tasks yet'}`;
	const parts = [
		filters.workItemTypes.length ? `Type: ${filters.workItemTypes.join(', ')}` : '',
		filters.states.length ? `State: ${filters.states.join(', ')}` : '',
		filters.areaPaths.length ? `Area: ${filters.areaPaths.map(lastSegment).join(', ')}` : '',
		filters.iterations.length ? `Iteration: ${filters.iterations.map(lastSegment).join(', ')}` : '',
		filters.hasTasks ? 'Has Tasks' : '',
	].filter(Boolean);
	return parts.length ? `${base} · Search (${parts.join(' · ')})` : `${base} · Search`;
}

export type WorkItemBrowserFilterKind = 'type' | 'state' | 'area' | 'iteration';

const FILTER_TOOLTIPS: Record<WorkItemBrowserFilterKind, { name: string; field: (filters: WorkItemBrowserFilters) => string[]; choose: string }> = {
	type: { name: 'Type', field: f => f.workItemTypes, choose: 'which Work Item types to search' },
	state: { name: 'State', field: f => f.states, choose: 'which States to search' },
	area: { name: 'Area path', field: f => f.areaPaths, choose: 'area paths to search (each includes its sub-areas)' },
	iteration: { name: 'Iteration', field: f => f.iterations, choose: 'iterations to search (each includes its sub-iterations)' },
};

/** A filter button's hover text: what the filter currently narrows to and what clicking it changes. */
export function filterTooltip(kind: WorkItemBrowserFilterKind, filters: WorkItemBrowserFilters): string {
	const { name, field, choose } = FILTER_TOOLTIPS[kind];
	const values = field(filters);
	return values.length
		? `${name}: ${values.join(', ')}. Click to change ${choose}, or select none to remove this filter`
		: `${name}: any. Click to choose ${choose}`;
}

/** The Has Tasks button's hover text: its current setting and what clicking it switches to. */
export function hasTasksTooltip(hasTasks: boolean): string {
	return hasTasks
		? 'Has Tasks: on, only Parent Work Items that already have Tasks. Click to include every Parent Work Item'
		: 'Has Tasks: off, any Parent Work Item. Click to show only Parent Work Items that already have Tasks';
}

/** The mode button's hover text: which list clicking it switches to and whether the Search filters apply there. */
export function switchModeTooltip(mode: WorkItemBrowserModeKind, options: { sprintTasks?: 'none' | 'any' } = {}): string {
	if (mode !== 'search') return 'Search all Parent Work Items: type to search and narrow with the Type, State, Area, Iteration, and Has Tasks filters';
	const sprint = options.sprintTasks === 'any' ? 'Parent Work Items with or without Tasks' : 'Parent Work Items with no Tasks yet';
	return `Back to the current and next sprint (${sprint}). Your Search filters are kept but not applied`;
}

/** The Finish button's hover text: whether picked Parent Work Items are finished (a Resume) and what clicking it switches to. */
export function finishTooltip(finishing: boolean): string {
	return finishing
		? 'Finish partly created Parent Work Items: on, only the Tasks each picked Parent Work Item is missing are created, and the sprint lists Parent Work Items with or without Tasks. Click to generate as usual'
		: 'Finish partly created Parent Work Items: off. Click to finish Parent Work Items a stopped run left partly created, creating only the Tasks each one is missing';
}

/** Merges the current page of results with Parent Work Items already selected, selected first and without duplicates. */
export function withSelectedFirst(results: ParentSummary[], selected: Map<string, ParentSummary>): ParentSummary[] {
	return [...selected.values(), ...results.filter(parent => !selected.has(parent.id))];
}

/** Whether another page could exist: the last load filled its limit and the maximum isn't reached. */
export function canLoadMore(loaded: number, limit: number, max: number): boolean {
	return loaded >= limit && limit < max;
}

/**
 * Title suffix saying how much of the list is shown: that more can be loaded with the title-bar
 * button, or that the maximum is reached and older Parent Work Items need a narrower search.
 */
export function listStatus(loaded: number, limit: number, max: number): string {
	if (canLoadMore(loaded, limit, max)) return ` · Showing ${loaded}, more with Load more (↓) above`;
	if (loaded >= max) return ` · Showing the newest ${max}; narrow the search or enter IDs to reach older Parent Work Items`;
	return '';
}

/** Splits typed Parent IDs on commas and whitespace; returns an error message when any isn't numeric. */
export function parseParentIds(input: string): { ids: string[] } | { error: string } {
	const ids = [...new Set(input.split(/[\s,]+/).map(part => part.replace(/^#/, '')).filter(Boolean))];
	if (ids.length === 0) return { error: 'Enter at least one Parent ID' };
	const invalid = ids.filter(id => !/^\d+$/.test(id));
	return invalid.length > 0 ? { error: `IDs must be numeric. Invalid: ${invalid.join(', ')}` } : { ids };
}

function lastSegment(path: string): string {
	return path.split('\\').pop() || path;
}
