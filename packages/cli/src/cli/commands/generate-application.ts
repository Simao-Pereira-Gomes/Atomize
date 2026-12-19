import { writeFile } from "node:fs/promises";
import { logger } from "@config/logger";
import type { AtomizationReport } from "@sppg2001/atomize-core/core/atomizer";
import { type TemplateSource, templateSourceOf } from "@sppg2001/atomize-core/core/provenance";
import { writeReportFile } from "@sppg2001/atomize-core/core/report-formatter";
import type { RecordedTemplate } from "@sppg2001/atomize-core/core/resume-template";
import type {
  GenerationPlatform,
  PlatformAuthenticator,
  ProjectMetadataReader,
} from "@sppg2001/atomize-core/platforms/interfaces/platform-capabilities";
import type { TaskTemplate } from "@sppg2001/atomize-core/templates/schema";
import { RunTimings } from "@sppg2001/atomize-core/utils/run-timings";
import chalk from "chalk";
import type { Config } from "@/config/config";
import { connectPlatform } from "../orchestrator/atomize-orchestrator";
import type { CommandOutputPolicy } from "../utilities/command-output";
import { ExitCode, ExitError } from "../utilities/exit-codes";
import type { OutputSink } from "../utilities/output-sink";
import type { PromptDriver } from "../utilities/prompt-driver";
import { sanitizeTty } from "../utilities/prompt-utilities";
import { parseStoryIds } from "../utilities/story-ids";

export interface GenerateCommandOptions {
  platform?: string;
  execute: boolean;
  continueOnError: boolean;
  autoApprove?: boolean;
  storyConcurrency: string;
  taskConcurrency: string;
  dependencyConcurrency: string;
  verbose: boolean;
  output?: string;
  includeSensitiveReportData: boolean;
  quiet?: boolean;
  limit?: string;
  story?: string[];
  resume?: boolean;
  profile?: string;
  jsonStream?: boolean;
  /** Write where the run spent its time to this file (hidden, for maintainers). */
  timings?: string;
  /** False (`--no-batch-create`, hidden): create Tasks one request each instead of in $batch requests. */
  batchCreate?: boolean;
}

export interface GenerateConcurrencySettings {
  storyConcurrency: number;
  taskConcurrency: number;
  dependencyConcurrency: number;
}

export interface GenerateCommandApplicationDeps {
  promptMissingArgs(
    templateArg: string | undefined,
    options: { platform: string | undefined; execute: boolean; profile?: string; templateOptional?: boolean },
  ): Promise<{ templatePath: string | undefined; platform: string; dryRun: boolean }>;
  /** The Catalog Template a Resume's Stories record on their Tasks, or why there isn't one to use. */
  resolveRecordedTemplate(
    platform: GenerationPlatform,
    storyIds: string[],
  ): Promise<RecordedTemplate>;
  /** Template files whose `name:` is the one given, found in the current and project folders. */
  findTemplateFiles(name: string): Promise<string[]>;
  /** The `atomize generate ... --resume` command for a Template and Stories, with a placeholder when no Template is given. */
  resumeCommand(templateRef: string | undefined, storyIds: string[], placeholder?: string): string;
  getNonInteractiveLiveExecutionError(options: {
    dryRun: boolean;
    isTTYSession: boolean;
    autoApprove?: boolean;
  }): string | undefined;
  loadTemplate(
    templatePath: string,
    output: Pick<OutputSink, "print" | "cancel">,
  ): Promise<TaskTemplate>;
  parseConcurrency(
    options: Pick<GenerateCommandOptions, "taskConcurrency" | "storyConcurrency" | "dependencyConcurrency">,
    print: (msg: string) => void,
  ): GenerateConcurrencySettings;
  initPlatform(
    options: { platform: string; profile?: string; timings?: RunTimings; batchCreate?: boolean },
    taskConcurrency: number,
    output: Pick<OutputSink, "cancel" | "print">,
  ): Promise<PlatformAuthenticator & GenerationPlatform & ProjectMetadataReader>;
  resolveNormalization(
    template: TaskTemplate,
    isTTYSession: boolean,
    prompts: PromptDriver,
  ): Promise<boolean>;
  renderFilterCriteria(input: {
    template: TaskTemplate;
    storyIds: string[] | undefined;
    resume?: boolean;
    limit: string | undefined;
    isQuiet: boolean;
    outputPolicy: CommandOutputPolicy;
    output: OutputSink;
  }): void;
  confirmLiveExecution(
    template: TaskTemplate,
    options: { platform: string; resume?: boolean },
    output: Pick<OutputSink, "outro">,
    storyIds?: string[],
  ): Promise<void>;
  runWorkflow(
    template: TaskTemplate,
    platform: PlatformAuthenticator & GenerationPlatform & ProjectMetadataReader,
    options: {
      dryRun: boolean;
      continueOnError: boolean;
      limit?: number;
      storyIds?: string[];
      resume?: boolean;
      storyConcurrency: number;
      dependencyConcurrency: number;
      forceNormalize: boolean;
      isTTYSession: boolean;
      profileLabel?: string;
      jsonStream?: boolean;
      templateSource?: TemplateSource;
      timings?: RunTimings;
      /** The platform is already authenticated; the workflow must not connect again. */
      connected?: boolean;
    },
    output: OutputSink,
  ): Promise<AtomizationReport>;
  printReport(
    report: AtomizationReport,
    options: { verbose: boolean; quiet?: boolean; templateRef?: string },
    dryRun: boolean,
    storyIds?: string[],
  ): number;
}

export async function runGenerateCommandApplication(input: {
  templateArg: string | undefined;
  options: GenerateCommandOptions;
  config: Config;
  prompts: PromptDriver;
  isTTYSession: boolean;
  isQuiet: boolean;
  outputPolicy: CommandOutputPolicy;
  output: OutputSink;
  deps: GenerateCommandApplicationDeps;
}): Promise<number> {
  const {
    templateArg,
    options,
    config,
    prompts,
    isTTYSession,
    isQuiet,
    outputPolicy,
    output,
    deps,
  } = input;

  if (options.resume && !options.story?.length) {
    output.cancel("--resume needs --story <ids...>: it finishes only the Stories you name.");
    throw new ExitError(ExitCode.Failure);
  }

  // A Resume with no Template named reads it from the Stories' Tasks instead of asking.
  const templateOptional = options.resume === true && templateArg === undefined;
  const { templatePath: namedTemplatePath, platform, dryRun } = await deps.promptMissingArgs(
    templateArg,
    { platform: options.platform, execute: options.execute, profile: options.profile ?? config.profile, templateOptional },
  );

  // The mock platform's Story IDs are free-form (STORY-003); Azure DevOps IDs are whole numbers.
  // Parsed before anything reads them, so a Resume's recorded-Template lookup sees the same IDs the run uses.
  const parsedStories = options.story?.length ? parseStoryIds(options.story, { numeric: platform !== "mock" }) : undefined;
  if (parsedStories && "error" in parsedStories) {
    output.cancel(parsedStories.error);
    throw new ExitError(ExitCode.Failure);
  }
  const storyIds: string[] | undefined = parsedStories && "ids" in parsedStories && parsedStories.ids.length > 0 ? parsedStories.ids : undefined;

  const liveExecutionError = deps.getNonInteractiveLiveExecutionError({
    dryRun,
    isTTYSession,
    autoApprove: options.autoApprove,
  });
  if (liveExecutionError) {
    output.cancel(liveExecutionError);
    throw new ExitError(ExitCode.Failure);
  }

  if (outputPolicy.logLevel) {
    logger.level = outputPolicy.logLevel;
  }

  if (dryRun) output.info("Dry-run mode: no tasks will be created");
  else output.warn("Live mode: tasks will be created");

  const { storyConcurrency, taskConcurrency, dependencyConcurrency } =
    deps.parseConcurrency(options, output.print);
  const timingsFile = options.timings;
  const timings = timingsFile ? new RunTimings() : undefined;
  const connect = () =>
    deps.initPlatform(
      { platform, profile: options.profile ?? config.profile, timings, batchCreate: options.batchCreate !== false },
      taskConcurrency,
      output,
    );

  // A Resume that names no Template needs the platform first, to read what the Stories' Tasks record.
  let platformAdapter: Awaited<ReturnType<typeof connect>> | undefined;
  let templatePath = namedTemplatePath;
  let connected = false;
  if (templatePath === undefined) {
    platformAdapter = await connect();
    // Reading Stories needs an authenticated platform; the workflow then skips its own connect.
    await connectPlatform(platformAdapter, { isTTYSession, profileLabel: options.profile }, output);
    connected = true;
    const recorded = await deps.resolveRecordedTemplate(platformAdapter, storyIds ?? []);
    if (!recorded.ok) {
      if (recorded.fileTemplateName === undefined) {
        output.cancel(sanitizeTty(recorded.message));
        throw new ExitError(ExitCode.Failure);
      }
      // The Tasks record only a file Template's name. Atomize offers matching files but never picks one.
      const matches = await deps.findTemplateFiles(recorded.fileTemplateName);
      const canAsk = isTTYSession && !isQuiet && !options.autoApprove && matches.length === 1;
      const only = matches[0];
      if (canAsk && only !== undefined && (await prompts.confirm({ message: `Resume with ${sanitizeTty(only)}?`, initialValue: false }))) {
        templatePath = only;
      } else {
        output.cancel(fileTemplateRefusal(recorded.fileTemplateName, matches, options, deps));
        throw new ExitError(ExitCode.Failure);
      }
    } else {
      templatePath = recorded.ref;
      output.print(chalk.gray(`Resuming with the recorded Template: ${sanitizeTty(templatePath)}`));
    }
  }

  const template = await deps.loadTemplate(templatePath, output);
  platformAdapter ??= await connect();

  const forceNormalize = await deps.resolveNormalization(
    template,
    isTTYSession,
    prompts,
  );

  deps.renderFilterCriteria({
    template,
    storyIds,
    resume: options.resume,
    limit: options.limit,
    isQuiet,
    outputPolicy,
    output,
  });

  if (!dryRun && isTTYSession && !options.autoApprove) {
    await deps.confirmLiveExecution(template, { platform, resume: options.resume }, output, storyIds);
  } else if (!dryRun && outputPolicy.showClackStatus) {
    output.warn("Live mode: confirmation skipped (--auto-approve)");
  }

  if (storyIds && options.limit !== undefined) {
    output.warn("--limit is ignored when --story is used");
  }

  let report: AtomizationReport;
  try {
    report = await deps.runWorkflow(
      template,
      platformAdapter,
      {
        dryRun,
        continueOnError: options.continueOnError,
        limit: options.limit !== undefined ? parseInt(options.limit, 10) : undefined,
        storyIds,
        resume: options.resume,
        storyConcurrency,
        dependencyConcurrency,
        forceNormalize,
        isTTYSession,
        profileLabel: options.profile,
        jsonStream: options.jsonStream,
        templateSource: templateSourceOf(templatePath),
        timings,
        connected,
      },
      output,
    );
  } finally {
    // Also after a run that failed part-way: the time up to the failure is what was asked for.
    if (timingsFile && timings) await writeTimings(timingsFile, timings);
  }

  const exitCode = deps.printReport(
    report,
    { verbose: options.verbose === true, quiet: isQuiet, templateRef: templatePath },
    dryRun,
    storyIds,
  );

  if (options.output) {
    await writeReportFile(
      options.output,
      report,
      options.includeSensitiveReportData,
    );
    if (outputPolicy.showStandardOutput) {
      output.print(chalk.gray(`\n  Report saved to ${sanitizeTty(options.output)}`));
      if (options.includeSensitiveReportData) {
        output.print(
          chalk.yellow(
            "  Note: report contains full work-item data (descriptions, custom fields). Keep it out of shared or CI artifact directories.",
          ),
        );
      }
    }
  }

  output.outro(
    exitCode === ExitCode.NoMatch ? "No stories matched" :
    exitCode === ExitCode.Stopped ? "Generation stopped before finishing ✗" :
    dryRun ? "Dry run complete ✓" :
    exitCode === ExitCode.Success ? "Generation complete ✓" :
    "Generation finished with errors ✗",
  );

  return exitCode;
}

/** The refusal for Tasks made from a Template file: what they record, the command to run, and how to avoid naming it. */
function fileTemplateRefusal(
  name: string,
  matches: string[],
  options: Pick<GenerateCommandOptions, "story" | "execute">,
  deps: Pick<GenerateCommandApplicationDeps, "resumeCommand">,
): string {
  const storyIds = options.story ?? [];
  const command = (ref: string | undefined) =>
    `${deps.resumeCommand(ref, storyIds, `<path to "${name}">`)}${options.execute ? " --execute" : ""}`;
  const lines = [`The Tasks were made from a Template file ("${sanitizeTty(name)}"), and Atomize won't guess which file. Name the Template to resume.`];
  if (matches.length > 0) {
    lines.push(matches.length === 1 ? "A file with that name:" : "Files with that name:");
    for (const match of matches) lines.push(`  ${command(match)}`);
  } else {
    lines.push(`Run: ${command(undefined)}`);
  }
  lines.push("To resume without naming it, install it into the Catalog first: atomize template install <file>");
  return lines.join("\n");
}

/**
 * Writes the timings file, and one line about it to stderr so --json output stays parseable. A file
 * that can't be written is only a warning: the run itself, and its report, are unaffected.
 */
async function writeTimings(file: string, timings: RunTimings): Promise<void> {
  const record = timings.toJSON();
  try {
    await writeFile(file, `${JSON.stringify(record, null, 2)}\n`, "utf8");
  } catch (error) {
    process.stderr.write(`Couldn't save timings to ${sanitizeTty(file)}: ${sanitizeTty(error instanceof Error ? error.message : String(error))}\n`);
    return;
  }
  const { summary, run } = record;
  const inFlight = summary.avgInFlightWhileProcessing !== undefined
    ? `, ${summary.avgInFlightWhileProcessing} of ${summary.nominalInFlight ?? "?"} requests in flight on average`
    : "";
  process.stderr.write(
    `Timings saved to ${sanitizeTty(file)}: ${(run.totalMs / 1000).toFixed(1)}s, ${summary.requests.total} requests${inFlight}, ${summary.throttleEvents} throttled\n`,
  );
}
