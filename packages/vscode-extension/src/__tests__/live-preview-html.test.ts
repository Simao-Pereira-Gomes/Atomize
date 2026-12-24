import { describe, expect, it } from 'bun:test';
import type { AtomizationReport } from '../preview/live-preview-html.js';
import { renderLivePreviewError, renderLivePreviewLoading, renderLivePreviewResults } from '../preview/live-preview-html.js';

// ─── helpers ──────────────────────────────────────────────────────────────────

function makeReport(overrides?: {
	success?: boolean;
	error?: string;
	tasksCalculated?: Array<{ title: string; estimation?: number; estimationPercent?: number; tags?: string[] }>;
}): AtomizationReport {
	return {
		parentsFailed: 0,
		results: [{
			parent: {
				id: 'AB#4821',
				title: 'As a user, I can reset my password via email link',
				url: 'https://dev.azure.com/org/proj/_workitems/edit/4821',
				estimation: 8,
			},
			tasksCalculated: overrides?.tasksCalculated ?? [{
				title: 'Add password reset endpoint',
				estimation: 2,
				estimationPercent: 25,
				tags: ['backend'],
			}],
			tasksSkipped: [],
			success: overrides?.success ?? true,
			error: overrides?.error,
			estimationSummary: {
				parentEstimation: 8,
				totalTaskEstimation: 2,
				percentageUsed: 25,
			},
		}],
	};
}

// ─── renderLivePreviewResults ─────────────────────────────────────────────────

describe('renderLivePreviewResults', () => {
	it('contains a DRY RUN pill in the header', () => {
		const html = renderLivePreviewResults(makeReport(), 'default', 'templates/auth.atomize.yaml');
		expect(html).toContain('DRY RUN');
	});

	it('shows the parent title as the primary heading', () => {
		const html = renderLivePreviewResults(makeReport(), 'default', 'templates/auth.atomize.yaml');
		expect(html).toContain('As a user, I can reset my password via email link');
	});

	it('shows the template filename in monospace', () => {
		const html = renderLivePreviewResults(makeReport(), 'default', 'templates/auth.atomize.yaml');
		expect(html).toContain('vscode-editor-font-family');
		expect(html).toContain('auth.atomize.yaml');
	});

	it('includes Standard / Compact mode toggle', () => {
		const html = renderLivePreviewResults(makeReport(), 'default', 'templates/auth.atomize.yaml');
		expect(html).toContain('Standard');
		expect(html).toContain('Compact');
	});

	it('shows generated task titles', () => {
		const html = renderLivePreviewResults(makeReport(), 'default', 'templates/auth.atomize.yaml');
		expect(html).toContain('Add password reset endpoint');
	});

	it('uses table layout in compact mode', () => {
		const html = renderLivePreviewResults(makeReport(), 'compact', 'templates/auth.atomize.yaml');
		expect(html).toContain('<table');
	});

	it('shows amber skipped state with no Open-template CTA when result failed', () => {
		const html = renderLivePreviewResults(
			makeReport({ success: false, error: 'Parent Work Item already has child tasks' }),
			'default',
			'templates/auth.atomize.yaml',
		);
		expect(html).toContain('cca700');
		expect(html).not.toContain('Open template');
	});

	it('shows empty state with Open template button when no tasks generated', () => {
		const html = renderLivePreviewResults(
			makeReport({ tasksCalculated: [] }),
			'default',
			'templates/auth.atomize.yaml',
		);
		expect(html).toContain('Open template');
	});
});

// ─── renderLivePreviewError ───────────────────────────────────────────────────

describe('renderLivePreviewError', () => {
	it('shows Manage Profiles button for auth error', () => {
		const html = renderLivePreviewError('auth', '401 Unauthorized', 'templates/auth.atomize.yaml');
		expect(html).toContain('Manage Profiles');
	});

	it('shows Re-run button for not found error', () => {
		const html = renderLivePreviewError('notfound', 'Parent Work Item #9999 not found', 'templates/auth.atomize.yaml');
		expect(html).toContain('Re-run');
	});

	it('shows plain Live Preview heading for error states without DRY RUN pill', () => {
		const authHtml = renderLivePreviewError('auth', '401', 'templates/auth.atomize.yaml');
		expect(authHtml).toContain('Live Preview');
		expect(authHtml).not.toContain('DRY RUN');

		const notfoundHtml = renderLivePreviewError('notfound', 'not found', 'templates/auth.atomize.yaml');
		expect(notfoundHtml).toContain('Live Preview');
		expect(notfoundHtml).not.toContain('DRY RUN');
	});

	it('shows the template filename in error states', () => {
		const html = renderLivePreviewError('notfound', 'not found', 'templates/auth.atomize.yaml');
		expect(html).toContain('auth.atomize.yaml');
	});

	it('uses red icon bubble for auth and notfound errors', () => {
		const html = renderLivePreviewError('auth', 'error', 'templates/auth.atomize.yaml');
		expect(html).toContain('rgba(241,76,76');
	});
});

describe('blank Task Estimates', () => {
	it('shows an unestimated Task instead of 0h in both layouts', () => {
		const report = makeReport({ tasksCalculated: [{ title: 'Unsized task', estimationPercent: 50 }] });
		for (const mode of ['default', 'compact'] as const) {
			const html = renderLivePreviewResults(report, mode, 'templates/auth.atomize.yaml');
			expect(html).toContain('unestimated');
			// Task estimate cells carry inline styles; the budget axis label (<span>0h</span>) does not.
			expect(html).not.toMatch(/"[^>]*>0h<\/(span|td)>/);
		}
	});
});

describe('estimate unit labels', () => {
	it("labels amounts with the adapter's unit when the report carries one", () => {
		const report = makeReport();
		const result = report.results[0];
		if (!result) throw new Error('fixture has no result');
		result.estimateUnit = 'hours';
		const html = renderLivePreviewResults(report, 'default', 'templates/auth.atomize.yaml');
		expect(html).toContain('2 hours');
		expect(html).toContain('2 hours of 8 hours');
	});

	it('shows bare numbers when the unit is unknown, never a hardcoded h', () => {
		for (const mode of ['default', 'compact'] as const) {
			const html = renderLivePreviewResults(makeReport(), mode, 'templates/auth.atomize.yaml');
			expect(html).not.toMatch(/\d+h\b/);
		}
	});

	it('shows the raw Parent Estimate without a unit', () => {
		const html = renderLivePreviewResults(makeReport(), 'default', 'templates/auth.atomize.yaml');
		expect(html).toContain('Parent Estimate: 8');
	});
});

describe('renderLivePreviewLoading', () => {
	const html = renderLivePreviewLoading('a.atomize.yaml');
	it('shows the Running… caption as a busy status over aria-hidden skeletons, with no spinner', () => {
		expect(html).toContain('Live Preview');
		expect(html).toContain('a.atomize.yaml');
		expect(html).toMatch(/<div class="skeleton-region" role="status" aria-busy="true">/);
		expect(html).toContain('<p class="muted skeleton-caption">Running…</p>');
		expect(html).toContain('class="skeleton skeleton-summary" aria-hidden="true"');
		expect(html).toContain('class="skeleton-parent" aria-hidden="true"');
		expect(html).toContain('prefers-reduced-motion: reduce');
		expect(html).not.toContain('class="spinner"');
	});
});

// ─── Plan Drift ───────────────────────────────────────────────────────────────

const drift = {
	estimate: [{ title: 'Build API', workItemId: '11', current: 3, planned: 8 }],
	estimateUnit: 'hours',
	missing: [{ title: 'Write tests' }],
	notInPlan: [],
	otherTemplates: [],
};

describe('Plan Drift in Live Preview', () => {
	for (const mode of ['default', 'compact'] as const) {
		it(`is shown with a Resume for the missing Tasks (${mode})`, () => {
			const report = makeReport();
			const [result] = report.results;
			if (result) result.planDrift = drift;
			const html = renderLivePreviewResults(report, mode, 'a.atomize.yaml');

			expect(html).toContain('3 hours now, 8 hours planned');
			expect(html).toContain('Write tests');
			expect(html).toContain('data-finish="AB#4821"');
			expect(html).toContain("type: 'finishParents'");
		});
	}

	it('is shown when the Parent Work Item produced no Tasks', () => {
		const report = makeReport({ tasksCalculated: [] });
		const [result] = report.results;
		if (result) result.planDrift = drift;
		expect(renderLivePreviewResults(report, 'default', 'a.atomize.yaml')).toContain('Write tests');
	});

	it('is shown for a Parent Work Item excludeIfHasTasks skipped, which has no result', () => {
		const html = renderLivePreviewResults(
			{ parentsFailed: 0, results: [], skippedPlanDrift: [{ parentId: '9', title: 'Skipped one', planDrift: drift }] },
			'default',
			'a.atomize.yaml',
		);

		expect(html).toContain('Skipped one');
		expect(html).toContain('excludeIfHasTasks');
		expect(html).toContain('Write tests');
		expect(html).toContain('data-finish="9"');
	});

	it('explains an empty preview when nothing was matched and there is no drift to show', () => {
		const html = renderLivePreviewResults({ parentsFailed: 0, results: [] }, 'default', 'a.atomize.yaml');
		expect(html).toContain('Nothing to preview');
	});
});
