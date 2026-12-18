import type { TemplateSource } from "@sppg2001/atomize-core/core/provenance";
import { log, progress } from "@clack/prompts";
import { logger } from "@config/logger";
import { logger as coreLogger, silently } from "@sppg2001/atomize-core";
import {
  type AtomizationReport,
  Atomizer,
  DEFAULT_GENERATION_STALL_TIMEOUT_MS,
  type ProgressEvent,
} from "@sppg2001/atomize-core/core/atomizer";
import type {
  GenerationPlatform,
  PlatformAuthenticator,
} from "@sppg2001/atomize-core/platforms/interfaces/platform-capabilities";
import type { TaskTemplate } from "@sppg2001/atomize-core/templates/schema";
import type { RunTimings } from "@sppg2001/atomize-core/utils/run-timings";
import { match } from "ts-pattern";
import { stopOnInterrupt } from "@/cli/utilities/interrupt";
import type { OutputSink, SpinnerHandle } from "@/cli/utilities/output-sink";
import { sanitizeTty } from "@/cli/utilities/prompt-utilities";

export interface ProgressHandle {
  start(msg: string): void;
  advance(step: number, msg: string): void;
  stop(msg: string): void;
}

export interface AtomizeOptions {
  dryRun: boolean;
  continueOnError: boolean;
  limit?: number;
  storyIds?: string[];
  resume?: boolean;
  storyConcurrency: number;
  dependencyConcurrency: number;
  forceNormalize: boolean;
  isTTYSession: boolean;
  jsonStream?: boolean;
  templateSource?: TemplateSource;
  timings?: RunTimings;
}

const noopSpinner: SpinnerHandle = { message: () => {}, stop: () => {}, fail: () => {} };

/** @internal Exported for testing */
export function createJsonStreamProgressHandler(
  write: (line: string) => void,
): (event: ProgressEvent) => void {
  return (event) => {
    match(event.type)
      .with("story_start", "story_complete", "story_error", "task_created", () => {
        write(JSON.stringify({ event: "progress", data: event }));
      })
      .otherwise(() => {});
  };
}

/** @internal Exported for testing */
export function createProgressHandler(
  isTTYSession: boolean,
  querySpinner: Pick<SpinnerHandle, "message" | "stop">,
  storyProgressRef: { current: ProgressHandle | undefined },
  print: (msg: string) => void,
  logSuccess: (msg: string) => void,
  logError: (msg: string) => void,
  makeProgress: (totalStories: number) => ProgressHandle,
): (event: ProgressEvent) => void {
  return (event) =>
    match(event)
      .with({ type: "query_start" }, () => {
        if (isTTYSession) querySpinner.message("Querying work items...");
      })
      .with({ type: "query_complete" }, (e) => {
        if (isTTYSession) {
          querySpinner.stop(`Found ${e.totalStories} stories`);
          storyProgressRef.current = makeProgress(e.totalStories ?? 1);
          storyProgressRef.current.start(
            `Processing stories (0/${e.totalStories})`,
          );
        } else {
          print(`Found ${e.totalStories} stories`);
        }
      })
      .with({ type: "story_start" }, (e) => {
        if (!isTTYSession)
          print(
            `Processing ${(e.storyIndex ?? 0) + 1}/${e.totalStories}: ${sanitizeTty(e.story?.id)}...`,
          );
      })
      .with({ type: "story_complete" }, (e) => {
        if (isTTYSession && storyProgressRef.current) {
          logSuccess(
            `[${e.completedStories}/${e.totalStories}] ${sanitizeTty(e.story?.id)}: ${sanitizeTty(e.story?.title)}`,
          );
          storyProgressRef.current.advance(
            1,
            `${e.completedStories}/${e.totalStories} stories`,
          );
        } else {
          print(
            `✓ [${e.completedStories}/${e.totalStories}] ${sanitizeTty(e.story?.id)}: ${sanitizeTty(e.story?.title)}`,
          );
        }
      })
      .with({ type: "story_error" }, (e) => {
        if (isTTYSession && storyProgressRef.current) {
          logError(
            `[${e.completedStories}/${e.totalStories}] ${sanitizeTty(e.story?.id)}: ${sanitizeTty(e.error)}`,
          );
          storyProgressRef.current.advance(
            1,
            `${e.completedStories}/${e.totalStories} stories`,
          );
        } else {
          print(
            `✗ [${e.completedStories}/${e.totalStories}] ${sanitizeTty(e.story?.id)}: ${sanitizeTty(e.error)}`,
          );
        }
      })
      .with({ type: "task_created" }, (e) => {
        if (isTTYSession && storyProgressRef.current) {
          storyProgressRef.current.advance(
            0,
            `${e.completedStories ?? 0}/${e.totalStories} stories · ${e.tasksCreated ?? 0} task${e.tasksCreated === 1 ? "" : "s"}`,
          );
        }
      })
      .exhaustive();
}

/**
 * How many cells wide the progress bar can be so its line (marker, bar, and the longest message,
 * "N/N stories · 99999 tasks") fits a terminal `columns` wide: at most 30, at least 10.
 * @internal Exported for testing
 */
export function progressBarSize(columns: number, totalStories: number): number {
  const longestMessage = `${totalStories}/${totalStories} stories · 99999 tasks`.length;
  return Math.max(10, Math.min(30, columns - 3 - 1 - longestMessage - 1));
}

export async function runAtomization(
  template: TaskTemplate,
  platform: GenerationPlatform,
  opts: AtomizeOptions,
  output: OutputSink,
): Promise<AtomizationReport> {
  logger.info("Starting atomization...");

  const atomizer = new Atomizer(platform);
  const storyProgressRef: { current: ProgressHandle | undefined } = { current: undefined };

  const querySpinner = (!opts.jsonStream && opts.isTTYSession)
    ? output.startSpinner("Querying work items...")
    : noopSpinner;
  if (!opts.jsonStream && !opts.isTTYSession) output.print("Querying work items...");

  const onProgress = opts.jsonStream
    ? createJsonStreamProgressHandler((line) => process.stdout.write(`${line}\n`))
    : createProgressHandler(
        opts.isTTYSession,
        querySpinner,
        storyProgressRef,
        output.print,
        log.success,
        log.error,
        // The whole line must fit the terminal: a wrapped line leaves a stale copy behind on every redraw.
        (total) => progress({ max: total, style: "block", size: progressBarSize(process.stdout.columns ?? 80, total) }),
      );

  // Log lines printed under a progress bar break its redraw. Every warning is in the report at the
  // end, so while the bar is drawn the log stays quiet unless the user asked for more (--verbose).
  const drawsProgress = !opts.jsonStream && opts.isTTYSession;
  const quiet = drawsProgress && (coreLogger.level === "warn" || coreLogger.level === "error");
  const report = await stopOnInterrupt(
    (signal) =>
      (quiet ? silently : (run: () => Promise<AtomizationReport>) => run())(() => atomizer.atomize(template, {
        stallTimeoutMs: DEFAULT_GENERATION_STALL_TIMEOUT_MS,
        signal,
        dryRun: opts.dryRun,
        continueOnError: opts.continueOnError,
        limit: opts.limit,
        storyIds: opts.storyIds,
        resume: opts.resume,
        storyConcurrency: opts.storyConcurrency,
        dependencyConcurrency: opts.dependencyConcurrency,
        forceNormalize: opts.forceNormalize,
        templateSource: opts.templateSource,
        onProgress,
        timings: opts.timings,
      })),
    // stderr, so --json and --json-stream keep stdout to JSON.
    () => process.stderr.write("\nStopping: no new work will start. Press Ctrl+C again to quit now.\n"),
  );

  if (!opts.jsonStream && report.storiesProcessed > 0) {
    if (opts.isTTYSession && storyProgressRef.current) {
      storyProgressRef.current.stop("Processing complete");
    } else {
      output.print("Processing complete");
    }
  }

  return report;
}

export async function connectPlatform(
  platform: PlatformAuthenticator,
  opts: { isTTYSession: boolean; profileLabel?: string },
  output: OutputSink,
): Promise<void> {
  const authSpinner = opts.isTTYSession
    ? output.startSpinner("Authenticating...")
    : undefined;

  const AUTH_TIMEOUT_MS = 15_000;
  await Promise.race([
    platform.authenticate(),
    new Promise<never>((_, reject) =>
      setTimeout(
        () => reject(new Error("Authentication timed out after 15s. Check your network connection and credentials.")),
        AUTH_TIMEOUT_MS,
      ),
    ),
  ]);

  const metadata = platform.getPlatformMetadata();
  const profileSuffix = opts.profileLabel ? ` · profile: ${opts.profileLabel}` : "";
  const message = `Connected: ${metadata.name} v${metadata.version}${profileSuffix} ✓`;

  if (opts.isTTYSession) authSpinner?.stop(message);
  else output.print(message);
}
