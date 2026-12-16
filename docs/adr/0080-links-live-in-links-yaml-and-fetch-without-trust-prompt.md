# Links live in `links.yaml` at both levels, and committed links are fetched without a trust prompt, over https or ssh only

A Linked Catalog is registered in `links.yaml`, either in `~/.atomize/` (personal) or in `<Workspace Root>/.atomize/` (committed and shared with the team). Atomize reads the union of both. Each file is an ordered list of entries with an `alias`, a `url`, an optional `ref` and an optional `path`, and nothing else: no credentials and no resolved commit. Aliases are unique within a file. When a project entry and a user entry share an alias, the project entry wins and the user entry is ignored with a warning. A link that arrives in a teammate's commit is fetched the first time it's needed, with no trust prompt. A `url` is accepted only as `https://`, `ssh://` or scp-style `git@host:org/repo`, and anything else is rejected when the file is read.

Every consumer of a committed `links.yaml` runs `git` against URLs that someone else chose. Rejecting git transports that run commands or read the local disk (`ext::`, `file://`, local paths) limits what a committed entry can do to fetching a repo over the network. A trust prompt was weighed against that. Cloning a project already means trusting its committed config, and a prompt would need its own flow on the CLI, the VS Code extension and the Studio sidecar.

## Considered Options

- **Project-only or user-only registration:** rejected. Project-only leaves a solo user with nowhere to link. User-only means a team can't share a link.
- **Links inside `ai.yaml` or a new general `config.yaml`:** rejected. ADR-0070 keeps `ai.yaml` for AI settings, and no other setting exists yet to share a general file with links.
- **A duplicate alias across levels is an error:** rejected. A teammate's commit could then break someone's personal setup.
- **A trust prompt before fetching a committed link:** rejected for the reasons above. The scheme allowlist covers the dangerous part, which is what `git` might run locally.
- **Accept any URL git accepts:** rejected. A committed `ext::` URL runs an arbitrary command on every teammate's machine.

## Consequences

- `links.yaml` is a committed format, so later changes must stay backward compatible or be migrated. It gets a JSON Schema so the VS Code extension can complete and validate it.
- Authors can't link a local folder to try it out. An author-facing validation check is the way to test a folder.
