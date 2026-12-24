import { describe, expect, it } from 'bun:test';
import type { GenerateReport } from '../generate/generate-html.js';
import { renderGenerateDrySuccess, renderGenerateLivePartial, renderGenerateLiveRunning, renderGenerateLiveStopped, renderGenerateLiveSuccess, renderGenerateLoading } from '../generate/generate-html.js';

function makeDryReport(overrides?: Partial<GenerateReport>): GenerateReport {
	return {
		templateName: 'default',
		parentsProcessed: 3,
		parentsSuccess: 3,
		parentsFailed: 0,
		tasksCalculated: 6,
		tasksCreated: 0,
		tasksSkipped: 0,
		dryRun: true,
		results: [],
		errors: [],
		warnings: [],
		executionTime: 500,
		...overrides,
	};
}

describe('renderGenerateLiveRunning', () => {
	it('puts Cancel run in the status row beside the spinner, and turns it into a disabled Stopping… in place', () => {
		const html = renderGenerateLiveRunning(makeDryReport(), 'a.atomize.yaml', 'work');
		const statusRow = /<div class="live-status">([\s\S]*?)<\/div>\s*<div class="live-progress">/.exec(html)?.[1] ?? '';

		expect(statusRow).toContain('class="spinner"');
		expect(statusRow).toContain('<button id="btn-cancel-run" class="btn-stop">Cancel run</button>');
		expect(html).toContain("btn.textContent = 'Stopping…'");
		expect(html).toContain('btn.disabled = true');
	});

	it('contains live-parents and live-tasks counter elements', () => {
		const html = renderGenerateLiveRunning(makeDryReport(), 'templates/auth.atomize.yaml', 'work-ado');
		expect(html).toContain('id="live-parents"');
		expect(html).toContain('id="live-tasks"');
	});

	it('contains a progress-fill bar element', () => {
		const html = renderGenerateLiveRunning(makeDryReport(), 'templates/auth.atomize.yaml', 'work-ado');
		expect(html).toContain('id="progress-fill"');
	});

	it('contains a liveProgress message handler in the page script', () => {
		const html = renderGenerateLiveRunning(makeDryReport(), 'templates/auth.atomize.yaml', 'work-ado');
		expect(html).toContain('liveProgress');
	});
});

describe('the Generation Run id on a live result', () => {
	const exec = makeDryReport({ dryRun: false, tasksCreated: 6, runId: '7f3a9c1e' });
	const render = { success: renderGenerateLiveSuccess, partial: renderGenerateLivePartial, stopped: renderGenerateLiveStopped };

	for (const [name, fn] of Object.entries(render)) {
		it(`is shown when the run ${name === 'success' ? 'succeeds' : name === 'partial' ? 'partly fails' : 'is stopped'}`, () => {
			expect(fn(makeDryReport(), exec, 'default', 'a.atomize.yaml', 'work')).toContain('7f3a9c1e');
		});
	}

	it('is not mentioned when the report has none', () => {
		const html = renderGenerateLiveSuccess(makeDryReport(), makeDryReport({ dryRun: false }), 'default', 'a.atomize.yaml', 'work');
		expect(html).not.toContain('Run id');
	});
});

describe('Resume Template warnings (#375)', () => {
	const warned = makeDryReport({ templateWarnings: ['7: its Tasks record <b>team/old</b>, not team/new'] });

	it('shows an escaped warning per Parent in the dry run', () => {
		const html = renderGenerateDrySuccess(warned, 'default', 'a.atomize.yaml', 'work');
		expect(html).toContain('Resuming with a different Template than the one recorded');
		expect(html).toContain('7: its Tasks record &lt;b&gt;team/old&lt;/b&gt;, not team/new');
		expect(html).not.toContain('<b>team/old</b>');
	});

	it('shows nothing when no Template differs', () => {
		expect(renderGenerateDrySuccess(makeDryReport(), 'default', 'a.atomize.yaml', 'work')).not.toContain('Resuming with a different Template');
	});
});

describe('renderGenerateLoading', () => {
	const html = renderGenerateLoading('a.atomize.yaml', 'work', ['1', '2']);
	it('keeps the by-ID caption, announced as a busy status', () => {
		expect(html).toMatch(/<div class="skeleton-region" role="status" aria-busy="true">/);
		expect(html).toContain('class="muted skeleton-caption"');
		expect(html).toContain('Fetching 2 specific Parent Work Items by ID');
		expect(html).toContain('Running dry run against');
		expect(html).toContain('GENERATE');
	});
	it('uses the filter caption without parent IDs', () => {
		expect(renderGenerateLoading('a.yaml', 'work')).toContain('Fetching matching Parent Work Items from template filter');
	});
	it('shapes skeletons like the preview: summary bar, parent cards with title bar and task rows, all aria-hidden', () => {
		expect(html).toContain('class="skeleton skeleton-summary" aria-hidden="true"');
		expect(html.match(/class="skeleton-parent" aria-hidden="true"/g)).toHaveLength(3);
		expect(html).toContain('skeleton-parent-title');
		expect(html).toContain('skeleton-task');
	});
	it('drops the spinner and honours reduced motion', () => {
		expect(html).not.toContain('class="spinner"');
		expect(html).toContain('prefers-reduced-motion: reduce');
		expect(html).toContain('@keyframes skeleton-pulse');
	});
});
