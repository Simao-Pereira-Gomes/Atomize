# Undo removes only the undoer's own untouched Tasks, with no override

Undo removes a Generation Run's Tasks, sending them to the platform's recycle bin. It applies only to Tasks created by the same identity that is undoing them, and only to Tasks still at their first revision (`System.Rev` is 1): no edited fields, no logged work and no state change. Changed Tasks are kept and reported. Undo targets a whole Generation Run, never hand-picked Tasks. It lists runs from the last 30 days (older ones only on explicit request) and asks for the same confirmation as execute, including `--auto-approve` when non-interactive.

Atomize acts with the user's own token, so it can never exceed the user's Azure DevOps rights. The risks it guards against are a forged provenance marker (ADR-0075) and deleting work someone else has started. Matching the creator defeats forged markers, and the untouched check means a Task becomes ineligible as soon as anyone edits a field, logs work or changes its state.

Link changes do not add a revision on Azure DevOps (measured: editing, adding or removing a link leaves `System.Rev` at 1, and creating a dependent Task with a predecessor link leaves the predecessor at Rev 1). So the untouched check cannot see them, and the link comment is not tamper-evident. That is acceptable: editing a comment can only mislabel which run a Task belongs to, and Undo still deletes only Tasks its own user created and nobody has otherwise edited.

Pipeline runs create Tasks as the build service identity (`System.AccessToken`), not the triggering user. A person therefore cannot undo a pipeline run, and the pipeline can only undo its own. This is accepted: a lead can clean up from the Recycle Bin, and the permission-gated override below is the upgrade path. Azure DevOps stays the real permission boundary: an organisation that denies "Delete and restore work items" gets a clear refusal. Deleting instead of moving Tasks to a Removed state works on every process (Basic has no Removed state) and lets `excludeIfHasTasks` rerun the Stories cleanly.

## Considered Options

- **Anyone with delete permission may undo any run, based on the marker.** Rejected because the marker can be forged.
- **An override for other people's runs.** Options were confirmation-only, a CLI-only flag, a policy file in the workspace, or a check through the Azure DevOps Security API that the user can permanently delete work items. Only the permission check is real security, and it needs per-organisation permission lookups and possibly a broader PAT scope. A lead can already clean up someone else's run from the Azure DevOps Recycle Bin. The permission-gated override is the upgrade path if real demand appears.
