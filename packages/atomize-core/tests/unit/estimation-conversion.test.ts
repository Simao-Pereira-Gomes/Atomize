import { describe, expect, test } from "bun:test";
import { convertParentEstimate, resolveParentEstimate } from "@sppg2001/atomize-core/core/estimation-conversion";

describe("convertParentEstimate", () => {
  test("uses a numeric Parent Estimate one-to-one when there is no conversion", () => {
    expect(convertParentEstimate(5)).toEqual({ kind: "resolved", total: 5 });
  });

  test("accepts numeric strings", () => {
    expect(convertParentEstimate("8")).toEqual({ kind: "resolved", total: 8 });
  });

  test("multiplies by the factor", () => {
    expect(convertParentEstimate(5, { factor: 4 })).toEqual({ kind: "resolved", total: 20 });
  });

  test("supports fractional factors without floating-point noise", () => {
    expect(convertParentEstimate(5, { factor: 0.1 })).toEqual({ kind: "resolved", total: 0.5 });
  });

  test("a zero Parent Estimate converts to zero", () => {
    expect(convertParentEstimate(0, { factor: 4 })).toEqual({ kind: "resolved", total: 0 });
  });

  test("a missing Parent Estimate is unresolvable", () => {
    const result = convertParentEstimate(undefined, { factor: 4 });
    expect(result.kind).toBe("unresolvable");
  });

  test("a non-numeric Parent Estimate is unresolvable without a conversion that covers it", () => {
    const withoutConversion = convertParentEstimate("L");
    const withFactor = convertParentEstimate("L", { factor: 4 });
    expect(withoutConversion.kind).toBe("unresolvable");
    expect(withFactor.kind).toBe("unresolvable");
    if (withoutConversion.kind === "unresolvable") expect(withoutConversion.reason).toContain('"L"');
  });
});

describe("convertParentEstimate with a table", () => {
  const tShirt = { table: { XS: 1, S: 2, M: 4, L: 5, XL: 13 } };

  test("looks up categories exactly", () => {
    expect(convertParentEstimate("L", tShirt)).toEqual({ kind: "resolved", total: 5 });
    expect(convertParentEstimate("l", tShirt).kind).toBe("unresolvable");
  });

  test("matches numeric Parent Estimates against numeric keys, for scales that aren't linear", () => {
    const fibonacci = { table: { 1: 2, 2: 4, 3: 8, 5: 16 } };
    expect(convertParentEstimate(5, fibonacci)).toEqual({ kind: "resolved", total: 16 });
    expect(convertParentEstimate(4, fibonacci).kind).toBe("unresolvable");
  });

  test("a value missing from the table is unresolvable and named in the reason", () => {
    const result = convertParentEstimate("XXL", tShirt);
    expect(result).toEqual({ kind: "unresolvable", reason: 'Parent Estimate "XXL" is not in the conversion table' });
  });

  test("compound values are matched literally, never parsed", () => {
    expect(convertParentEstimate("0.32L", { table: { "0.32L": 1.6 } })).toEqual({ kind: "resolved", total: 1.6 });
    expect(convertParentEstimate("0.5L", { table: { "0.32L": 1.6, L: 5 } }).kind).toBe("unresolvable");
  });

  test("use-default converts a category default through the table", () => {
    const result = resolveParentEstimate(undefined, {
      ifParentHasNoEstimation: "use-default",
      defaultParentEstimation: "M",
      conversion: tShirt,
    });
    expect(result).toEqual({ kind: "resolved", total: 4, fallbackReason: "Parent Work Item has no estimate" });
  });
});

describe("convertParentEstimate with multipliers", () => {
  const sizes = { table: { S: 2, M: 4, L: 5, XL: 5, "2XL": 8, "0.32L": 1.6 }, multipliers: true };

  test("multiplies the number in front of a table key", () => {
    expect(convertParentEstimate("0.3XL", sizes)).toEqual({ kind: "resolved", total: 1.5 });
    expect(convertParentEstimate("0.3 XL", sizes)).toEqual({ kind: "resolved", total: 1.5 });
    expect(convertParentEstimate("2L", sizes)).toEqual({ kind: "resolved", total: 10 });
    expect(convertParentEstimate(".5M", sizes)).toEqual({ kind: "resolved", total: 2 });
  });

  test("an exact key wins over parsing", () => {
    expect(convertParentEstimate("0.32L", sizes)).toEqual({ kind: "resolved", total: 1.6 });
    expect(convertParentEstimate("2XL", sizes)).toEqual({ kind: "resolved", total: 8 });
  });

  test("prefers the longest matching key", () => {
    expect(convertParentEstimate("0.5 2XL", sizes)).toEqual({ kind: "resolved", total: 4 });
  });

  test("an unknown key or malformed value stays unresolvable", () => {
    for (const value of ["0.3XXL", "XL*0.3", "0,3XL", "-1L", "L0.3", "0.3"]) {
      expect(convertParentEstimate(value, sizes).kind).toBe("unresolvable");
    }
  });

  test("the reason mentions multiples when multipliers are on", () => {
    const result = convertParentEstimate("0.3XXL", sizes);
    if (result.kind === "unresolvable") expect(result.reason).toContain("not a multiple of a table key");
  });

  test("without multipliers a multiplier value is unresolvable", () => {
    expect(convertParentEstimate("0.3XL", { table: { XL: 5 } }).kind).toBe("unresolvable");
  });

  test("use-default accepts a multiplier default", () => {
    const result = resolveParentEstimate(undefined, {
      ifParentHasNoEstimation: "use-default",
      defaultParentEstimation: "0.5L",
      conversion: sizes,
    });
    expect(result).toMatchObject({ kind: "resolved", total: 2.5 });
  });
});

describe("resolveParentEstimate", () => {
  test("a resolvable Parent Estimate is converted regardless of policy", () => {
    expect(resolveParentEstimate(5, { conversion: { factor: 2 }, ifParentHasNoEstimation: "skip" })).toEqual({
      kind: "resolved",
      total: 10,
    });
  });

  test("warn is the default and leaves Task Estimates blank", () => {
    expect(resolveParentEstimate(undefined).kind).toBe("blank");
    expect(resolveParentEstimate(undefined, { ifParentHasNoEstimation: "warn" }).kind).toBe("blank");
  });

  test("skip skips the Parent Work Item and carries the reason", () => {
    const result = resolveParentEstimate(undefined, { ifParentHasNoEstimation: "skip" });
    expect(result).toEqual({ kind: "skip", reason: "Parent Work Item has no estimate" });
  });

  test("use-default converts defaultParentEstimation through the same conversion", () => {
    const result = resolveParentEstimate(undefined, {
      ifParentHasNoEstimation: "use-default",
      defaultParentEstimation: 3,
      conversion: { factor: 4 },
    });
    expect(result).toEqual({ kind: "resolved", total: 12, fallbackReason: "Parent Work Item has no estimate" });
  });

  test("use-default with no defaultParentEstimation falls back to blank estimates", () => {
    const result = resolveParentEstimate(undefined, { ifParentHasNoEstimation: "use-default" });
    expect(result.kind).toBe("blank");
    if (result.kind === "blank") expect(result.reason).toContain("no defaultParentEstimation");
  });

  test("a non-numeric Parent Estimate is handled by the policy too", () => {
    expect(resolveParentEstimate("L", { ifParentHasNoEstimation: "skip" }).kind).toBe("skip");
  });
});
