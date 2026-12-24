import * as azdev from "azure-devops-node-api";
import {
  QueryExpand,
  type QueryHierarchyItem,
  type WorkItem as AzureWorkItem,
  TreeStructureGroup,
  WorkItemErrorPolicy,
  WorkItemExpand,
} from "azure-devops-node-api/interfaces/WorkItemTrackingInterfaces";
import type { IWorkItemTrackingApi } from "azure-devops-node-api/WorkItemTrackingApi";
import { logger } from "../../../logger";
import { runAsDependenciesFinish, runWithConcurrency } from "../../../utils/concurrency";
import { AuthError, ConfigurationError, getErrorMessage, PlatformError, UnknownError } from "../../../utils/errors";
import type { RunTimings } from "../../../utils/run-timings";
import type { EstimationDefaults } from "../../interfaces/estimation-defaults.interface";
import type { ADoFieldSchema } from "../../interfaces/field-schema.interface";
import type { FilterCriteria } from "../../interfaces/filter.interface";
import type {
  AuthConfig,
  IPlatformAdapter,
  PlatformConfig,
  PlatformMetadata,
  SavedQueryInfo,
  WikiInfo,
} from "../../interfaces/platform.interface";
import type { CreateTasksOptions, QueryWorkItemsOptions } from "../../interfaces/platform-capabilities";
import type { WorkItemSearch } from "../../interfaces/work-item-search.interface";
import { trimTrailingSlashes } from "../../../utils/url";
import type {
  BatchTaskDefinition,
  TaskDefinition,
  WorkItem,
} from "../../interfaces/work-item.interface";
import { FieldSchemaService } from "./azure-devops-field-schema.service.js";
import { AZURE_DEVOPS_ESTIMATION_DEFAULTS } from "./estimation-defaults";
import { RequestThrottle, withRequestThrottle } from "./request-throttle";
import { buildCreateTaskPatch, buildDependencyLinkPatch, type TaskPatch } from "./task-patch-builder";
import type { TaskRevision, UndoPlatform } from "../../interfaces/undo-platform";
import { convertWorkItem } from "./work-item-mapper";
import { buildWorkItemWiqlQuery, pickCurrentAndNextSprint } from "./work-item-query";
import { AzureDevOpsWorkItemRetrieval } from "./work-item-retrieval";

/**
 * Most Work Item operations sent in one $batch request. Not documented; a batch of 150 creates with
 * a link each was accepted (#337).
 */
const MAX_BATCH_OPERATIONS = 150;

/** One request in a Work Item $batch call. */
interface WorkItemBatchRequest {
  method: "PATCH";
  uri: string;
  headers: Record<string, string>;
  body: TaskPatch;
}

/** One answer in a Work Item $batch response: the request's status, and its JSON body as a string. */
interface WorkItemBatchResponse {
  code: number;
  body: string;
}

/** The Wiki Pages Batch REST resource's location ID, as azure-devops-node-api's WikiApi uses it. */
/** Work Items fetched per request when Undo reads the Tasks it listed (Azure DevOps allows 200). */
const UNDO_FETCH_BATCH = 200;
const WIKI_PAGES_BATCH_LOCATION = "71323c46-2592-4398-8771-ced73dd87207";

/**
 * Azure DevOps specific configuration
 */
export interface AzureDevOpsConfig extends PlatformConfig {
  /** Organization URL (e.g., https://dev.azure.com/myorg) */
  organizationUrl: string;

  /** Project name */
  project: string;

  /** Personal Access Token for authentication */
  token: string;

  /** Team name (can be overridden per-template via filter.team) */
  team: string;

  /** API version (optional) */
  apiVersion?: string;

  /** Maximum concurrent API requests for bulk operations (default: 5) */
  maxConcurrency?: number;

  /**
   * Create each Parent's Tasks with Work Item $batch requests (default true). `false` creates them one
   * request each (`generate --no-batch-create`), as the adapter also does by itself on a server that
   * refuses $batch.
   */
  batchTaskCreation?: boolean;

  /** Records every throttled request's method, time queued and time in flight (`generate --timings`). */
  timings?: RunTimings;
}

/**
 * Azure DevOps Platform Adapter
 * Connects to Azure DevOps Services using the REST API
 */
export class AzureDevOpsAdapter implements IPlatformAdapter, UndoPlatform {
  /** Each created Task's predecessors go in its create request (see buildCreateTaskPatch). */
  readonly createsDependencyLinksWithTasks = true;

  get taskConcurrency(): number {
    return this.config.maxConcurrency ?? 5;
  }

  get createsTasksInBatch(): boolean {
    return this.config.batchTaskCreation !== false && !this.batchUnavailable;
  }
  /** Set once the server refuses $batch (an older Azure DevOps Server): from then on Tasks are created one request each. */
  private batchUnavailable = false;
  private connection?: azdev.WebApi;
  /** Shared by every Work Item Tracking request this adapter sends, so throttling slows the whole run. */
  private readonly throttle: RequestThrottle;
  /** Set when a request comes back 401, so a cache holding this adapter authenticates a fresh one. */
  private credentialsRejected = false;
  private witApi?: IWorkItemTrackingApi;
  private authenticated = false;
  /** Read from the connection data fetched during authenticate(). */
  private connectUserEmail?: string;
  private closedStatesByType = new Map<string, Promise<string[]>>();
  private readonly fieldSchemaService: FieldSchemaService;

  constructor(
    private config: AzureDevOpsConfig,
    fieldSchemaService?: FieldSchemaService,
  ) {
    this.fieldSchemaService = fieldSchemaService ?? new FieldSchemaService();
    const timings = config.timings;
    this.throttle = new RequestThrottle({
      onUnauthorized: () => {
        this.credentialsRejected = true;
      },
      ...(timings ? { onRequest: (request) => timings.recordRequest(request), now: timings.now } : {}),
    });
    if (!config.organizationUrl) {
      throw new PlatformError("Organization URL is required", "azure-devops");
    }
    if (!config.project) {
      throw new PlatformError("Project name is required", "azure-devops");
    }
    if (!config.token) {
      throw new PlatformError(
        "Personal Access Token is required",
        "azure-devops",
      );
    }
  }

  /**
   * Authenticate with Azure DevOps using Personal Access Token
   */
  async authenticate(_config?: AuthConfig): Promise<void> {
    try {
      logger.info("AzureDevOps: Authenticating...");

      const authHandler = azdev.getPersonalAccessTokenHandler(
        this.config.token,
      );

      this.connection = new azdev.WebApi(
        trimTrailingSlashes(this.config.organizationUrl),
        authHandler,
      );

      // Connection data both checks the credentials (it rejects a bad PAT) and names the user,
      // so it doubles as the connection test; fetch it alongside the Work Item Tracking API.
      const connection = this.connection;
      const [witApi, connectionData] = await Promise.all([
        connection.getWorkItemTrackingApi(),
        connection.connect(),
      ]);
      this.witApi = withRequestThrottle(witApi, this.throttle);
      this.connectUserEmail = connectionData.authenticatedUser?.properties?.Account?.$value || "";

      this.authenticated = true;
      logger.info("AzureDevOps: Authentication successful");
    } catch (error) {
      const message = sanitizeAzureErrorMessage(error);
      logger.debug("AzureDevOps: Authentication failed", { error: message });
      throw new AuthError(`Authentication failed: ${message}`, "azure-devops");
    }
  }

  async getConnectUserEmail(): Promise<string> {
    if (this.connectUserEmail === undefined) {
      throw new UnknownError("Not connected to Azure DevOps");
    }
    return this.connectUserEmail;
  }

  /**
   * The identity Atomize acts as, in the form `getTaskRevisions` reports `changedBy` (the account's
   * sign-in name, lower-cased), so the two compare equal.
   */
  async getCurrentIdentity(): Promise<string> {
    const account = (await this.getConnectUserEmail()).trim();
    if (!account) {
      throw new PlatformError("Azure DevOps did not say which account this connection acts as, so Undo cannot tell which Tasks are yours.", "azure-devops");
    }
    return account.toLowerCase();
  }

  /**
   * The Tasks the connected account created on or after `since`. WIQL can't filter on link comments
   * (TF51005), so this selects by creator and date, then reads each Task's relations for its parent
   * and the comment on the parent link. Only Tasks with a parent-link comment come back.
   */
  async listTasksCreatedSince(since: Date): Promise<WorkItem[]> {
    this.ensureAuthenticated();
    const witApi = this.requireWitApi();
    try {
      // WIQL compares dates at day precision and rejects a time component, so send the UTC day one
      // day early (timezone safety); the precise `since` cut happens client-side below.
      const wiqlDay = new Date(Date.UTC(since.getUTCFullYear(), since.getUTCMonth(), since.getUTCDate() - 1)).toISOString().slice(0, 10);
      const query =
        "SELECT [System.Id] FROM WorkItems " +
        `WHERE [System.TeamProject] = '${this.config.project.replace(/'/g, "''")}' ` +
        `AND [System.WorkItemType] = '${this.getEstimationDefaults().taskWorkItemType.replace(/'/g, "''")}' ` +
        "AND [System.CreatedBy] = @Me " +
        `AND [System.CreatedDate] >= '${wiqlDay}' ` +
        "ORDER BY [System.CreatedDate] DESC";
      const result = await witApi.queryByWiql({ query }, { project: this.config.project, team: this.config.team });
      const ids = (result.workItems ?? []).map((ref) => ref.id).filter((id): id is number => id !== undefined);
      const batches: number[][] = [];
      for (let i = 0; i < ids.length; i += UNDO_FETCH_BATCH) batches.push(ids.slice(i, i + UNDO_FETCH_BATCH));
      const fetched: AzureWorkItem[] = [];
      await runWithConcurrency(batches, 3, async (batch) => {
        // Omit: a Task deleted since the query comes back as null instead of failing the whole list.
        const items = await witApi.getWorkItems(batch, undefined, undefined, WorkItemExpand.Relations, WorkItemErrorPolicy.Omit, this.config.project);
        fetched.push(...(items ?? []).filter((item): item is AzureWorkItem => item !== null && item !== undefined));
      });
      return fetched
        .map((item) => convertWorkItem(item, this.config.organizationUrl))
        .filter((task) => task.parentLinkComment !== undefined && (task.createdDate?.getTime() ?? 0) >= since.getTime());
    } catch (error) {
      throw new PlatformError(`Failed to list the Tasks you created from Azure DevOps: ${sanitizeAzureErrorMessage(error)}`, "azure-devops");
    }
  }

  /**
   * The Work Item's revisions, oldest first. `rev` is `System.Rev`: Atomize writes a Task and its
   * links in its creation request, so Rev 1 means untouched. Editing a link comment adds no
   * revision, so it can't be seen here (spike #361).
   */
  async getTaskRevisions(id: string): Promise<TaskRevision[]> {
    this.ensureAuthenticated();
    const numericId = parseInt(id, 10);
    if (Number.isNaN(numericId)) throw new PlatformError(`Invalid Work Item ID: ${id}`, "azure-devops");
    try {
      const revisions = await this.requireWitApi().getRevisions(numericId, undefined, undefined, undefined, this.config.project);
      return revisions
        .map((revision): TaskRevision => {
          const fields = revision.fields ?? {};
          const by = fields["System.ChangedBy"];
          const changedBy = typeof by === "string" ? by : (by?.uniqueName ?? by?.displayName ?? "");
          return {
            rev: Number(fields["System.Rev"] ?? revision.rev ?? 0),
            changedBy: changedBy.toLowerCase(),
            changedDate: new Date(fields["System.ChangedDate"] ?? 0),
          };
        })
        .sort((a, b) => a.rev - b.rev);
    } catch (error) {
      throw new PlatformError(`Failed to read the history of work item ${id}: ${sanitizeAzureErrorMessage(error)}`, "azure-devops");
    }
  }

  /** Deletes to the Recycle Bin (not destroyed); a restricted account gets a message naming the permission. */
  async deleteTaskToRecycleBin(id: string): Promise<void> {
    this.ensureAuthenticated();
    const numericId = parseInt(id, 10);
    if (Number.isNaN(numericId)) throw new PlatformError(`Invalid Work Item ID: ${id}`, "azure-devops");
    try {
      await this.requireWitApi().deleteWorkItem(numericId, this.config.project, false);
    } catch (error) {
      if ((error as { statusCode?: unknown })?.statusCode === 403) {
        throw new PlatformError(
          `Azure DevOps refused to delete work item ${id}. Undo needs the "Delete and restore work items" permission in this project; ask a project administrator to grant it.`,
          "azure-devops",
        );
      }
      throw new PlatformError(`Failed to delete work item ${id}: ${sanitizeAzureErrorMessage(error)}`, "azure-devops");
    }
  }

  private requireWitApi(): IWorkItemTrackingApi {
    if (!this.witApi) throw new UnknownError("Work Item Tracking API not initialized");
    return this.witApi;
  }

  /**
   * Query work items based on filter criteria
   */
  async queryWorkItems(filter: FilterCriteria, options?: QueryWorkItemsOptions): Promise<WorkItem[]> {
    this.ensureAuthenticated();

    try {
      logger.debug("AzureDevOps: Querying work items");
      if (!this.witApi) {
        throw new UnknownError("Work Item Tracking API not initialized");
      }

      return await new AzureDevOpsWorkItemRetrieval(this.witApi, {
        project: this.config.project,
        team: this.config.team,
        organizationUrl: this.config.organizationUrl,
      }).query(filter, options);
    } catch (error) {
      const message = sanitizeAzureErrorMessage(error);
      logger.debug("AzureDevOps: Query failed", { error: message });
      if (error instanceof PlatformError || error instanceof ConfigurationError) {
        throw error;
      }
      throw new PlatformError(
        `Failed to retrieve work items from Azure DevOps: ${message}`,
        "azure-devops",
      );
    }
  }

  /**
   * Run a Work Item Search, newest first
   */
  async searchWorkItems(search: WorkItemSearch): Promise<WorkItem[]> {
    this.ensureAuthenticated();

    try {
      if (!this.witApi) {
        throw new UnknownError("Work Item Tracking API not initialized");
      }
      const excludeStates = search.excludeClosed
        ? [...(search.excludeStates ?? []), ...(await this.getClosedStates(search.workItemTypes))]
        : search.excludeStates;
      return await new AzureDevOpsWorkItemRetrieval(this.witApi, {
        project: this.config.project,
        team: this.config.team,
        organizationUrl: this.config.organizationUrl,
        sprintIterations: () => this.getCurrentAndNextSprint(),
      }).search({ ...search, ...(excludeStates?.length ? { excludeStates } : {}) });
    } catch (error) {
      const message = sanitizeAzureErrorMessage(error);
      logger.debug("AzureDevOps: Work Item Search failed", { error: message });
      if (error instanceof PlatformError || error instanceof ConfigurationError) {
        throw error;
      }
      throw new PlatformError(
        `Failed to search Parent Work Items in Azure DevOps: ${message}`,
        "azure-devops",
      );
    }
  }

  /** The team's current and next sprint paths: one when there is no next sprint, none without a current one. */
  private async getCurrentAndNextSprint(): Promise<string[]> {
    if (!this.connection) throw new UnknownError("Not connected to Azure DevOps");
    const workApi = withRequestThrottle(await this.connection.getWorkApi(), this.throttle);
    const sprints = await workApi.getTeamIterations({ project: this.config.project, team: this.config.team });
    return pickCurrentAndNextSprint(sprints ?? []);
  }

  /**
   * State names in the Completed or Removed category for the given types (or every type),
   * so "not closed" works across Agile, Scrum, CMMI, and custom processes.
   */
  private async getClosedStates(workItemTypes: string[] | undefined): Promise<string[]> {
    const witApi = this.witApi;
    if (!witApi) return [];
    const types = workItemTypes?.length ? workItemTypes : await this.getWorkItemTypes();
    const perType = await Promise.all(types.map((type) => {
      const cached = this.closedStatesByType.get(type);
      if (cached) return cached;
      const entry: Promise<string[]> = witApi.getWorkItemTypeStates(this.config.project, type)
        .then((states) => states
          .filter((state) => state.category === "Completed" || state.category === "Removed")
          .map((state) => state.name)
          .filter((name): name is string => !!name))
        .catch(() => {
          // This query goes ahead without the type's closed states; drop the failure so the next one
          // asks again rather than keeping it for as long as a host reuses this adapter.
          if (this.closedStatesByType.get(type) === entry) this.closedStatesByType.delete(type);
          return [];
        });
      this.closedStatesByType.set(type, entry);
      return entry;
    }));
    return [...new Set(perType.flat())];
  }

  async listWikis(): Promise<WikiInfo[]> {
    const wikiApi = await this.wikiApi();
    const wikis = await wikiApi.getAllWikis(this.config.project);
    return wikis
      .filter((wiki) => wiki.name && wiki.id)
      .map((wiki) => ({ id: wiki.id as string, name: wiki.name as string }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  async listWikiPages(wiki: string): Promise<string[]> {
    const wikiApi = await this.wikiApi();
    const paths: string[] = [];
    let continuationToken: string | undefined;
    // The batch endpoint pages at most 100 at a time; stop at a sane ceiling for very large wikis.
    do {
      const batch = await this.wikiPagesBatch(wikiApi, wiki, continuationToken);
      paths.push(...batch.paths.filter((path) => path !== "/"));
      continuationToken = batch.continuationToken;
    } while (continuationToken && paths.length < 5000);
    return paths.sort((a, b) => a.localeCompare(b));
  }

  /**
   * One pages batch, with the token for the next. azure-devops-node-api's getPagesBatch returns only
   * the body, but Azure DevOps sends the continuation token in the x-ms-continuationtoken response
   * header, so through it the listing would stop after the first batch. This makes the same request
   * and keeps the header.
   */
  private async wikiPagesBatch(
    wikiApi: Awaited<ReturnType<AzureDevOpsAdapter["wikiApi"]>>,
    wiki: string,
    continuationToken: string | undefined,
  ): Promise<{ paths: string[]; continuationToken?: string }> {
    const versioning = await wikiApi.vsoClient.getVersioningData(
      "7.2-preview.1", "wiki", WIKI_PAGES_BATCH_LOCATION, { project: this.config.project, wikiIdentifier: wiki },
    );
    if (!versioning.requestUrl) throw new UnknownError("Azure DevOps didn't resolve the wiki pages batch endpoint");
    const response = await wikiApi.rest.create<unknown>(
      versioning.requestUrl,
      { top: 100, ...(continuationToken ? { continuationToken } : {}) },
      wikiApi.createRequestOptions("application/json", versioning.apiVersion),
    );
    const details: { path?: string }[] = wikiApi.formatResponse(response.result, null, true) ?? [];
    const header = (response.headers as Record<string, string | string[] | undefined>)["x-ms-continuationtoken"];
    const next = Array.isArray(header) ? header[0] : header;
    return {
      paths: details.map((detail) => detail.path).filter((path): path is string => !!path),
      ...(next ? { continuationToken: next } : {}),
    };
  }

  async readWikiPage(wiki: string, pagePath: string): Promise<string> {
    const wikiApi = await this.wikiApi();
    const stream = await wikiApi.getPageText(this.config.project, wiki, pagePath, undefined, undefined, true);
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
    return Buffer.concat(chunks).toString("utf8");
  }

  private async wikiApi() {
    this.ensureAuthenticated();
    if (!this.connection) throw new UnknownError("Not connected to Azure DevOps");
    return this.connection.getWikiApi();
  }

  /**
   * Get a single work item by ID
   */
  async getWorkItem(id: string): Promise<WorkItem | null> {
    this.ensureAuthenticated();

    try {
      logger.debug(`AzureDevOps: Getting work item ${id}`);

      const numericId = parseInt(id, 10);
      if (Number.isNaN(numericId)) {
        throw new Error(`Invalid work item ID: ${id}`);
      }

      if (!this.witApi) {
        throw new UnknownError("Work Item Tracking API not initialized");
      }

      const workItem = await this.witApi.getWorkItem(
        numericId,
        undefined,
        undefined,
        WorkItemExpand.All,
        this.config.project,
      );

      if (!workItem) {
        logger.warn(`AzureDevOps: Work item ${id} not found`);
        return null;
      }

      return convertWorkItem(workItem);
    } catch (error) {
      const message = sanitizeAzureErrorMessage(error);
      logger.error(`AzureDevOps: Failed to get work item ${id}`, {
        error: message,
      });
      return null;
    }
  }

  /**
   * Create a single task
   */
  async createTask(parentId: string, task: TaskDefinition): Promise<WorkItem> {
    this.ensureAuthenticated();

    try {
      logger.debug(`AzureDevOps: Creating task for parent ${parentId}`, {
        taskTitle: task.title,
        assignTo: task.assignTo,
      });

      const numericParentId = parseInt(parentId, 10);
      if (Number.isNaN(numericParentId)) {
        throw new Error(`Invalid parent ID: ${parentId}`);
      }
      const invalidPredecessor = task.predecessorIds?.find((id) => Number.isNaN(parseInt(id, 10)));
      if (invalidPredecessor !== undefined) {
        throw new Error(`Invalid predecessor work item ID: ${invalidPredecessor}`);
      }

      if (!this.witApi) {
        throw new UnknownError("Work Item Tracking API not initialized");
      }
      // Create work item
      const createdItem = await this.witApi.createWorkItem(
        undefined, // customHeaders
        this.createTaskPatch(numericParentId, task),
        this.config.project,
        this.taskWorkItemType(task),
      );

      logger.info(`AzureDevOps: Created task ${createdItem.id}: ${task.title}`);

      return convertWorkItem(createdItem);
    } catch (error) {
      const message = sanitizeAzureErrorMessage(error);
      logger.error(`AzureDevOps: Failed to create task`, { error: message });
      throw new PlatformError(
        `Failed to create task: ${message}`,
        "azure-devops",
      );
    }
  }

  private createTaskPatch(parentId: number, task: TaskDefinition): TaskPatch {
    const estimateWrite = task.estimateFields?.length
      ? { fields: task.estimateFields }
      : { fields: this.getEstimationDefaults().taskEstimateFields, initializeCompletedWork: true };
    return buildCreateTaskPatch(this.config.organizationUrl, parentId, task, estimateWrite);
  }

  private taskWorkItemType(task: TaskDefinition): string {
    return task.workItemType ?? this.getEstimationDefaults().taskWorkItemType;
  }

  /**
   * Creates the Tasks with Work Item $batch requests of at most MAX_BATCH_OPERATIONS each. A Task
   * linking to another new Task in the same request uses its temporary ID (-1, -2, ...), and one in
   * an earlier request its real ID; Tasks are sent in dependency order to make that possible. A
   * batch isn't transactional: each Task is created or fails on its own.
   */
  async createTasksInBatch(
    parentId: string,
    tasks: BatchTaskDefinition[],
    onTaskCreated?: (task: WorkItem, index: number) => void,
    options: CreateTasksOptions = {},
  ): Promise<Array<WorkItem | undefined>> {
    this.ensureAuthenticated();
    const numericParentId = parseInt(parentId, 10);
    if (Number.isNaN(numericParentId)) throw new PlatformError(`Invalid parent ID: ${parentId}`, "azure-devops");

    const created: Array<WorkItem | undefined> = new Array(tasks.length).fill(undefined);
    const order = dependencyOrder(tasks);
    for (let start = 0; start < order.length; start += MAX_BATCH_OPERATIONS) {
      if (options.signal?.aborted) break;
      const chunk = order.slice(start, start + MAX_BATCH_OPERATIONS);
      const temporaryId = new Map(chunk.map((index, position) => [index, -(position + 1)]));
      const requests = chunk.map((index) => this.batchCreateRequest(numericParentId, tasks, index, temporaryId, created));

      const sent = await this.sendWorkItemBatch(requests, tasks.length);
      if (sent === "unavailable") {
        await this.createOneByOne(parentId, tasks, order.slice(start), created, onTaskCreated, options);
        break;
      }
      const responses = sent === "failed" ? undefined : sent;
      chunk.forEach((index, position) => {
        const response = responses?.[position];
        if (!response || response.code >= 300) {
          if (responses) logger.error(`AzureDevOps: Failed to create task: ${tasks[index]?.title}`, { error: batchErrorMessage(response) });
          return;
        }
        const item = convertWorkItem(JSON.parse(response.body));
        created[index] = item;
        onTaskCreated?.(item, index);
      });
    }

    logger.info(`AzureDevOps: Created ${created.filter(Boolean).length} of ${tasks.length} tasks in batches`);
    return created;
  }

  /** The $batch request creating `tasks[index]`, linked to new predecessors by temporary or real ID. */
  private batchCreateRequest(
    parentId: number,
    tasks: BatchTaskDefinition[],
    index: number,
    temporaryId: Map<number, number>,
    created: Array<WorkItem | undefined>,
  ): WorkItemBatchRequest {
    const { predecessorIndices: _, ...task } = tasks[index] as BatchTaskDefinition;
    const newPredecessorIds = linkedIds(tasks, index, (predecessor) => {
      const inThisRequest = temporaryId.get(predecessor);
      return inThisRequest !== undefined ? String(inThisRequest) : created[predecessor]?.id;
    });
    return {
      method: "PATCH",
      uri: `/${encodeURIComponent(this.config.project)}/_apis/wit/workitems/$${encodeURIComponent(this.taskWorkItemType(task))}?api-version=7.1`,
      headers: { "Content-Type": "application/json-patch+json" },
      body: [
        { op: "add", path: "/id", value: String(temporaryId.get(index)) },
        ...this.createTaskPatch(parentId, { ...task, predecessorIds: [...(task.predecessorIds ?? []), ...newPredecessorIds] }),
      ],
    };
  }

  /**
   * Creates the Tasks at `remaining` (indices of `tasks`) one request each, each as soon as its new
   * predecessors exist. For a server that refused $batch.
   */
  private async createOneByOne(
    parentId: string,
    tasks: BatchTaskDefinition[],
    remaining: number[],
    created: Array<WorkItem | undefined>,
    onTaskCreated: ((task: WorkItem, index: number) => void) | undefined,
    options: CreateTasksOptions,
  ): Promise<void> {
    const pending = new Set(remaining);
    await runAsDependenciesFinish(
      tasks.map((task, index) => (pending.has(index) ? (task.predecessorIndices ?? []).filter((dep) => pending.has(dep)) : [])),
      this.taskConcurrency,
      async (index) => {
        if (!pending.has(index)) return;
        const { predecessorIndices: _, ...task } = tasks[index] as BatchTaskDefinition;
        const newPredecessorIds = linkedIds(tasks, index, (predecessor) => created[predecessor]?.id);
        try {
          const item = await this.createTask(parentId, { ...task, predecessorIds: [...(task.predecessorIds ?? []), ...newPredecessorIds] });
          created[index] = item;
          onTaskCreated?.(item, index);
        } catch (error) {
          logger.error(`AzureDevOps: Failed to create task: ${task.title}`, { error: getErrorMessage(error) });
        }
      },
      { shouldStop: () => options.signal?.aborted === true },
    );
  }

  /**
   * Sends one $batch request through the throttle. "failed" when it failed as a whole (logged), and
   * "unavailable" when the server doesn't support it, after which this adapter stops batching.
   */
  private async sendWorkItemBatch(
    requests: WorkItemBatchRequest[],
    taskCount: number,
  ): Promise<WorkItemBatchResponse[] | "failed" | "unavailable"> {
    const rest = this.connection?.rest;
    if (!rest) throw new UnknownError("Not connected to Azure DevOps");
    const url = `${trimTrailingSlashes(this.config.organizationUrl)}/_apis/wit/$batch?api-version=7.1`;
    try {
      const response = await this.throttle.run(
        async () => {
          const result = await rest.update<{ value?: WorkItemBatchResponse[] }>(url, requests);
          // The REST client answers a 404 with an empty result rather than an error.
          if (result.statusCode === 404) throw Object.assign(new Error("No Work Item $batch endpoint"), { statusCode: 404 });
          // The throttle reads Retry-After from `responseHeaders`.
          return { value: result.result?.value, responseHeaders: result.headers };
        },
        { idempotent: false, method: "workItemBatch" },
      );
      if (!response.value) throw new Error("The batch response had no results");
      return response.value;
    } catch (error) {
      if (refusesBatch(error)) {
        if (!this.batchUnavailable) {
          this.batchUnavailable = true;
          logger.warn("AzureDevOps: this server doesn't support creating Tasks in batches; creating them one request each");
        }
        return "unavailable";
      }
      logger.error(`AzureDevOps: Failed to create ${requests.length} of ${taskCount} tasks in a batch`, {
        error: sanitizeAzureErrorMessage(error),
      });
      return "failed";
    }
  }

  /**
   * Create multiple tasks in parallel, at most `maxConcurrency` at a time
   */
  async createTasksBulk(
    parentId: string,
    tasks: TaskDefinition[],
    onTaskCreated?: (task: WorkItem, index: number) => void,
    options: CreateTasksOptions = {},
  ): Promise<WorkItem[]> {
    this.ensureAuthenticated();

    const concurrency = this.taskConcurrency;
    logger.debug(
      `AzureDevOps: Creating ${tasks.length} tasks for parent ${parentId} (concurrency: ${concurrency})`,
    );

    const results: (WorkItem | null)[] = new Array(tasks.length).fill(null);

    await runWithConcurrency(tasks, concurrency, async (task, taskIndex) => {
      try {
        const created = await this.createTask(parentId, task);
        results[taskIndex] = created;
        onTaskCreated?.(created, taskIndex);
      } catch (error) {
        logger.error(`AzureDevOps: Failed to create task: ${task.title}`, {
          error,
        });
      }
    }, { shouldStop: () => options.signal?.aborted === true });

    const createdTasks = results.filter((r): r is WorkItem => r !== null);

    logger.info(
      `AzureDevOps: Created ${createdTasks.length} of ${tasks.length} tasks`,
    );

    return createdTasks;
  }

  getEstimationDefaults(): EstimationDefaults {
    return AZURE_DEVOPS_ESTIMATION_DEFAULTS;
  }

  /**
   * Get platform metadata
   */
  getPlatformMetadata(): PlatformMetadata {
    return {
      name: "Azure DevOps",
      version: "7.0",
      features: ["query", "create", "update", "delete", "relations"],
      connected: this.authenticated && !this.credentialsRejected,
    };
  }

  /**
   * Test connection
   */
  async testConnection(): Promise<boolean> {
    try {
      if (!this.witApi) {
        return false;
      }

      await this.witApi.queryByWiql(
        {
          query:
            "SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project",
        },
        { project: this.config.project },
        false,
        1,
      );

      logger.info("Connection test succeeded");
      return true;
    } catch (error) {
      logger.debug(getErrorMessage(error));
      return false;
    }
  }

  /**
   * Get child work items
   */
  async getChildren(parentId: string): Promise<WorkItem[]> {
    this.ensureAuthenticated();

    try {
      const numericId = parseInt(parentId, 10);
      if (Number.isNaN(numericId)) {
        throw new UnknownError(`Invalid parent ID: ${parentId}`);
      }

      if (!this.witApi) {
        throw new UnknownError("Work Item Tracking API not initialized");
      }

      const parent = await this.witApi.getWorkItem(
        numericId,
        undefined,
        undefined,
        WorkItemExpand.Relations,
        this.config.project,
      );

      if (!parent?.relations) {
        return [];
      }

      const childIds: number[] = [];
      for (const relation of parent.relations) {
        if (relation.rel === "System.LinkTypes.Hierarchy-Forward") {
          const url = relation.url || "";
          const match = url.match(/\/(\d+)$/);
          if (match?.[1]) {
            childIds.push(parseInt(match[1], 10));
          }
        }
      }

      if (childIds.length === 0) {
        return [];
      }

      if (!this.witApi) {
        throw new UnknownError("Work Item Tracking API not initialized");
      }

      const children = await this.witApi.getWorkItems(
        childIds,
        undefined,
        undefined,
        WorkItemExpand.All,
        WorkItemErrorPolicy.Fail,
        this.config.project,
      );

      return children
        .filter((c) => c !== null)
        .map((c) => convertWorkItem(c));
    } catch (error) {
      logger.error(`AzureDevOps: Failed to get children for ${parentId}`, {
        error,
      });
      return [];
    }
  }

  /**
   * Create a dependency link between two work items
   * @param dependentId - The ID of the task that depends on another
   * @param predecessorId - The ID of the task that must be completed first
   */
  async createDependencyLink(
    dependentId: string,
    predecessorId: string,
  ): Promise<void> {
    this.ensureAuthenticated();

    try {
      logger.debug(
        `AzureDevOps: Creating dependency link: ${dependentId} depends on ${predecessorId}`,
      );

      const numericDependentId = parseInt(dependentId, 10);
      const numericPredecessorId = parseInt(predecessorId, 10);

      if (Number.isNaN(numericDependentId)) {
        throw new Error(`Invalid dependent work item ID: ${dependentId}`);
      }
      if (Number.isNaN(numericPredecessorId)) {
        throw new Error(`Invalid predecessor work item ID: ${predecessorId}`);
      }

      const patchDocument = buildDependencyLinkPatch(
        this.config.organizationUrl,
        numericPredecessorId,
      );

      if (!this.witApi) {
        throw new UnknownError("Work Item Tracking API not initialized");
      }

      await this.witApi.updateWorkItem(
        undefined, // customHeaders
        patchDocument,
        numericDependentId,
        this.config.project,
      );

      logger.info(
        `AzureDevOps: Created dependency link: ${dependentId} -> ${predecessorId}`,
      );
    } catch (error) {
      const message = sanitizeAzureErrorMessage(error);
      logger.error(
        `AzureDevOps: Failed to create dependency link between ${dependentId} and ${predecessorId}`,
        { error: message },
      );
      throw new PlatformError(
        `Failed to create dependency link: ${message}`,
        "azure-devops",
      );
    }
  }

  /**
   * List saved queries in the project, optionally scoped to a folder path prefix.
   */
  async listSavedQueries(folder?: string): Promise<SavedQueryInfo[]> {
    this.ensureAuthenticated();

    if (!this.witApi) {
      throw new UnknownError("Work Item Tracking API not initialized");
    }

    // Depth 2: top-level folders (My Queries, Shared Queries) + their immediate children
    const roots = await this.witApi.getQueries(
      this.config.project,
      QueryExpand.None,
      2,
    );

    if (!roots) return [];

    const results: SavedQueryInfo[] = [];

    const flatten = (items: QueryHierarchyItem[]) => {
      for (const item of items) {
        if (item.isFolder) {
          if (item.children) flatten(item.children);
        } else {
          const itemPath = item.path ?? item.name ?? "";
          if (!folder || itemPath.startsWith(folder)) {
            results.push({
              id: item.id ?? "",
              name: item.name ?? "",
              path: itemPath,
              isPublic: item.isPublic ?? false,
            });
          }
        }
      }
    };

    flatten(roots);
    return results;
  }

  async getFieldSchemas(workItemType?: string): Promise<ADoFieldSchema[]> {
    this.ensureAuthenticated();

    if (!this.witApi) {
      throw new UnknownError("Work Item Tracking API not initialized");
    }

    const profileKey = `${this.config.organizationUrl}::${this.config.project}`;

    if (workItemType) {
      return this.fieldSchemaService.getFieldsForType(
        this.witApi,
        this.config.project,
        workItemType,
        profileKey,
      );
    }

    return this.fieldSchemaService.getAllFields(
      this.witApi,
      this.config.project,
      profileKey,
    );
  }

  /**
   * Returns the list of work item type names available in the project.
   */
  async getWorkItemTypes(): Promise<string[]> {
    this.ensureAuthenticated();

    if (!this.witApi) {
      throw new UnknownError("Work Item Tracking API not initialized");
    }

    const types = await this.witApi.getWorkItemTypes(this.config.project);
    return types.map((t) => t.name).filter((n): n is string => !!n).sort();
  }

  /**
   * Returns the available state names for a given work item type in the project.
   */
  async getStatesForWorkItemType(workItemType: string): Promise<string[]> {
    this.ensureAuthenticated();

    if (!this.witApi) {
      throw new UnknownError("Work Item Tracking API not initialized");
    }

    const states = await this.witApi.getWorkItemTypeStates(this.config.project, workItemType);
    return states.map((s) => s.name).filter((n): n is string => !!n);
  }

  /**
   * Returns all area paths in the project as flat strings (e.g. "MyProject\\Backend\\API").
   */
  async getAreaPaths(): Promise<string[]> {
    this.ensureAuthenticated();

    if (!this.witApi) {
      throw new UnknownError("Work Item Tracking API not initialized");
    }

    const root = await this.witApi.getClassificationNode(
      this.config.project,
      TreeStructureGroup.Areas,
      undefined,
      10, // depth
    );
    return flattenClassificationNode(root, this.config.project);
  }

  /**
   * Returns all iteration paths in the project as flat strings.
   */
  async getIterationPaths(): Promise<string[]> {
    this.ensureAuthenticated();

    if (!this.witApi) {
      throw new UnknownError("Work Item Tracking API not initialized");
    }

    const root = await this.witApi.getClassificationNode(
      this.config.project,
      TreeStructureGroup.Iterations,
      undefined,
      10, // depth
    );
    return flattenClassificationNode(root, this.config.project);
  }

  /**
   * Returns team names in the project.
   */
  async getTeams(): Promise<string[]> {
    this.ensureAuthenticated();

    if (!this.connection) {
      throw new UnknownError("Not connected to Azure DevOps");
    }

    const coreApi = await this.connection.getCoreApi();
    const teams = await coreApi.getTeams(this.config.project, false, 1000);
    return teams.map((t) => t.name).filter((n): n is string => !!n).sort();
  }

  /**
   * Build WIQL query from filter criteria.
   *
   * Kept as a thin wrapper for existing tests and internal callers; the query
   * planning implementation lives in work-item-query.ts.
   */
  buildWiqlQuery(filter: FilterCriteria): string {
    return buildWorkItemWiqlQuery(filter, this.config.project);
  }

  /**
   * Ensure authenticated before operations
   */
  private ensureAuthenticated(): void {
    if (!this.authenticated || !this.witApi) {
      throw new PlatformError(
        "Not authenticated. Call authenticate() first.",
        "azure-devops",
      );
    }
  }
}

function extractAzureErrorMessage(error: unknown): string {
  const raw = getErrorMessage(error);
  try {
    const trimmed = raw.trimStart(); // Azure responses sometimes start with a BOM
    if (trimmed.startsWith("{")) {
      const parsed = JSON.parse(trimmed) as { message?: unknown };
      if (typeof parsed.message === "string" && parsed.message.length > 0) {
        return parsed.message;
      }
    }
  } catch {
    // not JSON — fall through
  }
  return raw;
}

/**
 * Keeps Azure DevOps errors actionable while preventing credential-like values
 * and terminal control characters from reaching logs or user-facing output.
 */
function sanitizeAzureErrorMessage(error: unknown): string {
  return extractAzureErrorMessage(error)
    // Azure errors can include HTTP header/query fragments; retain the key but redact its value.
    .replace(
      /(\b(?:access[_-]?token|token|pat|api[-_]?key|authorization|secret|password)\b\s*(?:=|:)\s*(?:Bearer\s+)?)(["']?)[^\s,;"'}\]]+\2/gi,
      "$1[REDACTED]",
    )
    .replace(
      /([?&](?:access[_-]?token|token|pat|api[-_]?key|authorization|secret|password)=)[^&#\s]+/gi,
      "$1[REDACTED]",
    )
    // biome-ignore lint/suspicious/noControlCharactersInRegex: strips terminal control characters from remote error text
    .replace(/[\x00-\x1f\x7f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Recursively flattens a WorkItemClassificationNode tree into path strings.
 * The root node represents the project itself, so the root path is just the project name.
 */
function flattenClassificationNode(
  node: import("azure-devops-node-api/interfaces/WorkItemTrackingInterfaces").WorkItemClassificationNode,
  parentPath: string,
): string[] {
  const paths: string[] = [parentPath];
  if (node.children) {
    for (const child of node.children) {
      if (child.name) {
        const childPath = `${parentPath}\\${child.name}`;
        paths.push(...flattenClassificationNode(child, childPath));
      }
    }
  }
  return paths;
}

/**
 * Task indices with every Task after the Tasks it depends on (by `predecessorIndices`), otherwise in
 * input order. A predecessor index out of range, or one closing a cycle, is ignored for ordering.
 */
function dependencyOrder(tasks: BatchTaskDefinition[]): number[] {
  const order: number[] = [];
  const visited = new Set<number>();
  const visit = (index: number) => {
    if (visited.has(index)) return;
    visited.add(index);
    for (const predecessor of tasks[index]?.predecessorIndices ?? []) {
      if (predecessor >= 0 && predecessor < tasks.length) visit(predecessor);
    }
    order.push(index);
  };
  for (let index = 0; index < tasks.length; index++) visit(index);
  return order;
}

/**
 * The IDs to link `tasks[index]` to for its new predecessors, from `idOf`. A predecessor without an
 * ID (it wasn't created) is left out with a warning.
 */
function linkedIds(
  tasks: BatchTaskDefinition[],
  index: number,
  idOf: (predecessor: number) => string | undefined,
): string[] {
  return (tasks[index]?.predecessorIndices ?? []).flatMap((predecessor) => {
    const id = idOf(predecessor);
    if (id !== undefined) return [id];
    logger.warn(`Cannot link "${tasks[index]?.title}" to "${tasks[predecessor]?.title}": that Task wasn't created`);
    return [];
  });
}

/**
 * Whether a failed $batch request means the server doesn't support it: no such endpoint (404), or an
 * API version it doesn't know (an Azure DevOps Server older than 2022 answers 7.1 with
 * VssVersionOutOfRangeException).
 */
function refusesBatch(error: unknown): boolean {
  const status = (error as { statusCode?: number } | undefined)?.statusCode;
  if (status === 404) return true;
  return status === 400 && /VersionOutOfRange|api-version|out of range/i.test(getErrorMessage(error));
}

function batchErrorMessage(response: WorkItemBatchResponse | undefined): string {
  if (!response) return "no response for this Task";
  try {
    const body = JSON.parse(response.body) as { message?: string; errorMessage?: string; value?: { Message?: string } };
    return `HTTP ${response.code}: ${body.message ?? body.errorMessage ?? body.value?.Message ?? response.body}`;
  } catch {
    return `HTTP ${response.code}: ${response.body}`;
  }
}
