# A Linked Catalog's root uses the default kind folders, and an optional manifest may only rename them

A link points at a Catalog Root: the repo root, or the folder named by the entry's `path`. Atomize reads `templates/`, `mixins/` and `sets/` there, using the same file rules as local scopes (`.yaml`/`.yml`, `.atomize.yaml` preferred, flat folders, the item-name pattern), and ignores everything else. An optional `atomize-catalog.yaml` (or `.yml`) at the root may rename kind folders, through `folders:` only. When it maps a kind, the default folder for that kind is ignored. Mapped folders must stay inside the root. A root with neither a manifest nor a default kind folder is an error on `link` and `refresh`.

A plain repo works with nothing added, which is the premise #63 moved to. An optional manifest lets teams keep existing folder names, and lets authors rename folders without breaking consumers' refreshes. It holds nothing but folders. Fields such as a display name or a minimum Atomize version would bring back the problems ADR-0078 rejected (a version authors must keep right, and products that version separately), so a field is added only when a surface actually needs it.

## Considered Options

- **A required manifest** (the Cargo or pre-commit model): rejected. It adds friction for every author, and dropping it later would break every source repo. An optional file can be added later without breaking anything.
- **No manifest at all:** rejected. A team that keeps items in other folders must rename them, and a folder rename in a source repo looks like "every item removed" on refresh.
- **Folder remapping in each consumer's `links.yaml` entry:** rejected. The layout belongs to the repo, and every consumer would have to repeat it.
- **Several folders per kind, or recursive scanning:** rejected, so the question "where is item X?" always has one answer.
- **A root with no kind folders is an empty Catalog:** rejected. It is almost always a wrong URL or `path`, and an empty link would hide that.

## Consequences

- `atomize-catalog.yaml` is a committed format in other people's repos. It needs backward compatibility and a JSON Schema, and an unknown key is ignored with a note.
- Only Linked Catalogs read a manifest. Built-in, user and project scopes keep fixed folders.
