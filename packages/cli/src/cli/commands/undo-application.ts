import { writeFile } from "node:fs/promises";
import {
  executeUndo,
  type KeptReason,
  listRuns,
  planUndo,
  type UndoPlan,
  type UndoResult,
  UndoRunNotFoundError,
  type UndoRunSummary,
} from "@sppg2001/atomize-core/core/undo";
import type { UndoPlatform } from "@sppg2001/atomize-core/platforms/interfaces/undo-platform";
import { getErrorMessage } from "@sppg2001/atomize-core/utils/errors";
import { ExitCode } from "../utilities/exit-codes";
import type { PromptDriver } from "../utilities/prompt-driver";
import { sanitizeTty } from "../utilities/prompt-utilities";

export interface UndoCommandOptions {
  /** Generation Run to plan or remove; absent lists runs. */
  run?: string;
  /** Remove the run's Tasks (needs `run`); without it `run` is a dry run. */
  execute: boolean;
  /** A date (ISO, e.g. 2026-01-31) to list runs from instead of the last 30 days. */
  since?: string;
  json: boolean;
  /** Also write the JSON result to this file. */
  output?: string;
  autoApprove?: boolean;
  profile?: string;
  platform?: string;
}

/** Counts only: what the telemetry action reports. */
export type UndoCounts =
  | { runCount: number }
  | { removableCount: number; keptCount: number }
  | { removedCount: number; keptCount: number; failedCount: number };

export interface UndoOutcome {
  exitCode: number;
  counts?: UndoCounts;
  /** The user declined the confirmation. */
  cancelled?: boolean;
}

const describeTemplate = (run: Pick<UndoRunSummary, "template" | "revision">): string => {
  const name = run.template.kind === "catalog" ? `template:${run.template.ref}` : `${run.template.name} (file)`;
  return sanitizeTty(run.revision ? `${name} rev ${run.revision}` : name);
};

const describeReason = (reason: KeptReason): string => {
  if (reason.kind === "changed") return `changed by ${sanitizeTty(reason.by)} at ${reason.at.toISOString()}`;
  if (reason.kind === "not-previewed") return "not in the preview you confirmed";
  return `created by ${sanitizeTty(reason.createdBy)}, not you`;
};

export function parseSince(since: string | undefined): Date | undefined {
  if (since === undefined) return undefined;
  const date = new Date(since);
  if (Number.isNaN(date.getTime())) throw new Error(`--since "${since}" is not a date. Use a date such as 2026-01-31.`);
  return date;
}

/** Runs Undo; any error is printed as `Error: <message>` on stderr and ends in a failure exit code. */
export async function runUndoApplication(input: Parameters<typeof runUndo>[0]): Promise<UndoOutcome> {
  try {
    return await runUndo(input);
  } catch (error) {
    (input.printErr ?? input.print)(`Error: ${sanitizeTty(getErrorMessage(error))}`);
    return { exitCode: ExitCode.Failure };
  }
}

async function runUndo(input: {
  options: UndoCommandOptions;
  platform: UndoPlatform;
  prompts: Pick<PromptDriver, "confirm">;
  isTTYSession: boolean;
  print: (line: string) => void;
  /** Diagnostics that must not pollute stdout (the plan shown before a prompt under --json); defaults to `print`. */
  printErr?: (line: string) => void;
  signal?: AbortSignal;
}): Promise<UndoOutcome> {
  const { options, platform, prompts, isTTYSession, print, signal } = input;
  const printErr = input.printErr ?? print;
  const fail = (message: string, exitCode: number = ExitCode.Failure): UndoOutcome => {
    print(message);
    return { exitCode };
  };
  const emitJson = async (value: unknown): Promise<void> => {
    const text = JSON.stringify(value, null, 2);
    if (options.json) print(text);
    if (options.output) await writeFile(options.output, `${text}\n`, "utf8");
  };

  let since: Date | undefined;
  try {
    since = parseSince(options.since);
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error));
  }
  const window = since ? { since } : {};

  if (options.run === undefined) {
    if (options.execute) return fail("--execute needs --run <id>: Undo removes one Generation Run at a time.");
    const runs = await listRuns(platform, window);
    await emitJson(runs);
    if (!options.json) printRuns(runs, print);
    return { exitCode: ExitCode.Success, counts: { runCount: runs.length } };
  }

  let plan: UndoPlan;
  try {
    plan = await planUndo(platform, options.run, window);
  } catch (error) {
    if (error instanceof UndoRunNotFoundError) return fail(error.message, ExitCode.NoMatch);
    throw error;
  }

  if (!options.execute) {
    await emitJson(plan);
    if (!options.json) printPlan(plan, print);
    return { exitCode: ExitCode.Success, counts: { removableCount: plan.removable.length, keptCount: plan.kept.length } };
  }

  if (!isTTYSession && !options.autoApprove) {
    return fail("Refusing to remove Tasks without confirmation in non-interactive mode. Re-run with --auto-approve to acknowledge the removal.");
  }
  if (plan.removable.length > 0 && !options.autoApprove) printPlan(plan, options.json ? printErr : print);
  else if (!options.json) printPlan(plan, print);
  if (plan.removable.length > 0 && !options.autoApprove) {
    const proceed = await prompts.confirm({
      message: `Remove ${plan.removable.length} Task${plan.removable.length === 1 ? "" : "s"} to the recycle bin?`,
      initialValue: false,
    });
    if (!proceed) {
      print("Cancelled. Nothing was removed.");
      return { exitCode: ExitCode.Success, cancelled: true };
    }
  }

  const result = await executeUndo(platform, plan, { ...(signal ? { signal } : {}) });
  await emitJson(result);
  if (!options.json) printResult(result, print);
  const exitCode = result.cancelled ? ExitCode.Stopped : result.failed.length > 0 ? ExitCode.Failure : ExitCode.Success;
  return { exitCode, counts: { removedCount: result.removed.length, keptCount: result.kept.length, failedCount: result.failed.length } };
}

function printRuns(runs: UndoRunSummary[], print: (line: string) => void): void {
  if (runs.length === 0) {
    print("No Generation Runs of yours found in this period.");
    return;
  }
  for (const run of runs) {
    print(
      `${run.runId}  ${run.lastCreatedAt.toISOString()}  ${describeTemplate(run)}  ${run.taskCount} Task${run.taskCount === 1 ? "" : "s"} in ${run.parentIds.length} ${run.parentIds.length === 1 ? "Parent Work Item" : "Parent Work Items"}`,
    );
  }
  print("Plan one with: atomize undo --run <id>");
}

function printPlan(plan: UndoPlan, print: (line: string) => void): void {
  print(`Generation Run ${plan.runId} · ${describeTemplate(plan)}`);
  print(`Would remove ${plan.removable.length} Task${plan.removable.length === 1 ? "" : "s"}:`);
  for (const task of plan.removable) print(`  - ${sanitizeTty(task.id)} ${sanitizeTty(task.title)} (Parent Work Item ${sanitizeTty(task.parentId)})`);
  if (plan.kept.length > 0) {
    print(`Would keep ${plan.kept.length}:`);
    for (const task of plan.kept) print(`  - ${sanitizeTty(task.id)} ${sanitizeTty(task.title)}: ${describeReason(task.reason)}`);
  }
}

function printResult(result: UndoResult, print: (line: string) => void): void {
  print(`Removed ${result.removed.length} Task${result.removed.length === 1 ? "" : "s"} to the recycle bin.`);
  for (const task of result.kept) print(`  kept ${sanitizeTty(task.id)} ${sanitizeTty(task.title)}: ${describeReason(task.reason)}`);
  for (const task of result.failed) print(`  failed ${sanitizeTty(task.id)} ${sanitizeTty(task.title)}: ${sanitizeTty(task.error)}`);
  if (result.cancelled) print(`Cancelled: ${result.notAttempted.length} Task${result.notAttempted.length === 1 ? "" : "s"} not attempted.`);
}
