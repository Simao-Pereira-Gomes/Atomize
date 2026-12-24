import { logger } from "../../../logger";
import { runWithConcurrency } from "../../../utils/concurrency";
import type { EstimationDefaults } from "../../interfaces/estimation-defaults.interface";
import type { ADoFieldSchema } from "../../interfaces/field-schema.interface";
import type {
  FilterCriteria,
  QueryResult,
} from "../../interfaces/filter.interface";
import type {
  AuthConfig,
  IPlatformAdapter,
  PlatformMetadata,
  SavedQueryInfo,
  WikiInfo,
} from "../../interfaces/platform.interface";
import type { CreateTasksOptions, QueryWorkItemsOptions } from "../../interfaces/platform-capabilities";
import type { TaskRevision, UndoPlatform } from "../../interfaces/undo-platform";
import type {
  TaskDefinition,
  WorkItem,
} from "../../interfaces/work-item.interface";
import type { WorkItemSearch } from "../../interfaces/work-item-search.interface";
import { getMockParentById, mockUserStories } from "./mock-data";
import { MOCK_ESTIMATION_DEFAULTS } from "./mock-parent.platform";

export { MOCK_ESTIMATION_DEFAULTS };

/** The mock team's current and next sprint, standing in for `@CurrentIteration` and `@CurrentIteration + 1`. */
export const MOCK_CURRENT_AND_NEXT_SPRINT = ["Sprint 23", "Sprint 24"];
/** The identity the Mock adapter acts as until a test calls `asIdentity`. */
export const MOCK_IDENTITY = "me@example.com";
const MOCK_CLOSED_STATES = ["Closed", "Done", "Removed"];

/** The mock project's wiki, keyed by page path. */
export const MOCK_WIKI_PAGES: Record<string, Record<string, string>> = {
  "Team.wiki": {
    "/Process": "# Process\n\nSee the pages below.",
    "/Process/How we work": "# How we work\n\nEvery Parent Work Item gets a code review and a test Task.",
    "/Process/Sizing": "# Sizing\n\nWe estimate Tasks in hours; reviews are 10% of the Parent Work Item.",
  },
};


/**
 * Mock platform adapter for testing
 * Simulates platform behavior without making real API calls
 */
export class MockPlatformAdapter implements IPlatformAdapter, UndoPlatform {
  async getConnectUserEmail(): Promise<string> {
    await this.delay(50);
    return "";
  }
  queryWorkItemsPaged?(
    _filter: FilterCriteria,
    _skip: number,
    _take: number
  ): Promise<QueryResult<WorkItem>> {
    throw new Error("Method not implemented.");
  }
  private authenticated = false;
  private createdTasks: WorkItem[] = [];
  private taskIdCounter = 1000;
  private identity = MOCK_IDENTITY;
  private revisions = new Map<string, TaskRevision[]>();
  private recycleBin: WorkItem[] = [];

  /**
   * Acts as `identity` from now on: Tasks created and changes made are recorded under it (for tests).
   */
  asIdentity(identity: string): void {
    this.identity = identity;
  }

  /** Makes `id` look like it was created at `date`, for tests of the Undo window. */
  backdateTask(id: string, date: Date): void {
    const task = this.createdTasks.find((t) => t.id === id);
    if (task) task.createdDate = date;
    const first = this.revisions.get(id)?.[0];
    if (first) first.changedDate = date;
  }

  /** Changes a Task as `identity`, adding a revision (a person editing it, for tests). */
  async editTaskAs(identity: string, id: string, updates: Partial<WorkItem>): Promise<void> {
    const previous = this.identity;
    this.identity = identity;
    try {
      await this.updateWorkItem(id, updates);
    } finally {
      this.identity = previous;
    }
  }

  /**
   * Changes the comment on a Task's parent link, adding a revision. Azure DevOps adds none (ADR-0076),
   * so the Mock is stricter there: tests can show a touched link keeping a Task.
   */
  async editParentLinkComment(id: string, comment: string, identity: string = this.identity): Promise<void> {
    await this.editTaskAs(identity, id, { parentLinkComment: comment });
  }

  /** Work Items Undo sent to the recycle bin, oldest first. */
  getRecycleBin(): WorkItem[] {
    return [...this.recycleBin];
  }

  async getCurrentIdentity(): Promise<string> {
    return this.identity;
  }

  async listTasksCreatedSince(since: Date): Promise<WorkItem[]> {
    this.ensureAuthenticated();
    return this.createdTasks.filter(
      (task) => this.revisions.get(task.id)?.[0]?.changedBy === this.identity && (task.createdDate?.getTime() ?? 0) >= since.getTime(),
    ).map((task) => ({ ...task }));
  }

  async getTaskRevisions(id: string): Promise<TaskRevision[]> {
    this.ensureAuthenticated();
    const revisions = this.revisions.get(id);
    if (!this.createdTasks.some((t) => t.id === id) || !revisions) throw Object.assign(new Error(`Work item ${id} not found`), { statusCode: 404 });
    return revisions.map((revision) => ({ ...revision }));
  }

  async deleteTaskToRecycleBin(id: string): Promise<void> {
    this.ensureAuthenticated();
    const index = this.createdTasks.findIndex((t) => t.id === id);
    if (index === -1) throw Object.assign(new Error(`Work item ${id} not found`), { statusCode: 404 });
    const [task] = this.createdTasks.splice(index, 1);
    if (task) this.recycleBin.push(task);
  }

  /**
   * Simulate authentication
   */
  async authenticate(_config?: AuthConfig): Promise<void> {
    logger.debug("MockPlatform: Authenticating...");

    // Simulate network delay
    await this.delay(100);

    this.authenticated = true;
    logger.info("MockPlatform: Authentication successful");
  }

  /**
   * Query work items based on filter criteria
   */
  async queryWorkItems(filter: FilterCriteria, options: QueryWorkItemsOptions = {}): Promise<WorkItem[]> {
    this.ensureAuthenticated();
    logger.debug("MockPlatform: Querying work items with filter:", filter);
    // Simulate network delay
    await this.delay(200);

    if (filter.workItemIds && filter.workItemIds.length > 0) {
      let results = mockUserStories.filter((item) =>
        filter.workItemIds?.includes(item.id)
      );
      results = applyTaskChildren(this.withCreatedTasks(results), filter, options);
      logger.info(`MockPlatform: Found ${results.length} work item(s) by ID`);
      return results;
    }

    let results = [...mockUserStories];

    // Filter by work item types
    if (filter.workItemTypes && filter.workItemTypes.length > 0) {
      results = results.filter((item) =>
        filter.workItemTypes?.includes(item.type)
      );
    }

    // Filter by states
    if (filter.states && filter.states.length > 0) {
      results = results.filter((item) => filter.states?.includes(item.state));
    }

    // Filter by tags (include)
    if (filter.tags?.include && filter.tags.include.length > 0) {
      results = results.filter((item) => {
        return filter.tags?.include?.some((tag) => item.tags?.includes(tag));
      });
    }

    // Filter by tags (exclude)
    if (filter.tags?.exclude && filter.tags.exclude.length > 0) {
      results = results.filter((item) => {
        return !filter.tags?.exclude?.some((tag) => item.tags?.includes(tag));
      });
    }

    // Exclude if has tasks
    results = applyTaskChildren(this.withCreatedTasks(results), filter, options);

    // Filter by assigned to
    if (filter.assignedTo && filter.assignedTo.length > 0) {
      results = results.filter((item) => {
        return filter.assignedTo?.includes(item.assignedTo || "");
      });
    }

    // Filter by area paths
    if (filter.areaPaths && filter.areaPaths.length > 0) {
      results = results.filter((item) => {
        return filter.areaPaths?.includes(item.areaPath || "");
      });
    }

    // Filter by priority
    if (filter.priority) {
      if (filter.priority.min !== undefined) {
        results = results.filter(
          (item) => (item.priority || 999) >= (filter.priority?.min || 0)
        );
      }
      if (filter.priority.max !== undefined) {
        results = results.filter(
          (item) => (item.priority || 0) <= (filter.priority?.max || 999)
        );
      }
    }

    // Apply limit
    if (filter.limit) {
      results = results.slice(0, filter.limit);
    }

    logger.info(`MockPlatform: Found ${results.length} work items`);

    return results;
  }

  /** Shows the Tasks created through this adapter as children of their Parent Work Items, as a real platform does. */
  private withCreatedTasks(parents: WorkItem[]): WorkItem[] {
    return parents.map((parent) => {
      const created = this.createdTasks.filter((task) => task.parentId === parent.id);
      if (created.length === 0) return parent;
      const children = [...(parent.children ?? []), ...created];
      return { ...parent, children, childCount: children.length };
    });
  }

  /**
   * Get a single work item by ID
   */
  async getWorkItem(id: string): Promise<WorkItem | null> {
    this.ensureAuthenticated();

    logger.debug(`MockPlatform: Getting work item ${id}`);

    // Simulate network delay
    await this.delay(100);

    const item = getMockParentById(id);

    if (!item) {
      logger.warn(`MockPlatform: Work item ${id} not found`);
      return null;
    }

    return item;
  }

  /**
   * Create a single task
   */
  async createTask(parentId: string, task: TaskDefinition): Promise<WorkItem> {
    this.ensureAuthenticated();

    logger.debug(`MockPlatform: Creating task for parent ${parentId}:`, task);

    // Simulate network delay
    await this.delay(150);

    const { estimation } = task;
    const estimateFields = task.estimateFields ?? this.getEstimationDefaults().taskEstimateFields;
    const createdTask: WorkItem = {
      id: `TASK-${this.taskIdCounter++}`,
      title: task.title,
      type: task.workItemType ?? MOCK_ESTIMATION_DEFAULTS.taskWorkItemType,
      state: "New",
      assignedTo: task.assignTo,
      estimation: task.estimation,
      tags: task.tags,
      description: task.description,
      priority: task.priority,
      parentId: parentId,
      // As a real platform does, keep the Task Estimate readable under each field it was written to.
      customFields: {
        ...task.customFields,
        ...(estimation === undefined ? {} : Object.fromEntries(estimateFields.map((field) => [field, estimation]))),
      },
      ...(task.parentLinkComment !== undefined ? { parentLinkComment: task.parentLinkComment } : {}),
      createdDate: new Date(),
      updatedDate: new Date(),
    };

    this.createdTasks.push(createdTask);
    this.revisions.set(createdTask.id, [{ rev: 1, changedBy: this.identity, changedDate: createdTask.createdDate as Date }]);

    logger.info(
      `MockPlatform: Created task ${createdTask.id}: ${createdTask.title}`
    );

    return createdTask;
  }

  /**
   * Create multiple tasks in bulk with parallel execution
   * Uses concurrency limit to simulate realistic API behavior
   */
  async createTasksBulk(
    parentId: string,
    tasks: TaskDefinition[],
    onTaskCreated?: (task: WorkItem, index: number) => void,
    options: CreateTasksOptions = {},
  ): Promise<WorkItem[]> {
    this.ensureAuthenticated();
    const concurrency = 5;

    logger.debug(
      `MockPlatform: Creating ${tasks.length} tasks for parent ${parentId} (concurrency: ${concurrency})`
    );

    const results: (WorkItem | null)[] = new Array(tasks.length).fill(null);

    await runWithConcurrency(tasks, concurrency, async (task, taskIndex) => {
      try {
        const created = await this.createTask(parentId, task);
        results[taskIndex] = created;
        onTaskCreated?.(created, taskIndex);
      } catch (error) {
        logger.error(`MockPlatform: Failed to create task: ${task.title}`, {
          error,
        });
      }
    }, { shouldStop: () => options.signal?.aborted === true });

    const createdTasks = results.filter((r): r is WorkItem => r !== null);

    logger.info(`MockPlatform: Created ${createdTasks.length} tasks`);

    return createdTasks;
  }

  /**
   * Update a work item
   */
  async updateWorkItem(
    id: string,
    updates: Partial<WorkItem>
  ): Promise<WorkItem> {
    this.ensureAuthenticated();

    logger.debug(`MockPlatform: Updating work item ${id}`);

    // Simulate network delay
    await this.delay(150);

    const existingTask = this.createdTasks.find((t) => t.id === id);

    if (!existingTask) {
      throw new Error(`Work item ${id} not found`);
    }

    Object.assign(existingTask, updates);
    existingTask.updatedDate = new Date();
    const history = this.revisions.get(id) ?? [];
    history.push({ rev: history.length + 1, changedBy: this.identity, changedDate: existingTask.updatedDate });
    this.revisions.set(id, history);

    logger.info(`MockPlatform: Updated work item ${id}`);

    return existingTask;
  }

  /**
   * Delete a work item
   */
  async deleteWorkItem(id: string): Promise<boolean> {
    this.ensureAuthenticated();

    logger.debug(`MockPlatform: Deleting work item ${id}`);

    // Simulate network delay
    await this.delay(100);

    const index = this.createdTasks.findIndex((t) => t.id === id);

    if (index === -1) {
      logger.warn(`MockPlatform: Work item ${id} not found`);
      return false;
    }

    const [removed] = this.createdTasks.splice(index, 1);
    if (removed) this.recycleBin.push(removed);

    logger.info(`MockPlatform: Deleted work item ${id}`);

    return true;
  }

  getEstimationDefaults(): EstimationDefaults {
    return MOCK_ESTIMATION_DEFAULTS;
  }

  /**
   * Get platform metadata
   */
  getPlatformMetadata(): PlatformMetadata {
    return {
      name: "Mock Platform",
      version: "1.0.0",
      features: ["query", "create", "update", "delete"],
      connected: this.authenticated,
    };
  }

  /**
   * Test connection
   */
  async testConnection(): Promise<boolean> {
    logger.debug("MockPlatform: Testing connection...");

    // Simulate network delay
    await this.delay(50);

    logger.info("MockPlatform: Connection test successful");

    return true;
  }

  /**
   * Run a Work Item Search over the sample Work Items, newest first
   */
  async searchWorkItems(search: WorkItemSearch): Promise<WorkItem[]> {
    this.ensureAuthenticated();
    await this.delay(50);

    const text = search.text?.trim().toLowerCase();
    const isUnder = (value: string | undefined, paths: string[] | undefined) =>
      !paths || paths.length === 0 ||
      paths.some((path) => value === path || (value ?? "").startsWith(`${path}\\`));

    return mockUserStories
      .filter((item) => !text || item.id.toLowerCase() === text || item.title.toLowerCase().includes(text))
      .filter((item) => !search.workItemTypes?.length || search.workItemTypes.includes(item.type))
      .filter((item) => !search.excludeWorkItemTypes?.includes(item.type))
      .filter((item) => !search.states?.length || search.states.includes(item.state))
      .filter((item) => !search.excludeStates?.includes(item.state))
      .filter((item) => !search.excludeClosed || !MOCK_CLOSED_STATES.includes(item.state))
      .filter((item) => !search.currentAndNextSprint || MOCK_CURRENT_AND_NEXT_SPRINT.includes(item.iteration ?? ""))
      .filter((item) => isUnder(item.areaPath, search.areaPaths))
      .filter((item) => isUnder(item.iteration, search.iterations))
      .filter((item) => search.hasTasks === undefined || ((item.children?.length ?? 0) > 0) === search.hasTasks)
      .sort((a, b) => (b.createdDate?.getTime() ?? 0) - (a.createdDate?.getTime() ?? 0))
      .slice(0, search.limit);
  }

  /**
   * Get child work items
   */
  async getChildren(parentId: string): Promise<WorkItem[]> {
    this.ensureAuthenticated();

    logger.debug(`MockPlatform: Getting children for ${parentId}`);

    // Simulate network delay
    await this.delay(100);

    const children = this.createdTasks.filter(
      (task) => task.parentId === parentId
    );

    logger.info(
      `MockPlatform: Found ${children.length} children for ${parentId}`
    );

    return children;
  }

  async listWikis(): Promise<WikiInfo[]> {
    this.ensureAuthenticated();
    return Object.keys(MOCK_WIKI_PAGES).map((name) => ({ id: name, name }));
  }

  async listWikiPages(wiki: string): Promise<string[]> {
    this.ensureAuthenticated();
    return Object.keys(MOCK_WIKI_PAGES[wiki] ?? {}).sort();
  }

  async readWikiPage(wiki: string, pagePath: string): Promise<string> {
    this.ensureAuthenticated();
    const text = MOCK_WIKI_PAGES[wiki]?.[pagePath];
    if (text === undefined) throw Object.assign(new Error(`Page ${pagePath} not found`), { statusCode: 404 });
    return text;
  }

  async listSavedQueries(_folder?: string): Promise<SavedQueryInfo[]> {
    return [];
  }

  async getFieldSchemas(_workItemType?: string): Promise<ADoFieldSchema[]> {
    return [];
  }

  /**
   * Get all created tasks (for testing)
   */
  getCreatedTasks(): WorkItem[] {
    return [...this.createdTasks];
  }

  /**
   * Reset the mock adapter (for testing)
   */
  reset(): void {
    this.authenticated = false;
    this.createdTasks = [];
    this.revisions = new Map();
    this.recycleBin = [];
    this.identity = MOCK_IDENTITY;
    this.taskIdCounter = 1000;
    logger.debug("MockPlatform: Reset");
  }

  /**
   * Ensure authenticated before operations
   */
  private ensureAuthenticated(): void {
    if (!this.authenticated) {
      throw new Error("Not authenticated. Call authenticate() first.");
    }
  }

  /**
   * Simulate network delay
   */
  private async delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}

/**
 * Applies excludeIfHasTasks and includeTaskChildren the way the Azure DevOps adapter does: with
 * `taskWorkItemTypes`, only children of those types count as Tasks.
 */
function applyTaskChildren(items: WorkItem[], filter: FilterCriteria, options: QueryWorkItemsOptions): WorkItem[] {
  const types = filter.taskWorkItemTypes?.length ? new Set(filter.taskWorkItemTypes) : undefined;
  const tasksOf = (item: WorkItem) => (item.children ?? []).filter((child) => !types || types.has(child.type));
  const withTasks = (item: WorkItem): WorkItem => {
    if (!types) return item;
    const tasks = tasksOf(item);
    return { ...item, children: tasks, ...(filter.keepChildCount ? {} : { childCount: tasks.length }) };
  };
  if (!filter.excludeIfHasTasks) return filter.includeTaskChildren ? items.map(withTasks) : items;
  return items.flatMap((item) => {
    if (tasksOf(item).length === 0) return [withTasks(item)];
    options.onExcluded?.(withTasks(item));
    return [];
  });
}
