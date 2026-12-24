# Atomize Workflows

This guide is organized by the work users are trying to do. Each workflow starts with the VS Code path and gives the CLI equivalent where useful.<!-- atomize:feature studio --> For the same workflows in Atomize Studio's desktop authoring surfaces, see [Atomize Studio](./Atomize-Studio.md).<!-- /atomize:feature -->

Atomize is designed around platform adapters. Today, connected generation supports Azure DevOps. Mock is available for offline testing.

## Table Of Contents

- [Try Atomize Without Credentials](#try-atomize-without-credentials)
- [Author A Template](#author-a-template)
- [Validate A Template](#validate-a-template)
- [Preview Generated Tasks](#preview-generated-tasks)
- [Connect Azure DevOps](#connect-azure-devops)
- [Generate Tasks](#generate-tasks)
- [Undo A Generation Run](#undo-a-generation-run)
- [Plan Drift](#plan-drift)
- [Create Or Customize Templates](#create-or-customize-templates)
- [Manage Profiles](#manage-profiles)
- [Automate With The CLI](#automate-with-the-cli)
- [Troubleshooting](#troubleshooting)

<!-- atomize:section workflow-basics -->

## Try Atomize Without Credentials

Use Mock Preview when you want to understand the product or test template logic before connecting to Azure DevOps.

In VS Code:

1. Open an `.atomize.yaml` file.
2. Run **Atomize: Validate**.
3. Run **Atomize: Preview (Mock)**.
4. Enter Mock Parent field values when prompted.

From the CLI:

```bash
atomize generate template:backend-api --platform mock
```

Mock preview does not connect to a platform and does not create tasks.

## Author A Template

Use `.atomize.yaml`, `.atomize.yml`, or a first-line `# atomize-yaml` marker for the full VS Code authoring surface.

VS Code authoring includes:

- schema hovers and completions
- snippets for templates and mixins
- save-time diagnostics
- CodeLens actions for Validate, Preview, and Generate
- quick fixes for supported validation warnings

Minimal template:

```yaml
formatVersion: "1.0"
name: "Feature Breakdown"

filter:
  workItemTypes: ["User Story"]
  states: ["New", "Active"]

tasks:
  - title: "Design: ${parent.title}"
    estimationPercent: 20
  - title: "Build: ${parent.title}"
    estimationPercent: 60
  - title: "Validate: ${parent.title}"
    estimationPercent: 20
```

For field shapes, defaults and constraints, see the [Schema Reference](https://atomize-docs.pages.dev/schema). For composition, conditions, custom fields and estimation behavior, see the [Template Reference](./Template-Reference.md).

## Validate A Template

Validation catches template errors before preview or generation.

In VS Code:

1. Run **Atomize: Validate**.
2. Choose Offline Validation for structure-only checks.
3. Choose Online Validation when you need Azure DevOps field and saved-query verification.

From the CLI:

```bash
atomize validate my-template.atomize.yaml
atomize validate my-template.atomize.yaml --strict
atomize validate my-template.atomize.yaml --profile work-ado
```

Use strict mode for team templates and CI because warnings become failures. See [Validation Modes](./Validation-Modes.md) and [Common Validation Errors](./Common-Validation-Errors.md).

## Preview Generated Tasks

Preview lets you inspect the generated task plan before any task is created.

In VS Code:

- **Atomize: Preview (Mock)** uses entered parent fields and does not need credentials.
- **Atomize: Preview (Live)** reads a real Azure DevOps Parent Work Item through a selected profile and renders a dry-run task breakdown.

From the CLI:

```bash
# Offline mock preview
atomize generate template:backend-api --platform mock

# Inspect which parent fields the template references
atomize preview template:backend-api --inspect

# Live dry run against Azure DevOps
atomize generate template:backend-api --profile work-ado

# Dry run for explicit Parent IDs
atomize generate template:backend-api --profile work-ado --parent 123 456
```

Dry runs do not create tasks.

## Connect Azure DevOps

Connected validation, live preview, and generation use Azure DevOps Connection Profiles.

In VS Code:

1. Run **Atomize: Manage Profiles**.
2. Add an Azure DevOps profile.
3. Test the profile.
4. Set a workspace default profile if this repository should preselect it.

From the CLI:

```bash
atomize auth add work-ado
atomize auth test work-ado
atomize auth use work-ado
```

Your Azure DevOps PAT needs Work Items read/write access. See [Auth Guide](./Auth-Guide.md) for storage, profile resolution, token rotation, and CI setup.

<!-- /atomize:section -->

## Generate Tasks

Generation is intentionally split into preview and creation.

<!-- atomize:section workflow-vscode-generate -->

### Generate In VS Code

1. Run **Atomize: Generate**.
2. Select a connection profile.
3. Tick Parent Work Items in the Work Item Browser, or press Enter with none ticked to use every Parent Work Item the Template's filter matches.
4. Review the dry-run report in the Generate Panel.
5. Choose **Create *N* Tasks** only when the plan is correct.
6. Confirm the final VS Code prompt.

See [Atomize: Generate](./VS-Code-Extension.md#atomize-generate) for what each step shows and how failures are reported.

<!-- /atomize:section -->

### Generate From The CLI

<!-- atomize:section workflow-cli-generate -->

Continue from the [CLI quickstart](../README.md#start-with-the-cli): the same `generate` command previews against real Parent Work Items once you have a Connection Profile, and only creates Tasks when you ask it to.

1. [Set up an Azure DevOps Connection Profile](./Auth-Guide.md#quick-setup) and make it the default, or pass `--profile <name>` on each command.
2. Choose the Parent Work Items. By default `generate` uses the Template's `filter`. Pass `--parent <ids...>` (IDs separated by commas or spaces, such as `--parent 123,456`) to target specific work items instead (the filter is bypassed, an ID that doesn't exist is skipped with a warning, but `excludeIfHasTasks` still applies), or `--limit <n>` to cap how many matching items are processed. Add `--resume` to `--parent` to finish [Partly Created Parents](#a-run-stopped-part-way).
3. Run a dry run. It is the default: without `--execute`, `generate` reads Parent Work Items and prints the planned Tasks without creating anything. For Parent Work Items Atomize already broke down, it also reports [Plan Drift](#plan-drift).
4. Create the Tasks with `--execute` once the plan is right.

```bash
# Dry run against real Parent Work Items, no Tasks created
atomize generate template:backend-api --profile work-ado --parent 123

# Create Tasks after confirming in the terminal
atomize generate template:backend-api --profile work-ado --parent 123 --execute
```

A dry run prints the plan and ends by saying nothing was created. This transcript uses the built-in Mock platform (`--platform mock`) so it runs without credentials; with a Connection Profile the `Connected` line names Azure DevOps:

```text
●  Dry-run mode: no tasks will be created
Connected: Mock Platform v1.0.0 ✓
Found 1 Parent Work Items
✓ [1/1] STORY-001: Implement user authentication API

 Summary:
  Parents processed: 1
  Tasks calculated:  3
  Tasks created:     0

✓ STORY-001: Implement user authentication API
  Distribution: 32 hours (100%)
  Task breakdown:
    - Define API Behavior: Implement user authentication API: 6.5 hours (20%)
    - Implement API Change: Implement user authentication API: 16 hours (50%)
    - Verify API Behavior: Implement user authentication API: 9.5 hours (30%)

Dry run complete. No tasks were created.
  Run with --execute to create tasks for real.
```

With `--execute` in an interactive terminal, Atomize shows what it is about to change and asks before creating anything. The answer defaults to no, and answering no exits without creating Tasks:

```text
⚠  LIVE MODE
Template:  Backend API Development
Parents:   123 (template filter bypassed)
Platform:  azure-devops

This will CREATE tasks in your work tracking system.

◆  Proceed with task creation?
   ○ Yes / ● No
```

After you confirm, the summary reports the Tasks created:

```text
 Summary:
  Parents processed: 1
  Parents success:   1
  Tasks calculated:  3
  Tasks created:     3

Created 3 tasks for 1 Parent Work Item.
```

Without an interactive terminal (a script or CI job), `--execute` refuses to run unless you also pass `--auto-approve`, which acknowledges that Tasks will be created without a prompt. In a terminal, `--auto-approve` also skips the confirmation:

```text
└  Refusing live execution without confirmation in non-interactive mode. Re-run with --auto-approve to acknowledge task creation.
```

**When Tasks are created:** only with `--execute`, and only after you confirm, or when you pass `--auto-approve` to skip the confirmation. Press Ctrl+C at any prompt to cancel. Once creation has started, Ctrl+C stops the run: no further Parent Work Item or Task is started, the requests already sent finish, and `generate` prints its report and exits `4`. Press Ctrl+C again to quit at once. Tasks already created stay in Azure DevOps until you finish the run or [undo it](#undo-a-generation-run). A run that makes no progress for six minutes (for example because Azure DevOps stopped responding) stops the same way and reports the timeout. A long run that keeps creating Tasks is never cut off. A stopped run lists the Parent Work Items it left partly created with the command that finishes them; see [A Run Stopped Part-Way](#a-run-stopped-part-way).

**Results and exit codes:** `generate` exits `0` when every Parent Work Item succeeded (including a dry run), `1` when one or more Parents failed or the run was refused, `2` when no Parent Work Items matched, `3` when authentication failed, and `4` when the run was cancelled or timed out. By default the run stops after the first failing Parent Work Item: no further Parent Work Item starts, but Parent Work Items already under way (up to 10 at once) still finish, so a run of 10 Parent Work Items or fewer processes all of them. Pass `--continue-on-error` to keep processing the rest. To retry only the Parent Work Items that failed, re-run with `--parent`; with `excludeIfHasTasks: true` in the Template, Parent Work Items that already have Tasks are skipped. A Parent Work Item a stopped run left partly created is skipped too, so finish it with `--parent <id> --resume` instead.

See [Automate With The CLI](#automate-with-the-cli) for scripts and CI, and the [`generate` reference](./Cli-Reference.md#generate) for every option.

### Undo A Generation Run

Every `generate --execute` is a **Generation Run** with its own run id: the CLI prints it as `Run id` in the report, and every Task the run creates records it. **Undo** removes a Generation Run's Tasks again, so a wrong Template or the wrong Parent Work Items no longer means deleting Tasks by hand.

- **CLI**: `atomize undo` lists your runs, `atomize undo --run <id>` previews, and adding `--execute` removes. See the [`undo` reference](./Cli-Reference.md#undo).
- **VS Code**: run **Atomize: Undo a Generation Run**, pick a profile, then pick the run. A finished Generate result also offers **Undo this run** when it created Tasks.
<!-- atomize:feature studio -->
- **Atomize Studio**: the Generate Area lists **Recent Generation Runs**, each with an Undo button. **Look further back** widens the list.
<!-- /atomize:feature -->

**The run list.** Runs are found by the Tasks you created within the last 30 days, grouped by run id, newest first, each with its Template, Task count and Parent Work Items. Older runs appear only when you ask: `--since <date>` in the CLI, **Look further back** in VS Code<!-- atomize:feature studio --> and Studio<!-- /atomize:feature -->. Undo always acts on one whole run, never on hand-picked Tasks.

**The dry run.** Choosing a run, or running `atomize undo --run <id>` without `--execute`, removes nothing. It lists the Tasks that would be removed and the ones that would be kept, each with the reason.

**What is kept, and why.** Undo removes only Tasks that you created and that nobody has changed since. Atomize checks this against the platform's own record (who created the Task, and whether it has any revision after creation), never against the run marker alone. A Task is kept when:

- someone else created it, or
- it has changed since it was created: an edited field, logged work or a state change.

Kept Tasks are listed with who changed them and when, and are never removed. The rule is deliberately strict, so Undo can't delete work a teammate has started. Tasks you want gone anyway can be deleted in Azure DevOps.

**What does not keep a Task on Azure DevOps.** Only a new revision keeps a Task. On Azure DevOps, editing a link comment, or the link a later Resume adds to a Task, does not create a revision, so Undo does not see it and still removes the Task if nothing else changed. Don't rely on a link edit to protect a Task from Undo: change one of its fields instead. The Mock adapter, used for offline testing, is stricter: it records a revision for a link-comment edit too, so a Task edited that way is kept there but removed on Azure DevOps.<!-- atomize:feature github --> See [ADR-0076](./adr/0076-undo-is-creator-only-and-untouched-only.md).<!-- /atomize:feature -->

**The Recycle Bin.** Removed Tasks are deleted to the Azure DevOps Recycle Bin, not destroyed, so they can be restored there. A removed Task no longer counts toward `excludeIfHasTasks`, so you can fix the Template and run the same Parent Work Items again.

**Confirming and cancelling.** The CLI asks before removing; VS Code<!-- atomize:feature studio --> and Studio<!-- /atomize:feature --> show the preview and ask you to confirm with an explicit **Remove *N* Tasks** step. Cancelling mid-removal (Ctrl+C in the CLI, **Cancel** in VS Code<!-- atomize:feature studio --> and Studio<!-- /atomize:feature -->) stops starting new deletes; deletes already sent finish. The Tasks it never reached remain, and the CLI exits `4`. Run Undo again to remove them. A Task whose delete fails is reported with the error and the CLI exits `1`.

**In CI.** Without a terminal there is nobody to confirm, so `atomize undo --run <id> --execute` refuses to run unless you also pass `--auto-approve`. Add `--json` to read the result, which lists what was removed, kept and failed. In a terminal, `--execute --json` still shows the plan (on stderr, so stdout stays JSON) before asking you to confirm. Exit codes: `0` success, or you declined the confirmation; `1` a delete failed (or the request was refused); `2` the run was not found; `4` cancelled part-way.

```bash
atomize undo --run 7f3a9c21 --execute --auto-approve --json
```

**The marker on a Task.** To group Tasks by run, Atomize writes a marker in the comment of each Task's link to its Parent Work Item, for example `Atomize 1 · template:backend-api · rev 1.2 · run 7f3a9c21`. In Azure DevOps, open the Task, then its **Links** tab: the marker is the link's comment. It records the Catalog Template, its Revision and the Generation Run (its 8 hex digits are the run id), and **Finish partly created Parent Work Items** uses it to find the Template again. It is a hint, not proof. Anyone who can edit the Task can edit the comment, and on Azure DevOps editing a link comment adds no revision, so the change can't be seen afterwards. That is why Undo never trusts it alone: a wrong marker can at worst mislabel which run one of your own untouched Tasks belongs to. Tasks created before Atomize wrote the marker have none, so Undo and Resume don't recognize them.

**Who can undo.** Atomize acts with your own token, so Azure DevOps stays the real permission boundary. Removing needs the **Delete and restore work items** permission in the project; an organisation that denies it makes Undo fail with a clear refusal, which is how to lock Undo down. See [Authentication](./Auth-Guide.md#required-permissions).

**Runs from a pipeline.** A pipeline creates Tasks as its build identity, not as the person who started it, so a person's Undo doesn't see those runs and a lead has to clean them up from the Recycle Bin. Whether the pipeline can undo its own runs has not yet been checked against a real organisation, so don't rely on it (tracked in issue #379).

<!-- /atomize:section -->

<!-- atomize:section workflow-plan-drift -->

## Plan Drift

A breakdown can stop matching the plan after it is made: a Parent Work Item is re-estimated, a Template gets a new Revision, or a Task is deleted or renamed. **Plan Drift** is the difference between a Parent Work Item's existing Atomize-created Tasks and the plan Atomize would make for it today. Every dry run against real Parent Work Items reports it: the CLI's default `generate`, and in VS Code the Generate Panel's dry run and Live Preview<!-- atomize:feature studio -->, and the Preview step of Atomize Studio's Generate Area<!-- /atomize:feature -->. There is no separate command. Mock Preview has no existing Tasks, so it reports none.

Plan Drift is only reported. Atomize never changes or removes a Task because of it.

### Which Tasks are compared

- Only child Tasks of the Template's Task type that carry Atomize's marker (see [Undo A Generation Run](#undo-a-generation-run)). Hand-made Tasks, and Tasks made before Atomize added the marker, are never reported.
- Every Parent Work Item in the dry run that has such Tasks, including those `excludeIfHasTasks` skips.
- Only Tasks made by the Template you are running. Tasks made by another Template are reported as **Made by** that Template and not compared. A Catalog Template is identified by its Catalog ref, and a Template file by its `name`, so running a Catalog Template by its file path in the CLI counts as a different Template.
- VS Code records a Template file that is in the Catalog by its Catalog ref. Tasks that earlier releases of the extension created from such a file recorded it as a file, so they show as made by another Template.

Planned Tasks and existing ones are matched by title, the same way as a [Resume](#a-run-stopped-part-way), with each copy of a repeated task matched on its own.

### What is reported

| Kind | Meaning |
|------|---------|
| **Estimates** | A Task's planned estimate differs from the one today's plan gives it, shown as *current* now, *planned* planned. |
| **Revision** | Tasks record a different Revision (the Template's `version`) than the Template has now, or none. A Template without a `version` is never reported for its Revision. |
| **Missing** | The plan has a Task that the Parent Work Item doesn't. |
| **Not in plan** | An Atomize-created Task that today's plan no longer has. |

A Parent Work Item whose Tasks match says so (**No Plan Drift**; the CLI lists them together as `No Plan Drift:`).

**Estimates** are read from the field that holds the planned estimate (Original Estimate on Azure DevOps), not Remaining Work, so burning work down is not Plan Drift. A Template that sets its own `estimation.targetFields` is compared on the first of them. Today's value includes the Template's Estimation Conversion and rounding. A Task is not compared when the plan gives it no estimate, or when more than one child has its title.

**Renamed Tasks** show twice: the planned title as **Missing** and the existing Task as **Not in plan**. The same happens when a task title interpolates something that changed, such as the Parent's title. A Resume would then create a second Task for the same work, so check the list first.

A planned Task whose title a hand-made Task, or one from another Template, already has is not **Missing**: a Resume would not create it.

When the Parent Estimate is [unresolvable](./Template-Reference.md#unresolvable-parent-estimates), the report says why. With `ifParentHasNoEstimation: skip` there is no plan, so neither estimates nor Tasks are compared; with `blank`, estimates are not compared; with `use-default`, Tasks are compared with the default-based plan.

### Acting on it

Missing Tasks are the one thing Atomize can fix, with a [Resume](#a-run-stopped-part-way): it creates them and leaves every existing Task as it is. Change or remove other Tasks yourself.

- **CLI**: the dry run groups Plan Drift by Parent Work Item and kind, and prints the Resume command for the Parents with missing Tasks:

```text
Plan Drift:

  1 Parent Work Item has Plan Drift

  123: Implement user authentication API
    Estimates:
      - Implement API Change (456): 10 hours now, 16 hours planned
    Missing:
      - Verify API Behavior
  To add missing Tasks: atomize generate template:backend-api --parent 123 --resume --execute
```

- **VS Code**: each Parent Work Item in the dry run or Live Preview has its Plan Drift, with links to the Tasks. **Resume to create missing Tasks** opens a Generate Panel dry run of that Parent Work Item as a Resume; nothing is created until you confirm.
<!-- atomize:feature studio -->
- **Atomize Studio**: each Parent Work Item in the Preview has its Plan Drift, with links to the Tasks. **Add missing Tasks (Resume)** previews a Resume of that Parent Work Item; nothing is created until you confirm.
<!-- /atomize:feature -->

For scripts, see [Machine-readable output](#machine-readable-output).

<!-- /atomize:section -->

<!-- atomize:section workflow-customize -->

## Create Or Customize Templates

Choose the creation path based on what you already have.

| Goal | Recommended path |
|---|---|
| Start from a known pattern | Browse the Catalog or run `atomize template create --from <name>` |
| Build manually | Use the template wizard or edit YAML directly |
| Capture team practice | Use AI-assisted creation with your written process as a Reference Document |
| Draft from prose | Use AI-assisted template creation |
| Reuse shared task groups | Create a mixin and include it from templates |

See [Template Creation](./Template-Creation.md) for creation workflows.

## Manage Profiles

Profiles keep credentials out of command flags and editor settings.

In VS Code, run **Atomize: Manage Profiles** to add, test, rotate, remove, and set defaults.

From the CLI:

```bash
atomize auth list
atomize auth add work-ado
atomize auth test work-ado
atomize auth rotate work-ado
atomize auth remove old-profile
```

Azure DevOps profiles have their own default, set with `atomize auth use`. AI-assisted template creation does not use a Connection Profile at all: it authenticates through a separate Copilot Session; see [Auth Guide](./Auth-Guide.md).

<!-- /atomize:section -->

## Automate With The CLI

<!-- atomize:section workflow-cli-automation -->

Automation should validate Templates before live execution, authenticate from a secrets store, and treat Task creation as an explicit step.

```yaml
name: Atomize

on:
  workflow_dispatch:

jobs:
  generate:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4

      - name: Install Atomize
        run: npm install -g @sppg2001/atomize

      - name: Validate templates
        run: atomize validate template:backend-api --strict --quiet

      - name: Configure profile
        env:
          AZURE_DEVOPS_PAT: ${{ secrets.AZURE_DEVOPS_PAT }}
        run: |
          echo "$AZURE_DEVOPS_PAT" | atomize auth add ci \
            --org-url "${{ secrets.AZURE_DEVOPS_ORG_URL }}" \
            --project "${{ secrets.AZURE_DEVOPS_PROJECT }}" \
            --team "${{ secrets.AZURE_DEVOPS_TEAM }}" \
            --default \
            --pat-stdin \
            --insecure-storage

      - name: Generate tasks
        run: |
          atomize generate template:backend-api \
            --execute \
            --auto-approve \
            --output report.json
```

Use `--auto-approve` only in jobs where Task creation is intentional. A job that should only check the plan can run the same command without `--execute`: dry runs never create Tasks.

### Authentication

Create a short-lived Connection Profile in the job from your secrets store, and pass the token through `--pat-stdin` so it stays out of process listings and logs. See [CI/CD Setup](./Auth-Guide.md#cicd-setup) for the full options and [Profile Resolution Order](./Auth-Guide.md#profile-resolution-order) for how commands choose a profile.

### Machine-readable output

| Command | Output |
|---------|--------|
| `generate --output <file>` | Writes the run's JSON report to a file alongside the normal terminal output. Descriptions, custom field values, and raw platform data are left out unless you pass `--include-sensitive-report-data`. |
| `generate --json` | Prints the JSON report to stdout and nothing else. It runs a dry run unless you also pass `--execute`. |
| `generate --json-stream` | Prints newline-delimited JSON: a `{"event":"progress",...}` line per progress event, then a final `{"event":"report",...}` line. |
| `validate --output json` | Prints the validation result as JSON to stdout. |
| `auth list --json`, `template list --json`, `fields list --json`, `queries list --json` | Print results as JSON to stdout, with progress on stderr. |

`--json` and `--json-stream` cannot be combined, and both imply `--quiet`.

A dry run's JSON report carries [Plan Drift](#plan-drift). In the `--json-stream` report event the report is under `data`.

| Field | Contents |
|-------|----------|
| `parentsWithDrift` | How many Parent Work Items have Plan Drift, skipped ones included. Tasks made by another Template count; an unresolvable Parent Estimate alone does not. |
| `results[].planDrift` | One Parent's `estimate`, `missing`, `notInPlan` and `otherTemplates` lists, plus `revision` and `unresolvedEstimate` when they apply. Absent when the Parent has no Atomize-created Tasks; all four lists empty and no `revision` or `unresolvedEstimate` means no Plan Drift. On a Resume, `coveredNotInPlan` holds the IDs in `resume.notInPlan` that Atomize created. |
| `skippedPlanDrift` | `parentId`, `title` and `planDrift` for Parents that `excludeIfHasTasks` skipped, which have no entry in `results`. With `--limit <n>` (or the filter's `limit`), at most `n` are listed, and `parentsWithDrift` counts only those. Absent when there are none. |

Plan Drift does not change the exit code, so a pipeline that should fail on it has to read the report. A run where `excludeIfHasTasks` skips every Parent Work Item still exits `2` and prints its report:

```bash
atomize generate template:backend-api --profile ci --json > report.json || [ $? -eq 2 ]
jq -e '.parentsWithDrift == 0' report.json
```

### Exit codes and failure handling

| Code | `generate` | `validate` |
|------|------------|------------|
| `0` | Every Parent Work Item succeeded, including a dry run | The Template is valid |
| `1` | One or more Parents failed, or the run was refused | Validation failed |
| `2` | No Parent Work Items matched the filter or `--parent` IDs | |
| `3` | Authentication failed | |
| `4` | The run was cancelled (Ctrl+C) or timed out before it finished | |

The exit codes are the same with `--json` and `--json-stream`. A run with no matching Parent Work Items exits `2` and still prints its report, with `parentsProcessed: 0`.

- By default `generate` stops after the first failing Parent Work Item: no further Parent Work Item starts, though the ones already under way (up to 10 at once) still finish. `--continue-on-error` processes the rest and still exits `1` if any failed.
- Test against a few items with `--limit <n>` before a full `--execute` run.
- Re-run failed Parent Work Items with `--parent <ids...>`. With `excludeIfHasTasks: true` in the Template, Parent Work Items that already have Tasks are skipped, so a retry does not duplicate them.
- A run that exits `4` stopped before finishing. Its report lists the Parent Work Items it left partly created (`stoppedEarly`) and those it never started (`stopped.parentsNotStarted`). Finish the first with `--parent <ids...> --resume` and run the second with `--parent <ids...>`.

See the [CLI Reference](./Cli-Reference.md#commands-overview) for every command and flag.

<!-- /atomize:section -->

## Troubleshooting

<!-- atomize:section workflow-troubleshooting -->

### Atomize Command Not Found

This applies to terminal/CI use of the CLI only: the VS Code extension runs Atomize directly and does not need the CLI installed. Install the CLI:

```bash
npm install -g @sppg2001/atomize
```

### A Run Stopped Part-Way

A Generation Run that is cancelled, or that stops after six minutes without progress, keeps the Tasks it already created. A Parent Work Item it was working on is left a **Partly Created Parent**: some of its planned Tasks exist and the rest don't. Because that Parent Work Item now has Tasks, a rerun with `excludeIfHasTasks: true` skips it, and every surface flags a skipped Parent Work Item that looks partly created.

Finishing it is a **Resume**: Atomize plans the Parent's Tasks again from the Parent Work Item as it is now, and creates only the planned Tasks whose title isn't already among the Parent's child Tasks. Existing children are never changed or deleted, and links are made only where one side is a new Task. The preview shows which Tasks already exist, which will be created, and which children aren't in the plan; a dry run also reports [Plan Drift](#plan-drift). A Parent Work Item with no Tasks yet gets all its planned Tasks, so one Resume can finish untouched and partly created Parent Work Items together. A Resume applies only to Parent Work Items you name. If the Tasks were made from a Template file, Atomize records only the file's name, never its path, and won't guess which file you mean: name it (`atomize generate path/to/checkout.atomize.yaml --parent 39 --resume`), or confirm the one matching file Atomize offers in an interactive session. Installing the Template into the Catalog (`atomize template install <file>`) lets Resume find it without naming it. A Task renamed since the stopped run no longer matches its plan, so check the preview before creating.

A stopped run lists, in one place, the Parent Work Items it left part-way through and those it never started, all ticked to finish together. A dry run that skipped partly created Parent Work Items lets you tick them to include them in the same run.

- **CLI**: `atomize generate <template> --parent <ids...> --resume`, then add `--execute`. The Template is optional when every named Parent's Tasks record the same Catalog Template; Atomize refuses, asking you to name one, when they record different Templates, a Template file, a Template that no longer resolves, or nothing (hand-made Tasks, or Tasks made before Atomize recorded it). Naming a Template that differs from the recorded one still resumes, with a warning for each such Parent Work Item (in the CLI and the VS Code Generate panel<!-- atomize:feature studio -->, and in Studio's Generate area<!-- /atomize:feature -->). A stopped run prints this command with the Parent IDs filled in, both kinds included. A dry run that skipped partly created Parent Work Items prints it for those alone (under Plan Drift when it lists their missing Tasks), and, if it previewed other Parent Work Items, once more (**To include them in this run**) for both together.
- **VS Code**: **Finish selected Parent Work Items** in the Generate Panel's result, **Include in this run** in its dry run, or switch on **Finish partly created Parent Work Items** in **Atomize: Generate**'s Work Item Browser to pick Parent Work Items yourself.
<!-- atomize:feature studio -->
- **Atomize Studio**: **Finish selected Parent Work Items** in the Generate result, **Include in this run** in its Preview, or tick **Finish partly created Parent Work Items** in the Work Item Browser.
<!-- /atomize:feature -->

### No Parent Work Items Found

Run a dry run with a known Parent ID:

```bash
atomize generate my-template.atomize.yaml --profile work-ado --parent 123
```

If that works, broaden the template filter or inspect saved-query results.

### Authentication Failed

```bash
atomize auth list
atomize auth test work-ado
atomize auth rotate work-ado
```

Verify the PAT has Work Items read/write access.

### Validation Failed

Run strict validation for clearer failures:

```bash
atomize validate my-template.atomize.yaml --strict
```

Common causes include estimation percentages that do not sum to 100, invalid dependency IDs, missing task titles, and custom fields that need [Online Validation](./Validation-Modes.md#offline-and-online-validation). See [Common Validation Errors](./Common-Validation-Errors.md) for each message and its fix.

<!-- /atomize:section -->
