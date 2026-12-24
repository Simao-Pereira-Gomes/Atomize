import { beforeEach, describe, expect, test } from "bun:test";
import { buildWorkItemSearchWiql, pickCurrentAndNextSprint } from "@sppg2001/atomize-core/platforms/adapters/azure-devops/work-item-query";
import { AzureDevOpsWorkItemRetrieval } from "@sppg2001/atomize-core/platforms/adapters/azure-devops/work-item-retrieval";
import { MockPlatformAdapter } from "@sppg2001/atomize-core/platforms/adapters/mock/mock.adapter";
import {
  listSprintParents,
  searchWorkItems,
  WORK_ITEM_SEARCH_LIMIT,
  WORK_ITEM_SEARCH_MAX,
} from "@sppg2001/atomize-core/services/work-item-search";
import { ConfigurationError } from "@sppg2001/atomize-core/utils/errors";

describe("buildWorkItemSearchWiql", () => {
  test("matches free text against the title, newest first", () => {
    const wiql = buildWorkItemSearchWiql({ text: "export", limit: 50 }, "MyProject");
    expect(wiql).toContain("[System.TeamProject] = 'MyProject'");
    expect(wiql).toContain("[System.Title] CONTAINS 'export'");
    expect(wiql).not.toContain("[System.Id] =");
    expect(wiql).toEndWith("ORDER BY [System.CreatedDate] DESC");
  });

  test("matches numeric text against the ID exactly or the title", () => {
    const wiql = buildWorkItemSearchWiql({ text: " 1234 ", limit: 50 }, "MyProject");
    expect(wiql).toContain("([System.Id] = 1234 OR [System.Title] CONTAINS '1234')");
  });

  test("escapes quotes in free text", () => {
    const wiql = buildWorkItemSearchWiql({ text: "user's profile", limit: 50 }, "MyProject");
    expect(wiql).toContain("[System.Title] CONTAINS 'user''s profile'");
  });

  test("ignores blank text", () => {
    const wiql = buildWorkItemSearchWiql({ text: "   ", limit: 50 }, "MyProject");
    expect(wiql).not.toContain("[System.Title]");
  });

  test("narrows by type, state, and excluded types", () => {
    const wiql = buildWorkItemSearchWiql(
      { workItemTypes: ["User Story", "Bug"], states: ["Active"], excludeWorkItemTypes: ["Task"], limit: 50 },
      "MyProject",
    );
    expect(wiql).toContain("[System.WorkItemType] IN ('User Story', 'Bug')");
    expect(wiql).toContain("[System.State] IN ('Active')");
    expect(wiql).toContain("[System.WorkItemType] NOT IN ('Task')");
  });

  test("limits to the team's resolved sprints and leaves out given states", () => {
    const wiql = buildWorkItemSearchWiql(
      { currentAndNextSprint: true, excludeStates: ["Closed", "Removed"], limit: 50 },
      "MyProject",
      ["MyProject\\Sprint 4", "MyProject\\Sprint 5"],
    );
    expect(wiql).toContain("[System.IterationPath] IN ('MyProject\\Sprint 4', 'MyProject\\Sprint 5')");
    expect(wiql).not.toContain("@CurrentIteration");
    expect(wiql).toContain("[System.State] NOT IN ('Closed', 'Removed')");
  });

  test("includes descendants of each area path and iteration", () => {
    const wiql = buildWorkItemSearchWiql(
      { areaPaths: ["MyProject\\Backend", "MyProject\\Web"], iterations: ["MyProject\\Sprint 1"], limit: 50 },
      "MyProject",
    );
    expect(wiql).toContain("([System.AreaPath] UNDER 'MyProject\\Backend' OR [System.AreaPath] UNDER 'MyProject\\Web')");
    expect(wiql).toContain("[System.IterationPath] UNDER 'MyProject\\Sprint 1'");
  });
});

describe("searchWorkItems", () => {
  let adapter: MockPlatformAdapter;

  beforeEach(async () => {
    adapter = new MockPlatformAdapter();
    await adapter.authenticate();
  });

  test("matches a title substring case-insensitively and summarises each Parent Work Item", async () => {
    const parents = await searchWorkItems(adapter, { text: "EXPORT" });
    expect(parents).toEqual([
      expect.objectContaining({ id: "STORY-007", title: "Implement data export feature", type: "User Story", state: "Active", taskCount: 1 }),
    ]);
  });

  test("matches an exact ID", async () => {
    const parents = await searchWorkItems(adapter, { text: "story-003" });
    expect(parents.map((parent) => parent.id)).toEqual(["STORY-003"]);
  });

  test("orders Parent Work Items newest first", async () => {
    const parents = await searchWorkItems(adapter, {});
    const dates = parents.map((parent) => parent.createdDate?.getTime() ?? 0);
    expect(dates).toEqual([...dates].sort((a, b) => b - a));
    expect(parents[0]?.id).toBe("STORY-006");
  });

  test("narrows by state, area path including descendants, and iteration", async () => {
    expect((await searchWorkItems(adapter, { states: ["Active"] })).map((parent) => parent.id).sort())
      .toEqual(["STORY-002", "STORY-007"]);
    expect((await searchWorkItems(adapter, { areaPaths: ["MyProject\\Frontend"] })).map((parent) => parent.id).sort())
      .toEqual(["STORY-002", "STORY-006"]);
    expect((await searchWorkItems(adapter, { areaPaths: ["MyProject"] })).length).toBe(7);
    expect((await searchWorkItems(adapter, { iterations: ["Sprint 24"] })).map((parent) => parent.id).sort())
      .toEqual(["STORY-003", "STORY-005", "STORY-006"]);
  });

  test("keeps only Parent Work Items that already have Tasks when asked", async () => {
    const parents = await searchWorkItems(adapter, { hasTasks: true });
    expect(parents.map((parent) => parent.id)).toEqual(["STORY-007"]);
  });

  test("caps the results", async () => {
    expect(await searchWorkItems(adapter, { limit: 2 })).toHaveLength(2);
    expect(WORK_ITEM_SEARCH_LIMIT).toBe(100);
  });
});

describe("listSprintParents", () => {
  let adapter: MockPlatformAdapter;

  beforeEach(async () => {
    adapter = new MockPlatformAdapter();
    await adapter.authenticate();
  });

  test("lists open Parent Work Items of the given types in the current and next sprint that have no Tasks yet, newest first", async () => {
    const parents = await listSprintParents(adapter, { workItemTypes: ["User Story"] });
    expect(parents.map((parent) => parent.id)).toEqual(["STORY-006", "STORY-005", "STORY-003", "STORY-001", "STORY-002", "STORY-004"]);
    expect(parents.every((parent) => parent.taskCount === 0)).toBe(true);
  });

  test("lists the sprint's Parent Work Items with or without Tasks, for finishing untouched and partly created Parent Work Items together", async () => {
    const parents = await listSprintParents(adapter, { workItemTypes: ["User Story"], tasks: "any" });
    expect(parents.map((parent) => parent.id)).toContain("STORY-007");
    expect(parents.map((parent) => parent.id)).toContain("STORY-001");
  });

  test("lists no Parent Work Items of a type the sprint doesn't contain", async () => {
    expect(await listSprintParents(adapter, { workItemTypes: ["Bug"] })).toEqual([]);
  });

  test("caps the results, and never beyond the Work Item Browser maximum", async () => {
    expect(await listSprintParents(adapter, { limit: 2 })).toHaveLength(2);
    expect(WORK_ITEM_SEARCH_MAX).toBe(500);
  });
});

describe("AzureDevOpsWorkItemRetrieval.search", () => {
  const item = (id: number, children: number) => ({
    id,
    fields: { "System.Title": `Parent Work Item ${id}`, "System.WorkItemType": "User Story", "System.State": "Active" },
    relations: Array.from({ length: children }, (_, index) => ({ rel: "System.LinkTypes.Hierarchy-Forward", url: `https://x/_apis/wit/workItems/${id * 100 + index}` })),
  });

  function stubApi(ids: number[], items: ReturnType<typeof item>[]) {
    const calls: { top?: number; fetched?: number[] } = {};
    const api = {
      queryByWiql: async (_wiql: unknown, _team: unknown, _precision: unknown, top?: number) => {
        calls.top = top;
        return { workItems: ids.map((id) => ({ id })) };
      },
      // Deliberately returns items out of order, as a batch fetch may.
      getWorkItems: async (requested: number[]) => {
        calls.fetched = requested;
        return [...items].reverse();
      },
    };
    return { api, calls };
  }

  test("keeps the newest-first query order and reports each Parent's Task count", async () => {
    const { api, calls } = stubApi([3, 2, 1], [item(3, 2), item(2, 0), item(1, 1)]);
    const parents = await new AzureDevOpsWorkItemRetrieval(api as never, { project: "P", team: "T" }).search({ limit: 50 });
    expect(parents.map((parent) => [parent.id, parent.childCount])).toEqual([["3", 2], ["2", 0], ["1", 1]]);
    expect(calls.top).toBe(50);
  });

  test("over-fetches candidates when keeping only Parent Work Items with Tasks, then caps", async () => {
    const { api, calls } = stubApi([4, 3, 2, 1], [item(4, 0), item(3, 1), item(2, 0), item(1, 3)]);
    const parents = await new AzureDevOpsWorkItemRetrieval(api as never, { project: "P", team: "T" }).search({ limit: 1, hasTasks: true });
    expect(calls.top).toBe(5000);
    expect(parents.map((parent) => parent.id)).toEqual(["3"]);
  });

  test("still fills the page when Parent Work Items with Tasks are few and far back", async () => {
    // 1000 candidates, only every 100th has Tasks: a 4x over-fetch would have found none of a page of 5.
    const ids = Array.from({ length: 1000 }, (_, index) => 1000 - index);
    const api = {
      queryByWiql: async () => ({ workItems: ids.map((id) => ({ id })) }),
      getWorkItems: async (requested: number[]) => requested.map((id) => item(id, id % 100 === 0 ? 1 : 0)),
    };
    const parents = await new AzureDevOpsWorkItemRetrieval(api as never, { project: "P", team: "T" }).search({ limit: 5, hasTasks: true });
    expect(parents.map((parent) => parent.id)).toEqual(["1000", "900", "800", "700", "600"]);
  });

  test("keeps only Parent Work Items without Tasks when asked", async () => {
    const { api } = stubApi([3, 2, 1], [item(3, 2), item(2, 0), item(1, 1)]);
    const parents = await new AzureDevOpsWorkItemRetrieval(api as never, { project: "P", team: "T" }).search({ limit: 50, hasTasks: false });
    expect(parents.map((parent) => parent.id)).toEqual(["2"]);
  });

  test("fetches Work Items in batches of at most 200", async () => {
    const ids = Array.from({ length: 450 }, (_, index) => 450 - index);
    const batches: number[] = [];
    const api = {
      queryByWiql: async () => ({ workItems: ids.map((id) => ({ id })) }),
      getWorkItems: async (requested: number[]) => {
        batches.push(requested.length);
        return requested.map((id) => item(id, 0));
      },
    };
    const parents = await new AzureDevOpsWorkItemRetrieval(api as never, { project: "P", team: "T" }).search({ limit: 450 });
    expect(batches).toEqual([200, 200, 50]);
    expect(parents).toHaveLength(450);
    expect(parents[0]?.id).toBe("450");
  });

  test("stops fetching once the page is full", async () => {
    const ids = Array.from({ length: 400 }, (_, index) => 400 - index);
    const batches: number[] = [];
    const api = {
      queryByWiql: async () => ({ workItems: ids.map((id) => ({ id })) }),
      getWorkItems: async (requested: number[]) => {
        batches.push(requested.length);
        return requested.map((id) => item(id, 0));
      },
    };
    await new AzureDevOpsWorkItemRetrieval(api as never, { project: "P", team: "T" }).search({ limit: 50, hasTasks: false });
    expect(batches).toEqual([200]);
  });

  test("lists the current sprint alone when the team has no next sprint", async () => {
    const { api } = stubApi([1], [item(1, 0)]);
    let wiql = "";
    api.queryByWiql = async (query: unknown) => {
      wiql = (query as { query: string }).query;
      return { workItems: [{ id: 1 }] };
    };
    const parents = await new AzureDevOpsWorkItemRetrieval(api as never, {
      project: "P",
      team: "T",
      sprintIterations: async () => ["P\\Sprint 9"],
    }).search({ limit: 50, currentAndNextSprint: true });

    expect(wiql).toContain("[System.IterationPath] IN ('P\\Sprint 9')");
    expect(parents.map((parent) => parent.id)).toEqual(["1"]);
  });

  test("lists nothing, without querying, when the team has no current sprint", async () => {
    let queried = false;
    const api = {
      queryByWiql: async () => {
        queried = true;
        return { workItems: [] };
      },
      getWorkItems: async () => [],
    };
    const parents = await new AzureDevOpsWorkItemRetrieval(api as never, {
      project: "P",
      team: "T",
      sprintIterations: async () => [],
    }).search({ limit: 50, currentAndNextSprint: true });

    expect(parents).toEqual([]);
    expect(queried).toBe(false);
  });

  test("requires a team to list the current and next sprint", async () => {
    const { api } = stubApi([], []);
    await expect(new AzureDevOpsWorkItemRetrieval(api as never, { project: "P", team: "" }).search({ limit: 50, currentAndNextSprint: true }))
      .rejects.toBeInstanceOf(ConfigurationError);
  });
});

describe("pickCurrentAndNextSprint", () => {
  const sprint = (path: string, timeFrame: number | string | undefined, start?: string) => ({
    path,
    attributes: { timeFrame, ...(start ? { startDate: new Date(start) } : {}) },
  });

  test("picks the current sprint and the earliest one after it", () => {
    expect(
      pickCurrentAndNextSprint([
        sprint("P\\Sprint 1", 0, "2026-10-01"),
        sprint("P\\Sprint 4", 2, "2026-12-01"),
        sprint("P\\Sprint 2", 1, "2026-11-01"),
        sprint("P\\Sprint 3", 2, "2026-11-15"),
      ]),
    ).toEqual(["P\\Sprint 2", "P\\Sprint 3"]);
  });

  test("returns only the current sprint when there is no future one", () => {
    expect(pickCurrentAndNextSprint([sprint("P\\Sprint 1", 0), sprint("P\\Sprint 2", 1)])).toEqual(["P\\Sprint 2"]);
  });

  test("returns nothing when there is no current sprint, even if a future one exists", () => {
    expect(pickCurrentAndNextSprint([sprint("P\\Sprint 1", 0), sprint("P\\Sprint 5", 2, "2027-01-01")])).toEqual([]);
    expect(pickCurrentAndNextSprint([])).toEqual([]);
  });

  test("reads the time frame whether it arrives as a number or a name", () => {
    expect(pickCurrentAndNextSprint([sprint("P\\Now", "current"), sprint("P\\Later", "future", "2027-01-01")])).toEqual([
      "P\\Now",
      "P\\Later",
    ]);
  });

  test("a future sprint without dates still counts as next, after dated ones", () => {
    expect(pickCurrentAndNextSprint([sprint("P\\Now", 1), sprint("P\\Undated", 2), sprint("P\\Dated", 2, "2027-01-01")])).toEqual([
      "P\\Now",
      "P\\Dated",
    ]);
  });
});
