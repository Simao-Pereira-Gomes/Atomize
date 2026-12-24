import { describe, expect, test } from "bun:test";
import {
  EstimationConfigSchema,
  ExtendingTaskTemplateSchema,
  FilterCriteriaSchema,
  TaskDefinitionSchema,
  TaskTemplateSchema,
  ValidationConfigSchema,
} from "@sppg2001/atomize-core/templates/schema";

describe("Schema Validation", () => {
  describe("FilterCriteriaSchema", () => {
    test("should accept valid filter criteria", () => {
      const filter = {
        workItemTypes: ["User Story"],
        states: ["New", "Active"],
        tags: {
          include: ["backend"],
          exclude: ["deprecated"],
        },
      };

      const result = FilterCriteriaSchema.safeParse(filter);
      expect(result.success).toBe(true);
    });

    test("should accept minimal filter criteria", () => {
      const filter = {};

      const result = FilterCriteriaSchema.safeParse(filter);
      expect(result.success).toBe(true);
    });

    test("should accept valid email in assignedTo", () => {
      const filter = {
        assignedTo: ["john@example.com", "jane@example.com"],
      };

      const result = FilterCriteriaSchema.safeParse(filter);
      expect(result.success).toBe(true);
    });

    test("should accept @Me in assignedTo", () => {
      const filter = {
        assignedTo: ["@Me"],
      };

      const result = FilterCriteriaSchema.safeParse(filter);
      expect(result.success).toBe(true);
    });

    test("should accept both email and @Me in assignedTo", () => {
      const filter = {
        assignedTo: ["@Me", "john@example.com"],
      };

      const result = FilterCriteriaSchema.safeParse(filter);
      expect(result.success).toBe(true);
    });

    test("should reject invalid email in assignedTo", () => {
      const filter = {
        assignedTo: ["not-an-email"],
      };

      const result = FilterCriteriaSchema.safeParse(filter);
      expect(result.success).toBe(false);
    });

    test("should reject invalid macro in assignedTo", () => {
      const filter = {
        assignedTo: ["@Unknown"],
      };

      const result = FilterCriteriaSchema.safeParse(filter);
      expect(result.success).toBe(false);
    });

    test("should accept @CurrentIteration as a valid iterations value", () => {
      const filter = {
        iterations: ["@CurrentIteration"],
      };

      const result = FilterCriteriaSchema.safeParse(filter);
      expect(result.success).toBe(true);
    });

    test("should accept mixed @CurrentIteration and real iteration paths", () => {
      const filter = {
        iterations: ["@CurrentIteration", "MyProject\\Sprint 1"],
      };

      const result = FilterCriteriaSchema.safeParse(filter);
      expect(result.success).toBe(true);
    });

    test("should accept @TeamAreas as a valid areaPaths value", () => {
      const result = FilterCriteriaSchema.safeParse({
        areaPaths: ["@TeamAreas"],
      });
      expect(result.success).toBe(true);
    });

    test("should accept mixed @TeamAreas and real area paths", () => {
      const result = FilterCriteriaSchema.safeParse({
        areaPaths: ["@TeamAreas", "MyProject\\Backend"],
      });
      expect(result.success).toBe(true);
    });

    test("should accept @Today macro in changedAfter", () => {
      const result = FilterCriteriaSchema.safeParse({ changedAfter: "@Today" });
      expect(result.success).toBe(true);
    });

    test("should accept @Today offset in changedAfter", () => {
      const result = FilterCriteriaSchema.safeParse({
        changedAfter: "@Today-7",
      });
      expect(result.success).toBe(true);
    });

    test("should accept literal date in createdAfter", () => {
      const result = FilterCriteriaSchema.safeParse({
        createdAfter: "2026-01-01",
      });
      expect(result.success).toBe(true);
    });

    test("should reject WIQL-injected changedAfter", () => {
      const result = FilterCriteriaSchema.safeParse({
        changedAfter: "2026-01-01' OR [System.State] <> ''",
      });
      expect(result.success).toBe(false);
    });

    test("should reject WIQL-injected createdAfter", () => {
      const result = FilterCriteriaSchema.safeParse({
        createdAfter: "2026-06-01' OR 1=1--",
      });
      expect(result.success).toBe(false);
    });

    test("should reject arbitrary strings in changedAfter", () => {
      const result = FilterCriteriaSchema.safeParse({
        changedAfter: "last week",
      });
      expect(result.success).toBe(false);
    });

    test("should accept all approved date macros in changedAfter", () => {
      for (const macro of [
        "@Today",
        "@StartOfDay",
        "@StartOfMonth",
        "@StartOfWeek",
        "@StartOfYear",
        "@Today-7",
        "@StartOfMonth + 1",
      ]) {
        const result = FilterCriteriaSchema.safeParse({ changedAfter: macro });
        expect(result.success, `Expected ${macro} to be accepted`).toBe(true);
      }
    });

    test("should accept statesExclude", () => {
      const result = FilterCriteriaSchema.safeParse({
        statesExclude: ["Closed", "Removed"],
      });
      expect(result.success).toBe(true);
    });

    test("should accept statesWereEver", () => {
      const result = FilterCriteriaSchema.safeParse({
        statesWereEver: ["Active", "In Progress"],
      });
      expect(result.success).toBe(true);
    });

    test("should accept areaPathsUnder", () => {
      const result = FilterCriteriaSchema.safeParse({
        areaPathsUnder: ["MyProject\\TeamA"],
      });
      expect(result.success).toBe(true);
    });

    test("should accept iterationsUnder", () => {
      const result = FilterCriteriaSchema.safeParse({
        iterationsUnder: ["MyProject\\Release 1"],
      });
      expect(result.success).toBe(true);
    });

    test("should accept all new filter fields combined", () => {
      const result = FilterCriteriaSchema.safeParse({
        statesExclude: ["Closed"],
        statesWereEver: ["Active"],
        areaPathsUnder: ["MyProject\\Backend"],
        iterationsUnder: ["MyProject\\Release 1"],
      });
      expect(result.success).toBe(true);
    });

    test("should accept optional team override", () => {
      const result = FilterCriteriaSchema.safeParse({
        states: ["Active"],
        team: "Frontend Team",
      });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.team).toBe("Frontend Team");
      }
    });

    test("should allow filter without team (team is optional)", () => {
      const result = FilterCriteriaSchema.safeParse({ states: ["Active"] });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.team).toBeUndefined();
      }
    });

    test("should accept savedQuery with id", () => {
      const result = FilterCriteriaSchema.safeParse({
        savedQuery: { id: "a1b2c3d4-e5f6-47b8-8901-234567890123" },
      });
      expect(result.success).toBe(true);
    });

    test("should accept savedQuery with path", () => {
      const result = FilterCriteriaSchema.safeParse({
        savedQuery: { path: "Shared Queries/Sprint Active Work Items" },
      });
      expect(result.success).toBe(true);
    });

    test("should reject savedQuery with neither id nor path", () => {
      const result = FilterCriteriaSchema.safeParse({
        savedQuery: {},
      });
      expect(result.success).toBe(false);
    });

    test("should reject savedQuery with both id and path", () => {
      const result = FilterCriteriaSchema.safeParse({
        savedQuery: {
          id: "a1b2c3d4-e5f6-47b8-8901-234567890123",
          path: "Shared Queries/Sprint Active Work Items",
        },
      });
      expect(result.success).toBe(false);
    });

    test("should reject savedQuery with non-UUID id", () => {
      const result = FilterCriteriaSchema.safeParse({
        savedQuery: { id: "not-a-uuid" },
      });
      expect(result.success).toBe(false);
    });

    test("should reject savedQuery with empty path", () => {
      const result = FilterCriteriaSchema.safeParse({
        savedQuery: { path: "" },
      });
      expect(result.success).toBe(false);
    });
  });

  describe("TaskDefinitionSchema", () => {
    test("should accept valid task", () => {
      const task = {
        id: "task1",
        title: "My Task",
        description: "Task description",
        estimationPercent: 50,
        tags: ["dev"],
      };

      const result = TaskDefinitionSchema.safeParse(task);
      expect(result.success).toBe(true);
    });

    test("should require title", () => {
      const task = {
        estimationPercent: 50,
      };

      const result = TaskDefinitionSchema.safeParse(task);
      expect(result.success).toBe(false);
    });

    test("should reject empty title", () => {
      const task = {
        title: "",
        estimationPercent: 50,
      };

      const result = TaskDefinitionSchema.safeParse(task);
      expect(result.success).toBe(false);
    });

    test("should accept task with dependencies", () => {
      const task = {
        title: "Task 2",
        estimationPercent: 50,
        dependsOn: ["task1"],
      };

      const result = TaskDefinitionSchema.safeParse(task);
      expect(result.success).toBe(true);
    });

    test("should reject negative estimation", () => {
      const task = {
        title: "Task",
        estimationPercent: -10,
      };

      const result = TaskDefinitionSchema.safeParse(task);
      expect(result.success).toBe(false);
    });

    test("should reject estimation > 100", () => {
      const task = {
        title: "Task",
        estimationPercent: 150,
      };

      const result = TaskDefinitionSchema.safeParse(task);
      expect(result.success).toBe(false);
    });

    test("should accept acceptance criteria", () => {
      const task = {
        title: "Task",
        estimationPercent: 50,
        acceptanceCriteria: ["Criterion 1", "Criterion 2"],
        acceptanceCriteriaAsChecklist: true,
      };

      const result = TaskDefinitionSchema.safeParse(task);
      expect(result.success).toBe(true);
    });

    test("should accept structured condition (simple clause)", () => {
      const task = {
        title: "Task",
        estimationPercent: 50,
        condition: { field: "tags", operator: "contains", value: "security" },
      };

      const result = TaskDefinitionSchema.safeParse(task);
      expect(result.success).toBe(true);
    });

    test("should reject equals/not-equals against the multi-value tags field", () => {
      const equalsTask = {
        title: "Task",
        estimationPercent: 50,
        condition: { field: "tags", operator: "equals", value: "security" },
      };
      const notEqualsTask = {
        title: "Task",
        estimationPercent: 50,
        condition: { field: "tags", operator: "not-equals", value: "security" },
      };

      expect(TaskDefinitionSchema.safeParse(equalsTask).success).toBe(false);
      expect(TaskDefinitionSchema.safeParse(notEqualsTask).success).toBe(false);
    });

    test("should accept compound condition (all)", () => {
      const task = {
        title: "Task",
        estimationPercent: 50,
        condition: {
          all: [
            { field: "tags", operator: "contains", value: "backend" },
            { field: "estimation", operator: "gte", value: 5 },
          ],
        },
      };

      const result = TaskDefinitionSchema.safeParse(task);
      expect(result.success).toBe(true);
    });

    test("should accept customField condition", () => {
      const task = {
        title: "Task",
        estimationPercent: 50,
        condition: { customField: "Custom.ClientTier", operator: "equals", value: "Enterprise" },
      };

      const result = TaskDefinitionSchema.safeParse(task);
      expect(result.success).toBe(true);
    });

    test("should reject string condition", () => {
      const task = {
        title: "Task",
        estimationPercent: 50,
        condition: `\${parent.tags} CONTAINS "security"`,
      };

      const result = TaskDefinitionSchema.safeParse(task);
      expect(result.success).toBe(false);
    });

    test("should reject customField with invalid reference format", () => {
      const task = {
        title: "Task",
        estimationPercent: 50,
        condition: { customField: "invalidName", operator: "equals", value: "x" },
      };

      const result = TaskDefinitionSchema.safeParse(task);
      expect(result.success).toBe(false);
    });
  });

  describe("EstimationConfigSchema", () => {
    test("should accept a positive conversion factor", () => {
      expect(EstimationConfigSchema.safeParse({ conversion: { factor: 4 } }).success).toBe(true);
      expect(EstimationConfigSchema.safeParse({ conversion: { factor: 0.25 } }).success).toBe(true);
    });

    test("should reject a conversion factor of zero or less", () => {
      expect(EstimationConfigSchema.safeParse({ conversion: { factor: 0 } }).success).toBe(false);
      expect(EstimationConfigSchema.safeParse({ conversion: { factor: -2 } }).success).toBe(false);
    });

    test("should accept targetFields and reject an empty list", () => {
      expect(EstimationConfigSchema.safeParse({ targetFields: ["Custom.Effort"] }).success).toBe(true);
      expect(EstimationConfigSchema.safeParse({ targetFields: [] }).success).toBe(false);
    });

    test("should accept a conversion table with string and numeric keys", () => {
      expect(EstimationConfigSchema.safeParse({ conversion: { table: { S: 2, M: 4, L: 5 } } }).success).toBe(true);
      expect(EstimationConfigSchema.safeParse({ conversion: { table: { 1: 2, 3: 8, "0.32L": 1.6 } } }).success).toBe(true);
    });

    test("should reject a conversion with both factor and table, or neither", () => {
      expect(EstimationConfigSchema.safeParse({ conversion: { factor: 4, table: { L: 5 } } }).success).toBe(false);
      expect(EstimationConfigSchema.safeParse({ conversion: {} }).success).toBe(false);
    });

    test("should reject negative table values and an empty table", () => {
      expect(EstimationConfigSchema.safeParse({ conversion: { table: { L: -1 } } }).success).toBe(false);
      expect(EstimationConfigSchema.safeParse({ conversion: { table: {} } }).success).toBe(false);
    });

    test("should accept a category defaultParentEstimation covered by the table", () => {
      const config = {
        ifParentHasNoEstimation: "use-default",
        defaultParentEstimation: "M",
        conversion: { table: { M: 4 } },
      };
      expect(EstimationConfigSchema.safeParse(config).success).toBe(true);
    });

    test("should reject a use-default defaultParentEstimation the conversion cannot translate", () => {
      const notInTable = EstimationConfigSchema.safeParse({
        ifParentHasNoEstimation: "use-default",
        defaultParentEstimation: "XXL",
        conversion: { table: { M: 4 } },
      });
      expect(notInTable.success).toBe(false);
      expect(notInTable.error?.issues[0]?.path).toEqual(["defaultParentEstimation"]);

      const categoryWithoutTable = EstimationConfigSchema.safeParse({
        ifParentHasNoEstimation: "use-default",
        defaultParentEstimation: "M",
      });
      expect(categoryWithoutTable.success).toBe(false);
    });

    test("should not check defaultParentEstimation coverage unless the policy is use-default", () => {
      const result = EstimationConfigSchema.safeParse({
        defaultParentEstimation: "XXL",
        conversion: { table: { M: 4 } },
      });
      expect(result.success).toBe(true);
    });

    test("should accept multipliers on a table with category keys", () => {
      expect(EstimationConfigSchema.safeParse({ conversion: { table: { L: 5, XL: 5 }, multipliers: true } }).success).toBe(true);
    });

    test("should reject multipliers without a table", () => {
      const result = EstimationConfigSchema.safeParse({ conversion: { factor: 4, multipliers: true } });
      expect(result.success).toBe(false);
      expect(result.error?.issues.some((i) => i.path.join(".") === "conversion.multipliers")).toBe(true);
    });

    test("should reject multipliers when every table key is numeric", () => {
      const result = EstimationConfigSchema.safeParse({ conversion: { table: { 5: 16, 25: 40 }, multipliers: true } });
      expect(result.success).toBe(false);
      expect(result.error?.issues[0]?.message).toContain("ambiguous");
    });

    test("should accept a multiplier defaultParentEstimation only when multipliers are on", () => {
      const config = (multipliers?: boolean) => ({
        ifParentHasNoEstimation: "use-default",
        defaultParentEstimation: "0.5L",
        conversion: { table: { L: 5 }, ...(multipliers === undefined ? {} : { multipliers }) },
      });
      expect(EstimationConfigSchema.safeParse(config(true)).success).toBe(true);
      expect(EstimationConfigSchema.safeParse(config()).success).toBe(false);
    });

    test("should reject unknown conversion keys", () => {
      expect(EstimationConfigSchema.safeParse({ conversion: { multiplier: 4 } }).success).toBe(false);
    });

    test("should accept valid config", () => {
      const config = {
        strategy: "percentage",
        rounding: "nearest",
        minimumTaskEstimate: 0.5,
      };

      const result = EstimationConfigSchema.safeParse(config);
      expect(result.success).toBe(true);
    });

    test("should still accept the deprecated minimumTaskPoints", () => {
      const result = EstimationConfigSchema.safeParse({ minimumTaskPoints: 0.5 });
      expect(result.success).toBe(true);
    });

    test("should use default strategy", () => {
      const config = {};

      const result = EstimationConfigSchema.safeParse(config);
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.strategy).toBe("percentage");
        expect(result.data.rounding).toBe("none");
      }
    });

    test("should accept all strategies", () => {
      const strategies = ["percentage"] as const;

      strategies.forEach((strategy) => {
        const config = { strategy };
        const result = EstimationConfigSchema.safeParse(config);
        expect(result.success).toBe(true);
      });
    });

    test("should reject invalid strategy", () => {
      const config = {
        strategy: "invalid",
      };

      const result = EstimationConfigSchema.safeParse(config);
      expect(result.success).toBe(false);
    });
  });

  describe("ValidationConfigSchema", () => {
    test("should accept valid config", () => {
      const config = {
        totalEstimationMustBe: 120,
        minTasks: 3,
        maxTasks: 10,
      };

      const result = ValidationConfigSchema.safeParse(config);
      expect(result.success).toBe(true);
    });

    test("accepts a positive whole maxRepeat and rejects anything else", () => {
      expect(ValidationConfigSchema.safeParse({ maxRepeat: 50 }).success).toBe(true);
      expect(ValidationConfigSchema.safeParse({ maxRepeat: 0 }).success).toBe(false);
      expect(ValidationConfigSchema.safeParse({ maxRepeat: 2.5 }).success).toBe(false);
    });

    test("should accept estimation range", () => {
      const config = {
        totalEstimationRange: {
          min: 110,
          max: 130,
        },
      };

      const result = ValidationConfigSchema.safeParse(config);
      expect(result.success).toBe(true);
    });

    test("should accept task estimation range", () => {
      const config = {
        taskEstimationRange: {
          min: 5,
          max: 40,
        },
      };

      const result = ValidationConfigSchema.safeParse(config);
      expect(result.success).toBe(true);
    });

    test("should accept required tasks", () => {
      const config = {
        requiredTasks: [{ title: "Code Review" }, { title: "Testing" }],
      };

      const result = ValidationConfigSchema.safeParse(config);
      expect(result.success).toBe(true);
    });
  });

  describe("TaskTemplateSchema", () => {
    test("should accept valid template", () => {
      const template = {
        version: "1.0",
        name: "Test Template",
        filter: {
          workItemTypes: ["User Story"],
        },
        tasks: [
          {
            title: "Task 1",
            estimationPercent: 100,
          },
        ],
      };

      const result = TaskTemplateSchema.safeParse(template);
      expect(result.success).toBe(true);
    });

    test("should require name", () => {
      const template = {
        version: "1.0",
        filter: {},
        tasks: [
          {
            title: "Task 1",
            estimationPercent: 100,
          },
        ],
      };

      const result = TaskTemplateSchema.safeParse(template);
      expect(result.success).toBe(false);
    });

    test("should require at least one task", () => {
      const template = {
        version: "1.0",
        name: "Test",
        filter: {},
        tasks: [],
      };

      const result = TaskTemplateSchema.safeParse(template);
      expect(result.success).toBe(false);
    });

    test("should accept complete template with all fields", () => {
      const template = {
        version: "1.0",
        name: "Complete Template",
        description: "A complete template",
        author: "Test Author",
        tags: ["test"],
        created: "2024-01-01",
        lastModified: "2024-01-02",

        filter: {
          workItemTypes: ["User Story"],
          states: ["New"],
        },

        tasks: [
          {
            id: "task1",
            title: "Task 1",
            estimationPercent: 50,
          },
          {
            id: "task2",
            title: "Task 2",
            estimationPercent: 50,
            dependsOn: ["task1"],
          },
        ],

        estimation: {
          strategy: "percentage",
          rounding: "nearest",
        },

        validation: {
          totalEstimationMustBe: 100,
          minTasks: 2,
        },

        metadata: {
          category: "Development",
          difficulty: "intermediate",
          notes: "Use for planned product work.",
        },

      };

      const result = TaskTemplateSchema.safeParse(template);
      expect(result.success).toBe(true);
    });

    test("leaves version and formatVersion unset when omitted (format 1.0, no revision)", () => {
      const template = {
        name: "Test",
        filter: {},
        tasks: [{ title: "Task", estimationPercent: 100 }],
      };

      const result = TaskTemplateSchema.safeParse(template);
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.version).toBeUndefined();
        expect(result.data.formatVersion).toBeUndefined();
      }
    });

    test("rejects an unquoted formatVersion, which YAML reads as a number", () => {
      const result = TaskTemplateSchema.safeParse({
        formatVersion: 1.0,
        name: "Test",
        filter: {},
        tasks: [{ title: "Task", estimationPercent: 100 }],
      });
      expect(result.success).toBe(false);
    });

    test("should accept extends field", () => {
      const template = {
        version: "1.0",
        name: "Extended Template",
        extends: "./base-template.yaml",
        filter: {},
        tasks: [{ title: "Task", estimationPercent: 100 }],
      };

      const result = TaskTemplateSchema.safeParse(template);
      expect(result.success).toBe(true);
    });

    test("should accept unresolved child template with inherited version and filter", () => {
      const template = {
        extends: "./base-template.yaml",
        name: "Child Template",
        description: "Extends base template with overrides",
        tags: ["child"],
        tasks: [
          {
            id: "design",
            title: `Custom Design: \${parent.title}`,
            description: "Overridden design task",
            estimationPercent: 15,
          },
          {
            id: "deploy",
            title: `Deploy: \${parent.title}`,
            description: "Deployment phase",
            estimationPercent: 5,
          },
        ],
      };

      const result = ExtendingTaskTemplateSchema.safeParse(template);
      expect(result.success).toBe(true);
    });

    test("should reject duplicate task ids", () => {
      const template = {
        version: "1.0",
        name: "Duplicate IDs",
        filter: {},
        tasks: [
          { id: "same-id", title: "First", estimationPercent: 50 },
          { id: "same-id", title: "Second", estimationPercent: 50 },
        ],
      };

      const result = TaskTemplateSchema.safeParse(template);

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.issues[0]?.message).toContain("Duplicate task id");
      }
    });

    test("should reject unknown top-level template fields", () => {
      const template = {
        version: "1.0",
        name: "Unknown Top Level",
        filter: {},
        tasks: [{ title: "Task", estimationPercent: 100 }],
        unexpected: true,
      };

      const result = TaskTemplateSchema.safeParse(template);

      expect(result.success).toBe(false);
    });

    test("should reject unknown task fields", () => {
      const template = {
        version: "1.0",
        name: "Unknown Task Field",
        filter: {},
        tasks: [
          {
            title: "Task",
            estimationPercent: 100,
            estimatePercent: 100,
          },
        ],
      };

      const result = TaskTemplateSchema.safeParse(template);

      expect(result.success).toBe(false);
    });

    describe("total estimation with conditional tasks", () => {
      // A task with `condition` only sometimes runs — its percent shouldn't be required to
      // always be there, and shouldn't be required to always be absent either. The template
      // is valid as long as totalEstimationMustBe is reachable somewhere between "no
      // conditional task fires" and "every conditional task fires".
      test("accepts a target reachable only when conditional tasks fire", () => {
        const template = {
          version: "1.0",
          name: "Multi-archetype",
          filter: {},
          tasks: [
            { title: "Always 1", estimationPercent: 10 },
            { title: "Always 2", estimationPercent: 10 },
            { title: "Always 3", estimationPercent: 10 },
            { title: "Always 4", estimationPercent: 10 },
            { title: "Always 5", estimationPercent: 10 },
            { title: "Always 6", estimationPercent: 10 },
            { title: "Always 7", estimationPercent: 10 },
            { title: "Always 8", estimationPercent: 10 },
            { title: "Only if large 1", estimationPercent: 10, condition: { field: "estimation", operator: "gt", value: 12 } },
            { title: "Only if large 2", estimationPercent: 10, condition: { field: "estimation", operator: "gt", value: 12 } },
          ],
          validation: { totalEstimationMustBe: 100 },
        };

        const result = TaskTemplateSchema.safeParse(template);
        expect(result.success).toBe(true);
      });

      test("rejects a target unreachable even with every conditional task firing", () => {
        const template = {
          version: "1.0",
          name: "Still broken",
          filter: {},
          tasks: [
            { title: "Always", estimationPercent: 50 },
            { title: "Conditional", estimationPercent: 10, condition: { field: "tags", operator: "contains", value: "x" } },
          ],
          validation: { totalEstimationMustBe: 100 },
        };

        const result = TaskTemplateSchema.safeParse(template);
        expect(result.success).toBe(false);
        if (!result.success) {
          const issue = result.error.issues.find((i) => i.path.join(".") === "tasks");
          expect(issue?.message).toContain("50%");
        }
      });

      test("accepts a totalEstimationRange overlapped by the reachable range", () => {
        const template = {
          version: "1.0",
          name: "Range with conditions",
          filter: {},
          tasks: [
            { title: "Always", estimationPercent: 80 },
            { title: "Conditional", estimationPercent: 30, condition: { field: "tags", operator: "contains", value: "x" } },
          ],
          validation: { totalEstimationRange: { min: 95, max: 105 } },
        };

        // Reachable range is [80, 110] — overlaps [95, 105], so this is achievable depending
        // on whether the conditional task's condition holds at generate time.
        const result = TaskTemplateSchema.safeParse(template);
        expect(result.success).toBe(true);
      });

      // estimationPercentCondition varies an always-present task's own percent rather than
      // gating its presence — the reachable range must account for that too.
      test("accounts for estimationPercentCondition overrides in the reachable range", () => {
        const template = {
          version: "1.0",
          name: "Conditional percentage",
          filter: {},
          tasks: [
            {
              title: "Variable",
              estimationPercent: 20,
              estimationPercentCondition: [
                { condition: { field: "priority", operator: "lte", value: 2 }, percent: 60 },
              ],
            },
            { title: "Rest", estimationPercent: 80 },
          ],
          validation: { totalEstimationMustBe: 100 },
        };

        // Base case sums to 100 already, so this must stay valid.
        expect(TaskTemplateSchema.safeParse(template).success).toBe(true);

        // Raising the "Rest" task so only the override (not the base) reaches 100 must also
        // validate, since the override is a reachable outcome for "Variable".
        const overrideReachesTarget = {
          ...template,
          tasks: [template.tasks[0], { title: "Rest", estimationPercent: 40 }],
        };
        expect(TaskTemplateSchema.safeParse(overrideReachesTarget).success).toBe(true);
      });
    });

    describe("repeat", () => {
      const templateWith = (tasks: unknown[]) => ({
        version: "1.0",
        name: "Repeat",
        filter: {},
        tasks,
      });

      const issueCodes = (template: unknown): unknown[] => {
        const result = TaskTemplateSchema.safeParse(template);
        return result.success
          ? []
          : result.error.issues.map((issue) => (issue as { params?: { code?: unknown } }).params?.code);
      };

      test("accepts a repeated task", () => {
        const result = TaskTemplateSchema.safeParse(
          templateWith([{ title: "Review", estimationPercent: 10, repeat: 3 }]),
        );
        expect(result.success).toBe(true);
      });

      test("rejects a repeat below 1 or a fractional repeat", () => {
        expect(TaskTemplateSchema.safeParse(templateWith([{ title: "Review", repeat: 0 }])).success).toBe(false);
        expect(TaskTemplateSchema.safeParse(templateWith([{ title: "Review", repeat: 1.5 }])).success).toBe(false);
      });

      test("accepts repeat at the default cap of 20", () => {
        expect(issueCodes(templateWith([{ title: "Review", repeat: 20 }]))).toEqual([]);
      });

      test("rejects repeat above the default cap of 20", () => {
        expect(issueCodes(templateWith([{ title: "Review", repeat: 21 }]))).toEqual(["REPEAT_EXCEEDS_MAX"]);
      });

      test("the cap error names the effective cap and how to raise it", () => {
        const result = TaskTemplateSchema.safeParse(templateWith([{ title: "Review", repeat: 21 }]));
        expect(result.success).toBe(false);
        expect(result.error?.issues[0]?.message).toContain("maximum is 20");
        expect(result.error?.issues[0]?.message).toContain("validation.maxRepeat");
      });

      test("a validation.maxRepeat override raises the cap", () => {
        const template = {
          ...templateWith([{ title: "Review", repeat: 30 }]),
          validation: { maxRepeat: 30 },
        };
        expect(issueCodes(template)).toEqual([]);
      });

      test("a repeat above the validation.maxRepeat override is rejected", () => {
        const template = {
          ...templateWith([{ title: "Review", repeat: 31 }]),
          validation: { maxRepeat: 30 },
        };
        expect(issueCodes(template)).toEqual(["REPEAT_EXCEEDS_MAX"]);
        const result = TaskTemplateSchema.safeParse(template);
        expect(result.error?.issues[0]?.message).toContain("maximum is 30");
      });

      test("a validation.maxRepeat override can also lower the cap", () => {
        const template = {
          ...templateWith([{ title: "Review", repeat: 5 }]),
          validation: { maxRepeat: 4 },
        };
        expect(issueCodes(template)).toEqual(["REPEAT_EXCEEDS_MAX"]);
      });

      test("totalEstimationMustBe counts every copy of a repeated task", () => {
        const tasks = [
          { title: "Build", estimationPercent: 70 },
          { title: "Review", estimationPercent: 10, repeat: 3 },
        ];
        expect(issueCodes({ ...templateWith(tasks), validation: { totalEstimationMustBe: 100 } })).toEqual([]);
        expect(issueCodes({ ...templateWith(tasks), validation: { totalEstimationMustBe: 80 } })).toEqual([
          "INVALID_TOTAL_ESTIMATION",
        ]);
      });

      test("the total estimation error reports the repeat-weighted total", () => {
        const result = TaskTemplateSchema.safeParse({
          ...templateWith([
            { title: "Build", estimationPercent: 70 },
            { title: "Review", estimationPercent: 10, repeat: 4 },
          ]),
          validation: { totalEstimationMustBe: 100 },
        });
        expect(result.error?.issues[0]?.message).toContain("Total estimation is 110%");
      });

      test("totalEstimationRange counts every copy, including conditional percent rules", () => {
        const tasks = [
          { title: "Build", estimationPercent: 40 },
          {
            title: "Review",
            estimationPercent: 10,
            repeat: 3,
            estimationPercentCondition: [
              { condition: { field: "priority", operator: "equals", value: 1 }, percent: 20 },
            ],
          },
        ];
        // Reachable totals span 40 + 3 × 10 = 70% to 40 + 3 × 20 = 100%.
        expect(issueCodes({ ...templateWith(tasks), validation: { totalEstimationRange: { min: 95, max: 120 } } })).toEqual([]);
        expect(issueCodes({ ...templateWith(tasks), validation: { totalEstimationRange: { min: 101, max: 120 } } })).toEqual([
          "INVALID_ESTIMATION_RANGE",
        ]);
        expect(issueCodes({ ...templateWith(tasks), validation: { totalEstimationRange: { min: 0, max: 69 } } })).toEqual([
          "INVALID_ESTIMATION_RANGE",
        ]);
      });

      test("maxTasks counts every copy of a repeated task", () => {
        const tasks = [{ title: "Build" }, { title: "Review", repeat: 5 }];
        expect(issueCodes({ ...templateWith(tasks), validation: { maxTasks: 6 } })).toEqual([]);
        expect(issueCodes({ ...templateWith(tasks), validation: { maxTasks: 5 } })).toEqual(["TOO_MANY_TASKS"]);
      });

      test("minTasks counts every copy of a repeated task", () => {
        const tasks = [{ title: "Review", repeat: 3 }];
        expect(issueCodes({ ...templateWith(tasks), validation: { minTasks: 3 } })).toEqual([]);
        expect(issueCodes({ ...templateWith(tasks), validation: { minTasks: 4 } })).toEqual(["TOO_FEW_TASKS"]);
      });

      test("requiredTasks matches a repeated task by its definition title", () => {
        const template = {
          ...templateWith([{ title: "Review", repeat: 3 }]),
          validation: { requiredTasks: [{ title: "Review" }] },
        };
        expect(issueCodes(template)).toEqual([]);
      });

      test("rejects a task that has both repeat and dependsOn", () => {
        const template = templateWith([
          { id: "design", title: "Design" },
          { id: "review", title: "Review", repeat: 2, dependsOn: ["design"] },
        ]);
        expect(issueCodes(template)).toEqual(["REPEAT_WITH_DEPENDENCY"]);
      });

      test("rejects a dependsOn that references a repeated task", () => {
        const template = templateWith([
          { id: "review", title: "Review", repeat: 2 },
          { id: "merge", title: "Merge", dependsOn: ["review"] },
        ]);
        expect(issueCodes(template)).toEqual(["DEPENDS_ON_REPEATED_TASK"]);
      });
    });
  });
});
