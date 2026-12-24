import type { GenerationPlatform } from "../platforms/interfaces/platform-capabilities";
import type { WorkItem } from "../platforms/interfaces/work-item.interface";
import { type ParsedProvenance, parseProvenanceMarker, type ProvenanceTemplate, type TemplateSource } from "./provenance";

/** The Template a Resume should use, read from the provenance markers on the named Parent Work Items' Tasks (ADR-0075). */
export type RecordedTemplate =
  | { ok: true; ref: string }
  /** `fileTemplateName` is set when the Tasks record a Template file by name: the caller may offer a file to resume with, but never picks one itself. */
  | { ok: false; message: string; fileTemplateName?: string };

const CATALOG_PREFIX = "template:";

/** The markers on a Parent's child Tasks; anything without a readable marker is hand-made and not listed. */
export function recordedProvenanceOf(parent: WorkItem): ParsedProvenance[] {
  return (parent.children ?? []).flatMap((child) => {
    const parsed = parseProvenanceMarker(child.parentLinkComment);
    return parsed ? [parsed] : [];
  });
}

const sameTemplate = (a: ProvenanceTemplate, b: ProvenanceTemplate): boolean =>
  a.kind === "catalog" ? b.kind === "catalog" && a.ref === b.ref : b.kind === "file" && a.name === b.name;

const describeTemplate = (t: ProvenanceTemplate): string => (t.kind === "catalog" ? `${CATALOG_PREFIX}${t.ref}` : `file "${t.name}"`);

/**
 * The Catalog Template recorded on `Parent Work Items`' Tasks, when every Parent Work Item records the same one. Refuses
 * (with a message to show the user) on mixed Templates, a file-based Template, a Template that
 * `canResolve` says no longer resolves, or a Parent Work Item with no marker at all.
 */
export async function recordedTemplateOf(parents: WorkItem[], canResolve?: (ref: string) => Promise<boolean>): Promise<RecordedTemplate> {
  const recorded: ProvenanceTemplate[] = [];
  for (const parent of parents) {
    const markers = recordedProvenanceOf(parent);
    if (markers.length === 0) {
      return { ok: false, message: `${parent.id} records no Template on its Tasks (hand-made or made before Atomize recorded one). Name the Template to resume it.` };
    }
    for (const { template } of markers) if (!recorded.some((r) => sameTemplate(r, template))) recorded.push(template);
  }
  const [first, ...rest] = recorded;
  if (!first) return { ok: false, message: "The named Parent Work Items record no Template. Name the Template to resume them." };
  if (rest.length > 0) {
    return { ok: false, message: `The named Parent Work Items record different Templates (${recorded.map(describeTemplate).join(", ")}). Name the Template to resume them.` };
  }
  if (first.kind === "file") {
    return {
      ok: false,
      message: `The Tasks were made from a Template file ("${first.name}"), and Atomize won't guess which file. Name the Template to resume.`,
      fileTemplateName: first.name,
    };
  }
  if (canResolve && !(await canResolve(first.ref))) {
    return { ok: false, message: `The recorded Template ${CATALOG_PREFIX}${first.ref} no longer resolves. Name the Template to resume.` };
  }
  return { ok: true, ref: `${CATALOG_PREFIX}${first.ref}` };
}

/** Reads the named Parent Work Items' Tasks from `platform` and resolves the Template they record. */
export async function resolveRecordedTemplate(
  platform: GenerationPlatform,
  parentIds: string[],
  options: { canResolve?: (ref: string) => Promise<boolean> } = {},
): Promise<RecordedTemplate> {
  const taskType = platform.getEstimationDefaults?.()?.taskWorkItemType;
  const parents = await platform.queryWorkItems({ workItemIds: parentIds, includeTaskChildren: true, ...(taskType ? { taskWorkItemTypes: [taskType] } : {}) });
  if (parents.length === 0) return { ok: false, message: `No Parent Work Items found for ${parentIds.join(", ")}.` };
  return await recordedTemplateOf(parents, options.canResolve);
}

/** A warning for each Parent Work Item whose Tasks record a Template other than the one this Resume was given. */
export function differingTemplateWarnings(parents: WorkItem[], named: TemplateSource, namedTemplateName: string): string[] {
  const namedTemplate: ProvenanceTemplate = named.kind === "catalog" ? { kind: "catalog", ref: named.ref } : { kind: "file", name: namedTemplateName };
  return parents.flatMap((parent) => {
    const differing = recordedProvenanceOf(parent)
      .map((m) => m.template)
      .filter((t, i, all) => !sameTemplate(t, namedTemplate) && all.findIndex((o) => sameTemplate(o, t)) === i);
    if (differing.length === 0) return [];
    return [`${parent.id}: its Tasks record ${differing.map(describeTemplate).join(", ")}, but this Resume uses ${describeTemplate(namedTemplate)}`];
  });
}
