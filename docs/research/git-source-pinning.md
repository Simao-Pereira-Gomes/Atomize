# How other tools pin git sources

Research for [#397](https://github.com/Simao-Pereira-Gomes/Atomize/issues/397), part of the wayfinder map [#394](https://github.com/Simao-Pereira-Gomes/Atomize/issues/394) (git repos as Catalog sources). Gathered 2026-12-16 from official docs only. Each claim links to the page it came from. Where a page was silent, the table says "not documented" rather than filling the gap from memory.

## Summary table

| Tool | Ref types | Default | Commit locked? Where | Update UX | Cache / offline | Subpath | Private auth |
|---|---|---|---|---|---|---|---|
| Terraform modules | anything `git checkout` accepts: branch, tag, SHA | `HEAD` (default branch) | **No**: lock file covers providers only | edit `source`, re-run `terraform init` | hidden subdir of the working directory; per workspace | `//subdir` | system git config and credentials; SSH keys used automatically |
| Go modules | semver tag, version prefix, branch, revision, `latest`/`upgrade`/`patch` | `@upgrade` | Yes: branch/SHA resolved to a pseudo-version in `go.mod`; content hashes in `go.sum` | `go get mod@query`; `go list -m -u all` shows `[newer]` | `$GOMODCACHE` (default `$GOPATH/pkg/mod`), **read-only**; `GOPROXY=off` | module path suffix = subdir; tags prefixed `subdir/vX.Y.Z` | `GOPRIVATE`; git does its own auth (`.netrc`, `.gitconfig`); prompts disabled |
| Cargo git deps | `branch`, `tag`, `rev` (SHA or any named ref) | latest commit on default branch | **Yes**: commit in `Cargo.lock` | `cargo update` (opt. `-p`, `--precise <sha/tag>`) | `$CARGO_HOME/git/db` (bare) + `git/checkouts/<commit>`; `--offline`, `--frozen` | none: Cargo walks the repo for the crate's `Cargo.toml` | git credential helper (HTTPS), ssh-agent; `net.git-fetch-with-cli` fallback |
| pre-commit | `rev` = tag or SHA (treated as immutable) | none: `rev` required | The `rev` itself is the pin (in the config) | `pre-commit autoupdate` (`--freeze`, `--bleeding-edge`, `--repo`) | `~/.cache/pre-commit` (`PRE_COMMIT_HOME`, `XDG_CACHE_HOME`); `pre-commit gc` | not documented | not documented; plain git (needs `SSH_AUTH_SOCK`) |
| GitHub Actions `uses:` | tag, full SHA, branch | none: ref required | The ref is the pin; SHA is the only immutable one | Dependabot opens PRs | runner-managed | `owner/repo/path@ref` | internal/private repo with access granted; otherwise checkout with PAT or GitHub App |
| Backstage catalog | branch embedded in URL (`blob/<branch>/path`) | n/a (part of URL) | **No**: re-read every processing cycle | automatic polling (`processingInterval`) | n/a | file path in URL | integration config: token or GitHub App |
| Nix flakes | `ref` (branch/tag), `rev` (SHA) | `HEAD` | **Yes**: `flake.lock` (JSON: rev + `narHash`) | `nix flake update`; `nix flake lock` fills gaps | Nix store; `--offline`, `--refresh` | `?dir=subdir` | `git+ssh://`; system git |

## Per-tool notes

### Terraform module sources

- **Ref.** `?ref=` takes "any value supported by the `git checkout` command, such as a branch, SHA-1 hash, or tag". Without it, "Terraform clones and uses the default branch referenced by `HEAD`". `?depth=1` adds `--depth` to the clone. ([module sources](https://developer.hashicorp.com/terraform/language/modules/sources))
- **Lock.** "At present, the dependency lock file tracks only *provider* dependencies." A branch ref is not frozen anywhere. ([dependency lock file](https://developer.hashicorp.com/terraform/language/files/dependency-lock))
- **Refresh.** "You must run `terraform init` after modifying the `source` argument so that Terraform can update the local code." ([module block](https://developer.hashicorp.com/terraform/language/block/module))
- **Cache.** Clones go "into a hidden subdirectory of the workspace's working directory": per project, not shared. ([module sources](https://developer.hashicorp.com/terraform/language/modules/sources))
- **Subpath.** "Add `//` to the source path to indicate that the rest of the path after that point is a sub-directory within the package." ([module block](https://developer.hashicorp.com/terraform/language/block/module))
- **Auth.** "Terraform uses the Git configurations set on your local system, including credentials". "For SSH connections, Terraform automatically uses your SSH keys." ([module block](https://developer.hashicorp.com/terraform/language/block/module))

### Go modules

- **Ref.** A query can be "a specific version (`v0.3.0`), a version prefix (`v0.3`), a branch or tag name (`master`), a revision (`1234abcd`), or one of the special queries `latest`, `upgrade`, `patch`, or `none`". With no query, `go get` uses `@upgrade`. ([go.dev/ref/mod](https://go.dev/ref/mod))
- **Lock.** A branch or hash is translated "into a pseudo-version (or tagged version if available)", for example `v0.0.0-20191109021931-daa7c04131f5`, and written to `go.mod`. `go.sum` "contains cryptographic hashes". On a mismatch, Go "reports a security error and deletes the downloaded file". ([go.dev/ref/mod](https://go.dev/ref/mod))
- **Updates shown.** `go list -m -u` "indicates an available upgrade by formatting the newer version in brackets after the current version", for example `rsc.io/pdf v0.1.1 [v0.1.2]`. It also flags retracted and deprecated versions. ([go.dev/ref/mod](https://go.dev/ref/mod))
- **Cache.** The default is `$GOPATH/pkg/mod`, overridden by `GOMODCACHE`. The cache is shared across projects and created "with read-only permissions to prevent accidental changes". It is cleared with `go clean -modcache`. `GOPROXY=off`: "no communication should be attempted". ([go.dev/ref/mod](https://go.dev/ref/mod))
- **Subpath.** "If the module is not defined in the repository's root directory, the module subdirectory is the part of the module path that names the directory … This also serves as a prefix for semantic version tags." ([go.dev/ref/mod](https://go.dev/ref/mod))
- **Auth.** "The `go` command runs version control tools like `git` … These tools perform their own authentication." Go disables prompts with `GIT_TERMINAL_PROMPT=0`. `GOPRIVATE` skips the proxy and checksum database. Use `.netrc` or a `.gitconfig` `insteadOf` rule. ([go.dev/ref/mod](https://go.dev/ref/mod))

### Cargo git dependencies

- **Ref.** The `git` key combines with `branch`, `tag` or `rev`. "Anything that is not a branch or a tag falls under `rev`", including `refs/pull/493/head`. With no key, Cargo uses "the latest commit on the default branch". ([specifying dependencies](https://doc.rust-lang.org/cargo/reference/specifying-dependencies.html))
- **Lock.** "Cargo locks the commits of `git` dependencies in `Cargo.lock` file at the time of their addition and checks for updates only when you run `cargo update` command." A branch is therefore a *tracking intent*, and the lock holds the commit. ([specifying dependencies](https://doc.rust-lang.org/cargo/reference/specifying-dependencies.html))
- **Refresh.** `cargo update`. With `--precise`, "if the package comes from a git repository, this can be a git revision (such as a SHA hash or tag)". `--locked` errors if the lock would change, and `--frozen` = `--locked` + `--offline`. ([cargo update](https://doc.rust-lang.org/cargo/commands/cargo-update.html))
- **Cache.** `git/db` holds a bare clone per repo. `git/checkouts` holds one tree per commit, and "multiple checkouts of different commits of the same repo are possible". ([Cargo home](https://doc.rust-lang.org/cargo/guide/cargo-home.html)) `--offline`: Cargo "will attempt to proceed without the network if possible". ([cargo update](https://doc.rust-lang.org/cargo/commands/cargo-update.html))
- **Subpath.** There is no option. Cargo "traverses the file tree to find `Cargo.toml` file for the requested crate anywhere inside the `git` repository". This works by *convention*, not by path. ([specifying dependencies](https://doc.rust-lang.org/cargo/reference/specifying-dependencies.html))
- **Auth.** HTTPS uses git's `credential.helper`, and "Cargo does not ask for passwords". SSH uses `ssh-agent`. `net.git-fetch-with-cli` falls back to the system `git` for anything else. ([git authentication](https://doc.rust-lang.org/cargo/appendix/git-authentication.html))

### pre-commit

- **Ref.** "pre-commit assumes that the value of rev is an immutable ref (such as a tag or SHA)". A branch "will only represent the state of that mutable ref at the time of hook installation (and will NOT update automatically)". There is deliberately no "latest" option. ([pre-commit.com](https://pre-commit.com/))
- **Update UX.** `autoupdate` moves to "the latest tag on the default branch". `--bleeding-edge` uses the latest commit instead. `--freeze` writes a SHA and keeps the tag as a comment (`# frozen: v2.4.0`). `--repo` limits the update to one source. ([pre-commit.com](https://pre-commit.com/))
- **Cache.** `~/.cache/pre-commit`, overridable with `PRE_COMMIT_HOME` / `XDG_CACHE_HOME`. The cache is keyed by `rev`, which is why mutable refs break. `pre-commit gc` prunes unused repos. ([pre-commit.com](https://pre-commit.com/))
- **Auth.** There is no dedicated section. Docs only note that SSH clones need `SSH_AUTH_SOCK`, so the tool relies on plain git. ([pre-commit.com](https://pre-commit.com/))

### GitHub Actions `uses:`

- **Ref.** `uses` accepts a tag, SHA or branch. A full commit SHA is "the safest for stability and security". Major tags trade safety for auto-patching. Branches are least stable. Subdirectories use `{owner}/{repo}/{path}@{ref}`. ([workflow syntax](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax))
- **Update UX.** "Dependabot will raise pull requests for version updates for any outdated actions that it finds", on a schedule. ([Dependabot for actions](https://docs.github.com/en/code-security/dependabot/working-with-dependabot/keeping-your-actions-up-to-date-with-dependabot))
- **Auth.** Internal repos, or private repos that grant access, can be referenced directly. Otherwise the workflow checks the repo out with a PAT or GitHub App and uses it locally. ([workflow syntax](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax))

### Backstage catalog locations

- **Ref and path.** Configured as `catalog.locations: [{type: url, target: https://github.com/…/blob/<branch>/<path>.yaml}]`, so the ref and path are part of the URL. Per-location `rules` restrict which entity kinds a location can contribute. ([catalog configuration](https://backstage.io/docs/features/software-catalog/configuration))
- **Lock and refresh.** No pin. Locations are reprocessed on `processingInterval`, which is "a suggested minimum" with jitter. Setting it too low "risks exhausting rate limits". ([catalog configuration](https://backstage.io/docs/features/software-catalog/configuration))
- **Auth.** Per-host integration config. A token "will be passed along with all calls to this provider", or GitHub Apps can be used. Without a token, access is anonymous. ([GitHub locations](https://backstage.io/docs/integrations/github/locations))

### Nix flakes (comparable: a declarative source plus a lock file)

- **Ref.** `ref` is "A Git or Mercurial branch or tag name", and `rev` is "A Git or Mercurial commit hash". `ref` defaults to `HEAD`. Shorthand: `github:<owner>/<repo>(/<rev-or-ref>)?`. ([nix flake](https://nix.dev/manual/nix/2.28/command-ref/new-cli/nix3-flake))
- **Lock.** `flake.lock` is JSON. Each `locked` entry holds the fetch arguments plus `narHash`, "the expected contents of the tree", and `lastModified`. `nix flake update` refreshes it, and `nix flake lock` only fills missing entries. ([nix flake](https://nix.dev/manual/nix/2.28/command-ref/new-cli/nix3-flake))
- **Subpath.** `dir`: "The subdirectory of the flake in which `flake.nix` is located." ([nix flake](https://nix.dev/manual/nix/2.28/command-ref/new-cli/nix3-flake))
- **Offline.** `--offline` will "consider all previously downloaded files up-to-date". `--refresh` is the inverse. ([nix flake](https://nix.dev/manual/nix/2.28/command-ref/new-cli/nix3-flake))

## Patterns worth borrowing for Atomize

These are observations for the map, not decisions.

1. **Two models exist. The lock-file model fits us best.**
   - *Pin in the declaration* (pre-commit, GitHub Actions): `rev` must be a tag or SHA, and updating means rewriting it.
   - *Intent + lock* (Cargo, Go, Nix): the declaration says what to track (a branch, tag or nothing), and a separate lock records the resolved commit.
   - Terraform and Backstage don't lock, and their docs say so (Terraform) or rely on constant polling (Backstage). That is the behaviour #394's "ref-pinned" destination rules out.
   - Cargo is the closest analogue: a branch is allowed, the commit is frozen at add time, and it moves only on an explicit `update`.
2. **Always resolve to a full SHA, even when the user gives a tag or branch.** pre-commit's cache keying shows the failure mode when a mutable ref is treated as immutable. Recording both the requested ref and the resolved SHA (pre-commit's `--freeze` comment, Go's pseudo-version, the Nix `locked` vs `original` split) keeps the update UX readable.
3. **Update UX: an explicit command, and show availability without applying it.** `cargo update -p`, `pre-commit autoupdate --repo` and `nix flake update` all refresh only on request. Go's `go list -m -u` bracket format (`v0.1.1 [v0.1.2]`) is a cheap way for `atomize` list surfaces to show "update available" without moving the pin. `--freeze` / `--bleeding-edge` show the useful knobs: tag-tracking by default, commit-tracking on request.
4. **Cache: shared, per-commit, read-only, outside the project.**
   - Cargo keeps one bare repo (`git/db`) plus per-commit checkouts.
   - Go makes the cache read-only, which matches our read-only-scope requirement.
   - `gc` / `clean -modcache` exist because the cache grows.
   - Offline mode in every tool means "use what's cached, never fetch". Cargo's `--frozen` (locked + offline) is a good CI mode.
5. **Subpath: support it, but convention can stand in.** Terraform `//subdir`, Actions `owner/repo/path@ref` and Nix `?dir=` all use explicit subpaths. Cargo instead searches the tree by convention. Since #394 targets a "convention-following repo", an optional `//subdir` (for monorepos holding other content) plus a fixed convention inside it covers both cases.
6. **Auth: delegate to the user's git.** Terraform, Go, pre-commit and Cargo (via `git-fetch-with-cli`) all shell out to or mimic system git and inherit `credential.helper`, ssh-agent and `.netrc`. None of them stores git credentials itself. Go disables interactive prompts (`GIT_TERMINAL_PROMPT=0`), and Cargo "does not ask for passwords". This avoids extending Atomize's PAT keychain to git hosts. Backstage is the counter-example, using per-host tokens in its own config, because it runs as a server.
7. **Scope restriction on what a source may contribute.** Backstage's per-location `rules` (which entity kinds a location may add) are a precedent if Atomize ever wants a source limited to, say, Mixins only.
