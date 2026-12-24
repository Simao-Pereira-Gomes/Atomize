import { extractCustomFieldRefs } from "../core/condition-evaluator.js";
import type { ADoFieldSchema } from "../platforms/interfaces/field-schema.interface";
import type { TaskTemplate } from "./schema";
import type { MixinTaskDefaults } from "./task-defaults";
import type { ValidationError, ValidationWarning } from "./validator";
import { FixableWarningCode } from "./validator";

export interface CustomFieldVerificationSummary {
  count: number;
  verificationStatus: "none" | "offline-unverified" | "online-verified";
}

export interface CustomFieldVerificationResult {
  errors: ValidationError[];
  warnings: ValidationWarning[];
}

/**
 * @param mixins the Mixins the Template includes; their Task Defaults are checked at their own block paths.
 * @param taskWorkItemType the child type Tasks are created as; when unknown, fields are
 * checked against every field in the project.
 */
export async function verifyTemplateCustomFields(
  template: TaskTemplate,
  getSchemas: (workItemType?: string) => Promise<ADoFieldSchema[]>,
  taskWorkItemType?: string,
  mixins: MixinTaskDefaults[] = [],
): Promise<CustomFieldVerificationResult> {
  const errors: ValidationError[] = [];
  const warnings: ValidationWarning[] = [];

  const taskSchemas = await getSchemas(taskWorkItemType);
  const scope = taskWorkItemType ? `work item type "${taskWorkItemType}"` : "this project";
  const schemaByRef = new Map(taskSchemas.map((field) => [field.referenceName, field]));

  const check = (customFields: Record<string, string | number | boolean> | undefined, basePath: string) =>
    verifyCustomFieldEntries(customFields, basePath, schemaByRef, scope, errors, warnings);

  // A Mixin's defaults are written into its Tasks, so an entry a Task carries unchanged from a Mixin's
  // block is reported once, at the Mixin's own block path below, not again at each Task.
  const fromMixins = mixinDefaultEntries(mixins);
  for (let i = 0; i < template.tasks.length; i++) {
    const own = Object.entries(template.tasks[i]?.customFields ?? {}).filter(([refName, value]) => !fromMixins.has(entryKey(refName, value)));
    check(own.length > 0 ? Object.fromEntries(own) : undefined, `tasks[${i}].customFields`);
  }

  check(template.taskDefaults?.customFields, "taskDefaults.customFields");
  // Composition writes a Mixin's defaults into its Tasks and drops its block, so each Mixin's block is checked as written.
  for (const mixin of mixins) {
    check(mixin.taskDefaults?.customFields, `mixins[${JSON.stringify(mixin.ref)}].taskDefaults.customFields`);
  }

  await verifyConditionFieldReferences(template, getSchemas, errors, warnings);

  return { errors, warnings };
}

const entryKey = (refName: string, value: string | number | boolean) => `${refName}\u0000${typeof value}\u0000${value}`;

function mixinDefaultEntries(mixins: MixinTaskDefaults[]): Set<string> {
  return new Set(mixins.flatMap((mixin) => Object.entries(mixin.taskDefaults?.customFields ?? {}).map(([refName, value]) => entryKey(refName, value))));
}

function verifyCustomFieldEntries(
  customFields: Record<string, string | number | boolean> | undefined,
  basePath: string,
  schemaByRef: Map<string, ADoFieldSchema>,
  scope: string,
  errors: ValidationError[],
  warnings: ValidationWarning[],
): void {
  if (!customFields) return;
  for (const [refName, value] of Object.entries(customFields)) {
    const path = `${basePath}["${refName}"]`;
    const schema = schemaByRef.get(refName);

    if (!schema) {
      errors.push({ path, message: `Field "${refName}" not found for ${scope}.`, code: "CUSTOM_FIELD_NOT_FOUND" });
      continue;
    }

    if (schema.isReadOnly) {
      errors.push({ path, message: `Field "${refName}" is read-only and cannot be set.`, code: "CUSTOM_FIELD_READ_ONLY" });
      continue;
    }

    if (typeof value === "string" && value.includes("{{")) continue;

    if (schema.allowedValues && schema.allowedValues.length > 0) {
      const strValue = String(value);
      if (!schema.allowedValues.includes(strValue)) {
        errors.push({
          path,
          message: `Value "${strValue}" is not in the allowed values for "${refName}": [${schema.allowedValues.join(", ")}].`,
          code: "CUSTOM_FIELD_INVALID_PICKLIST_VALUE",
        });
      }
      continue;
    }

    const typeError = checkValueType(refName, value, schema.type, path);
    if (typeError) errors.push(typeError);

    if (!schema.isMultiline && schema.type === "string" && typeof value === "string" && value.includes("\n")) {
      warnings.push({
        path,
        message: `Field "${refName}" is a single-line field but the value contains newlines. ADO may strip or reject them.`,
        code: FixableWarningCode.SINGLE_LINE_FIELD_WITH_NEWLINES,
        suggestion: `Remove newlines from the value of "${refName}".`,
      });
    }
  }
}

export function checkValueType(
  refName: string,
  value: string | number | boolean,
  type: ADoFieldSchema["type"],
  path: string,
): ValidationError | undefined {
  switch (type) {
    case "integer": {
      const n = Number(value);
      if (typeof value !== "number" && !Number.isFinite(n)) {
        return { path, message: `Field "${refName}" expects an integer, got "${value}".`, code: "CUSTOM_FIELD_TYPE_MISMATCH" };
      }
      if (Number.isFinite(n) && !Number.isInteger(n)) {
        return { path, message: `Field "${refName}" expects a whole number, got "${value}".`, code: "CUSTOM_FIELD_TYPE_MISMATCH" };
      }
      return undefined;
    }
    case "decimal":
      if (typeof value !== "number" && !Number.isFinite(Number(value))) {
        return { path, message: `Field "${refName}" expects a decimal number, got "${value}".`, code: "CUSTOM_FIELD_TYPE_MISMATCH" };
      }
      return undefined;
    case "boolean":
      if (typeof value !== "boolean" && value !== "true" && value !== "false") {
        return {
          path,
          message: `Field "${refName}" expects a boolean (true/false), got "${value}".`,
          code: "CUSTOM_FIELD_TYPE_MISMATCH",
        };
      }
      return undefined;
    case "datetime": {
      const DATE_OR_MACRO_RE =
        /^(@Today|@StartOfDay|@StartOfMonth|@StartOfWeek|@StartOfYear)(\s*[+-]\s*\d+)?$|^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})?)?$/i;
      if (typeof value === "string" && !DATE_OR_MACRO_RE.test(value)) {
        return {
          path,
          message: `Field "${refName}" expects an ISO 8601 date or @Today macro, got "${value}".`,
          code: "CUSTOM_FIELD_TYPE_MISMATCH",
        };
      }
      return undefined;
    }
    default:
      return undefined;
  }
}

export function getCustomFieldVerificationSummary(
  template: TaskTemplate,
  connectionMode: "offline" | "online",
  mixins: MixinTaskDefaults[] = [],
): CustomFieldVerificationSummary {
  const declared = [template.taskDefaults, ...mixins.map((mixin) => mixin.taskDefaults)];
  const count = template.tasks.reduce((sum, task) => {
    return sum + Object.keys(task.customFields ?? {}).length;
  }, declared.reduce((sum, defaults) => sum + Object.keys(defaults?.customFields ?? {}).length, 0));

  if (count === 0) {
    return {
      count: 0,
      verificationStatus: "none",
    };
  }

  return {
    count,
    verificationStatus:
      connectionMode === "online" ? "online-verified" : "offline-unverified",
  };
}

export function appendOfflineVerificationWarning(
  result: {
    valid: boolean;
    errors: ValidationError[];
    warnings: ValidationWarning[];
  },
  customFieldBlockCount: number,
  strict: boolean,
): void {
  if (customFieldBlockCount === 0) return;

  const warning: ValidationWarning = {
    path: "tasks[*].customFields",
    message:
      `${customFieldBlockCount} task(s) have custom fields that could not be verified. ` +
      "Run with --profile <name> (or choose Online when prompted) to validate field names, types, and picklist values.",
  };

  if (strict) {
    result.errors.push({
      path: warning.path,
      message: warning.message,
      code: "STRICT_MODE_WARNING",
    });
    result.valid = false;
    return;
  }

  result.warnings.push(warning);
}

async function verifyConditionFieldReferences(
  template: TaskTemplate,
  getSchemas: (workItemType: string) => Promise<ADoFieldSchema[]>,
  errors: ValidationError[],
  warnings: ValidationWarning[],
): Promise<void> {
  const conditionRefs = Array.from(
    new Set(
      template.tasks.flatMap((task) =>
        task.condition ? extractCustomFieldRefs(task.condition) : [],
      ),
    ),
  );

  if (conditionRefs.length === 0) return;

  const workItemTypes = template.filter.workItemTypes;
  if (!workItemTypes || workItemTypes.length === 0) {
    warnings.push({
      path: "tasks[*].condition",
      message:
        "Template has task conditions referencing custom fields but no workItemTypes filter is set, so condition field references cannot be verified.",
    });
    return;
  }

  const parentSchemasByWit = new Map<string, Map<string, ADoFieldSchema>>();
  for (const wit of workItemTypes) {
    const witSchemas = await getSchemas(wit);
    parentSchemasByWit.set(wit, new Map(witSchemas.map((field) => [field.referenceName, field])));
  }

  for (const ref of conditionRefs) {
    for (const wit of workItemTypes) {
      const witSchemaMap = parentSchemasByWit.get(wit);
      if (witSchemaMap && !witSchemaMap.has(ref)) {
        errors.push({
          path: "tasks[*].condition",
          message: `Field "${ref}" referenced in a task condition was not found on work item type "${wit}".`,
          code: "CONDITION_FIELD_NOT_FOUND",
        });
      }
    }
  }
}
