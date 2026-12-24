import type { EstimationDefaults } from "../platforms/interfaces/estimation-defaults.interface";
import type { ParentEstimate, WorkItem } from "../platforms/interfaces/work-item.interface";

/** Template-level overrides of a platform's default Estimation Field Mapping. */
export interface EstimationFieldOverrides {
  source?: string;
  taskType?: string;
  targetFields?: readonly string[];
}

export type ParentEstimateSource =
  | { kind: "default"; fields: readonly string[] }
  | { kind: "override"; field: string };

export type TaskEstimateTarget =
  | { kind: "default"; fields: readonly string[] }
  | { kind: "override"; fields: readonly string[] };

export interface EstimationFieldMapping {
  parentSource: ParentEstimateSource;
  taskWorkItemType: string;
  taskTarget: TaskEstimateTarget;
  /** The Task field holding the planned estimate: the adapter's, or the Template's first target field. */
  plannedEstimateField: string;
  /** Present only when the Task Estimate goes to the adapter's default fields, whose unit it knows. */
  unitLabel?: string;
}

export function resolveEstimationFieldMapping(
  defaults: EstimationDefaults,
  overrides: EstimationFieldOverrides = {},
): EstimationFieldMapping {
  const parentSource: ParentEstimateSource = overrides.source
    ? { kind: "override", field: overrides.source }
    : { kind: "default", fields: defaults.parentEstimateFields };

  const taskTarget: TaskEstimateTarget = overrides.targetFields?.length
    ? { kind: "override", fields: [...overrides.targetFields] }
    : { kind: "default", fields: defaults.taskEstimateFields };

  return {
    parentSource,
    taskWorkItemType: overrides.taskType ?? defaults.taskWorkItemType,
    taskTarget,
    plannedEstimateField: taskTarget.kind === "override" ? (taskTarget.fields[0] as string) : defaults.plannedEstimateField,
    unitLabel: taskTarget.kind === "default" ? defaults.unitLabel : undefined,
  };
}

/**
 * Reads the raw Parent Estimate. Default sources rely on the adapter having already
 * applied its own fallback chain to `parent.estimation`; an override is one field with
 * no fallback, so a blank override never borrows a value in a different unit.
 */
export function readParentEstimate(
  parent: WorkItem,
  source: ParentEstimateSource,
): ParentEstimate | undefined {
  const value =
    source.kind === "default" ? parent.estimation : parent.customFields?.[source.field];
  return isParentEstimate(value) ? value : undefined;
}

/** Numeric value of a Parent Estimate, or undefined when it is missing or non-numeric. */
export function numericParentEstimate(value: ParentEstimate | undefined): number | undefined {
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

function isParentEstimate(value: unknown): value is ParentEstimate {
  return (typeof value === "number" && Number.isFinite(value)) ||
    (typeof value === "string" && value.trim() !== "");
}
