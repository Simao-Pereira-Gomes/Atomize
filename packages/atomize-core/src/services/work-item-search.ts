import { hasWorkItemSearch } from "../platforms/capabilities";
import type { IPlatformAdapter } from "../platforms/interfaces/platform.interface";
import type { WorkItem } from "../platforms/interfaces/work-item.interface";
import type { WorkItemSearch } from "../platforms/interfaces/work-item-search.interface";
import { ConfigurationError } from "../utils/errors";

/** How many Parent Work Items a Work Item Browser lists at once, and adds per "Load more". */
export const WORK_ITEM_SEARCH_LIMIT = 100;
/** The most Parent Work Items a Work Item Browser will list, however many times "Load more" is used. */
export const WORK_ITEM_SEARCH_MAX = 500;

/** What a Work Item Browser shows for each Parent Work Item. */
export interface ParentSummary {
  id: string;
  title: string;
  type: string;
  state: string;
  taskCount: number;
  areaPath?: string;
  iteration?: string;
  createdDate?: Date;
}

/** Work Item Search mode: Parent Work Items matching free text and filters, independent of any Template. */
export async function searchWorkItems(
  platform: IPlatformAdapter,
  search: Omit<WorkItemSearch, "limit"> & { limit?: number },
): Promise<ParentSummary[]> {
  if (!hasWorkItemSearch(platform)) {
    throw new ConfigurationError("The selected platform cannot search Parent Work Items.");
  }
  // Without a chosen type, Tasks would crowd out the Parent Work Items a user is looking for.
  const excludeWorkItemTypes = search.workItemTypes?.length
    ? search.excludeWorkItemTypes
    : [...(search.excludeWorkItemTypes ?? []), platform.getEstimationDefaults().taskWorkItemType];
  const parents = await platform.searchWorkItems({
    ...search,
    excludeWorkItemTypes,
    limit: Math.min(search.limit ?? WORK_ITEM_SEARCH_LIMIT, WORK_ITEM_SEARCH_MAX),
  });
  return parents.map(toParentSummary);
}

/**
 * The Work Item Browser's default view for generation: Parent Work Items of the given types in the team's
 * current or next sprint that aren't closed, newest first. By default only those with no Tasks
 * yet; `tasks: "any"` lists them with or without Tasks, to finish untouched and Partly Created
 * Parent Work Items together.
 */
export async function listSprintParents(
  platform: IPlatformAdapter,
  options: { workItemTypes?: string[]; limit?: number; tasks?: "none" | "any" } = {},
): Promise<ParentSummary[]> {
  return searchWorkItems(platform, {
    ...(options.workItemTypes?.length ? { workItemTypes: options.workItemTypes } : {}),
    currentAndNextSprint: true,
    excludeClosed: true,
    ...(options.tasks === "any" ? {} : { hasTasks: false }),
    ...(options.limit ? { limit: options.limit } : {}),
  });
}

export function toParentSummary(item: WorkItem): ParentSummary {
  return {
    id: item.id,
    title: item.title,
    type: item.type,
    state: item.state,
    taskCount: item.childCount ?? item.children?.length ?? 0,
    ...(item.areaPath ? { areaPath: item.areaPath } : {}),
    ...(item.iteration ? { iteration: item.iteration } : {}),
    ...(item.createdDate ? { createdDate: item.createdDate } : {}),
  };
}
