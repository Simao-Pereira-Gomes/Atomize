/**
 * A Template-independent query for Parent Work Items (see CONTEXT.md, "Work Item Search").
 * Deliberately separate from FilterCriteria: a Work Item Search is never part of a Template.
 */
export interface WorkItemSearch {
  /** Matched against a Parent's ID exactly, or its title by case-insensitive substring. */
  text?: string;
  workItemTypes?: string[];
  /** Types never returned, e.g. the platform's Task type when no types are chosen. */
  excludeWorkItemTypes?: string[];
  states?: string[];
  /** Area paths, each including its descendants. */
  areaPaths?: string[];
  /** Iteration paths, each including its descendants. */
  iterations?: string[];
  /** true: only Parent Work Items that already have child Work Items; false: only Parent Work Items without any; omitted: either. */
  hasTasks?: boolean;
  /** Only Parent Work Items in the team's current or next sprint. Needs the connection's team. */
  currentAndNextSprint?: boolean;
  /** Leave out Parent Work Items in a closed state: any state in the Completed or Removed category. */
  excludeClosed?: boolean;
  /** State names to leave out; adapters fill this in to honour `excludeClosed`. */
  excludeStates?: string[];
  /** Maximum number of Parent Work Items returned, newest first. */
  limit: number;
}
