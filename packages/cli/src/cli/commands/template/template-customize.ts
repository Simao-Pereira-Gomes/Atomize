import { confirm, multiselect } from "@clack/prompts";
import {
  requireProjectMetadataReader,
  requireSavedQueryReader,
} from "@sppg2001/atomize-core/platforms/capabilities";
import type { EstimationDefaults } from "@sppg2001/atomize-core/platforms/interfaces/estimation-defaults.interface";
import type { ADoFieldSchema } from "@sppg2001/atomize-core/platforms/interfaces/field-schema.interface";
import type { TaskTemplate } from "@sppg2001/atomize-core/templates/schema";
import { CancellationError, ConfigurationError } from "@sppg2001/atomize-core/utils/errors";
import chalk from "chalk";
import { createAzureDevOpsAdapter } from "@/cli/utilities/ado-adapter";
import {
  createCommandOutput,
  resolveCommandOutputPolicy,
} from "@/cli/utilities/command-output";
import { assertNotCancelled, createManagedSpinner } from "@/cli/utilities/prompt-utilities";
import { configureTaskDefaults } from "./task-defaults-wizard";
import {
  configureBasicInfo,
  configureEstimation,
  configureFilter,
  configureMetadata,
  configureValidation,
  editTasksInteractively,
  previewTemplate,
  type TemplateWizardContext,
} from "./template-wizard";
import type { EstimationWizardContext, FilterWizardContext } from "./template-wizard-helper.command";

const output = createCommandOutput(resolveCommandOutputPolicy({}));

type CustomizeSectionKey = "basicInfo" | "filter" | "taskDefaults" | "tasks" | "estimation" | "validation" | "metadata";

export async function customizeTemplate(
  template: TaskTemplate,
  profile?: string,
): Promise<TaskTemplate> {
  output.print(chalk.cyan("\nCustomize Template\n"));
  let connectionSettled = false;
  const connectionPromise = (async () => {
    const adapter = await createAzureDevOpsAdapter(profile);
    const metadataReader = requireProjectMetadataReader(adapter);
    const savedQueryReader = requireSavedQueryReader(adapter);
    const estimationDefaults = adapter.getEstimationDefaults();
    const [
      taskSchemas,
      liveWorkItemTypes,
      liveAreaPaths,
      liveIterationPaths,
      liveTeams,
      liveSavedQueries,
    ] = await Promise.all([
      metadataReader.getFieldSchemas(template.taskType ?? estimationDefaults.taskWorkItemType),
      metadataReader.getWorkItemTypes(),
      metadataReader.getAreaPaths(),
      metadataReader.getIterationPaths(),
      metadataReader.getTeams(),
      savedQueryReader.listSavedQueries(),
    ]);
    return {
      metadataReader,
      estimationDefaults,
      fieldSchemas: taskSchemas,
      filterCtx: {
        workItemTypes: liveWorkItemTypes,
        getStatesForType: (type: string) =>
          metadataReader.getStatesForWorkItemType(type),
        areaPaths: liveAreaPaths,
        iterationPaths: liveIterationPaths,
        teams: liveTeams,
        savedQueries: liveSavedQueries,
      },
    };
  })().finally(() => {
    connectionSettled = true;
  });

  const sections = assertNotCancelled(
    await multiselect<CustomizeSectionKey>({
      message: "Which sections would you like to customize?",
      options: [
        { label: "Name & Description", value: "basicInfo" },
        { label: "Filter", value: "filter" },
        { label: "Task Defaults", value: "taskDefaults" },
        { label: "Tasks", value: "tasks" },
        { label: "Estimation", value: "estimation" },
        { label: "Validation Rules", value: "validation" },
        { label: "Metadata", value: "metadata" },
      ],
      required: false,
    }),
  ) as CustomizeSectionKey[];

  if (sections.includes("basicInfo")) {
    output.print(chalk.cyan("\nEditing Name & Description\n"));
    const basicInfo = await configureBasicInfo({
      name: template.name,
      description: template.description,
      author: template.author,
      tags: template.tags,
    });
    template.name = basicInfo.name;
    template.description = basicInfo.description;
    template.author = basicInfo.author;
    template.tags = basicInfo.tags;
  }

  const wasAlreadyConnected = connectionSettled;
  const connectSpinner = createManagedSpinner();
  if (!wasAlreadyConnected) connectSpinner.start("Connecting to ADO...");

  let filterCtx: FilterWizardContext;
  let fieldSchemas: ADoFieldSchema[];
  let adapterForWizard: ReturnType<typeof requireProjectMetadataReader>;
  let estimationDefaults: EstimationDefaults;

  try {
    const conn = await connectionPromise;
    if (!wasAlreadyConnected) connectSpinner.stop("Connected ✓");
    filterCtx = conn.filterCtx;
    fieldSchemas = conn.fieldSchemas;
    adapterForWizard = conn.metadataReader;
    estimationDefaults = conn.estimationDefaults;
  } catch (err) {
    if (!wasAlreadyConnected) connectSpinner.stop("Connection failed");
    const message = err instanceof Error ? err.message : String(err);
    const hint =
      err instanceof ConfigurationError
        ? '\n\n  Run "atomize auth add" to configure a connection profile.'
        : "";
    throw new ConfigurationError(`${message}${hint}`);
  }

  let parentFieldSchemas: ADoFieldSchema[] = [];
  let parentSchemasFetched = false;
  // A saved-query filter names no work item type, so estimation falls back to every field in the project.
  const estimationContext = async (): Promise<EstimationWizardContext> => ({
    parentFields: parentFieldSchemas.length ? parentFieldSchemas : await adapterForWizard.getFieldSchemas(),
    workItemTypes: filterCtx.workItemTypes,
    defaults: estimationDefaults,
    getTaskFields: (type) => adapterForWizard.getFieldSchemas(type),
  });

  for (const section of (
    ["filter", "taskDefaults", "tasks", "estimation", "validation", "metadata"] as const
  )) {
    if (!sections.includes(section)) continue;

    switch (section) {
      case "filter": {
        output.print(chalk.cyan("\nEditing Filter Configuration\n"));
        template.filter = await configureFilter(filterCtx, template.filter);
        if (
          (!template.filter.workItemTypes || template.filter.workItemTypes.length === 0) &&
          (!template.filter.states || template.filter.states.length === 0)
        ) {
          output.print(chalk.yellow("\n Warning: No work item types or states configured."));
          output.print(chalk.yellow("   This template will match ALL work items."));
          const continueAnyway = assertNotCancelled(
            await confirm({ message: "Continue with empty filter?", initialValue: false }),
          );
          if (!continueAnyway) {
            throw new CancellationError(
              "Template creation cancelled. Please configure filter criteria.",
            );
          }
        }
        parentSchemasFetched = false;
        break;
      }
      case "taskDefaults": {
        output.print(chalk.cyan("\nEditing Task Defaults\n"));
        if (!parentSchemasFetched) {
          const wit = template.filter.workItemTypes?.[0];
          parentFieldSchemas = wit ? await adapterForWizard.getFieldSchemas(wit) : [];
          parentSchemasFetched = true;
        }
        template.taskDefaults = await configureTaskDefaults(
          fieldSchemas,
          parentFieldSchemas,
          template.taskDefaults,
        );
        break;
      }
      case "tasks": {
        output.print(chalk.cyan("\nEditing Tasks\n"));
        if (!parentSchemasFetched) {
          const wit = template.filter.workItemTypes?.[0];
          parentFieldSchemas = wit ? await adapterForWizard.getFieldSchemas(wit) : [];
          parentSchemasFetched = true;
        }
        template.tasks = await editTasksInteractively(
          template.tasks,
          fieldSchemas,
          parentFieldSchemas,
          template.taskDefaults,
        );
        break;
      }
      case "estimation": {
        output.print(chalk.cyan("\nEditing Estimation Settings\n"));
        if (!parentSchemasFetched) {
          const wit = template.filter.workItemTypes?.[0];
          parentFieldSchemas = wit ? await adapterForWizard.getFieldSchemas(wit) : [];
          parentSchemasFetched = true;
        }
        const { estimation, taskType } = await configureEstimation(
          template.estimation,
          await estimationContext(),
          template.taskType,
        );
        template.estimation = estimation;
        template.taskType = taskType;
        break;
      }
      case "validation": {
        output.print(chalk.cyan("\nEditing Validation Rules\n"));
        const enable = assertNotCancelled(
          await confirm({
            message: "Enable validation rules?",
            initialValue: !!template.validation,
          }),
        );
        template.validation = enable
          ? await configureValidation(template.validation)
          : undefined;
        break;
      }
      case "metadata": {
        output.print(chalk.cyan("\nEditing Metadata\n"));
        const enable = assertNotCancelled(
          await confirm({
            message: "Enable metadata?",
            initialValue: !!template.metadata,
          }),
        );
        template.metadata = enable
          ? await configureMetadata(template.metadata)
          : undefined;
        break;
      }
    }
  }

  if (!parentSchemasFetched) {
    const wit = template.filter.workItemTypes?.[0];
    parentFieldSchemas = wit ? await adapterForWizard.getFieldSchemas(wit) : [];
  }

  output.print(chalk.green("\n✓ Template customized successfully!\n"));
  output.print(chalk.gray("Review your template and choose an action below.\n"));

  const wizardCtx: TemplateWizardContext = {
    filterCtx,
    fieldSchemas,
    parentFieldSchemas,
    workItemType: template.filter.workItemTypes?.[0],
    estimationCtx: await estimationContext(),
  };

  const confirmed = await previewTemplate(template, wizardCtx);

  if (!confirmed) {
    throw new CancellationError("Template customization cancelled by user");
  }

  return template;
}
