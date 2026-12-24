# Atomize Studio context

Atomize Studio is a standalone desktop application covering visual Template authoring, task generation, Catalog management, and Connection Profile management: the desktop counterpart to the CLI and the VS Code extension. It consumes the shared Atomize domain in [../../CONTEXT.md](../../CONTEXT.md).

## Glossary

**Atomize Studio**:
A standalone desktop application organised as independent Studio Areas (Templates, Generate, Runs, Catalog). The Templates Area supports four Starting Paths (scratch, Catalog Clone, Open, and AI draft) all converging on the same visual authoring surface, though Open is the exception: saving back to its original file continues that file's identity rather than detaching into a new Template. Formerly named Template Builder.
_Avoid_: Template Builder, its former name, now inaccurate since scope extends well beyond authoring; conflating with the CLI template wizard, which is a sequential terminal-driven flow for template authoring only.

**Studio Area**:
One of Atomize Studio's independent top-level areas (Templates, Generate, Runs, or Catalog) each reachable directly from the sidebar rather than as a step in a linear flow.
_Avoid_: "panel", the VS Code extension's term for its webview surfaces (Generate Panel, Mock Preview Panel, Live Preview Panel), which are commands rather than persistent sidebar destinations; "Section", the app's separate term for Templates' internal authoring steps (Basic Info, Filter, Tasks, Estimation, Validation, Metadata, Review); conflating with Global Settings, which is reachable from every Studio Area rather than being one itself.

**Navigation History**:
The global record of Studio Area and Surface transitions the user has made, backing a single persistent Back control. Back pops the history and is always non-destructive: it never touches the Authoring Store, matching how switching Studio Areas already behaves. It is distinct from Discard, which clears the current Template from the Authoring Store and resets Navigation History to a fresh Starting Paths root rather than leaving a history entry that points at a Builder screen whose backing Template no longer exists. Builder Sections and other surface-internal toggles are not part of Navigation History.
_Avoid_: treating Back as capable of undoing a Discard, Scratch, Catalog Clone, Open, or AI draft (each of those resets Navigation History as well as the Authoring Store, so there is nothing for Back to return to across that boundary; assuming Navigation History tracks Section changes); it only tracks Studio Area and Surface transitions.

**Global Settings**:
Atomize Studio's app-wide settings surface, reachable from any Studio Area rather than scoped to one. Hosts appearance (Theme) and Connection Profile management (add, rotate, set default, remove): capability the Templates Area's own header previously owned before the sidebar shell introduced independent Studio Areas.
_Avoid_: treating Global Settings as a fourth Studio Area: it has no sidebar entry and is not itself a navigation destination among Templates/Generate/Runs/Catalog.

The shared **Schema Reference** is reachable through the compact Help (?) menu beside
Global Settings, alongside a browser link to the Template Reference. Opening
it records a Navigation History transition and keeps the underlying view mounted;
Back restores the current Builder section and local inputs without changing the
Authoring Store. It uses Studio's bundled schema and installed version, and opens
Template Reference links in the system browser. It has no Studio Area or sidebar slot.

Builder field info buttons pass explicit document paths through the shared Permalinks
module into the embedded Schema Reference. Concrete task indices resolve to `tasks[]`.
Studio uses host-supplied targets rather than URL fragments and hides Copy link;
Navigation History restores the underlying task editor, inputs, focus and scroll.

**Usage Data Settings**:
The "Usage data" section of Global Settings: a toggle for the shared Telemetry Consent, a scope line naming the CLI, Studio and the VS Code extension, what is collected, the Anonymous ID, Request deletion, and Learn more. It asks the companion process for the current state every time it opens, so a choice made from the CLI or the extension shows up the next time. Neither the webview nor Rust ever reads `~/.atomize`; the companion process owns that file, and the webview only reports what each action did.
_Avoid_: treating it as a Studio-only setting; turning it on or off applies to all three surfaces.

**Telemetry Banner**:
Studio's Telemetry Nudge: one inline banner, shown after the first successful Studio action while the user is undecided, with Enable, Not now and Settings. It is recorded as shown the moment it appears, so it can never return, and it is not a toast system.
_Avoid_: calling it a prompt or a toast; it never blocks or waits for an answer.

**Companion Process Recovery**:
The app-level recovery surface shown only when Studio's bundled companion process cannot start or repeatedly exits. It offers Retry, preserves the current in-memory authoring session, and leaves offline authoring and native Connection Profile management available while blocking companion-dependent actions. It is distinct from normal Studio launch and never checks for or installs an external CLI.

**Starting Path**:
One of the Templates Area's entry points into the authoring surface: scratch, Catalog Clone, Open, or AI draft. Scratch, Catalog Clone, and AI draft always produce a detached, new Template; an AI draft with Template shape may enter the Authoring Store with inline field-level errors, while malformed or non-Template output is rejected before handoff. Open loads an existing local Atomize YAML File; saving it back to that file continues its identity, while explicitly exporting a copy elsewhere produces a detached new Template instead (see Open).
_Avoid_: assuming every Starting Path always detaches into a new Template: Open is the exception, and which behavior applies is decided at save time, not at open time.

**Catalog Clone**:
A Starting Path that materialises a selected Catalog Template's Resolved Template into the Authoring Store. Its inherited and Mixin-contributed content becomes directly editable; the cloned Template does not retain `extends` or `mixins` declarations.
The clone records Template Lineage to the selected source through its informational `origin` field.
_Avoid_: conflating with Open, which also resolves and flattens `extends`/`mixins` at load time the same way Catalog Clone does: the two differ only in `origin`, which Open preserves through Save and strips only on an explicit Export as copy.

**Open**:
A Starting Path that loads a selected local Atomize YAML File into the Authoring Store. A file that fails to parse as YAML, lacks the top-level Template shape (no `tasks` array, `name`, or `filter` object), or is structurally a Mixin (Mixin files never have `filter`) is rejected outright with a clear message; a file with the Template shape but invalid field values loads with inline errors, the same tolerance the Authoring Store already has for in-progress Templates. A file that declares `extends` or `mixins` is resolved into its composed form through the companion sidecar process before loading, the same composition `atomize-core`'s Template Library already performs for the CLI (Studio has no local resolution capability of its own) and the now-redundant `extends`/`mixins` fields are stripped at that same point: leaving them declared against an already-composed task list would duplicate the parent's/mixins' contributed tasks the next time the file is opened or resolved. Such a file cannot be opened while the companion process is unreachable; a plain file with no composition loads fully offline regardless of companion-process availability. `origin` carries no such re-resolution risk and is preserved exactly as loaded.
Once opened, saving offers two actions: **Save** writes the current content back to the file's original path with no dialog (`extends`/`mixins` are already flattened by load time and `origin` is preserved as loaded) and is available only once every section validates (the same all-or-nothing constraint `serialise` already applies everywhere). **Export as copy…** uses the same save-dialog flow every other Starting Path's export already uses, additionally stripping `origin` at that point (the one field load-time flattening leaves behind), and never modifies the original file.
_Avoid_: assuming Open always produces a new, detached Template like the other Starting Paths (it is the one exception; assuming a Template opened and saved in place keeps its `extends`/`mixins`) Open permanently flattens those the first time a composed file is opened in Studio, even for a trivial in-place edit; conflating a resolution failure (companion process unreachable, or a referenced parent/mixin not found) with `wrong-format`: resolution failure says nothing about the picked file's own content and is reported separately.

**Authoring Store**:
The single source of truth for the Template being authored in Atomize Studio. The Review section and Starting Path loaders read from it. Its `serialise` operation is all-or-nothing: it throws unless every section already validates, so there is no partial or incremental YAML view of an in-progress Template. A Template opened from a file is written back through that file's Template Document, so its comments and anchors survive a save.

**Task Defaults section**:
The builder section, between Filter and Tasks, that edits the Template's own `taskDefaults` block (see Task Defaults in the shared glossary). Custom fields come from Grounded Field Options when a Connection Profile is selected and are typed in otherwise. Saving writes the block once and never copies it into Tasks. An AI draft with an invalid block keeps it, with inline errors, for editing.

**Task Auto-normalisation**:
An opt-in, in-memory Task Builder behavior for Percentage-mode Tasks that preserves a valid edited Task percentage and proportionally redistributes the remaining percentage among its valid sibling Tasks. It is not part of a Template and is never written into its Atomize YAML File.

**Template Diff**:
A read-only comparison, shown in the Templates Area's Review step, between the Template currently being authored and the Catalog item its `origin` records: showing what has changed since it was cloned. Available only when `origin` is a Catalog Template ref that still resolves to a Catalog item; unavailable for from-scratch and AI draft Templates, for an Open session exported as a copy (`origin` stripped), and when the recorded `origin` is no longer in the Catalog. It is offered only once every authoring section is valid, the same gate as the rest of the Review step.
_Avoid_: conflating with Resolved Template, which shows composition output rather than a change comparison; assuming the comparison is against the origin's fully composed form: it is against the same content Catalog Clone seeds from.

**Catalog Install**:
A Catalog Area action that installs an authored or generated Template directly into the user or project Catalog, in addition to exporting a downloadable Atomize YAML File for manual `atomize template install`.

**Catalog Remove**:
A Catalog Area action that deletes a user-installed Catalog item, the counterpart to Catalog Install.

**Grounded Field Options**:
Platform metadata fetched on demand through a selected Connection Profile and offered as choices for Template fields. They include filter choices (work item types, type-dependent states, teams, area paths, iteration paths, and saved queries) and Azure DevOps field schemas with their allowed values for custom fields and conditions. Grounded Field Options improve selection accuracy but never prevent manual, offline authoring.
Manually entered values remain available after grounding, profile changes, and refreshes.
_Avoid_: treating grounding as a requirement for creating a Template, or removing a manually entered value because it is absent from grounded data.

**CLI Grounding Parity**:
Atomize Studio presents the same Azure DevOps-backed field choices as the interactive `atomize template create` flow. It does not restrict grounding to only the controls that happen to be visible in the Templates Area's initial Filter section.

**Grounding Session**:
The transient selection of a Connection Profile in Atomize Studio used to fetch Grounded Field Options and ground an AI draft. A Grounding Session is not part of a Template and is never written into its Atomize YAML File; a failed selected grounding request requires an explicit retry or switch to an ungrounded draft.

**Authoring-Time Grounding**:
Using Grounded Field Options while authoring to reduce invalid platform-specific values. It does not provide exhaustive Online Validation of a completed Template.

**Grounding Service**:
The Atomize Studio capability that manages a Grounding Session and retrieves Grounded Field Options for present and future authoring controls. The first consumer set is the Filter section; custom-field and condition controls adopt it when those controls are introduced.

**Preview Source**:
The Template a user selects within the Generate Area to run Mock Preview, Live Preview, or Execute against: either a Catalog Template (browsed the same way as Catalog Clone, Mixins excluded since they cannot stand alone) or a local Atomize YAML File (picked via the same native file dialog Open uses). It is independent of the Templates Area's Authoring Store: switching or editing the Template currently being authored has no effect on it, and picking a Preview Source never loads it into the Authoring Store.
_Avoid_: assuming Mock Preview runs against whatever Template is currently open in the Templates Area (the Generate Area's Preview Source is a separate, independent selection; assuming Preview Source is Mock-Preview-specific) Live Preview and Execute select their Template the same way.

**Generate Scope**:
Which Parent Work Items a Generate Area run (Live Preview or Execute) processes: either specific Parent Work Items the user picks from real, matching results fetched through the current Work Project Setting, or the Preview Source Template's own filter, unscoped, for a full batch run. It is chosen fresh per run rather than inferred from the Template's filter alone.
_Avoid_: assuming Generate Scope is always a single Parent Work Item: it is a user choice between one-or-more picked Parent Work Items and the Template's full filter.

**Live Execution Confirmation**:
The confirmation step shown in the Generate Area before every task-creating execution, after the Live Preview dry run. It shows the Generate Scope, platform and Work Project, and the number of Tasks to create, and requires an explicit acknowledgement. It defaults to not proceeding and is shown on every execution with no session-level bypass, mirroring the CLI's per-invocation LIVE MODE confirmation.
_Avoid_: assuming a "don't ask again this session" affordance exists (it was deliberately rejected to keep this safeguard identical to the CLI's).

**Recent Generation Runs**:
The Runs Area's list of the Generation Runs the Work Project's identity made in the last 30 days, newest first, each with its Template, Parent Work Items, Tasks and an Undo button, plus Refresh and a way to look further back. The same Undo opens from the result of an Execute ("Undo this run") without leaving the Generate Area. Undo shows a preview of the Tasks it would remove and keep (with reasons), needs an explicit confirmation, shows progress that can be cancelled, and ends with a result of removed, kept and failed Tasks that link to Azure DevOps. The Runs sidebar item always shows; when no Work Project is connected or the adapter does not support Undo, the area explains why instead of listing runs, and "Undo this run" is hidden. The list reloads when the area opens after a run or an Undo. Opening the Runs Area is a Navigation History transition; its modal and look-further-back are not.
_Avoid_: calling it history or an audit log: it lists only runs whose Tasks carry a readable provenance marker and were created by the current identity.

**Work Project Setting**:
Atomize Studio's **Work project** selector in Global Settings, for choosing the Connection Profile used by the current Grounding Session, an AI draft, Online Validation, and Generate Area runs. It uses non-technical language and applies choices across the app without becoming part of the Template; its explicit ungrounded state produces an AI draft without Azure DevOps context and requires an explicit profile choice before Online Validation or a Generate Area run can proceed. Since Atomize Studio supports only the Azure DevOps platform today, the platform named in Live Execution Confirmation is always the one implied by the chosen Connection Profile, not a separate selection.
