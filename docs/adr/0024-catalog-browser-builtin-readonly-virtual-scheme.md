# Catalog Browser: virtual scheme for built-in Catalog item files

The `atomize.browseCatalog` command opens built-in Catalog item files as virtual read-only documents via a `TextDocumentContentProvider` registered under the `atomize-catalog:` URI scheme, rather than opening the real file path with `vscode.Uri.file(item.path)`.

Built-in Catalog items live inside the installed CLI package; surfacing them as editable files would let users accidentally modify them, with no meaningful save target and no warning. A virtual document is structurally read-only (VS Code refuses to save it) and shows the lock icon in the tab title at no extra cost. The pattern is identical to ADR-0023 (`atomize-resolved:` for Resolved Templates); the `atomize-catalog:` scheme is a parallel provider in the same file as the Catalog Browser command.

User and project Catalog items are opened via `vscode.Uri.file(item.path)` as normal editable documents, because those files are user-owned and intentionally writable.

**Considered:** opening all Catalog item files via `vscode.Uri.file(item.path)` with `preview: true`: rejected because `preview: true` only controls tab-pinning behaviour, not editability; built-in files would remain fully editable and saveable to their on-disk path inside the CLI package.

## Amendment: every read-only scope (Linked Catalogs)

The scheme now covers every scope that isn't writable, not only built-in. Linked Catalog items (ADR-0079) open through it too: their files sit in the shared Linked Catalog cache, and editing them would corrupt an entry every workspace shares. The URI path carries the scope, plus the alias for linked items, because two scopes can hold an item with the same kind and name: `/builtin/<kind>/<name>.atomize.yaml` and `/linked/<alias>/<kind>/<name>.atomize.yaml`. A built-in URI changing shape breaks nothing, because these URIs aren't persisted: content and backing paths are held in memory only. As before, a tab VS Code restores after a restart opens blank.

**Considered:** a second scheme for linked items. Rejected: it would need a second provider, and every caller of `resolveDocumentPath` would have to know both schemes. Also considered: opening cache files directly and marking them read-only. Rejected: that needs a `files.readonlyInclude` setting written into the user's config, and it still doesn't stop edits made outside VS Code.
