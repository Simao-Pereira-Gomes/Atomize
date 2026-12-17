import { describe, expect, it, mock } from 'bun:test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { baseVscodeMock } from './vscode-test-helpers.js';

describe('Show Effective Template', () => {
	it('shows each Task with its effective values and no taskDefaults block', async () => {
		mock.module('vscode', () => ({ ...baseVscodeMock(), workspace: { workspaceFolders: [] } }));
		// Other suites replace this module process-wide; pin it to a real library for this test.
		const { TemplateLibrary } = await import('@sppg2001/atomize-core');
		mock.module('../core-library.js', () => ({ createTemplateLibrary: () => new TemplateLibrary({ packageRoot: __dirname }) }));
		const { runResolve } = await import(`../catalog/show-resolved-template-command.js?t=${Date.now()}-defaults`);
		const dir = mkdtempSync(join(tmpdir(), 'atomize-resolved-'));
		writeFileSync(join(dir, 'base.atomize.yaml'), [
			'name: Base',
			'filter: {}',
			'taskDefaults:',
			'  tags: [team]',
			'  priority: 3',
			'tasks:',
			'  - id: inherited',
			'    title: Inherited',
		].join('\n'));
		const child = join(dir, 'child.atomize.yaml');
		writeFileSync(child, [
			'name: Child',
			'extends: ./base.atomize.yaml',
			'taskDefaults:',
			'  tags: [child]',
			'  assignTo: "@ParentAssignee"',
			'tasks:',
			'  - title: Own',
			'    priority: 1',
			'    tags: [mine]',
		].join('\n'));

		const result = await runResolve(child);
		if ('error' in result) throw new Error(result.error);
		const resolved = parse(result.yaml);

		expect(resolved.taskDefaults).toBeUndefined();
		const byTitle = Object.fromEntries(resolved.tasks.map((t: { title: string }) => [t.title, t]));
		expect(byTitle.Inherited).toMatchObject({ tags: ['child', 'team'], priority: 3, assignTo: '@ParentAssignee' });
		expect(byTitle.Own).toMatchObject({ tags: ['mine', 'child', 'team'], priority: 1, assignTo: '@ParentAssignee' });
	});
});
