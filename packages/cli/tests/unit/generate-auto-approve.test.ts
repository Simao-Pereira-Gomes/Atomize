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
  parentConcurrency: "1",
  taskConcurrency: "1",
  dependencyConcurrency: "1",
  verbose: false,
  includeSensitiveReportData: false,
};

async function run(options: Partial<GenerateCommandOptions>, isTTYSession: boolean) {
  const confirmLiveExecution = mock(async () => {});
  const warnings: string[] = [];
  const output = {
    print: () => {}, info: () => {}, warn: (m: string) => { warnings.push(m); }, cancel: () => {}, outro: () => {},
  };
  const deps = {
    promptMissingArgs: async () => ({ templatePath: "template:x", platform: "mock", dryRun: false }),
    getNonInteractiveLiveExecutionError,
    loadTemplate: async () => ({ name: "T" }),
    parseConcurrency: () => ({ parentConcurrency: 1, taskConcurrency: 1, dependencyConcurrency: 1 }),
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
  return Object.assign(confirmLiveExecution, { warnings });
}

describe("generate --auto-approve", () => {
  test("skips the live-execution confirmation in a terminal", async () => {
    expect(await run({ autoApprove: true }, true)).not.toHaveBeenCalled();
  });

  test("tells the user the confirmation was skipped", async () => {
    const confirm = await run({ autoApprove: true }, true);
    expect(confirm.warnings).toContain("Live mode: confirmation skipped (--auto-approve)");
  });

  test("a terminal still asks without --auto-approve", async () => {
    expect(await run({ autoApprove: false }, true)).toHaveBeenCalledTimes(1);
  });

  test("a non-interactive session never prompts", async () => {
    expect(await run({ autoApprove: true }, false)).not.toHaveBeenCalled();
  });

  test("a non-interactive session without --auto-approve is refused", () => {
    expect(
      getNonInteractiveLiveExecutionError({ dryRun: false, isTTYSession: false, autoApprove: false }),
    ).toContain("--auto-approve");
  });
});
