import { logger } from "@config/logger";
import type { EstimationDefaultsProvider } from "@sppg2001/atomize-core/platforms/interfaces/estimation-defaults.interface";
import type { ProjectMetadataReader } from "@sppg2001/atomize-core/platforms/interfaces/platform-capabilities";
import type { TaskTemplate } from "@sppg2001/atomize-core/templates/schema";
import { analyzeTemplateProjectVerification, verifyTemplate } from "@sppg2001/atomize-core/templates/template-verification";
import chalk from "chalk";
import {
  createCommandOutput,
  resolveCommandOutputPolicy,
} from "@/cli/utilities/command-output";
import { ExitCode, ExitError } from "@/cli/utilities/exit-codes";
import { createManagedSpinner } from "@/cli/utilities/prompt-utilities";

export async function validateCustomFieldsPreFlight(
  template: TaskTemplate,
  platform: ProjectMetadataReader & Partial<EstimationDefaultsProvider>,
  options: { quiet?: boolean } = {},
): Promise<void> {
  if (!platform.getFieldSchemas) return;

  const requirements = analyzeTemplateProjectVerification(template);
  if (
    requirements.customFieldTaskCount === 0 &&
    requirements.conditionFieldRefs.length === 0
  ) {
    return;
  }

  const spinner = options.quiet ? { start: () => {}, stop: () => {} } : createManagedSpinner();
  spinner.start("Validating custom fields against ADO schema...");

  // The Template was validated when it was loaded; only its project references are new here.
  const verification = await verifyTemplate(template, { project: { mode: "online", platform } });
  const result = verification.project ?? { errors: [], warnings: [] };

  if (result.errors.length > 0) {
    const output = createCommandOutput(resolveCommandOutputPolicy({}));
    spinner.stop("Custom field validation failed");
    output.print(chalk.red("\n  Custom field errors:\n"));
    for (const error of result.errors) {
      output.print(chalk.red(`  • ${error.path}: ${error.message}`));
    }
    output.cancel("Fix custom field errors before generating.");
    throw new ExitError(ExitCode.Failure);
  }

  for (const warning of result.warnings) {
    logger.warn(`${warning.path}: ${warning.message}`);
  }

  spinner.stop("Custom fields valid ✓");
}
