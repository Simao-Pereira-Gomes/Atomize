# Provenance of a generated Task lives in its parent-link comment, as a hint and never as proof

Undo, Plan Drift and Resume need to know which Tasks Atomize created, from which Template and Revision, and in which Generation Run. Atomize records this in the comment of the parent link it already creates for every Task, replacing today's constant "Parent link" (for example `Atomize · template:backend-api · rev 1.2 · run 7f3a…`). Writing it needs no extra permission, adds no request, and leaves boards and backlogs uncluttered. Atomize reads it whenever it reads a Story's children.

The comment is treated as a hint for finding and grouping Tasks, never as proof that Atomize made them. Anyone who can edit a work item can edit a link comment, so every decision that changes data is checked against fields nobody can forge: who created the Task, when, and whether it has changed since the Generation Run (ADR-0076). Editing the comment itself leaves no trace in the Task's revisions, so the comment can be altered undetected; that is why it is only a hint. Tasks created before this marker existed are treated like hand-made children.

The marker format is now data stored in customers' projects, so changing it means reading every earlier format.

## Considered Options

- **A tag on every Task** (for example `atomize:backend-api`). WIQL can query a tag, but tags clutter boards, organisations can restrict creating new tags, and a tag is just as easy to forge. A team that wants a visible tag can still add one through `taskDefaults.tags`.
- **A dedicated custom field.** On Azure DevOps it needs a process customisation, which only an administrator can make, so most teams couldn't use it.
- **A local run log only.** It's lost with the machine, and other surfaces can't see it.

## Consequences

WIQL can't reliably filter on link comments, so a Generation Run's Tasks are found by querying the Tasks the current user created within a time window, then grouping them by the run id in their comments.
