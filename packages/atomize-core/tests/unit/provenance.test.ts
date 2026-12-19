import { describe, expect, test } from "bun:test";
import { formatProvenanceMarker, newRunId, parseProvenanceMarker, templateSourceOf } from "@sppg2001/atomize-core/core/provenance";

describe("provenance marker", () => {
  test("a Catalog Template with a Revision reads back as written", () => {
    const comment = formatProvenanceMarker({ template: { kind: "catalog", ref: "backend-api" }, revision: "1.2", runId: "7f3a9c1e" });
    expect(comment).toBe("Atomize 1 · template:backend-api · rev 1.2 · run 7f3a9c1e");
    expect(parseProvenanceMarker(comment)).toEqual({
      format: 1,
      template: { kind: "catalog", ref: "backend-api" },
      revision: "1.2",
      runId: "7f3a9c1e",
    });
  });

  test("a file Template is recorded by name and marked as file-based", () => {
    const comment = formatProvenanceMarker({ template: { kind: "file", name: "My Template" }, runId: "ab12cd34" });
    expect(comment).toBe("Atomize 1 · file-template:My Template · run ab12cd34");
    expect(parseProvenanceMarker(comment)).toEqual({ format: 1, template: { kind: "file", name: "My Template" }, runId: "ab12cd34" });
  });

  test("a missing Revision is not an error", () => {
    expect(parseProvenanceMarker("Atomize 1 · template:x · run ab12cd34")?.revision).toBeUndefined();
  });

  test("a separator inside a name cannot break the marker", () => {
    const comment = formatProvenanceMarker({ template: { kind: "file", name: "a · b\nc" }, runId: "ab12cd34" });
    expect(parseProvenanceMarker(comment)?.runId).toBe("ab12cd34");
  });

  test.each([
    ["an unknown format token", "Atomize 2 · template:x · run ab12cd34"],
    ["the old constant comment", "Parent link"],
    ["a comment of someone else's", "see the design doc"],
    ["an empty comment", ""],
    ["a marker without a run id", "Atomize 1 · template:x"],
    ["a marker without a Template", "Atomize 1 · run ab12cd34"],
  ])("%s means no provenance", (_name, comment) => {
    expect(parseProvenanceMarker(comment)).toBeUndefined();
  });

  test("undefined means no provenance", () => {
    expect(parseProvenanceMarker(undefined)).toBeUndefined();
  });

  test("run ids are short, random and distinct", () => {
    const ids = new Set(Array.from({ length: 50 }, newRunId));
    expect(ids.size).toBe(50);
    for (const id of ids) expect(id).toMatch(/^[0-9a-f]{8}$/);
  });
});

describe("templateSourceOf", () => {
  test("a template: Catalog ref is recorded by its bare name", () => {
    expect(templateSourceOf("template:backend-api")).toEqual({ kind: "catalog", ref: "backend-api" });
  });

  test.each(["./t.yaml", "/abs/t.yaml", "t.yaml", "https://example.com/t.yaml"])("%s is file-based", (source) => {
    expect(templateSourceOf(source)).toEqual({ kind: "file" });
  });
});

describe("a Catalog Template run", () => {
  test("its marker has no doubled template: prefix", () => {
    const comment = formatProvenanceMarker({ template: { kind: "catalog", ref: "template:backend-api" }, runId: "ab12cd34" });
    expect(comment).toBe("Atomize 1 · template:backend-api · run ab12cd34");
  });

  test("a long run of whitespace in a name is cleaned in linear time", () => {
    const name = `a${" ".repeat(100_000)}b`;
    const started = performance.now();
    const comment = formatProvenanceMarker({ template: { kind: "file", name }, runId: "ab12cd34" });
    expect(performance.now() - started).toBeLessThan(50);
    expect(comment).toBe("Atomize 1 · file-template:a b · run ab12cd34");
  });
});
