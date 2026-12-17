import { describe, expect, test } from "bun:test";
import { MOCK_ESTIMATION_DEFAULTS } from "@sppg2001/atomize-core/platforms/adapters/mock/mock.adapter";
import type { TaskTemplate } from "@sppg2001/atomize-core/templates/schema";
import { runValidateCommandApplication } from "@/cli/commands/validate-application";
import type { CommandOutput } from "@/cli/utilities/command-output";
import {
  getCustomFieldVerificationSummary,
  getTemplateSummary,
  resolveValidateLogLevel,
  resolveValidationOptions,
} from "@/cli/commands/validate.command";

describe("resolveValidationOptions", () => {
  test("returns empty options when no flags are set (uses template config)", () => {
    expect(resolveValidationOptions({})).toEqual({});
  });

  test("returns strict mode when --strict flag is present", () => {
    expect(resolveValidationOptions({ strict: true })).toEqual({
      mode: "strict",
    });
  });
});

describe("resolveValidateLogLevel", () => {
  test("returns undefined when quiet mode is not enabled", () => {
    expect(resolveValidateLogLevel({})).toBeUndefined();
  });

  test("returns error log level in quiet mode", () => {
    expect(resolveValidateLogLevel({ quiet: true })).toBe("error");
  });
});

describe("getTemplateSummary", () => {
  function makeTemplate(
    name: string,
    tasks: Array<{
      estimationPercent?: number;
      condition?: string;
      repeat?: number;
      customFields?: Record<string, string | number | boolean>;
    }>,
  ): TaskTemplate {
    return {
      name,
      tasks: tasks.map((t, i) => ({
        title: `Task ${i + 1}`,
        estimationPercent: t.estimationPercent ?? 0,
        customFields: t.customFields,
        ...(t.condition ? { condition: t.condition } : {}),
        ...(t.repeat ? { repeat: t.repeat } : {}),
      })),
    } as unknown as TaskTemplate;
  }

  test("returns the template name", () => {
    const template = makeTemplate("My Template", [{ estimationPercent: 100 }]);
    expect(getTemplateSummary(template).name).toBe("My Template");
  });

  test("returns the total task count including conditional tasks", () => {
    const template = makeTemplate("T", [
      { estimationPercent: 60 },
      { estimationPercent: 40, condition: "someCondition" },
    ]);
    expect(getTemplateSummary(template).tasks).toBe(2);
  });

  test("sums estimation only from non-conditional tasks", () => {
    const template = makeTemplate("T", [
      { estimationPercent: 60 },
      { estimationPercent: 40, condition: "someCondition" },
    ]);
    expect(getTemplateSummary(template).totalEstimation).toBe("60%");
  });

  test("counts and sums every copy of a repeated task", () => {
    const template = makeTemplate("T", [
      { estimationPercent: 70 },
      { estimationPercent: 10, repeat: 3 },
    ]);
    expect(getTemplateSummary(template).tasks).toBe(4);
    expect(getTemplateSummary(template).totalEstimation).toBe("100%");
  });

  test("sums all tasks when none are conditional", () => {
    const template = makeTemplate("T", [
      { estimationPercent: 30 },
      { estimationPercent: 70 },
    ]);
    expect(getTemplateSummary(template).totalEstimation).toBe("100%");
  });

  test("returns 0% total when all tasks are conditional", () => {
    const template = makeTemplate("T", [
      { estimationPercent: 50, condition: "flagA" },
      { estimationPercent: 50, condition: "flagB" },
    ]);
    expect(getTemplateSummary(template).totalEstimation).toBe("0%");
  });

  test("returns 0 tasks and 0% for a template with no tasks", () => {
    const template = makeTemplate("Empty", []);
    expect(getTemplateSummary(template).tasks).toBe(0);
    expect(getTemplateSummary(template).totalEstimation).toBe("0%");
  });

  test("handles tasks with undefined estimationPercent (treated as 0)", () => {
    const template = makeTemplate("T", [{ estimationPercent: 50 }, {}]);
    expect(getTemplateSummary(template).totalEstimation).toBe("50%");
  });

  test("reports offline custom field verification summary", () => {
    const template = makeTemplate("T", [
      { customFields: { "Custom.ClientTier": "Enterprise" } },
      { customFields: { "Custom.IsBillable": true, "Custom.Weight": 1.5 } },
    ]);

    expect(getCustomFieldVerificationSummary(template, "offline")).toEqual({
      count: 3,
      verificationStatus: "offline-unverified",
    });
  });

  test("counts a Mixin's Task Defaults custom fields in the summary", () => {
    const template = makeTemplate("T", [{ customFields: { "Custom.ClientTier": "Enterprise" } }]);

    expect(
      getCustomFieldVerificationSummary(template, "offline", [{ ref: "./m.yaml", taskDefaults: { customFields: { "Custom.A": "1", "Custom.B": "2" } } }]),
    ).toEqual({ count: 3, verificationStatus: "offline-unverified" });
  });

  test("reports online custom field verification summary", () => {
    const template = makeTemplate("T", [
      { customFields: { "Custom.ClientTier": "Enterprise" } },
    ]);

    expect(getCustomFieldVerificationSummary(template, "online")).toEqual({
      count: 1,
      verificationStatus: "online-verified",
    });
  });
});

describe("runValidateCommandApplication with Mixins", () => {
  test("Online Validation reports a Mixin's Task Defaults custom field at the Mixin's block path", async () => {
    const template = {
      version: "1.0",
      name: "T",
      filter: { workItemTypes: ["User Story"] },
      tasks: [{ title: "Scan", estimationPercent: 100 }],
    } as unknown as TaskTemplate;
    const meta = {
      isComposed: true,
      mixinRefs: ["mixin:sec"],
      resolvedMixinPaths: ["mixin:sec"],
      mixins: [{ ref: "mixin:sec", taskDefaults: { customFields: { "Custom.Nope": "x" } } }],
    };
    const noop = () => undefined;
    const output = { print: noop, outro: noop } as unknown as CommandOutput;
    let needsOnline: boolean | undefined;

    const result = await runValidateCommandApplication({
      source: "t.yaml",
      options: { quiet: true },
      output,
      deps: {
        loadTemplateSource: async () => ({ template, meta, source: { kind: "file", input: "t.yaml", path: "t.yaml" } }),
        resolveConnectionMode: async (_options, hasCustomFields) => {
          needsOnline = hasCustomFields;
          return "online";
        },
        resolveProjectVerification: async () => ({
          options: {
            mode: "online",
            platform: { getFieldSchemas: async () => [], listSavedQueries: async () => [], getEstimationDefaults: () => MOCK_ESTIMATION_DEFAULTS },
          },
          connectionWarnings: [],
        }),
        printCompositionMeta: noop,
        printValidationResult: noop,
      },
    });

    expect(needsOnline).toBe(true);
    expect(result.errors.map((error) => error.path)).toEqual(['mixins["mixin:sec"].taskDefaults.customFields["Custom.Nope"]']);
  });
});
