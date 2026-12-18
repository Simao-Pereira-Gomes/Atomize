/** Drops any trailing `/` from a URL without a regex (a `/\/+$/` scan is quadratic on a long run of slashes). */
export function trimTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 47) end--;
  return value.slice(0, end);
}

/** A Work Item's web page in Azure DevOps, built from the organization, project and id. */
export function workItemEditUrl(organizationUrl: string, project: string, id: string | number): string {
  return `${trimTrailingSlashes(organizationUrl)}/${encodeURIComponent(project)}/_workitems/edit/${encodeURIComponent(String(id))}`;
}
