import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyTaskDefaults } from "../../src/templates/task-defaults";
import { runPreview } from "../../src/templates/template-inspector";
import { TemplateLibrary } from "../../src/templates/template-library";

const story = JSON.stringify({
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
    return runPreview(composed, story);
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
      customFields: { "Custom.Origin": "child", "Custom.Release": "{{ story.customFields['Custom.Release'] }}" },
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
        "Custom.Release": "{{ story.customFields['Custom.Release'] }}",
      },
    });
    // The Mixin's block is not carried; its values are in its own Tasks.
    const scan = composed.tasks.find((task) => task.id === "scan");
    expect(scan).toMatchObject({ activity: "Testing", tags: ["security"] });
    expect(composed.tasks.find((task) => task.id === "replaced")?.tags).toBeUndefined();

    const preview = await runPreview(composed, story);
    const effective = applyTaskDefaults(composed).tasks;
    const viaPreview = await runPreview({ ...applyTaskDefaults(composed), tasks: effective }, story);
    expect(viaPreview.tasks).toEqual(preview.tasks);
  });
});
