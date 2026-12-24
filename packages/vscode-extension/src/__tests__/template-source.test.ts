import { describe, expect, it } from 'bun:test';
import type { TemplateLibrary } from '@sppg2001/atomize-core';
import { templateSourceOfDocument } from '../catalog/template-source.js';

const library = {
	async getCatalog() { return { items: [{ name: 'backend-api', path: '/home/me/.atomize/templates/backend-api.atomize.yaml' }], overrides: [], lineage: [] }; },
} as unknown as TemplateLibrary;

describe('templateSourceOfDocument', () => {
	it('records a Catalog Template’s file by its Catalog ref, so its Tasks are not reported as another Template’s', async () => {
		expect(await templateSourceOfDocument(library, '/home/me/.atomize/templates/backend-api.atomize.yaml')).toEqual({ kind: 'catalog', ref: 'backend-api' });
	});

	it('records any other file as a file', async () => {
		expect(await templateSourceOfDocument(library, '/repo/backend-api.atomize.yaml')).toEqual({ kind: 'file' });
	});

	it('falls back to a file when the Catalog cannot be listed', async () => {
		const broken = { async getCatalog() { throw new Error('nope'); } } as unknown as TemplateLibrary;
		expect(await templateSourceOfDocument(broken, '/a.atomize.yaml')).toEqual({ kind: 'file' });
	});
});
