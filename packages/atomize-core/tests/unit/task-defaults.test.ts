import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MOCK_ESTIMATION_DEFAULTS } from "../../src/platforms/adapters/mock/mock.adapter";
import { verifyTemplate } from "../../src/templates/template-verification";
import { applyTaskDefaults } from "../../src/templates/task-defaults";
import { runPreview } from "../../src/templates/template-inspector";
import { TemplateLibrary } from "../../src/templates/template-library";

const parent = JSON.stringify({
  id: 1,
  title: "Checkout",
  assignedTo: "owner@x.com",
  customFields: { "Custom.Release": "R7" },
});

describe("Task Defaults through Mock Preview of a composed Template", () => {
  let dir: string;
  const library = new TemplateLibrary();

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "atomize-defaults-"));
    await writeFile(
      join(dir, "parent.yaml"),
      [
        'version: "1.0"',
        "name: Parent",
        'filter: { workItemTypes: ["User Story"] }',
        "taskDefaults:",
        "  tags: [team, shared]",
        "  priority: 3",
        "  activity: Development",
        "  customFields: { Custom.Tier: Gold, Custom.Origin: parent }",
        "tasks:",
        "  - { id: inherited, title: Inherited, estimationPercent: 20 }",
        "",
      ].join("\n"),
    );
    await writeFile(
      join(dir, "mixin.yaml"),
      [
        "name: Sec",
        "taskDefaults:",
        "  tags: [security]",
        "  activity: Testing",
        "tasks:",
        "  - { id: scan, title: Scan, estimationPercent: 10 }",
        "  - { id: replaced, title: Replaced by child, estimationPercent: 10 }",
        "",
      ].join("\n"),
    );
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  async function preview(raw: object) {
    const composed = await library.composeTemplate(raw, join(dir, "child.yaml"));
    return runPreview(composed, parent);
  }

  const child = {
    version: "1.0",
    name: "Child",
    extends: "./parent.yaml",
    mixins: ["./mixin.yaml"],
    taskDefaults: {
      tags: ["child", "team"],
      assignTo: "@ParentAssignee",
      priority: 2,
      customFields: { "Custom.Origin": "child", "Custom.Release": "{{ parent.customFields['Custom.Release'] }}" },
    },
    tasks: [
      { id: "own", title: "Own", estimationPercent: 20, tags: ["mine"], priority: 1, customFields: { "Custom.Tier": "Silver" } },
      { id: "lead", title: "Lead", estimationPercent: 20, assignTo: "lead@x.com", activity: "Design" },
      { id: "nobody", title: "Nobody", estimationPercent: 20, assignTo: "@Unassigned" },
      { id: "replaced", title: "Child replacement", estimationPercent: 10 },
    ],
  };

  test("combines, fills in and lets the closest level win", async () => {
    const { tasks } = await preview(child);
    const byTitle = Object.fromEntries(tasks.map((task) => [task.title, task]));

    // Own Task: tags own first then defaults deduped; Task wins per custom field and priority.
    expect(byTitle.Own).toMatchObject({
      tags: ["mine", "child", "team", "shared"],
      priority: 1,
      activity: "Development",
      assignTo: "owner@x.com",
      customFields: { "Custom.Tier": "Silver", "Custom.Origin": "child", "Custom.Release": "R7" },
    });
    expect(byTitle.Lead).toMatchObject({ assignTo: "lead@x.com", activity: "Design", priority: 2 });
    expect(byTitle.Nobody?.assignTo).toBeUndefined();
    // Inherited Task gets the child's defaults too.
    expect(byTitle.Inherited).toMatchObject({ priority: 2, tags: ["child", "team", "shared"] });
    // Mixin Task: the Mixin's defaults win, then the Template's fill the rest; tags combine.
    expect(byTitle.Scan).toMatchObject({ activity: "Testing", priority: 2, tags: ["security", "child", "team", "shared"] });
    // Non-Mixin Tasks never see the Mixin's defaults.
    expect(byTitle.Own?.tags).not.toContain("security");
    // A child Task replacing a Mixin Task by id does not get the Mixin's defaults.
    expect(byTitle["Child replacement"]?.tags).not.toContain("security");
    expect(byTitle["Child replacement"]?.activity).toBe("Development");
  });

  test("the resolved view carries effective values and no taskDefaults block", async () => {
    const composed = await library.composeTemplate(child, join(dir, "child.yaml"));
    const resolved = applyTaskDefaults(composed);
    expect("taskDefaults" in resolved).toBe(false);
    expect(resolved.tasks.find((task) => task.id === "lead")).toMatchObject({ assignTo: "lead@x.com", priority: 2 });
    // Applying twice changes nothing: the block is gone.
    expect(applyTaskDefaults(resolved)).toEqual(resolved);
  });

  test("the composed form keeps the merged block, writes Mixin defaults into Mixin Tasks, and applies to the same effective Tasks as Mock Preview", async () => {
    const composed = await library.composeTemplate(child, join(dir, "child.yaml"));

    // Merged block: child wins single values, tags combine, custom fields combine with child winning per key.
    expect(composed.taskDefaults).toEqual({
      tags: ["child", "team", "shared"],
      assignTo: "@ParentAssignee",
      priority: 2,
      activity: "Development",
      customFields: {
        "Custom.Tier": "Gold",
        "Custom.Origin": "child",
        "Custom.Release": "{{ parent.customFields['Custom.Release'] }}",
      },
    });
    // The Mixin's block is not carried; its values are in its own Tasks.
    const scan = composed.tasks.find((task) => task.id === "scan");
    expect(scan).toMatchObject({ activity: "Testing", tags: ["security"] });
    expect(composed.tasks.find((task) => task.id === "replaced")?.tags).toBeUndefined();

    const preview = await runPreview(composed, parent);
    const effective = applyTaskDefaults(composed).tasks;
    const viaPreview = await runPreview({ ...applyTaskDefaults(composed), tasks: effective }, parent);
    expect(viaPreview.tasks).toEqual(preview.tasks);
  });
});

describe("Online Validation of a Mixin's Task Defaults, from a loaded Template", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "atomize-mixin-verify-"));
    await writeFile(
      join(dir, "base.yaml"),
      ['version: "1.0"', "name: Base", 'filter: { workItemTypes: ["User Story"] }', "mixins: [./deep.mixin.yaml]", "tasks:", "  - { id: a, title: A, estimationPercent: 100 }", ""].join("\n"),
    );
    await writeFile(
      join(dir, "sec.mixin.yaml"),
      ["name: Sec", "taskDefaults:", "  customFields: { Custom.Nope: x }", "tasks:", "  - { id: scan, title: Scan, estimationPercent: 10 }", ""].join("\n"),
    );
    await writeFile(
      join(dir, "deep.mixin.yaml"),
      ["name: Deep", "taskDefaults:", "  customFields: { Custom.Deep: x }", "tasks:", "  - { id: deep, title: Deep, estimationPercent: 10 }", ""].join("\n"),
    );
    await writeFile(
      join(dir, "child.yaml"),
      ['version: "1.0"', "name: Child", "extends: ./base.yaml", "mixins: [./sec.mixin.yaml]", "tasks:", "  - { id: own, title: Own, estimationPercent: 10 }", ""].join("\n"),
    );
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  test("the loaded Template carries its Mixins' Task Defaults, so unknown fields are reported at each Mixin's block path", async () => {
    const { template, meta } = await new TemplateLibrary().loadSource(join(dir, "child.yaml"));
    const field = { referenceName: "Custom.Deep", name: "Deep", type: "string" as const, isCustom: true, isReadOnly: false, isMultiline: false, isPicklist: false };

    const result = await verifyTemplate(template, {
      project: {
        mode: "online",
        platform: { getFieldSchemas: async () => [field], listSavedQueries: async () => [], getEstimationDefaults: () => MOCK_ESTIMATION_DEFAULTS },
        mixins: meta.mixins,
      },
    });

    expect(meta.mixins.map((mixin) => mixin.ref)).toEqual(["./deep.mixin.yaml", "./sec.mixin.yaml"]);
    expect(result.project?.errors.map((error) => error.path)).toContain('mixins["./sec.mixin.yaml"].taskDefaults.customFields["Custom.Nope"]');
    expect(result.project?.errors.map((error) => error.path)).not.toContain('mixins["./deep.mixin.yaml"].taskDefaults.customFields["Custom.Deep"]');
    expect(result.requirements.needsOnlineVerification).toBe(true);
  });
});
