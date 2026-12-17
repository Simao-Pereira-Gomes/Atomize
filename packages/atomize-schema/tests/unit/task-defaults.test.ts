import { readFileSync } from "node:fs";
import { describe, expect, test } from "bun:test";
import { diffTemplates, ExtendingTaskTemplateSchema, MixinTemplateSchema, TaskTemplateSchema } from "../../src/index";

const base = { name: "T", filter: { workItemTypes: ["User Story"] }, tasks: [{ title: "A", estimationPercent: 100 }] };
const defaults = {
  tags: ["team"],
  assignTo: "@ParentAssignee",
  priority: 2,
  activity: "Development",
  customFields: { "Custom.ClientTier": "Gold" },
};

describe("taskDefaults in the schema", () => {
  test("is accepted on Templates, extending Templates and Mixins", () => {
    expect(TaskTemplateSchema.safeParse({ ...base, taskDefaults: defaults }).success).toBe(true);
    expect(ExtendingTaskTemplateSchema.safeParse({ extends: "template:base", taskDefaults: defaults }).success).toBe(true);
    expect(MixinTemplateSchema.safeParse({ name: "M", tasks: [{ title: "A" }], taskDefaults: defaults }).success).toBe(true);
  });

  test("rejects a custom field that is not a reference name", () => {
    const result = TaskTemplateSchema.safeParse({ ...base, taskDefaults: { customFields: { tier: "Gold" } } });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]).toMatchObject({ path: ["taskDefaults", "customFields"] });
  });

  test("rejects an unknown key inside the block with the spelling-or-upgrade hint", () => {
    const result = TaskTemplateSchema.safeParse({ ...base, taskDefaults: { tag: ["x"] } });
    expect(result.error?.issues[0]).toMatchObject({
      path: ["taskDefaults"],
      message: 'unknown field "tag": check the spelling, or upgrade Atomize if this field was added in a newer release',
    });
  });

  test("reports an unknown root or Task field with the same hint", () => {
    const root = TaskTemplateSchema.safeParse({ ...base, taskDefalts: {} });
    expect(root.error?.issues[0]?.message).toBe(
      'unknown field "taskDefalts": check the spelling, or upgrade Atomize if this field was added in a newer release',
    );
    const task = TaskTemplateSchema.safeParse({ ...base, tasks: [{ title: "A", flavour: 1 }] });
    expect(task.error?.issues[0]).toMatchObject({ path: ["tasks", 0], message: expect.stringContaining('unknown field "flavour"') });
    const mixin = MixinTemplateSchema.safeParse({ name: "M", tasks: [{ title: "A" }], extra: 1 });
    expect(mixin.error?.issues[0]?.message).toContain('unknown field "extra"');
  });

  test("Template Diff reports a changed taskDefaults", () => {
    const before = TaskTemplateSchema.parse({ ...base, taskDefaults: defaults });
    const after = TaskTemplateSchema.parse({ ...base, taskDefaults: { ...defaults, priority: 1 } });
    expect(diffTemplates(before, after).fieldChanges).toEqual([
      { path: ["taskDefaults", "priority"], before: 2, after: 1 },
    ]);
  });
});

describe("taskDefaults Schema Reference entry", () => {
  test("names the first CLI and extension releases that read it", () => {
    const description = readFileSync(new URL("../../../atomize-schema-reference/schema/atomize-template.schema.json", import.meta.url), "utf8");
    expect(description).toContain("CLI 5.5.0");
    expect(description).toContain("VS Code extension 0.9.0");
  });
});
