import { describe, expect, test } from "bun:test";
import {
  buildSystemPrompt,
  buildUserPrompt,
  parseAndValidate,
} from "@sppg2001/atomize-core/services/template/llm-template-generator";

// ─── buildSystemPrompt ────────────────────────────────────────────────────────

describe("buildSystemPrompt", () => {
  test("includes schema key terms", () => {
    const prompt = buildSystemPrompt();
    expect(prompt).toContain("estimationPercent");
    expect(prompt).toContain("workItemTypes");
    expect(prompt).toContain("filter");
    expect(prompt).toContain("tasks");
  });

  test("includes operator list", () => {
    const prompt = buildSystemPrompt();
    expect(prompt).toContain("equals");
    expect(prompt).toContain("not-equals");
    expect(prompt).toContain("contains");
  });

  test("keeps an allocation the user gives above 100, and only makes its own split sum to 100", () => {
    const prompt = buildSystemPrompt();
    expect(prompt).toContain("even when they add up to more than 100");
    expect(prompt).toContain("unless the user explicitly asks");
    expect(prompt).toContain("sum to exactly 100");
  });

  test("adds dependsOn only when the description or Reference Documents ask for an order", () => {
    const prompt = buildSystemPrompt();
    expect(prompt).toContain("DEPENDENCIES: leave dependsOn out by default");
    expect(prompt).toContain("ask for an order between tasks");
  });

  test("documents every standard condition field Studio's condition editor supports", () => {
    const prompt = buildSystemPrompt();
    for (const field of ["tags", "title", "state", "estimation", "priority", "description", "assignedTo", "type", "areaPath", "iteration"]) {
      expect(prompt).toContain(field);
    }
  });

  test("never suggests a capitalized standard field name, which silently never matches at runtime", () => {
    const prompt = buildSystemPrompt();
    expect(prompt).not.toContain('"Priority"');
    expect(prompt).not.toContain('"State"');
    expect(prompt).not.toContain('"AssignedTo"');
  });

  test("includes at least one example template", () => {
    const prompt = buildSystemPrompt();
    expect(prompt).toContain("Example 1");
    expect(prompt).toContain("estimationPercent:");
  });

  test("instructs no markdown fences in output", () => {
    const prompt = buildSystemPrompt();
    expect(prompt).toContain("No prose");
    expect(prompt).toContain("no markdown fences");
  });
});

// ─── buildUserPrompt ──────────────────────────────────────────────────────────

describe("buildSystemPrompt estimation configuration", () => {
  test("documents the configurable estimation keys", () => {
    const prompt = buildSystemPrompt();
    for (const key of [
      "taskType:",
      "minimumTaskEstimate:",
      "source:",
      "conversion:",
      "factor:",
      "table:",
      "multipliers:",
      "targetFields:",
      "ifParentHasNoEstimation:",
      "defaultParentEstimation:",
    ]) {
      expect(prompt).toContain(key);
    }
  });

  test("no longer mentions the deprecated minimumTaskPoints", () => {
    expect(buildSystemPrompt()).not.toContain("minimumTaskPoints");
  });

  test("tells the model to use grounded field names and categorical operators", () => {
    const prompt = buildSystemPrompt();
    expect(prompt).toContain("ESTIMATION FIELDS");
    expect(prompt).toContain("never invent them");
    expect(prompt).toContain("never gt/lt/gte/lte");
  });

  test("points the model at the estimation grounding section", () => {
    expect(buildUserPrompt("t-shirt sized Parent Work Items", '{"estimation":{}}')).toContain('"estimation" section');
  });

  test("a draft using the new estimation keys passes Offline Validation", () => {
    const yaml = [
      'version: "1.0"',
      "name: T-shirt template",
      "filter:",
      '  workItemTypes: ["User Story"]',
      "tasks:",
      "  - title: Build",
      "    estimationPercent: 80",
      "  - title: Review",
      "    estimationPercent: 20",
      "estimation:",
      "  strategy: percentage",
      "  source: Custom.TShirtSize",
      "  conversion:",
      "    table: { S: 2, M: 4, L: 5, XL: 13 }",
      "    multipliers: true",
      "  ifParentHasNoEstimation: use-default",
      "  defaultParentEstimation: M",
      "  minimumTaskEstimate: 0.5",
    ].join("\n");
    expect(parseAndValidate(yaml)).toMatchObject({ ok: true });
  });
});

describe("buildSystemPrompt iteration default", () => {
  test("defaults new templates to the current iteration unless the user says otherwise", () => {
    const prompt = buildSystemPrompt();
    expect(prompt).toContain("ITERATION");
    expect(prompt).toContain('set filter.iterations: ["@CurrentIteration"] when drafting a new template');
    expect(prompt).toContain("only when the description or the reference documents explicitly say so");
  });

  test("its standalone examples filter on the current iteration", () => {
    const prompt = buildSystemPrompt();
    for (const example of ["Example 1", "Example 2", "Example 3", "Example 4", "Example 7"]) {
      const start = prompt.indexOf(example);
      const next = prompt.indexOf("Example ", start + example.length);
      expect(prompt.slice(start, next === -1 ? undefined : next)).toContain('iterations: ["@CurrentIteration"]');
    }
  });
});

describe("buildSystemPrompt repeated tasks", () => {
  test("documents repeat and validation.maxRepeat", () => {
    const prompt = buildSystemPrompt();
    expect(prompt).toContain("repeat: number");
    expect(prompt).toContain("maxRepeat: number");
  });

  test("states the repeat rules: no dependencies, the cap, and copies counting toward the total", () => {
    const prompt = buildSystemPrompt();
    expect(prompt).toContain("REPEATED TASKS");
    expect(prompt).toContain("NEVER combine repeat with dependsOn");
    expect(prompt).toContain("at most 20");
    expect(prompt).toContain("every copy counts");
  });

  test("its repeated-task example passes Offline Validation", () => {
    const prompt = buildSystemPrompt();
    const start = prompt.indexOf("Example 7");
    const yaml = prompt.slice(prompt.indexOf("\n", start) + 1, prompt.indexOf("Example 8")).replace(/\\\$/g, "$");
    expect(parseAndValidate(yaml)).toMatchObject({ ok: true, template: { tasks: expect.arrayContaining([expect.objectContaining({ repeat: 4 })]) } });
  });

  test("a draft combining repeat with dependsOn fails, so the retry loop asks for a fix", () => {
    const yaml = [
      'version: "1.0"',
      "name: Reviews",
      "filter:",
      '  workItemTypes: ["User Story"]',
      "tasks:",
      "  - id: build",
      "    title: Build",
      "    estimationPercent: 60",
      "  - id: review",
      "    title: Review",
      "    estimationPercent: 10",
      "    repeat: 4",
      "    dependsOn: [build]",
    ].join("\n");
    const result = parseAndValidate(yaml);
    expect(result.ok).toBe(false);
    expect(result.ok ? [] : result.errors.join("\n")).toContain("repeated task cannot have dependsOn");
  });
});

describe("buildUserPrompt", () => {
  test("wraps description in plain form on first attempt", () => {
    const prompt = buildUserPrompt("backend API Parent Work Items");
    expect(prompt).toContain("backend API Parent Work Items");
    expect(prompt).not.toContain("Previous attempt");
  });

  test("appends Project Grounding and tells the model to use only its names", () => {
    const prompt = buildUserPrompt("feature template", '{"workItemTypes":["Product Backlog Item"]}');
    expect(prompt).toContain("Project metadata from the user's Azure DevOps project");
    expect(prompt).toContain("Product Backlog Item");
    expect(prompt).toContain("use only ones that appear in this metadata");
  });

  test("does not include a Project Grounding section when there is none", () => {
    const prompt = buildUserPrompt("feature template", null);
    expect(prompt).not.toContain("Project metadata");
  });

  test("appends error correction context on retry", () => {
    const prompt = buildUserPrompt("feature template", null, [
      "tasks.estimationPercent: must sum to 100",
    ]);
    expect(prompt).toContain("Previous attempt failed validation");
    expect(prompt).toContain("must sum to 100");
  });

  test("lists all errors as bullet points on retry", () => {
    const errors = ["error one", "error two", "error three"];
    const prompt = buildUserPrompt("desc", null, errors);
    for (const e of errors) {
      expect(prompt).toContain(`- ${e}`);
    }
  });
});

// ─── parseAndValidate ─────────────────────────────────────────────────────────

const VALID_YAML = `version: "1.0"
name: "Test Template"
filter:
  workItemTypes: ["User Story"]
  states: ["Active"]
  excludeIfHasTasks: true
tasks:
  - title: "Task One"
    estimationPercent: 60
  - title: "Task Two"
    estimationPercent: 40
`;

const INVALID_YAML = `this: is: not: valid: yaml: {{{{`;

const VALID_YAML_WITH_FENCES = `\`\`\`yaml\n${VALID_YAML}\`\`\``;

describe("parseAndValidate", () => {
  test("returns ok:true for valid template YAML", () => {
    const result = parseAndValidate(VALID_YAML);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.template.name).toBe("Test Template");
    }
  });

  test("strips markdown fences before parsing", () => {
    const result = parseAndValidate(VALID_YAML_WITH_FENCES);
    expect(result.ok).toBe(true);
  });

  test("returns ok:false with YAML error for invalid YAML", () => {
    const result = parseAndValidate(INVALID_YAML);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors[0]).toMatch(/not valid YAML/i);
    }
  });

  test("returns ok:false with validation errors for schema-violating YAML", () => {
    const missingName = `version: "1.0"\nfilter:\n  workItemTypes: ["User Story"]\ntasks:\n  - title: "T"\n    estimationPercent: 100\n`;
    const result = parseAndValidate(missingName);
    // name is required — should fail validation
    expect(result.ok).toBe(false);
  });

  test("returns ok:false for template missing required name field", () => {
    const missingRequired = `version: "1.0"
filter:
  workItemTypes: ["User Story"]
tasks:
  - title: "Task One"
    estimationPercent: 100
`;
    const result = parseAndValidate(missingRequired);
    expect(result.ok).toBe(false);
  });
});

describe("buildSystemPrompt and Task Defaults", () => {
  test("describes taskDefaults and prefers it when a value repeats across most Tasks", () => {
    const prompt = buildSystemPrompt();
    expect(prompt).toContain("taskDefaults:");
    expect(prompt).toMatch(/repeats? across (most|all) tasks/i);
  });

  test("its Task Defaults example passes Offline Validation", () => {
    const prompt = buildSystemPrompt();
    const yaml = prompt.slice(prompt.indexOf("\n", prompt.indexOf("Example 8")) + 1);
    expect(parseAndValidate(yaml)).toMatchObject({ ok: true, template: { taskDefaults: { priority: 2 } } });
  });

  test("an example declares taskDefaults once instead of repeating the value on each Task", () => {
    const example = buildSystemPrompt().split("EXAMPLES:")[1] ?? "";
    expect(example).toContain("taskDefaults:");
  });
});
