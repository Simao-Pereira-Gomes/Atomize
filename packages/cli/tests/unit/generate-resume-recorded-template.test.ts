import { describe, expect, test } from "bun:test";
import { getNonInteractiveLiveExecutionError } from "@/cli/commands/generate.command";
import {
  type GenerateCommandApplicationDeps,
  type GenerateCommandOptions,
  runGenerateCommandApplication,
} from "@/cli/commands/generate-application";
import { ExitError } from "@/cli/utilities/exit-codes";

const baseOptions: GenerateCommandOptions = {
  platform: "mock",
  execute: false,
  continueOnError: false,
  storyConcurrency: "1",
  taskConcurrency: "1",
  dependencyConcurrency: "1",
  verbose: false,
  includeSensitiveReportData: false,
  resume: true,
  story: ["1", "2"],
};

function authRequiringPlatform() {
  const calls: string[] = [];
  let authenticated = false;
  return {
    calls,
    authenticate: async () => {
      calls.push("authenticate");
      authenticated = true;
    },
    getPlatformMetadata: () => ({ name: "Fake", version: "1" }),
    queryWorkItems: async () => {
      if (!authenticated) throw new Error("Not authenticated. Call authenticate() first.");
      calls.push("query");
      return [];
    },
  };
}

async function run(
  templateArg: string | undefined,
  recorded: { ok: true; ref: string } | { ok: false; message: string },
  platformFake: ReturnType<typeof authRequiringPlatform> = authRequiringPlatform(),
) {
  const loaded: string[] = [];
  const cancelled: string[] = [];
  const workflowOptions: Array<{ templateSource?: unknown; connected?: boolean }> = [];
  const output = { print: () => {}, info: () => {}, warn: () => {}, cancel: (m: string) => { cancelled.push(m); }, outro: () => {} };
  const deps = {
    promptMissingArgs: async (arg: string | undefined) => ({ templatePath: arg, platform: "mock", dryRun: true }),
    getNonInteractiveLiveExecutionError,
    resolveRecordedTemplate: async (p: { queryWorkItems(f: unknown): Promise<unknown> }) => {
      await p.queryWorkItems({});
      return recorded;
    },
    loadTemplate: async (path: string) => {
      loaded.push(path);
      return { name: "T" };
    },
    parseConcurrency: () => ({ storyConcurrency: 1, taskConcurrency: 1, dependencyConcurrency: 1 }),
    initPlatform: async () => platformFake,
    resolveNormalization: async () => false,
    renderFilterCriteria: () => {},
    confirmLiveExecution: async () => {},
    runWorkflow: async (_t: unknown, _p: unknown, options: { templateSource?: unknown; connected?: boolean }) => {
      workflowOptions.push(options);
      return {};
    },
    printReport: () => 0,
  } as unknown as GenerateCommandApplicationDeps;
  let error: unknown;
  try {
    await runGenerateCommandApplication({
      templateArg,
      options: baseOptions,
      config: {} as never,
      prompts: {} as never,
      isTTYSession: false,
      isQuiet: false,
      outputPolicy: { showStandardOutput: true, showClackStatus: true } as never,
      output: output as never,
      deps,
    });
  } catch (e) {
    error = e;
  }
  return { loaded, cancelled, workflowOptions, error, platformFake };
}

describe("generate --resume --story without a Template", () => {
  test("uses the Catalog Template the Stories record", async () => {
    const result = await run(undefined, { ok: true, ref: "template:backend-api" });
    expect(result.loaded).toEqual(["template:backend-api"]);
    expect(result.workflowOptions[0]?.templateSource).toEqual({ kind: "catalog", ref: "backend-api" });
  });

  test("authenticates before reading the recorded Template, and only once", async () => {
    const result = await run(undefined, { ok: true, ref: "template:backend-api" });
    expect(result.error).toBeUndefined();
    expect(result.platformFake.calls).toEqual(["authenticate", "query"]);
    expect(result.workflowOptions[0]?.connected).toBe(true);
  });

  test("refuses with the reason when the Stories don't record one usable Template", async () => {
    const result = await run(undefined, { ok: false, message: "STORY 1 records no Template" });
    expect(result.cancelled).toContain("STORY 1 records no Template");
    expect(result.error).toBeInstanceOf(ExitError);
    expect(result.loaded).toEqual([]);
  });

  test("a named Template is used as given, with no lookup", async () => {
    const result = await run("template:other", { ok: false, message: "unused" });
    expect(result.loaded).toEqual(["template:other"]);
    expect(result.error).toBeUndefined();
  });
});
