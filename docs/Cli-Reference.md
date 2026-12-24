# Atomize CLI Reference

Complete command-line interface documentation for Atomize.

## Table of Contents

- [Installation](#installation)
- [Global Options](#global-options)
- [Commands Overview](#commands-overview)
- [Command Reference](#command-reference)
  - [auth](#auth)
  - [generate](#generate)
  - [preview](#preview)
  - [fields](#fields)
  - [validate](#validate)
  - [template create](#template-create)
  - [template improve](#template-improve)
  - [template list](#template-list)
  - [template install](#template-install)
  - [template remove](#template-remove)
  - [template resolve](#template-resolve)
  - [template metadata](#template-metadata)
  - [template migrate](#template-migrate)
  - [queries list](#queries-list)
- [Configuration](#configuration)
- [Interactive Prompts & Navigation](#interactive-prompts--navigation)
- [Examples](#examples)
- [Troubleshooting](#troubleshooting)

---

<!-- atomize:section cli-overview -->

## Installation

```bash
# Global installation (recommended)
npm install -g @sppg2001/atomize

# Verify installation
atomize --version

# Show help
atomize --help
```

**Aliases:** Both `atomize` and `atom` work as the CLI command.

---

## Global Options

These options work with any command:

| Option | Description |
|--------|-------------|
| `--version` | Print the installed version |
| `--help` | Show help for a command |
| `--env-file <path>` | Load environment variables from a file before running the command (shell environment takes precedence over file values) |

---

## Commands Overview

| Command | Alias | Description |
|---------|-------|-------------|
| `auth` | - | Manage named connection profiles |
| `auth add` | - | Add a new connection profile |
| `auth list` | `auth ls` | List all saved profiles |
| `auth use` | - | Set a profile as the default |
| `auth remove` | `auth rm` | Remove a profile |
| `auth test` | - | Test connectivity for a profile |
| `auth rotate` | - | Replace the PAT for a profile |
| `generate` | `gen` | Generate tasks from Work Items using a template |
| `preview` | - | Inspect template field requirements or simulate task generation against Mock Parent data |
| `fields` | - | Browse Azure DevOps work item fields |
| `fields list` | `fields ls` | List available fields for the current project or work item type |
| `validate` | - | Validate a template file |
| `template` | `tpl` | Template management commands |
| `template create` | - | Create a new template interactively or with AI |
| `template improve` | - | Propose an AI improvement to an existing template and review it before saving |
| `template list` | `template ls` | List available templates and mixins from the catalog |
| `template install` | - | Install a template or mixin from a local file or HTTPS URL |
| `template remove` | `template rm` | Remove a user-installed template or mixin |
| `template resolve` | - | Resolve a composed template and print the merged result |
| `template metadata` | - | Read Azure DevOps project metadata as JSON, for visual template authoring surfaces |
| `template migrate` | - | Move catalog items from the legacy storage folder to the current catalog |
| `queries` | - | Browse Azure DevOps saved queries |
| `queries list` | `queries ls` | List saved queries with paths and IDs |
| `undo` | - | List your Generation Runs, preview what undoing one removes, or remove its untouched Tasks |

<!-- /atomize:section -->

---

## Command Reference

<!-- atomize:section cli-auth -->

### auth

Manage named connection profiles. Profiles store your credentials in the OS keychain when available. If the keychain is unavailable, `--insecure-storage` opts into an insecure local file fallback at `~/.atomize/`.

Azure DevOps is currently the only Connection Profile type: for `generate`, `validate`, `fields list`, `queries list`, and `template metadata`. AI-assisted template generation (`template create --ai`) does not use a Connection Profile; it authenticates through a separate Copilot Session (see [Auth Guide - AI Drafting: Copilot Session](./Auth-Guide.md#ai-drafting-copilot-session)).

#### auth add

Add a new Azure DevOps connection profile.

```bash
atomize auth add [name] [options]
```

| Option | Description |
|--------|-------------|
| `--org-url <url>` | Organization URL (e.g. `https://dev.azure.com/myorg`) |
| `--project <name>` | Project name |
| `--team <name>` | Team name (required) |
| `--default` | Set this profile as the default |
| `--pat-stdin` | Read the PAT from stdin instead of `ATOMIZE_PAT` (preferred in CI) |
| `--insecure-storage` | Allow storing the token in an insecure local file fallback when the OS keychain is unavailable |

```bash
atomize auth add work-ado
# Prompts for org URL, project, team, and PAT
```

**Non-interactive (CI/CD):**
```bash
echo "$AZURE_DEVOPS_PAT" | atomize auth add work-ado \
  --org-url https://dev.azure.com/myorg \
  --project MyProject \
  --team MyTeam \
  --default \
  --pat-stdin
```

Profile names may contain letters, numbers, hyphens, and underscores.

---

#### auth list

List all saved connection profiles.

```bash
atomize auth list [options]
atomize auth ls   # alias
```

| Option | Description |
|--------|-------------|
| `--json` | Print results as JSON to stdout; progress messages go to stderr |

**Output:**
```
  work-ado (Azure DevOps · default)
    URL:      https://dev.azure.com/myorg
    Project:  MyProject
    Team:     MyTeam
    Token:    [keychain]
    Created:  1/3/2026, 10:00:00 AM
```

---

#### auth use

Set a profile as the default Azure DevOps profile.

```bash
atomize auth use [name]
```

```bash
atomize auth use work-ado   # sets default profile
atomize auth use            # pick interactively
```

---

#### auth remove

Remove a saved connection profile.

```bash
atomize auth remove [name] [options]
atomize auth rm [name]   # alias
```

| Option | Description |
|--------|-------------|
| `--confirm` | Remove without asking for confirmation |
| `--new-default <name>` | Profile to make the default when the removed profile was the default |

---

#### auth test

Test connectivity for a profile by executing a WIQL query against your project to verify credentials and project access.

```bash
atomize auth test [name]
```

```bash
atomize auth test work-ado   # test a specific profile
atomize auth test            # pick interactively
```

---

#### auth rotate

Replace the stored PAT for a profile (e.g. after a token expires).

```bash
atomize auth rotate [name] [options]
```

| Option | Description |
|--------|-------------|
| `--pat-stdin` | Read the new PAT from stdin instead of prompting interactively |
| `--insecure-storage` | Allow insecure local file fallback when the OS keychain is unavailable |

```bash
echo "$NEW_PAT" | atomize auth rotate work-ado --pat-stdin
```

<!-- /atomize:section -->

---

<!-- atomize:section cli-generate -->

### generate

Generate tasks from Work Items using a template. By default runs as a dry run (preview only). Use `--execute` to actually create tasks.

#### Usage

```bash
atomize generate [template] [options]
atomize gen [template] [options]  # alias
```

#### Arguments

| Argument | Description |
|----------|-------------|
| `[template]` | Path to a YAML template file or catalog ref (e.g. `template:backend-api`). If omitted, you will be prompted. |

#### Options

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `-p, --platform <platform>` | string | `azure-devops` | Platform to use. Options: `azure-devops`, `mock`. Optional when a connection is given (`--profile`, `ATOMIZE_PROFILE`, or a complete `ATOMIZE_*` group): the platform comes from it and the picker is skipped. A saved default profile alone still shows the picker |
| `--profile <name>` | string | - | Named connection profile to use (see `auth add`) |
| `--execute` | flag | - | Actually create tasks (default is dry-run preview) |
| `--auto-approve` | flag | - | Skip the live-execution confirmation. Required with `--execute` when there is no terminal (CI) |
| `--continue-on-error` | flag | - | Keep processing other Parent Work Items if one fails. Without it, no further Parent Work Item starts after the first failure, but Parent Work Items already under way (up to `--parent-concurrency`, 10 by default) still finish, so a run of 10 Parent Work Items or fewer processes all of them |
| `--parent <ids...>` | string[] | - | Target specific work items by ID, bypassing the template filter. Separate IDs with commas or spaces (`--parent 39,67,68` and `--parent 39 67 68` are the same); on Azure DevOps each must be a whole positive number, and repeats are ignored. An ID that doesn't exist (or isn't visible to the account) is skipped with a warning naming it; if none exist, the run fails. `excludeIfHasTasks` still applies. `--story` is its deprecated former name and prints a notice. |
| `--resume` | flag | - | With `--parent`: finish Parent Work Items a stopped run left partly created, creating only the Tasks whose title isn't already among each Parent's child Tasks. `excludeIfHasTasks` is ignored for them. Refused without `--parent`. The Template may be omitted when every named Parent's Tasks record the same Catalog Template; a named Template that differs from the recorded one still runs, with a warning per Parent. When the Tasks were made from a Template *file*, Atomize records only its name (never a path), so it can't tell which file; it refuses, prints the command to run with the file named, and in an interactive session asks `Resume with <path>?` (default no) when exactly one file in the current or project folder has that `name:`. Install the Template into the Catalog (`atomize template install <file>`) to resume without naming it |
| `--parent-concurrency <n>` | number | `10` | Max Parent Work Items processed in parallel (max: 20) |
| `--task-concurrency <n>` | number | `5` | Max tasks created in parallel per Parent (max: 20) |
| `--dependency-concurrency <n>` | number | `5` | Max dependency links created in parallel (max: 10) |
| `--limit <n>` | number | - | Cap the number of work items processed (useful for testing before a full `--execute` run) |
| `-v, --verbose` | flag | - | Show detailed output including per-task breakdown |
| `-o, --output <file>` | string | - | Write a JSON report to this file path (for CI/CD) |
| `--include-sensitive-report-data` | flag | - | Include descriptions, custom fields, and platform-specific work item data in the JSON report (`--output` only) |
| `-q, --quiet` | flag | - | Suppress non-essential output |
| `--json` | flag | - | Print the JSON report to stdout instead of the human-readable output. Runs a dry run unless `--execute` is also passed. Implies `--quiet` |
| `--json-stream` | flag | - | Print newline-delimited JSON progress events, then a final report event, to stdout. Implies `--quiet`; cannot be combined with `--json` |

The concurrency options are hidden from `atomize generate --help`.

#### Examples

**Dry run (default: no --execute):**
```bash
atomize generate template:backend-api
```

**Execute for real:**
```bash
atomize generate template:backend-api --execute
```

**Target specific Parent Work Items by ID (bypasses filter):**
```bash
atomize generate template:backend-api --parent STORY-123 STORY-456
```

Use `--parent` (IDs separated by commas or spaces) to skip the template's `filter` criteria and process explicit work items directly. Useful for:
- Re-running a generation that failed partway through
- Processing a one-off Parent Work Item that does not match the template's usual filter
- Testing the template against a known Parent Work Item before a full run

`excludeIfHasTasks` still applies: Parent Work Items that already have tasks are skipped unless you remove that flag from the template. Only children of the template's `taskType` (`Task` by default) count, so a Parent Work Item whose only children are Bugs is still processed. A skipped Parent Work Item that looks partly created is listed with the command to finish it.

**Finish Parent Work Items a stopped run left partly created:**
```bash
atomize generate template:backend-api --parent STORY-123 --resume            # preview: exists / will create / not in plan
atomize generate template:backend-api --parent STORY-123 --resume --execute  # create only the missing tasks
atomize generate --parent STORY-123 --resume                               # no Template: uses the one recorded on STORY-123's Tasks
```

A resume plans each Parent's tasks again and creates only those whose title isn't already among the Parent's child tasks. It never changes or deletes an existing child, and links new tasks to existing ones where the template's `dependsOn` asks for it. A Parent Work Item with nothing missing is reported as already complete.

**Stopping a run:** once task creation has started, the first `Ctrl+C` stops starting new work, waits for the requests already sent, prints the report, and exits `4`. A second `Ctrl+C` quits at once. A stopped report lists the Parent Work Items left partly created and those never started, with one `To finish:` command that resumes them all: a resume of a Parent Work Item with no tasks creates every planned task.

**Execute for real in CI/non-interactive mode:**
```bash
atomize generate template:backend-api --execute --auto-approve
```

**Mock platform (no credentials needed):**
```bash
atomize generate template:backend-api --platform mock
```

**Test against a subset of items before a full run:**
```bash
atomize generate template:backend-api --limit 5
```

**CI/CD with JSON report:**
```bash
atomize generate template:backend-api \
  --execute \
  --output report.json \
  --quiet
```

By default the JSON report omits parent descriptions, custom field values, and raw platform payloads to avoid accidentally writing sensitive data to disk or log collectors. Pass `--include-sensitive-report-data` to include them:

```bash
atomize generate template:backend-api \
  --execute \
  --output report.json \
  --include-sensitive-report-data
```

When to use `--include-sensitive-report-data`:
- Debugging unexpected task output (custom field values, description interpolation)
- Auditing exactly what was sent to the platform
- Internal tooling that processes the full report programmatically

Do not use it in shared CI pipelines where the report artifact may be visible to other users.

#### Plan Drift

A dry run also reports [Plan Drift](./Workflows.md#plan-drift): how the Tasks Atomize already made differ from today's plan. It is printed in its own section and included in the `--json`, `--json-stream` and `--output` reports ([fields](./Workflows.md#machine-readable-output)). It does not change the exit code.

#### Exit Codes

| Code | Meaning |
|------|---------|
| `0` | All Parent Work Items processed successfully, including a dry run |
| `1` | One or more Parent Work Items failed, or live execution was refused |
| `2` | No Parent Work Items matched the filter or `--parent` IDs |
| `3` | Authentication failed |
| `4` | The run was cancelled (`Ctrl+C`) or timed out before it finished; the report has `stopped` |

The JSON report (`--json`, `--output`) and every `--json-stream` line carry `schemaVersion`, currently `2`. It goes up when a field is renamed, removed or changes meaning. Version 2 replaced the `story` names of earlier releases: `storiesProcessed`, `storiesSuccess` and `storiesFailed` are now `parentsProcessed`, `parentsSuccess` and `parentsFailed`, `storyId` is `parentId`, each result's `story` is `parent`, and the `story_start`, `story_complete` and `story_error` events are `parent_start`, `parent_complete` and `parent_error`.

The exit codes are the same with `--json` and `--json-stream`. A run with no matching Parent Work Items exits `2` and still prints its report, with `parentsProcessed: 0`.

<!-- /atomize:section -->

---

<!-- atomize:section cli-preview -->

### preview

Inspect template field requirements or simulate task generation against a Mock Parent. This command does not connect to Azure DevOps and does not create tasks.

#### Usage

```bash
atomize preview <source> --inspect
atomize preview <source> --mock-parent '{"id":"123","title":"Example Parent Work Item","estimation":8}'
```

#### Arguments

| Argument | Description |
|----------|-------------|
| `<source>` | Path to a YAML template file, catalog ref, or HTTPS URL |

#### Options

| Option | Description |
|--------|-------------|
| `--inspect` | Output JSON describing which parent fields the template references |
| `--mock-parent <json>` | JSON object of Mock Parent field values to preview against. `--mock-story` is its deprecated former name and prints a notice |

`--inspect` and `--mock-parent` are mutually exclusive. One of them is required.

#### Examples

```bash
atomize preview template:backend-api --inspect

atomize preview template:backend-api \
  --mock-parent '{"id":"123","title":"Add password reset","estimation":8,"tags":["backend"]}'
```

<!-- /atomize:section -->

---

<!-- atomize:section cli-validate -->

### validate

Validate a template file for correctness and completeness.

#### Usage

```bash
atomize validate <template> [options]
```

#### Arguments

| Argument | Description |
|----------|-------------|
| `<template>` | Path to a YAML template file or HTTPS URL. **Required.** |

#### Options

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `-s, --strict` | flag | - | Use strict mode: warnings are treated as errors |
| `-q, --quiet` | flag | - | Suppress non-essential output |
| `--profile <name>` | string | - | Connect to ADO using a named profile for live saved-query and custom-field validation |
| `--output json` | string | - | Print the validation result as JSON to stdout and suppress human-readable output |

> See [Validation Modes](./Validation-Modes.md) for a full explanation of strict vs lenient behavior.

**Validation modes for ADO-backed features:**
- Without `--profile`, validation runs offline and checks template structure only
- With `--profile`, Atomize connects to ADO to validate task `customFields`, custom fields referenced in task conditions, and `filter.savedQuery`
- In interactive terminals, if ADO-backed validation is needed, Atomize can prompt you to choose offline vs online validation
- In `--strict` mode, offline custom-field verification warnings are promoted to errors

#### Examples

```bash
atomize validate template:backend-api
atomize validate template:backend-api --strict
atomize validate template:backend-api --profile work-ado
atomize validate https://example.com/templates/shared.yaml
```

#### Exit Codes

| Code | Meaning |
|------|---------|
| `0` | Template is valid |
| `1` | Template validation failed |

<!-- /atomize:section -->

---

<!-- atomize:section cli-fields -->

### fields

Browse Azure DevOps work item fields available to the current profile.

#### fields list

```bash
atomize fields list [options]
atomize fields ls   # alias
```

| Option | Description |
|--------|-------------|
| `--type <WorkItemType>` | Scope results to a specific work item type such as `Task` or `Bug` |
| `--custom-only` | Show only custom fields (`Custom.*`) |
| `--profile <name>` | Named connection profile to use (uses default if omitted) |
| `--json` | Print results as JSON to stdout; progress messages go to stderr |

**Examples:**

```bash
atomize fields list
atomize fields list --type Task
atomize fields list --type Task --custom-only
atomize fields list --type Task --json > task-fields.json
```

<!-- /atomize:section -->

---

<!-- atomize:section cli-template -->

### template create

Create a new template or mixin using one of several methods.

#### Usage

```bash
atomize template create [options]
atomize tpl create [options]  # alias
```

#### Options

| Option | Type | Description |
|--------|------|-------------|
| `--type <type>` | string | Create a `template` or a `mixin` (prompted if omitted) |
| `--from <name>` | string | Start from an existing catalog template |
| `--scratch` | flag | Jump directly to the interactive wizard (skips mode selection) |
| `--ai` | flag | Use AI-assisted generation: describe the template in natural language |
| `--ground` | flag | Ground AI generation in your Azure DevOps project's work item types, states, fields and allowed values, saved queries, and area and iteration paths. Uses `--profile`, or the default profile |
| `--reference <path>` | string | With `--ai`, send a [Reference Document](./Template-Creation.md#reference-documents): a Markdown or text file in the workspace, or `wiki:<wiki>/<page path>` for an Azure DevOps wiki page read through `--profile`. Repeatable |
| `--no-project-references` | flag | With `--ai`, leave out the Project Reference Documents saved in `.atomize/ai.yaml` |
| `--save-as <name>` | string | Name to save the template under in the catalog |
| `--scope <scope>` | string | Catalog to save to: `user` (`~/.atomize/catalog`) or `project` (`.atomize/catalog` in the project root). Default: `project` when the project root has its own `.atomize` folder, otherwise `user`. |
| `--open` | flag | Open the saved Atomize YAML file in a supported editor after successful creation |
| `--profile <name>` | string | Named ADO profile for `--ground` and field suggestions (uses default if omitted) |
| `-q, --quiet` | flag | Suppress non-essential output |

#### Creation Modes

**1. From Catalog Template**

Start from a built-in or previously installed template.

```bash
atomize template create --from backend-api
atomize template create --from my-custom-template
```

Use `atomize template list` to see available names.

---

**2. AI-Assisted Generation**

Describe the template you need in plain language and let AI generate it.

```bash
# Basic AI generation
atomize template create --ai

# Ground the draft in your project's real types, fields, and saved queries
atomize template create --ai --ground --profile work-ado

# Also follow the process your team wrote down
atomize template create --ai --ground --reference docs/how-we-work.md --profile work-ado

```

Requires an active GitHub Copilot subscription. Atomize starts the bundled Copilot sign-in flow when needed.

---

**3. Interactive Wizard (From Scratch)**

Step-by-step guided builder for full control.

```bash
atomize template create --scratch
```

The wizard walks through basic information, filter configuration, Task Defaults, task configuration (including composition: inheritance and mixins), estimation settings, validation rules, and metadata.

---

#### Creating Mixins

A mixin is a reusable group of tasks that can be mixed into multiple templates via the `mixins:` field. Use `--type mixin` to create one.

```bash
atomize template create --type mixin
atomize template create --type mixin --save-as security-review-tasks
```

See [Template Reference: Composition](./Template-Reference.md#composition) for how to use mixins.

<!-- /atomize:section -->

---

<!-- atomize:section cli-template-improve -->

### template improve

Asks Copilot to propose a revision of an existing Template, then shows you the changes before anything is saved.

```bash
atomize template improve <template> [options]
```

`<template>` is a Catalog ref (`template:<name>`) or a path to a Template file. Remote Templates must be downloaded first.

**Options:**

| Option | Type | Description |
|--------|------|-------------|
| `--guidance <text>` | string | What the improvement should focus on, such as "tighten the estimates" or "add security reviews". Interactive runs ask for it when you leave it out; press Enter for a general review |
| `--ground` | flag | Ground the improvement in your Azure DevOps project's work item types, fields and allowed values, saved queries, and paths |
| `--profile <name>` | string | Connection Profile used for grounding (the default profile if omitted) |
| `--reference <path>` | string | Send a [Reference Document](./Template-Creation.md#reference-documents): a Markdown or text file in the workspace, or `wiki:<wiki>/<page path>` for an Azure DevOps wiki page read through `--profile`. Repeatable |
| `--no-project-references` | flag | Leave out the Project Reference Documents saved in `.atomize/ai.yaml` |
| `--save-as <name>` | string | Save the improvement as a new Template, leaving the source untouched |
| `--scope <scope>` | string | With `--save-as`, the Catalog to save to: `user` or `project`. Default: `project` when the project root has its own `.atomize` folder, otherwise `user`. |
| `--overwrite` | flag | Replace the source Template with the improvement without asking |
| `--dry-run` | flag | Show the proposed changes without saving anything |
| `--strict` | flag | Treat validation warnings as errors |
| `--output <file>` | string | Write a JSON report of the proposal |
| `-q, --quiet` | flag | Suppress non-essential output |

**What Copilot can change.** Copilot looks for clearer Task titles and descriptions, estimation percentages that fit the work, missing test, review or documentation Tasks, and useful conditions, filters, custom fields and dependencies. It works through the same tool-free Copilot Session as `template create --ai` (see [Auth Guide - AI Drafting: Copilot Session](./Auth-Guide.md#ai-drafting-copilot-session)).

**Grounding.** Without grounding, Copilot reviews the Template on its own. With `--ground`, it also gets your project's work item types, states, field reference names and allowed values, saved queries, and area and iteration paths, and uses only these names when it proposes conditions, custom fields or queries. In an interactive run without `--ground`, Atomize asks whether to ground the improvement. The profile's token is used only to read from Azure DevOps and is never sent to Copilot. To tell Copilot where the Template doesn't fit how your team works, say so in `--guidance` (for example "we always end up adding a security review") or give it your written process as a [Reference Document](./Template-Creation.md#reference-documents).

If grounding you asked for can't be loaded (for example, the token has expired), an interactive run lets you retry, continue without grounding, or cancel. A non-interactive run stops with an error rather than improving without it.

**Inherited Templates stay intact.** For a Template that uses `extends` or Mixins, Copilot sees the composed Template so it doesn't suggest Tasks the parent already has. The proposal never changes `extends`, `mixins` or `origin`, and never copies inherited Tasks into the Template. Where an inherited Task deserves a change, Copilot says so in its notes instead, so you can change the parent or Mixin yourself. The proposal is validated composed with its parent, exactly as it will run.

**Reviewing and saving.** You see the proposed changes (Template fields, and Tasks added, removed, changed or moved) and Copilot's notes. Nothing is saved without your say-so:

- In an interactive run, choose **Save changes to the source Template**, **Save as a new Template**, **View the full YAML**, or **Reject**.
- `--overwrite` saves over the source. Your comments, key order and formatting are kept wherever the content didn't change.
- `--save-as <name>` saves a new Template named "*Name* (improved)". When the source is a Catalog Template, the new one records it as its `origin`, so `template list` shows where it came from. It refuses to replace an existing Template.
- A non-interactive run without `--overwrite` or `--save-as` saves nothing.
- Built-in Templates can only be saved with `--save-as`.

If the proposal still fails validation after Copilot's repair attempts (or has warnings with `--strict`), nothing is saved. An interactive run lets you retry, save the proposal as a draft file beside the source to fix by hand, or reject it. A non-interactive run exits with code 1.

**JSON report (`--output`):**

| Field | Description |
|-------|-------------|
| `template` | The Catalog ref or file that was improved |
| `ok` | Whether the proposal passed validation |
| `diff` | The proposed changes: `fieldChanges`, `taskChanges`, and `identical` |
| `validation` | `valid`, `errors`, and `warnings` |
| `notes` | Copilot's notes on what it changed and why |
| `guidance` | The guidance used, or `null` |
| `referenceDocuments` | Each Reference Document sent (`ref`, `title`), and whether it was shortened to fit (`truncated`, `originalLength`, `sentLength`) |
| `saved` | What was saved (`overwrite`, `save-as`, or `draft`) and where, or `null` |

**Examples:**

```bash
# Review an improvement, then choose what to do
atomize template improve template:backend-api

# Focus the improvement, and save it as a new Template
atomize template improve template:backend-api --guidance "add security reviews" --save-as backend-api-secure

# Ground the improvement in your project and your written process
atomize template improve template:backend-api --ground --reference docs/how-we-work.md --profile work-ado

# Gate an improvement in CI without saving
atomize template improve ./templates/backend.atomize.yaml --dry-run --strict --output improve-report.json
```

<!-- /atomize:section -->

---

<!-- atomize:section cli-template-manage -->

### template list

List the Templates and Mixins in the Catalog, from built-in, personal, and project scope. Each item shows its ref, scope, and path, and any [Catalog Override](./Template-Creation.md#precedence-and-catalog-overrides) or [Template Lineage](./Template-Creation.md#template-lineage).

#### Usage

```bash
atomize template list [options]
atomize template ls   # alias
atomize tpl ls        # alias
```

#### Options

| Option | Description |
|--------|-------------|
| `--type <type>` | Filter by type: `template` or `mixin` |
| `--json` | Print results as JSON to stdout; progress messages go to stderr |

#### Output

```text
  Templates

  backend-api
    Backend API (Contoso)
    Standard backend API development with database integration
    ref: template:backend-api  scope: your project
    path: ~/src/contoso-app/.atomize/catalog/templates/backend-api.atomize.yaml
    ⚠ overrides: built-in at <Atomize>/catalog/templates/backend-api.atomize.yaml (read-only)

  mobile-feature
    Mobile Feature
    Feature breakdown with device testing
    ref: template:mobile-feature  scope: your project
    path: ~/src/contoso-app/.atomize/catalog/templates/mobile-feature.atomize.yaml
    ↖ based on: built-in template:feature-development

  feature-development
    Feature Development
    Foundation for feature development templates. Extend this to inherit a standard task set and filter.
    ref: template:feature-development  scope: built-in
    path: <Atomize>/catalog/templates/feature-development.atomize.yaml (read-only)

  Mixins

  documentation
    Documentation Tasks
    Standard documentation tasks. Mix into any template to ensure docs are part of the definition of done.
    ref: mixin:documentation  scope: built-in
    path: <Atomize>/catalog/mixins/documentation.atomize.yaml (read-only)
```

---

### template install

Install a template or mixin from a local file or HTTPS URL into the catalog.

#### Usage

```bash
atomize template install <source> [options]
atomize tpl install <source> [options]  # alias
```

#### Arguments

| Argument | Description |
|----------|-------------|
| `<source>` | Path to a local YAML file or an HTTPS URL |

#### Options

| Option | Description |
|--------|-------------|
| `--type <type>` | Force type: `template` or `mixin` (auto-detected from file content if omitted) |
| `--overwrite` | Overwrite if a template with the same name already exists |
| `--scope <scope>` | Installation scope: `user` (`~/.atomize/catalog`) or `project` (`.atomize/catalog` in the project root: the nearest folder with a `.atomize` folder, otherwise the git repo root, otherwise the current directory). Without `--scope`, it's `project` when the project root has its own `.atomize` folder, meaning the team has opted in, and `user` otherwise. |
| `--open` | Open the installed Atomize YAML file in a supported editor after successful installation |
| `-q, --quiet` | Suppress non-essential output |

#### Examples

```bash
# Install from a local file
atomize template install ./templates/my-api.yaml

# Install from a URL (shared team template)
atomize template install https://example.com/templates/security-review.yaml

# Install as project-scoped (stored in .atomize/ next to your code)
atomize template install ./templates/sprint-tasks.yaml --scope project

# Overwrite an existing template
atomize template install ./templates/backend-api.yaml --overwrite
```

**Scopes:**
- `user` (shown as "personal"): installed to `~/.atomize/catalog/`, available across all projects
- `project` (shown as "your project"): installed to `<workspace>/.atomize/catalog/`, scoped to the discovered [Workspace Root](./Template-Creation.md#workspace-root)

Without `--scope`, `project` is used when the Workspace Root has its own `.atomize` folder, and `user` otherwise.

**Editor handoff:**

Pass `--open` to `template create` or `template install` to open the saved Atomize YAML file after success. `ATOMIZE_EDITOR` accepts supported editor identifiers only: `code`, `cursor`, or `zed`. Atomize appends the saved file path to its owned editor command and ignores arbitrary `VISUAL` and `EDITOR` command strings for this handoff. If no supported editor CLI is available, use the printed manual hint.

---

### template remove

Remove a template or mixin from your personal Catalog. Built-in items cannot be removed, and project items are files in the repository: delete them through your team's review instead.

#### Usage

```bash
atomize template remove <name> [options]
atomize template rm <name> [options]   # alias
```

#### Arguments

| Argument | Description |
|----------|-------------|
| `<name>` | Template ref (`template:<name>` or `mixin:<name>`) or bare name |

#### Options

| Option | Description |
|--------|-------------|
| `--type <type>` | Restrict to a specific type: `template` or `mixin` |
| `-f, --force` | Skip confirmation prompt |

#### Examples

```bash
atomize template remove my-api-template
atomize template remove mixin:security-tasks
atomize template remove my-api-template --force
```

---

### template resolve

Resolve a composed template (one that uses `extends` or `mixins`) and print the fully merged YAML. Useful for debugging composition and verifying the final template before use.

#### Usage

```bash
atomize template resolve <template> [options]
```

#### Arguments

| Argument | Description |
|----------|-------------|
| `<template>` | Template ref (`template:<name>`) or path to a YAML file |

#### Options

| Option | Description |
|--------|-------------|
| `--validate` | Also run schema validation on the resolved template |
| `-q, --quiet` | Print only the resolved YAML, no decorative output |

#### Examples

```bash
# Resolve and preview a composed template
atomize template resolve template:my-api

# Resolve from a file
atomize template resolve ./templates/composed.yaml

# Resolve, validate, and pipe to a file
atomize template resolve template:my-api --quiet > resolved.yaml

# Resolve and validate in one step
atomize template resolve template:my-api --validate
```

---

### template metadata

Read Azure DevOps project metadata as a single JSON document: work item types, states, area paths, iteration paths, teams, saved queries, and task field schemas. <!-- atomize:feature studio -->This is the same data source that grounds Atomize Studio's [Grounded Field Options](./Atomize-Studio.md#grounding). <!-- /atomize:feature -->Any user or script can call it directly for the same JSON, for example to build custom tooling around a project's Azure DevOps schema.

#### Usage

```bash
atomize template metadata [options]
atomize tpl metadata [options]  # alias
```

#### Options

| Option | Description |
|--------|-------------|
| `--profile <name>` | Named Azure DevOps connection profile (uses the default if omitted) |
| `--json` | Suppress non-JSON status output, for piping to another tool |

The command always prints indented JSON to stdout, whether or not `--json` is passed; `--json` only silences surrounding log/status output, matching the convention used by `fields list --json` and `queries list --json`.

#### Output

A single JSON object:

```json
{
  "workItemTypes": ["User Story", "Bug", "Task"],
  "statesByWorkItemType": {
    "User Story": ["New", "Active", "Resolved", "Closed"],
    "Bug": ["New", "Active", "Resolved", "Closed"]
  },
  "areaPaths": ["MyProject", "MyProject\\Backend"],
  "iterationPaths": ["MyProject\\Sprint 1", "MyProject\\Sprint 2"],
  "teams": ["Backend Team", "Frontend Team"],
  "savedQueries": [{ "id": "...", "path": "Shared Queries/Teams/Backend/Active Bugs" }],
  "taskFields": [],
  "fieldsByWorkItemType": {}
}
```

`taskFields` holds the field schema for the `Task` work item type; `fieldsByWorkItemType` holds field schemas keyed by every work item type returned in `workItemTypes`. Both use Azure DevOps's field-schema shape (reference name, type, allowed values).

#### Examples

```bash
atomize template metadata --profile work-ado

atomize template metadata --profile work-ado --json > project-metadata.json
```

Requires a Connection Profile (see [Auth Guide](./Auth-Guide.md#quick-setup)): there is no offline mode, since the output is Azure DevOps project data.

---

### template migrate

Move catalog items from the legacy `.atomize/templates` folder into the current `.atomize/catalog` folder.

#### Usage

```bash
atomize template migrate [options]
```

#### Options

| Option | Description |
|--------|-------------|
| `--scope <scope>` | `user` (default, `~/.atomize`), `project` (the current project's `.atomize`), or `all` |
| `--dry-run` | Report what would move without writing or deleting files |
| `--cleanup-dirs` | Remove the empty legacy folders after migration |

Items whose names already exist in the current catalog are skipped and reported. Each migrated item is copied to the current catalog and its legacy file removed.

#### Examples

```bash
atomize template migrate --dry-run
atomize template migrate --scope all --cleanup-dirs
```

<!-- /atomize:section -->

---

<!-- atomize:section cli-queries -->

### queries

Browse Azure DevOps saved queries: discover query paths and IDs without leaving the terminal.

#### queries list

```bash
atomize queries list [options]
atomize queries ls   # alias
```

| Option | Description |
|--------|-------------|
| `--folder <path>` | Scope results to queries under this folder path prefix |
| `--profile <name>` | Named connection profile to use (uses default if omitted) |
| `--json` | Print results as JSON to stdout; progress messages go to stderr |

**Examples:**

```bash
atomize queries list
atomize queries list --folder "Shared Queries/Teams/Backend"
atomize queries list --json | jq '.[] | select(.isPublic) | .path'
```

### undo

Removes a Generation Run's Tasks to the platform's recycle bin (Azure DevOps Recycle Bin), where they can be restored. Undo only touches Tasks you created that nobody has changed since (no edited fields, logged work or state change); anything else is kept and reported with the reason. It always acts on a whole run. The run id is the `Run id` that `generate` prints; `atomize undo` without `--run` lists your runs. How Undo decides what to keep, what the marker on each Task means, and the permission that gates it are in [Undo A Generation Run](./Workflows.md#undo-a-generation-run).

```bash
atomize undo                      # list your runs from the last 30 days
atomize undo --run <id>           # dry run: what would be removed and kept
atomize undo --run <id> --execute # remove, after confirmation
```

| Option | Description |
|--------|-------------|
| `--run <id>` | The Generation Run to preview or remove (the run id `generate` prints) |
| `--execute` | Remove the run's Tasks; needs `--run` |
| `--since <date>` | List or find runs from this date instead of the last 30 days |
| `--json` | Print the result as JSON to stdout |
| `--output <file>` | Also write the JSON result to this file |
| `--auto-approve` | Skip the confirmation. `--execute` refuses to run without a terminal unless you pass it |
| `--profile <name>` | Named connection profile to use |
| `--platform <name>` | Platform to use (default: the connection's platform) |

Exit codes: `0` success, or you declined the confirmation (nothing was removed); `1` any delete failed, or `--execute` was refused for lack of `--auto-approve`; `2` the run was not found; `4` cancelled part-way with `Ctrl+C` (Tasks not reached are listed, and no new delete is started). Undo needs the **Delete and restore work items** permission; see the [Auth Guide](./Auth-Guide.md#required-permissions).

<!-- /atomize:section -->

---

<!-- atomize:section cli-configuration -->

## Configuration

### Connection Profiles

Credentials are managed as named Azure DevOps profiles, with one independent default.

```bash
atomize auth add work-ado
atomize auth use work-ado   # set as default profile
atomize auth test work-ado
```

AI-assisted template drafting (`template create --ai`) talks to Copilot without a Connection Profile: see [Auth Guide - AI Drafting: Copilot Session](./Auth-Guide.md#ai-drafting-copilot-session). Only `--ground` uses a Connection Profile, to read your project's metadata; the profile's token is never sent to Copilot.

### Environment Variables

**Authentication:**

```bash
export ATOMIZE_PAT="your-personal-access-token"          # Used by auth add, and by an Environment Connection
```

**Environment Connection** (CI, no saved profile). Set all four and connected commands use them for that run without writing anything to `~/.atomize/`:

```bash
export ATOMIZE_PAT="your-personal-access-token"
export ATOMIZE_ORG_URL="https://dev.azure.com/myorg"
export ATOMIZE_PROJECT="MyProject"
export ATOMIZE_TEAM="MyTeam"
```

A partly set group is an error that names the missing variables.

**Profile selection:**

```bash
export ATOMIZE_PROFILE="work-ado"       # Azure DevOps profile
```

Profile resolution order for ADO commands (`generate`, `fields list`, `queries list`, `validate --profile`, `template metadata`):
1. `--profile <name>` flag
2. `ATOMIZE_PROFILE` environment variable
3. Environment Connection, when `ATOMIZE_PAT`, `ATOMIZE_ORG_URL`, `ATOMIZE_PROJECT` and `ATOMIZE_TEAM` are all set
4. Default profile (set via `atomize auth use`)

**Logging:**

```bash
export LOG_LEVEL="info"   # debug, info, warn, error
```

### .env File

No `.env` file is loaded automatically. Use the global `--env-file` flag to load one explicitly:

```bash
atomize --env-file .env.work generate template:backend-api
atomize --env-file /etc/atomize/ci.env generate template:backend-api --execute --auto-approve
```

Shell environment variables always take precedence over values in the file. The file may also set `ATOMIZE_ORG_URL`, `ATOMIZE_PROJECT` and `ATOMIZE_TEAM` for an Environment Connection.

Example `.env` file:

```bash
ATOMIZE_PROFILE=work-ado
```

---

## Interactive Prompts & Navigation

| Key | Action |
|-----|--------|
| `↑` / `↓` | Navigate between options in a list |
| `Enter` | Confirm selection or submit input |
| `Space` | Toggle selection (in multi-select prompts) |
| `Ctrl+C` | Cancel the current operation and exit |

<!-- /atomize:section -->

---

<!-- atomize:section cli-examples -->

## Examples

### Complete Workflow: Azure DevOps

```bash
# 1. Save your Azure DevOps credentials
atomize auth add work-ado
atomize auth use work-ado

# 2. Verify the connection
atomize auth test work-ado

# 3. Browse available templates
atomize template list

# 4. Start from a catalog template
atomize template create --from backend-api --save-as my-backend

# 5. Validate it
atomize validate my-backend.yaml

# 6. Preview (dry run)
atomize generate my-backend.yaml

# 7. Execute
atomize generate my-backend.yaml --execute
```

### AI-Assisted Template Creation

```bash
# 1. Describe your template to the AI (signs in to GitHub Copilot when needed)
atomize template create --ai

# 2. Optionally ground it in your project's real types, fields, and saved queries
atomize template create --ai --ground --profile work-ado
```

### Using Composed Templates

```bash
# Install a shared mixin from a URL
atomize template install https://example.com/mixins/security-review.yaml

# Resolve and inspect a composed template
atomize template resolve template:my-api

# Validate a composed template
atomize template resolve template:my-api --validate
```

### Target Specific Parent Work Items

```bash
# Run only against specific Parent IDs (bypasses filter)
atomize generate template:backend-api --parent STORY-101 STORY-102 STORY-103
```

### CI/CD Integration

```yaml
# .github/workflows/generate-tasks.yml
jobs:
  generate:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4

      - name: Install Atomize
        run: npm install -g @sppg2001/atomize

      - name: Save connection profile
        run: |
          echo "${{ secrets.AZURE_DEVOPS_PAT }}" | atomize auth add ci \
            --org-url "${{ secrets.AZURE_DEVOPS_ORG_URL }}" \
            --project "${{ secrets.AZURE_DEVOPS_PROJECT }}" \
            --team "${{ secrets.AZURE_DEVOPS_TEAM }}" \
            --default \
            --pat-stdin \
            --insecure-storage

      - name: Validate Templates
        run: |
          for template in templates/*.yaml; do
            atomize validate "$template" --strict --quiet
          done

      - name: Generate Tasks
        run: |
          atomize generate template:backend-api \
            --execute \
            --auto-approve \
            --output task-report.json \
            --continue-on-error
```

---

## Troubleshooting

### "Not authenticated" error

```bash
atomize auth list
atomize auth add work-ado
atomize auth test work-ado
atomize auth use work-ado
```

### "Template validation failed"

```bash
atomize validate template:my-template --strict
```

### "No matching Parent Work Items found"

```bash
# Test with mock platform first
atomize generate templates/my-template.yaml --platform mock
```

### AI template generation fails

AI drafts and improvements authenticate through GitHub Copilot, not a Connection Profile: see [Auth Guide - AI Drafting: Copilot Session](./Auth-Guide.md#ai-drafting-copilot-session).

- **"GitHub Copilot is not signed in"**: an interactive run starts sign-in for you. A non-interactive run can't, so run `gh auth login` in a terminal on that machine, then retry.
- **Project metadata or a wiki page can't be loaded**: check the Connection Profile with `atomize auth test`. An interactive run lets you retry, continue without grounding, or cancel. Reading wiki pages needs the optional **Wiki (Read)** scope; rotate the token with `atomize auth rotate` to add it.
- **A Reference Document is refused**: it must be a `.md` or `.txt` file inside the workspace. A document you named with `--reference` that can't be read stops the run.
- **The draft or proposal is still invalid after three attempts**: in an interactive run, a draft can continue in the wizard, and an improvement can be retried or saved as a draft file beside the source. See [template improve](#template-improve).

```bash
# Sign in to Copilot on this machine, then retry
gh auth login
atomize template create --ai
```

### Enable debug logging

```bash
export LOG_LEVEL="debug"
atomize generate template:backend-api --verbose
```

<!-- /atomize:section -->

---

## See Also

- [Auth Guide](./Auth-Guide.md) - Credential storage, profile resolution, and CI/CD setup
- [Schema Reference](https://atomize-docs.pages.dev/schema) - YAML fields, defaults and constraints
- [Template Reference](./Template-Reference.md) - Behaviour and composition
- [Validation Modes](./Validation-Modes.md) - Strict vs lenient validation explained
- [Common Validation Errors](./Common-Validation-Errors.md) - Fix specific validation errors
- [Platform Guide](./Platform-Guide.md) - Platform setup and configuration
- [Template Creation](./Template-Creation.md) - Catalog, wizard, AI-assisted, and mixin workflows
- [Examples](../examples/) - Real-world template examples
