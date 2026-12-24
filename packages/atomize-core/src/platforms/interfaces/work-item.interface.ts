/**
 * Common work item model across all platforms
 * Platform-specific adapters map their native formats to this interface
 */
export interface WorkItem {
  /** Unique identifier (platform-specific format) */
  id: string;

  /** Work item title */
  title: string;

  /** Browser URL for the work item */
  url?: string;

  /** Work item type (User Story, Bug, Task, etc.) */
  type: WorkItemType;

  /** Current state (New, Active, Resolved, etc.) */
  state: string;

  /** Assigned user email or identifier */
  assignedTo?: string;

  /** Estimate in the work item's own unit, read through the platform's estimation field chain */
  estimation?: ParentEstimate;

  /** Tags/labels */
  tags?: string[];

  /** Description/details */
  description?: string;

  /** Area path (for Azure DevOps) or project (for Jira) */
  areaPath?: string;

  /** Iteration/sprint */
  iteration?: string;

  /** Priority (1-5, where 1 is highest) */
  priority?: number;

  /** Parent work item ID (if this is a child) */
  parentId?: string;

  /** Child work items */
  children?: WorkItem[];

  /** Number of child work items, when the platform reports it without fetching them */
  childCount?: number;

  /** IDs of work items this depends on (predecessors) */
  predecessorIds?: string[];

  /** IDs of work items that depend on this (successors) */
  successorIds?: string[];

  /** Custom fields (platform-specific) */
  // biome-ignore lint : The any type is used here for flexibility
  customFields?: Record<string, any>;

  /**
   * The comment on this Work Item's parent link, when the platform reports it. Atomize writes its
   * provenance marker here (ADR-0075); read it with `parseProvenanceMarker`.
   */
  parentLinkComment?: string;

  /** Creation date */
  createdDate?: Date;

  /** Last updated date */
  updatedDate?: Date;

  /** Platform-specific data (not mapped to common interface) */
  // biome-ignore lint : The any type is used here for flexibility
  platformSpecific?: any;
}

/**
 * Platform-native work item type name (e.g. "User Story", "Product Backlog Item", "Sub-task").
 */
export type WorkItemType = string;

/**
 * A Parent Estimate in the Parent's own unit: points, hours, or a category such as a t-shirt size.
 */
export type ParentEstimate = number | string;

/**
 * Task definition for creation
 */
export interface TaskDefinition {
  /** Task title */
  title: string;

  /** Task description */
  description?: string;

  /** Estimation (story points, hours) */
  estimation?: number;

  /** Tags */
  tags?: string[];

  /** Assignment */
  assignTo?: string;

  /** Priority */
  priority?: number;

  /** Activity type (Design, Development, Testing, etc.) */
  activity?: string;

  /** Template-overridden child Work Item type; absent means the adapter's default */
  workItemType?: string;

  /** Template-overridden Task Estimate fields, written as-is; absent means the adapter's defaults */
  estimateFields?: string[];

  /** Iteration/sprint path (inherited from parent) */
  iteration?: string;

  /** Area path (inherited from parent) */
  areaPath?: string;

  /** Parent work item ID */
  parentId?: string;

  /** Comment for the Task's parent link; absent means the platform's plain default. Carries the provenance marker. */
  parentLinkComment?: string;

  /** IDs of tasks this task depends on */
  dependsOn?: string[];

  /**
   * IDs of already-created Work Items this Task depends on, linked as predecessors when the Task is
   * created. Set only for platforms that report `createsDependencyLinksWithTasks`.
   */
  predecessorIds?: string[];

  /** Custom fields to set on the work item (keyed by reference name, e.g. "Custom.ClientTier") */
  customFields?: Record<string, string | number | boolean>;
}

/** A Task for createTasksInBatch: it may also depend on other Tasks of the same batch call. */
export interface BatchTaskDefinition extends TaskDefinition {
  /** Indices, in the same createTasksInBatch call, of the new Tasks this one depends on. */
  predecessorIndices?: number[];
}
