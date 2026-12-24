import { describe, expect, test } from "bun:test";
import { getNonInteractiveLiveExecutionError } from "@/cli/commands/generate.command";
import {
  type GenerateCommandApplicationDeps,
  type GenerateCommandOptions,
  runGenerateCommandApplication,
} from "@/cli/commands/generate-application";
import { ExitError } from "@/cli/utilities/exit-codes";

async function run(parent: string[], extra: Partial<GenerateCommandOptions> = {}, platform = "azure-devops") {
  const workflowParentIds: Array<string[] | undefined> = [];
  const cancelled: string[] = [];
  const output = { print: () => {}, info: () => {}, warn: () => {}, cancel: (m: string) => cancelled.push(m), outro: () => {} };
  const deps = {
    promptMissingArgs: async () => ({ templatePath: "template:x", platform, dryRun: true }),
    getNonInteractiveLiveExecutionError,
    loadTemplate: async () => ({ name: "T" }),
    parseConcurrency: () => ({ parentConcurrency: 1, taskConcurrency: 1, dependencyConcurrency: 1 }),
    initPlatform: async () => ({}),
    resolveNormalization: async () => false,
    renderFilterCriteria: () => {},
    confirmLiveExecution: async () => {},
    runWorkflow: async (_t: unknown, _p: unknown, options: { parentIds?: string[] }) => {
      workflowParentIds.push(options.parentIds);
      return {};
    },
    printReport: () => 0,
  } as unknown as GenerateCommandApplicationDeps;
  const options = {
    execute: false, continueOnError: false, parentConcurrency: "1", taskConcurrency: "1", dependencyConcurrency: "1",
    verbose: false, includeSensitiveReportData: false, parent, ...extra,
  } as GenerateCommandOptions;
  let error: unknown;
  try {
    await runGenerateCommandApplication({
      templateArg: "template:x", options, config: {} as never, prompts: {} as never, isTTYSession: false, isQuiet: false,
      outputPolicy: { showStandardOutput: true, showClackStatus: true } as never, output: output as never, deps,
    });
  } catch (e) {
    error = e;
  }
  return { workflowParentIds, cancelled, error };
}

describe("generate --parent IDs", () => {
  test("a comma list reaches the run as separate IDs", async () => {
    expect((await run(["39,67,68"])).workflowParentIds).toEqual([["39", "67", "68"]]);
  });

  test("a space list gives the same IDs", async () => {
    expect((await run(["39", "67", "68"])).workflowParentIds).toEqual([["39", "67", "68"]]);
  });

  test("--resume takes a comma list too", async () => {
    expect((await run(["39,67"], { resume: true })).workflowParentIds).toEqual([["39", "67"]]);
  });

  test("an invalid token fails the run naming it, before anything is fetched", async () => {
    const result = await run(["39abc,67"]);
    expect(result.error).toBeInstanceOf(ExitError);
    expect(result.cancelled.join()).toContain('"39abc"');
    expect(result.workflowParentIds).toEqual([]);
  });

  test("repeated IDs are processed once", async () => {
    expect((await run(["39,39", "39"])).workflowParentIds).toEqual([["39"]]);
  });

  test("mock platform IDs aren't required to be numeric", async () => {
    expect((await run(["STORY-003,STORY-005"], {}, "mock")).workflowParentIds).toEqual([["STORY-003", "STORY-005"]]);
  });
});
