import { describe, expect, test } from "bun:test";
import type { ADoFieldSchema } from "@sppg2001/atomize-core/platforms/interfaces/field-schema.interface";
import { shouldOfferParentValueInterpolation } from "@/cli/commands/template/custom-fields-wizard";

describe("shouldOfferParentValueInterpolation", () => {
  function makeSchema(referenceName: string): ADoFieldSchema {
    return {
      referenceName,
      name: referenceName,
      type: "string",
      isCustom: true,
      isReadOnly: false,
      isMultiline: false,
      isPicklist: false,
    };
  }

  test("returns true when the same field exists on the Parent Work Item", () => {
    expect(
      shouldOfferParentValueInterpolation("Custom.ClientTier", [
        makeSchema("Custom.ClientTier"),
      ]),
    ).toBe(true);
  });

  test("returns true for picklist fields too because interpolation is schema-based", () => {
    expect(
      shouldOfferParentValueInterpolation("Custom.TierRank", [
        {
          ...makeSchema("Custom.TierRank"),
          type: "integer",
          isPicklist: true,
          allowedValues: ["1", "2", "3"],
        },
      ]),
    ).toBe(true);
  });

  test("returns false when the Parent Work Item does not expose the field", () => {
    expect(
      shouldOfferParentValueInterpolation("Custom.ClientTier", [
        makeSchema("Custom.ReleaseVersion"),
      ]),
    ).toBe(false);
  });
});
