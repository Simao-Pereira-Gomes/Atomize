import { beforeEach, describe, expect, test } from "bun:test";
import { Atomizer } from "@sppg2001/atomize-core/core/atomizer";
import { MockPlatformAdapter } from "@sppg2001/atomize-core/platforms/adapters/mock/mock.adapter";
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

  test("a hand-made child does not stand for a planned Task", async () => {
    const created = (await execute()).results[0]?.tasksCreated ?? [];
    await platform.deleteWorkItem(created.find((t) => t.title === "Build")?.id as string);
    await platform.createTask("STORY-001", { title: "Build" });

    expect(await driftOf()).toEqual({ ...none, missing: [{ title: "Build" }] });
  });

  test("pre-provenance children are ignored", async () => {
    const report = await new Atomizer(platform).atomize(template(), { parentIds: ["STORY-007"], dryRun: true });
    expect(report.results[0]?.parent.children?.map((c) => c.title)).toContain("Design export API");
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
    expect(report.skippedPlanDrift).toEqual([
      { parentId: "STORY-001", title: "Implement user authentication API", planDrift: { ...none, missing: [{ title: "Test" }] } },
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

    expect(await driftOf()).toEqual({ ...none, missing: [{ title: "Design" }], otherTemplates: ['file "Old Template"'] });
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
