/**
 * The Parent IDs named by `--parent`: every value split on commas and whitespace, so `39,67,68` and
 * `39 67 68` mean the same, repeated IDs dropped. With `numeric` (the default, as on Azure DevOps)
 * every ID must be a whole positive number; otherwise the error names each one that isn't.
 */
export function parseParentIds(
  values: string[],
  { numeric = true }: { numeric?: boolean } = {},
): { ids: string[] } | { error: string } {
  const tokens = values.flatMap((value) => value.split(/[\s,]+/)).filter((token) => token !== "");
  if (numeric) {
    const invalid = [...new Set(tokens.filter((token) => !/^[1-9]\d*$/.test(token)))];
    if (invalid.length > 0) {
      return {
        error: `--parent takes whole positive Parent IDs separated by commas or spaces; not valid: ${invalid.map((token) => `"${token}"`).join(", ")}`,
      };
    }
  }
  return { ids: [...new Set(tokens)] };
}
