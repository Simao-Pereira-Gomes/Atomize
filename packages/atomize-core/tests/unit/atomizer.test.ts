import { beforeEach, describe, expect, test } from "bun:test";
import { inspect } from "node:util";
import { Atomizer } from "@sppg2001/atomize-core/core/atomizer";
import { MockPlatformAdapter } from "@sppg2001/atomize-core/platforms/adapters/mock/mock.adapter";
import type { WorkItem } from "@sppg2001/atomize-core/platforms/interfaces/work-item.interface";
import type { TaskTemplate } from "@sppg2001/atomize-core/templates/schema";
import { expectToReject } from "../utils/matchers";

describe("Atomizer", () => {
  let platform: MockPlatformAdapter;
  let atomizer: Atomizer;

  beforeEach(() => {
    platform = new MockPlatformAdapter();
    atomizer = new Atomizer(platform);
  });

  const basicTemplate: TaskTemplate = {
    version: "1.0",
    name: "Test Template",
    filter: {
      workItemTypes: ["User Story"],
      states: ["New"],
      tags: {
        include: ["backend"],
      },
      excludeIfHasTasks: true,
    },
    tasks: [
      {
        id: "task1",
        title: "Design",
        estimationPercent: 20,
      },
      {
        id: "task2",
        title: "Implement",
        estimationPercent: 50,
      },
      {
        id: "task3",
        title: "Test",
        estimationPercent: 30,
      },
    ],
  };

  describe("atomize", () => {
    test("skip reports the Story as skipped with a reason and creates nothing for it", async () => {
      await platform.authenticate();
      const unestimated = { ...basicTemplate, filter: { workItemTypes: ["User Story"] } };
      const stories = await platform.queryWorkItems(unestimated.filter);
      const target = stories[0];
      if (!target) throw new Error("mock data has no stories");
      // The Mock adapter hands out its shared Story objects, so restore the estimate afterwards.
      const originalEstimate = target.estimation;
      target.estimation = undefined;
      try {
        const report = await atomizer.atomize(
          { ...unestimated, estimation: { strategy: "percentage", rounding: "none", ifParentHasNoEstimation: "skip" } },
          { dryRun: true, storyIds: [target.id] },
        );

        const result = report.results.find((r) => r.story.id === target.id);
        expect(result?.skipReason).toContain("Story has no estimate");
        expect(result?.tasksCalculated).toHaveLength(0);
        expect(report.warnings.some((w) => w.startsWith(`${target.id}:`) && w.includes("skipped"))).toBe(true);
      } finally {
        target.estimation = originalEstimate;
      }
    });

    test("reads the Story Estimate from the Template's source field during generation", async () => {
      await platform.authenticate();
      const stories = await platform.queryWorkItems(basicTemplate.filter);
      const target = stories[0];
      if (!target) throw new Error("mock data has no stories");
      const originalFields = target.customFields;
      target.customFields = { ...originalFields, "Custom.TShirtSize": "L" };
      try {
        const report = await atomizer.atomize(
          {
            ...basicTemplate,
            estimation: {
              strategy: "percentage",
              rounding: "none",
              source: "Custom.TShirtSize",
              conversion: { table: { L: 10 } },
            },
          },
          { dryRun: true, storyIds: [target.id] },
        );

        const result = report.results.find((r) => r.story.id === target.id);
        expect(result?.tasksCalculated.map((t) => t.estimation)).toEqual([2, 5, 3]);
        expect(result?.estimationSummary?.storyEstimation).toBe(10);
        expect(result?.storyEstimate).toBe("L");
      } finally {
        target.customFields = originalFields;
      }
    });

    test("applies the Template's Task Defaults to the Tasks a dry run calculates", async () => {
      await platform.authenticate();
      const template: TaskTemplate = {
        ...basicTemplate,
        taskDefaults: { tags: ["team-a"], priority: 2, activity: "Development", customFields: { "Custom.ClientTier": "Gold" } },
        tasks: [
          { id: "task1", title: "Design", estimationPercent: 50, tags: ["design"] },
          { id: "task2", title: "Implement", estimationPercent: 50, priority: 1, customFields: { "Custom.ClientTier": "Silver" } },
        ],
      };

      const report = await atomizer.atomize(template, { dryRun: true });

      const tasks = report.results.flatMap((r) => r.tasksCalculated);
      expect(tasks.length).toBeGreaterThan(0);
      const design = tasks.find((t) => t.title === "Design");
      const implement = tasks.find((t) => t.title === "Implement");
      expect(design).toMatchObject({ tags: ["design", "team-a"], priority: 2, activity: "Development", customFields: { "Custom.ClientTier": "Gold" } });
      expect(implement).toMatchObject({ tags: ["team-a"], priority: 1, activity: "Development", customFields: { "Custom.ClientTier": "Silver" } });
    });

    test("labels Task Estimates with the adapter's unit when the default fields are used", async () => {
      await platform.authenticate();

      const report = await atomizer.atomize(basicTemplate, { dryRun: true });

      expect(report.results.length).toBeGreaterThan(0);
      expect(report.results.every((r) => r.estimateUnit === "hours")).toBe(true);
    });

    test("leaves Task Estimates unlabelled when targetFields are overridden", async () => {
      await platform.authenticate();

      const report = await atomizer.atomize(
        { ...basicTemplate, estimation: { strategy: "percentage", rounding: "none", targetFields: ["Custom.Effort"] } },
        { dryRun: true },
      );

      expect(report.results.every((r) => r.estimateUnit === undefined)).toBe(true);
    });

    test("creates a separate Work Item for every copy of a repeated task", async () => {
      await platform.authenticate();
      const template: TaskTemplate = {
        ...basicTemplate,
        tasks: [
          { id: "build", title: "Build", estimationPercent: 70 },
          { id: "review", title: "Add review conclusions", estimationPercent: 10, repeat: 3 },
        ],
      };

      const preview = await atomizer.atomize(template, { dryRun: true });
      const report = await atomizer.atomize(template, { dryRun: false });

      const expectedTitles = [
        "Build",
        "Add review conclusions (1)",
        "Add review conclusions (2)",
        "Add review conclusions (3)",
      ];
      expect(preview.results.length).toBeGreaterThan(0);
      for (const result of preview.results) {
        expect(result.tasksCalculated.map((t) => t.title)).toEqual(expectedTitles);
      }
      expect(report.results.length).toBeGreaterThan(0);
      for (const result of report.results) {
        expect(result.tasksCreated.map((t) => t.title)).toEqual(expectedTitles);
        expect(new Set(result.tasksCreated.map((t) => t.id)).size).toBe(expectedTitles.length);
      }
    });

    test("creates Tasks as the Template's taskType", async () => {
      await platform.authenticate();

      const report = await atomizer.atomize({ ...basicTemplate, taskType: "Sub-task" }, { dryRun: false });

      const created = report.results.flatMap((r) => r.tasksCreated);
      expect(created.length).toBeGreaterThan(0);
      expect(created.every((t) => t.type === "Sub-task")).toBe(true);
    });

    test("creates Tasks as the adapter's default type when the Template sets no taskType", async () => {
      await platform.authenticate();

      const report = await atomizer.atomize(basicTemplate, { dryRun: false });

      const created = report.results.flatMap((r) => r.tasksCreated);
      expect(created.every((t) => t.type === "Task")).toBe(true);
    });

    test("carries overridden targetFields on every calculated Task", async () => {
      await platform.authenticate();

      const report = await atomizer.atomize(
        { ...basicTemplate, estimation: { strategy: "percentage", rounding: "none", targetFields: ["Custom.Effort"] } },
        { dryRun: true },
      );

      const tasks = report.results.flatMap((r) => r.tasksCalculated);
      expect(tasks.length).toBeGreaterThan(0);
      expect(tasks.every((t) => t.estimateFields?.join() === "Custom.Effort")).toBe(true);
    });

    test("leaves estimateFields unset when the Template uses the adapter's default fields", async () => {
      await platform.authenticate();

      const report = await atomizer.atomize(basicTemplate, { dryRun: true });

      const tasks = report.results.flatMap((r) => r.tasksCalculated);
      expect(tasks.every((t) => t.estimateFields === undefined)).toBe(true);
    });

    test("should process stories end-to-end", async () => {
      await platform.authenticate();

      const report = await atomizer.atomize(basicTemplate, { dryRun: false });

      expect(report.templateName).toBe("Test Template");
      expect(report.storiesProcessed).toBeGreaterThan(0);
      expect(report.tasksCalculated).toBeGreaterThan(0);
      expect(report.tasksCreated).toBeGreaterThan(0);
    });

    test("should filter stories correctly", async () => {
      await platform.authenticate();

      const report = await atomizer.atomize(basicTemplate);

      // Should only find backend stories in "New" state without existing tasks
      // Based on mock data, this should be 3 stories (STORY-001, STORY-003, STORY-005)
      expect(report.storiesProcessed).toBe(3);
    });

    test("should calculate correct number of tasks", async () => {
      await platform.authenticate();

      const report = await atomizer.atomize(basicTemplate);
      expect(report.tasksCalculated).toBe(9);
    });

    test("should create tasks in live mode", async () => {
      await platform.authenticate();

      const report = await atomizer.atomize(basicTemplate, { dryRun: false });

      expect(report.dryRun).toBe(false);
      expect(report.tasksCreated).toBe(report.tasksCalculated);
    });

    test("should not create tasks in dry-run mode", async () => {
      await platform.authenticate();

      const report = await atomizer.atomize(basicTemplate, { dryRun: true });

      expect(report.dryRun).toBe(true);
      expect(report.tasksCreated).toBe(0);
      expect(report.tasksCalculated).toBeGreaterThan(0);
    });

    test("should handle stories with different estimations", async () => {
      await platform.authenticate();

      const report = await atomizer.atomize(basicTemplate, { dryRun: false });

      // Check that different stories got different task estimations
      const results = report.results.filter((r) => r.success);
      expect(results.length).toBeGreaterThan(0);
      results.forEach((result) => {
        expect(result.estimationSummary).toBeDefined();
        expect(result.estimationSummary?.storyEstimation).toBeGreaterThan(0);
      });
    });

    test("should include success and failure counts", async () => {
      await platform.authenticate();

      const report = await atomizer.atomize(basicTemplate);

      expect(report.storiesSuccess).toBeDefined();
      expect(report.storiesFailed).toBeDefined();
      expect(report.storiesSuccess + report.storiesFailed).toBe(
        report.storiesProcessed
      );
    });

    test("should include execution time", async () => {
      await platform.authenticate();

      const report = await atomizer.atomize(basicTemplate);

      expect(report.executionTime).toBeGreaterThan(0);
      expect(typeof report.executionTime).toBe("number");
    });

    test("should handle empty results (no matching stories)", async () => {
      await platform.authenticate();

      const noMatchTemplate: TaskTemplate = {
        ...basicTemplate,
        filter: {
          states: ["DoesNotExist"],
        },
      };

      const report = await atomizer.atomize(noMatchTemplate);

      expect(report.storiesProcessed).toBe(0);
      expect(report.tasksCalculated).toBe(0);
      expect(report.tasksCreated).toBe(0);
    });

    test("should continue on error when continueOnError is true", async () => {
      await platform.authenticate();

      const report = await atomizer.atomize(basicTemplate, {
        continueOnError: true,
      });

      expect(report.storiesProcessed).toBeGreaterThan(0);
    });

    test("should include warnings in report", async () => {
      await platform.authenticate();

      const report = await atomizer.atomize(basicTemplate);

      expect(report.warnings).toBeDefined();
      expect(Array.isArray(report.warnings)).toBe(true);
    });

    test("should include errors in report", async () => {
      await platform.authenticate();

      const report = await atomizer.atomize(basicTemplate);

      expect(report.errors).toBeDefined();
      expect(Array.isArray(report.errors)).toBe(true);
    });

    test("should include detailed results for each story", async () => {
      await platform.authenticate();

      const report = await atomizer.atomize(basicTemplate);

      expect(report.results.length).toBe(report.storiesProcessed);

      report.results.forEach((result) => {
        expect(result.story).toBeDefined();
        expect(result.tasksCalculated).toBeDefined();
        expect(result.tasksCreated).toBeDefined();
        expect(result.success).toBeDefined();
      });
    });

    test("should throw error for invalid filter", async () => {
      await platform.authenticate();

      const invalidTemplate: TaskTemplate = {
        ...basicTemplate,
        filter: {}, // Empty filter (invalid)
      };

      await expectToReject(atomizer.atomize(invalidTemplate), "Invalid filter");
    });

    test("onProgress fires task_created once per created task", async () => {
      await platform.authenticate();

      const createdTasks: WorkItem[] = [];
      const report = await atomizer.atomize(basicTemplate, {
        dryRun: false,
        onProgress: (event) => {
          if (event.type === "task_created" && event.task) {
            createdTasks.push(event.task);
          }
        },
      });

      // basicTemplate matches 3 stories × 3 tasks = 9 tasks total
      expect(createdTasks).toHaveLength(report.tasksCreated);
      expect(createdTasks.length).toBeGreaterThan(0);
    });

    test("task_created carries the running counts of completed Stories and created Tasks", async () => {
      await platform.authenticate();

      const events: Array<{ type: string; completedStories?: number; tasksCreated?: number }> = [];
      const report = await atomizer.atomize(basicTemplate, {
        dryRun: false,
        storyConcurrency: 1,
        onProgress: (event) => events.push(event),
      });

      const taskEvents = events.filter((event) => event.type === "task_created");
      expect(taskEvents.map((event) => event.tasksCreated)).toEqual(taskEvents.map((_, index) => index + 1));
      expect(taskEvents.every((event) => typeof event.completedStories === "number")).toBe(true);
      const lastComplete = events.filter((event) => event.type === "story_complete").at(-1);
      expect(lastComplete?.tasksCreated).toBe(report.tasksCreated);
    });

    describe("storyIds option", () => {
      const minimalTemplate: TaskTemplate = {
        version: "1.0",
        name: "Minimal Template",
        filter: {
          // states: ["New"] — STORY-002 is "Active" and would not match this filter
          states: ["New"],
        },
        tasks: [{ id: "task1", title: "Task", estimationPercent: 100 }],
      };

      test("bypasses template filter and fetches specific IDs", async () => {
        await platform.authenticate();

        // STORY-002 has state "Active" — it would be excluded by the template filter
        // but storyIds should bypass that and return it directly
        const report = await atomizer.atomize(minimalTemplate, {
          dryRun: true,
          storyIds: ["STORY-002"],
        });

        expect(report.storiesProcessed).toBe(1);
        expect(report.results[0]?.story.id).toBe("STORY-002");
      });

      test("multiple IDs are all fetched", async () => {
        await platform.authenticate();

        const report = await atomizer.atomize(minimalTemplate, {
          dryRun: true,
          storyIds: ["STORY-001", "STORY-002", "STORY-003"],
        });

        expect(report.storiesProcessed).toBe(3);
        const ids = report.results.map((r) => r.story.id);
        expect(ids).toContain("STORY-001");
        expect(ids).toContain("STORY-002");
        expect(ids).toContain("STORY-003");
      });

      test("excludeIfHasTasks still applies when storyIds is set", async () => {
        await platform.authenticate();

        // STORY-007 has children in mock data — should be excluded
        const templateWithExclude: TaskTemplate = {
          ...minimalTemplate,
          filter: { excludeIfHasTasks: true },
        };

        const report = await atomizer.atomize(templateWithExclude, {
          dryRun: true,
          storyIds: ["STORY-007"],
        });

        expect(report.storiesProcessed).toBe(0);
      });
    });

    describe("cancellation (signal)", () => {
      test("a pre-aborted signal skips all stories", async () => {
        await platform.authenticate();

        const controller = new AbortController();
        controller.abort();

        const report = await atomizer.atomize(basicTemplate, {
          dryRun: true,
          signal: controller.signal,
        });

        expect(report.results).toHaveLength(0);
      });

      test("aborting mid-run lets the in-flight batch finish but starts no further batches", async () => {
        await platform.authenticate();

        const controller = new AbortController();

        // basicTemplate matches 3 stories (STORY-001, STORY-003, STORY-005); forcing
        // concurrency to 1 gives one batch per story, so aborting during the first
        // story's processing should let only that story complete.
        const report = await atomizer.atomize(basicTemplate, {
          dryRun: true,
          storyConcurrency: 1,
          signal: controller.signal,
          onProgress: (event) => {
            if (event.type === "story_start" && event.storyIndex === 0) {
              controller.abort();
            }
          },
        });

        expect(report.results).toHaveLength(1);
        expect(report.results[0]?.story.id).toBe("STORY-001");
      });
    });
  });

  describe("queryStories", () => {
    test("returns exactly the Stories a dry run processes", async () => {
      await platform.authenticate();

      const stories = await atomizer.queryStories(basicTemplate);
      const report = await atomizer.atomize(basicTemplate, { dryRun: true });

      expect(stories.length).toBeGreaterThan(0);
      expect(report.results.map((result) => result.story.id).sort()).toEqual(stories.map((story) => story.id).sort());
    });

    test("applies limit the way a run does", async () => {
      await platform.authenticate();

      const stories = await atomizer.queryStories(basicTemplate, { limit: 1 });
      const report = await atomizer.atomize(basicTemplate, { dryRun: true, limit: 1 });

      expect(stories).toHaveLength(1);
      expect(report.storiesProcessed).toBe(1);
    });

    test("uses Story IDs instead of the filter when given", async () => {
      await platform.authenticate();
      const [first] = await atomizer.queryStories(basicTemplate);
      if (!first) throw new Error("mock data has no matching stories");

      const stories = await atomizer.queryStories(basicTemplate, { storyIds: [first.id] });

      expect(stories.map((story) => story.id)).toEqual([first.id]);
    });

    test("rejects an invalid filter, as a run does", async () => {
      await platform.authenticate();
      const invalid = { ...basicTemplate, filter: { ...basicTemplate.filter, workItemTypes: [] } };

      await expectToReject(atomizer.queryStories(invalid), "Invalid filter");
      await expectToReject(atomizer.atomize(invalid, { dryRun: true }), "Invalid filter");
    });

    test("returns no Stories when nothing matches", async () => {
      await platform.authenticate();

      expect(await atomizer.queryStories({ ...basicTemplate, filter: { states: ["NonExistent"] } })).toEqual([]);
    });
  });

  describe("integration with real template", () => {
    test("should work with backend-api template structure", async () => {
      await platform.authenticate();

      const backendTemplate: TaskTemplate = {
        version: "1.0",
        name: "Backend API",
        filter: {
          workItemTypes: ["User Story"],
          states: ["New"],
          tags: {
            include: ["backend"],
          },
        },
        tasks: [
          { title: "Design API", estimationPercent: 10 },
          { title: "Implement", estimationPercent: 40 },
          { title: "Tests", estimationPercent: 30 },
          { title: "Documentation", estimationPercent: 10 },
          { title: "Code Review", estimationPercent: 10 },
        ],
        estimation: { strategy: "percentage", rounding: "none" },
      };

      const report = await atomizer.atomize(backendTemplate);

      expect(report.storiesProcessed).toBeGreaterThan(0);
      inspect;
      expect(report.tasksCalculated).toBeGreaterThan(5);

      report.results.forEach((result) => {
        if (result.success && result.estimationSummary) {
          const percentUsed = result.estimationSummary.percentageUsed;
          expect(percentUsed).toBeGreaterThan(95);
          expect(percentUsed).toBeLessThan(105);
        }
      });
    });
  });
});
