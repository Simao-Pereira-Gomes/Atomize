import type { ZodError } from "zod";
import type { $ZodIssue } from "zod/v4/core";
import { extractCustomFieldRefs } from "../core/condition-evaluator.js";
import { TemplateValidationError } from "../utils/errors";
import { findDuplicateTaskIds } from "./composition-policy";
import {
  copyCount,
  type MixinTemplate,
  MixinTemplateSchema,
  type TaskTemplate,
  TaskTemplateSchema,
  type ValidationMode,
} from "./schema";

export interface ValidationOptions {
  mode?: ValidationMode;
}

export interface ValidationResult {
  valid: boolean;
  errors: ValidationError[];
  warnings: ValidationWarning[];
  mode: ValidationMode;
}

export interface ValidationError {
  path: string;
  message: string;
  code: string;
  suggestion?: string;
  /** For `unrecognized_keys`: the unknown fields, which are children of `path`. */
  unknownKeys?: string[];
}

/** Stable codes for fixable warnings. Once published, rename = major version bump. */
export const FixableWarningCode = {
  /** Add an `id` field to the task with a slug derived from its title. */
  MISSING_TASK_ID: "MISSING_TASK_ID",
  /** Remove conflicting structured filter fields (workItemTypes, states, tags, etc.) — savedQuery controls which items are returned. */
  SAVED_QUERY_WITH_STRUCTURED_FILTER: "SAVED_QUERY_WITH_STRUCTURED_FILTER",
  /** Strip newlines from a custom field value that maps to a single-line ADO field. */
  SINGLE_LINE_FIELD_WITH_NEWLINES: "SINGLE_LINE_FIELD_WITH_NEWLINES",
  /** Rename `estimation.minimumTaskPoints` to `minimumTaskEstimate`, keeping its value. */
  DEPRECATED_MINIMUM_TASK_POINTS: "DEPRECATED_MINIMUM_TASK_POINTS",
  /** Delete `estimation.minimumTaskPoints`; `minimumTaskEstimate` is also set and takes precedence. */
  DUPLICATE_MINIMUM_TASK_ESTIMATE: "DUPLICATE_MINIMUM_TASK_ESTIMATE",
  /** Delete a deprecated field that has no effect (see DEPRECATED_TEMPLATE_FIELDS and DEPRECATED_TASK_FIELDS). */
  DEPRECATED_FIELD: "DEPRECATED_FIELD",
  /** No automatic fix: deleting `acceptanceCriteria` would discard text the author may want to move into `description`. */
  DEPRECATED_ACCEPTANCE_CRITERIA: "DEPRECATED_ACCEPTANCE_CRITERIA",
} as const;

/** Deprecated fields with no effect: kept so existing files still load, each reported as a non-blocking warning. */
const DEPRECATED_TEMPLATE_FIELDS: ReadonlyArray<{ path: string; get: (t: TaskTemplate) => unknown; reason: string }> = [
  { path: "created", get: (t) => t.created, reason: "nothing in Atomize reads or maintains it" },
  { path: "lastModified", get: (t) => t.lastModified, reason: "nothing in Atomize reads or maintains it" },
  { path: "metadata.difficulty", get: (t) => t.metadata?.difficulty, reason: "nothing in Atomize reads it" },
  { path: "metadata.recommendedFor", get: (t) => t.metadata?.recommendedFor, reason: "nothing in Atomize reads it; filter.workItemTypes declares the targeted Work Item types" },
  { path: "metadata.examples", get: (t) => t.metadata?.examples, reason: "nothing in Atomize reads it" },
  { path: "metadata.changelog", get: (t) => t.metadata?.changelog, reason: "nothing in Atomize reads it; keep history in version control" },
];

const DEPRECATED_TASK_FIELDS: ReadonlyArray<{ key: "estimationFormula" | "acceptanceCriteriaAsChecklist"; reason: string }> = [
  { key: "estimationFormula", reason: "formulas were never evaluated and give the task a Task Estimate of 0; use estimationPercent or estimationFixed" },
  { key: "acceptanceCriteriaAsChecklist", reason: "acceptance criteria are never written to the generated task" },
];

export type FixableWarningCode = (typeof FixableWarningCode)[keyof typeof FixableWarningCode];

const MIXIN_KEYS: ReadonlySet<string> = new Set(Object.keys(MixinTemplateSchema.shape));

export interface ValidationWarning {
  path: string;
  message: string;
  suggestion?: string;
  code?: FixableWarningCode;
  /** When true, strict mode will not promote this warning to an error. */
  nonBlocking?: boolean;
}

export class TemplateValidator {
  validate(template: unknown, options?: ValidationOptions): ValidationResult {
    const parsed = TaskTemplateSchema.safeParse(template);
    const parsedMixin = parsed.success
      ? undefined
      : MixinTemplateSchema.safeParse(template);

    if (!parsed.success && parsedMixin?.success) {
      const effectiveMode: ValidationMode = options?.mode ?? "lenient";
      let warnings = this.collectMixinWarnings(parsedMixin.data);
      let errors: ValidationError[] = [];

      if (effectiveMode === "strict" && warnings.length > 0) {
        const promotable = warnings.filter((w) => !w.nonBlocking);
        const retained = warnings.filter((w) => w.nonBlocking);
        errors = promotable.map((w) => this.warningToError(w));
        warnings = retained;
      }

      return { valid: errors.length === 0, errors, warnings, mode: effectiveMode };
    }

    const templateMode = parsed.success ? parsed.data.validation?.mode : undefined;
    const effectiveMode: ValidationMode = options?.mode ?? templateMode ?? "lenient";

    const schemaError =
      !parsed.success && parsedMixin !== undefined && !parsedMixin.success && this.looksLikeMixin(template)
        ? parsedMixin.error
        : !parsed.success
          ? parsed.error
          : undefined;
    let errors: ValidationError[] = schemaError
      ? this.convertZodErrors(schemaError)
      : [];
    let warnings: ValidationWarning[] = parsed.success
      ? this.collectWarnings(parsed.data)
      : [];

    if (effectiveMode === "strict" && warnings.length > 0) {
      const promotable = warnings.filter((w) => !w.nonBlocking);
      const retained = warnings.filter((w) => w.nonBlocking);
      errors = [...errors, ...promotable.map((w) => this.warningToError(w))];
      warnings = retained;
    }

    return { valid: errors.length === 0, errors, warnings, mode: effectiveMode };
  }

  private warningToError(warning: ValidationWarning): ValidationError {
    return {
      path: warning.path,
      message: warning.message,
      code: "STRICT_MODE_WARNING",
      suggestion: warning.suggestion,
    };
  }

  private collectWarnings(template: TaskTemplate): ValidationWarning[] {
    const warnings: ValidationWarning[] = [];
    const v = template.validation;
    const total = template.tasks.reduce(
      (sum, t) => sum + (t.estimationPercent ?? 0) * copyCount(t),
      0,
    );
    const hasStrictRule =
      v?.totalEstimationMustBe !== undefined ||
      v?.totalEstimationRange !== undefined;

    const normalize = template.estimation?.normalize ?? "auto";
    if (!hasStrictRule && total > 100 && normalize !== "always") {
      warnings.push({
        path: "tasks",
        message:
          normalize === "never"
            ? `Total estimation is ${total}% (exceeds 100%). With normalize: never, tasks are generated with these percentages as written.`
            : `Total estimation is ${total}% (exceeds 100%). This is valid when tasks span multiple roles. You will be prompted to normalise at generate time.`,
        nonBlocking: true,
      });
    }

    const duplicateIds = findDuplicateTaskIds(template.tasks);
    if (duplicateIds.length > 0) {
      warnings.push({
        path: "tasks",
        message: `Duplicate task ids: ${duplicateIds.map((id) => `"${id}"`).join(", ")}. Tasks merge by id during inheritance; duplicates in the same template will silently overwrite each other.`,
        suggestion: "Give each task a unique id, or remove the id from one of the duplicates.",
      });
    }

    this.validateTaskConditions(template, warnings);
    this.validateTaskDependencies(template, warnings);
    this.validateSavedQueryConflict(template, warnings);
    this.validateDeprecatedMinimumTaskPoints(template, warnings);
    this.validateDeprecatedFields(template, warnings);
    if (v?.taskEstimationRange && template.tasks.some(task => task.condition || task.estimationPercentCondition?.length)) {
      warnings.push({
        path: "validation.taskEstimationRange",
        message: "The per-task percentage range will be checked during preview and generation after Parent Work Item conditions and normalization resolve the active allocation.",
        nonBlocking: true,
      });
    }

    return warnings;
  }

  private validateDeprecatedMinimumTaskPoints(template: TaskTemplate, warnings: ValidationWarning[]): void {
    const estimation = template.estimation;
    if (estimation?.minimumTaskPoints === undefined) return;

    if (estimation.minimumTaskEstimate === undefined) {
      warnings.push({
        path: "estimation.minimumTaskPoints",
        message: "minimumTaskPoints is deprecated; the minimum applies in the Task's unit, which may not be points.",
        suggestion: `Rename it to minimumTaskEstimate: ${estimation.minimumTaskPoints}.`,
        code: FixableWarningCode.DEPRECATED_MINIMUM_TASK_POINTS,
        nonBlocking: true,
      });
      return;
    }

    warnings.push({
      path: "estimation.minimumTaskPoints",
      message: `Both minimumTaskEstimate and the deprecated minimumTaskPoints are set; minimumTaskEstimate (${estimation.minimumTaskEstimate}) is used and minimumTaskPoints (${estimation.minimumTaskPoints}) is ignored.`,
      suggestion: "Remove minimumTaskPoints.",
      code: FixableWarningCode.DUPLICATE_MINIMUM_TASK_ESTIMATE,
      nonBlocking: true,
    });
  }

  private validateDeprecatedFields(template: TaskTemplate, warnings: ValidationWarning[]): void {
    for (const field of DEPRECATED_TEMPLATE_FIELDS) {
      if (field.get(template) === undefined) continue;
      warnings.push(this.deprecatedFieldWarning(field.path, field.reason));
    }
    this.validateDeprecatedTaskFields(template, warnings);
  }

  private validateDeprecatedTaskFields(template: Pick<TaskTemplate, "tasks">, warnings: ValidationWarning[]): void {
    template.tasks.forEach((task, index) => {
      for (const field of DEPRECATED_TASK_FIELDS) {
        if (task[field.key] === undefined) continue;
        warnings.push(this.deprecatedFieldWarning(`tasks[${index}].${field.key}`, field.reason));
      }
      if (task.acceptanceCriteria !== undefined) {
        warnings.push({
          path: `tasks[${index}].acceptanceCriteria`,
          message: "acceptanceCriteria is deprecated and has no effect: acceptance criteria are never written to the generated task.",
          suggestion: "Move the criteria into the task's description, then remove acceptanceCriteria.",
          code: FixableWarningCode.DEPRECATED_ACCEPTANCE_CRITERIA,
          nonBlocking: true,
        });
      }
    });
  }

  private deprecatedFieldWarning(path: string, reason: string): ValidationWarning {
    const name = path.slice(path.lastIndexOf(".") + 1);
    return {
      path,
      message: `${name} is deprecated and has no effect: ${reason}.`,
      suggestion: `Remove ${name}.`,
      code: FixableWarningCode.DEPRECATED_FIELD,
      nonBlocking: true,
    };
  }

  private collectMixinWarnings(mixin: MixinTemplate): ValidationWarning[] {
    const warnings: ValidationWarning[] = [];
    this.validateTaskDependencies(mixin, warnings);
    this.validateDeprecatedTaskFields(mixin, warnings);
    return warnings;
  }

  /**
   * Whose errors to report when a file is neither a valid Template nor a valid Mixin: a Mixin's,
   * only when it has tasks and every root key is one a Mixin allows. Any Template-only key
   * (filter, extends, estimation, …) means the author is writing a Template.
   */
  private looksLikeMixin(template: unknown): boolean {
    if (typeof template !== "object" || template === null || Array.isArray(template)) return false;
    return "tasks" in template && Object.keys(template).every((key) => MIXIN_KEYS.has(key));
  }

  private validateTaskConditions(
    template: TaskTemplate,
    warnings: ValidationWarning[],
  ) {
    template.tasks.forEach((task, index) => {
      if (task.condition) {
        const customFieldRefs = extractCustomFieldRefs(task.condition);
        if (customFieldRefs.length > 0) {
          warnings.push({
            path: `tasks[${index}].condition`,
            message: `Condition references custom field(s) [${customFieldRefs.join(", ")}] on the Parent Work Item. Run validation with --profile <name> (or choose Online when prompted) to verify these fields exist in ADO.`,
          });
        }
      }
    });
  }

  private validateTaskDependencies(
    template: Pick<TaskTemplate, "tasks">,
    warnings: ValidationWarning[],
  ) {
    template.tasks.forEach((task, index) => {
      // Check if task has dependsOn but no id
      if (task.dependsOn && task.dependsOn.length > 0 && !task.id) {
        warnings.push({
          path: `tasks[${index}]`,
          message: `Task "${task.title}" has dependencies but no id field. Add an id to enable dependency linking.`,
          code: FixableWarningCode.MISSING_TASK_ID,
          suggestion: `Add an 'id' field to this task, e.g., 'id: "${this.generateIdFromTitle(task.title)}"'`,
        });
      }

      // Check if task is referenced by others but has no id
      if (!task.id) {
        const referencingTasks = template.tasks.filter((t) =>
          t.dependsOn?.includes(task.title),
        );
        if (referencingTasks.length > 0) {
          const taskNames = referencingTasks
            .map((t) => `"${t.title}"`)
            .join(", ");
          warnings.push({
            path: `tasks[${index}]`,
            message: `Task "${task.title}" is referenced by other tasks but has no id field.`,
            code: FixableWarningCode.MISSING_TASK_ID,
            suggestion: `Add 'id: "${this.generateIdFromTitle(task.title)}"' to this task. Referenced by: ${taskNames}`,
          });
        }
      }
    });
  }

  private validateSavedQueryConflict(
    template: TaskTemplate,
    warnings: ValidationWarning[],
  ) {
    const f = template.filter;
    if (!f.savedQuery) return;

    // workItemTypes is allowed alongside savedQuery: it declares which types the query returns,
    // so field lookups and Online Validation know which fields to check. It never filters results.
    const hasStructuredFields =
      f.states ||
      f.statesExclude ||
      f.statesWereEver ||
      f.tags?.include ||
      f.tags?.exclude ||
      f.areaPaths ||
      f.areaPathsUnder ||
      f.iterations ||
      f.iterationsUnder ||
      f.assignedTo ||
      f.changedAfter ||
      f.createdAfter ||
      f.priority;

    if (hasStructuredFields) {
      warnings.push({
        path: "filter.savedQuery",
        message:
          "savedQuery and structured filter fields are both set. Structured filter fields will be ignored; the saved query controls which items are returned.",
        code: FixableWarningCode.SAVED_QUERY_WITH_STRUCTURED_FILTER,
        suggestion:
          "Remove states, tags, area paths, etc. from the filter when using savedQuery. Keep workItemTypes: it declares which types the query returns.",
      });
    }
  }

  private generateIdFromTitle(title: string): string {
    return title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .substring(0, 30);
  }

  private convertZodErrors(zodError: ZodError): ValidationError[] {
    return zodError.issues.map((err) => {
      const code =
        err.code === "custom" && typeof err.params?.code === "string"
          ? err.params.code
          : err.code;

      return {
        path: err.path.join("."),
        message: err.message,
        code,
        suggestion: this.getSuggestionForError(err, code),
        ...(err.code === "unrecognized_keys" ? { unknownKeys: err.keys } : {}),
      };
    });
  }

  private getSuggestionForError(
    err: $ZodIssue,
    code: string,
  ): string | undefined {
    const domainSuggestion = this.handleDomainError(err, code);
    if (domainSuggestion) return domainSuggestion;

    // Fallback to Zod schema validation errors
    return this.handleZodError(err);
  }

  /**
   * Handles custom application errors based on error codes and regex patterns.
   */
  private handleDomainError(err: $ZodIssue, code: string): string | undefined {
    const params = err.code === "custom" ? err.params : undefined;
    const repeatHint = params?.hasRepeats ? " Each copy of a repeated task counts toward this total." : "";
    switch (code) {
      case "TASK_ESTIMATION_OUT_OF_RANGE":
        if (typeof params?.min !== "number" || typeof params.max !== "number") return undefined;
        return `Adjust the allocation so this task's final percentage after normalization is between ${params.min}% and ${params.max}%.`;

      case "INVALID_TASK_ESTIMATION_RANGE":
        return "Set validation.taskEstimationRange.min less than or equal to max.";

      case "INVALID_TOTAL_ESTIMATION":
        return this.withHint(repeatHint, this.handleNumericError(
          err.message,
          /is (\d+)%, but must be (\d+)%/,
          (current, required) => {
            const diff = required - current;
            return diff > 0
              ? `Add ${diff}% to existing tasks or create a new task with ${diff}% estimation.`
              : `Reduce task estimations by ${Math.abs(diff)}% to reach ${required}%.`;
          },
        ));

      case "INVALID_ESTIMATION_RANGE":
        return this.withHint(repeatHint, this.handleNumericError(
          err.message,
          /is (\d+)%, but must be between (\d+)% and (\d+)%/,
          (current, min, max) => {
            if (current < min)
              return `Increase task estimations by ${min - current}% to meet the minimum of ${min}%.`;
            return `Reduce task estimations by ${current - max}% to stay within the maximum of ${max}%.`;
          },
        ));

      case "TOO_FEW_TASKS": {
        if (typeof params?.count !== "number" || typeof params.limit !== "number") return undefined;
        const { count, limit } = params;
        return params.hasRepeats
          ? `Add ${limit - count} more task(s) or raise a repeat count to meet the minimum requirement of ${limit} tasks.`
          : `Add ${limit - count} more task(s) to meet the minimum requirement of ${limit} tasks.`;
      }

      case "TOO_MANY_TASKS": {
        if (typeof params?.count !== "number" || typeof params.limit !== "number") return undefined;
        const { count, limit } = params;
        return params.hasRepeats
          ? `Remove ${count - limit} task(s), lower a repeat count, or increase the maxTasks limit to ${count}.`
          : `Remove ${count - limit} task(s) or increase the maxTasks limit to ${count}.`;
      }

      case "INVALID_DEPENDENCY": {
        const match = err.message.match(/non-existent task ID: "([^"]+)"/);
        return match
          ? `Either add a task with id: "${match[1]}" or update the dependsOn field to reference an existing task ID.`
          : undefined;
      }

      case "CIRCULAR_DEPENDENCY": {
        const match = err.message.match(/Circular dependency detected: (.+)$/);
        if (match) {
          const cyclePath = match[1];
          return `Remove one of the dependencies in the cycle to break the loop: ${cyclePath}. Consider which task should logically come first.`;
        }
        return "Remove one of the dependencies in the cycle to break the circular reference.";
      }

      case "REPEAT_EXCEEDS_MAX":
        return "Lower the repeat count, or raise validation.maxRepeat if the template genuinely needs more copies.";

      case "REPEAT_WITH_DEPENDENCY":
        return "Remove dependsOn from the repeated task, or remove repeat and define each copy as its own task.";

      case "DEPENDS_ON_REPEATED_TASK": {
        const match = err.message.match(/depends on "([^"]+)"/);
        return match
          ? `Remove "${match[1]}" from dependsOn, or remove repeat from task "${match[1]}".`
          : "Remove the dependency on the repeated task, or remove its repeat.";
      }

      case "MISSING_REQUIRED_TASK": {
        const match = err.message.match(/title "([^"]+)"/);
        return match
          ? `Add a task with title "${match[1]}" to satisfy the required tasks constraint.`
          : "Add the missing required task to the template.";
      }

      default:
        return undefined;
    }
  }

  private withHint(hint: string, suggestion: string | undefined): string | undefined {
    return suggestion && `${suggestion}${hint}`;
  }

  /**
   * Helper to reduce boilerplate for errors involving numeric extraction.
   * It extracts numbers, validates them, and passes them to a formatter.
   */
  private handleNumericError(
    message: string,
    regex: RegExp,
    formatter: (...args: number[]) => string,
  ): string | undefined {
    const values = this.extractValues(message, regex);

    if (!values || values.length === 0) return undefined;

    return formatter(...values);
  }

  private handleZodError(err: $ZodIssue): string | undefined {
    if (err.code === "too_small") {
      if (err.path.includes("tasks"))
        return "Add at least one task to the template.";
      if (err.minimum === 1)
        return "This field cannot be empty. Please provide a value.";
      if (err.path.includes("estimationPercent"))
        return "Estimation percentage cannot be negative.";
    }
    if (err.code === "too_big" && err.path.includes("estimationPercent")) {
      return "A single task's estimation cannot exceed 100%. Split the work across multiple tasks if needed.";
    }
    if (err.code === "invalid_type") {
      if (err.expected === "string")
        return `Expected a text value but received ${String(err.input)}. Wrap the value in quotes.`;
      if (err.expected === "number")
        return `Expected a number but received ${String(err.input)}. Remove quotes from numeric values.`;
    }
    if (err.code === "invalid_format" && err.format === "email") {
      return 'Use a valid email address format (e.g., user@example.com) or the special value "@Me".';
    }
    return undefined;
  }

  /**
   * Helper to extract numeric values from a regex match safely.
   */
  private extractValues(message: string, pattern: RegExp): number[] {
    const match = message.match(pattern);
    if (!match) return [];
    return match.slice(1).map((val) => parseInt(val, 10));
  }

  /**
   * Validate and throw if invalid
   */
  validateOrThrow(template: unknown, options?: ValidationOptions): TaskTemplate {
    const result = this.validate(template, options);

    if (!result.valid) {
      const errorMessages = result.errors.map((e) => `${e.path}: ${e.message}`);
      const suggestions = result.errors
        .map((e) => e.suggestion)
        .filter((s): s is string => s !== undefined);

      throw new TemplateValidationError(
        "Template validation failed",
        errorMessages,
        suggestions.length > 0 ? suggestions : undefined,
      );
    }

    return template as TaskTemplate;
  }

  formatResult(result: ValidationResult): string {
    const lines: string[] = [];
    const modeLabel = result.mode === "strict" ? "[Strict Mode]" : "[Lenient Mode]";

    if (result.valid) {
      lines.push(`Template is valid! ${modeLabel}`);
    } else {
      lines.push(`Template validation failed: ${modeLabel}`);
      lines.push("");
    }

    if (result.errors.length > 0) {
      lines.push("Errors:");
      result.errors.forEach((err) => {
        lines.push(` - ${err.path}: ${err.message}`);
        if (err.suggestion) {
          lines.push(`   💡 ${err.suggestion}`);
        }
      });
      lines.push("");
    }

    if (result.warnings.length > 0) {
      lines.push("Warnings:");
      result.warnings.forEach((warn) => {
        lines.push(`${warn.path}: ${warn.message}`);
        if (warn.suggestion) {
          lines.push(`   💡 ${warn.suggestion}`);
        }
      });
    }

    return lines.join("\n");
  }
}
