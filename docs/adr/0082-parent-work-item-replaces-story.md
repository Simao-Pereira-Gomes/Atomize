# The parent of generated Tasks is a "Parent Work Item", and `story` survives only as an input alias

The glossary used "Story" for any Work Item selected as a parent, whether a User Story, a Bug or a Spike. That collides with the platform's own "User Story" type and makes "a sprint's Stories: features, bugs and spikes" read as a contradiction. The concept is now **Parent Work Item** everywhere, shortened to "Parent" in compounds (Parent Estimate, Mock Parent, Partly Created Parent); the browsing surfaces are the Work Item Browser and Work Item Search. "Story" remains only where a platform uses it as a type name. ADRs written before this one keep the old term.

The JSON report and stream are renamed with no dual emit (`storiesProcessed` is `parentsProcessed`, `storyId` is `parentId`, the `story_*` events are `parent_*`, and so on), which breaks pipelines that read them. The report and every stream line now carry `schemaVersion`, starting at 2 (an absent field means 1), so the next break is not silent. It goes up when a field is renamed, removed or changes meaning.

Two old names stay accepted indefinitely or until a deliberate removal:

- **Template variables.** `${story.title}`, `${story.id}`, `${story.description}` and `{{ story.customFields['X'] }}` mean the same as their `parent` forms, for good. Installed Templates and Linked Catalogs hold them as literal text and nothing validates variable names, so removing them would silently put raw placeholders into Task titles.
- **CLI flags.** `--story`, `--mock-story` and `--story-concurrency` are deprecated aliases of `--parent`, `--mock-parent` and `--parent-concurrency`, hidden from help and printing a notice on stderr.

## Considered Options

- **Keep "Story" and define it broadly.** No breakage, but every surface keeps saying something that reads as "User Story".
- **Emit both old and new JSON fields for a while.** Consumers would keep working, but nothing would tell them to move, and the report would carry every field twice.
