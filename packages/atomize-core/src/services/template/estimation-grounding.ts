import { type EstimationFieldRules, isEstimateSourceField, sortEstimateFields } from "@sppg2001/atomize-schema";
import type { EstimationDefaults } from "../../platforms/interfaces/estimation-defaults.interface";
import type { ADoFieldSchema } from "../../platforms/interfaces/field-schema.interface";

export interface EstimationGrounding {
  /** The platform's default Estimation Field Mapping, so a draft only overrides what differs. */
  defaults: {
    parentEstimateFields: string[];
    taskWorkItemType: string;
    taskEstimateFields: string[];
    unitLabel?: string;
    nonEstimateFields?: string[];
  };
  /** Per Parent type, the fields that could supply a Parent Estimate, with picklist values. */
  parentEstimateFieldsByWorkItemType: Record<string, Array<Pick<ADoFieldSchema, "referenceName" | "name" | "type" | "isPicklist" | "allowedValues">>>;
}

export { isEstimateTargetField, sortEstimateFields } from "@sppg2001/atomize-schema";

/** Whether a Parent field could supply a Parent Estimate; see the shared rule in atomize-schema. */
export function isEstimateCapableField(field: ADoFieldSchema, rules: EstimationFieldRules): boolean {
  return isEstimateSourceField(field, rules);
}

/**
 * Curates the metadata an AI draft needs to configure estimation: the platform defaults and
 * the fields that can carry a Parent Estimate (the default chain, plus writable custom numeric
 * or picklist fields such as a t-shirt size). Metadata only, never credentials (ADR 0045).
 */
export function buildEstimationGrounding(
  defaults: EstimationDefaults,
  fieldsByWorkItemType: Record<string, ADoFieldSchema[]>,
): EstimationGrounding {
  const isEstimateCapable = (field: ADoFieldSchema) => isEstimateCapableField(field, defaults);

  const parentEntries: Array<[string, EstimationGrounding["parentEstimateFieldsByWorkItemType"][string]]> = [];
  for (const [type, fields] of Object.entries(fieldsByWorkItemType)) {
    if (type === defaults.taskWorkItemType) continue;
    const capable = sortEstimateFields(fields.filter(isEstimateCapable)).map(({ referenceName, name, type: fieldType, isPicklist, allowedValues }) => ({
      referenceName,
      name,
      type: fieldType,
      isPicklist,
      ...(allowedValues ? { allowedValues } : {}),
    }));
    if (capable.length > 0) parentEntries.push([type, capable]);
  }

  return {
    defaults: {
      parentEstimateFields: [...defaults.parentEstimateFields],
      taskWorkItemType: defaults.taskWorkItemType,
      taskEstimateFields: [...defaults.taskEstimateFields],
      ...(defaults.unitLabel ? { unitLabel: defaults.unitLabel } : {}),
      ...(defaults.nonEstimateFields?.length ? { nonEstimateFields: [...defaults.nonEstimateFields] } : {}),
    },
    parentEstimateFieldsByWorkItemType: Object.fromEntries(parentEntries),
  };
}
