import { describe, expect, mock, test } from "bun:test";
import { getNonInteractiveLiveExecutionError } from "@/cli/commands/generate.command";
import {
  type GenerateCommandApplicationDeps,
  type GenerateCommandOptions,
  runGenerateCommandApplication,
} from "@/cli/commands/generate-application";

const baseOptions: GenerateCommandOptions = {
  platform: "mock",
  execute: true,
  continueOnError: false,
  storyConcurrency: "1",
  taskConcurrency: "1",
  dependencyConcurrency: "1",
  verbose: false,
  includeSensitiveReportData: false,
};

async function run(options: Partial<GenerateCommandOptions>, isTTYSession: boolean) {
  const confirmLiveExecution = mock(async () => {});
  const output = {
    print: () => {}, info: () => {}, warn: () => {}, cancel: () => {}, outro: () => {},
  };
  const deps = {
    promptMissingArgs: async () => ({ templatePath: "template:x", platform: "mock", dryRun: false }),
    getNonInteractiveLiveExecutionError,
    loadTemplate: async () => ({ name: "T" }),
    parseConcurrency: () => ({ storyConcurrency: 1, taskConcurrency: 1, dependencyConcurrency: 1 }),
    initPlatform: async () => ({}),
    resolveNormalization: async () => false,
    renderFilterCriteria: () => {},
    confirmLiveExecution,
    runWorkflow: async () => ({}),
    printReport: () => 0,
  } as unknown as GenerateCommandApplicationDeps;

  await runGenerateCommandApplication({
    templateArg: "template:x",
    options: { ...baseOptions, ...options },
    config: {} as never,
    prompts: {} as never,
    isTTYSession,
    isQuiet: false,
    outputPolicy: { showStandardOutput: true, showClackStatus: true } as never,
    output: output as never,
    deps,
  });
  return confirmLiveExecution;
}

describe("generate --auto-approve", () => {
  test("skips the live-execution confirmation in a terminal", async () => {
    expect(await run({ autoApprove: true }, true)).not.toHaveBeenCalled();
  });

  test("a terminal still asks without --auto-approve", async () => {
    expect(await run({ autoApprove: false }, true)).toHaveBeenCalledTimes(1);
  });

  test("a non-interactive session never prompts", async () => {
    expect(await run({ autoApprove: true }, false)).not.toHaveBeenCalled();
  });
});
