import { resolve } from 'node:path';
import type { TemplateLibrary } from '@sppg2001/atomize-core';
import type { TemplateSource } from '@sppg2001/atomize-core/core/provenance';

/**
 * The origin a Generation Run records for the Template at `path`. A Catalog Template's file is recorded by
 * its Catalog ref, as `atomize generate template:name` does, so Plan Drift and Resume see one Template.
 */
export async function templateSourceOfDocument(library: TemplateLibrary, path: string): Promise<TemplateSource> {
	try {
		const { items } = await library.getCatalog('template');
		const item = items.find(candidate => resolve(candidate.path) === resolve(path));
		return item ? { kind: 'catalog', ref: item.name } : { kind: 'file' };
	} catch {
		return { kind: 'file' };
	}
}

/** The Template at `path` and the origin a Generation Run records for it. */
export async function loadTemplateForRun(library: TemplateLibrary, path: string) {
	const { template } = await library.loadSource(path);
	return { template, templateSource: await templateSourceOfDocument(library, path) };
}
