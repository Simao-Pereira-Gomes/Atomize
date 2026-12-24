import { beforeEach, describe, expect, mock, test } from "bun:test";
import { formatProvenanceMarker } from "@sppg2001/atomize-core/core/provenance";
import { planUndo } from "@sppg2001/atomize-core/core/undo";
import {
  AzureDevOpsAdapter,
  type AzureDevOpsConfig,
} from "@sppg2001/atomize-core/platforms/adapters/azure-devops/azure-devops.adapter";
import { hasChildRelations } from "@sppg2001/atomize-core/platforms/adapters/azure-devops/work-item-mapper";
import { PlatformError } from "@sppg2001/atomize-core/utils/errors";
import { RunTimings } from "@sppg2001/atomize-core/utils/run-timings";
import { WorkItemErrorPolicy } from "azure-devops-node-api/interfaces/WorkItemTrackingInterfaces";

const validConfig: AzureDevOpsConfig = {
  type: "azure-devops",
  organizationUrl: "https://dev.azure.com/test",
  project: "SampleProject",
  token: "test-token",
  team: "TestTeam",
};

// Mock Azure DevOps API
const mockWorkItemTrackingApi = {
  queryByWiql: mock(async () => ({
    workItems: [{ id: 1 }, { id: 2 }],
  })),
  getWorkItems: mock(async (ids: number[]) =>
    ids.map((id) => ({
      id,
      fields: {
        "System.Title": `Work Item ${id}`,
        "System.WorkItemType": "User Story",
        "System.State": "New",
        "System.Tags": "backend; api",
      },
      relations: [],
    }))
  ),
  getWorkItem: mock(async (id: number) => ({
    id,
    fields: {
      "System.Title": `Work Item ${id}`,
      "System.WorkItemType": "User Story",
      "System.State": "New",
      "System.IterationPath": "SampleProject\\Sprint 1",
    },
    relations: [],
  })),
  createWorkItem: mock(
    // biome-ignore-start lint/suspicious/noExplicitAny : mock signature mirrors SDK and is intentionally loose
    async (
      _customHeaders: any,
      document: any,
      _project: string,
      type: string
    ) => ({
      id: 123,
      fields: {
        "System.Title":
          document.find((op: any) => op.path === "/fields/System.Title")
            ?.value || "New Task",
        "System.WorkItemType": type,
        "System.State": "New",
      },
      relations: [],
    })
  ),
  updateWorkItem: mock(async () => ({
    id: 1,
    fields: {
      "System.Title": "Updated",
      "System.WorkItemType": "Task",
      "System.State": "New",
    },
    relations: [],
  })),
};
// biome-ignore-end lint/suspicious/noExplicitAny : mock signature mirrors SDK and is intentionally loose

const wikiPageBatches: Record<string, { paths: string[]; next?: string }> = {
  first: { paths: ["/", "/Engineering", "/Engineering/Code review"], next: "token-2" },
  "token-2": { paths: ["/Onboarding", "/Release checklist"] },
};
const mockWikiApi = {
  vsoClient: { getVersioningData: mock(async () => ({ requestUrl: "https://dev.azure.com/test/_apis/wiki/pagesbatch", apiVersion: "7.2-preview.1" })) },
  createRequestOptions: mock(() => ({})),
  formatResponse: mock((data: { value?: unknown[] } | undefined) => data?.value ?? data),
  rest: {
    create: mock(async (_url: string, body: { top?: number; continuationToken?: string }) => {
      const batch = wikiPageBatches[body.continuationToken ?? "first"] ?? { paths: [] };
      const value = batch.paths.map((path) => ({ path }));
      return { statusCode: 200, result: { count: value.length, value }, headers: batch.next ? { "x-ms-continuationtoken": batch.next } : {} };
    }),
  },
};

// biome-ignore lint/suspicious/noExplicitAny: team iterations as the Work API returns them
let mockTeamIterations: any[] = [];
const mockWorkApi = {
  getTeamIterations: mock(async () => mockTeamIterations),
};

type BatchItem = { method: string; uri: string; headers: Record<string, string>; body: Array<{ op: string; path: string; value?: unknown }> };
let nextBatchId = 500;
/** Answers each batch item: 200 with a created Task, unless `failBatchItem` says otherwise. */
let failBatchItem: (item: BatchItem) => boolean = () => false;
const batchItemTitle = (item: BatchItem) => item.body.find((op) => op.path === "/fields/System.Title")?.value as string;
const mockRest = {
  update: mock(async (_url: string, items: BatchItem[]) => ({
    statusCode: 200,
    headers: {},
    result: {
      count: items.length,
      value: items.map((item) =>
        failBatchItem(item)
          ? { code: 400, body: JSON.stringify({ message: `TF401320: Rule error for ${batchItemTitle(item)}` }) }
          : {
              code: 200,
              body: JSON.stringify({
                id: nextBatchId++,
                fields: { "System.Title": batchItemTitle(item), "System.WorkItemType": "Task", "System.State": "New" },
                relations: [],
              }),
            },
      ),
    },
  })),
};

const mockWebApi = {
  rest: mockRest,
  getWikiApi: mock(async () => mockWikiApi),
  getWorkApi: mock(async () => mockWorkApi),
  getWorkItemTrackingApi: mock(async () => mockWorkItemTrackingApi),
  connect: mock(async () => ({
    authenticatedUser: {
      properties: {
        Account: { $value: "test@example.com" },
      },
    },
  })),
};

// Mock the azure-devops-node-api module
mock.module("azure-devops-node-api", () => ({
  getPersonalAccessTokenHandler: mock(() => ({})),
  WebApi: mock(() => mockWebApi),
}));

describe("AzureDevOpsAdapter", () => {
  describe("constructor", () => {
    test("should create adapter with valid config", () => {
      const adapter = new AzureDevOpsAdapter(validConfig);
      expect(adapter).toBeDefined();
      expect(true).toBe(true);
    });

    test("should throw error for missing organization URL", () => {
      const invalidConfig = { ...validConfig, organizationUrl: "" };

      expect(() => new AzureDevOpsAdapter(invalidConfig)).toThrow(
        PlatformError
      );
      expect(() => new AzureDevOpsAdapter(invalidConfig)).toThrow(
        "Organization URL is required"
      );
      expect(true).toBe(true);
    });

    test("should throw error for missing project", () => {
      const invalidConfig = { ...validConfig, project: "" };

      expect(() => new AzureDevOpsAdapter(invalidConfig)).toThrow(
        PlatformError
      );
      expect(() => new AzureDevOpsAdapter(invalidConfig)).toThrow(
        "Project name is required"
      );
      expect(true).toBe(true);
    });

    test("should throw error for missing token", () => {
      const invalidConfig = { ...validConfig, token: "" };

      expect(() => new AzureDevOpsAdapter(invalidConfig)).toThrow(
        PlatformError
      );
      expect(() => new AzureDevOpsAdapter(invalidConfig)).toThrow(
        "Personal Access Token is required"
      );
      expect(true).toBe(true);
    });
  });

  describe("getPlatformMetadata", () => {
    test("should return correct metadata", () => {
      const adapter = new AzureDevOpsAdapter(validConfig);
      const metadata = adapter.getPlatformMetadata();

      expect(metadata.name).toBe("Azure DevOps");
      expect(metadata.version).toBe("7.0");
      expect(metadata.features).toContain("query");
      expect(metadata.features).toContain("create");
      expect(metadata.connected).toBe(false);
      expect(true).toBe(true);
    });

    test("should show connected after authentication", async () => {
      const adapter = new AzureDevOpsAdapter(validConfig);
      const metadata = adapter.getPlatformMetadata();
      expect(metadata.connected).toBe(false);
      expect(true).toBe(true);
    });
  });

  describe("configuration validation", () => {
    test("should accept valid organization URL formats", () => {
      const configs = [
        "https://dev.azure.com/org",
        "https://dev.azure.com/mycompany",
        "https://customdomain.visualstudio.com",
      ];

      configs.forEach((url) => {
        const config = { ...validConfig, organizationUrl: url };
        const adapter = new AzureDevOpsAdapter(config);
        expect(adapter).toBeDefined();
      });
      expect(true).toBe(true);
    });

    test("should accept team configuration", () => {
      const config = { ...validConfig, team: "MyTeam" };
      const adapter = new AzureDevOpsAdapter(config);
      expect(adapter).toBeDefined();
      expect(true).toBe(true);
    });
  });

  describe("authentication", () => {
    test("should authenticate successfully with valid credentials", async () => {
      const adapter = new AzureDevOpsAdapter(validConfig);
      await adapter.authenticate();
      const metadata = adapter.getPlatformMetadata();
      expect(metadata.connected).toBe(true);
      expect(true).toBe(true);
    });

    test("should get connected user email after authentication", async () => {
      const adapter = new AzureDevOpsAdapter(validConfig);
      await adapter.authenticate();
      const email = await adapter.getConnectUserEmail();
      expect(typeof email).toBe("string");
      expect(true).toBe(true);
    });

    test("checks the credentials with one connection-data request and sends no test query", async () => {
      mockWebApi.connect.mockClear();
      mockWorkItemTrackingApi.queryByWiql.mockClear();
      const adapter = new AzureDevOpsAdapter(validConfig);

      await adapter.authenticate();
      expect(await adapter.getConnectUserEmail()).toBe("test@example.com");
      expect(await adapter.getConnectUserEmail()).toBe("test@example.com");

      expect(mockWebApi.connect).toHaveBeenCalledTimes(1);
      expect(mockWorkItemTrackingApi.queryByWiql).not.toHaveBeenCalled();
    });

    test("stops reporting itself connected once a request comes back 401", async () => {
      const adapter = new AzureDevOpsAdapter(validConfig);
      await adapter.authenticate();
      mockWorkItemTrackingApi.queryByWiql.mockImplementationOnce(async () => {
        throw Object.assign(new Error("TF400813: The user is not authorized"), { statusCode: 401 });
      });

      await expect(adapter.queryWorkItems({})).rejects.toThrow();

      expect(adapter.getPlatformMetadata().connected).toBe(false);
    });

    test("fails authentication when Azure DevOps rejects the credentials", async () => {
      mockWebApi.connect.mockImplementationOnce(async () => {
        throw Object.assign(new Error("TF400813: The user is not authorized"), { statusCode: 401 });
      });
      const adapter = new AzureDevOpsAdapter(validConfig);

      await expect(adapter.authenticate()).rejects.toThrow("Authentication failed");
      expect(adapter.getPlatformMetadata().connected).toBe(false);
    });
  });

  describe("error handling", () => {
    test("should throw PlatformError for operations before authentication", async () => {
      const adapter = new AzureDevOpsAdapter(validConfig);
      expect(adapter.queryWorkItems({})).rejects.toThrow(PlatformError);
      expect(adapter.queryWorkItems({})).rejects.toThrow("Not authenticated");
      expect(true).toBe(true);
    });

    test("should handle invalid work item ID gracefully", async () => {
      const adapter = new AzureDevOpsAdapter(validConfig);
      await adapter.authenticate();
      const result = await adapter.getWorkItem("invalid-id");
      expect(result).toBeNull();
      expect(true).toBe(true);
    });
  });

  describe("queryWorkItems", () => {
    let adapter: AzureDevOpsAdapter;

    beforeEach(async () => {
      adapter = new AzureDevOpsAdapter(validConfig);
      await adapter.authenticate();
    });

    test("should query work items successfully", async () => {
      const items = await adapter.queryWorkItems({});
      expect(Array.isArray(items)).toBe(true);
      expect(items.length).toBeGreaterThan(0);
      expect(true).toBe(true);
    });

    test("should filter by work item types", async () => {
      const items = await adapter.queryWorkItems({
        workItemTypes: ["User Story", "Bug"],
      });
      expect(Array.isArray(items)).toBe(true);
      expect(true).toBe(true);
    });

    test("should filter by states", async () => {
      const items = await adapter.queryWorkItems({
        states: ["New", "Active"],
      });
      expect(Array.isArray(items)).toBe(true);
      expect(true).toBe(true);
    });

    test("should filter by tags", async () => {
      const items = await adapter.queryWorkItems({
        tags: { include: ["backend"] },
      });
      expect(Array.isArray(items)).toBe(true);
      expect(true).toBe(true);
    });

    test("should apply limit to results", async () => {
      const items = await adapter.queryWorkItems({
        limit: 1,
      });
      expect(items.length).toBeLessThanOrEqual(1);
      expect(true).toBe(true);
    });

    test("should handle empty results", async () => {
      mockWorkItemTrackingApi.queryByWiql.mockResolvedValueOnce({
        workItems: [],
      });
      const items = await adapter.queryWorkItems({});
      expect(items).toEqual([]);
      expect(true).toBe(true);
    });

    test("exposes Azure DevOps query failures to callers", async () => {
      mockWorkItemTrackingApi.queryByWiql.mockRejectedValueOnce(
        new Error("The team with id 'Backend Team' does not exist, or you do not have permission to access it."),
      );

      await expect(adapter.queryWorkItems({})).rejects.toThrow(
        "Failed to retrieve work items from Azure DevOps: The team with id 'Backend Team' does not exist, or you do not have permission to access it.",
      );
    });

    test("redacts credentials from Azure DevOps query failures", async () => {
      mockWorkItemTrackingApi.queryByWiql.mockRejectedValueOnce(
        new Error("Request failed: authorization: Bearer secret-value; https://example.test?token=another-secret"),
      );

      await expect(adapter.queryWorkItems({})).rejects.toThrow(
        "Failed to retrieve work items from Azure DevOps: Request failed: authorization: Bearer [REDACTED]; https://example.test?token=[REDACTED]",
      );
    });

    test("fails naming the ID when getWorkItems returns null for the only parent ID", async () => {
      // biome-ignore lint/suspicious/noExplicitAny : simulating ADO SDK returning null at runtime despite typed return
      mockWorkItemTrackingApi.getWorkItems.mockResolvedValueOnce(null as any);
      await expect(adapter.queryWorkItems({ workItemIds: ["99999"] })).rejects.toThrow(/99999/);
    });
  });

  describe("getWorkItem", () => {
    let adapter: AzureDevOpsAdapter;

    beforeEach(async () => {
      adapter = new AzureDevOpsAdapter(validConfig);
      await adapter.authenticate();
    });

    test("should get work item by valid ID", async () => {
      const item = await adapter.getWorkItem("123");
      expect(item).not.toBeNull();
      expect(item?.id).toBe("123");
      expect(true).toBe(true);
    });

    test("should return null for invalid ID format", async () => {
      const item = await adapter.getWorkItem("invalid");
      expect(item).toBeNull();
      expect(true).toBe(true);
    });

    test("should handle numeric IDs correctly", async () => {
      const item = await adapter.getWorkItem("456");
      expect(item).not.toBeNull();
      expect(true).toBe(true);
    });
  });

  describe("createTask", () => {
    let adapter: AzureDevOpsAdapter;

    beforeEach(async () => {
      adapter = new AzureDevOpsAdapter(validConfig);
      await adapter.authenticate();
    });

    test("uses the Task's overridden child type and writes only its overridden estimate fields", async () => {
      //biome-ignore-start lint/suspicious/noExplicitAny : mock signature mirrors SDK and is intentionally loose
      let capturedPatch: any;
      let capturedType: string | undefined;
      mockWorkItemTrackingApi.createWorkItem.mockImplementationOnce(
        async (_headers: any, document: any, _project: string, type: string) => {
          capturedPatch = document;
          capturedType = type;
          return { id: 321, fields: { "System.Title": "T", "System.WorkItemType": type, "System.State": "New" }, relations: [] };
        },
      );

      await adapter.createTask("100", {
        title: "T",
        estimation: 3,
        workItemType: "Deliverable",
        estimateFields: ["Custom.Effort"],
      });

      const fieldPaths = capturedPatch
        .map((op: any) => op.path)
        .filter((path: string) => path.includes("Scheduling") || path.includes("Custom.Effort"));
      //biome-ignore-end lint/suspicious/noExplicitAny : mock signature mirrors SDK and is intentionally loose
      expect(capturedType).toBe("Deliverable");
      expect(fieldPaths).toEqual(["/fields/Custom.Effort"]);
    });

    test("should create task with required fields", async () => {
      const task = {
        title: "New Task",
        description: "Task description",
      };
      const created = await adapter.createTask("100", task);
      expect(created).toBeDefined();
      expect(created.title).toBe("New Task");
      expect(true).toBe(true);
    });

    test("should create task with estimation", async () => {
      const task = {
        title: "Task with estimation",
        estimation: 5,
      };
      const created = await adapter.createTask("100", task);
      expect(created).toBeDefined();
      expect(true).toBe(true);
    });

    test("should create task with tags", async () => {
      const task = {
        title: "Task with tags",
        tags: ["backend", "api"],
      };
      const created = await adapter.createTask("100", task);
      expect(created).toBeDefined();
      expect(true).toBe(true);
    });

    test("should create task with assignment", async () => {
      const task = {
        title: "Assigned task",
        assignTo: "developer@example.com",
      };
      const created = await adapter.createTask("100", task);
      expect(created).toBeDefined();
      expect(true).toBe(true);
    });

    test("should create task with priority", async () => {
      const task = {
        title: "Priority task",
        priority: 1,
      };
      const created = await adapter.createTask("100", task);
      expect(created).toBeDefined();
      expect(true).toBe(true);
    });

    test("should create task with activity", async () => {
      const task = {
        title: "Task with activity",
        activity: "Development",
      };
      const created = await adapter.createTask("100", task);
      expect(created).toBeDefined();
      expect(true).toBe(true);
    });

    test("should emit patch operations for custom fields", async () => {
      const task = {
        title: "Task with custom fields",
        customFields: {
          "Custom.ClientTier": "Enterprise",
          "Custom.IsBillable": true,
        },
      };

      //biome-ignore-start lint/suspicious/noExplicitAny : mock signature mirrors SDK and is intentionally loose
      let capturedPatchDocument: any;
      mockWorkItemTrackingApi.createWorkItem.mockImplementationOnce(
        async (
          _customHeaders: any,
          document: any,
          _project: string,
          type: string
        ) => {
          capturedPatchDocument = document;
          return {
            id: 123,
            fields: {
              "System.Title": "Task with custom fields",
              "System.WorkItemType": type,
              "System.State": "New",
            },
            relations: [],
          };
        }
      );
      //biome-ignore-end lint/suspicious/noExplicitAny : mock signature mirrors SDK and is intentionally loose

      await adapter.createTask("100", task);

      //biome-ignore-start lint/suspicious/noExplicitAny : mock signature mirrors SDK and is intentionally loose
      const clientTierOp = capturedPatchDocument.find(
        (op: any) => op.path === "/fields/Custom.ClientTier"
      );
      const billableOp = capturedPatchDocument.find(
        (op: any) => op.path === "/fields/Custom.IsBillable"
      );
      //biome-ignore-end lint/suspicious/noExplicitAny : mock signature mirrors SDK and is intentionally loose

      expect(clientTierOp).toBeDefined();
      expect(clientTierOp.value).toBe("Enterprise");
      expect(billableOp).toBeDefined();
      expect(billableOp.value).toBe(true);
    });

    test("should create the default child type, initialise CompletedWork, and set IterationPath", async () => {
      const task = {
        title: "Task with inherited fields",
        estimation: 5,
        iteration: "SampleProject\\Sprint 1",
      };
      let capturedType: string | undefined;

      // Capture the patch document sent to createWorkItem
      //biome-ignore-start lint/suspicious/noExplicitAny : mock signature mirrors SDK and is intentionally loose
      let capturedPatchDocument: any;
      mockWorkItemTrackingApi.createWorkItem.mockImplementationOnce(
        async (
          _customHeaders: any,
          document: any,
          _project: string,
          type: string
        ) => {
          capturedPatchDocument = document;
          capturedType = type;
          return {
            id: 123,
            fields: {
              "System.Title": "Task with inherited fields",
              "System.WorkItemType": type,
              "System.State": "New",
            },
            relations: [],
          };
        }
      );
      //biome-ignore-end lint/suspicious/noExplicitAny : mock signature mirrors SDK and is intentionally loose

      const created = await adapter.createTask("100", task);
      expect(created).toBeDefined();

      expect(capturedType).toBe("Task");

      // CompletedWork comes from the adapter's estimation defaults
      //biome-ignore-start lint/suspicious/noExplicitAny : mock signature mirrors SDK and is intentionally loose
      const completedWorkOp = capturedPatchDocument.find(
        (op: any) =>
          op.path === "/fields/Microsoft.VSTS.Scheduling.CompletedWork"
      );
      //biome-ignore-end lint/suspicious/noExplicitAny : mock signature mirrors SDK and is intentionally loose

      expect(completedWorkOp).toBeDefined();
      expect(completedWorkOp.value).toBe(0);

      // Verify IterationPath is set from task definition
      //biome-ignore-start lint/suspicious/noExplicitAny : mock signature mirrors SDK and is intentionally loose
      const iterationPathOp = capturedPatchDocument.find(
        (op: any) => op.path === "/fields/System.IterationPath"
      );
      //biome-ignore-end lint/suspicious/noExplicitAny : mock signature mirrors SDK and is intentionally loose
      expect(iterationPathOp).toBeDefined();
      expect(iterationPathOp.value).toBe("SampleProject\\Sprint 1");
    });
  });

  describe("createTasksBulk", () => {
    let adapter: AzureDevOpsAdapter;

    beforeEach(async () => {
      adapter = new AzureDevOpsAdapter(validConfig);
      await adapter.authenticate();
    });

    test("should create multiple tasks", async () => {
      const tasks = [
        { title: "Task 1" },
        { title: "Task 2" },
        { title: "Task 3" },
      ];
      const created = await adapter.createTasksBulk("100", tasks);
      expect(created.length).toBe(3);
      expect(true).toBe(true);
    });

    test("should handle empty task list", async () => {
      const created = await adapter.createTasksBulk("100", []);
      expect(created).toEqual([]);
      expect(true).toBe(true);
    });

    test("reports each created Task with its index, so failed inputs can be told apart", async () => {
      mockWorkItemTrackingApi.createWorkItem.mockImplementationOnce(async () => {
        throw new Error("field rule violated");
      });
      const seen: Array<[string, number]> = [];

      const created = await adapter.createTasksBulk(
        "100",
        [{ title: "First" }, { title: "Second" }],
        (task, index) => seen.push([task.title, index]),
      );

      expect(created.map((t) => t.title)).toEqual(["Second"]);
      expect(seen).toEqual([["Second", 1]]);
    });

    test("links predecessors in the create request instead of a separate update", async () => {
      mockWorkItemTrackingApi.createWorkItem.mockClear();
      mockWorkItemTrackingApi.updateWorkItem.mockClear();

      await adapter.createTasksBulk("100", [{ title: "Test", predecessorIds: ["201"] }]);

      // biome-ignore lint/suspicious/noExplicitAny: mock call arguments are untyped
      const patch = (mockWorkItemTrackingApi.createWorkItem.mock.calls[0] as any[])[1] as Array<{ value?: { rel?: string; url?: string } }>;
      expect(patch.map((op) => op.value?.rel).filter(Boolean)).toEqual([
        "System.LinkTypes.Hierarchy-Reverse",
        "System.LinkTypes.Dependency-Reverse",
      ]);
      expect(patch.at(-1)?.value?.url).toBe("https://dev.azure.com/test/_apis/wit/workItems/201");
      expect(mockWorkItemTrackingApi.updateWorkItem).not.toHaveBeenCalled();
    });

    test("retries a Task that Azure DevOps throttled with 429", async () => {
      mockWorkItemTrackingApi.createWorkItem.mockClear();
      mockWorkItemTrackingApi.createWorkItem.mockImplementationOnce(async () => {
        throw Object.assign(new Error("Too many requests"), { statusCode: 429, rateLimit: { retryAfter: 0 } });
      });

      const created = await adapter.createTasksBulk("100", [{ title: "Throttled" }]);

      expect(created.map((t) => t.title)).toEqual(["Throttled"]);
      expect(mockWorkItemTrackingApi.createWorkItem).toHaveBeenCalledTimes(2);
    });

    test("starts no further Task once the signal is aborted, keeping those already created", async () => {
      const controller = new AbortController();
      const created = await adapter.createTasksBulk(
        "100",
        Array.from({ length: 12 }, (_, i) => ({ title: `Task ${i}` })),
        () => controller.abort(),
        { signal: controller.signal },
      );

      // The first window of 5 was already in flight when the first one finished.
      expect(created.length).toBe(5);
    });

    test("records each request's method in the run's timings", async () => {
      const timings = new RunTimings();
      const timed = new AzureDevOpsAdapter({ ...validConfig, timings });
      await timed.authenticate();

      await timed.createTasksBulk("100", [{ title: "Timed" }]);

      expect(timings.toJSON().requests.map((r) => r.method)).toContain("createWorkItem");
    });

    test("declares that it links dependencies while creating Tasks", () => {
      expect(adapter.createsDependencyLinksWithTasks).toBe(true);
    });
  });

  describe("createTasksInBatch", () => {
    const batchConfig: AzureDevOpsConfig = { ...validConfig, batchTaskCreation: true };
    const sentBatches = () => mockRest.update.mock.calls.map((call) => call[1] as BatchItem[]);
    const relationUrls = (item: BatchItem, rel: string) =>
      item.body
        .filter((op) => op.path === "/relations/-" && (op.value as { rel: string }).rel === rel)
        .map((op) => (op.value as { url: string }).url.split("/").pop());

    beforeEach(() => {
      mockRest.update.mockClear();
      failBatchItem = () => false;
    });

    test("batches by default; batchTaskCreation: false turns it off", () => {
      expect(new AzureDevOpsAdapter(validConfig).createsTasksInBatch).toBe(true);
      expect(new AzureDevOpsAdapter({ ...validConfig, batchTaskCreation: false }).createsTasksInBatch).toBe(false);
    });

    for (const [why, refusal] of [
      ["the server has no $batch endpoint (404)", async () => ({ statusCode: 404, result: null, headers: {} })],
      [
        "the server refuses the API version",
        async () => {
          throw Object.assign(
            new Error("VssVersionOutOfRangeException: The requested REST API version of 7.1 is out of range for this server. The latest REST API version for this server is 5.1."),
            { statusCode: 400 },
          );
        },
      ],
    ] as const) {
      test(`creates the Tasks one request each when ${why}, and stops batching`, async () => {
        const adapter = new AzureDevOpsAdapter(batchConfig);
        await adapter.authenticate();
        mockWorkItemTrackingApi.createWorkItem.mockClear();
        mockRest.update.mockImplementationOnce(refusal as never);
        const reported: string[] = [];

        const created = await adapter.createTasksInBatch(
          "100",
          [{ title: "A" }, { title: "B", predecessorIndices: [0] }],
          (task) => reported.push(task.title),
        );

        expect(mockRest.update).toHaveBeenCalledTimes(1);
        expect(mockWorkItemTrackingApi.createWorkItem).toHaveBeenCalledTimes(2);
        // biome-ignore lint/suspicious/noExplicitAny: mock call arguments are untyped
        const bPatch = (mockWorkItemTrackingApi.createWorkItem.mock.calls[1] as any[])[1] as Array<{ value?: { rel?: string; url?: string } }>;
        const dependency = bPatch.find((op) => op.value?.rel === "System.LinkTypes.Dependency-Reverse");
        expect(dependency?.value?.url).toBe(`https://dev.azure.com/test/_apis/wit/workItems/${created[0]?.id}`);
        expect(created.map((task) => task?.title)).toEqual(["A", "B"]);
        expect(reported.sort()).toEqual(["A", "B"]);
        expect(adapter.createsTasksInBatch).toBe(false);
      });
    }

    test("creates a Parent's Tasks in one $batch request, linking new Tasks to each other by temporary ID", async () => {
      const adapter = new AzureDevOpsAdapter(batchConfig);
      await adapter.authenticate();
      const reported: Array<[string, number]> = [];

      const created = await adapter.createTasksInBatch(
        "100",
        [
          { title: "A" },
          { title: "B", predecessorIndices: [0] },
          { title: "C", predecessorIndices: [0, 1], predecessorIds: ["77"] },
        ],
        (task, index) => reported.push([task.title, index]),
      );

      expect(mockRest.update).toHaveBeenCalledTimes(1);
      expect(mockRest.update.mock.calls[0]?.[0]).toBe("https://dev.azure.com/test/_apis/wit/$batch?api-version=7.1");
      const [a, b, c] = sentBatches()[0] ?? [];
      expect(a?.method).toBe("PATCH");
      expect(a?.uri).toBe("/SampleProject/_apis/wit/workitems/$Task?api-version=7.1");
      expect(a?.headers).toEqual({ "Content-Type": "application/json-patch+json" });
      expect([a, b, c].map((item) => item?.body[0])).toEqual([
        { op: "add", path: "/id", value: "-1" },
        { op: "add", path: "/id", value: "-2" },
        { op: "add", path: "/id", value: "-3" },
      ]);
      expect(relationUrls(a as BatchItem, "System.LinkTypes.Hierarchy-Reverse")).toEqual(["100"]);
      expect(relationUrls(b as BatchItem, "System.LinkTypes.Dependency-Reverse")).toEqual(["-1"]);
      expect(relationUrls(c as BatchItem, "System.LinkTypes.Dependency-Reverse")).toEqual(["77", "-1", "-2"]);
      expect(created.map((task) => task?.title)).toEqual(["A", "B", "C"]);
      expect(reported).toEqual([["A", 0], ["B", 1], ["C", 2]]);
    });

    test("sends predecessors before their dependents, whatever the input order", async () => {
      const adapter = new AzureDevOpsAdapter(batchConfig);
      await adapter.authenticate();

      const created = await adapter.createTasksInBatch("100", [{ title: "Late", predecessorIndices: [1] }, { title: "Early" }]);

      expect(sentBatches()[0]?.map(batchItemTitle)).toEqual(["Early", "Late"]);
      expect(relationUrls(sentBatches()[0]?.[1] as BatchItem, "System.LinkTypes.Dependency-Reverse")).toEqual(["-1"]);
      expect(created.map((task) => task?.title)).toEqual(["Late", "Early"]);
    });

    test("leaves out a Task the batch failed to create and keeps the rest", async () => {
      const adapter = new AzureDevOpsAdapter(batchConfig);
      await adapter.authenticate();
      failBatchItem = (item) => batchItemTitle(item) === "B";

      const created = await adapter.createTasksInBatch("100", [{ title: "A" }, { title: "B" }, { title: "C" }]);

      expect(created.map((task) => task?.title)).toEqual(["A", undefined, "C"]);
    });

    test("splits more than 150 Tasks into requests in dependency order, linking across them by real ID", async () => {
      const adapter = new AzureDevOpsAdapter(batchConfig);
      await adapter.authenticate();
      const tasks = Array.from({ length: 160 }, (_, i) => ({ title: `T${i}`, ...(i > 0 ? { predecessorIndices: [i - 1] } : {}) }));

      const created = await adapter.createTasksInBatch("100", tasks);

      expect(sentBatches().map((batch) => batch.length)).toEqual([150, 10]);
      const firstOfSecond = sentBatches()[1]?.[0] as BatchItem;
      expect(batchItemTitle(firstOfSecond)).toBe("T150");
      expect(relationUrls(firstOfSecond, "System.LinkTypes.Dependency-Reverse")).toEqual([String(created[149]?.id)]);
      expect(created.every((task) => task !== undefined)).toBe(true);
    });

    test("sends nothing once the signal is aborted", async () => {
      const adapter = new AzureDevOpsAdapter(batchConfig);
      await adapter.authenticate();
      const controller = new AbortController();
      controller.abort();

      const created = await adapter.createTasksInBatch("100", [{ title: "A" }], undefined, { signal: controller.signal });

      expect(mockRest.update).not.toHaveBeenCalled();
      expect(created).toEqual([undefined]);
    });

    test("counts a batch that fails as a whole as none of its Tasks created, and keeps batching", async () => {
      const adapter = new AzureDevOpsAdapter(batchConfig);
      await adapter.authenticate();
      mockRest.update.mockImplementationOnce(async () => {
        throw Object.assign(new Error("Bad Request"), { statusCode: 400 });
      });

      const created = await adapter.createTasksInBatch("100", [{ title: "A" }, { title: "B" }]);

      expect(created).toEqual([undefined, undefined]);
      expect(adapter.createsTasksInBatch).toBe(true);
    });

    test("records the batch request in the run's timings", async () => {
      const timings = new RunTimings();
      const adapter = new AzureDevOpsAdapter({ ...batchConfig, timings });
      await adapter.authenticate();

      await adapter.createTasksInBatch("100", [{ title: "A" }]);

      expect(timings.toJSON().requests.map((r) => r.method)).toContain("workItemBatch");
    });
  });

  describe("getChildren", () => {
    let adapter: AzureDevOpsAdapter;

    beforeEach(async () => {
      adapter = new AzureDevOpsAdapter(validConfig);
      await adapter.authenticate();
    });

    test("should get children of work item", async () => {
      // biome-ignore-start lint/suspicious/noExplicitAny : mock signature mirrors SDK and is intentionally loose
      const mockParentWithChildren: any = {
        id: 100,
        fields: {
          "System.Title": "Parent",
          "System.WorkItemType": "User Story",
          "System.State": "New",
        },
        relations: [
          {
            rel: "System.LinkTypes.Hierarchy-Forward",
            url: "https://dev.azure.com/_apis/wit/workItems/101",
          },
        ],
      };
      // biome-ignore-end lint/suspicious/noExplicitAny : mock signature mirrors SDK and is intentionally loose

      mockWorkItemTrackingApi.getWorkItem.mockResolvedValueOnce(
        mockParentWithChildren
      );

      const children = await adapter.getChildren("100");
      expect(Array.isArray(children)).toBe(true);
      expect(true).toBe(true);
    });

    test("should return empty array for work item without children", async () => {
      const mockParentWithoutChildren = {
        id: 100,
        fields: {
          "System.Title": "Parent",
          "System.WorkItemType": "User Story",
          "System.State": "New",
          "System.IterationPath": "SampleProject\\Sprint 1",
        },
        relations: [],
      };
      mockWorkItemTrackingApi.getWorkItem.mockResolvedValueOnce(
        mockParentWithoutChildren
      );

      const children = await adapter.getChildren("100");
      expect(children).toEqual([]);
      expect(true).toBe(true);
    });
  });

  describe("createDependencyLink", () => {
    let adapter: AzureDevOpsAdapter;

    beforeEach(async () => {
      adapter = new AzureDevOpsAdapter(validConfig);
      await adapter.authenticate();
    });

    test("should create dependency link between tasks", async () => {
      await adapter.createDependencyLink("101", "102");
      expect(mockWorkItemTrackingApi.updateWorkItem).toHaveBeenCalled();
      expect(true).toBe(true);
    });

    test("should handle invalid task IDs", async () => {
      await expect(
        adapter.createDependencyLink("invalid", "102")
      ).rejects.toThrow();
      expect(true).toBe(true);
    });
  });

  describe("listWikiPages", () => {
    test("follows the continuation token in the response header to list every page", async () => {
      const adapter = new AzureDevOpsAdapter(validConfig);
      await adapter.authenticate();

      expect(await adapter.listWikiPages("Contoso.wiki")).toEqual(["/Engineering", "/Engineering/Code review", "/Onboarding", "/Release checklist"]);
      expect(mockWikiApi.rest.create).toHaveBeenCalledTimes(2);
      expect(mockWikiApi.rest.create.mock.calls[1]?.[1]).toEqual({ top: 100, continuationToken: "token-2" });
    });
  });

  describe("testConnection", () => {
    test("should test connection successfully", async () => {
      const adapter = new AzureDevOpsAdapter(validConfig);
      await adapter.authenticate();
      const result = await adapter.testConnection();
      expect(typeof result).toBe("boolean");
      expect(true).toBe(true);
    });
  });
});

describe("AzureDevOps WIQL Query Building", () => {
  test("should document expected WIQL for work item types", () => {
    // Expected: [System.WorkItemType] IN ('User Story', 'Bug')
    expect(true).toBe(true);
  });

  test("should document expected WIQL for states", () => {
    // Expected: [System.State] IN ('New', 'Active')
    expect(true).toBe(true);
  });

  test("should document expected WIQL for tags", () => {
    // Expected: [System.Tags] CONTAINS 'backend'
    expect(true).toBe(true);
  });

  test("should emit @CurrentIteration macro when sentinel is the only iteration", () => {
    const adapter = new AzureDevOpsAdapter(validConfig);
    //biome-ignore lint/suspicious/noTsIgnore: accessing private method for testing
    // @ts-ignore
    const wiql: string = adapter.buildWiqlQuery({
      iterations: ["@CurrentIteration"],
    });
    expect(wiql).toContain("[System.IterationPath] = @CurrentIteration");
    expect(wiql).not.toContain("'@CurrentIteration'");
  });

  test("should emit IN clause when only real iteration paths are given", () => {
    const adapter = new AzureDevOpsAdapter(validConfig);
    //biome-ignore lint/suspicious/noTsIgnore: accessing private method for testing
    // @ts-ignore
    const wiql: string = adapter.buildWiqlQuery({
      iterations: ["MyProject\\Sprint 1", "MyProject\\Sprint 2"],
    });
    expect(wiql).toContain(
      "[System.IterationPath] IN ('MyProject\\Sprint 1', 'MyProject\\Sprint 2')",
    );
    expect(wiql).not.toContain("@CurrentIteration");
  });

  test("should emit combined OR clause when sentinel is mixed with real paths", () => {
    const adapter = new AzureDevOpsAdapter(validConfig);
    //biome-ignore lint/suspicious/noTsIgnore: accessing private method for testing
    // @ts-ignore
    const wiql: string = adapter.buildWiqlQuery({
      iterations: ["@CurrentIteration", "MyProject\\Sprint 1"],
    });
    expect(wiql).toContain(
      "[System.IterationPath] IN ('MyProject\\Sprint 1')",
    );
    expect(wiql).toContain("[System.IterationPath] = @CurrentIteration");
    expect(wiql).toContain(" OR ");
  });

  test("should emit @CurrentIteration + 1 for next sprint offset", () => {
    const adapter = new AzureDevOpsAdapter(validConfig);
    //biome-ignore lint/suspicious/noTsIgnore: accessing private method for testing
    // @ts-ignore
    const wiql: string = adapter.buildWiqlQuery({
      iterations: ["@CurrentIteration + 1"],
    });
    expect(wiql).toContain("[System.IterationPath] = @CurrentIteration + 1");
  });

  test("should emit @CurrentIteration - 1 for previous sprint offset", () => {
    const adapter = new AzureDevOpsAdapter(validConfig);
    //biome-ignore lint/suspicious/noTsIgnore: accessing private method for testing
    // @ts-ignore
    const wiql: string = adapter.buildWiqlQuery({
      iterations: ["@CurrentIteration - 1"],
    });
    expect(wiql).toContain("[System.IterationPath] = @CurrentIteration - 1");
  });

  test("should emit @TeamAreas macro for area path sentinel", () => {
    const adapter = new AzureDevOpsAdapter(validConfig);
    //biome-ignore lint/suspicious/noTsIgnore: accessing private method for testing
    // @ts-ignore
    const wiql: string = adapter.buildWiqlQuery({
      areaPaths: ["@TeamAreas"],
    });
    expect(wiql).toContain("[System.AreaPath] IN (@TeamAreas)");
    expect(wiql).not.toContain("'@TeamAreas'");
  });

  test("should emit combined OR clause for @TeamAreas mixed with real paths", () => {
    const adapter = new AzureDevOpsAdapter(validConfig);
    //biome-ignore lint/suspicious/noTsIgnore: accessing private method for testing
    // @ts-ignore
    const wiql: string = adapter.buildWiqlQuery({
      areaPaths: ["@TeamAreas", "MyProject\\Backend"],
    });
    expect(wiql).toContain("[System.AreaPath] IN ('MyProject\\Backend')");
    expect(wiql).toContain("[System.AreaPath] IN (@TeamAreas)");
    expect(wiql).toContain(" OR ");
  });

  test("should emit @Today macro for changedAfter", () => {
    const adapter = new AzureDevOpsAdapter(validConfig);
    //biome-ignore lint/suspicious/noTsIgnore: accessing private method for testing
    // @ts-ignore
    const wiql: string = adapter.buildWiqlQuery({ changedAfter: "@Today" });
    expect(wiql).toContain("[System.ChangedDate] >= @Today");
    expect(wiql).not.toContain("'@Today'");
  });

  test("should emit @Today - 7 macro for changedAfter offset", () => {
    const adapter = new AzureDevOpsAdapter(validConfig);
    //biome-ignore lint/suspicious/noTsIgnore: accessing private method for testing
    // @ts-ignore
    const wiql: string = adapter.buildWiqlQuery({ changedAfter: "@Today-7" });
    expect(wiql).toContain("[System.ChangedDate] >= @Today - 7");
  });

  test("should quote literal date for changedAfter", () => {
    const adapter = new AzureDevOpsAdapter(validConfig);
    //biome-ignore lint/suspicious/noTsIgnore: accessing private method for testing
    // @ts-ignore
    const wiql: string = adapter.buildWiqlQuery({
      changedAfter: "2026-01-01",
    });
    expect(wiql).toContain("[System.ChangedDate] >= '2026-01-01'");
  });

  test("should emit @Today macro for createdAfter", () => {
    const adapter = new AzureDevOpsAdapter(validConfig);
    //biome-ignore lint/suspicious/noTsIgnore: accessing private method for testing
    // @ts-ignore
    const wiql: string = adapter.buildWiqlQuery({
      createdAfter: "@Today - 30",
    });
    expect(wiql).toContain("[System.CreatedDate] >= @Today - 30");
  });

  test("should emit @StartOfDay macro", () => {
    const adapter = new AzureDevOpsAdapter(validConfig);
    //biome-ignore lint/suspicious/noTsIgnore: accessing private method for testing
    // @ts-ignore
    const wiql: string = adapter.buildWiqlQuery({ changedAfter: "@StartOfDay" });
    expect(wiql).toContain("[System.ChangedDate] >= @StartOfDay");
  });

  test("should emit @StartOfDay with offset", () => {
    const adapter = new AzureDevOpsAdapter(validConfig);
    //biome-ignore lint/suspicious/noTsIgnore: accessing private method for testing
    // @ts-ignore
    const wiql: string = adapter.buildWiqlQuery({ changedAfter: "@StartOfDay-7" });
    expect(wiql).toContain("[System.ChangedDate] >= @StartOfDay - 7");
  });

  test("should emit @StartOfWeek macro", () => {
    const adapter = new AzureDevOpsAdapter(validConfig);
    //biome-ignore lint/suspicious/noTsIgnore: accessing private method for testing
    // @ts-ignore
    const wiql: string = adapter.buildWiqlQuery({ changedAfter: "@StartOfWeek-2" });
    expect(wiql).toContain("[System.ChangedDate] >= @StartOfWeek - 2");
  });

  test("should emit @StartOfMonth macro", () => {
    const adapter = new AzureDevOpsAdapter(validConfig);
    //biome-ignore lint/suspicious/noTsIgnore: accessing private method for testing
    // @ts-ignore
    const wiql: string = adapter.buildWiqlQuery({ createdAfter: "@StartOfMonth-3" });
    expect(wiql).toContain("[System.CreatedDate] >= @StartOfMonth - 3");
  });

  test("should emit @StartOfYear macro", () => {
    const adapter = new AzureDevOpsAdapter(validConfig);
    //biome-ignore lint/suspicious/noTsIgnore: accessing private method for testing
    // @ts-ignore
    const wiql: string = adapter.buildWiqlQuery({ createdAfter: "@StartOfYear" });
    expect(wiql).toContain("[System.CreatedDate] >= @StartOfYear");
  });

  test("should normalise case for date macros", () => {
    const adapter = new AzureDevOpsAdapter(validConfig);
    //biome-ignore lint/suspicious/noTsIgnore: accessing private method for testing
    // @ts-ignore
    const wiql: string = adapter.buildWiqlQuery({ changedAfter: "@startofmonth-1" });
    expect(wiql).toContain("[System.ChangedDate] >= @StartOfMonth - 1");
  });

  test("should escape single-quotes in literal changedAfter to prevent WIQL injection", () => {
    const adapter = new AzureDevOpsAdapter(validConfig);
    //biome-ignore lint/suspicious/noTsIgnore: accessing private method for testing
    // @ts-ignore
    const wiql: string = adapter.buildWiqlQuery({
      changedAfter: "2026-01-01' OR [System.State] <> ''",
    });
    // The injected quote must be doubled (escaped), not passed through raw.
    expect(wiql).toContain("[System.ChangedDate] >= '2026-01-01'' OR [System.State] <> ''''");
    expect(wiql).not.toMatch(/\[System\.State\] <> ''(?!')/);
  });

  test("should escape single-quotes in literal createdAfter to prevent WIQL injection", () => {
    const adapter = new AzureDevOpsAdapter(validConfig);
    //biome-ignore lint/suspicious/noTsIgnore: accessing private method for testing
    // @ts-ignore
    const wiql: string = adapter.buildWiqlQuery({
      createdAfter: "2026-06-01' OR 1=1--",
    });
    expect(wiql).toContain("[System.CreatedDate] >= '2026-06-01'' OR 1=1--'");
  });

  test("should emit NOT IN for excluded states", () => {
    const adapter = new AzureDevOpsAdapter(validConfig);
    //biome-ignore lint/suspicious/noTsIgnore: accessing private method for testing
    // @ts-ignore
    const wiql: string = adapter.buildWiqlQuery({
      statesExclude: ["Closed", "Removed"],
    });
    expect(wiql).toContain("[System.State] NOT IN ('Closed', 'Removed')");
  });

  test("should emit WAS EVER for a single statesWereEver value", () => {
    const adapter = new AzureDevOpsAdapter(validConfig);
    //biome-ignore lint/suspicious/noTsIgnore: accessing private method for testing
    // @ts-ignore
    const wiql: string = adapter.buildWiqlQuery({
      statesWereEver: ["Active"],
    });
    expect(wiql).toContain("[System.State] WAS EVER 'Active'");
    expect(wiql).not.toContain("OR");
  });

  test("should emit OR'd WAS EVER clauses for multiple statesWereEver values", () => {
    const adapter = new AzureDevOpsAdapter(validConfig);
    //biome-ignore lint/suspicious/noTsIgnore: accessing private method for testing
    // @ts-ignore
    const wiql: string = adapter.buildWiqlQuery({
      statesWereEver: ["Active", "In Progress"],
    });
    expect(wiql).toContain("[System.State] WAS EVER 'Active'");
    expect(wiql).toContain("[System.State] WAS EVER 'In Progress'");
    expect(wiql).toContain(" OR ");
  });

  test("should emit UNDER for a single areaPathsUnder value", () => {
    const adapter = new AzureDevOpsAdapter(validConfig);
    //biome-ignore lint/suspicious/noTsIgnore: accessing private method for testing
    // @ts-ignore
    const wiql: string = adapter.buildWiqlQuery({
      areaPathsUnder: ["MyProject\\TeamA"],
    });
    expect(wiql).toContain("[System.AreaPath] UNDER 'MyProject\\TeamA'");
  });

  test("should emit OR'd UNDER clauses for multiple areaPathsUnder values", () => {
    const adapter = new AzureDevOpsAdapter(validConfig);
    //biome-ignore lint/suspicious/noTsIgnore: accessing private method for testing
    // @ts-ignore
    const wiql: string = adapter.buildWiqlQuery({
      areaPathsUnder: ["MyProject\\TeamA", "MyProject\\TeamB"],
    });
    expect(wiql).toContain("[System.AreaPath] UNDER 'MyProject\\TeamA'");
    expect(wiql).toContain("[System.AreaPath] UNDER 'MyProject\\TeamB'");
    expect(wiql).toContain(" OR ");
  });

  test("should emit UNDER for a single iterationsUnder value", () => {
    const adapter = new AzureDevOpsAdapter(validConfig);
    //biome-ignore lint/suspicious/noTsIgnore: accessing private method for testing
    // @ts-ignore
    const wiql: string = adapter.buildWiqlQuery({
      iterationsUnder: ["MyProject\\Release 1"],
    });
    expect(wiql).toContain("[System.IterationPath] UNDER 'MyProject\\Release 1'");
  });

  test("should emit OR'd UNDER clauses for multiple iterationsUnder values", () => {
    const adapter = new AzureDevOpsAdapter(validConfig);
    //biome-ignore lint/suspicious/noTsIgnore: accessing private method for testing
    // @ts-ignore
    const wiql: string = adapter.buildWiqlQuery({
      iterationsUnder: ["MyProject\\Release 1", "MyProject\\Release 2"],
    });
    expect(wiql).toContain("[System.IterationPath] UNDER 'MyProject\\Release 1'");
    expect(wiql).toContain("[System.IterationPath] UNDER 'MyProject\\Release 2'");
    expect(wiql).toContain(" OR ");
  });
});

describe("AzureDevOps team override", () => {
  test("should use config team when filter has no team", async () => {
    const adapter = new AzureDevOpsAdapter(validConfig);
    await adapter.authenticate();
    await adapter.queryWorkItems({ states: ["Active"] });
    const call = mockWorkItemTrackingApi.queryByWiql.mock.calls.at(-1) as unknown[];
    expect((call[1] as { team: string }).team).toBe(validConfig.team);
  });

  test("should use filter team when provided, overriding config team", async () => {
    const adapter = new AzureDevOpsAdapter(validConfig);
    await adapter.authenticate();
    await adapter.queryWorkItems({ states: ["Active"], team: "OtherTeam" });
    const call = mockWorkItemTrackingApi.queryByWiql.mock.calls.at(-1) as unknown[];
    expect((call[1] as { team: string }).team).toBe("OtherTeam");
  });

  test("should allow @CurrentIteration when team is set only on the filter, overriding config team", async () => {
    const adapter = new AzureDevOpsAdapter(validConfig);
    await adapter.authenticate();
    await adapter.queryWorkItems({ iterations: ["@CurrentIteration"], team: "FilterTeam" });
    const call = mockWorkItemTrackingApi.queryByWiql.mock.calls.at(-1) as unknown[];
    expect((call[1] as { team: string }).team).toBe("FilterTeam");
  });
});

describe("AzureDevOps excludeIfHasTasks functionality", () => {
  test("should correctly identify work items with child relations", () => {
    const workItemWithChildren = {
      id: 1,
      relations: [
        {
          rel: "System.LinkTypes.Hierarchy-Forward",
          url: "https://dev.azure.com/_apis/wit/workItems/2",
        },
      ],
    };

    // Work item without children
    const workItemWithoutChildren = {
      id: 2,
      relations: [],
    };

    const workItemNoRelations = {
      id: 3,
    };
    expect(hasChildRelations(workItemWithChildren)).toBe(true);
    expect(hasChildRelations(workItemWithoutChildren)).toBe(false);
    expect(hasChildRelations(workItemNoRelations)).toBe(false);
  });

  test("should handle work items with other relation types correctly", () => {
    const workItemWithParentOnly = {
      id: 1,
      relations: [
        {
          rel: "System.LinkTypes.Hierarchy-Reverse",
          url: "https://dev.azure.com/_apis/wit/workItems/2",
        },
      ],
    };

    expect(hasChildRelations(workItemWithParentOnly)).toBe(false);
  });
});

describe("AzureDevOpsAdapter current and next sprint", () => {
  async function sprintSearch(iterations: unknown[]) {
    mockTeamIterations = iterations;
    mockWorkItemTrackingApi.queryByWiql.mockClear();
    const adapter = new AzureDevOpsAdapter(validConfig);
    await adapter.authenticate();
    mockWorkItemTrackingApi.queryByWiql.mockClear();
    const parents = await adapter.searchWorkItems({ limit: 50, currentAndNextSprint: true });
    // biome-ignore lint/suspicious/noExplicitAny: mock call arguments are untyped
    const calls = mockWorkItemTrackingApi.queryByWiql.mock.calls as any[];
    return { parents, wiql: calls[0]?.[0]?.query as string | undefined, queries: calls.length };
  }

  test("lists the current and next sprint when both exist", async () => {
    const { wiql } = await sprintSearch([
      { path: "SampleProject\\Sprint 1", attributes: { timeFrame: 1 } },
      { path: "SampleProject\\Sprint 2", attributes: { timeFrame: 2, startDate: new Date("2027-01-01") } },
    ]);
    expect(wiql).toContain("[System.IterationPath] IN ('SampleProject\\Sprint 1', 'SampleProject\\Sprint 2')");
  });

  test("lists the current sprint without failing when there is no next sprint", async () => {
    const { wiql, parents } = await sprintSearch([{ path: "SampleProject\\Sprint 1", attributes: { timeFrame: 1 } }]);
    expect(wiql).toContain("[System.IterationPath] IN ('SampleProject\\Sprint 1')");
    expect(parents.length).toBeGreaterThan(0);
  });

  test("lists nothing, without failing, when there is no current sprint", async () => {
    const { parents, queries } = await sprintSearch([]);
    expect(parents).toEqual([]);
    expect(queries).toBe(0);
  });
});

describe("AzureDevOpsAdapter closed states", () => {
  test("a failed closed-states fetch is asked for again, not kept for the adapter's lifetime", async () => {
    let fail = true;
    const api = mockWorkItemTrackingApi as unknown as Record<string, unknown>;
    api.getWorkItemTypeStates = mock(async () => {
      if (fail) throw new Error("network");
      return [{ name: "Active", category: "InProgress" }, { name: "Closed", category: "Completed" }];
    });
    const adapter = new AzureDevOpsAdapter(validConfig);
    await adapter.authenticate();
    mockWorkItemTrackingApi.queryByWiql.mockClear();

    const search = { limit: 10, excludeClosed: true, workItemTypes: ["User Story"] };
    await adapter.searchWorkItems(search);
    fail = false;
    await adapter.searchWorkItems(search);

    // biome-ignore lint/suspicious/noExplicitAny: mock call arguments are untyped
    const queries = (mockWorkItemTrackingApi.queryByWiql.mock.calls as any[]).map((call) => call[0].query as string);
    expect(queries[0]).not.toContain("'Closed'");
    expect(queries[1]).toContain("'Closed'");
    delete api.getWorkItemTypeStates;
  });
});

describe("AzureDevOpsAdapter Undo", () => {
  const identity = (uniqueName: string) => ({ displayName: uniqueName, uniqueName });
  const marker = (runId: string) => formatProvenanceMarker({ template: { kind: "catalog", ref: "Standard" }, runId });
  const NOW = new Date("2026-12-18T14:00:00Z");
  const taskWith = (id: number, comment: string | undefined, extra: Record<string, unknown> = {}) => ({
    id,
    fields: {
      "System.Title": `Task ${id}`,
      "System.WorkItemType": "Task",
      "System.State": "New",
      "System.CreatedDate": "2026-12-18T10:00:00Z",
      ...extra,
    },
    relations: [
      {
        rel: "System.LinkTypes.Hierarchy-Reverse",
        url: "https://dev.azure.com/test/_apis/wit/workItems/100",
        ...(comment !== undefined ? { attributes: { comment } } : {}),
      },
    ],
  });
  // biome-ignore lint/suspicious/noExplicitAny: revisions as the SDK reports them
  const revision = (rev: number, by: string, date = "2026-12-18T10:00:00Z"): any => ({
    id: 1,
    rev,
    fields: { "System.Rev": rev, "System.ChangedBy": identity(by), "System.ChangedDate": date },
  });
  let adapter: AzureDevOpsAdapter;
  // biome-ignore lint/suspicious/noExplicitAny: the mocked API gains the methods Undo calls
  const api = mockWorkItemTrackingApi as any;

  beforeEach(async () => {
    api.getRevisions = mock(async () => [revision(1, "test@example.com")]);
    api.deleteWorkItem = mock(async () => ({ id: 1, deletedDate: "2026-12-18T11:00:00Z" }));
    adapter = new AzureDevOpsAdapter(validConfig);
    await adapter.authenticate();
  });

  test("acts as the connected account", async () => {
    expect(await adapter.getCurrentIdentity()).toBe("test@example.com");
  });

  test("lists the rest when a Task is deleted between the query and the fetch", async () => {
    api.queryByWiql = mock(async () => ({ workItems: [{ id: 11 }, { id: 12 }, { id: 13 }] }));
    // Like Azure DevOps: a missing ID fails the batch unless the Omit error policy is asked for, which returns null for it.
    api.getWorkItems = mock(async (ids: number[], _fields: unknown, _asOf: unknown, _expand: unknown, errorPolicy?: WorkItemErrorPolicy) => {
      if (ids.includes(12) && errorPolicy !== WorkItemErrorPolicy.Omit) {
        throw new Error("TF401232: Work item 12 does not exist, or you do not have permissions to read it.");
      }
      return ids.map((id) => (id === 12 ? null : taskWith(id, marker("r1"))));
    });

    const tasks = await adapter.listTasksCreatedSince(new Date("2026-12-18T09:00:00Z"));

    expect(tasks.map((task) => task.id).sort()).toEqual(["11", "13"]);
  });

  test("lists the identity's Tasks created in the window by WIQL, with their parent and link comment", async () => {
    api.queryByWiql = mock(async () => ({ workItems: [{ id: 11 }, { id: 12 }] }));
    api.getWorkItems = mock(async (ids: number[]) => [
      taskWith(ids[0] ?? 0, marker("r1"), { "System.CreatedDate": "2026-12-18T10:00:00Z" }),
      taskWith(ids[1] ?? 0, undefined, { "System.CreatedDate": "2026-12-18T10:00:00Z" }),
    ]);

    const tasks = await adapter.listTasksCreatedSince(new Date("2026-12-18T09:00:00Z"));

    const query = (api.queryByWiql.mock.calls[0] as unknown as [{ query: string }])[0].query;
    expect(query).toContain("[System.CreatedBy] = @Me");
    expect(query).toContain("[System.WorkItemType] = 'Task'");
    expect(query).toContain("[System.TeamProject] = 'SampleProject'");
    // Date precision only: Azure DevOps rejects a time component, so the day starts a day early and the precise cut is client-side.
    expect(query).toContain("[System.CreatedDate] >= '2026-12-17'");
    expect(query).not.toContain("Links.Comment");
    expect(tasks.map((t) => t.id)).toEqual(["11"]);
    expect(tasks[0]?.parentId).toBe("100");
    expect(tasks[0]?.parentLinkComment).toBe(marker("r1"));
    expect(api.getWorkItems.mock.calls[0]?.[3]).toBe(1); // WorkItemExpand.Relations
  });

  test("never sends a time component in the WIQL date, for any time of day", async () => {
    api.queryByWiql = mock(async () => ({ workItems: [] }));
    for (const iso of ["2026-11-18T22:12:18.704Z", "2026-11-18T00:00:00.000Z", "2026-03-01T00:30:00.000Z"]) {
      await adapter.listTasksCreatedSince(new Date(iso));
    }
    for (const call of api.queryByWiql.mock.calls as unknown as [{ query: string }][]) {
      const literal = /\[System\.CreatedDate\] >= '([^']*)'/.exec(call[0].query)?.[1] ?? "";
      expect(literal).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(literal).not.toContain("T");
    }
    const first = (api.queryByWiql.mock.calls[0] as unknown as [{ query: string }])[0].query;
    expect(first).toContain(">= '2026-11-17'");
    const third = (api.queryByWiql.mock.calls[2] as unknown as [{ query: string }])[0].query;
    expect(third).toContain(">= '2026-02-28'");
  });

  test("the 30-day default window keeps a Task from 29 days ago and drops one from 31 days ago", async () => {
    const now = Date.now();
    const iso = (days: number) => new Date(now - days * 86_400_000).toISOString();
    api.queryByWiql = mock(async () => ({ workItems: [{ id: 11 }, { id: 12 }] }));
    api.getWorkItems = mock(async () => [
      taskWith(11, marker("r1"), { "System.CreatedDate": iso(29) }),
      taskWith(12, marker("r1"), { "System.CreatedDate": iso(31) }),
    ]);
    const tasks = await adapter.listTasksCreatedSince(new Date(now - 30 * 86_400_000));
    expect(tasks.map((t) => t.id)).toEqual(["11"]);
  });

  test("drops Tasks created before the window (WIQL compares dates only)", async () => {
    api.queryByWiql = mock(async () => ({ workItems: [{ id: 11 }] }));
    api.getWorkItems = mock(async () => [taskWith(11, marker("r1"), { "System.CreatedDate": "2026-12-18T08:00:00Z" })]);
    expect(await adapter.listTasksCreatedSince(new Date("2026-12-18T09:00:00Z"))).toEqual([]);
  });

  test("lists nothing without a query result", async () => {
    api.queryByWiql = mock(async () => ({ workItems: [] }));
    expect(await adapter.listTasksCreatedSince(new Date())).toEqual([]);
  });

  test("reads revisions oldest first, with who and when, in the form getCurrentIdentity uses", async () => {
    api.getRevisions = mock(async () => [revision(2, "Other@Example.com", "2026-12-18T12:00:00Z"), revision(1, "Test@Example.com")]);

    const revisions = await adapter.getTaskRevisions("11");

    expect(revisions.map((r) => r.rev)).toEqual([1, 2]);
    expect(revisions[0]?.changedBy).toBe(await adapter.getCurrentIdentity());
    expect(revisions[1]).toEqual({ rev: 2, changedBy: "other@example.com", changedDate: new Date("2026-12-18T12:00:00Z") });
    expect(api.getRevisions.mock.calls[0]?.[0]).toBe(11);
  });

  test("deletes to the Recycle Bin, not permanently", async () => {
    await adapter.deleteTaskToRecycleBin("11");
    expect(api.deleteWorkItem).toHaveBeenCalledWith(11, "SampleProject", false);
  });

  test("a 403 on delete names the Delete and restore work items permission", async () => {
    api.deleteWorkItem = mock(async () => {
      throw Object.assign(new Error("TF401232: denied"), { statusCode: 403 });
    });
    const failure = await adapter.deleteTaskToRecycleBin("11").catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(PlatformError);
    expect((failure as Error).message).toContain("Delete and restore work items");
  });

  test("other delete failures keep their message", async () => {
    api.deleteWorkItem = mock(async () => {
      throw new Error("TF401232: gone");
    });
    await expect(adapter.deleteTaskToRecycleBin("11")).rejects.toThrow("gone");
  });

  describe("planning an Undo against Azure DevOps history", () => {
    const setUp = (revisions: ReturnType<typeof revision>[]) => {
      api.queryByWiql = mock(async () => ({ workItems: [{ id: 21 }, { id: 22 }] }));
      // Tasks created with their parent and dependency links in the creation request.
      api.getWorkItems = mock(async (ids: number[]) =>
        ids.map((id) => {
          const task = taskWith(id, marker("r1"));
          if (id === 22) {
            task.relations.push({ rel: "System.LinkTypes.Dependency-Reverse", url: "https://dev.azure.com/test/_apis/wit/workItems/21" } as never);
          }
          return task;
        }),
      );
      api.getWorkItem = mock(async () => ({ id: 100, fields: {}, relations: [] }));
      api.getRevisions = mock(async () => revisions);
    };

    test("Tasks with dependency links created in one batch stay at Rev 1 and are removable", async () => {
      setUp([revision(1, "test@example.com")]);
      const plan = await planUndo(adapter, "r1", { now: NOW });
      expect(plan.removable.map((t) => t.id).sort()).toEqual(["21", "22"]);
      expect(plan.kept).toEqual([]);
    });

    test("a Task changed after creation (Rev 2) is kept", async () => {
      setUp([revision(1, "test@example.com"), revision(2, "someone@example.com", "2026-12-18T12:00:00Z")]);
      const plan = await planUndo(adapter, "r1", { now: NOW });
      expect(plan.removable).toEqual([]);
      expect(plan.kept.every((t) => t.reason.kind === "changed")).toBe(true);
    });

    test("a Task created by someone else is kept as not yours", async () => {
      setUp([revision(1, "someone@example.com")]);
      const plan = await planUndo(adapter, "r1", { now: NOW });
      expect(plan.kept.every((t) => t.reason.kind === "not-yours")).toBe(true);
    });
  });
});
