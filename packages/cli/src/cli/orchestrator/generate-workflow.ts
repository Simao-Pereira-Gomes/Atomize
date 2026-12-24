import type { AtomizationReport } from "@sppg2001/atomize-core/core/atomizer";
import type { TemplateSource } from "@sppg2001/atomize-core/core/provenance";
import type {
  GenerationPlatform,
  PlatformAuthenticator,
  ProjectMetadataReader,
} from "@sppg2001/atomize-core/platforms/interfaces/platform-capabilities";
import type { TaskTemplate } from "@sppg2001/atomize-core/templates/schema";
import { type RunTimings, timePhase } from "@sppg2001/atomize-core/utils/run-timings";
import type { OutputSink } from "@/cli/utilities/output-sink";
import { connectPlatform, runAtomization } from "./atomize-orchestrator";
import { validateCustomFieldsPreFlight } from "./generation-preflight";

export interface GenerateWorkflowOptions {
  dryRun: boolean;
  continueOnError: boolean;
  limit?: number;
  parentIds?: string[];
  resume?: boolean;
  parentConcurrency: number;
  dependencyConcurrency: number;
  forceNormalize: boolean;
  isTTYSession: boolean;
  profileLabel?: string;
  jsonStream?: boolean;
  quietOutput?: boolean;
  templateSource?: TemplateSource;
  timings?: RunTimings;
  /** The caller already authenticated the platform. */
  connected?: boolean;
}

export async function runGenerateWorkflow(
  template: TaskTemplate,
  platform: PlatformAuthenticator & GenerationPlatform & ProjectMetadataReader,
  options: GenerateWorkflowOptions,
  output: OutputSink,
): Promise<AtomizationReport> {
  const { timings } = options;
  if (!options.connected) {
    await timePhase(timings, "connect", () =>
      connectPlatform(platform, { isTTYSession: options.isTTYSession, profileLabel: options.profileLabel }, output),
    );
  }

  await timePhase(timings, "fieldSchema", () => validateCustomFieldsPreFlight(template, platform, { quiet: options.quietOutput }));

  return runAtomization(template, platform, {
    dryRun: options.dryRun,
    continueOnError: options.continueOnError,
    limit: options.limit,
    parentIds: options.parentIds,
    resume: options.resume,
    parentConcurrency: options.parentConcurrency,
    dependencyConcurrency: options.dependencyConcurrency,
    forceNormalize: options.forceNormalize,
    isTTYSession: options.isTTYSession,
    jsonStream: options.jsonStream,
    quietOutput: options.quietOutput,
    templateSource: options.templateSource,
    timings,
  }, output);
}
