import { inspectTemplate, runPreview } from "@sppg2001/atomize-core/templates/template-inspector";
import { TemplateLibrary } from "@sppg2001/atomize-core/templates/template-library";
import { Command } from "commander";
import { tracked } from "@/cli/telemetry/tracked";
import { applyDeprecatedAlias, deprecatedAlias } from "@/cli/utilities/deprecated-flags";
import { ExitCode, ExitError } from "@/cli/utilities/exit-codes";
import { fetchTemplateContent } from "@/cli/utilities/template-fetch";

type PreviewOptions = {
  inspect?: boolean;
  mockParent?: string;
};

export const previewCommand = new Command("preview")
  .description(
    "Inspect template field requirements or simulate task generation against a Mock Parent",
  )
  .argument("<source>", "Path to a YAML template file, catalog ref, or HTTPS URL")
  .option("--inspect", "Output JSON describing which parent fields the template references")
  .option("--mock-parent <json>", "JSON object of Mock Parent field values to preview against")
  .addOption(deprecatedAlias("--mock-story <json>"))
  .hook("preAction", (command) => applyDeprecatedAlias(command, "mockStory", "mockParent"))
  .action(tracked("preview", { variant: "inspect" }, async (run, source: string, options: PreviewOptions) => {
    run.set({ variant: options.inspect ? "inspect" : "mock-parent" });
    if (options.inspect && options.mockParent !== undefined) {
      process.stderr.write("Error: --inspect and --mock-parent are mutually exclusive\n");
      throw new ExitError(ExitCode.Failure);
    }

    if (!options.inspect && options.mockParent === undefined) {
      process.stderr.write("Error: one of --inspect or --mock-parent is required\n");
      throw new ExitError(ExitCode.Failure);
    }

    try {
      const { template } = await new TemplateLibrary().loadSource(source, {
        fetchContent: fetchTemplateContent,
      });

      if (options.inspect) {
        process.stdout.write(`${JSON.stringify(inspectTemplate(template), null, 2)}\n`);
      } else {
        process.stdout.write(`${JSON.stringify(await runPreview(template, options.mockParent ?? ""), null, 2)}\n`);
      }
    } catch (error) {
      process.stderr.write(
        `Error: ${error instanceof Error ? error.message : String(error)}\n`,
      );
      throw error;
    }
  }));
