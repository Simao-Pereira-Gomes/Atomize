# New Template fields arrive in a minor Format Version, and writers use the lowest one a file needs

The schemas reject unknown keys (ADR-0073), so an older Atomize release opening a file that uses a newer field fails on that field: `Unrecognized key "taskDefaults"`. That message reads like a typo in the file, not like an Atomize release that is too old. From Task Defaults onwards, a new optional field arrives in a new minor Format Version: `taskDefaults` is format `"1.1"`. A file may use the field only when it declares that format. Otherwise validation fails and names the format the field needs, and VS Code offers a quick fix that sets it. An older release then refuses the file with "this release reads 1.0", which tells the reader to upgrade.

Atomize's writers (the CLI, Studio and AI drafts) declare the lowest format a file actually needs. A file without `taskDefaults` stays `"1.0"`, so files keep working on older releases. Composition doesn't care about format: a 1.0 Template may extend a 1.1 parent or include a 1.1 Mixin. Removing fields still follows ADR-0073 and needs a new major format.

## Considered Options

- **Add the field to format 1.0.** This is how `repeat` and estimation field mapping were added. It's simpler, but older releases give a misleading error, and nothing in a file says which release it needs.
- **Always write the newest format.** It's simpler for writers, but it would make every newly saved file unreadable by older releases, even when it uses no new field.
