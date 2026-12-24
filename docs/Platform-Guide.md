# Platform Guide

Setup and configuration guide for the work item platforms Atomize supports.

## Table of Contents

- [Overview](#overview)
- [Azure DevOps](#azure-devops)
- [GitHub Copilot (AI)](#github-copilot-ai)
- [Mock Platform](#mock-platform)
- [Adding New Platforms](#adding-new-platforms)

---

## Overview

<!-- atomize:section platform-support -->

Atomize reads Parent Work Items and creates Tasks through a Platform Adapter. Connected workflows currently support **Azure DevOps Services**, at `https://dev.azure.com/{organization}` or `https://{organization}.visualstudio.com`. Azure DevOps Server (on-premises) is not supported.

| Platform | Use it for | Connection Profile |
|----------|------------|--------------------|
| Azure DevOps Services | Live Preview, Online Validation, Grounding, and Task creation | Required |
| Mock | Mock Preview, plus CLI dry runs against sample Parent Work Items | Not needed |

Mock Preview runs offline in VS Code<!-- atomize:feature studio -->, Atomize Studio,<!-- /atomize:feature --> and the CLI against a Mock Parent you enter. It never connects to a platform or creates Tasks. In the CLI, `atomize generate <template> --platform mock` also dry-runs a Template against built-in sample Parent Work Items: see [Mock Platform](#mock-platform).

GitHub Copilot drafts and improves Templates. It is not a work item platform and does not use a Connection Profile: Atomize uses your locally signed-in Copilot account.

<!-- /atomize:section -->

---

## Azure DevOps

Complete setup guide for Azure DevOps Services.

### Prerequisites

- Azure DevOps organization and project
- Personal Access Token (PAT) with Work Items permissions
- Node.js 22+ or Bun runtime

### Quick Start

1. **Get your organization URL and project name**

   Your Azure DevOps URL looks like:
   ```
   https://dev.azure.com/{organization}
   ```

   Example: `https://dev.azure.com/contoso`

2. **Create a Personal Access Token (PAT)**

   - Go to `https://dev.azure.com/{organization}/_usersSettings/tokens`
   - Click "New Token"
   - Set scopes: **Work Items (Read, Write)**
   - Optionally add **Wiki (Read)** to use wiki pages as [Reference Documents](./Template-Creation.md#reference-documents)
   - Copy the token (you won't see it again!)

3. **Save a connection profile**

   Interactive (recommended for local setup):
   ```bash
   atomize auth add work-ado
   # Prompts for org URL, project, team, and PAT
   # Set as default when prompted
   ```

   Non-interactive for CI/CD (use `--pat-stdin` to avoid token exposure in env vars):
   ```bash
   echo "$AZURE_DEVOPS_PAT" | atomize auth add ci \
     --org-url https://dev.azure.com/myorg \
     --project MyProject \
     --team MyTeam \
     --default \
     --pat-stdin
   ```

4. **Test connection**

   ```bash
   atomize auth test work-ado
   ```

### Configuration

Credentials are managed as named profiles using the `auth` commands. PATs are stored in the OS keychain when available. If the keychain is unavailable, `--insecure-storage` explicitly opts into an insecure local file fallback under `~/.atomize/`.

**Add a profile:**
```bash
atomize auth add <name>
```

**Use a specific profile for generate:**
```bash
atomize generate template:backend-api --profile work-ado
```

**Set a profile as default (used when `--profile` is not specified):**
```bash
atomize auth use work-ado
```

**Select a profile via environment variable:**
```bash
export ATOMIZE_PROFILE=work-ado
atomize generate template:backend-api
```

**Multiple profiles example:**
```bash
atomize auth add personal --org-url https://dev.azure.com/personal-org ...
atomize auth add work     --org-url https://dev.azure.com/work-org ...

atomize generate template.yaml --profile personal
atomize generate template.yaml --profile work
```

### PAT Permissions

Your Personal Access Token needs these scopes:

| Scope | Access Level | Required |
|-------|--------------|----------|
| Work Items | Read | ✅ Yes |
| Work Items | Write | ✅ Yes |
| Project and Team | Read | For Grounding |
| Wiki | Read | For wiki Reference Documents |

See [Auth Guide - Required Permissions](./Auth-Guide.md#required-permissions) for when each scope is needed.

**Minimum permissions:**
- Read work items
- Write work items
- Create work item links

### Azure DevOps Concepts

#### Work Item Types

Default Azure DevOps work item types:

```yaml
filter:
  workItemTypes:
    - "User Story"           # Scrum
    - "Product Backlog Item" # Agile
    - "Bug"
    - "Task"
    - "Epic"
    - "Feature"
```

#### States

Common work item states:

```yaml
filter:
  states:
    - "New"        # Just created
    - "Active"     # In progress
    - "Resolved"   # Completed, awaiting verification
    - "Closed"     # Verified and done
    - "Removed"    # Cancelled
```

#### Area Paths

Organize work items by product area:

```yaml
filter:
  areaPaths:
    - "MyProject\\Backend"
    - "MyProject\\Frontend"
    - "MyProject\\Infrastructure"
```

#### Iteration Paths

Organize work items by sprint/iteration:

```yaml
filter:
  iterations:
    - "MyProject\\Sprint 23"
    - "MyProject\\Sprint 24"
```

### WIQL Queries

Azure DevOps uses Work Item Query Language (WIQL) for filtering.

**Basic query structure:**
```sql
SELECT [System.Id] 
FROM WorkItems 
WHERE [System.TeamProject] = 'MyProject'
  AND [System.WorkItemType] = 'User Story'
  AND [System.State] = 'New'
```

**Template filter to WIQL:**

Template:
```yaml
filter:
  workItemTypes: ["User Story"]
  states: ["New", "Active"]
  tags:
    include: ["backend"]
```

Generated WIQL:
```sql
SELECT [System.Id] 
FROM WorkItems 
WHERE [System.TeamProject] = 'MyProject'
  AND [System.WorkItemType] IN ('User Story')
  AND [System.State] IN ('New', 'Active')
  AND [System.Tags] CONTAINS 'backend'
```

### Custom Fields

Azure DevOps supports custom fields for work items.

**Common custom fields:**

```yaml
filter:
  customFields:
    - field: "Custom.Team"
      operator: "equals"
      value: "Platform Engineering"
    
    - field: "Custom.Complexity"
      operator: "greaterThan"
      value: 3
    
    - field: "Microsoft.VSTS.Common.Priority"
      operator: "lessThan"
      value: 3
```

**Field reference format:**
- System fields: `System.FieldName` (e.g., `System.State`)
- Microsoft fields: `Microsoft.VSTS.*.FieldName`
- Custom fields: `Custom.FieldName`

**Common system fields:**
- `System.Id` - Work item ID
- `System.Title` - Title
- `System.State` - Current state
- `System.WorkItemType` - Type
- `System.AssignedTo` - Assigned user
- `System.Tags` - Tags (semicolon-separated)
- `System.AreaPath` - Area path
- `System.IterationPath` - Iteration path
- `System.CreatedDate` - Creation date
- `System.ChangedDate` - Last modified date

**Common Microsoft fields:**
- `Microsoft.VSTS.Scheduling.StoryPoints` - Story points
- `Microsoft.VSTS.Scheduling.RemainingWork` - Remaining work (hours)
- `Microsoft.VSTS.Common.Priority` - Priority (1-5)
- `Microsoft.VSTS.Common.Activity` - Activity type
- `Microsoft.VSTS.Common.BacklogPriority` - Backlog priority

<!-- atomize:section platform-task-creation -->

### Task Creation

When creating tasks, Atomize sets these fields:

```yaml
# Task definition
tasks:
  - title: "Implement API"
    description: "Implementation details"
    estimationPercent: 40
    tags: ["backend", "api"]
    activity: "Development"
    assignTo: "john@company.com"
    priority: 2
```

Maps to Azure DevOps fields:
- `System.Title` ← title
- `System.Description` ← description
- `Microsoft.VSTS.Scheduling.RemainingWork` and `Microsoft.VSTS.Scheduling.OriginalEstimate` ← the Task Estimate (see below); `Microsoft.VSTS.Scheduling.CompletedWork` is set to `0`
- `System.Tags` ← tags (joined with "; ")
- `Microsoft.VSTS.Common.Activity` ← activity
- `System.AssignedTo` ← assignTo
- `Microsoft.VSTS.Common.Priority` ← priority

Tasks are created as the `Task` work item type unless the Template sets `taskType`.

#### How the Task Estimate is calculated

1. **Read the Parent Estimate.** Without `estimation.source`, Atomize uses the first of these fields that has a value: `Microsoft.VSTS.Scheduling.StoryPoints` (Agile), `Microsoft.VSTS.Scheduling.Effort` (Scrum), `Microsoft.VSTS.Scheduling.Size` (CMMI), then `Microsoft.VSTS.Scheduling.OriginalEstimate` (Parent Work Items estimated directly in hours). With `estimation.source` set, only that field is read, with no fallback. It can be any writable number field, or a single-line text or picklist field such as a T-shirt size.
2. **Convert it to hours.** `estimation.conversion` applies a `factor` (e.g. 1 point = 4 hours) or a `table` (e.g. `L: 20`). With `multipliers: true`, values such as `0.3XL` are also accepted. Without a conversion, a numeric Parent Estimate is used as hours one-to-one.
3. **Split it across the tasks** by `estimationPercent`. If the percentages don't add up to 100%, `estimation.normalize` decides whether they are scaled. Then `rounding` and `minimumTaskEstimate` are applied.

When a Parent Work Item has no estimate, or its value isn't covered by the conversion, its tasks are still created with blank estimates and a warning is reported. Set `ifParentHasNoEstimation: skip` to skip the Parent Work Item instead, or `use-default` together with `defaultParentEstimation`.

To write the estimate somewhere else, set `estimation.targetFields`. It replaces the default fields: the value is written as calculated, and `CompletedWork` is left alone. Target fields must be writable number fields that aren't picklists; Online Validation reports anything else as an error. When you pick target fields in the CLI wizard<!-- atomize:feature studio --> or Studio<!-- /atomize:feature -->, `System.*` fields and fields in `Microsoft.VSTS.Common.*` (priority, stack rank, business value, ...) are left out, because those don't hold effort. If you type one in, Online Validation warns.

See the [estimation field reference](https://atomize-docs.pages.dev/schema#template.estimation) for every option.

<!-- /atomize:section -->

### Troubleshooting

<!-- atomize:section platform-troubleshooting -->

#### Authentication Failures

**Problem:** `Authentication failed: 401 Unauthorized`

**Solutions:**
1. Verify PAT hasn't expired: rotate it with `atomize auth rotate <name>`
2. Check PAT has correct scopes (Work Items Read/Write)
3. Verify organization URL format: `https://dev.azure.com/org`
4. Don't include project in organization URL
5. Test the profile: `atomize auth test <name>`

#### No Work Items Found

**Problem:** `Found 0 Parent Work Items matching filter criteria`

**Solutions:**
1. Check work item types match your project's process template
2. Verify states exist in your project
3. Check area/iteration paths are correct (case-sensitive)
4. Test with mock platform first:
   ```bash
   atomize generate template:backend-api --platform mock
   ```

#### Permission Errors

**Problem:** `Failed to create task: Access Denied`

**Solutions:**
1. Verify PAT has Write permissions
2. Check project permissions (Project Contributor role)
3. Verify you can create work items manually in the web UI

#### Connection Timeouts

**Problem:** `Request timeout` or `ECONNRESET`

**Solutions:**
1. Check network connectivity
2. Verify organization URL is accessible
3. Check whether a corporate proxy or firewall blocks your Azure DevOps organization

<!-- /atomize:section -->

---

## GitHub Copilot (AI)

GitHub Copilot drafts Templates for `template create --ai`. It is not a work item platform and does not use a Connection Profile: Atomize runs the Copilot SDK's bundled runtime with the locally signed-in user's subscription.

### Usage

```bash
atomize template create --ai
atomize template create --ai --ground --profile work-ado  # grounded with ADO context
```

See [Template Creation - AI-Assisted Drafts](./Template-Creation.md#ai-assisted-drafts) for the full workflow.

---

<!-- atomize:section platform-mock -->

## Mock Platform

The mock platform provides sample data for testing and development.

### Usage

```bash
atomize generate template:backend-api --platform mock
```

### Features

- No configuration required
- Sample Work Items with various states and tags
- Simulated network delays
- Perfect for template development and testing

### Sample Data

The mock platform includes 7 sample Parent Work Items:

```
STORY-001: Implement user authentication API
  State: New, Tags: backend, api, security
  Estimation: 8 points

STORY-002: Create user profile dashboard
  State: Active, Tags: frontend, react, ui
  Estimation: 5 points

STORY-003: Implement payment processing
  State: New, Tags: backend, api, payment
  Estimation: 13 points

STORY-004: Add search functionality
  State: Approved, Tags: fullstack, search, api, frontend
  Estimation: 8 points

STORY-005: Optimize database queries
  State: New, Tags: backend, database, performance
  Estimation: 3 points

STORY-006: Mobile responsive design
  State: New, Tags: frontend, mobile, css
  Estimation: 5 points

STORY-007: Implement data export feature
  State: Active, Tags: backend, api, export
  Estimation: 8 points (has 1 existing task)
```

### Testing Workflows

**1. Template Development:**
```bash
# Create template
atomize template create --scratch --save-as test-template

# Test with mock data
atomize generate test-template.yaml --platform mock

# Iterate until satisfied
```

**2. Filter Testing:**
```bash
# Test different filters
atomize generate test-template.yaml --platform mock

# Check which Parent Work Items match
# Adjust filter criteria
# Repeat
```

**3. CI/CD Testing:**
```yaml
# .github/workflows/test.yml
- name: Test Templates
  run: |
    for template in templates/*.yaml; do
      atomize validate "$template"
      atomize generate "$template" --platform mock
    done
```

<!-- /atomize:section -->

---

## Adding New Platforms

Want to add support for Jira, GitHub, or another platform? Here's how.

### Architecture

All platforms implement the `IPlatformAdapter` interface:

```typescript
interface IPlatformAdapter {
  authenticate(config?: AuthConfig): Promise<void>;
  queryWorkItems(filter: FilterCriteria): Promise<WorkItem[]>;
  createTask(parentId: string, task: TaskDefinition): Promise<WorkItem>;
  createTasksBulk(
    parentId: string,
    tasks: TaskDefinition[],
    onTaskCreated?: (task: WorkItem, index: number) => void,
    options?: { signal?: AbortSignal },
  ): Promise<WorkItem[]>;
  getPlatformMetadata(): PlatformMetadata;
  
  // Optional methods
  getWorkItem?(id: string): Promise<WorkItem | null>;
  testConnection?(): Promise<boolean>;
  getChildren?(parentId: string): Promise<WorkItem[]>;
  updateWorkItem?(id: string, updates: Partial<WorkItem>): Promise<WorkItem>;
  deleteWorkItem?(id: string): Promise<boolean>;
  createDependencyLink?(dependentId: string, predecessorId: string): Promise<void>;

  // Optional capability flag
  readonly createsDependencyLinksWithTasks?: boolean;
}
```

### Creating Tasks and dependency links

Generation calls `createTasksBulk` once per Parent, or once per Task when it links dependencies on create (see below). Your adapter must:

- Return the Tasks it created in the same order as `tasks`, leaving out any that failed. A failed Task must not fail the whole call.
- Call `onTaskCreated` for each created Task with that Task's **index in `tasks`**. Generation uses the index to match created Work Items back to Template tasks, so it can link dependencies correctly even when an earlier Task failed.
- Stop starting Tasks once `options.signal` is aborted (the run was cancelled or timed out), and return the Tasks already created. Pass `shouldStop: () => options.signal?.aborted === true` to `runWithConcurrency`.
- Keep its own requests in flight under a limit. Start the next Task as soon as one finishes, instead of waiting for a whole batch. `runWithConcurrency` in `atomize-core/src/utils/concurrency.ts` does this.

Your adapter can create `dependsOn` links in one of two ways:

| Adapter declares | What generation does |
|---|---|
| `createsDependencyLinksWithTasks: true` | Creates each Task as soon as its own predecessors exist, with at most `taskConcurrency` (default 5) in flight. Each Task's `predecessorIds` holds the IDs of its already-created predecessors, and your adapter links them as part of creating the Task, with no extra request. |
| Only `createDependencyLink` | Creates all of a Parent's Tasks in one call, then calls `createDependencyLink` once per link. |
| Neither | Creates the Tasks and logs a warning that dependencies weren't linked. |

If the platform's API lets one create request carry links, prefer the first way: it saves one request per link. If a predecessor failed to create, its dependent is still created, just without that link.

Linking on create makes a dependency chain's Tasks wait for each other, so a long chain would take longer than creating everything at once. When the adapter also has `createDependencyLink`, generation picks per Parent whichever takes fewer rounds of requests:

- **Links on create:** the length of the longest chain.
- **Create, then link:** ⌈Tasks / `taskConcurrency`⌉ + ⌈links / dependency concurrency⌉.

A tie goes to linking on create, which sends fewer requests. Without `createDependencyLink`, it always links on create.

### Rate limits

If the platform throttles clients, handle it inside the adapter so every request in a run shares one policy. The Azure DevOps adapter is the model to follow (`request-throttle.ts`):

- Retry HTTP 429 after the `Retry-After` delay.
- Retry 503 only for reads, because a write can return 503 after it was applied, and retrying it could create a duplicate Task.
- Treat `Retry-After` on a successful response as a signal to slow down.
- Once throttled, lower the number of requests in flight until the platform has been quiet for a while (five minutes for Azure DevOps, matching its sliding rate-limit window). Hosts that reuse an adapter across runs carry that state over, which is intended: the limit is per user, not per run.

### Steps to Add a Platform

#### 1. Create Adapter Class

```typescript
// src/platforms/adapters/jira/jira.adapter.ts
import { IPlatformAdapter } from "@platforms/interfaces/platform.interface";

export interface JiraConfig extends PlatformConfig {
  baseUrl: string;
  email: string;
  apiToken: string;
  projectKey: string;
}

export class JiraAdapter implements IPlatformAdapter {
  constructor(private config: JiraConfig) {}
  
  async authenticate(config?: AuthConfig): Promise<void> {
    // Implement authentication
  }
  
  async queryWorkItems(filter: FilterCriteria): Promise<WorkItem[]> {
    // Convert filter to JQL
    // Query Jira API
    // Convert results to WorkItem[]
  }
  
  async createTask(parentId: string, task: TaskDefinition): Promise<WorkItem> {
    // Create subtask in Jira
  }
  
  // ... implement other methods
}
```

#### 2. Add to Platform Factory

```typescript
// src/platforms/platform-factory.ts
import { JiraAdapter } from "./adapters/jira/jira.adapter";

export class PlatformFactory {
  static create(type: PlatformType, config?: PlatformConfig): IPlatformAdapter {
    switch (type) {
      case "jira":
        return new JiraAdapter(config as JiraConfig);
      // ... other cases
    }
  }
}
```

#### 3. Add Configuration Helper

```typescript
// src/config/jira.config.ts
export async function getJiraConfigInteractive(): Promise<JiraConfig> {
  const answers = await inquirer.prompt([
    {
      type: "input",
      name: "baseUrl",
      message: "Jira base URL (e.g., https://yourcompany.atlassian.net):",
    },
    {
      type: "input",
      name: "email",
      message: "Email:",
    },
    {
      type: "password",
      name: "apiToken",
      message: "API Token:",
    },
    {
      type: "input",
      name: "projectKey",
      message: "Project key:",
    },
  ]);
  
  return {
    type: "jira",
    ...answers,
  };
}
```

#### 4. Update Types

```typescript
// src/platforms/interfaces/platform.interface.ts
export type PlatformType = 
  | "mock" 
  | "azure-devops" 
  | "jira"        // Add new type
  | "github";
```

#### 5. Write Tests

```typescript
// src/platforms/adapters/jira/jira.test.ts
describe("JiraAdapter", () => {
  test("should authenticate with valid credentials", async () => {
    // Test implementation
  });
  
  test("should query issues with JQL", async () => {
    // Test implementation
  });
  
  // More tests...
});
```

#### 6. Add Documentation

Update this guide with:
- Setup instructions
- Configuration options
- Field mappings
- Examples
- Troubleshooting

### Field Mapping

Each platform has different field names. Map them to the common `WorkItem` interface:

```typescript
private convertToWorkItem(jiraIssue: JiraIssue): WorkItem {
  return {
    id: jiraIssue.key,                    // PROJ-123
    title: jiraIssue.fields.summary,
    type: this.mapIssueType(jiraIssue.fields.issuetype.name),
    state: jiraIssue.fields.status.name,
    assignedTo: jiraIssue.fields.assignee?.emailAddress,
    estimation: jiraIssue.fields.customfield_10016, // Story points
    tags: jiraIssue.fields.labels,
    description: jiraIssue.fields.description,
    priority: this.mapPriority(jiraIssue.fields.priority.name),
    platformSpecific: jiraIssue,          // Keep original data
  };
}
```

### Contributing

See [CONTRIBUTING.md](../CONTRIBUTING.md) for guidelines on submitting new platform adapters.

---

## Platform Comparison

| Feature | Azure DevOps | Mock |
|---------|--------------|------|
| Authentication | PAT | None |
| Work Items | ✅ | ✅ |
| Custom Fields | ✅ | ✅ |
| Bulk Creation | ✅ | ✅ |
| Work Item Links | ✅ | ✅ |
| Query Language | WIQL | Simple |
| Real-time | ✅ | ✅ |

---

## See Also

- [Auth Guide](./Auth-Guide.md) - Credential storage, profile resolution, and CI/CD setup
- [CLI Reference](./Cli-Reference.md) - Command-line usage
- [Schema Reference](https://atomize-docs.pages.dev/schema) - YAML fields and constraints
- [Template Reference](./Template-Reference.md) - Behaviour and worked examples
- [Examples](../examples/) - Real-world examples
