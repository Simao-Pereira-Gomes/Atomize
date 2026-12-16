# Undo removes only the undoer's own untouched Tasks, with no override

Undo removes a Generation Run's Tasks, sending them to the platform's recycle bin. It applies only to Tasks created by the same identity that is undoing them, and only to Tasks with no revision after the run's own writes: no edited fields, no logged work, no state change and no edited link comment. Changed Tasks are kept and reported. Undo targets a whole Generation Run, never hand-picked Tasks. It lists runs from the last 30 days (older ones only on explicit request) and asks for the same confirmation as execute, including `--auto-approve` when non-interactive.

Atomize acts with the user's own token, so it can never exceed the user's Azure DevOps rights. The risks it guards against are a forged provenance marker (ADR-0075) and deleting work someone else has started. Matching the creator defeats forged markers, and the untouched check means a Task becomes ineligible as soon as anyone changes it, including its comment. Azure DevOps stays the real permission boundary: an organisation that denies "Delete and restore work items" gets a clear refusal. Deleting instead of moving Tasks to a Removed state works on every process (Basic has no Removed state) and lets `excludeIfHasTasks` rerun the Stories cleanly.

## Considered Options

- **Anyone with delete permission may undo any run, based on the marker.** Rejected because the marker can be forged.
- **An override for other people's runs.** Options were confirmation-only, a CLI-only flag, a policy file in the workspace, or a check through the Azure DevOps Security API that the user can permanently delete work items. Only the permission check is real security, and it needs per-organisation permission lookups and possibly a broader PAT scope. A lead can already clean up someone else's run from the Azure DevOps Recycle Bin. The permission-gated override is the upgrade path if real demand appears.
