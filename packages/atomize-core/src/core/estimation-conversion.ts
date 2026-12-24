import type { ParentEstimate } from "../platforms/interfaces/work-item.interface";
import { type EstimationConfig, type EstimationConversion, lookupTableEstimate } from "../templates/schema";
import { numericParentEstimate } from "./estimation-field-mapping";

export type ParentEstimateConversion =
  | { kind: "resolved"; total: number }
  | { kind: "unresolvable"; reason: string };

/**
 * Converts a raw Parent Estimate into a total in the Task's unit. With no conversion
 * the estimate is used one-to-one, which only works for numeric estimates.
 */
export function convertParentEstimate(
  raw: ParentEstimate | undefined,
  conversion?: EstimationConversion,
): ParentEstimateConversion {
  if (raw === undefined) {
    return { kind: "unresolvable", reason: "Parent Work Item has no estimate" };
  }

  if (conversion?.table) {
    const total = lookupTableEstimate(raw, conversion.table, conversion.multipliers);
    if (total === undefined) {
      const suffix = conversion.multipliers ? " and is not a multiple of a table key" : "";
      return { kind: "unresolvable", reason: `Parent Estimate "${String(raw).trim()}" is not in the conversion table${suffix}` };
    }
    return { kind: "resolved", total: roundAwayFloatNoise(total) };
  }

  const numeric = numericParentEstimate(raw);
  if (numeric === undefined) {
    return {
      kind: "unresolvable",
      reason: `Parent Estimate "${raw}" is not numeric and the Template declares no conversion for it`,
    };
  }

  const factor = conversion?.factor ?? 1;
  return { kind: "resolved", total: roundAwayFloatNoise(numeric * factor) };
}

function roundAwayFloatNoise(value: number): number {
  return Math.round(value * 1e9) / 1e9;
}

export type ParentEstimateResolution =
  | { kind: "resolved"; total: number; fallbackReason?: string }
  | { kind: "blank"; reason: string }
  | { kind: "skip"; reason: string };

/**
 * Converts the Parent Estimate and applies the Template's `ifParentHasNoEstimation` policy
 * when it cannot be converted. An Unresolvable Parent Estimate is never turned into zero.
 */
export function resolveParentEstimate(
  raw: ParentEstimate | undefined,
  config?: Pick<EstimationConfig, "conversion" | "ifParentHasNoEstimation" | "defaultParentEstimation">,
): ParentEstimateResolution {
  const converted = convertParentEstimate(raw, config?.conversion);
  if (converted.kind === "resolved") return converted;

  switch (config?.ifParentHasNoEstimation ?? "warn") {
    case "skip":
      return { kind: "skip", reason: converted.reason };
    case "use-default": {
      if (config?.defaultParentEstimation === undefined) {
        return {
          kind: "blank",
          reason: `${converted.reason}, and no defaultParentEstimation is set`,
        };
      }
      const fallback = convertParentEstimate(config.defaultParentEstimation, config.conversion);
      if (fallback.kind === "resolved") {
        return { kind: "resolved", total: fallback.total, fallbackReason: converted.reason };
      }
      return { kind: "blank", reason: `${converted.reason}, and the default Parent Estimate is unusable: ${fallback.reason}` };
    }
    default:
      return { kind: "blank", reason: converted.reason };
  }
}
