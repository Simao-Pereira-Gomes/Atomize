import { beforeEach, describe, expect, mock, test } from "bun:test";

// Every prompt answers from one ordered script, so each test reads as the wizard conversation.
let answers: unknown[] = [];
const prompts: Array<{ message?: string; initialValue?: unknown; options?: Array<{ label: string; value: unknown }>; validate?: (v: string) => string | undefined }> = [];
const next = mock(async (prompt?: unknown) => {
  prompts.push(prompt as (typeof prompts)[number]);
  if (answers.length === 0) throw new Error("The wizard asked more questions than the script answers");
  return answers.shift();
});

mock.module("@clack/prompts", () => ({
  isTTY: () => true,
  isCI: () => false,
  isCancel: () => false,
  cancel: mock(),
  confirm: next,
  select: next,
  text: next,
  multiselect: next,
  autocomplete: next,
}));

import type { ADoFieldSchema } from "@sppg2001/atomize-core/platforms/interfaces/field-schema.interface";
import { buildTaskDefinition } from "@/cli/commands/template/task-configuration";
import { configureTaskDefaults } from "@/cli/commands/template/task-defaults-wizard";

beforeEach(() => {
  answers = [];
  prompts.length = 0;
});

const tierField: ADoFieldSchema = {
  referenceName: "Custom.ClientTier",
  name: "Client Tier",
  type: "string",
  isCustom: true,
  isReadOnly: false,
  isMultiline: false,
  isPicklist: false,
};

describe("configureTaskDefaults", () => {
  test("declining writes no block", async () => {
    answers = [false];
    expect(await configureTaskDefaults([], [])).toBeUndefined();
    expect(answers).toEqual([]);
  });

  test("choosing no attribute writes no block", async () => {
    answers = [true, []];
    expect(await configureTaskDefaults([], [])).toBeUndefined();
  });

  test("collects tags, assignee, priority and activity once", async () => {
    answers = [
      true, // add Task Defaults?
      ["tags", "assignTo", "priority", "activity"],
      "team-payments, backend", // tags
      "@Me", // assign to
      "2", // priority
      "Development", // activity (free text: no picklist)
    ];
    expect(await configureTaskDefaults([], [])).toEqual({
      tags: ["team-payments", "backend"],
      assignTo: "@Me",
      priority: 2,
      activity: "Development",
    });
    expect(answers).toEqual([]);
  });

  test("a custom assignee is asked for an email", async () => {
    answers = [true, ["assignTo"], "custom", "lead@company.com"];
    expect(await configureTaskDefaults([], [])).toEqual({ assignTo: "lead@company.com" });
  });

  test("collects custom fields by reference name", async () => {
    answers = [
      true,
      ["customFields"],
      true, // add custom fields?
      "Custom.ClientTier", // pick field
      "Enterprise", // value
      false, // add another?
    ];
    expect(await configureTaskDefaults([tierField], [])).toEqual({
      customFields: { "Custom.ClientTier": "Enterprise" },
    });
    expect(prompts.some((p) => /this task/i.test(p.message ?? ""))).toBe(false);
  });

  test("priority uses the same validator as a Task's priority", async () => {
    answers = [true, ["priority"], "3"];
    await configureTaskDefaults([], []);
    const validate = prompts.find((p) => /^Default priority/.test(p.message ?? "") && !!p.validate)?.validate;
    expect(validate?.("5")).toBeDefined();
    expect(validate?.("2")).toBeUndefined();
  });

  test("editing pre-selects the attributes already declared and keeps untouched ones", async () => {
    const existing = { tags: ["a"], priority: 1, activity: "Testing" };
    answers = [
      true,
      ["tags", "priority", "activity"], // unchanged selection
      "a, b", // tags
      "1", // priority
      "Testing", // activity
    ];
    const result = await configureTaskDefaults([], [], existing);
    expect(result).toEqual({ tags: ["a", "b"], priority: 1, activity: "Testing" });
    expect(prompts[0]?.initialValue).toBe(true);
    expect((prompts[1] as { initialValues?: unknown }).initialValues).toEqual(["tags", "priority", "activity"]);
    expect(prompts[2]?.initialValue).toBe("a");
  });

  test("deselecting an existing attribute drops it", async () => {
    answers = [true, ["tags"], "a"];
    expect(await configureTaskDefaults([], [], { tags: ["a"], priority: 1 })).toEqual({ tags: ["a"] });
  });

  test("declining on edit removes the block", async () => {
    answers = [false];
    expect(await configureTaskDefaults([], [], { tags: ["a"] })).toBeUndefined();
  });
});

describe("a Task does not re-ask what Task Defaults supply", () => {
  test("offers the default assignee and leaves the Task unset when kept", async () => {
    answers = [
      "", "Build", "", "100", false, // id, title, description, percent, conditional percents
      "__task_default__", // assign to: keep the default
      "", // activity (free text)
      false, // tags
      "1", "", false, "", // repeat, depends, condition, priority
      false, // custom fields
    ];
    const task = await buildTaskDefinition(true, true, [], [], undefined, { assignTo: "@Me" });
    expect(task.assignTo).toBeUndefined();
    const assignPrompt = prompts.find((p) => p.message === "Assign to:");
    expect(assignPrompt?.options?.[0]?.label).toContain("@Me");
  });

  test("does not write an activity identical to the default", async () => {
    answers = [
      "", "Build", "", "100", false,
      "@ParentAssignee",
      "Development", // same as default
      false,
      "1", "", false, "",
      false,
    ];
    const task = await buildTaskDefinition(true, true, [], [], undefined, { activity: "Development" });
    expect(task.activity).toBeUndefined();
  });
});
