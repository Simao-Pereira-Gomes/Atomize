import type { WorkItem } from "../platforms/interfaces/work-item.interface";

/**
 * Interpolates template strings against the Parent Work Item.
 *
 * Supported syntax:
 *   ${parent.title}         — Parent Work Item title
 *   ${parent.id}            — Parent Work Item ID
 *   ${parent.description}   — Parent Work Item description
 *   {{ parent.customFields['Custom.FieldName'] }}  — custom field value
 *
 * `story` is accepted in place of `parent` for good (ADR-0082): installed Templates and Linked
 * Catalogs hold it as literal text, and nothing validates variable names.
 *
 * Missing customFields values resolve to an empty string.
 */
export function interpolateValue(
  template: string,
  parent: WorkItem,
  onMissing?: (referenceName: string) => void,
): string {
  return template
    .replace(/\${(?:parent|story)\.title}/g, parent.title)
    .replace(/\${(?:parent|story)\.id}/g, parent.id)
    .replace(/\${(?:parent|story)\.description}/g, parent.description ?? "")
    .replace(
      /\{\{\s*(?:parent|story)\.customFields\['([^']+)'\]\s*\}\}/g,
      (_match, referenceName: string) => {
        if (!parent.customFields || !(referenceName in parent.customFields)) {
          onMissing?.(referenceName);
          return "";
        }
        const value = parent.customFields[referenceName];
        if (value === undefined || value === null) return "";
        return String(value);
      },
    );
}
