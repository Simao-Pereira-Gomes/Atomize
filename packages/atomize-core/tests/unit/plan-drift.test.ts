import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { Atomizer } from "@sppg2001/atomize-core/core/atomizer";
import { AZURE_DEVOPS_ESTIMATION_DEFAULTS } from "@sppg2001/atomize-core/platforms/adapters/azure-devops/estimation-defaults";
import { MockPlatformAdapter } from "@sppg2001/atomize-core/platforms/adapters/mock/mock.adapter";
import { mockUserStories } from "@sppg2001/atomize-core/platforms/adapters/mock/mock-data";
import type { WorkItem } from "@sppg2001/atomize-core/platforms/interfaces/work-item.interface";
import type { TaskTemplate } from "@sppg2001/atomize-core/templates/schema";

const template = (titles = ["Design", "Build"], extra: Partial<TaskTemplate> = {}): TaskTemplate => ({
  version: "1.0",
  name: "Backend API",
  filter: { workItemTypes: ["User Story"] },
  tasks: titles.map((title) => ({ title, estimationPercent: 100 / titles.length })),
  ...extra,
});

const parentIds = ["STORY-001"];

describe("Plan Drift in a dry run", () => {
  let platform: MockPlatformAdapter;
  beforeEach(async () => {
    platform = new MockPlatformAdapter();
    await platform.authenticate();
  });

  const execute = (tmpl = template()) => new Atomizer(platform).atomize(tmpl, { parentIds });
  const dryRun = (tmpl = template()) => new Atomizer(platform).atomize(tmpl, { parentIds, dryRun: true });
  const driftOf = async (tmpl = template()) => (await dryRun(tmpl)).results[0]?.planDrift;
  const none = { estimate: [], missing: [], notInPlan: [], otherTemplates: [] };

  test("a deleted Task is missing", async () => {
    const created = (await execute()).results[0]?.tasksCreated ?? [];
    await platform.deleteWorkItem(created.find((t) => t.title === "Build")?.id as string);

    const report = await dryRun();

    expect(report.results[0]?.planDrift).toEqual({ ...none, missing: [{ title: "Build" }] });
    expect(report.parentsWithDrift).toBe(1);
  });

  test("Tasks that still match the plan are reported as no drift", async () => {
    await execute();
    const report = await dryRun();
    expect(report.results[0]?.planDrift).toEqual(none);
    expect(report.parentsWithDrift).toBe(0);
  });

  test("a Parent with no Atomize-created Tasks has no planDrift", async () => {
    await platform.createTask("STORY-001", { title: "Design" });
    expect(await driftOf()).toBeUndefined();
  });

  test("a Task a newer Revision dropped is not in plan, and hand-made children are ignored", async () => {
    const created = (await execute()).results[0]?.tasksCreated ?? [];
    const build = created.find((t) => t.title === "Build");
    await platform.createTask("STORY-001", { title: "Ask the security team" });

    expect(await driftOf(template(["Design"], { version: "2.0" }))).toMatchObject({
      missing: [],
      notInPlan: [{ title: "Build", workItemId: build?.id }],
    });
  });

  test("a missing Task that a hand-made child covers for Resume is not missing", async () => {
    const created = (await execute()).results[0]?.tasksCreated ?? [];
    await platform.deleteWorkItem(created.find((t) => t.title === "Build")?.id as string);
    await platform.createTask("STORY-001", { title: "Build" });

    expect(await driftOf()).toEqual(none);
    const resumed = await new Atomizer(platform).atomize(template(), { parentIds, resume: true, dryRun: true });
    expect(resumed.results[0]?.resume?.complete).toBe(true);
  });

  test("one hand-made child covers only one missing copy", async () => {
    const tmpl = template(["Design"], { tasks: [{ title: "Design", estimationPercent: 50 }, { title: "Design", estimationPercent: 50 }] });
    const created = (await execute(tmpl)).results[0]?.tasksCreated ?? [];
    for (const task of created.slice(1)) await platform.deleteWorkItem(task.id);
    const three = template(["Design"], { tasks: [...tmpl.tasks, { title: "Design", estimationPercent: 0 }] });
    await platform.createTask("STORY-001", { title: "Design" });

    expect((await driftOf(three))?.missing).toEqual([{ title: "Design" }]);
  });

  test("the report's Parent does not gain the child Tasks drift read, and keeps its child count", async () => {
    const bare = new (class extends MockPlatformAdapter {
      override async queryWorkItems(...args: Parameters<MockPlatformAdapter["queryWorkItems"]>) {
        const parents = await super.queryWorkItems(...args);
        // Like Azure DevOps: children only come back when the query asks for them.
        if (args[0].includeTaskChildren || args[0].excludeIfHasTasks) return parents;
        return parents.map(({ children, ...parent }) => parent);
      }
    })();
    await bare.authenticate();
    await new Atomizer(bare).atomize(template(), { parentIds });

    const report = await new Atomizer(bare).atomize(template(["Design"]), { parentIds, dryRun: true });

    expect(report.results[0]?.planDrift?.notInPlan).toHaveLength(1);
    expect(report.results[0]?.parent).not.toHaveProperty("children");
    expect(report.results[0]?.parent.childCount).toBe(2);
  });

  test("the child count includes children that aren't Tasks, as without Plan Drift", async () => {
    await execute();
    await platform.createTask("STORY-001", { title: "A bug", workItemType: "Bug" });

    const report = await dryRun(template(undefined, { taskType: "Task" }));

    expect(report.results[0]?.parent.childCount).toBe(3);
  });

  test("a resume names the marked children Plan Drift covers, so they are not listed again", async () => {
    await execute(template(["Old"], { name: "Other Template" }));
    const created = (await execute()).results[0]?.tasksCreated ?? [];
    const handMade = await platform.createTask("STORY-001", { title: "Spike" });

    const report = await new Atomizer(platform).atomize(template(["Design"]), { parentIds, resume: true, dryRun: true });

    const result = report.results[0];
    const covered = result?.planDrift?.coveredNotInPlan ?? [];
    expect(covered).toContain(created.find((t) => t.title === "Build")?.id as string);
    expect(covered).toHaveLength(2);
    expect(covered).not.toContain(handMade.id);
    expect(result?.resume?.notInPlan.map((t) => t.title).sort()).toEqual(["Build", "Old", "Spike"]);
  });

  test("--limit bounds the skipped Parents' Plan Drift, not what is reported as partly created", async () => {
    const ids = ["STORY-001", "STORY-002", "STORY-003"];
    await new Atomizer(platform).atomize(template(), { parentIds: ids });
    const tmpl = template(["Design", "Build", "Test"], { filter: { workItemTypes: ["User Story"], excludeIfHasTasks: true } });
    const all = await new Atomizer(platform).atomize(tmpl, { dryRun: true });

    const report = await new Atomizer(platform).atomize(tmpl, { dryRun: true, limit: 1 });

    expect(all.skippedPlanDrift?.length).toBeGreaterThan(1);
    expect(report.skippedPlanDrift).toHaveLength(1);
    expect(report.parentsWithDrift).toBe(1);
    expect(report.partlyCreated).toEqual(all.partlyCreated);
  });

  test("pre-provenance children are ignored", async () => {
    const report = await new Atomizer(platform).atomize(template(), { parentIds: ["STORY-007"], dryRun: true });
    expect((await platform.queryWorkItems({ workItemIds: ["STORY-007"] }))[0]?.children?.map((c) => c.title)).toContain("Design export API");
    expect(report.results[0]?.planDrift).toBeUndefined();
  });

  test("repeated-Task copies are matched one by one", async () => {
    const tmpl = template(["Design"], { tasks: [{ title: "Review", repeat: 3, estimationPercent: 100 }] });
    const created = (await execute(tmpl)).results[0]?.tasksCreated ?? [];
    await platform.deleteWorkItem(created[1]?.id as string);

    expect((await driftOf(tmpl))?.missing).toEqual([{ title: created[1]?.title as string }]);
  });

  test("a Parent skipped by excludeIfHasTasks is reported apart, without changing the counts", async () => {
    await execute();
    const tmpl = template(["Design", "Build", "Test"], { filter: { workItemTypes: ["User Story"], excludeIfHasTasks: true } });

    const report = await dryRun(tmpl);

    expect(report.parentsProcessed).toBe(0);
    expect(report.results).toEqual([]);
    expect(report.skippedPlanDrift).toMatchObject([
      { parentId: "STORY-001", title: "Implement user authentication API", planDrift: { missing: [{ title: "Test" }], notInPlan: [] } },
    ]);
    expect(report.parentsWithDrift).toBe(1);
  });

  test("Tasks another Template made are named and not compared", async () => {
    await new Atomizer(platform).atomize(template(), { parentIds, templateSource: { kind: "catalog", ref: "frontend" } });

    const report = await new Atomizer(platform).atomize(template(["Plan"]), {
      parentIds,
      dryRun: true,
      templateSource: { kind: "catalog", ref: "backend" },
    });

    expect(report.results[0]?.planDrift).toEqual({ ...none, otherTemplates: ["template:frontend"] });
    expect(report.parentsWithDrift).toBe(1);
  });

  test("with Tasks from two Templates, this Template's are compared and the other is named", async () => {
    await execute(template(["Design"], { name: "Old Template" }));
    await execute(template(["Build"]));

    // Design isn't missing: the other Template's Task covers it for Resume, which wouldn't create it.
    expect(await driftOf()).toMatchObject({ missing: [], notInPlan: [], otherTemplates: ['file "Old Template"'] });
  });

  test("a Template name the marker had to sanitise still counts as the same Template", async () => {
    const tmpl = template(undefined, { name: "Backend · API" });
    await execute(tmpl);
    expect(await driftOf(tmpl)).toEqual(none);
  });

  test("a resume dry run reports drift too", async () => {
    const created = (await execute()).results[0]?.tasksCreated ?? [];
    await platform.deleteWorkItem(created[0]?.id as string);

    const report = await new Atomizer(platform).atomize(template(), { parentIds, resume: true, dryRun: true });

    expect(report.results[0]?.planDrift?.missing).toEqual([{ title: "Design" }]);
    expect(report.results[0]?.resume?.complete).toBe(false);
  });

  test("a live run reports no drift", async () => {
    await execute();
    const report = await execute();
    expect(report.results[0]?.planDrift).toBeUndefined();
    expect(report.parentsWithDrift).toBeUndefined();
  });

  test("a dry run writes nothing", async () => {
    await execute();
    const before = platform.getCreatedTasks().map((t) => ({ ...t }));
    await dryRun(template(["Design"]));
    expect(platform.getCreatedTasks()).toEqual(before);
  });

  describe("an Unresolvable Parent Estimate", () => {
    const unresolvable = (action: "skip" | "warn") =>
      template(["Design", "Test"], {
        estimation: { strategy: "percentage", rounding: "none", source: "Custom.Missing", ifParentHasNoEstimation: action },
      });

    test("skip: reported, with neither missing nor not-in-plan Tasks, and not counted as drift", async () => {
      await execute();
      const report = await dryRun(unresolvable("skip"));
      expect(report.results[0]?.planDrift).toEqual({
        ...none,
        unresolvedEstimate: { action: "skip", reason: expect.any(String) },
      });
      expect(report.parentsWithDrift).toBe(0);
    });

    test("blank: reported, and Tasks are still compared", async () => {
      await execute();
      expect(await driftOf(unresolvable("warn"))).toMatchObject({
        missing: [{ title: "Test" }],
        notInPlan: [{ title: "Build" }],
        unresolvedEstimate: { action: "blank" },
      });
    });
  });

  describe("estimate drift", () => {
    const story = () => mockUserStories.find((s) => s.id === "STORY-001") as WorkItem;
    let original: WorkItem["estimation"];
    beforeEach(() => {
      original = story().estimation;
      story().estimation = 8;
    });
    afterEach(() => {
      story().estimation = original;
    });

    test("a raised Parent Estimate is drift on every Task", async () => {
      const created = (await execute()).results[0]?.tasksCreated ?? [];
      story().estimation = 20;

      const report = await dryRun();

      expect(report.results[0]?.planDrift).toEqual({
        ...none,
        estimate: [
          { title: "Design", workItemId: created.find((t) => t.title === "Design")?.id as string, current: 4, planned: 10 },
          { title: "Build", workItemId: created.find((t) => t.title === "Build")?.id as string, current: 4, planned: 10 },
        ],
        estimateUnit: "hours",
      });
      expect(report.parentsWithDrift).toBe(1);
    });

    test("conversion and rounding are applied, so an unchanged Parent Estimate is no drift", async () => {
      const converted = template(["Design", "Build", "Test"], {
        estimation: { strategy: "percentage", rounding: "nearest", conversion: { factor: 1.3 } },
      });
      await execute(converted);
      expect(await driftOf(converted)).toEqual(none);
    });

    test("repeated-Task copies are compared copy by copy", async () => {
      const tmpl = template(["Review"], { tasks: [{ title: "Review", repeat: 2, estimationPercent: 100 }] });
      const created = (await execute(tmpl)).results[0]?.tasksCreated ?? [];
      await platform.updateWorkItem(created[1]?.id as string, { customFields: { estimation: 7 } });

      expect((await driftOf(tmpl))?.estimate).toMatchObject([{ workItemId: created[1]?.id, current: 7, planned: 8 }]);
    });

    test("the field reference name is matched in any case, and a numeric string is a number", async () => {
      const tmpl = template(["Design"], { estimation: { strategy: "percentage", rounding: "none", targetFields: ["Custom.Effort"] } });
      const created = (await execute(tmpl)).results[0]?.tasksCreated ?? [];
      const id = created[0]?.id as string;

      await platform.updateWorkItem(id, { customFields: { "custom.effort": "8" } });
      expect(await driftOf(tmpl)).toEqual(none);

      await platform.updateWorkItem(id, { customFields: { "custom.effort": " 3 " } });
      expect((await driftOf(tmpl))?.estimate).toMatchObject([{ current: 3, planned: 8 }]);
    });

    test("a Task with no planned estimate on it is drift with no current value", async () => {
      const created = (await execute(template(["Design"]))).results[0]?.tasksCreated ?? [];
      await platform.updateWorkItem(created[0]?.id as string, { customFields: {} });

      expect((await driftOf(template(["Design"])))?.estimate).toEqual([{ title: "Design", workItemId: created[0]?.id as string, planned: 8 }]);
    });

    test("same-titled Tasks are not compared, since which is which is a guess", async () => {
      const tmpl = template(["Design"]);
      await execute(tmpl);
      await execute(tmpl);
      story().estimation = 20;

      expect((await driftOf(tmpl))?.estimate).toEqual([]);
    });

    test("a hand-made child listed first does not take a marked Task's place", async () => {
      await platform.createTask("STORY-001", { title: "Design", estimation: 1 });
      const created = (await execute(template(["Design"]))).results[0]?.tasksCreated ?? [];
      story().estimation = 20;

      expect((await driftOf(template(["Design"])))?.estimate).toMatchObject([{ workItemId: created[0]?.id, current: 8 }]);
    });

    test("with Azure DevOps fields, burning down Remaining Work is not drift but changing Original Estimate is", async () => {
      platform = new (class extends MockPlatformAdapter {
        override getEstimationDefaults() {
          return AZURE_DEVOPS_ESTIMATION_DEFAULTS;
        }
      })();
      await platform.authenticate();
      const tmpl = template(["Design"], { estimation: { strategy: "percentage", rounding: "none", source: "Custom.Hours" } });
      story().customFields = { ...story().customFields, "Custom.Hours": 8 };
      const created = (await execute(tmpl)).results[0]?.tasksCreated ?? [];
      const id = created[0]?.id as string;
      const fields = created[0]?.customFields ?? {};

      await platform.updateWorkItem(id, { customFields: { ...fields, "Microsoft.VSTS.Scheduling.RemainingWork": 1 } });
      expect(await driftOf(tmpl)).toEqual(none);

      await platform.updateWorkItem(id, { customFields: { ...fields, "Microsoft.VSTS.Scheduling.OriginalEstimate": 3 } });
      expect((await driftOf(tmpl))?.estimate).toMatchObject([{ current: 3, planned: 8 }]);
    });

    test("overridden target fields compare the first one, with no unit", async () => {
      const tmpl = template(["Design"], {
        estimation: { strategy: "percentage", rounding: "none", targetFields: ["Custom.Effort", "Custom.Left"] },
      });
      const created = (await execute(tmpl)).results[0]?.tasksCreated ?? [];
      const id = created[0]?.id as string;

      await platform.updateWorkItem(id, { customFields: { "Custom.Effort": 8, "Custom.Left": 1 } });
      expect(await driftOf(tmpl)).toEqual(none);

      story().estimation = 20;
      const drift = await driftOf(tmpl);
      expect(drift?.estimate).toMatchObject([{ current: 8, planned: 20 }]);
      expect(drift?.estimateUnit).toBeUndefined();
    });

    test("an Unresolvable Parent Estimate is reported instead of an estimate comparison", async () => {
      const tmpl = (action: "warn" | "skip") =>
        template(["Design"], {
          tasks: [{ title: "Design", estimationFixed: 2 }],
          estimation: { strategy: "percentage", rounding: "none", ifParentHasNoEstimation: action },
        });
      const created = (await execute(tmpl("warn"))).results[0]?.tasksCreated ?? [];
      await platform.updateWorkItem(created[0]?.id as string, { customFields: { estimation: 5 } });
      story().estimation = undefined;

      expect(await driftOf(tmpl("warn"))).toMatchObject({ estimate: [], unresolvedEstimate: { action: "blank" } });
      expect(await driftOf(tmpl("skip"))).toMatchObject({ estimate: [], unresolvedEstimate: { action: "skip" } });
    });
  });

  describe("revision drift", () => {
    test("Tasks from an older Revision are reported with both Revisions", async () => {
      await execute();
      const report = await dryRun(template(undefined, { version: "2.0" }));

      expect(report.results[0]?.planDrift).toEqual({ ...none, revision: { current: "2.0", recorded: ["1.0"] } });
      expect(report.parentsWithDrift).toBe(1);
    });

    test("only the Revisions that differ are listed, after a Resume mixed them", async () => {
      await execute();
      const newer = template(["Design", "Build", "Test"], { version: "2.0" });
      await new Atomizer(platform).atomize(newer, { parentIds, resume: true });

      expect((await driftOf(newer))?.revision).toEqual({ current: "2.0", recorded: ["1.0"] });
    });

    test("a Task recording no Revision is listed as null", async () => {
      await execute(template(undefined, { version: undefined }));
      expect((await driftOf())?.revision).toEqual({ current: "1.0", recorded: [null] });
    });

    test("a Template without a Revision has no revision drift", async () => {
      await execute();
      expect(await driftOf(template(undefined, { version: undefined }))).toEqual(none);
    });
  });

  test("one Parent that cannot be planned does not fail the run", async () => {
    await execute();
    const tmpl = template(["Design", "Build"], {
      filter: { workItemTypes: ["User Story"], excludeIfHasTasks: true },
      validation: { taskEstimationRange: { min: 1000, max: 2000 } },
    });

    const report = await dryRun(tmpl);

    expect(report.warnings.some((w) => w.startsWith("STORY-001 skipped (excludeIfHasTasks): its Tasks could not be compared"))).toBe(true);
    expect(report.skippedPlanDrift).toBeUndefined();
  });
});
