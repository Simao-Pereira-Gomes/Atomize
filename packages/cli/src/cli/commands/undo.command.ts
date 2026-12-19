import type { Config } from "@config/config";
import type { PlatformType } from "@sppg2001/atomize-core/platforms/interfaces/platform.interface";
import { supportsUndo, type UndoPlatform } from "@sppg2001/atomize-core/platforms/interfaces/undo-platform";
import { PlatformFactory } from "@sppg2001/atomize-core/platforms/platform-factory";
import { getErrorMessage } from "@sppg2001/atomize-core/utils/errors";
import { Command } from "commander";
import { tracked } from "@/cli/telemetry/tracked";
import { ExitCode, ExitError } from "@/cli/utilities/exit-codes";
import { createPromptDriver } from "@/cli/utilities/prompt-driver";
import { isInteractiveTerminal, sanitizeTty } from "@/cli/utilities/prompt-utilities";
import { runUndoApplication, type UndoCommandOptions, type UndoOutcome } from "./undo-application";

export async function connectUndoPlatform(options: UndoCommandOptions, config: Config): Promise<UndoPlatform> {
  const profile = options.profile ?? config.profile;
  const { resolveAzureConfig, resolveConnectionPlatform } = await import("@config/profile-resolver");
  const platformType = options.platform ?? (await resolveConnectionPlatform(profile)) ?? "azure-devops";
  const adapter =
    platformType === "azure-devops"
      ? PlatformFactory.create("azure-devops", await resolveAzureConfig(profile))
      : PlatformFactory.create(platformType as PlatformType);
  await adapter.authenticate();
  if (!supportsUndo(adapter)) {
    throw new Error(`Undo is not available for ${sanitizeTty(platformType)} yet.`);
  }
  return adapter;
}

/** Runs the undo application and ends the command with the exit code it asked for. */
async function undoAction(
  options: UndoCommandOptions,
  config: Config,
  run: { set(props: never): void; exitWith(code: number): void },
  report: (outcome: UndoOutcome) => void,
): Promise<void> {
  const abort = new AbortController();
  const onSigint = () => abort.abort();
  process.once("SIGINT", onSigint);
  try {
    const platform = await connectUndoPlatform(options, config).catch((error: unknown) => {
      process.stderr.write(`Error: ${sanitizeTty(getErrorMessage(error))}\n`);
      throw error;
    });
    const outcome = await runUndoApplication({
      options,
      platform,
      prompts: createPromptDriver(),
      isTTYSession: isInteractiveTerminal(),
      print: (line) => process.stdout.write(`${line}\n`),
      printErr: (line) => process.stderr.write(`${line}\n`),
      signal: abort.signal,
    });
    report(outcome);
    if (outcome.cancelled) throw new ExitError(ExitCode.Success);
    if (outcome.exitCode !== ExitCode.Success) run.exitWith(outcome.exitCode);
  } finally {
    process.off("SIGINT", onSigint);
  }
}

export function makeUndoCommand(config: Config): Command {
  return new Command("undo")
    .description("List your recent Generation Runs, preview what undoing one removes, or remove its untouched Tasks")
    .option("--run <id>", "Generation Run to preview (dry run) or, with --execute, remove")
    .option("--execute", "Remove the run's Tasks to the recycle bin after confirmation", false)
    .option("--since <date>", "List runs from this date (e.g. 2026-01-31) instead of the last 30 days")
    .option("--json", "Print the result as JSON to stdout", false)
    .option("--output <file>", "Also write the JSON result to this file")
    .option("--auto-approve", "Confirm removal without asking (required when non-interactive)")
    .option("--profile <name>", "Named connection profile to use (uses default if omitted)")
    .option("--platform <name>", "Platform to use (default: the connection's platform)")
    .action(async (options: UndoCommandOptions) => {
      const hasRun = options.run !== undefined;
      const handler = async (run: Parameters<typeof undoAction>[2], report: (outcome: UndoOutcome) => void) => undoAction(options, config, run, report);
      if (!hasRun) {
        return tracked("undo.list", { runCount: 0 }, (run) => handler(run, (o) => o.counts && run.set(o.counts as never)))();
      }
      if (!options.execute) {
        return tracked("undo.plan", { removableCount: 0, keptCount: 0 }, (run) => handler(run, (o) => o.counts && run.set(o.counts as never)))();
      }
      return tracked("undo.execute", { removedCount: 0, keptCount: 0, failedCount: 0 }, (run) => handler(run, (o) => o.counts && run.set(o.counts as never)))();
    });
}
