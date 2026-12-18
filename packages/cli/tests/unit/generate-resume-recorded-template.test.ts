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

async function run(templateArg: string | undefined, recorded: { ok: true; ref: string } | { ok: false; message: string }) {
  const loaded: string[] = [];
  const cancelled: string[] = [];
  const workflowOptions: Array<{ templateSource?: unknown }> = [];
  const output = { print: () => {}, info: () => {}, warn: () => {}, cancel: (m: string) => { cancelled.push(m); }, outro: () => {} };
  const deps = {
    promptMissingArgs: async (arg: string | undefined) => ({ templatePath: arg, platform: "mock", dryRun: true }),
    getNonInteractiveLiveExecutionError,
    resolveRecordedTemplate: async () => recorded,
    loadTemplate: async (path: string) => {
      loaded.push(path);
      return { name: "T" };
    },
    parseConcurrency: () => ({ storyConcurrency: 1, taskConcurrency: 1, dependencyConcurrency: 1 }),
    initPlatform: async () => ({}),
    resolveNormalization: async () => false,
    renderFilterCriteria: () => {},
    confirmLiveExecution: async () => {},
    runWorkflow: async (_t: unknown, _p: unknown, options: { templateSource?: unknown }) => {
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
  return { loaded, cancelled, workflowOptions, error };
}

describe("generate --resume --story without a Template", () => {
  test("uses the Catalog Template the Stories record", async () => {
    const result = await run(undefined, { ok: true, ref: "template:backend-api" });
    expect(result.loaded).toEqual(["template:backend-api"]);
    expect(result.workflowOptions[0]?.templateSource).toEqual({ kind: "catalog", ref: "backend-api" });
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
