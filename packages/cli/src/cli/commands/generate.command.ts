import {
  confirm,
  note,
  select,
  text,
} from "@clack/prompts";
import type { Config } from "@config/config";
import { logger } from "@config/logger";
import { type AtomizationReport, type Atomizer, DEFAULT_PARENT_CONCURRENCY } from "@sppg2001/atomize-core/core/atomizer";
import type { ParentPlanDrift } from "@sppg2001/atomize-core/core/plan-drift";
import {
  NO_PLAN_DRIFT,
  PLAN_DRIFT_HEADING,
  type PlanDriftItem,
  type PlanDriftView,
  planDriftCountLine,
  planDriftView,
  resumeTasksNotInPlan,
} from "@sppg2001/atomize-core/core/plan-drift-view";
import { resolveRecordedTemplate } from "@sppg2001/atomize-core/core/resume-template";
import type {
  GenerationPlatform,
  PlatformAuthenticator,
  ProjectMetadataReader,
} from "@sppg2001/atomize-core/platforms/interfaces/platform-capabilities";
import { PlatformFactory } from "@sppg2001/atomize-core/platforms/platform-factory";
import { formatEstimateValue, type TaskTemplate } from "@sppg2001/atomize-core/templates/schema";
import type { CompositionMeta } from "@sppg2001/atomize-core/templates/template-library";
import { TemplateLibrary } from "@sppg2001/atomize-core/templates/template-library";
import { AuthError } from "@sppg2001/atomize-core/utils/errors";
import { clampConcurrency } from "@sppg2001/atomize-core/utils/math";
import type { RunTimings } from "@sppg2001/atomize-core/utils/run-timings";
import { categorizeError, type ErrorCategory, type TelemetryEventInput } from "@sppg2001/atomize-telemetry";
import chalk from "chalk";
import { Command, Option } from "commander";
import { match } from "ts-pattern";
import { runGenerateCommandApplication } from "@/cli/commands/generate-application";
import { runGenerateWorkflow } from "@/cli/orchestrator/generate-workflow";
import { exitWith, getTelemetry } from "@/cli/telemetry/telemetry";
import {
  type CommandOutputPolicy,
  createCommandOutput,
  createCommandPrinter,
  resolveCommandOutputPolicy,
} from "@/cli/utilities/command-output";
import { applyDeprecatedAlias, deprecatedAlias } from "@/cli/utilities/deprecated-flags";
import { ExitCode, ExitError } from "@/cli/utilities/exit-codes";
import type { OutputSinkFactory } from "@/cli/utilities/output-sink";
import type { PromptDriver } from "@/cli/utilities/prompt-driver";
import {
  assertNotCancelled,
  formatScope,
  isInteractiveTerminal,
  sanitizeTty,
  selectOrAutocomplete,
} from "@/cli/utilities/prompt-utilities";
import { findTemplateFilesNamed } from "./resume-template-files";


export function getNonInteractiveLiveExecutionError(options: {
  dryRun: boolean;
  isTTYSession: boolean;
  autoApprove?: boolean;
}): string | undefined {
  if (options.dryRun || options.isTTYSession || options.autoApprove) {
    return undefined;
  }

  return (
    "Refusing live execution without confirmation in non-interactive mode. " +
    "Re-run with --auto-approve to acknowledge task creation."
  );
}

/**
 * The exit code for a finished run, the same in every output mode: no matching Parent Work Items is
 * NoMatch, a run cancelled or timed out is Stopped, any failed Parent Work Item is Failure, otherwise Success.
 * @internal Exported for testing
 */
export function reportExitCode(report: AtomizationReport): number {
  if (report.parentsProcessed === 0) return ExitCode.NoMatch;
  if (report.stopped) return ExitCode.Stopped;
  return report.parentsFailed > 0 ? ExitCode.Failure : ExitCode.Success;
}

/** @internal Exported for testing */
export function buildJsonOutput(report: AtomizationReport): { stdout: string; exitCode: number } {
  return {
    stdout: JSON.stringify(report),
    exitCode: reportExitCode(report),
  };
}

/** @internal Exported for testing */
export function buildJsonStreamReportLine(report: AtomizationReport): { line: string; exitCode: number } {
  return {
    line: JSON.stringify({ event: "report", schemaVersion: report.schemaVersion, data: report }),
    exitCode: reportExitCode(report),
  };
}

/** @internal Exported for testing */
export function getJsonStreamConflictError(options: { json: boolean; jsonStream: boolean }): string | undefined {
  if (options.json && options.jsonStream) {
    return "--json-stream and --json are mutually exclusive.";
  }
  return undefined;
}

/**
 * Returns a print function that writes to stdout only when quiet mode is off.
 * @internal Exported for testing
 */
export function createPrinter(quiet: boolean): (msg: string) => void {
  return createCommandPrinter(resolveCommandOutputPolicy({ quiet, verbose: false }));
}

export function resolveCommandLogLevel(options: {
  quiet: boolean;
  verbose: boolean;
}): CommandOutputPolicy["logLevel"] {
  return resolveCommandOutputPolicy(options).logLevel;
}

export function resolveGenerateOutputPolicy(options: {
  quiet: boolean;
  verbose: boolean;
}): CommandOutputPolicy {
  return resolveCommandOutputPolicy(options);
}

interface ConcurrencySettings {
  parentConcurrency: number;
  taskConcurrency: number;
  dependencyConcurrency: number;
}

export async function promptMissingArgs(
  templateArg: string | undefined,
  options: { platform: string | undefined; execute: boolean; profile?: string; templateOptional?: boolean; machineOutput?: boolean },
): Promise<{ templatePath: string | undefined; platform: string; dryRun: boolean }> {
  const interactive = isInteractiveTerminal();

  let templatePath: string | undefined;
  if (templateArg !== undefined) {
    templatePath = templateArg;
  } else if (options.templateOptional) {
    templatePath = undefined; // a Resume reads the Template from the Parent Work Items' Tasks
  } else {
    const source = assertNotCancelled(
      await select({
        message: "Template source:",
        options: [
          { label: "Pick from catalog", value: "catalog" },
          { label: "Enter file path", value: "path" },
        ],
      }),
    ) as string;

    if (source === "catalog") {
      const { items: templates } = await new TemplateLibrary().getCatalog("template");
      if (templates.length === 0) {
        throw new Error("No templates found. Create one with: atomize template create");
      }
      templatePath = await selectOrAutocomplete({
        message: "Select template:",
        options: templates.map((t) => ({
          label: t.displayName,
          value: t.path,
          hint: [formatScope(t.scope), t.description && t.description !== "No description" ? t.description : ""].filter(Boolean).join(" · "),
        })),
        placeholder: "Type to filter templates...",
      });
    } else {
      templatePath = assertNotCancelled(
        await text({
          message: "Template file path:",
          placeholder: "template:backend-api",
        }),
      ) as string;
    }
  }

  const platformOptions = [
    ...(process.env.ATOMIZE_DEV === "true"
      ? [{ label: "Mock (for testing)", value: "mock" }]
      : []),
    { label: "Azure DevOps", value: "azure-devops" },
  ];

  // A connection already names the platform; --platform still wins.
  const connectionPlatform = options.platform === undefined
    ? await (await import("@config/profile-resolver")).resolveConnectionPlatform(options.profile)
    : undefined;

  // --json and --json-stream keep stdout to JSON, so they take the default rather than asking.
  const platform = options.platform ?? connectionPlatform ?? (
    interactive && !options.machineOutput
      ? (assertNotCancelled(
          await select({
            message: "Select platform:",
            options: platformOptions,
            initialValue: "azure-devops",
          }),
        ) as string)
      : "azure-devops"
  );

  return { templatePath, platform, dryRun: !options.execute };
}


function formatInheritanceNote(meta: CompositionMeta): string {
  if (!meta.isComposed) return "";
  const parts: string[] = [];
  if (meta.extendsRef) parts.push(`extends ${meta.extendsRef}`);
  if (meta.mixinRefs.length > 0) parts.push(`${meta.mixinRefs.length} mixin(s)`);
  return chalk.gray(` (${parts.join(", ")})`);
}

async function loadAndValidateTemplate(
  templatePath: string,
  output: Pick<ReturnType<typeof createCommandOutput>, "print" | "cancel">,
): Promise<TaskTemplate> {
  const { template, meta, source, validation } =
    await new TemplateLibrary().getRunnableTemplate(templatePath, {
      validate: false,
      onNotice: (message) => output.print(chalk.yellow(message)),
    });
  logger.info(`Loading template: ${source.path ?? source.url ?? source.input}`);

  if (!validation.valid) {
    output.cancel("Template validation failed");
    for (const err of validation.errors) {
      output.print(
        chalk.red(
          `  ${sanitizeTty(err.path)}: ${sanitizeTty(err.message)}`,
        ),
      );
    }
    throw new ExitError(ExitCode.Failure);
  }

  output.print(chalk.cyan(`Template: ${sanitizeTty(template.name)}${formatInheritanceNote(meta)}`));
  output.print(chalk.gray(`Description: ${sanitizeTty(template.description) || "N/A"}`));
  if (source.path) output.print(chalk.gray(`Path: ${sanitizeTty(source.path)}`));
  output.print(chalk.gray(`Tasks: ${template.tasks.length}\n`));

  if (validation.warnings.length > 0) {
    output.print(chalk.yellow(" Template warnings:"));
    for (const warn of validation.warnings) {
      output.print(chalk.yellow(`  • ${warn.path}: ${warn.message}`));
    }
    output.print("");
  }

  return template;
}

/** @internal Exported for testing */
export function parseConcurrency(
  options: {
    taskConcurrency: string;
    parentConcurrency: string;
    dependencyConcurrency: string;
  },
  print: (msg: string) => void,
): ConcurrencySettings {
  const MIN = 1;
  const MAX_PARENT = 20;
  const MAX_TASK = 20;
  const MAX_DEP = 10;

  const rawTask = parseInt(options.taskConcurrency, 10) || 5;
  const rawParent = parseInt(options.parentConcurrency, 10) || DEFAULT_PARENT_CONCURRENCY;
  const rawDep = parseInt(options.dependencyConcurrency, 10) || 5;

  const taskConcurrency = clampConcurrency(rawTask, MIN, MAX_TASK, 5);
  const parentConcurrency = clampConcurrency(rawParent, MIN, MAX_PARENT, DEFAULT_PARENT_CONCURRENCY);
  const dependencyConcurrency = clampConcurrency(rawDep, MIN, MAX_DEP, 5);

  if (rawTask !== taskConcurrency)
    print(chalk.yellow(`Task concurrency must be between ${MIN} and ${MAX_TASK}. Using default (5).`));
  if (rawParent !== parentConcurrency)
    print(chalk.yellow(`Parent concurrency must be between ${MIN} and ${MAX_PARENT}. Using default (${DEFAULT_PARENT_CONCURRENCY}).`));
  if (rawDep !== dependencyConcurrency)
    print(chalk.yellow(`Dependency concurrency must be between ${MIN} and ${MAX_DEP}. Using default (5).`));

  logger.info(`Concurrency settings: ${parentConcurrency} Parent Work Items, ${taskConcurrency} tasks`);

  return { parentConcurrency, taskConcurrency, dependencyConcurrency };
}

async function initPlatform(
  options: { platform: string; profile?: string; timings?: RunTimings; batchCreate?: boolean },
  taskConcurrency: number,
  output: Pick<ReturnType<typeof createCommandOutput>, "cancel" | "print">,
): Promise<PlatformAuthenticator & GenerationPlatform & ProjectMetadataReader> {
  logger.info(`Initializing ${options.platform} platform...`);
  try {
    return await match(options.platform)
      .with("azure-devops", async () => {
        const { resolveAzureConfig } = await import("@config/profile-resolver");
        const azureConfig = await resolveAzureConfig(options.profile);
        return PlatformFactory.create("azure-devops", {
          ...azureConfig,
          maxConcurrency: taskConcurrency,
          ...(options.timings ? { timings: options.timings } : {}),
          ...(options.batchCreate === false ? { batchTaskCreation: false } : {}),
        });
      })
      .otherwise(() => PlatformFactory.create(options.platform as import("@sppg2001/atomize-core/platforms/interfaces/platform.interface").PlatformType));
  } catch (error) {
    if (error instanceof Error) {
      output.cancel(sanitizeTty(error.message));
      match(options.platform)
        .with("azure-devops", () => {
          output.print(chalk.yellow(" Setup Azure DevOps:"));
          output.print(chalk.gray("  Run: atomize auth add"));
          output.print(chalk.gray("  Get a PAT from: https://dev.azure.com/[your-org]/_usersSettings/tokens"));
          output.print(chalk.gray("  Required scopes: Work Items (Read, Write)\n"));
        })
        .otherwise(() => {});
    }
    throw new ExitError(ExitCode.Failure);
  }
}

async function confirmLiveExecution(
  template: TaskTemplate,
  options: { platform: string; resume?: boolean },
  output: Pick<ReturnType<typeof createCommandOutput>, "outro">,
  parentIds?: string[],
): Promise<void> {
  let scopeLine: string;
  if (parentIds && parentIds.length > 0) {
    scopeLine = `Parents:   ${parentIds.map((id) => sanitizeTty(id)).join(", ")} (template filter bypassed)`;
  } else {
    const filterParts: string[] = [];
    if (template.filter.savedQuery?.id)
      filterParts.push(`Saved query ID: ${sanitizeTty(template.filter.savedQuery.id)}`);
    else if (template.filter.savedQuery?.path)
      filterParts.push(`Saved query: ${sanitizeTty(template.filter.savedQuery.path)}`);
    else {
      if (template.filter.workItemTypes)
        filterParts.push(
          `Types: ${template.filter.workItemTypes.map((value) => sanitizeTty(value)).join(", ")}`,
        );
      if (template.filter.states)
        filterParts.push(
          `States: ${template.filter.states.map((value) => sanitizeTty(value)).join(", ")}`,
        );
      if (template.filter.tags?.include)
        filterParts.push(
          `Tags: ${template.filter.tags.include.map((value) => sanitizeTty(value)).join(", ")}`,
        );
    }
    scopeLine = `Filter:    ${filterParts.join(" · ") || "All items"}`;
  }

  note(
    [
      `Template:  ${sanitizeTty(template.name)}`,
      scopeLine,
      `Platform:  ${sanitizeTty(options.platform)}`,
      "",
      options.resume
        ? "This will CREATE the Tasks each Parent Work Item is missing in your work tracking system."
        : "This will CREATE tasks in your work tracking system.",
    ].join("\n"),
    "⚠  LIVE MODE",
  );

  const proceed = assertNotCancelled(
    await confirm({ message: "Proceed with task creation?", initialValue: false }),
  );
  if (!proceed) {
    output.outro("Cancelled.");
    throw new ExitError(ExitCode.Success);
  }
}

/** What a Generation Run turned out to be, collected as it goes so the exit can report it. */
interface GenerateRunFacts {
  dryRun?: boolean;
  report?: AtomizationReport;
}

const clampCount = (value: number): number => Math.max(0, Math.min(1_000_000, Math.trunc(value)));

/** The `command_finished` event for a `generate` run: enums, booleans and counts only. */
export function buildGenerateTelemetryEvent(input: {
  options: { execute?: boolean; json?: boolean; jsonStream?: boolean; continueOnError?: boolean };
  facts: GenerateRunFacts;
  exitCode: number;
  error?: unknown;
  durationMs: number;
}): TelemetryEventInput {
  const { options, facts, exitCode, error, durationMs } = input;
  const { report } = facts;
  const dryRun = report?.dryRun ?? facts.dryRun ?? options.execute !== true;

  let ending: { outcome: "success" | "failure" | "cancelled"; errorCategory?: ErrorCategory };
  if (error instanceof ExitError) {
    ending = error.code === ExitCode.Success ? { outcome: "cancelled" } : { outcome: "failure" };
  } else if (error !== undefined) {
    const classified = categorizeError(error);
    ending = classified.outcome === "cancelled" ? { outcome: "cancelled" } : { outcome: "failure", errorCategory: classified.errorCategory };
  } else if (report?.stopped) {
    ending = report.stopped.reason === "timedOut" ? { outcome: "failure", errorCategory: "timeout" } : { outcome: "cancelled" };
  } else {
    ending = { outcome: exitCode === ExitCode.Failure || exitCode === ExitCode.AuthFailure ? "failure" : "success" };
  }

  return {
    event: "command_finished",
    action: "generate",
    outcome: ending.outcome,
    ...(ending.errorCategory ? { errorCategory: ending.errorCategory } : {}),
    durationMs: clampCount(durationMs),
    mode: dryRun ? "dry-run" : "execute",
    output: options.json === true ? "json" : options.jsonStream === true ? "json-stream" : "human",
    continueOnError: options.continueOnError === true,
    parentCount: clampCount(report?.parentsProcessed ?? 0),
    taskCount: clampCount((dryRun ? report?.tasksCalculated : report?.tasksCreated) ?? 0),
    failedParentCount: clampCount(report?.parentsFailed ?? 0),
  };
}


/** @internal Exported for testing */
export function printReport(
  report: Awaited<ReturnType<Atomizer["atomize"]>>,
  options: { verbose: boolean; quiet?: boolean; templateRef?: string },
  dryRun: boolean,
  parentIds?: string[],
): number {
  const output = createCommandOutput(
    resolveCommandOutputPolicy({
      quiet: options.quiet === true,
      verbose: options.verbose,
    }),
  );

  if (report.parentsProcessed === 0) {
    if (report.partlyCreated.length > 0 || report.skippedPlanDrift) {
      output.printAlways(chalk.yellow("Every matching Parent Work Item already has Tasks, so excludeIfHasTasks skipped them all."));
      printPlanDrift(report, options.templateRef, output.print);
      // --quiet prints no Plan Drift, so there the partly created list is all that names them.
      printFinishCommands(report, options.templateRef, output.printAlways, !options.quiet);
    } else if (parentIds && parentIds.length > 0) {
      output.printAlways(chalk.yellow("None of the specified Parent Work Items were found."));
    } else {
      output.printAlways(chalk.yellow("No Parent Work Items matched the filter criteria."));
      if (!options.quiet) {
        output.print(chalk.gray("  Check your template's filter configuration (types, states, tags).\n"));
      }
    }
    return reportExitCode(report);
  }

  if (options.quiet) {
    printFinishCommands(report, options.templateRef, output.printAlways);
    if (report.errors.length > 0) {
      for (const err of report.errors) {
        output.printAlways(chalk.red(`Error: ${sanitizeTty(err.parentId)}: ${sanitizeTty(err.error)}`));
      }
    }

    if (report.parentsFailed > 0) {
      output.printAlways(
        chalk.red(
          `Generation finished with ${report.parentsFailed} failed ${report.parentsFailed === 1 ? "Parent Work Item" : "Parent Work Items"}.`,
        ),
      );
      return reportExitCode(report);
    }

    if (dryRun) {
      output.printAlways(
        chalk.yellow(
          `Dry run complete for ${report.parentsSuccess} ${report.parentsSuccess === 1 ? "Parent Work Item" : "Parent Work Items"}.`,
        ),
      );
    } else if (report.parentsSuccess > 0) {
      output.printAlways(
        chalk.green(
          `Created ${report.tasksCreated} tasks for ${report.parentsSuccess} ${report.parentsSuccess === 1 ? "Parent Work Item" : "Parent Work Items"}.`,
        ),
      );
      if (report.runId) output.printAlways(`Run id: ${report.runId}`);
    } else {
      output.printAlways(chalk.red("No tasks were created."));
    }

    return reportExitCode(report);
  }

  output.blankLine();
  output.print(chalk.cyan(" Summary:"));
  output.print(`  Template:          ${chalk.bold(report.templateName)}`);
  output.print(`  Parents processed: ${chalk.bold(report.parentsProcessed)}`);
  output.print(`  Parents success:   ${chalk.green.bold(report.parentsSuccess)}`);
  if (report.parentsFailed > 0)
    output.print(`  Parents failed:    ${chalk.red.bold(report.parentsFailed)}`);
  output.print(`  Tasks calculated:  ${chalk.bold(report.tasksCalculated)}`);
  output.print(`  Tasks created:     ${chalk.bold(report.tasksCreated)}`);
  output.print(`  Execution time:    ${chalk.gray(`${report.executionTime}ms`)}`);
  if (report.runId) output.print(`  Run id:            ${chalk.bold(report.runId)}`);
  output.blankLine();

  if (options.verbose || report.parentsProcessed <= 5) {
    output.print(chalk.cyan(" Details:\n"));
    for (const result of report.results) {
      if (result.success) {
        if (result.skipReason) {
          output.print(chalk.yellow(`⊘ ${sanitizeTty(result.parent.id)}: ${sanitizeTty(result.parent.title)}`));
          output.print(chalk.gray(`  Skipped: ${sanitizeTty(result.skipReason)}`));
          continue;
        }
        output.print(chalk.green(`✓ ${sanitizeTty(result.parent.id)}: ${sanitizeTty(result.parent.title)}`));
        const withUnit = (value: number) =>
          result.estimateUnit ? `${formatEstimateValue(value)} ${result.estimateUnit}` : formatEstimateValue(value);
        const rawEstimate = result.parentEstimate;
        const converted = result.estimationSummary?.parentEstimation;
        const conversionNote =
          converted !== undefined && converted !== rawEstimate ? ` (converted to ${withUnit(converted)})` : "";
        output.print(
          chalk.gray(`  Estimation: ${rawEstimate === undefined ? "none" : sanitizeTty(String(rawEstimate))}${conversionNote}`),
        );
        output.print(chalk.gray(`  Tasks: ${result.tasksCalculated.length}`));
        if (result.resume) printResumePlan(result, output.print);
        if (result.estimationSummary) {
          output.print(
            chalk.gray(
              `  Distribution: ${withUnit(result.estimationSummary.totalTaskEstimation)} (${result.estimationSummary.percentageUsed.toFixed(0)}%)`,
            ),
          );
        }
        if ((options.verbose || dryRun) && result.tasksCalculated.length > 0) {
          output.print(chalk.gray("  Task breakdown:"));
          for (const task of result.tasksCalculated) {
            const estimate = task.estimation === undefined ? "unestimated" : withUnit(task.estimation);
            output.print(chalk.gray(`    - ${sanitizeTty(task.title)}: ${estimate} (${task.estimationPercent}%)`));
          }
        }
      } else {
        output.print(chalk.red(`✗ ${sanitizeTty(result.parent.id)}: ${sanitizeTty(result.parent.title)}`));
        output.print(chalk.red(`  Error: ${sanitizeTty(result.error)}`));
      }
      output.blankLine();
    }
  }

  printPlanDrift(report, options.templateRef, output.print);
  printFinishCommands(report, options.templateRef, output.print, !options.quiet);

  if (report.errors.length > 0) {
    output.print(chalk.red.bold("Errors:\n"));
    for (const err of report.errors) {
      output.print(chalk.red(`  • ${sanitizeTty(err.parentId)}: ${sanitizeTty(err.error)}`));
    }
    output.blankLine();
  }

  if (report.warnings.length > 0) {
    output.print(chalk.yellow.bold("Warnings:\n"));
    for (const warn of report.warnings) {
      output.print(chalk.yellow(`  • ${sanitizeTty(warn)}`));
    }
    output.blankLine();
  }

  if (dryRun) {
    output.print(chalk.yellow("Dry run complete. No tasks were created."));
    output.print(chalk.gray("  Run with --execute to create tasks for real.\n"));
  } else if (report.parentsSuccess > 0) {
    output.print(chalk.green(`Created ${report.tasksCreated} tasks for ${report.parentsSuccess} ${report.parentsSuccess === 1 ? "Parent Work Item" : "Parent Work Items"}.\n`));
  } else {
    output.print(chalk.red("No tasks were created.\n"));
  }

  return reportExitCode(report);
}

/** The Plan Drift of every Parent Work Item that has Atomize-created Tasks, skipped ones included. */
function printPlanDrift(report: AtomizationReport, templateRef: string | undefined, print: (msg: string) => void): void {
  const entries: ParentPlanDrift[] = [
    ...report.results.flatMap(({ parent, planDrift }) => (planDrift ? [{ parentId: parent.id, title: parent.title, planDrift }] : [])),
    ...(report.skippedPlanDrift ?? []),
  ];
  if (entries.length === 0) return;

  print(chalk.yellow.bold(`${PLAN_DRIFT_HEADING}:\n`));
  const drifted = report.parentsWithDrift ?? 0;
  if (drifted > 0) print(chalk.yellow(`  ${planDriftCountLine(drifted)}\n`));

  const upToDate: string[] = [];
  for (const { parentId, title, planDrift } of entries) {
    const view = planDriftView(planDrift, estimateAmount);
    if (view.upToDate) {
      upToDate.push(sanitizeTty(parentId));
      continue;
    }
    print(chalk.yellow(`  ${sanitizeTty(parentId)}: ${sanitizeTty(title)}`));
    for (const line of planDriftLines(view)) print(chalk.gray(`    ${line}`));
  }
  if (upToDate.length > 0) print(chalk.gray(`  ${NO_PLAN_DRIFT}: ${upToDate.join(", ")}`));

  const missing = entries.filter((entry) => entry.planDrift.missing.length > 0).map((entry) => entry.parentId);
  if (missing.length > 0) print(chalk.bold(`  To add missing Tasks: ${resumeCommand(templateRef, missing)} --execute`));
  print("");
}

function estimateAmount(value: number, unit?: string): string {
  return unit ? `${formatEstimateValue(value)} ${unit}` : formatEstimateValue(value);
}

/** One Parent's Plan Drift as terminal lines. */
function planDriftLines({ notes, groups }: PlanDriftView): string[] {
  const line = ({ title, task, detail }: PlanDriftItem) =>
    `${sanitizeTty(title)}${task ? ` (${sanitizeTty(task.workItemId)})` : ""}${detail ? `: ${sanitizeTty(detail)}` : ""}`;
  return [
    ...notes.map((note) => sanitizeTty(note)),
    ...groups.flatMap(({ heading, items }) =>
      heading === "Revision"
        ? items.map((item) => `${heading}: ${line(item)}`)
        : [`${heading}:`, ...items.map((item) => `  - ${line(item)}`)],
    ),
  ];
}

/** A resumed Parent's plan: the Tasks that exist, those it creates, and children not in the plan. */
function printResumePlan(result: AtomizationReport["results"][number], print: (msg: string) => void): void {
  const resume = result.resume;
  if (!resume) return;
  if (resume.complete) {
    print(chalk.gray("  Already complete: every planned Task exists"));
    return;
  }
  for (const task of resume.existing) print(chalk.gray(`    exists       ${sanitizeTty(task.title)} (${sanitizeTty(task.workItemId)})`));
  for (const task of result.tasksCalculated) print(chalk.gray(`    will create  ${sanitizeTty(task.title)}`));
  for (const child of resumeTasksNotInPlan(resume, result.planDrift)) {
    print(chalk.gray(`    not in plan  ${sanitizeTty(child.title)} (${sanitizeTty(child.workItemId)})`));
  }
}

/**
 * Quotes a shell argument when it holds anything beyond the characters a shell leaves alone. On
 * Windows it uses double quotes, which cmd.exe and PowerShell both read; cmd.exe keeps single
 * quotes as part of the argument.
 */
export function shellArg(value: string, platform: NodeJS.Platform = process.platform): string {
  if (/^[\w@%+=:,./-]+$/.test(value)) return value;
  if (platform === "win32") return `"${value.replace(/"/g, '""')}"`;
  return `'${value.replace(/'/g, "'\\''")}'`;
}

export function resumeCommand(templateRef: string | undefined, parentIds: string[], placeholder = "<template>"): string {
  const template = templateRef === undefined ? sanitizeTty(placeholder) : shellArg(sanitizeTty(templateRef));
  return `atomize generate ${template} --parent ${parentIds.map((id) => shellArg(sanitizeTty(id))).join(" ")} --resume`;
}

function finishCommand(templateRef: string | undefined, parentIds: string[]): string {
  return `To finish: ${resumeCommand(templateRef, parentIds)} --execute`;
}

/**
 * For a run that stopped, the Parent Work Items left partly created and those never started; for Parent Work Items
 * excludeIfHasTasks skipped that look partly created, the same. Each list ends with the command
 * that finishes it.
 */
function printFinishCommands(
  report: AtomizationReport,
  templateRef: string | undefined,
  print: (msg: string) => void,
  driftPrinted = false,
): void {
  if (report.stopped) {
    const stoppedEarly = report.results.filter((result) => result.stoppedEarly);
    print(chalk.yellow.bold(report.stopped.reason === "timedOut" ? "Stopped: timed out\n" : "Stopped: cancelled\n"));
    print(chalk.yellow(`  ${sanitizeTty(report.stopped.message)}`));
    for (const result of stoppedEarly) {
      print(
        chalk.yellow(
          `  • ${sanitizeTty(result.parent.id)}: ${sanitizeTty(result.parent.title)} · ${result.tasksCreated.length} of ${result.tasksCalculated.length} Tasks created`,
        ),
      );
    }
    const notStarted = report.stopped.parentsNotStarted;
    if (notStarted.length > 0) print(chalk.yellow(`  • ${notStarted.map((id) => sanitizeTty(id)).join(", ")}: not started`));
    // A Resume of a Parent Work Item with no Tasks creates all of them, so one command finishes both kinds.
    const toFinish = [...stoppedEarly.map((r) => r.parent.id), ...notStarted];
    if (toFinish.length > 0) print(chalk.bold(`  ${finishCommand(templateRef, toFinish)}`));
    print("");
  }

  // A Parent Work Item whose missing Tasks Plan Drift just listed, with the command to add them, is not listed again.
  const inPlanDrift = new Set(
    driftPrinted
      ? (report.skippedPlanDrift ?? []).filter((skipped) => skipped.planDrift.missing.length > 0).map((skipped) => skipped.parentId)
      : [],
  );
  const listed = report.partlyCreated.filter((parent) => !inPlanDrift.has(parent.parentId));
  const partlyIds = report.partlyCreated.map((parent) => parent.parentId);
  // A Resume of a Parent Work Item with no Tasks creates all of them, so a dry run's Parent Work Items and the partly
  // created ones can be previewed, then created, as one run.
  const previewed = report.dryRun ? report.results.filter((result) => result.success).map((result) => result.parent.id) : [];

  if (listed.length > 0) {
    print(chalk.yellow.bold("Partly created (skipped by excludeIfHasTasks):\n"));
    for (const parent of listed) {
      print(
        chalk.yellow(
          `  • ${sanitizeTty(parent.parentId)}: ${sanitizeTty(parent.title)} · ${parent.tasksExisting} of ${parent.tasksPlanned} planned Tasks exist`,
        ),
      );
    }
    print(chalk.bold(`  ${finishCommand(templateRef, listed.map((parent) => parent.parentId))}`));
  }
  if (partlyIds.length > 0 && previewed.length > 0) {
    print(chalk.bold(`  To include them in this run: ${resumeCommand(templateRef, [...previewed, ...partlyIds])}`));
  }
  if (listed.length > 0 || (partlyIds.length > 0 && previewed.length > 0)) print("");
}

function renderFilterCriteria(input: {
  template: TaskTemplate;
  parentIds: string[] | undefined;
  resume?: boolean;
  limit: string | undefined;
  isQuiet: boolean;
  outputPolicy: CommandOutputPolicy;
  output: Pick<ReturnType<typeof createCommandOutput>, "print" | "blankLine" | "warn">;
}): void {
  const { template, parentIds, resume, limit, isQuiet, outputPolicy, output } = input;
  const hasFilterCriteria =
    parentIds ||
    template.filter.savedQuery ||
    template.filter.workItemTypes ||
    template.filter.states ||
    template.filter.tags?.include ||
    template.filter.excludeIfHasTasks;

  if (isQuiet) {
    const filterLabel = parentIds
      ? `Parent IDs: ${parentIds.map((id) => sanitizeTty(id)).join(", ")}`
      : [
          template.filter.workItemTypes
            ?.map((value) => sanitizeTty(value))
            .join(", "),
          template.filter.states
            ? `states: ${template.filter.states.map((value) => sanitizeTty(value)).join(", ")}`
            : undefined,
        ].filter(Boolean).join(" · ") || "All items";
    if (outputPolicy.showStandardOutput) {
      output.print(chalk.gray(`Filter:   ${filterLabel}`));
    }
  } else if (outputPolicy.showStandardOutput) {
    output.print(chalk.cyan(" Filter Criteria:"));
    if (parentIds) {
      output.print(
        chalk.gray(`  Parent IDs: ${parentIds.map((id) => sanitizeTty(id)).join(", ")} (template filter bypassed)`),
      );
      if (resume)
        output.print(chalk.gray("  Resume: create only the Tasks each Parent Work Item is missing (excludeIfHasTasks ignored)"));
      else if (template.filter.excludeIfHasTasks)
        output.print(chalk.gray("  Exclude if has tasks: Yes"));
    } else if (template.filter.savedQuery?.id) {
      output.print(chalk.gray(`  Saved query ID: ${sanitizeTty(template.filter.savedQuery.id)}`));
    } else if (template.filter.savedQuery?.path) {
      output.print(chalk.gray(`  Saved query: ${sanitizeTty(template.filter.savedQuery.path)}`));
    } else {
      if (template.filter.workItemTypes)
        output.print(
          chalk.gray(
            `  Types: ${template.filter.workItemTypes.map((value) => sanitizeTty(value)).join(", ")}`,
          ),
        );
      if (template.filter.states)
        output.print(
          chalk.gray(
            `  States: ${template.filter.states.map((value) => sanitizeTty(value)).join(", ")}`,
          ),
        );
      if (template.filter.tags?.include)
        output.print(
          chalk.gray(
            `  Tags (include): ${template.filter.tags.include.map((value) => sanitizeTty(value)).join(", ")}`,
          ),
        );
      if (template.filter.excludeIfHasTasks)
        output.print(chalk.gray("  Exclude if has tasks: Yes"));
    }
    if (!parentIds && limit !== undefined)
      output.print(chalk.gray(`  Limit: ${limit} items`));
    if (!hasFilterCriteria)
      output.print(chalk.gray("  Matches all work items"));
  }
  if (outputPolicy.showStandardOutput) {
    output.blankLine();
  }
}

export function makeGenerateCommand(makeOutput: OutputSinkFactory, prompts: PromptDriver, config: Config): Command {
  return new Command("generate")
  .alias("gen")
  .description("Generate tasks from Work Items using a template")
  .argument("[template]", "Path to a YAML template file or catalog ref (e.g. template:backend-api). With --resume, may be omitted when the named Parent Work Items record one Catalog Template.")
  .option("-p, --platform <platform>", "Platform to use")
  .option("--execute", "Execute task creation (default is dry-run preview)", false)
  .option("--continue-on-error", "Continue processing remaining Parent Work Items if one fails", false)
  .option("--auto-approve", "Skip the live-execution confirmation (required with --execute when there is no terminal)", false)
  .addOption(new Option("--parent-concurrency <number>", "Max concurrent Parent Work Items to process").default(String(DEFAULT_PARENT_CONCURRENCY)).hideHelp())
  .addOption(new Option("--task-concurrency <number>", "Max concurrent tasks to create per Parent").default("5").hideHelp())
  .addOption(new Option("--dependency-concurrency <number>", "Max concurrent dependency links to create").default("5").hideHelp())
  .addOption(new Option("--timings <file>", "Write where the run spent its time (phases, Parent Work Items, every platform request) to a JSON file").hideHelp())
  .addOption(new Option("--no-batch-create", "Create Tasks one request each instead of in Azure DevOps $batch requests").hideHelp())
  .option("-v, --verbose", "Show detailed output", false)
  .option("-o, --output <file>", "Write JSON report to file")
  .option(
    "--include-sensitive-report-data",
    "Include work item descriptions, custom fields, and platform-specific data in the JSON report (--output only)",
    false,
  )
  .option("-q, --quiet", "Suppress non-essential output", false)
  .option("--limit <number>", "Cap the number of work items processed (useful for testing)")
  .option(
    "--parent <ids...>",
    "Apply this template's task definitions and estimation rules to specific Parent Work Items by ID (commas or spaces: 39,67 or 39 67), bypassing the template's parent filter. excludeIfHasTasks still applies.",
  )
  .addOption(deprecatedAlias("--story <ids...>"))
  .addOption(deprecatedAlias("--story-concurrency <number>"))
  .option(
    "--resume",
    "With --parent: finish Parent Work Items a stopped run left partly created, creating only the Tasks whose title isn't already among each Parent's child Tasks. excludeIfHasTasks is ignored for them.",
    false,
  )
  .option("--profile <name>", "Named connection profile to use (uses default if omitted)")
  .option("--json", "Emit AtomizationReport as JSON to stdout; implies --quiet. Runs a dry run unless --execute is passed", false)
  .option("--json-stream", "Emit NDJSON progress events then final report to stdout; implies --quiet. Runs a dry run unless --execute is passed", false)
  .action(async (templateArg: string | undefined, options, command: Command) => {
    applyDeprecatedAlias(command, "story", "parent");
    applyDeprecatedAlias(command, "storyConcurrency", "parentConcurrency");
    const startedAt = Date.now();
    const facts: GenerateRunFacts = {};
    const finish = (exitCode: number, error?: unknown): Promise<never> => {
      const isMachineOutput = options.json === true || options.jsonStream === true || options.quiet === true;
      try {
        getTelemetry().track(
          buildGenerateTelemetryEvent({ options, facts, exitCode, error, durationMs: Date.now() - startedAt }),
        );
      } catch {
        // telemetry never changes what a command does
      }
      return exitWith(exitCode, { hint: !isMachineOutput });
    };
      try {
      const isJson = options.json === true;
      const isJsonStream = options.jsonStream === true;
      const isTTYSession = isInteractiveTerminal();
      const isQuiet = isJson || isJsonStream || options.quiet === true;
      const outputPolicy = resolveGenerateOutputPolicy({
        quiet: isQuiet,
        verbose: options.verbose === true,
      });
      const output = makeOutput({ quiet: isQuiet, verbose: options.verbose === true });

      const conflictError = getJsonStreamConflictError({ json: isJson, jsonStream: isJsonStream });
      if (conflictError) {
        output.cancel(conflictError);
        throw new ExitError(ExitCode.Failure);
      }

        if (options.profile) {
        const { getProfile } = await import("@config/connections.config");
        const profile = await getProfile(options.profile);
        if (!profile) {
          output.cancel(`Profile "${options.profile}" not found. Run: atomize auth list`);
          throw new ExitError(ExitCode.Failure);
        }
      }

      output.intro(" Atomize: Task Generator");
      const willPrompt = !templateArg || options.platform === undefined || options.execute === true;
      if (isTTYSession && willPrompt && outputPolicy.showStandardOutput) {
        output.print(chalk.gray("  ↑↓ to navigate · Space to toggle · Enter to confirm · Ctrl+C to cancel\n"));
      }

      if (options.quiet && options.verbose) {
        output.cancel("--quiet and --verbose are mutually exclusive.");
        throw new ExitError(ExitCode.Failure);
      }

      const jsonPrintReport = (report: AtomizationReport): number => {
        const { stdout, exitCode: code } = buildJsonOutput(report);
        process.stdout.write(stdout);
        return code;
      };

      const jsonStreamPrintReport = (report: AtomizationReport): number => {
        const { line, exitCode: code } = buildJsonStreamReportLine(report);
        process.stdout.write(`${line}\n`);
        return code;
      };

      const exitCode = await runGenerateCommandApplication({
        templateArg,
        options: { ...options, execute: options.execute, jsonStream: isJsonStream },
        config,
        prompts,
        isTTYSession,
        isQuiet,
        outputPolicy,
        output,
        deps: {
          promptMissingArgs: async (...args: Parameters<typeof promptMissingArgs>) => {
            const answers = await promptMissingArgs(...args);
            facts.dryRun = answers.dryRun;
            return answers;
          },
          getNonInteractiveLiveExecutionError,
          resolveRecordedTemplate: (platform, parentIds) =>
            resolveRecordedTemplate(platform, parentIds, {
              canResolve: async (ref) => (await new TemplateLibrary().findCatalogItem("template", ref)) !== undefined,
            }),
          findTemplateFiles: findTemplateFilesNamed,
          resumeCommand,
          loadTemplate: loadAndValidateTemplate,
          parseConcurrency,
          initPlatform,
          resolveNormalization,
          renderFilterCriteria,
          confirmLiveExecution,
          runWorkflow: async (...args: Parameters<typeof runGenerateWorkflow>) => {
            const report = await runGenerateWorkflow(...args);
            facts.report = report;
            return report;
          },
          printReport: isJson ? jsonPrintReport : isJsonStream ? jsonStreamPrintReport : printReport,
        },
      });
      return await finish(exitCode);
    } catch (error) {
      if (!(error instanceof ExitError)) {
        if (options.json === true || options.jsonStream === true) {
          if (error instanceof Error) {
            process.stderr.write(`${sanitizeTty(error.message)}\n`);
          }
        } else {
          const output = makeOutput({
            quiet: options.quiet === true,
            verbose: options.verbose === true,
          });
          output.cancel("Generation failed");
          if (error instanceof Error) {
            output.print(chalk.red(sanitizeTty(error.message)));
          }
        }
      }
      const exitCode = error instanceof ExitError ? error.code
        : error instanceof AuthError ? ExitCode.AuthFailure
        : ExitCode.Failure;
      return await finish(exitCode, error);
    }
  });
}


async function resolveNormalization(
  template: TaskTemplate,
  isTTYSession: boolean,
  prompts: PromptDriver,
): Promise<boolean> {
  // An explicit "always" or "never" in the Template decides; only "auto" leaves overage to the user.
  if (template.estimation?.normalize && template.estimation.normalize !== "auto") return false;
  const total = template.tasks.reduce((sum, task) => sum + (task.estimationPercent ?? 0), 0);
  if (total <= 100) return false;

  if (isTTYSession) {
    return prompts.confirm({
      message: `Total task estimation is ${total}% (exceeds 100%). Normalise to 100% before generating?`,
      initialValue: false,
    });
  }

  logger.warn(`Template total estimation is ${total}% (exceeds 100%). Proceeding without normalisation. Run interactively to be prompted.`);
  return false;
}

export { validateCustomFieldsPreFlight } from "@/cli/orchestrator/generation-preflight";
