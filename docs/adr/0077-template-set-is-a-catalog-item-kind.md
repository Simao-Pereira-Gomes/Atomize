# A Template Set is a third Catalog item kind that routes each Story to its first matching Template

To break down a sprint's mix of Stories in one Generation Run, a Template Set lists Templates in order, and each Story goes to the first Template whose filter it matches. A Template Set is only an ordered list of Template refs from any Catalog scope: it has no filter of its own, no estimation overrides, and it can't contain other Template Sets. Overlaps are allowed, since filters overlap legitimately (a bug Template is narrower than a catch-all), so they are reported in the dry run rather than rejected. Validation warns when an earlier Template's structured filter makes a later one impossible to reach.

Making it a Catalog item kind, next to Templates and Mixins, lets it reuse Catalog scopes, overrides, install and listing, and later git-repo Catalog sources. It also works outside a repository.

## Considered Options

- **A list in a `.atomize/` workspace file.** Simpler, but it works only inside a project, and it can't be installed or shared the way Catalog items are.
- **Most specific match wins, or overlaps are errors.** "Most specific" can't be computed for `savedQuery` filters. Treating overlaps as errors makes sets fragile.
