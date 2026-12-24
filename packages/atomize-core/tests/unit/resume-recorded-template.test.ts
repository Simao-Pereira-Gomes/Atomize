import { beforeEach, describe, expect, test } from "bun:test";
import { Atomizer } from "@sppg2001/atomize-core/core/atomizer";
import { resolveRecordedTemplate } from "@sppg2001/atomize-core/core/resume-template";
import { MockPlatformAdapter } from "@sppg2001/atomize-core/platforms/adapters/mock/mock.adapter";
import type { TaskTemplate } from "@sppg2001/atomize-core/templates/schema";

const template = (name: string, tasks: TaskTemplate["tasks"]): TaskTemplate => ({
  version: "1.0",
  name,
  filter: { workItemTypes: ["User Story"] },
  tasks,
});

describe("Resume uses the Template recorded on a Parent's Tasks", () => {
  let platform: MockPlatformAdapter;
  beforeEach(async () => {
    platform = new MockPlatformAdapter();
    await platform.authenticate();
    // The Mock adapter's Parent Work Items are static; show the Tasks it has created as their children, as a real platform does.
    const query = platform.queryWorkItems.bind(platform);
    platform.queryWorkItems = async (filter, options) =>
      await Promise.all((await query(filter, options)).map(async (parent) => ({ ...parent, children: await platform.getChildren(parent.id) })));
  });

  const generate = (parent: string, name: string, source?: { kind: "catalog"; ref: string }) =>
    new Atomizer(platform).atomize(template(name, [{ title: `${name} task`, estimationPercent: 100 }]), {
      parentIds: [parent],
      ...(source ? { templateSource: source } : {}),
    });
  const resolve = (ids: string[], canResolve?: (ref: string) => Promise<boolean>) => resolveRecordedTemplate(platform, ids, { canResolve });

  test("resolves the Catalog Template when every named Parent Work Item records the same one", async () => {
    await generate("STORY-001", "Backend", { kind: "catalog", ref: "backend-api" });
    await generate("STORY-002", "Backend", { kind: "catalog", ref: "backend-api" });
    expect(await resolve(["STORY-001", "STORY-002"])).toEqual({ ok: true, ref: "template:backend-api" });
  });

  test("refuses when the Parent Work Items record different Templates", async () => {
    await generate("STORY-001", "Backend", { kind: "catalog", ref: "backend-api" });
    await generate("STORY-002", "Frontend", { kind: "catalog", ref: "frontend" });
    const result = await resolve(["STORY-001", "STORY-002"]);
    expect(result.ok).toBe(false);
    expect(!result.ok && result.message).toContain("different Templates");
  });

  test("refuses a file-based Template", async () => {
    await generate("STORY-001", "From file");
    const result = await resolve(["STORY-001"]);
    expect(result.ok).toBe(false);
    expect(!result.ok && result.message).toContain("file");
  });

  test("refuses a Template that no longer resolves", async () => {
    await generate("STORY-001", "Backend", { kind: "catalog", ref: "gone" });
    const result = await resolve(["STORY-001"], async () => false);
    expect(result.ok).toBe(false);
    expect(!result.ok && result.message).toContain("gone");
  });

  test("refuses when a Parent Work Item records no marker at all", async () => {
    const result = await resolve(["STORY-003"]);
    expect(result.ok).toBe(false);
    expect(!result.ok && result.message).toContain("STORY-003");
  });

  test("a named Template that differs from the recorded one resumes with a warning per Parent", async () => {
    await generate("STORY-001", "Backend", { kind: "catalog", ref: "backend-api" });
    await generate("STORY-002", "Backend", { kind: "catalog", ref: "backend-api" });
    const report = await new Atomizer(platform).atomize(
      template("Frontend", [{ title: "Frontend task", estimationPercent: 50 }, { title: "Extra", estimationPercent: 50 }]),
      { parentIds: ["STORY-001", "STORY-002"], resume: true, templateSource: { kind: "catalog", ref: "frontend" } },
    );
    expect(report.tasksCreated).toBe(4);
    const warned = report.warnings.filter((w) => w.includes("backend-api"));
    expect(warned).toHaveLength(2);
    expect(warned[0]).toContain("STORY-001");
    expect(warned[1]).toContain("STORY-002");
    expect(report.templateWarnings).toEqual(warned);
  });

  test("no warning when the named Template is the recorded one, or a Parent Work Item records nothing", async () => {
    await generate("STORY-001", "Backend", { kind: "catalog", ref: "backend-api" });
    const report = await new Atomizer(platform).atomize(
      template("Backend", [{ title: "Backend task", estimationPercent: 50 }, { title: "Extra", estimationPercent: 50 }]),
      { parentIds: ["STORY-001", "STORY-003"], resume: true, templateSource: { kind: "catalog", ref: "backend-api" } },
    );
    expect(report.warnings.filter((w) => w.includes("recorded"))).toEqual([]);
  });
});
