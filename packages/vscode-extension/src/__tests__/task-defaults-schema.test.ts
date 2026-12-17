import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

type SchemaNode = { properties?: Record<string, SchemaNode & { description?: string }>; description?: string };

// The YAML language server draws completions and hovers from this generated schema, which the
// extension build copies into the package.
const schema = JSON.parse(
	readFileSync(join(__dirname, '../../../atomize-schema-reference/schema/atomize-template.schema.json'), 'utf8'),
) as { anyOf: SchemaNode[] };

describe('taskDefaults in the generated JSON Schema', () => {
	it('offers every field, with hover text, on Templates, extending Templates and Mixins', () => {
		expect(schema.anyOf.length).toBe(3);
		for (const branch of schema.anyOf) {
			const defaults = branch.properties?.taskDefaults;
			expect(defaults?.description).toBeTruthy();
			for (const field of ['tags', 'assignTo', 'priority', 'activity', 'customFields']) {
				expect(defaults?.properties?.[field]?.description).toBeTruthy();
			}
		}
	});
});
