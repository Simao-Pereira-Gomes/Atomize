import { describe, expect, test } from "bun:test";
import { AzureDevOpsWorkItemRetrieval } from "@sppg2001/atomize-core/platforms/adapters/azure-devops/work-item-retrieval";
import type { WorkItem } from "@sppg2001/atomize-core/platforms/interfaces/work-item.interface";
import { WorkItemErrorPolicy, WorkItemExpand } from "azure-devops-node-api/interfaces/WorkItemTrackingInterfaces";

const item = (id: number, children = 0) => ({
  id,
  fields: { "System.Title": `Parent Work Item ${id}`, "System.WorkItemType": "User Story", "System.State": "Active" },
  relations: Array.from({ length: children }, (_, index) => ({
    rel: "System.LinkTypes.Hierarchy-Forward",
    url: `https://x/_apis/wit/workItems/${id * 100 + index}`,
  })),
});

function stubApi(ids: number[], childrenOf: (id: number) => number = () => 0, delayMs = 0) {
  const batches: number[][] = [];
  const tops: Array<number | undefined> = [];
  let inFlight = 0;
  let peak = 0;
  const api = {
    queryByWiql: async (_wiql: unknown, _team: unknown, _precision?: unknown, top?: number) => {
      tops.push(top);
      return { workItems: ids.slice(0, top ?? ids.length).map((id) => ({ id })) };
    },
    getWorkItems: async (requested: number[]) => {
      batches.push(requested);
      inFlight++;
      peak = Math.max(peak, inFlight);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      inFlight--;
      return requested.map((id) => item(id, childrenOf(id)));
    },
  };
  return { api, batches, tops, peak: () => peak };
}

const range = (count: number) => Array.from({ length: count }, (_, index) => count - index);
const retrieval = (api: unknown) => new AzureDevOpsWorkItemRetrieval(api as never, { project: "P", team: "T" });

describe("AzureDevOpsWorkItemRetrieval.query with a limit", () => {
  test("fetches only up to the limit when nothing is filtered out after fetching", async () => {
    const { api, batches, tops } = stubApi(range(2000));

    const parents = await retrieval(api).query({ limit: 10 });

    expect(parents.map((s) => s.id)).toEqual(range(2000).slice(0, 10).map(String));
    expect(batches.map((b) => b.length)).toEqual([10]);
    expect(tops).toEqual([10]);
  });

  test("with excludeIfHasTasks, stops fetching once the limit is filled", async () => {
    // Every Parent Work Item has no Tasks, so the first 200 fill a limit of 10.
    const { api, batches, tops } = stubApi(range(2000));

    const parents = await retrieval(api).query({ limit: 10, excludeIfHasTasks: true });

    expect(parents).toHaveLength(10);
    expect(batches.map((b) => b.length)).toEqual([200]);
    expect(tops).toEqual([undefined]);
  });

  test("with excludeIfHasTasks, keeps fetching until enough Parent Work Items without Tasks are found", async () => {
    // Only every 300th Parent Work Item is free of Tasks.
    const { api } = stubApi(range(2000), (id) => (id % 300 === 0 ? 0 : 1));

    const parents = await retrieval(api).query({ limit: 3, excludeIfHasTasks: true });

    expect(parents.map((s) => s.id)).toEqual(["1800", "1500", "1200"]);
  });

  test("applies the limit to explicit Parent IDs too", async () => {
    const { api, batches } = stubApi([]);

    const parents = await retrieval(api).query({ workItemIds: ["5", "6", "7"], limit: 2 });

    expect(parents.map((s) => s.id)).toEqual(["5", "6"]);
    expect(batches).toEqual([[5, 6]]);
  });
});

describe("AzureDevOpsWorkItemRetrieval.query without a limit", () => {
  test("fetches every match in 200-item chunks, a few at a time, keeping query order", async () => {
    const { api, batches, peak } = stubApi(range(1000), () => 0, 5);

    const parents = await retrieval(api).query({});

    expect(batches.map((b) => b.length)).toEqual([200, 200, 200, 200, 200]);
    expect(peak()).toBe(3);
    expect(parents.map((s) => s.id)).toEqual(range(1000).map(String));
  });
});

describe("AzureDevOpsWorkItemRetrieval Parent Work Item fetch", () => {
  test("asks only for fields and relations, and still gives each Parent Work Item a link", async () => {
    const expands: unknown[] = [];
    const api = {
      queryByWiql: async () => ({ workItems: [{ id: 42 }] }),
      getWorkItems: async (ids: number[], _fields: unknown, _asOf: unknown, expand: unknown) => {
        expands.push(expand);
        return ids.map((id) => ({ ...item(id), fields: { ...item(id).fields, "System.TeamProject": "P" } }));
      },
    };

    const [parent] = await new AzureDevOpsWorkItemRetrieval(api as never, {
      project: "P",
      team: "T",
      organizationUrl: "https://dev.azure.com/org",
    }).query({});

    expect(expands).toEqual([WorkItemExpand.Relations]);
    expect(parent?.url).toBe("https://dev.azure.com/org/P/_workitems/edit/42");
  });
});

/**
 * Parent Work Items 1..n by ID, whose children are listed in `childrenOf` as [id, title, type]. Child Work
 * Items are served by the same getWorkItems; `childFetches` records each request for children.
 */
function parentsWithChildren(childrenOf: Record<number, Array<[number, string, string]>>) {
  const children = new Map(Object.values(childrenOf).flat().map(([id, title, type]) => [id, { title, type }]));
  const parentFetches: number[][] = [];
  const childFetches: number[][] = [];
  const api = {
    getWorkItems: async (requested: number[]) => {
      if (requested.every((id) => children.has(id))) {
        childFetches.push(requested);
        return requested.map((id) => ({
          id,
          fields: { "System.Title": children.get(id)?.title, "System.WorkItemType": children.get(id)?.type, "System.State": "New" },
        }));
      }
      parentFetches.push(requested);
      return requested.map((id) => ({
        id,
        fields: { "System.Title": `Parent Work Item ${id}`, "System.WorkItemType": "User Story", "System.State": "Active" },
        relations: (childrenOf[id] ?? []).map(([childId]) => ({
          rel: "System.LinkTypes.Hierarchy-Forward",
          url: `https://x/_apis/wit/workItems/${childId}`,
        })),
      }));
    },
  };
  return { api, parentFetches, childFetches };
}

describe("AzureDevOpsWorkItemRetrieval.query counting child Tasks by type", () => {
  const childrenOf: Record<number, Array<[number, string, string]>> = {
    1: [[101, "Login bug", "Bug"]],
    2: [[201, "Design", "Task"], [202, "Repro", "Bug"]],
    3: [],
  };

  test("with excludeIfHasTasks, keeps a Parent Work Item whose only children aren't of the Task type", async () => {
    const { api } = parentsWithChildren(childrenOf);

    const parents = await retrieval(api).query({ workItemIds: ["1", "2", "3"], excludeIfHasTasks: true, taskWorkItemTypes: ["Task"] });

    expect(parents.map((s) => s.id)).toEqual(["1", "3"]);
  });

  test("hands each excluded Parent Work Item to onExcluded with its child Tasks only", async () => {
    const { api } = parentsWithChildren(childrenOf);
    const excluded: WorkItem[] = [];

    await retrieval(api).query(
      { workItemIds: ["1", "2", "3"], excludeIfHasTasks: true, taskWorkItemTypes: ["Task"] },
      { onExcluded: (parent) => excluded.push(parent) },
    );

    expect(excluded.map((s) => [s.id, s.children?.map((c) => [c.id, c.title, c.type])])).toEqual([
      ["2", [["201", "Design", "Task"]]],
    ]);
  });

  test("with includeTaskChildren, fills in each Parent's child Tasks and excludes nothing", async () => {
    const { api } = parentsWithChildren(childrenOf);

    const parents = await retrieval(api).query({ workItemIds: ["1", "2", "3"], includeTaskChildren: true, taskWorkItemTypes: ["Task"] });

    expect(parents.map((s) => [s.id, s.children?.map((c) => c.title)])).toEqual([
      ["1", []],
      ["2", ["Design"]],
      ["3", []],
    ]);
  });

  test("with keepChildCount, childCount stays the count of every child relation", async () => {
    const { api } = parentsWithChildren(childrenOf);
    const query = { workItemIds: ["1", "2", "3"], includeTaskChildren: true, taskWorkItemTypes: ["Task"] };

    const kept = await retrieval(api).query({ ...query, keepChildCount: true });
    const relationCounts = await retrieval(api).query({ workItemIds: ["1", "2", "3"] });

    expect(kept.map((p) => p.childCount)).toEqual(relationCounts.map((p) => p.childCount));
    expect(kept.map((p) => p.children?.length)).toEqual([0, 1, 0]);
  });

  test("with includeTaskChildren, reads each child with its relations so its parent-link comment (provenance) comes back", async () => {
    const { api } = parentsWithChildren(childrenOf);
    const childExpands: unknown[] = [];
    const withComment = {
      getWorkItems: async (requested: number[], _f: unknown, _a: unknown, expand: unknown) => {
        const items = await api.getWorkItems(requested);
        if (requested.includes(201)) childExpands.push(expand);
        return items.map((item) =>
          item.id === 201 && expand === WorkItemExpand.Relations
            ? {
                ...item,
                fields: { ...item.fields, "Microsoft.VSTS.Scheduling.OriginalEstimate": 6 },
                relations: [{ rel: "System.LinkTypes.Hierarchy-Reverse", url: "https://x/_apis/wit/workItems/2", attributes: { comment: "Atomize 1 · template:x · run ab12cd34" } }],
              }
            : item,
        );
      },
    };

    const parents = await retrieval(withComment).query({ workItemIds: ["2"], includeTaskChildren: true, taskWorkItemTypes: ["Task"] });

    expect(childExpands).toEqual([WorkItemExpand.Relations]);
    expect(parents[0]?.children?.[0]?.parentLinkComment).toBe("Atomize 1 · template:x · run ab12cd34");
    // The planned-estimate field Plan Drift compares.
    expect(parents[0]?.children?.[0]?.customFields?.["Microsoft.VSTS.Scheduling.OriginalEstimate"]).toBe(6);
  });

  test("gives each child Task its web link, built from the organization and project", async () => {
    const { api } = parentsWithChildren(childrenOf);
    const withProject = {
      getWorkItems: async (requested: number[]) =>
        (await api.getWorkItems(requested)).map((item) => ({ ...item, fields: { ...item.fields, "System.TeamProject": "P" } })),
    };
    const linked = new AzureDevOpsWorkItemRetrieval(withProject as never, { project: "P", team: "T", organizationUrl: "https://dev.azure.com/org" });

    const parents = await linked.query({ workItemIds: ["2"], includeTaskChildren: true, taskWorkItemTypes: ["Task"] });

    expect(parents[0]?.children?.[0]?.url).toBe("https://dev.azure.com/org/P/_workitems/edit/201");
  });

  test("reads children only for Parent Work Items that have some, in one batch", async () => {
    const { api, childFetches } = parentsWithChildren(childrenOf);

    await retrieval(api).query({ workItemIds: ["1", "2", "3"], excludeIfHasTasks: true, taskWorkItemTypes: ["Task"] });

    expect(childFetches).toEqual([[101, 201, 202]]);
  });

  test("without Task types, counts every child as before and reads no children", async () => {
    const { api, childFetches } = parentsWithChildren(childrenOf);

    const parents = await retrieval(api).query({ workItemIds: ["1", "2", "3"], excludeIfHasTasks: true });

    expect(parents.map((s) => s.id)).toEqual(["3"]);
    expect(childFetches).toEqual([]);
  });

  test("with a limit, stops reading Parent Work Items once enough without Tasks are kept", async () => {
    const many: Record<number, Array<[number, string, string]>> = {};
    for (let id = 1; id <= 600; id++) many[id] = id % 2 === 0 ? [[10_000 + id, "Design", "Task"]] : [[10_000 + id, "Bug", "Bug"]];
    const { api, parentFetches } = parentsWithChildren(many);
    const ids = Array.from({ length: 600 }, (_, index) => String(index + 1));

    const parents = await retrieval(api).query({ workItemIds: ids, limit: 50, excludeIfHasTasks: true, taskWorkItemTypes: ["Task"] });

    expect(parents).toHaveLength(50);
    expect(parentFetches.map((b) => b.length)).toEqual([200]);
  });
});

/** Like Azure DevOps: a missing ID fails the batch unless the Omit error policy is asked for, which returns null for it. */
function apiWithExisting(existing: number[]) {
  return {
    getWorkItems: async (requested: number[], _fields: unknown, _asOf: unknown, _expand: unknown, errorPolicy: unknown) => {
      const missing = requested.filter((id) => !existing.includes(id));
      if (missing.length > 0 && errorPolicy !== WorkItemErrorPolicy.Omit) {
        throw new Error(`TF401232: Work item ${missing[0]} does not exist, or you do not have permissions to read it.`);
      }
      return requested.map((id) => (existing.includes(id) ? item(id) : null));
    },
  };
}

describe("AzureDevOpsWorkItemRetrieval fetch by ID with missing IDs", () => {
  const ids = ["1", "2", "3", "4", "5"];

  test("processes the IDs that exist and reports the missing one", async () => {
    const missing: number[] = [];
    const parents = await retrieval(apiWithExisting([1, 2, 4, 5])).query(
      { workItemIds: ids },
      { onMissing: (found) => missing.push(...found) },
    );

    expect(parents.map((parent) => parent.id)).toEqual(["1", "2", "4", "5"]);
    expect(missing).toEqual([3]);
  });

  test("fails naming every ID when none exist", async () => {
    const missing: number[] = [];
    const run = retrieval(apiWithExisting([])).query({ workItemIds: ids }, { onMissing: (found) => missing.push(...found) });

    await expect(run).rejects.toThrow(/1, 2, 3, 4, 5/);
  });

  test("reports nothing when every ID exists", async () => {
    const missing: number[] = [];
    const parents = await retrieval(apiWithExisting([1, 2, 3, 4, 5])).query(
      { workItemIds: ids },
      { onMissing: (found) => missing.push(...found) },
    );

    expect(parents).toHaveLength(5);
    expect(missing).toEqual([]);
  });
});
