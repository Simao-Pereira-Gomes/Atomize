import type { EstimationDefaultsProvider } from "./estimation-defaults.interface";
import type { FilterCriteria } from "./filter.interface";
import type { BatchTaskDefinition, TaskDefinition, WorkItem } from "./work-item.interface";

export interface PlatformAuthenticator {
  authenticate(): Promise<void>;
  getPlatformMetadata(): {
    name: string;
    version: string;
    features?: string[];
    connected?: boolean;
  };
}

export interface QueryWorkItemsOptions {
  /**
   * Receives each Work Item the query matched but excludeIfHasTasks left out, with its `children`
   * (child Tasks only) filled in, so a run can tell which of them look partly created.
   */
  onExcluded?: (workItem: WorkItem) => void;
  /**
   * Receives the IDs asked for by ID that don't exist (or aren't visible to the account), once per
   * query, when others were found. If none exist the query fails instead.
   */
  onMissing?: (ids: number[]) => void;
}

export interface WorkItemReader {
  getConnectUserEmail(): Promise<string>;
  queryWorkItems(filter: FilterCriteria, options?: QueryWorkItemsOptions): Promise<WorkItem[]>;
  getWorkItem(id: string): Promise<WorkItem | null>;
}

export interface ChildTaskReader {
  getChildren(parentId: string): Promise<WorkItem[]>;
}

export interface CreateTasksOptions {
  /** Cancels the Tasks not yet started (a cancelled or timed-out Generation Run). */
  signal?: AbortSignal;
}

export interface TaskWriter {
  /**
   * Creates the Tasks, returning those that were created in input order. `onTaskCreated` receives
   * each created Task with its index in `tasks`, so callers can tell which inputs failed. Once
   * `options.signal` is aborted no further Task starts; requests already sent finish and are returned.
   */
  createTasksBulk(
    parentId: string,
    tasks: TaskDefinition[],
    onTaskCreated?: (task: WorkItem, index: number) => void,
    options?: CreateTasksOptions,
  ): Promise<WorkItem[]>;
  /**
   * True when createTasksBulk links each Task's `predecessorIds` as part of creating it, so
   * dependencies cost no extra request. Otherwise they are linked afterwards via createDependencyLink.
   */
  readonly createsDependencyLinksWithTasks?: boolean;
  /** How many Tasks the platform creates at once; generation uses it when it schedules Tasks itself (default 5). */
  readonly taskConcurrency?: number;
  /** True when generation should create each Parent's Tasks with createTasksInBatch. */
  readonly createsTasksInBatch?: boolean;
  /**
   * Creates the Tasks in as few requests as the platform allows, each with its parent link and its
   * links to predecessors: new ones by index (`predecessorIndices`), existing ones by ID
   * (`predecessorIds`). Returns the created Tasks in input order, `undefined` for one that wasn't
   * created. `onTaskCreated` receives each created Task with its index in `tasks`. Once
   * `options.signal` is aborted no further request is sent.
   */
  createTasksInBatch?(
    parentId: string,
    tasks: BatchTaskDefinition[],
    onTaskCreated?: (task: WorkItem, index: number) => void,
    options?: CreateTasksOptions,
  ): Promise<Array<WorkItem | undefined>>;
}

export interface DependencyLinker {
  createDependencyLink(
    dependentId: string,
    predecessorId: string,
  ): Promise<void>;
}

export interface GenerationPlatform
  extends Pick<WorkItemReader, "getConnectUserEmail" | "queryWorkItems">,
    TaskWriter {
  createDependencyLink?: DependencyLinker["createDependencyLink"];
  getEstimationDefaults?: EstimationDefaultsProvider["getEstimationDefaults"];
}

export interface ProjectMetadataReader {
  getFieldSchemas?(
    workItemType?: string,
  ): Promise<import("./field-schema.interface").ADoFieldSchema[]>;
  getWorkItemTypes?(): Promise<string[]>;
  getStatesForWorkItemType?(workItemType: string): Promise<string[]>;
  getAreaPaths?(): Promise<string[]>;
  getIterationPaths?(): Promise<string[]>;
  getTeams?(): Promise<string[]>;
}

export interface SavedQueryReader {
  listSavedQueries?(
    folder?: string,
  ): Promise<import("./platform.interface").SavedQueryInfo[]>;
}
