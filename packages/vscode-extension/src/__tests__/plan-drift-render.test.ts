import { describe, expect, it } from 'bun:test';
import type { PlanDrift } from '@sppg2001/atomize-core/core/plan-drift';
import type { GenerateReport, GenerateResult } from '../generate/generate-html.js';
import { renderGenerateBlocked, renderGenerateDrySuccess } from '../generate/generate-html.js';

const noDrift: PlanDrift = { estimate: [], missing: [], notInPlan: [], otherTemplates: [] };
const allKinds: PlanDrift = {
	estimate: [
		{ title: 'Build API', workItemId: '11', url: 'https://dev.azure.com/o/p/_workitems/edit/11', current: 3, planned: 8 },
		{ title: 'Docs', workItemId: '12', planned: 2 },
	],
	estimateUnit: 'hours',
	revision: { current: '2.0', recorded: ['1.0', null] },
	missing: [{ title: 'Write <tests>' }],
	notInPlan: [{ title: 'Old spike', workItemId: '13' }],
	otherTemplates: ['template:team/other'],
};

function result(id: string, planDrift?: PlanDrift, extra: Partial<GenerateResult> = {}): GenerateResult {
	return { parent: { id, title: `Parent ${id}` }, tasksCalculated: [{ title: 'Build API' }], tasksCreated: [], success: true, ...(planDrift ? { planDrift } : {}), ...extra };
}

function report(overrides: Partial<GenerateReport> = {}): GenerateReport {
	return {
		templateName: 't', parentsProcessed: 1, parentsSuccess: 1, parentsFailed: 0, tasksCalculated: 1, tasksCreated: 0,
		tasksSkipped: 0, dryRun: true, results: [], errors: [], warnings: [], executionTime: 1, ...overrides,
	};
}

const render = (r: GenerateReport, mode: 'default' | 'compact' = 'default') => renderGenerateDrySuccess(r, mode, 'a.atomize.yaml', 'work');

for (const mode of ['default', 'compact'] as const) {
	describe(`Plan Drift in the Generate dry run (${mode})`, () => {
		const html = render(report({ results: [result('7', allKinds)], parentsWithDrift: 1 }), mode);

		it('shows each estimate with its current and planned value', () => {
			expect(html).toContain('Build API');
			expect(html).toContain('3 hours now, 8 hours planned');
			expect(html).toContain('none now, 2 hours planned');
			expect(html).toContain('data-url="https://dev.azure.com/o/p/_workitems/edit/11"');
		});

		it('shows the recorded and current Revisions', () => {
			expect(html).toContain('Tasks from 1.0, an unrecorded Revision; the Template is at 2.0');
		});

		it('shows missing and not-in-plan Tasks and the other Template, escaped', () => {
			expect(html).toContain('Missing');
			expect(html).toContain('Write &lt;tests&gt;');
			expect(html).toContain('Not in plan');
			expect(html).toContain('Old spike');
			expect(html).toContain('Made by template:team/other (not compared)');
		});

		it('counts the Parent Work Items that drifted', () => {
			expect(html).toContain('1 Parent Work Item has Plan Drift');
		});

		it('offers a Resume for the missing Tasks', () => {
			expect(html).toMatch(/data-finish="7"[^>]*>Resume to create missing Tasks/);
		});

		it('says briefly when there is no drift', () => {
			const clean = render(report({ results: [result('7', noDrift)], parentsWithDrift: 0 }), mode);
			expect(clean).toContain('No Plan Drift');
			expect(clean).not.toContain('Resume to create missing Tasks');
			expect(clean).not.toContain('has Plan Drift');
		});

		it('says nothing for a Parent Work Item with no Atomize-created Tasks', () => {
			expect(render(report({ results: [result('7')] }), mode)).not.toContain('Plan Drift');
		});

		it('gives the reason for an Unresolvable Parent Estimate instead of claiming no drift', () => {
			const unresolved = render(report({ results: [result('7', { ...noDrift, unresolvedEstimate: { action: 'blank', reason: 'No Parent Estimate' } })] }), mode);
			expect(unresolved).toContain('No Parent Estimate; estimates not compared');
			expect(unresolved).not.toContain('No Plan Drift');
		});

		it('lists the drift of Parent Work Items excludeIfHasTasks skipped', () => {
			const skipped = render(report({ skippedPlanDrift: [{ parentId: '9', title: 'Skipped one', planDrift: allKinds }] }), mode);
			expect(skipped).toContain('Skipped one');
			expect(skipped).toContain('Old spike');
			expect(skipped).toContain('data-finish="9"');
		});

		it('keeps Resume’s not-in-plan list only for children Plan Drift does not already report', () => {
			const resumed = render(report({ results: [result('7', { ...allKinds, coveredNotInPlan: ['13', '15'] }, {
				resume: { existing: [], complete: false, notInPlan: [{ title: 'Old spike', workItemId: '13' }, { title: 'Hand made', workItemId: '14' }, { title: 'Other one', workItemId: '15' }] },
			})] }), mode);
			expect(resumed).toContain('Not in the plan, left as they are: Hand made');
			expect(resumed.match(/Old spike/g)).toHaveLength(1);
			expect(resumed).not.toContain('Other one');
			// Create already adds the missing Tasks in a Resume.
			expect(resumed).not.toContain('Resume to create missing Tasks');
		});
	});
}

describe('Plan Drift on a Generate dry run with nothing to create', () => {
	const skipped = report({ parentsProcessed: 0, parentsSuccess: 0, tasksCalculated: 0, skippedPlanDrift: [{ parentId: '9', title: 'Skipped one', planDrift: allKinds }] });

	for (const kind of ['no-matches', 'no-tasks'] as const) {
		it(`is shown on the ${kind} page`, () => {
			const html = renderGenerateBlocked(kind, 'detail', 'a.atomize.yaml', 'work', undefined, skipped);
			expect(html).toContain('Skipped one');
			expect(html).toContain('data-finish="9"');
		});
	}

	it('shows the drift of matched Parent Work Items too', () => {
		const html = renderGenerateBlocked('no-tasks', 'detail', 'a.atomize.yaml', 'work', undefined, report({ tasksCalculated: 0, results: [result('7', allKinds, { tasksCalculated: [] })] }));
		expect(html).toContain('Parent 7');
		expect(html).toContain('Old spike');
	});
});
