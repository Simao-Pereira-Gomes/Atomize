import { describe, expect, test } from "bun:test";
import { trimTrailingSlashes, workItemEditUrl } from "@sppg2001/atomize-core/utils/url";

describe("trimTrailingSlashes", () => {
  test("removes any number of trailing slashes and nothing else", () => {
    expect(trimTrailingSlashes("https://dev.azure.com/org///")).toBe("https://dev.azure.com/org");
    expect(trimTrailingSlashes("https://dev.azure.com/org")).toBe("https://dev.azure.com/org");
    expect(trimTrailingSlashes("/a/b/")).toBe("/a/b");
  });

  test("a very long run of slashes is handled quickly", () => {
    const started = performance.now();
    trimTrailingSlashes(`a${"/".repeat(100_000)}b`);
    expect(performance.now() - started).toBeLessThan(50);
  });
});

describe("workItemEditUrl", () => {
  test("encodes the project and the id and ignores trailing slashes on the organization", () => {
    expect(workItemEditUrl("https://dev.azure.com/org/", "My Project", "42")).toBe("https://dev.azure.com/org/My%20Project/_workitems/edit/42");
    expect(workItemEditUrl("https://dev.azure.com/org", "P", "a/b")).toBe("https://dev.azure.com/org/P/_workitems/edit/a%2Fb");
  });
});
