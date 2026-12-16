# New optional Template fields stay in the current format, and an unknown field gets an upgrade hint

ADR-0073 covers removing fields, not adding them. The schemas reject unknown keys, so an older Atomize release fails on a file that uses a newer field, with a bare `Unrecognized key: "taskDefaults"`. New optional fields, starting with `taskDefaults`, are added to the current format (1.0) without a Format Version bump. Instead, from the release that adds `taskDefaults` onwards, an unknown field is reported as *unknown field "x": check the spelling, or upgrade Atomize if this field was added in a newer release*. Each new field's Schema Reference entry and release notes name the first releases that read it.

The upgrade hint is a one-off change, and every later field benefits from it on any release that has it. Removing a field still follows ADR-0073 and needs a new major format.

## Considered Options

- **A minor Format Version for each new field** (`taskDefaults` as 1.1). A file would declare 1.1, and an older release would say "this release reads 1.0". Rejected because the clearer message reaches only releases that already know `formatVersion` (CLI 5.1, VS Code 0.5, Studio 0.5 onwards) but are older than the one adding the field. Releases before that already fail on any file that declares `formatVersion`. Meanwhile the cost recurs with every field: a format check, a VS Code quick fix, conditional editor-schema rules, and writers that must work out the lowest format a file needs.
- **Add fields silently, with no hint.** It costs nothing, but every future field would carry the same misleading "unknown key" message forever.
