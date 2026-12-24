import { describe, expect, it } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { formatProvenanceMarker } from "@sppg2001/atomize-core/core/provenance";
import type { ProjectGrounding } from "@sppg2001/atomize-core/services/template/project-grounding";
import { AuthError, PlatformError } from "@sppg2001/atomize-core/utils/errors";
import { classifyAdapterError, executeUndoRun, handleLine, listUndoRuns, planUndoRun, type RpcResponse, type SidecarServices } from "./protocol";

const services: SidecarServices = {
  library: {
    getCatalogAll: async () => ({ items: [], overrides: [], lineage: [] }),
    readCatalogItemContent: async () => {
      throw new Error("readCatalogItemContent not stubbed for this test");
    },
    getRunnableTemplate: async () => {
      throw new Error("getRunnableTemplate not stubbed for this test");
    },
    removeCatalogItem: async () => {
      throw new Error("removeCatalogItem not stubbed for this test");
    },
    installTemplate: async () => {
      throw new Error("installTemplate not stubbed for this test");
    },
  },
  fetchGrounding: async () => ({}) as ProjectGrounding,
  validateOnline: async () => ({ valid: true, errors: [], warnings: [], mode: "lenient", requirements: { customFieldTaskCount: 0, conditionFieldRefs: [], hasSavedQuery: false, hasEstimationMapping: false, needsOnlineVerification: false } }),
  queryGenerateParents: async () => ({ parents: [] }),
  runGenerate: async () => {
    throw new Error("runGenerate not stubbed for this test");
  },
  listUndoRuns: async () => {
    throw new Error("listUndoRuns not stubbed for this test");
  },
  planUndo: async () => {
    throw new Error("planUndo not stubbed for this test");
  },
  executeUndo: async () => {
    throw new Error("executeUndo not stubbed for this test");
  },
  createDraftSession: async () => ({ generate: async () => "", abort: async () => {}, dispose: async () => {} }),
  checkCopilotAuth: async () => {
    throw new Error("checkCopilotAuth not stubbed for this test");
  },
  drafts: new Map(),
  cancelledDrafts: new Set(),
  activeRequests: new Map(),
  notify: () => {},
  telemetry: {
    report: () => {},
    status: () => ({ state: "undecided", override: null, anonymousId: null, nudged: false }),
    setConsent: () => ({ state: "undecided", override: null, anonymousId: null, nudged: false }),
    requestDeletion: () => ({ sent: false, anonymousId: null }),
    flush: async () => {},
  },
};

describe("sidecar protocol", () => {
  it("serializes a catalog.list result", async () => {
    await expect(handleLine('{"jsonrpc":"2.0","id":7,"method":"catalog.list"}', services)).resolves.toEqual({ jsonrpc: "2.0", id: 7, result: [] });
  });
  it("serializes malformed input as a parse error", async () => {
    await expect(handleLine("not json", services)).resolves.toEqual({ jsonrpc: "2.0", id: 0, error: { code: "PARSE_ERROR", message: "Request is not valid JSON." } });
  });
  it("serializes unknown methods", async () => {
    await expect(handleLine('{"jsonrpc":"2.0","id":9,"method":"nope"}', services)).resolves.toEqual({ jsonrpc: "2.0", id: 9, error: { code: "METHOD_NOT_FOUND", message: "Unknown method: nope" } });
  });
  it("injects a resolved connection into grounding without returning its token", async () => {
    let received: unknown;
    const grounding: SidecarServices = { ...services, fetchGrounding: async connection => { received = connection; return { workItemTypes: ["Task"] } as ProjectGrounding; } };
    await expect(handleLine('{"jsonrpc":"2.0","id":3,"method":"grounding.fetch","params":{"organizationUrl":"https://dev.azure.com/org","project":"P","team":"T","token":"secret"}}', grounding)).resolves.toEqual({ jsonrpc: "2.0", id: 3, result: { workItemTypes: ["Task"] } });
    expect(received).toEqual({ organizationUrl: "https://dev.azure.com/org", project: "P", team: "T", token: "secret" });
  });
});

describe("validation.online", () => {
  it("passes the in-memory Template and resolved connection to Online Validation", async () => {
    let received: unknown;
    const validating: SidecarServices = {
      ...services,
      validateOnline: async (params) => {
        received = params;
        return { valid: true, errors: [], warnings: [], mode: "lenient", requirements: { customFieldTaskCount: 0, conditionFieldRefs: [], hasSavedQuery: false, hasEstimationMapping: false, needsOnlineVerification: false } };
      },
    };
    const template = makeTemplate();
    await expect(handleLine(JSON.stringify({ jsonrpc: "2.0", id: 70, method: "validation.online", params: { template, connection: { organizationUrl: "https://dev.azure.com/org", project: "P", team: "T", token: "secret" } } }), validating))
      .resolves.toMatchObject({ jsonrpc: "2.0", id: 70, result: { valid: true } });
    expect(received).toEqual({ template, connection: { organizationUrl: "https://dev.azure.com/org", project: "P", team: "T", token: "secret" } });
  });

  it("passes the Template's Mixins through to Online Validation", async () => {
    let received: { mixins?: unknown } | undefined;
    const validating: SidecarServices = {
      ...services,
      validateOnline: async (params) => {
        received = params;
        return { valid: true, errors: [], warnings: [], mode: "lenient", requirements: { customFieldTaskCount: 0, conditionFieldRefs: [], hasSavedQuery: false, hasEstimationMapping: false, needsOnlineVerification: false } };
      },
    };
    const mixins = [{ ref: "mixin:sec", taskDefaults: { customFields: { "Custom.Tier": "Gold" } } }];
    await expect(handleLine(JSON.stringify({ jsonrpc: "2.0", id: 72, method: "validation.online", params: { template: makeTemplate(), mixins, connection: { organizationUrl: "https://dev.azure.com/org", project: "P", team: "T", token: "secret" } } }), validating))
      .resolves.toMatchObject({ result: { valid: true } });
    expect(received?.mixins).toEqual(mixins);
  });

  it("cancels an in-flight correlated request without emitting a late response", async () => {
    let started!: () => void;
    const validating: SidecarServices = {
      ...services,
      activeRequests: new Map(),
      validateOnline: async (_params, signal) => await new Promise<never>((resolve, reject) => {
        started = () => resolve(undefined as never);
        signal.addEventListener("abort", () => reject(Object.assign(new Error("cancelled"), { code: "REQUEST_CANCELLED" })));
      }) as never,
    };
    const pending = handleLine(JSON.stringify({ jsonrpc: "2.0", id: 71, method: "validation.online", params: { template: makeTemplate(), connection: { organizationUrl: "https://dev.azure.com/org", project: "P", team: "T", token: "secret" } } }), validating);
    while (!validating.activeRequests.has(71)) await new Promise(resolve => setTimeout(resolve, 0));
    await expect(handleLine('{"jsonrpc":"2.0","method":"$/cancelRequest","params":{"id":71}}', validating)).resolves.toBeUndefined();
    started();
    await expect(pending).resolves.toBeUndefined();
  });
});

describe("catalog.remove", () => {
  it("removes a Catalog item and reports success", async () => {
    let received: unknown;
    const removing: SidecarServices = {
      ...services,
      library: { ...services.library, removeCatalogItem: async (kind, name) => { received = { kind, name }; return { kind, scope: "user", name, displayName: name, description: "", ref: `${kind}:${name}`, path: "/tmp/x" }; } },
    };
    await expect(handleLine('{"jsonrpc":"2.0","id":30,"method":"catalog.remove","params":{"kind":"template","name":"delivery"}}', removing))
      .resolves.toEqual({ jsonrpc: "2.0", id: 30, result: { removed: true } });
    expect(received).toEqual({ kind: "template", name: "delivery" });
  });

  it("rejects a request missing kind or name", async () => {
    await expect(handleLine('{"jsonrpc":"2.0","id":31,"method":"catalog.remove","params":{"kind":"template"}}', services))
      .resolves.toEqual({ jsonrpc: "2.0", id: 31, error: { code: "INVALID_PARAMS", message: "Removing a Catalog item requires its kind and name." } });
  });

  it("rejects an unrecognized kind", async () => {
    await expect(handleLine('{"jsonrpc":"2.0","id":32,"method":"catalog.remove","params":{"kind":"platform","name":"delivery"}}', services))
      .resolves.toEqual({ jsonrpc: "2.0", id: 32, error: { code: "INVALID_PARAMS", message: "Removing a Catalog item requires its kind and name." } });
  });

  it("propagates a structured error from the catalog without string-scraping it", async () => {
    const notUserScoped: SidecarServices = {
      ...services,
      library: { ...services.library, removeCatalogItem: async () => { throw Object.assign(new Error('Cannot remove "delivery": it is a project template and is not user-installed.'), { code: "CATALOG_ITEM_NOT_USER_SCOPED" }); } },
    };
    await expect(handleLine('{"jsonrpc":"2.0","id":33,"method":"catalog.remove","params":{"kind":"template","name":"delivery"}}', notUserScoped))
      .resolves.toEqual({ jsonrpc: "2.0", id: 33, error: { code: "CATALOG_ITEM_NOT_USER_SCOPED", message: 'Cannot remove "delivery": it is a project template and is not user-installed.' } });
  });
});

describe("catalog.install", () => {
  it("rejects a project install without an explicit workspace root", async () => {
    await expect(handleLine('{"jsonrpc":"2.0","id":39,"method":"catalog.install","params":{"content":"name: Delivery","name":"delivery","scope":"project"}}', services))
      .resolves.toEqual({ jsonrpc: "2.0", id: 39, error: { code: "PROJECT_WORKSPACE_REQUIRED", message: "Choose a project folder before installing to the project Catalog." } });
  });

  it("installs a project item beneath the selected workspace", async () => {
    const workspaceRoot = await mkdtemp(join(tmpdir(), "atomize-studio-project-"));
    try {
      const response = await handleLine(JSON.stringify({
        jsonrpc: "2.0",
        id: 39,
        method: "catalog.install",
        params: { content: "version: \"1.0\"\nname: Delivery\nfilter: {}\ntasks:\n  - title: Plan delivery\n    estimationPercent: 100\n", name: "delivery", scope: "project", workspaceRoot },
      }), services);
      expect(response).toMatchObject({
        jsonrpc: "2.0",
        id: 39,
        result: { scope: "project", path: join(workspaceRoot, ".atomize", "catalog", "templates", "delivery.atomize.yaml") },
      });
    } finally {
      await rm(workspaceRoot, { recursive: true, force: true });
    }
  });

  it("installs a project item at the project root found from a chosen subfolder, as Reference Documents do", async () => {
    const repo = await mkdtemp(join(tmpdir(), "atomize-studio-repo-"));
    try {
      await mkdir(join(repo, ".git"));
      await mkdir(join(repo, "docs"));
      const response = await handleLine(JSON.stringify({
        jsonrpc: "2.0",
        id: 40,
        method: "catalog.install",
        params: { content: "version: \"1.0\"\nname: Delivery\nfilter: {}\ntasks:\n  - title: Plan delivery\n    estimationPercent: 100\n", name: "delivery", scope: "project", workspaceRoot: join(repo, "docs") },
      }), services);
      expect(response).toMatchObject({ result: { scope: "project", path: join(repo, ".atomize", "catalog", "templates", "delivery.atomize.yaml") } });
    } finally {
      await rm(repo, { recursive: true, force: true });
    }
  });

  it("installs a Catalog item from in-memory content and reports the created item", async () => {
    let received: unknown;
    const installing: SidecarServices = {
      ...services,
      library: {
        ...services.library,
        installTemplate: async (input) => {
          received = input;
          return { kind: "template", scope: "user", name: "delivery", displayName: "Delivery", description: "", ref: "template:delivery", path: "/tmp/delivery.atomize.yaml" };
        },
      },
    };
    await expect(handleLine('{"jsonrpc":"2.0","id":40,"method":"catalog.install","params":{"content":"name: Delivery","name":"delivery","scope":"user"}}', installing))
      .resolves.toEqual({ jsonrpc: "2.0", id: 40, result: { kind: "template", scope: "user", name: "delivery", displayName: "Delivery", description: "", ref: "template:delivery", path: "/tmp/delivery.atomize.yaml" } });
    expect(received).toEqual({ source: { content: "name: Delivery", name: "delivery" }, scope: "user", overwrite: false });
  });

  it("accepts a null workspaceRoot, as the relay sends for a user install", async () => {
    let received: unknown;
    const installing: SidecarServices = {
      ...services,
      library: { ...services.library, installTemplate: async (input) => { received = input; return {} as never; } },
    };
    await expect(handleLine('{"jsonrpc":"2.0","id":43,"method":"catalog.install","params":{"content":"name: Delivery","name":"delivery","scope":"user","overwrite":false,"workspaceRoot":null}}', installing))
      .resolves.toMatchObject({ jsonrpc: "2.0", id: 43, result: {} });
    expect(received).toEqual({ source: { content: "name: Delivery", name: "delivery" }, scope: "user", overwrite: false });
  });

  it("passes overwrite through when set", async () => {
    let received: unknown;
    const installing: SidecarServices = {
      ...services,
      library: {
        ...services.library,
        installTemplate: async (input) => { received = input; return { kind: "template", scope: "user", name: "delivery", displayName: "Delivery", description: "", ref: "template:delivery", path: "/tmp/delivery.atomize.yaml" }; },
      },
    };
    await expect(handleLine('{"jsonrpc":"2.0","id":41,"method":"catalog.install","params":{"content":"name: Delivery","name":"delivery","scope":"user","overwrite":true}}', installing))
      .resolves.toEqual({ jsonrpc: "2.0", id: 41, result: { kind: "template", scope: "user", name: "delivery", displayName: "Delivery", description: "", ref: "template:delivery", path: "/tmp/delivery.atomize.yaml" } });
    expect(received).toEqual({ source: { content: "name: Delivery", name: "delivery" }, scope: "user", overwrite: true });
  });

  it("rejects a request missing content, name, or scope", async () => {
    await expect(handleLine('{"jsonrpc":"2.0","id":42,"method":"catalog.install","params":{"content":"name: Delivery","name":"delivery"}}', services))
      .resolves.toEqual({ jsonrpc: "2.0", id: 42, error: { code: "INVALID_PARAMS", message: "Installing a Catalog item requires its content, name, and scope." } });
  });

  it("propagates a structured collision error without string-scraping it", async () => {
    const colliding: SidecarServices = {
      ...services,
      library: { ...services.library, installTemplate: async () => { throw Object.assign(new Error('A template named "delivery" already exists.'), { code: "CATALOG_ITEM_ALREADY_EXISTS" }); } },
    };
    await expect(handleLine('{"jsonrpc":"2.0","id":43,"method":"catalog.install","params":{"content":"name: Delivery","name":"delivery","scope":"user"}}', colliding))
      .resolves.toEqual({ jsonrpc: "2.0", id: 43, error: { code: "CATALOG_ITEM_ALREADY_EXISTS", message: 'A template named "delivery" already exists.' } });
  });
});

describe("template.resolveLocal", () => {
  it("resolves a local file's composed template with validation disabled", async () => {
    let received: unknown;
    const runnable: SidecarServices = {
      ...services,
      library: {
        ...services.library,
        getRunnableTemplate: async (source, options) => {
          received = { source, options };
          return { template: { name: "Composed" }, meta: {}, source: { kind: "file", input: source }, validation: { valid: true, errors: [] } } as never;
        },
      },
    };
    await expect(handleLine('{"jsonrpc":"2.0","id":20,"method":"template.resolveLocal","params":{"path":"/tmp/child.atomize.yaml"}}', runnable))
      .resolves.toEqual({ jsonrpc: "2.0", id: 20, result: { name: "Composed" } });
    expect(received).toEqual({ source: "/tmp/child.atomize.yaml", options: { validate: false } });
  });

  it("rejects a request missing a path", async () => {
    await expect(handleLine('{"jsonrpc":"2.0","id":21,"method":"template.resolveLocal","params":{}}', services))
      .resolves.toEqual({ jsonrpc: "2.0", id: 21, error: { code: "INVALID_PARAMS", message: "Resolving a local template requires a file path." } });
  });

  it("wraps a resolution failure as TEMPLATE_RESOLUTION_FAILED", async () => {
    const failing: SidecarServices = {
      ...services,
      library: {
        ...services.library,
        getRunnableTemplate: async () => { throw new Error('template "base" not found.'); },
      },
    };
    await expect(handleLine('{"jsonrpc":"2.0","id":22,"method":"template.resolveLocal","params":{"path":"/tmp/child.atomize.yaml"}}', failing))
      .resolves.toEqual({ jsonrpc: "2.0", id: 22, error: { code: "TEMPLATE_RESOLUTION_FAILED", message: 'Atomize Studio could not resolve this template\'s extends/mixins: template "base" not found.' } });
  });
});

function makeTemplate(overrides: Record<string, unknown> = {}): unknown {
  return {
    version: "1.0",
    name: "Test Template",
    filter: {},
    tasks: [
      { title: "Task A", estimationPercent: 60 },
      { title: "Task B", estimationPercent: 40 },
    ],
    ...overrides,
  };
}

const connection = { organizationUrl: "https://dev.azure.com/org", project: "P", team: "T", token: "secret" };

describe("generate.queryParents", () => {
  it("passes the Preview Source and resolved connection to the injected service, returning its Parent Work Items", async () => {
    let received: unknown;
    const generating: SidecarServices = {
      ...services,
      queryGenerateParents: async (params) => { received = params; return { parents: [{ id: "1031", title: "Add OAuth login" } as never] }; },
    };
    await expect(handleLine(JSON.stringify({ jsonrpc: "2.0", id: 80, method: "generate.queryParents", params: { source: "template:release-checklist", connection } }), generating))
      .resolves.toEqual({ jsonrpc: "2.0", id: 80, result: { parents: [{ id: "1031", title: "Add OAuth login" }] } });
    expect(received).toEqual({ source: "template:release-checklist", connection });
  });

  it("passes withTasks through, so the Work Item Browser can list Parent Work Items to finish", async () => {
    let received: unknown;
    const generating: SidecarServices = {
      ...services,
      queryGenerateParents: async (params) => { received = params; return { parents: [] }; },
    };
    await handleLine(JSON.stringify({ jsonrpc: "2.0", id: 82, method: "generate.queryParents", params: { source: "template:release-checklist", connection, withTasks: true } }), generating);
    expect(received).toEqual({ source: "template:release-checklist", connection, withTasks: true });
  });

  it("rejects a missing source as INVALID_PARAMS", async () => {
    await expect(handleLine(JSON.stringify({ jsonrpc: "2.0", id: 81, method: "generate.queryParents", params: { connection } }), services))
      .resolves.toMatchObject({ jsonrpc: "2.0", id: 81, error: { code: "INVALID_PARAMS" } });
  });
});

describe("Generate failure messages", () => {
  it("keeps a safe platform failure detail instead of blaming the connection", () => {
    const codes = {
      tokenExpired: "GENERATE_TOKEN_EXPIRED",
      authFailed: "GENERATE_AUTH_FAILED",
      failed: "GENERATE_RUN_FAILED",
      message: "Atomize could not complete this Generate run. Check the connection and try again.",
    };
    const failure = classifyAdapterError(new PlatformError("Failed to create task: TF401320: Rule validation error.", "azure-devops"), codes);
    expect(failure).toMatchObject({ code: "GENERATE_RUN_FAILED", message: "Atomize could not complete this Generate run: Failed to create task: TF401320: Rule validation error." });
    expect(failure).not.toHaveProperty("tokenRejected");
  });
});

describe("generate.run", () => {
  it("passes runId, source, connection, dryRun, and scope to the injected service", async () => {
    let received: unknown;
    const generating: SidecarServices = {
      ...services,
      runGenerate: async (params) => { received = params; return { report: { templateName: "Release Checklist", parentsProcessed: 1, parentsSuccess: 1, parentsFailed: 0, tasksCalculated: 2, tasksCreated: 2, tasksSkipped: 0, results: [], errors: [], warnings: [], executionTime: 0, dryRun: true } as never }; },
    };
    const params = { runId: "run-1", source: "template:release-checklist", connection, dryRun: true, scope: { kind: "parents", parentIds: ["1031"] } };
    await expect(handleLine(JSON.stringify({ jsonrpc: "2.0", id: 90, method: "generate.run", params }), generating))
      .resolves.toMatchObject({ jsonrpc: "2.0", id: 90, result: { report: { parentsProcessed: 1 } } });
    expect(received).toEqual({ ...params, continueOnError: false });
  });

  it("accepts a filter scope with no parentIds", async () => {
    let received: unknown;
    const generating: SidecarServices = {
      ...services,
      runGenerate: async (params) => { received = params; return { report: {} as never }; },
    };
    const params = { runId: "run-2", source: "template:release-checklist", connection, dryRun: false, scope: { kind: "filter" } };
    await handleLine(JSON.stringify({ jsonrpc: "2.0", id: 91, method: "generate.run", params }), generating);
    expect(received).toEqual({ ...params, continueOnError: false });
  });

  it("passes resume on a Parents scope through, so a run finishes partly created Parent Work Items", async () => {
    let received: unknown;
    const generating: SidecarServices = {
      ...services,
      runGenerate: async (params) => { received = params; return { report: {} as never }; },
    };
    const params = { runId: "run-7", source: "template:release-checklist", connection, dryRun: true, scope: { kind: "parents", parentIds: ["1031"], resume: true } };
    await handleLine(JSON.stringify({ jsonrpc: "2.0", id: 96, method: "generate.run", params }), generating);
    expect(received).toMatchObject({ scope: { kind: "parents", parentIds: ["1031"], resume: true } });
  });

  it("rejects a missing dryRun flag as INVALID_PARAMS", async () => {
    const params = { runId: "run-3", source: "template:release-checklist", connection, scope: { kind: "filter" } };
    await expect(handleLine(JSON.stringify({ jsonrpc: "2.0", id: 92, method: "generate.run", params }), services))
      .resolves.toMatchObject({ jsonrpc: "2.0", id: 92, error: { code: "INVALID_PARAMS" } });
  });

  it("rejects an unknown field instead of dropping it", async () => {
    const params = { runId: "run-4", source: "template:release-checklist", connection, dryRun: true, scope: { kind: "filter" }, dry_run: false };
    await expect(handleLine(JSON.stringify({ jsonrpc: "2.0", id: 94, method: "generate.run", params }), services))
      .resolves.toEqual({ jsonrpc: "2.0", id: 94, error: { code: "INVALID_PARAMS", message: "Generating requires a run id, Template source, resolved connection, scope, and dryRun flag." } });
  });

  it("rejects an unknown field in the connection", async () => {
    const params = { runId: "run-5", source: "template:release-checklist", connection: { ...connection, pat: "x" }, dryRun: true, scope: { kind: "filter" } };
    await expect(handleLine(JSON.stringify({ jsonrpc: "2.0", id: 95, method: "generate.run", params }), services))
      .resolves.toMatchObject({ error: { code: "INVALID_PARAMS" } });
  });

  it("rejects a continueOnError that isn't a boolean", async () => {
    const params = { runId: "run-6", source: "template:release-checklist", connection, dryRun: true, scope: { kind: "filter" }, continueOnError: "yes" };
    await expect(handleLine(JSON.stringify({ jsonrpc: "2.0", id: 96, method: "generate.run", params }), services))
      .resolves.toMatchObject({ error: { code: "INVALID_PARAMS" } });
  });

  it("treats a null continueOnError, as the relay sends an unset one, as false", async () => {
    let received: unknown;
    const generating: SidecarServices = {
      ...services,
      runGenerate: async (params) => { received = params; return { report: {} as never }; },
    };
    const params = { runId: "run-7", source: "template:release-checklist", connection, dryRun: true, scope: { kind: "filter" }, continueOnError: null };
    await handleLine(JSON.stringify({ jsonrpc: "2.0", id: 97, method: "generate.run", params }), generating);
    expect(received).toEqual({ ...params, continueOnError: false });
  });

  it("rejects a parents scope with an empty parentIds array as INVALID_PARAMS", async () => {
    const params = { runId: "run-4", source: "template:release-checklist", connection, dryRun: true, scope: { kind: "parents", parentIds: [] } };
    await expect(handleLine(JSON.stringify({ jsonrpc: "2.0", id: 93, method: "generate.run", params }), services))
      .resolves.toMatchObject({ jsonrpc: "2.0", id: 93, error: { code: "INVALID_PARAMS" } });
  });

  it("answers a cancelled run with the report of what it did, so Studio can show which Parent Work Items stopped early", async () => {
    let finish!: () => void;
    const generating: SidecarServices = {
      ...services,
      activeRequests: new Map(),
      runGenerate: (_params, signal) => new Promise((resolve) => {
        finish = () => resolve({ report: { stopped: { reason: signal.aborted ? "cancelled" : "none", message: "The run was cancelled.", parentsNotStarted: ["2"] } } as never });
      }),
    };
    const params = { runId: "run-5", source: "template:release-checklist", connection, dryRun: false, scope: { kind: "filter" } };
    const pending = handleLine(JSON.stringify({ jsonrpc: "2.0", id: 94, method: "generate.run", params }), generating);
    while (!generating.activeRequests.has(94)) await new Promise((resolve) => setTimeout(resolve, 0));
    await expect(handleLine('{"jsonrpc":"2.0","method":"$/cancelRequest","params":{"id":94}}', generating)).resolves.toBeUndefined();
    finish();
    await expect(pending).resolves.toMatchObject({ jsonrpc: "2.0", id: 94, result: { report: { stopped: { reason: "cancelled", parentsNotStarted: ["2"] } } } });
  });

  it("answers a run cancelled before it started with REQUEST_CANCELLED", async () => {
    const generating: SidecarServices = {
      ...services,
      activeRequests: new Map(),
      runGenerate: (_params, signal) => new Promise<never>((_, reject) => {
        signal.addEventListener("abort", () => reject(Object.assign(new Error("Request cancelled."), { code: "REQUEST_CANCELLED" })));
      }),
    };
    const params = { runId: "run-6", source: "template:release-checklist", connection, dryRun: false, scope: { kind: "filter" } };
    const pending = handleLine(JSON.stringify({ jsonrpc: "2.0", id: 95, method: "generate.run", params }), generating);
    while (!generating.activeRequests.has(95)) await new Promise((resolve) => setTimeout(resolve, 0));
    await handleLine('{"jsonrpc":"2.0","method":"$/cancelRequest","params":{"id":95}}', generating);
    await expect(pending).resolves.toMatchObject({ jsonrpc: "2.0", id: 95, error: { code: "REQUEST_CANCELLED" } });
  });
});

describe("ai.authStatus", () => {
  it("delegates to the injected service and returns its result", async () => {
    const checking: SidecarServices = { ...services, checkCopilotAuth: async () => ({ authenticated: false }) };
    await expect(handleLine('{"jsonrpc":"2.0","id":97,"method":"ai.authStatus"}', checking))
      .resolves.toEqual({ jsonrpc: "2.0", id: 97, result: { authenticated: false } });
  });
});

describe("preview.inspect", () => {
  it("resolves the source with validation disabled and inspects the result", async () => {
    let received: unknown;
    const inspecting: SidecarServices = {
      ...services,
      library: {
        ...services.library,
        getRunnableTemplate: async (source, options) => {
          received = { source, options };
          return { template: makeTemplate(), meta: {}, source: { kind: "file", input: source }, validation: { valid: true, errors: [] } } as never;
        },
      },
    };
    await expect(handleLine('{"jsonrpc":"2.0","id":50,"method":"preview.inspect","params":{"source":"template:delivery"}}', inspecting))
      .resolves.toEqual({ jsonrpc: "2.0", id: 50, result: { fields: [{ name: "estimation", type: "number", sources: ["estimation"], required: true }] } });
    expect(received).toEqual({ source: "template:delivery", options: { validate: false } });
  });

  it("rejects a request missing a source", async () => {
    await expect(handleLine('{"jsonrpc":"2.0","id":51,"method":"preview.inspect","params":{}}', services))
      .resolves.toEqual({ jsonrpc: "2.0", id: 51, error: { code: "INVALID_PARAMS", message: "Inspecting a Template requires its source." } });
  });

  it("wraps a resolution failure as TEMPLATE_RESOLUTION_FAILED", async () => {
    const failing: SidecarServices = {
      ...services,
      library: { ...services.library, getRunnableTemplate: async () => { throw new Error("template not found."); } },
    };
    await expect(handleLine('{"jsonrpc":"2.0","id":52,"method":"preview.inspect","params":{"source":"template:missing"}}', failing))
      .resolves.toEqual({ jsonrpc: "2.0", id: 52, error: { code: "TEMPLATE_RESOLUTION_FAILED", message: "Atomize Studio could not resolve this Template: template not found." } });
  });
});

describe("preview.mockParent", () => {
  it("resolves the source with validation disabled and previews against the Mock Parent", async () => {
    const previewing: SidecarServices = {
      ...services,
      library: { ...services.library, getRunnableTemplate: async () => ({ template: makeTemplate(), meta: {}, source: { kind: "file", input: "" }, validation: { valid: true, errors: [] } }) as never },
    };
    await expect(handleLine('{"jsonrpc":"2.0","id":53,"method":"preview.mockParent","params":{"source":"/tmp/delivery.atomize.yaml","mockParent":"{\\"estimation\\":10}"}}', previewing))
      .resolves.toEqual({
        jsonrpc: "2.0", id: 53, result: {
          tasks: [
            { title: "Task A", estimation: 6, estimationPercent: 60 },
            { title: "Task B", estimation: 4, estimationPercent: 40 },
          ],
          skippedTasks: [],
          estimateUnit: "hours",
          estimationSummary: { parentEstimation: 10, totalTaskEstimation: 10, percentageUsed: 100 },
        },
      });
  });

  it("rejects a request missing source or mockParent", async () => {
    await expect(handleLine('{"jsonrpc":"2.0","id":54,"method":"preview.mockParent","params":{"source":"template:delivery"}}', services))
      .resolves.toEqual({ jsonrpc: "2.0", id: 54, error: { code: "INVALID_PARAMS", message: "Previewing a Template requires its source and Mock Parent values." } });
  });

  it("wraps malformed Mock Parent JSON as MOCK_PARENT_INVALID without resolving the source", async () => {
    let resolved = false;
    const untouched: SidecarServices = {
      ...services,
      library: { ...services.library, getRunnableTemplate: async () => { resolved = true; return { template: makeTemplate(), meta: {}, source: { kind: "file", input: "" }, validation: { valid: true, errors: [] } } as never; } },
    };
    const response = await handleLine('{"jsonrpc":"2.0","id":55,"method":"preview.mockParent","params":{"source":"template:delivery","mockParent":"not json"}}', untouched);
    expect(response).toMatchObject({ jsonrpc: "2.0", id: 55, error: { code: "MOCK_PARENT_INVALID" } });
    expect((response as { error: { message: string } }).error.message).toContain("Invalid Mock Parent JSON");
    expect(resolved).toBe(false);
  });

  it("wraps a resolution failure as TEMPLATE_RESOLUTION_FAILED", async () => {
    const failing: SidecarServices = {
      ...services,
      library: { ...services.library, getRunnableTemplate: async () => { throw new Error("template not found."); } },
    };
    await expect(handleLine('{"jsonrpc":"2.0","id":56,"method":"preview.mockParent","params":{"source":"template:missing","mockParent":"{}"}}', failing))
      .resolves.toEqual({ jsonrpc: "2.0", id: 56, error: { code: "TEMPLATE_RESOLUTION_FAILED", message: "Atomize Studio could not resolve this Template: template not found." } });
  });
});

describe("AI draft protocol", () => {
  it("rejects a late generation result after cancellation and waits for abort acknowledgement", async () => {
    let resolveGeneration!: (value: string) => void;
    let aborted = false;
    const ai: SidecarServices = {
      ...services,
      drafts: new Map(),
      cancelledDrafts: new Set(),
      createDraftSession: async () => ({
        generate: async () => await new Promise<string>((resolve) => { resolveGeneration = resolve; }),
        abort: async () => { aborted = true; }, dispose: async () => {},
      }),
    };
    const generation = handleLine('{"jsonrpc":"2.0","id":12,"method":"ai.generate","params":{"draftId":"draft-cancel","prose":"Build something"}}', ai);
    while (!ai.drafts.has("draft-cancel")) await new Promise((resolve) => setTimeout(resolve, 0));
    await expect(handleLine('{"jsonrpc":"2.0","id":13,"method":"ai.cancel","params":{"draftId":"draft-cancel"}}', ai)).resolves.toEqual({ jsonrpc: "2.0", id: 13, result: { cancelled: true } });
    expect(aborted).toBe(true);
    resolveGeneration("version: '1.0'\nname: Late\nfilter: {}\ntasks: []");
    await expect(generation).resolves.toMatchObject({ error: { code: "AI_DRAFT_CANCELLED" } });
  });

  it("repairs an invalid draft by re-prompting with its validation errors", async () => {
    const prompts: string[] = [];
    const outputs = [
      "version: '1.0'\nname: Draft\nfilter: {}\ntasks:\n  - title: ''\n    estimationPercent: 120\n",
      "version: '1.0'\nname: Draft\nfilter: {}\ntasks:\n  - title: Build\n    estimationPercent: 100\n",
    ];
    const ai: SidecarServices = {
      ...services,
      drafts: new Map(),
      cancelledDrafts: new Set(),
      createDraftSession: async () => ({
        generate: async (_system, user) => { prompts.push(user); return outputs[prompts.length - 1] ?? ""; },
        abort: async () => {}, dispose: async () => {},
      }),
    };
    await expect(handleLine('{"jsonrpc":"2.0","id":15,"method":"ai.generate","params":{"draftId":"draft-repair","prose":"Build something"}}', ai))
      .resolves.toEqual({ jsonrpc: "2.0", id: 15, result: { template: { formatVersion: "1.0", version: "1.0", name: "Draft", filter: {}, tasks: [{ title: "Build", estimationPercent: 100 }] } } });
    expect(prompts).toHaveLength(2);
    expect(prompts[1]).toContain("Previous attempt failed validation");
  });

  it("keeps a Template-shaped draft that is still invalid after repairs editable, with its errors", async () => {
    let disposed = false;
    let calls = 0;
    const ai: SidecarServices = {
      ...services,
      drafts: new Map(),
      cancelledDrafts: new Set(),
      createDraftSession: async () => ({
        generate: async () => { calls += 1; return "version: '1.0'\nname: Draft\nfilter: {}\ntasks:\n  - title: ''\n    estimationPercent: 120\n"; },
        abort: async () => {}, dispose: async () => { disposed = true; },
      }),
    };
    const response = await handleLine('{"jsonrpc":"2.0","id":10,"method":"ai.generate","params":{"draftId":"draft-1","prose":"Build something"}}', ai) as RpcResponse;
    expect(response.result).toMatchObject({ template: { version: "1.0", name: "Draft", filter: {}, tasks: [{ title: "", estimationPercent: 120 }] } });
    expect((response.result as { errors: string[] }).errors.length).toBeGreaterThan(0);
    expect(calls).toBe(3);
    expect(disposed).toBe(true);
  });

  it("streams the first attempt through session.stream and notifies progress by accumulated length", async () => {
    const notifications: unknown[] = [];
    const template = "version: '1.0'\nname: Draft\nfilter: {}\ntasks:\n  - title: Build\n    estimationPercent: 100\n";
    const chunks: [string, string] = [template.slice(0, 10), template.slice(10)];
    const ai: SidecarServices = {
      ...services,
      drafts: new Map(),
      cancelledDrafts: new Set(),
      notify: (notification) => notifications.push(notification),
      createDraftSession: async () => ({
        generate: async () => { throw new Error("generate() should not be called when stream() is available"); },
        stream: async function* () { for (const chunk of chunks) yield chunk; },
        abort: async () => {}, dispose: async () => {},
      }),
    };
    await expect(handleLine('{"jsonrpc":"2.0","id":14,"method":"ai.generate","params":{"draftId":"draft-stream","prose":"Build something"}}', ai))
      .resolves.toEqual({ jsonrpc: "2.0", id: 14, result: { template: { formatVersion: "1.0", version: "1.0", name: "Draft", filter: {}, tasks: [{ title: "Build", estimationPercent: 100 }] } } });
    expect(notifications).toEqual([
      { jsonrpc: "2.0", method: "ai.progress", params: { draftId: "draft-stream", length: chunks[0].length } },
      { jsonrpc: "2.0", method: "ai.progress", params: { draftId: "draft-stream", length: template.length } },
    ]);
  });

  it("retries malformed output no more than three times", async () => {
    let calls = 0;
    const ai: SidecarServices = { ...services, drafts: new Map(), cancelledDrafts: new Set(), createDraftSession: async () => ({ generate: async () => { calls += 1; return "not a template"; }, abort: async () => {}, dispose: async () => {} }) };
    await expect(handleLine('{"jsonrpc":"2.0","id":11,"method":"ai.generate","params":{"draftId":"draft-2","prose":"Build something"}}', ai)).resolves.toMatchObject({ error: { code: "AI_DRAFT_MALFORMED" } });
    expect(calls).toBe(3);
  });
});

describe("AI improve protocol", () => {
  const template = { version: "1.0", name: "Backend", filter: {}, tasks: [{ title: "Build", estimationPercent: 100 }] };
  const proposal = "version: '1.0'\nname: Backend\nfilter: {}\ntasks:\n  - title: Build\n    estimationPercent: 80\n  - title: Review\n    estimationPercent: 20\nimprovementNotes:\n  - Added a review task.\n";

  it("returns the proposal and Copilot's notes, sending the guidance and the current Template", async () => {
    const prompts: string[] = [];
    const ai: SidecarServices = {
      ...services,
      drafts: new Map(),
      cancelledDrafts: new Set(),
      createDraftSession: async () => ({ generate: async (_system, user) => { prompts.push(user); return proposal; }, abort: async () => {}, dispose: async () => {} }),
    };
    const line = JSON.stringify({ jsonrpc: "2.0", id: 30, method: "ai.improve", params: { draftId: "improve-1", template, guidance: "Add reviews" } });
    await expect(handleLine(line, ai)).resolves.toEqual({
      jsonrpc: "2.0",
      id: 30,
      result: { template: { formatVersion: "1.0", version: "1.0", name: "Backend", filter: {}, tasks: [{ title: "Build", estimationPercent: 80 }, { title: "Review", estimationPercent: 20 }] }, notes: ["Added a review task."] },
    });
    expect(prompts[0]).toContain("Add reviews");
    expect(prompts[0]).toContain("Template to improve");
  });

  it("can be cancelled through ai.cancel", async () => {
    let resolveGeneration!: (value: string) => void;
    const ai: SidecarServices = {
      ...services,
      drafts: new Map(),
      cancelledDrafts: new Set(),
      createDraftSession: async () => ({ generate: async () => await new Promise<string>((resolve) => { resolveGeneration = resolve; }), abort: async () => {}, dispose: async () => {} }),
    };
    const improving = handleLine(JSON.stringify({ jsonrpc: "2.0", id: 31, method: "ai.improve", params: { draftId: "improve-2", template } }), ai);
    while (!ai.drafts.has("improve-2")) await new Promise((resolve) => setTimeout(resolve, 0));
    await handleLine('{"jsonrpc":"2.0","id":32,"method":"ai.cancel","params":{"draftId":"improve-2"}}', ai);
    resolveGeneration(proposal);
    await expect(improving).resolves.toMatchObject({ error: { code: "AI_DRAFT_CANCELLED" } });
  });

  it("rejects a request without a Template", async () => {
    await expect(handleLine('{"jsonrpc":"2.0","id":33,"method":"ai.improve","params":{"draftId":"improve-3"}}', services))
      .resolves.toMatchObject({ error: { code: "INVALID_PARAMS" } });
  });
});

describe("AI grounding protocol", () => {
  const aiServices = (prompts: string[], output: string): SidecarServices => ({
    ...services,
    drafts: new Map(),
    cancelledDrafts: new Set(),
    createDraftSession: async () => ({
      generate: async (_system, user) => { prompts.push(user); return output; },
      abort: async () => {}, dispose: async () => {},
    }),
  });
  const parentGrounding = { parents: [{ id: "7", title: "STORY-MARKER", type: "Bug", state: "Done", tasks: [] }], includesSensitiveContext: false };

  it("rejects Parent Work Items sent with an AI draft, so they never reach Copilot", async () => {
    const prompts: string[] = [];
    const ai = aiServices(prompts, "version: '1.0'\nname: Draft\nfilter: {}\ntasks:\n  - title: Build\n    estimationPercent: 100\n");
    await expect(handleLine(JSON.stringify({ jsonrpc: "2.0", id: 44, method: "ai.generate", params: { draftId: "d-examples", prose: "Bug triage", parentGrounding } }), ai))
      .resolves.toMatchObject({ error: { code: "INVALID_PARAMS" } });
    expect(prompts).toEqual([]);
  });

  it("sends Project Grounding with an improvement, and never Parent Work Items", async () => {
    const prompts: string[] = [];
    const ai = aiServices(prompts, "version: '1.0'\nname: B\nfilter: {}\ntasks:\n  - title: Build\n    estimationPercent: 100\n");
    const template = { version: "1.0", name: "B", filter: {}, tasks: [{ title: "Build", estimationPercent: 100 }] };
    const grounding = { workItemTypes: ["PROJECT-MARKER"] };
    await handleLine(JSON.stringify({ jsonrpc: "2.0", id: 52, method: "ai.improve", params: { draftId: "i-grounded", template, grounding } }), ai);
    expect(prompts[0]).toContain("PROJECT-MARKER");
    await expect(handleLine(JSON.stringify({ jsonrpc: "2.0", id: 55, method: "ai.improve", params: { draftId: "i-stories", template, grounding, parentGrounding } }), ai))
      .resolves.toMatchObject({ error: { code: "INVALID_PARAMS" } });
    expect(prompts).toHaveLength(1);
  });

  it("no longer offers Work Item Search or Parent Work Item Grounding", async () => {
    for (const method of ["parents.search", "grounding.parents", "parents.applied"]) {
      await expect(handleLine(JSON.stringify({ jsonrpc: "2.0", id: 53, method, params: {} }), services))
        .resolves.toMatchObject({ error: { code: "METHOD_NOT_FOUND" } });
    }
  });
});

describe("Reference Documents protocol", () => {
  async function workspace() {
    const root = await mkdtemp(join(tmpdir(), "studio-refs-"));
    await mkdir(join(root, ".atomize"));
    await mkdir(join(root, "docs"));
    await writeFile(join(root, ".atomize", "ai.yaml"), "referenceDocuments:\n  - file:docs/how-we-work.md\n");
    await writeFile(join(root, "docs", "how-we-work.md"), "REF-MARKER: we always pair on reviews");
    await writeFile(join(root, "docs", "long.md"), "x".repeat(30_000));
    return root;
  }

  it("finds the Workspace Root around a file and lists its Project Reference Documents", async () => {
    const root = await workspace();
    try {
      const response = await handleLine(JSON.stringify({ jsonrpc: "2.0", id: 60, method: "references.list", params: { startPath: join(root, "docs", "how-we-work.md") } }), services) as RpcResponse;
      expect(response.result).toEqual({ workspaceRoot: root, entries: ["file:docs/how-we-work.md"], problems: [] });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("saves an entry to ai.yaml", async () => {
    const root = await workspace();
    try {
      await handleLine(JSON.stringify({ jsonrpc: "2.0", id: 61, method: "references.save", params: { workspaceRoot: root, entry: "file:docs/long.md" } }), services);
      expect(await readFile(join(root, ".atomize", "ai.yaml"), "utf8")).toContain("file:docs/long.md");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("loads and fits documents, reporting shortening and anything it couldn't use", async () => {
    const root = await workspace();
    try {
      const entries = ["file:docs/how-we-work.md", "file:docs/long.md", "file:../outside.md", "wiki:Team.wiki/Process"];
      const response = await handleLine(JSON.stringify({ jsonrpc: "2.0", id: 62, method: "references.load", params: { workspaceRoot: root, entries } }), services) as RpcResponse;
      const result = response.result as { grounding: { documents: { ref: string; truncated: boolean }[] }; notices: string[]; skipped: { entry: string }[] };
      expect(result.grounding.documents.map((d) => [d.ref, d.truncated])).toEqual([["file:docs/how-we-work.md", false], ["file:docs/long.md", true]]);
      expect(result.notices[0]).toContain('"long.md" will be shortened');
      expect(result.skipped.map((s) => s.entry)).toEqual(["file:../outside.md", "wiki:Team.wiki/Process"]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("sends Reference Documents with an AI draft", async () => {
    const prompts: string[] = [];
    const ai: SidecarServices = {
      ...services,
      drafts: new Map(),
      cancelledDrafts: new Set(),
      createDraftSession: async () => ({
        generate: async (_system, user) => { prompts.push(user); return "version: '1.0'\nname: Draft\nfilter: {}\ntasks:\n  - title: Build\n    estimationPercent: 100\n"; },
        abort: async () => {}, dispose: async () => {},
      }),
    };
    const documentGrounding = { documents: [{ ref: "file:x.md", title: "x.md", text: "DOC-MARKER", truncated: false, originalLength: 10 }] };
    await handleLine(JSON.stringify({ jsonrpc: "2.0", id: 63, method: "ai.generate", params: { draftId: "d-docs", prose: "Anything", documentGrounding } }), ai);
    expect(prompts[0]).toContain("DOC-MARKER");
  });
});

describe("token rejection in error responses", () => {
  const codes = { tokenExpired: "X_TOKEN_EXPIRED", authFailed: "X_AUTH_FAILED", failed: "X_FAILED", message: "Failed. Check the connection and try again." };

  it("marks an expired or refused token, whatever the code is called", () => {
    expect(classifyAdapterError(new AuthError("Authentication failed: personal access token expired"), codes)).toMatchObject({ code: "X_TOKEN_EXPIRED", tokenRejected: true });
    expect(classifyAdapterError(new AuthError("Authentication failed"), codes)).toMatchObject({ code: "X_AUTH_FAILED", tokenRejected: true });
    expect(classifyAdapterError(new Error("socket hang up"), codes)).not.toHaveProperty("tokenRejected");
  });

  it("carries tokenRejected in the JSON-RPC error so the relay can forget the token", async () => {
    const rejecting: SidecarServices = { ...services, fetchGrounding: async () => { throw Object.assign(new Error("expired"), { code: "GROUNDING_TOKEN_EXPIRED", tokenRejected: true }); } };
    const response = await handleLine('{"jsonrpc":"2.0","id":4,"method":"grounding.fetch","params":{"organizationUrl":"https://dev.azure.com/org","project":"P","team":"T","token":"t"}}', rejecting);
    expect(response?.error).toEqual({ code: "GROUNDING_TOKEN_EXPIRED", message: "expired", tokenRejected: true });
  });
});

describe("undo requests", () => {
  const connection = { organizationUrl: "https://dev.azure.com/org", project: "P", team: "T", token: "secret" };
  const request = (id: number, method: string, params: unknown, svc: SidecarServices) => handleLine(JSON.stringify({ jsonrpc: "2.0", id, method, params }), svc);

  it("passes undo.list its connection and window to the service and answers its result", async () => {
    let received: unknown;
    const undoing: SidecarServices = { ...services, listUndoRuns: async (params) => { received = params; return { supported: true, runs: [] }; } };
    await expect(request(120, "undo.list", { connection, since: "2026-01-01T00:00:00.000Z" }, undoing)).resolves.toEqual({ jsonrpc: "2.0", id: 120, result: { supported: true, runs: [] } });
    expect(received).toEqual({ connection, since: "2026-01-01T00:00:00.000Z" });
  });
  it("accepts a null window, which the Rust relay sends for an unset value", async () => {
    let received: { since?: string } | undefined;
    const undoing: SidecarServices = { ...services, listUndoRuns: async (params) => { received = params; return { supported: true, runs: [] }; } };
    await request(121, "undo.list", { connection, since: null }, undoing);
    expect(received?.since).toBeUndefined();
  });
  it("rejects undo params that don't match, without reaching the service", async () => {
    await expect(request(122, "undo.list", { connection, since: "yesterday" }, services)).resolves.toMatchObject({ error: { code: "INVALID_PARAMS" } });
    await expect(request(123, "undo.plan", { connection }, services)).resolves.toMatchObject({ error: { code: "INVALID_PARAMS" } });
    await expect(request(124, "undo.execute", { connection, runId: "r1", previewedTaskIds: [] }, services)).resolves.toMatchObject({ error: { code: "INVALID_PARAMS" } });
    await expect(request(125, "undo.execute", { connection, runId: " ", undoId: "u1", previewedTaskIds: [] }, services)).resolves.toMatchObject({ error: { code: "INVALID_PARAMS" } });
  });
  it("refuses an execute that names no previewed Tasks", async () => {
    await expect(request(130, "undo.execute", { connection, undoId: "u", runId: "r1" }, services)).resolves.toMatchObject({ error: { code: "INVALID_PARAMS" } });
  });
  it("hands undo.plan and undo.execute their params, and undo.execute the request's cancel signal", async () => {
    const seen: unknown[] = [];
    let signal: AbortSignal | undefined;
    const undoing: SidecarServices = {
      ...services,
      planUndo: async (params) => { seen.push(params); return { plan: { runId: "r1", template: { kind: "catalog", ref: "a/b" }, removable: [], kept: [] } }; },
      executeUndo: async (params, received) => { seen.push(params); signal = received; return { result: { runId: "r1", removed: [], kept: [], failed: [], notAttempted: [], cancelled: false } }; },
    };
    await request(126, "undo.plan", { connection, runId: "r1" }, undoing);
    await request(127, "undo.execute", { connection, undoId: "u1", runId: "r1", previewedTaskIds: ["1"] }, undoing);
    expect(seen).toEqual([{ connection, runId: "r1" }, { connection, undoId: "u1", runId: "r1", previewedTaskIds: ["1"] }]);
    expect(signal).toBeInstanceOf(AbortSignal);
  });
  it("still answers a cancelled undo.execute, with what it did", async () => {
    const undoing: SidecarServices = {
      ...services,
      executeUndo: (_params, signal) => new Promise((resolve) => {
        signal.addEventListener("abort", () => resolve({ result: { runId: "r1", removed: [], kept: [], failed: [], notAttempted: [], cancelled: true } }));
      }),
    };
    const pending = request(128, "undo.execute", { connection, undoId: "u1", runId: "r1", previewedTaskIds: ["1"] }, undoing);
    await handleLine(JSON.stringify({ jsonrpc: "2.0", method: "$/cancelRequest", params: { id: 128 } }), undoing);
    await expect(pending).resolves.toMatchObject({ id: 128, result: { result: { cancelled: true } } });
  });
  it("suppresses a cancelled undo.plan like any other request", async () => {
    const undoing: SidecarServices = { ...services, planUndo: (_params, signal) => new Promise((_, reject) => signal.addEventListener("abort", () => reject(new Error("cancelled")))) };
    const pending = request(129, "undo.plan", { connection, runId: "r1" }, undoing);
    await handleLine(JSON.stringify({ jsonrpc: "2.0", method: "$/cancelRequest", params: { id: 129 } }), undoing);
    await expect(pending).resolves.toBeUndefined();
  });
});

describe("Undo against a platform", () => {
  const connection = { organizationUrl: "https://dev.azure.com/org/", project: "My P", team: "T", token: "secret" };
  const marker = (runId: string) => formatProvenanceMarker({ template: { kind: "catalog", ref: "team/delivery" }, runId });
  const created = (id: string, runId: string) => ({ id, title: `Task ${id}`, type: "Task", state: "To Do", parentId: "S1", parentLinkComment: marker(runId), createdDate: new Date("2026-05-01T10:00:00Z") });
  const revisions = new Map<string, { rev: number; changedBy: string; changedDate: Date }[]>([
    ["1", [{ rev: 1, changedBy: "me", changedDate: new Date("2026-05-01T10:00:00Z") }]],
    ["2", [{ rev: 1, changedBy: "me", changedDate: new Date("2026-05-01T10:00:00Z") }, { rev: 2, changedBy: "alex", changedDate: new Date("2026-05-02T09:00:00Z") }]],
  ]);
  const deleted: string[] = [];
  const undoable = {
    getCurrentIdentity: async () => "me",
    listTasksCreatedSince: async () => [created("1", "r1"), created("2", "r1")],
    getTaskRevisions: async (id: string) => revisions.get(id) ?? [],
    deleteTaskToRecycleBin: async (id: string) => { deleted.push(id); },
    getChildren: async () => [],
  };
  const connectTo = (platform: object) => (async () => platform) as never;
  const signal = new AbortController().signal;

  it("lists runs with dates as ISO strings", async () => {
    const { supported, runs } = await listUndoRuns({ connection }, signal, connectTo(undoable));
    expect(supported).toBe(true);
    expect(runs).toEqual([{ runId: "r1", firstCreatedAt: "2026-05-01T10:00:00.000Z", lastCreatedAt: "2026-05-01T10:00:00.000Z", template: { kind: "catalog", ref: "team/delivery" }, parentIds: ["S1"], taskCount: 2 }]);
  });
  it("answers an adapter that cannot Undo as unsupported for the list, and refuses to plan or execute", async () => {
    expect(await listUndoRuns({ connection }, signal, connectTo({}))).toEqual({ supported: false, runs: [] });
    await expect(planUndoRun({ connection, runId: "r1" }, signal, connectTo({}))).rejects.toMatchObject({ code: "UNDO_UNSUPPORTED" });
    await expect(executeUndoRun({ connection, undoId: "u", runId: "r1", previewedTaskIds: [] }, () => {}, signal, connectTo({}))).rejects.toMatchObject({ code: "UNDO_UNSUPPORTED" });
  });
  it("plans removable and kept Tasks with their reasons and browser links", async () => {
    const { plan } = await planUndoRun({ connection, runId: "r1" }, signal, connectTo(undoable));
    expect(plan.removable.map((task) => task.id)).toEqual(["1"]);
    expect(plan.removable[0]?.url).toBe("https://dev.azure.com/org/My%20P/_workitems/edit/1");
    expect(plan.kept).toMatchObject([{ id: "2", reason: { kind: "changed", by: "alex", at: "2026-05-02T09:00:00.000Z" } }]);
  });
  it("names an unknown run", async () => {
    await expect(planUndoRun({ connection, runId: "nope" }, signal, connectTo(undoable))).rejects.toMatchObject({ code: "UNDO_RUN_NOT_FOUND" });
  });
  it("executes, reporting progress per Task, and removes only the untouched Task", async () => {
    deleted.length = 0;
    const progress: unknown[] = [];
    const { result } = await executeUndoRun({ connection, undoId: "u1", runId: "r1", previewedTaskIds: ["1"] }, (n) => progress.push(n), signal, connectTo(undoable));
    expect(deleted).toEqual(["1"]);
    expect(result.removed.map((task) => task.id)).toEqual(["1"]);
    expect(result.kept.map((task) => task.id)).toEqual(["2"]);
    expect(result.cancelled).toBe(false);
    expect(progress).toMatchObject([{ method: "undo.progress", params: { undoId: "u1", outcome: "removed", done: 1, total: 1, task: { id: "1" } } }]);
  });
  it("removes only Tasks that were in the preview and reports a Task it never previewed as kept", async () => {
    deleted.length = 0;
    const both = { ...undoable, getTaskRevisions: async () => [{ rev: 1, changedBy: "me", changedDate: new Date("2026-05-01T10:00:00Z") }], listTasksCreatedSince: async () => [created("1", "r1"), created("3", "r1")] };
    const { result } = await executeUndoRun({ connection, undoId: "u3", runId: "r1", previewedTaskIds: ["1"] }, () => {}, signal, connectTo(both));
    expect(deleted).toEqual(["1"]);
    expect(result.removed.map((task) => task.id)).toEqual(["1"]);
    expect(result.kept).toMatchObject([{ id: "3", reason: { kind: "not-previewed" } }]);
  });
  it("settles a cancelled execute with the Tasks it never reached", async () => {
    deleted.length = 0;
    const controller = new AbortController();
    controller.abort();
    const { result } = await executeUndoRun({ connection, undoId: "u2", runId: "r1", previewedTaskIds: ["1"] }, () => {}, controller.signal, connectTo(undoable));
    expect(deleted).toEqual([]);
    expect(result).toMatchObject({ cancelled: true, notAttempted: [{ id: "1" }] });
  });
  it("marks a refused token as rejected", async () => {
    const refusing = async () => { throw new AuthError("Authentication failed"); };
    await expect(listUndoRuns({ connection }, signal, refusing as never)).rejects.toMatchObject({ code: "UNDO_AUTH_FAILED", tokenRejected: true });
  });
});
