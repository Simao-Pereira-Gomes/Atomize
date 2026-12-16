# Linked Catalogs are one read-only scope, ranked between built-in and user

A git repo registered as a Catalog source (a Linked Catalog) adds a single new scope kind, `linked`. The scope doesn't change with the number of linked repos: each item instead names the link it came from. Precedence becomes built-in → linked → user → project, with later scopes winning. A clash between a linked item and a user or project item is an ordinary Catalog Override. Linked items are read-only like built-in ones: no writer can target `linked`, and `template remove` refuses them, because you unlink the whole Catalog instead. All Linked Catalogs share one tier, whether a user or a project registered them. Linked items keep plain names like every other scope. When two links ship the same name, a project-registered link beats a user-registered one, and within a level the later registration wins. The losing item is an ordinary Catalog Override and stays reachable through `--link <alias>` on `template show`, `template clone` and `template list`, never through a ref.

The ranking follows one rule, *the closer to you, the higher it ranks*. It keeps every writable scope above every read-only one. A developer or repo can therefore override a shared Template by cloning it under the same name, and refreshing a link can never displace something local. The cost is that a Linked Catalog can't enforce a Template on its consumers.

## Considered Options

- **Feed linked items into the user or project scope:** rejected. It mixes read-only and writable items in one scope and confuses the write and remove paths.
- **One scope value per linked repo:** rejected. It makes `scope` open-ended for every consumer that switches on it: `template list --json` (ADR-0020), the VS Code Catalog Browser, and Studio's scope groups.
- **Linked above user, or above project:** rejected. A refresh would silently replace a developer's or a repo's own same-named Template, and a local copy could no longer override a shared one.
- **Linked below built-in:** rejected. An organisation couldn't replace a stock Template, which is the main reason to link a Catalog.
- **Separate tiers for user-registered and project-registered links:** rejected. A tie-break inside the single tier (project-registered first, then later registration) gives the same ordering without a second scope value.
- **Namespaced refs for linked items (`template:acme/feature`):** rejected. Wherever the namespace came from, it would cost something. A registrant's alias makes committed refs and Provenance markers break for teammates who chose a different alias. A namespace declared by the repo brings back a manifest. One derived from the URL changes when the repo moves. Namespaces would also stop a local or team item from overriding a linked one, and would put a permanent new ref format into stored markers (ADR-0075). Flat refs leave room to add a qualified form later as an additive change.

## Consequences

- Adding `scope: "linked"` and a field naming the link is an additive change to the `template list --json` contract (ADR-0020). Studio's scope parser and scope groups must learn `linked` in the same feature, because they reject unknown scopes today.
