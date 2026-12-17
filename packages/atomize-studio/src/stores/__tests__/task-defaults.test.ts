import { diffTemplates, type TaskTemplate } from "@sppg2001/atomize-schema";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { sectionFilledCount, sectionStatus } from "../../components/section-status";
import { parseAIDraftResponse } from "../../starting-paths/ai-draft";
import { createAuthoringStore, inheritedCustomFields } from "../sections";

const template: TaskTemplate = {
  version: "1.0",
  name: "Defaults",
  filter: { workItemTypes: ["User Story"], excludeIfHasTasks: true },
  taskDefaults: {
    tags: ["team-a"],
    assignTo: "@ParentAssignee",
    priority: 2,
    activity: "Development",
    customFields: { "Custom.ClientTier": "Enterprise" },
  },
  tasks: [{ id: "analysis", title: "Analysis", estimationPercent: 100 }],
};

function loaded(value: TaskTemplate = template) {
  const store = createAuthoringStore();
  store.loadTemplate(value);
  return store;
}

describe("Task Defaults section", () => {
  it("edits all five fields and writes the block once, never into the Tasks", () => {
    const store = loaded({ ...template, taskDefaults: undefined });
    const defaults = store["task-defaults"];
    defaults.set("tags", ["team-a"]);
    defaults.set("assignTo", "@ParentAssignee");
    defaults.set("priority", "2");
    defaults.set("activity", "Development");
    defaults.setCustomFields({ "Custom.ClientTier": "Enterprise" });

    const saved = parse(store.serialise()) as TaskTemplate;
    expect(saved.taskDefaults).toEqual(template.taskDefaults);
    expect(saved.tasks[0]).toEqual({ id: "analysis", title: "Analysis", estimationPercent: 100 });
  });

  it("round-trips a loaded block", () => {
    expect((parse(loaded().serialise()) as TaskTemplate).taskDefaults).toEqual(template.taskDefaults);
  });

  it("omits the block when every field is empty", () => {
    const store = loaded();
    const defaults = store["task-defaults"];
    defaults.set("tags", []);
    defaults.set("assignTo", "");
    defaults.set("priority", "");
    defaults.set("activity", "");
    defaults.setCustomFields(undefined);
    expect("taskDefaults" in (parse(store.serialise()) as object)).toBe(false);
  });

  it("flags a priority that is not a number and an invalid custom field reference", () => {
    const store = loaded();
    store["task-defaults"].set("priority", "high");
    store["task-defaults"].setCustomFields({ NotAReference: "x" });
    store["task-defaults"].validate();
    expect(store["task-defaults"].errors.priority).toBeDefined();
    expect(store["task-defaults"].errors.customFields).toContain("NotAReference");
    expect(store["task-defaults"].isValid()).toBe(false);
    expect(sectionStatus(store, "task-defaults")).toBe("warn");
  });

  it("counts the filled fields, custom fields included", () => {
    expect(sectionFilledCount(loaded(), "task-defaults")).toBe(5);
  });

  it("shows the block's problems in Review instead of dropping them", () => {
    const store = loaded();
    store["task-defaults"].set("priority", "high");
    const preview = store.previewYaml();
    expect(preview.ok).toBe(false);
  });

  it("keeps an AI draft's invalid block for editing", () => {
    const draft = parseAIDraftResponse({
      template: { version: "1.0", name: "Draft", filter: {}, tasks: [{ title: "T" }], taskDefaults: { tags: "team-a", priority: "high", customFields: { Bad: "x" } } },
    });
    const store = createAuthoringStore();
    store.loadTemplate(draft);
    const defaults = store["task-defaults"];
    expect(defaults.fields.tags).toEqual(["team-a"]);
    expect(defaults.fields.priority).toBe("high");
    expect(defaults.fields.customFields).toEqual({ Bad: "x" });
    expect(defaults.isValid()).toBe(false);
  });

  it("includes the block in Template Diff", () => {
    const store = loaded();
    store["task-defaults"].set("assignTo", "@Me");
    const diff = diffTemplates({ ...template, formatVersion: "1.0" }, store.toTemplate());
    expect(diff.fieldChanges).toEqual([{ path: ["taskDefaults", "assignTo"], before: "@ParentAssignee", after: "@Me" }]);
  });

  it("exposes the block as placeholders for Tasks without writing it into them", () => {
    const store = loaded();
    expect(store["task-defaults"].inherited()).toEqual({
      tags: ["team-a"],
      assignTo: "@ParentAssignee",
      priority: "2",
      activity: "Development",
      customFields: { "Custom.ClientTier": "Enterprise" },
    });
    expect(parse(store.serialise()).tasks[0]).toEqual({ id: "analysis", title: "Analysis", estimationPercent: 100 });
  });

  it("brings a placeholder back when the Task's own value is cleared", () => {
    const store = loaded();
    store.tasks.set("items", 0, "advanced", "assignTo", "@Me");
    expect((parse(store.serialise()) as TaskTemplate).tasks[0]?.assignTo).toBe("@Me");
    store.tasks.set("items", 0, "advanced", "assignTo", undefined);
    expect("assignTo" in ((parse(store.serialise()) as TaskTemplate).tasks[0] as object)).toBe(false);
    expect(store["task-defaults"].inherited().assignTo).toBe("@ParentAssignee");
  });

  it("only offers custom fields the Task has not set as placeholders", () => {
    expect(inheritedCustomFields({ "Custom.A": 1, "Custom.B": 2 }, { "Custom.B": 3 })).toEqual({ "Custom.A": 1 });
  });
});

describe("Saving through the Template Document", () => {
  const source = [
    "# Team template",
    "version: '1.0'",
    "name: Defaults",
    "filter:",
    "  workItemTypes: [User Story]",
    "  excludeIfHasTasks: true",
    "taskDefaults:",
    "  tags: [team-a]",
    "tasks:",
    "  # the analysis task",
    "  - id: analysis",
    "    title: Analysis",
    "    estimationPercent: 100",
    "",
  ].join("\n");

  it("keeps comments elsewhere in the file when Task Defaults are edited", () => {
    const store = createAuthoringStore();
    store.loadTemplate(parse(source) as TaskTemplate, source);
    store["task-defaults"].set("priority", "2");

    const saved = store.serialise();
    expect(saved).toContain("# Team template");
    expect(saved).toContain("# the analysis task");
    expect((parse(saved) as TaskTemplate).taskDefaults).toEqual({ tags: ["team-a"], priority: 2 });
  });

  it("keeps an anchor and its alias when Task Defaults are edited", () => {
    const anchored = source.replace("tags: [team-a]", "tags: &shared [team-a]").replace("    estimationPercent: 100", "    estimationPercent: 100\n    tags: *shared");
    const store = createAuthoringStore();
    store.loadTemplate(parse(anchored) as TaskTemplate, anchored);
    store["task-defaults"].set("priority", "2");

    const saved = store.serialise();
    expect(saved).toContain("&shared");
    expect(saved).toContain("*shared");
  });
});
