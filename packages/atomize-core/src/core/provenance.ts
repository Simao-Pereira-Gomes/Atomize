import { randomBytes } from "node:crypto";

/**
 * Provenance of a generated Task: which Template (and Revision) and which Generation Run made it,
 * written into the comment of the Task's parent link (ADR-0075). A hint for finding and grouping
 * Tasks, never proof that Atomize made them.
 */

/** The marker format token written today; older tokens stay readable when the format changes. */
export const PROVENANCE_FORMAT = 1;

/** Where a Generation Run's Template came from: a Catalog ref, or a file (recorded by name). */
export type ProvenanceTemplate = { kind: "catalog"; ref: string } | { kind: "file"; name: string };

export interface Provenance {
  template: ProvenanceTemplate;
  /** The Template's own Revision, when it has one. */
  revision?: string;
  runId: string;
}

export interface ParsedProvenance extends Provenance {
  format: number;
}

const CATALOG_PREFIX = "template:";

/** What a Generation Run is told about its Template's origin; a file is recorded by the Template's name. */
export type TemplateSource = { kind: "catalog"; ref: string } | { kind: "file" };

/** The origin of a Template named by `source`, as a surface was given it: a `template:` Catalog ref, or anything else (a path, a URL) as a file. */
export function templateSourceOf(source: string): TemplateSource {
  return source.startsWith(CATALOG_PREFIX) ? { kind: "catalog", ref: source.slice(CATALOG_PREFIX.length) } : { kind: "file" };
}

/** The Template a run records on its Tasks: its Catalog ref, or the Template's name when it came from a file. */
export function provenanceTemplateOf(source: TemplateSource | undefined, templateName: string): ProvenanceTemplate {
  return source?.kind === "catalog" ? { kind: "catalog", ref: source.ref } : { kind: "file", name: templateName };
}

const SEPARATOR = " · ";
const PREFIX = "Atomize ";

/** A short random id for one Generation Run (never made for a dry run). */
export function newRunId(): string {
  return randomBytes(4).toString("hex");
}

/** Keeps a free-text value from breaking the marker's separators or spanning lines. */
function sanitizeMarkerField(value: string): string {
  return value.replace(/·/g, " ").replace(/\s+/g, " ").trim();
}

export function formatProvenanceMarker(provenance: Provenance): string {
  const { template, revision, runId } = provenance;
  const templatePart = template.kind === "catalog" ? `${CATALOG_PREFIX}${sanitizeMarkerField(template.ref.replace(CATALOG_PREFIX, ""))}` : `file-template:${sanitizeMarkerField(template.name)}`;
  const parts = [`${PREFIX}${PROVENANCE_FORMAT}`, templatePart];
  if (revision !== undefined && sanitizeMarkerField(revision) !== "") parts.push(`rev ${sanitizeMarkerField(revision)}`);
  parts.push(`run ${runId}`);
  return parts.join(SEPARATOR);
}

/**
 * Reads a parent-link comment. Anything it can't read (an unknown format token, another comment such
 * as the old "Parent link", a missing field) means "no provenance": it returns undefined, never throws.
 */
export function parseProvenanceMarker(comment: string | undefined): ParsedProvenance | undefined {
  if (!comment?.startsWith(PREFIX)) return undefined;
  const [head, ...fields] = comment.split(SEPARATOR);
  if (head !== `${PREFIX}${PROVENANCE_FORMAT}`) return undefined;

  let template: ProvenanceTemplate | undefined;
  let revision: string | undefined;
  let runId: string | undefined;
  for (const field of fields) {
    if (field.startsWith("template:")) template = { kind: "catalog", ref: field.slice("template:".length) };
    else if (field.startsWith("file-template:")) template = { kind: "file", name: field.slice("file-template:".length) };
    else if (field.startsWith("rev ")) revision = field.slice("rev ".length);
    else if (field.startsWith("run ")) runId = field.slice("run ".length);
  }
  if (!template || !runId) return undefined;
  return { format: PROVENANCE_FORMAT, template, ...(revision ? { revision } : {}), runId };
}
