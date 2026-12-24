import { beforeEach, describe, expect, test } from "bun:test";
import { Atomizer, type ProgressEvent } from "@sppg2001/atomize-core/core/atomizer";
import { parseProvenanceMarker } from "@sppg2001/atomize-core/core/provenance";
import { buildCreateTaskPatch } from "@sppg2001/atomize-core/platforms/adapters/azure-devops/task-patch-builder";
import { convertWorkItem } from "@sppg2001/atomize-core/platforms/adapters/azure-devops/work-item-mapper";
import { MockPlatformAdapter } from "@sppg2001/atomize-core/platforms/adapters/mock/mock.adapter";
import type { TaskTemplate } from "@sppg2001/atomize-core/templates/schema";

const template = (extra: Partial<TaskTemplate> = {}): TaskTemplate => ({
  version: "1.2",
  name: "Backend API",
  filter: { workItemTypes: ["User Story"] },
  tasks: [
    { title: "Design", estimationPercent: 50 },
    { title: "Build", estimationPercent: 50 },
  ],
  ...extra,
});

describe("Generation Run provenance", () => {
  let platform: MockPlatformAdapter;
  beforeEach(async () => {
    platform = new MockPlatformAdapter();
    await platform.authenticate();
  });

  test("a live run has a run id, and every created Task's parent link carries the marker with it", async () => {
    const report = await new Atomizer(platform).atomize(template(), {
      parentIds: ["STORY-001"],
      templateSource: { kind: "catalog", ref: "backend-api" },
    });

    expect(report.runId).toMatch(/^[0-9a-f]{8}$/);
    const children = await platform.getChildren("STORY-001");
    expect(children).toHaveLength(2);
    for (const child of children) {
      expect(parseProvenanceMarker(child.parentLinkComment)).toEqual({
        format: 1,
        template: { kind: "catalog", ref: "backend-api" },
        revision: "1.2",
        runId: report.runId as string,
      });
    }
  });

  test("a Template run from a file is recorded by name and marked file-based", async () => {
    const report = await new Atomizer(platform).atomize(template(), { parentIds: ["STORY-001"] });
    const [child] = await platform.getChildren("STORY-001");
    expect(parseProvenanceMarker(child?.parentLinkComment)).toMatchObject({
      template: { kind: "file", name: "Backend API" },
      runId: report.runId,
    });
  });

  test("a dry run has no run id and creates nothing", async () => {
    const report = await new Atomizer(platform).atomize(template(), { parentIds: ["STORY-001"], dryRun: true });
    expect(report.runId).toBeUndefined();
    expect(await platform.getChildren("STORY-001")).toHaveLength(0);
  });

  test("two runs get different ids, and a Resume creates its Tasks under its own run id", async () => {
    // The Mock adapter's Parent Work Items are static; show the Tasks it has created as their children, as a real platform does.
    const query = platform.queryWorkItems.bind(platform);
    platform.queryWorkItems = async (filter, options) =>
      await Promise.all((await query(filter, options)).map(async (parent) => ({ ...parent, children: await platform.getChildren(parent.id) })));
    const atomizer = new Atomizer(platform);
    const first = await atomizer.atomize(template({ tasks: [{ title: "Design", estimationPercent: 100 }] }), { parentIds: ["STORY-001"] });
    const resumed = await atomizer.atomize(template(), { parentIds: ["STORY-001"], resume: true });

    expect(resumed.runId).toBeDefined();
    expect(resumed.runId).not.toBe(first.runId);
    const byTitle = new Map((await platform.getChildren("STORY-001")).map((c) => [c.title, parseProvenanceMarker(c.parentLinkComment)?.runId]));
    expect(byTitle.get("Design")).toBe(first.runId);
    expect(byTitle.get("Build")).toBe(resumed.runId);
  });

  test("every progress event of a live run carries its run id", async () => {
    const events: ProgressEvent[] = [];
    const report = await new Atomizer(platform).atomize(template(), { parentIds: ["STORY-001"], onProgress: (e) => events.push(e) });
    expect(events.length).toBeGreaterThan(0);
    expect(events.map((e) => e.runId)).toEqual(events.map(() => report.runId));
  });

  test("progress events of a dry run carry no run id", async () => {
    const events: ProgressEvent[] = [];
    await new Atomizer(platform).atomize(template(), { parentIds: ["STORY-001"], dryRun: true, onProgress: (e) => events.push(e) });
    expect(events.every((e) => e.runId === undefined)).toBe(true);
  });
});

describe("Azure DevOps parent link", () => {
  const write = { fields: ["Microsoft.VSTS.Scheduling.OriginalEstimate"] };
  const parentComment = (task: Parameters<typeof buildCreateTaskPatch>[2]) => {
    const patch = buildCreateTaskPatch("https://dev.azure.com/org", 10, task, write) as Array<{ path: string; value?: { rel?: string; attributes?: { comment: string } } }>;
    return patch.find((op) => op.value?.rel === "System.LinkTypes.Hierarchy-Reverse")?.value?.attributes?.comment;
  };

  test("the marker replaces the constant comment in the create request itself", () => {
    expect(parentComment({ title: "T", parentLinkComment: "Atomize 1 · template:x · run ab12cd34" })).toBe("Atomize 1 · template:x · run ab12cd34");
  });

  test("a Task with no marker keeps the plain comment", () => {
    expect(parentComment({ title: "T" })).toBe("Parent link");
  });
});

describe("Azure DevOps reading a child's parent link", () => {
  test("returns the comment on the Task's own link to its parent", () => {
    const item = {
      id: 5,
      fields: { "System.Title": "Design", "System.WorkItemType": "Task", "System.State": "New" },
      relations: [
        { rel: "System.LinkTypes.Dependency-Reverse", url: "https://x/_apis/wit/workItems/4", attributes: { comment: "Predecessor dependency" } },
        { rel: "System.LinkTypes.Hierarchy-Reverse", url: "https://x/_apis/wit/workItems/1", attributes: { comment: "Atomize 1 · template:x · run ab12cd34" } },
      ],
    };
    expect(parseProvenanceMarker(convertWorkItem(item).parentLinkComment)?.runId).toBe("ab12cd34");
  });

  test("is absent when relations weren't fetched", () => {
    expect(convertWorkItem({ id: 5, fields: {} }).parentLinkComment).toBeUndefined();
  });
});
