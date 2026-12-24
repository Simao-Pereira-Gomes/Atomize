import { describe, expect, it } from 'bun:test';
import type { ParentSummary } from '@sppg2001/atomize-core/services/work-item-search';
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
	withSelectedFirst,
} from '../work-items/work-item-browser-model.js';

const parent = (id: string, taskCount = 0): ParentSummary => ({ id, title: `Parent Work Item ${id}`, type: 'User Story', state: 'Active', taskCount });

describe('Work Item Browser model', () => {
	it('labels a Parent Work Item with its ID and title, and describes its type, state, and Task count', () => {
		expect(parentLabel(parent('123', 5))).toBe('#123 Parent Work Item 123');
		expect(parentDescription(parent('123', 5))).toBe('User Story · Active · 5 tasks');
		expect(parentDescription(parent('123', 1))).toBe('User Story · Active · 1 task');
	});

	it('maps only the filters in effect to a Work Item Search', () => {
		expect(toWorkItemSearch(emptyFilters(false))).toEqual({});
		expect(toWorkItemSearch({ ...emptyFilters(true), text: '  login ', areaPaths: ['P\\Web'] }))
			.toEqual({ text: 'login', areaPaths: ['P\\Web'], hasTasks: true });
	});

	it('names the mode in the title and lists every Search filter in effect', () => {
		expect(browserTitle('Atomize: Generate', 'sprint', emptyFilters(false))).toBe('Atomize: Generate · Current and next sprint, no Tasks yet');
		expect(browserTitle('Atomize: Generate · Finish partly created Parent Work Items', 'sprint', emptyFilters(false), { sprintTasks: 'any' }))
			.toBe('Atomize: Generate · Finish partly created Parent Work Items · Current and next sprint');
		expect(browserTitle('Atomize: Generate', 'search', emptyFilters(false))).toBe('Atomize: Generate · Search');
		expect(browserTitle('Atomize: Generate', 'search', {
			...emptyFilters(true), workItemTypes: ['Bug'], states: ['Active'], areaPaths: ['P\\Team A'], iterations: ['P\\Sprint 3'],
		})).toBe('Atomize: Generate · Search (Type: Bug · State: Active · Area: Team A · Iteration: Sprint 3 · Has Tasks)');
	});

	it('keeps selected Parent Work Items listed first, without duplicating them in the results', () => {
		const selected = new Map([['2', parent('2')]]);
		expect(withSelectedFirst([parent('1'), parent('2'), parent('3')], selected).map(s => s.id)).toEqual(['2', '1', '3']);
	});

	it('offers Load more only when the last load filled its page and the maximum is not reached', () => {
		expect(canLoadMore(50, 50, 500)).toBe(true);
		expect(canLoadMore(37, 50, 500)).toBe(false);
		expect(canLoadMore(500, 500, 500)).toBe(false);
	});

	it('says in the title how much of the list is shown and where to load more', () => {
		expect(listStatus(50, 50, 500)).toBe(' · Showing 50, more with Load more (↓) above');
		expect(listStatus(37, 50, 500)).toBe('');
		expect(listStatus(500, 500, 500)).toBe(' · Showing the newest 500; narrow the search or enter IDs to reach older Parent Work Items');
	});

	it('parses typed Parent IDs separated by commas or spaces, ignoring a leading # and duplicates', () => {
		expect(parseParentIds('12, #34 56,12')).toEqual({ ids: ['12', '34', '56'] });
		expect(parseParentIds('  ')).toEqual({ error: 'Enter at least one Parent ID' });
		expect(parseParentIds('12, abc')).toEqual({ error: 'IDs must be numeric. Invalid: abc' });
	});

	it('explains on hover what each filter button narrows to and what clicking it changes', () => {
		const filters = { ...emptyFilters(false), workItemTypes: ['Bug', 'User Story'] };
		expect(filterTooltip('type', filters)).toBe('Type: Bug, User Story. Click to change which Work Item types to search, or select none to remove this filter');
		expect(filterTooltip('state', filters)).toBe('State: any. Click to choose which States to search');
		expect(hasTasksTooltip(false)).toBe('Has Tasks: off, any Parent Work Item. Click to show only Parent Work Items that already have Tasks');
		expect(hasTasksTooltip(true)).toBe('Has Tasks: on, only Parent Work Items that already have Tasks. Click to include every Parent Work Item');
	});

	it('says where the mode button goes and that Search filters only apply in Search', () => {
		expect(switchModeTooltip('sprint')).toStartWith('Search all Parent Work Items');
		expect(switchModeTooltip('search')).toBe('Back to the current and next sprint (Parent Work Items with no Tasks yet). Your Search filters are kept but not applied');
		expect(switchModeTooltip('search', { sprintTasks: 'any' })).toBe('Back to the current and next sprint (Parent Work Items with or without Tasks). Your Search filters are kept but not applied');
	});

	it('says whether the Finish button is on and what switching it does', () => {
		expect(finishTooltip(false)).toBe('Finish partly created Parent Work Items: off. Click to finish Parent Work Items a stopped run left partly created, creating only the Tasks each one is missing');
		expect(finishTooltip(true)).toStartWith('Finish partly created Parent Work Items: on, only the Tasks each picked Parent Work Item is missing are created');
	});
});
