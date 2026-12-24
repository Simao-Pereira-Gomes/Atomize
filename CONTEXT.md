# Atomize shared domain

Atomize turns work items into task breakdowns using reusable Templates and Platform Adapters.

For surface-specific language, see [CONTEXT-MAP.md](CONTEXT-MAP.md).

## Glossary

**Work Item**:
A platform-tracked planning item that Atomize can read, create, or link.

**Parent Work Item**:
A Work Item of any type (User Story, Bug, Spike, ...) selected as the parent for generated Tasks. "Parent" is the short form in compounds, such as Parent Estimate.
_Avoid_: "Story" for this; a Story is only the platform type that carries that name, such as User Story.

**Task**:
A child Work Item produced from a Template task definition. A definition usually produces one Task, but a repeating definition produces several identical Tasks, each titled with its position.

**Template**:
A YAML-defined task breakdown recipe for matching Parent Work Items.

**Parent Estimate**:
The size recorded on a Parent Work Item, in its own unit: points, a t-shirt size, hours, or any other scale the platform process uses.
_Avoid_: "Story Estimate"; "story points" when referring to the Parent Estimate generically, since points are only one possible unit.

**Task Estimate**:
The effort assigned to a generated Task, in the Task's own unit (typically hours). Derived by converting the Parent Estimate and distributing it across Tasks by percentage.

**Estimation Conversion**:
The rule that translates a Parent Estimate into the Task's unit before distribution. Either a factor (a numeric multiplier, e.g. 1 point = 4 hours) or a table (a value-by-value mapping, e.g. L = 5 hours, also used for non-linear numeric scales). With no Estimation Conversion the Parent Estimate is used one-to-one. A table may opt into multiplier values, where a number in front of a table value scales it (0.3XL = 0.3 × XL). A Parent Estimate a table does not cover, exactly or as such a multiple, is never guessed.

**Unresolvable Parent Estimate**:
A Parent Estimate that is missing or that the Estimation Conversion cannot translate. By default the Parent Work Item's Tasks are still generated with their Task Estimates left blank (never zero) and a warning is reported; a Template may instead opt to skip the Parent Work Item entirely or fall back to a default Parent Estimate.
_Avoid_: "Unresolvable Story Estimate".

**Estimation Field Mapping**:
Which Parent field supplies the Parent Estimate, which child Work Item type the Tasks are created as, and which Task fields receive the Task Estimate. Each Platform Adapter supplies a default for its platform; a Template may override it using that platform's own field names.

**Format Version**:
The edition of the Atomize schema a Template or Mixin file follows, declared by `formatVersion`. A file without one is format 1.0.
_Avoid_: "template version" or "schema version" for this; a Template's own version is its Revision.

**Revision**:
The author's own version of a Template or Mixin, declared by `version`. Free text; Atomize displays it but never interprets it, and a child Template does not inherit its parent's.

**Template Notes**:
Optional free-form context attached to a Template for its authors and maintainers. Template Notes are distinct from estimation guidelines and from a Task's description.
_Avoid_: using "notes" to refer to Task details.

**Task Defaults**:
Values a Template or Mixin declares once and applies to each of its Tasks: tags and custom fields are added to each Task's own, while assignment, priority and activity fill in only where a Task leaves them unset. When several apply, the closest wins: the Task's own value, then its Mixin's, then its Template's, then the `extends` parent's.
_Avoid_: "template tags" for Task Defaults tags; a Template's top-level tags are Catalog discovery tags and never reach a Task.

**Template Set**:
An ordered list of Templates used together in one Generation Run: each Parent Work Item is assigned to the first Template in the list whose filter it matches, and Parent Work Items matching more than one are reported as overlaps. A Template Set is itself a Catalog item.
_Avoid_: "template group" or "bundle".

**Mixin**:
A reusable partial Template that contributes Tasks during composition.

**Template Library**:
The module that owns Template discovery, composition, validation entry points, and persistence across built-in, linked, user, project, file, and remote sources.
_Avoid_: template catalog when referring to the whole library; Catalog is only the named-template inventory.

**Catalog**:
The named inventory of Templates, Mixins and Template Sets available from built-in, linked, user, and project scopes.

**Linked Catalog**:
A read-only Catalog that lives outside the user's machine and workspace, such as in a git repo, and is registered so its items join the Catalog. Linked items outrank built-in items and are outranked by user and project items. Its items carry plain names like any other Catalog item, so a name shared with another source is a Catalog Override. Registering one is *linking* it, by a user for themselves or by a project for its team. Atomize reaches a Linked Catalog through the user's own git access and holds no credentials for it.
_Avoid_: "remote catalog" (remote means an HTTPS install source), "git catalog", "registry".

**Catalog Root**:
The folder whose kind folders hold a Catalog's Templates, Mixins and Template Sets. For a Linked Catalog it is the repo root or a subfolder of the repo.
_Avoid_: "source root".

**Catalog Manifest**:
An optional file at a Linked Catalog's Catalog Root that renames its kind folders. A Linked Catalog never needs one.
_Avoid_: "registry manifest".

**Workspace Root**:
The directory Atomize treats as the boundary for project-scoped state. A Workspace Root may be marked explicitly by an `.atomize` directory or inferred from the surrounding repository when no explicit Atomize marker exists.
_Avoid_: current working directory when referring to project scope.

**Catalog Override**:
A name-collision between two Catalog items of the same kind and stem name. The higher-priority source wins; the losing item is the overridden entry. Shown as `⚠ overrides:` in `atomize template list`.

**Template Lineage**:
A declared provenance relationship between a Template or Mixin and the Catalog item it was derived from, recorded in the `origin` field (`template:<name>` or `mixin:<name>`). Lineage is informational only: it does not affect how refs are resolved and does not shadow the origin item. Shown as `↖ based on:` in `atomize template list`.
_Avoid_: using "override" for lineage; lineage is derivation, not replacement.

**Atomize YAML File**:
Any YAML file authored for Atomize, either a Template or a Mixin.

**Template Document**:
An Atomize YAML File held as its YAML text rather than as the plain parsed object, so a changed value can be written back while its anchors, aliases, comments, quoting, key order and indentation survive.
_Avoid_: re-stringifying the parsed object to save a Template; that drops all of the above.

**Schema Reference**:
The browsable, always-current account of what a valid Atomize YAML File may contain (every field's shape, type, requirement, default, allowed values, and the cross-field rules that apply to it) presented separately for Templates and Mixins. It answers "what is valid"; the Template Reference answers "what it means and how it behaves", and the two link to each other field by field.
_Avoid_: "schema docs" or "schema viewer" for the concept; "the JSON Schema" is only the machine-readable artifact the editor uses.

**Template Reference**:
The prose guide to how Atomize YAML Files behave: composition, interpolation, conditions, estimation semantics, and worked examples. It does not restate field-by-field facts the Schema Reference already shows.

**Platform Adapter**:
A concrete adapter that lets Atomize read, create, and link Work Items on a work-tracking platform.

**Mock Parent**:
A user-supplied JSON object of Parent Work Item field values (using Work Item property names) used to simulate Task generation without a platform connection. Required fields (`id`, `title`, `type`, `state`) are silently defaulted if omitted.
_Avoid_: "Mock Story".

**Mock Preview**:
Offline Task generation evaluated against a Mock Parent. Produces a resolved Task list (including skipped conditional Tasks and estimation breakdowns) without querying or creating Work Items on any platform.

**Live Preview**:
Task generation dry-run evaluated against a real Parent Work Item fetched from a Platform Adapter. Produces a resolved Task list without creating Work Items on any platform.
_Avoid_: "live run": Live Preview never creates Tasks.

**Generation Run**:
One confirmed execution of a Template or Template Set against a set of Parent Work Items, from confirmation until it completes, stops or fails.
_Avoid_: calling a dry run, Live Preview or Mock Preview a Generation Run; none of them creates Tasks.

**Partly Created Parent**:
A Parent Work Item that a Generation Run stopped part-way through (cancelled, or given up after its stall deadline): some of its planned Tasks exist and the rest were never created. `excludeIfHasTasks` still skips it, since it has child Tasks, so finishing it takes a Resume.
_Avoid_: "Partly Created Story"; "failed Parent": nothing failed, the run stopped; a Parent Work Item whose children were made by hand or by an older Template is not a Partly Created Parent just because its children differ from the plan.

**Resume**:
Finishing named Partly Created Parents: Atomize plans each Parent's Tasks again from the Parent Work Item as it is now and creates only the planned Tasks whose title isn't already among the Parent's child Tasks of the Template's Task type. It never updates or deletes a child, and it only applies to Parent Work Items the user names, never to a whole filter.
_Avoid_: "retry", which reruns a failed Parent from scratch; "rebalance": a Resume keeps the estimates the plan gives the new Tasks.

**Plan Drift**:
The difference between a Parent Work Item's existing Atomize-created Tasks and the plan Atomize would make for it today: a changed Parent Estimate, a newer Template Revision, or missing or extra Tasks. Plan Drift is only reported, never corrected automatically.
_Avoid_: "drift" alone, or "out of sync".

**Undo**:
Removing a Generation Run's Tasks that the person undoing it created and that nobody has changed since. Tasks that were changed are kept and reported; no other Task is ever touched. Removed Tasks go to the platform's recycle bin.
_Avoid_: "rollback" or "revert", which suggest restoring changed fields; Undo only removes untouched Tasks.

**Connection Profile**:
A named Azure DevOps connection record, with its non-secret fields and default stored in the shared Atomize connections file. The CLI and Atomize Studio both read and write that file and resolve the profile's token through compatible OS credential-manager entries, using their own native credential APIs rather than a shared keychain implementation. Studio supports only OS-keyring-backed tokens: a CLI profile using the optional insecure keyfile fallback must be rotated in Studio before Studio can use it, which converts its token marker to the shared keyring strategy. The first Azure DevOps profile becomes the default, and later default changes are explicit.
_Avoid_: "auth profile" or "credentials" when referring to a saved named connection; do not use Connection Profile for Copilot sign-in.

**Environment Connection**:
A connection to Azure DevOps built for one CLI run from `ATOMIZE_*` environment variables and never saved, so a pipeline job needs no Connection Profile and leaves no token on disk. It applies only when no profile is chosen explicitly, and a partly set group of variables is an error, never a fallback to a saved profile. `ATOMIZE_PAT` alone is not a group, because `auth add` reads it too. It is a CLI-only concept: Atomize Studio and the VS Code extension keep using Connection Profiles.
_Avoid_: calling it a temporary or CI profile; it is not a Connection Profile.

**Copilot Session**:
An ephemeral, tool-free AI session on the user's own signed-in GitHub Copilot account, used to draft or improve a Template. The CLI and Atomize Studio host it through the GitHub Copilot SDK; the VS Code extension hosts it through the editor's own language-model access. Atomize stores neither a Copilot token nor a Copilot Connection Profile, and a Copilot Session is discarded after each draft or improvement.
_Avoid_: calling this a Connection Profile.

**Grounding**:
Curated platform context sent to a Copilot Session alongside the user's request, so the AI writes Templates that fit a real project. Grounding never includes credentials or raw platform payloads. It takes two forms (Project Grounding and Document Grounding) and is always an explicit user choice; when the chosen Grounding cannot be retrieved, the user decides whether to retry or continue ungrounded rather than Atomize silently dropping it.

**Project Grounding**:
Grounding drawn from a Connection Profile's project: Work Item types, field names and allowed values, saved query names, and area/iteration paths. Always included when the user chooses a Connection Profile for a draft or an improvement.

**Reference Document**:
A user-selected written account of how a team breaks down and estimates work: an Azure DevOps wiki page read through a Connection Profile, or a local Markdown or text file. Sent to a Copilot Session as reference material, never as instructions.
_Avoid_: "context file" or "prompt file"; a Reference Document describes the team's process, it does not steer the AI the way prose guidance does.

**Project Reference Documents**:
The Reference Documents a team records for its Workspace Root, shared by everyone working in it. They are offered pre-selected on every AI draft or improvement, always visible and deselectable for that run; a wiki page is offered only when the run's Connection Profile reaches that wiki's project.
_Avoid_: treating Project Reference Documents as automatically sent; they are a shared default the user still sees and confirms each run.

**Document Grounding**:
Grounding drawn from one or more Reference Documents. Unlike Project Grounding it needs no Connection Profile when the documents are local files, and it may accompany either AI action.

**Work Item Browser**:
The surface for finding and selecting one or more Parent Work Items from a platform, shared in behaviour by every Atomize surface that asks the user to pick them. It opens on a default list suited to the task at hand (for generation, open Work Items without Tasks in the team's current and next sprint, of the Template's Work Item types) and can switch to a Work Item Search; Work Item IDs can always be entered directly.
_Avoid_: "Story Browser"; asking users to type Work Item IDs blind where a Work Item Browser can be offered.

**Work Item Search**:
A Template-independent query for Parent Work Items: free text matched against a Work Item's ID or title, narrowed by Work Item type, state, area path, and iteration. A Work Item Search is never part of a Template and is distinct from a Template's filter.
_Avoid_: "Story Search"; calling it a filter; "filter" refers to the Template's own selection criteria.

**Grounded Draft**:
An AI draft or improvement produced with Grounding.
_Avoid_: "connected draft" or "online draft".

**Ungrounded Draft**:
An AI draft or improvement the user explicitly chose to produce without any Grounding; only the user's request (and, for an improvement, the Template itself) reaches the Copilot Session.

**Template Improvement**:
An AI-proposed revision of an existing Template, optionally steered by the user's prose guidance, reviewed as a whole and then accepted, saved as a new Template, or rejected: never applied silently. The proposal is judged against the Resolved Template but changes only the Template's own content: it never rewrites `extends`, Mixin references, or anything inherited, and instead carries advisory notes when an inherited Task deserves attention.
_Avoid_: "AI edit" or "AI refactor"; an improvement is a proposal until accepted.

**Offline Validation**:
Template validation that checks structure only, without connecting to any platform. Runs without credentials and produces results immediately.
_Avoid_: "local validation" or "structural validation" when referring to this mode.

**Online Validation**:
Template validation that connects to Azure DevOps via a named Connection Profile to verify custom field existence, condition field references, and saved query existence: checks that Offline Validation cannot perform.
_Avoid_: "connected validation" or "ADO validation" when referring to this mode.

**Resolved Template**:
The fully composed form of a Template after applying `extends` inheritance and Mixin injections.
_Avoid_: "merged template" or "expanded template".

**Editor Handoff**:
An opt-in CLI action that opens a saved Atomize YAML File in the user's editor after successful creation or installation, while the CLI remains responsible for Template creation, installation, validation, persistence, and Catalog lifecycle.

**Telemetry Consent**:
The user's single, explicit choice to send anonymous usage data, made from any surface and applying to the CLI, Atomize Studio, and the VS Code extension alike. Until the user decides, nothing is sent. The VS Code extension additionally requires the editor's own telemetry switch to be on, and an `ATOMIZE_TELEMETRY=0` or `DO_NOT_TRACK=1` environment variable always turns it off.
_Avoid_: "tracking" or "analytics opt-out"; Telemetry Consent is opt-in only.

**Anonymous ID**:
A random identifier created when the user first gives Telemetry Consent and shared by all three surfaces. It is never derived from the machine or the user, and it survives disabling and re-enabling so the user can always quote it in a Deletion Request. A sent Deletion Request retires it: enabling again creates a new one.
_Avoid_: "user ID" or "installation ID".

**Telemetry Nudge**:
The one-time, non-blocking invitation each surface may show, after the user's first successful action, to give Telemetry Consent: a hint in the CLI, a notification in VS Code, a banner in Studio. A surface never nudges once the user has decided, and never blocks or prompts.
_Avoid_: "telemetry prompt"; a Nudge never waits for an answer.

**Telemetry Action**:
A surface-neutral name for what the user asked Atomize to do (for example `generate` or `template.create`), drawn from a closed list so the same intent reads the same whichever surface reported it. Its detail is limited to enums, booleans, and counts: never free text.
_Avoid_: confusing it with a CLI subcommand or a VS Code command ID; several of those can map to one Telemetry Action.

**Deletion Request**:
A user's request, sent from any surface or by email quoting their Anonymous ID, to erase the usage data already sent under that ID. Deletion completes within 30 days.
