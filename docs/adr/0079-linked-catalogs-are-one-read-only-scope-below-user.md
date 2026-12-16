# Linked Catalogs are one read-only scope, ranked between built-in and user

A git repo registered as a Catalog source (a Linked Catalog) adds a single new scope kind, `linked`. The scope doesn't change with the number of linked repos: each item instead names the link it came from. Precedence becomes built-in → linked → user → project, with later scopes winning. A clash between a linked item and a user or project item is an ordinary Catalog Override. Linked items are read-only like built-in ones: no writer can target `linked`, and `template remove` refuses them, because you unlink the whole Catalog instead. All Linked Catalogs share one tier, whether a user or a project registered them.

The ranking follows one rule, *the closer to you, the higher it ranks*. It keeps every writable scope above every read-only one. A developer or repo can therefore override a shared Template by cloning it under the same name, and refreshing a link can never displace something local. The cost is that a Linked Catalog can't enforce a Template on its consumers.

## Considered Options

- **Feed linked items into the user or project scope:** rejected. It mixes read-only and writable items in one scope and confuses the write and remove paths.
- **One scope value per linked repo:** rejected. It makes `scope` open-ended for every consumer that switches on it: `template list --json` (ADR-0020), the VS Code Catalog Browser, and Studio's scope groups.
- **Linked above user, or above project:** rejected. A refresh would silently replace a developer's or a repo's own same-named Template, and a local copy could no longer override a shared one.
- **Linked below built-in:** rejected. An organisation couldn't replace a stock Template, which is the main reason to link a Catalog.
- **Separate tiers for user-registered and project-registered links:** deferred. How two linked items with the same name are resolved belongs to naming. A tie-break, if one is needed, is decided there, inside the single tier.

## Consequences

- Adding `scope: "linked"` and a field naming the link is an additive change to the `template list --json` contract (ADR-0020). Studio's scope parser and scope groups must learn `linked` in the same feature, because they reject unknown scopes today.
