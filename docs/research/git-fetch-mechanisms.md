# How a bundled Node/Bun/Tauri app fetches git

Research for [#398](https://github.com/Simao-Pereira-Gomes/Atomize/issues/398), part of the map [#394 Wayfinder: git repos as Catalog sources](https://github.com/Simao-Pereira-Gomes/Atomize/issues/394). Researched 2026-12-16.

**Question.** What is the most robust way for Atomize to fetch a git repo at a ref, given that it runs as a Bun-bundled Node CLI, inside the VS Code extension host, and as a Studio sidecar under Tauri, on Windows, macOS and Linux?

Each claim cites the source it was checked against. Claims marked *(unverified)* came from memory or a secondary source and were not confirmed against a first-party page.

## TL;DR

- **Recommended: spawn the system `git`, with isomorphic-git held back as a possible fallback, not a co-equal path.** Spawning `git` is the only option that handles every auth path the ticket lists (credential helpers, Git Credential Manager, SSH keys and agents, PATs) for free, and the only one that can fetch an exact commit SHA shallowly. The cost is that `git` must be installed, and Atomize has to fail clearly when it is not.
- **isomorphic-git** (MIT, pure JS) runs anywhere Node runs and supports shallow fetch, but it speaks **HTTP(S) only, with no SSH**. It has **no protocol v2 and no partial clone**, and it can only fetch **advertised refs** (branches and tags), not an arbitrary commit SHA.
- **Host archive APIs** (GitHub tarball, GitLab archive, Azure Repos Items `$format=zip`, Bitbucket `get/`) need no git at all. But each host needs its own code and its own token handling, they are rate-limited (GitLab.com allows 5 requests per minute), and self-hosted or other hosts are not covered. They suit a per-host fast path at most.
- **Pinning model.** Resolve the user's ref to a commit SHA once (`git ls-remote`), then fetch that SHA with `--depth 1`. Git ≥ 2.49 has `git clone --revision=<sha>` for this. Older gits can use `git init` followed by `git fetch --depth 1 origin <sha>`, which depends on the server allowing it.

## Where Atomize runs (repo check)

| Surface | How it is packaged | Relevance |
|---|---|---|
| CLI | `bun build ... --target node --format esm` with `keytar` external (`packages/cli/package.json`, `build:bun`), plus a `bun build --compile` standalone | Pure-JS dependencies bundle cleanly. Native modules are kept external. `child_process` is available. |
| VS Code extension host | Node, extension bundle (#353 lazy-loads core) | `child_process` is available. VS Code itself requires a user-installed Git: "Install Git on your machine. VS Code uses this installation for Git operations." ([VS Code docs](https://code.visualstudio.com/docs/sourcecontrol/overview)) |
| Studio sidecar | `bun build src/index.ts --compile` standalone binary, shipped as a Tauri `externalBin` (`packages/atomize-studio/src-tauri/tauri.conf.json`) | The sidecar is an ordinary OS process. The macOS entitlements have no App Sandbox (`Entitlements.plist`), so it can spawn `git`. Studio already repairs `PATH` for GUI launches so that it can find `gh` (`src-tauri/src/lib.rs`, `fix_path_env` and the Windows registry PATH refresh). The same fix lets it find `git`. |

Nothing in shipped code uses git today (#394). Atomize already spawns child processes in places: `atomize-ai` (the Copilot provider) and the CLI editor handoff.

## Option 1: spawn the system `git`

### Availability

- **Windows** does not ship git. Users install Git for Windows. *(unverified as a first-party statement; git-scm.com lists Windows installers from third-party distributions)*
- **macOS.** "Apple ships a binary package of Git with Xcode Command Line Tools", installed through `xcode-select --install`, or through `brew install git` ([git-scm.com/install/mac](https://git-scm.com/install/mac)). On a Mac without the CLT, `/usr/bin/git` is a stub that pops an install dialog. A GUI-spawned call can therefore trigger a system dialog instead of failing. *(unverified: Apple behaviour, not on the git-scm page)*
- **Linux.** Git comes from the distro package manager and is usually present on developer machines.
- **Audience.** Atomize users are Azure DevOps and GitHub developers, and VS Code already requires Git for its SCM features ([VS Code docs](https://code.visualstudio.com/docs/sourcecontrol/overview)). Git being absent is a real but uncommon failure, so it needs a clear error message, not a whole second implementation.

### Fetching an exact ref shallowly

- `git clone --revision=<rev>` fetches "the history leading to the given revision <rev> (and nothing else), without making any remote-tracking branch ... and detach HEAD to <rev>. The argument can be a ref name ... or a hexadecimal object name" ([git-clone](https://git-scm.com/docs/git-clone)). It was added in **Git 2.49**: "'git clone' learned to make a shallow clone for a single commit that is not necessarily be at the tip of any branch" ([RelNotes 2.49.0](https://github.com/git/git/blob/master/Documentation/RelNotes/2.49.0.adoc)).
- `--depth=<n>` creates a shallow clone and "Implies `--single-branch`" ([git-clone](https://git-scm.com/docs/git-clone)).
- On older gits, the refspec `<src>` of `git fetch` "can also be a fully spelled hex object name" ([git-fetch](https://git-scm.com/docs/git-fetch)). Whether the server accepts that is server configuration:
  - `uploadpack.allowReachableSHA1InWant` lets the server accept a want for "an object that is reachable from any ref tip" and "Defaults to `false`".
  - `allowAnySHA1InWant` is "By default not set" ([git config uploadpack](https://github.com/git/git/blob/master/Documentation/config/uploadpack.adoc)).
  - Protocol v2 says wants "can be anything and are not limited to advertised objects" ([gitprotocol-v2](https://git-scm.com/docs/gitprotocol-v2)), but servers decide whether to honour them.
  - GitHub, GitLab and Azure Repos accept reachable-SHA fetches in practice. *(unverified: no first-party page found that states it)*
- **Partial clone.** `--filter=blob:none` "will filter out all blobs (file contents) until needed" ([git-clone](https://git-scm.com/docs/git-clone)). Azure DevOps added `blob:none` and `tree:0` filters for clone and fetch in Sprint 227 (Nov 2023) and already supported shallow clone ([Azure DevOps Sprint 227 notes](https://learn.microsoft.com/en-us/azure/devops/release-notes/2023/repos/sprint-227-update), [DevBlogs](https://devblogs.microsoft.com/devops/git-partial-clone-now-supported-in-azure-devops/)). Bitbucket Cloud tracks `--filter` as an open request ([BCLOUD-19847](https://jira.atlassian.com/browse/BCLOUD-19847)). For a template repo, `--depth 1` at a single commit is enough. Partial clone matters only for huge monorepos, combined with sparse checkout.
- **Recommended sequence:**
  1. `git ls-remote <url> <ref>` resolves a branch or tag to a SHA. The SHA is the pin.
  2. `git clone --depth 1 --revision=<sha>` on git ≥ 2.49.
  3. Otherwise, `git init` followed by `git fetch --depth 1 origin <sha>` and `git checkout FETCH_HEAD`, falling back to fetching the ref by name when the server rejects the SHA.

### Authentication

Spawning git inherits the user's whole git setup, and this is the main reason to choose it.

- **Credential helpers.** `git credential fill` gets credentials "by reading config files, by contacting any configured credential helpers, or by prompting the user" ([git-credential](https://git-scm.com/docs/git-credential)). Git Credential Manager is Microsoft's recommended way to authenticate Git to Azure Repos ("For Git, use Git Credential Manager", [Azure DevOps PAT docs](https://learn.microsoft.com/en-us/azure/devops/organizations/accounts/use-personal-access-tokens-to-authenticate?view=azure-devops)).
- **SSH.** git uses the user's `ssh` (keys, agent, `~/.ssh/config`). `GIT_SSH_COMMAND` can override it ([git(1) environment](https://git-scm.com/docs/git)).
- **Never hang on a prompt.** "If [`GIT_TERMINAL_PROMPT`] is set to false, git will not prompt on the terminal". `GIT_ASKPASS` names a program that git calls to "read the password from its STDOUT" ([git(1)](https://git-scm.com/docs/git)). The sidecar and the extension host have no TTY, so they must set `GIT_TERMINAL_PROMPT=0`. The CLI can leave prompting on when it runs interactively.
- **Azure DevOps PAT (an existing Connection Profile).** "Azure DevOps accepts a PAT through an HTTP Basic authentication header. The username can be empty. Base64-encode the string `:{PAT}`" ([PAT docs](https://learn.microsoft.com/en-us/azure/devops/organizations/accounts/use-personal-access-tokens-to-authenticate?view=azure-devops)).
  - Atomize can pass the PAT per invocation with `git -c http.extraHeader="Authorization: Basic …"`. `-c` values "override values from configuration files" ([git(1)](https://git-scm.com/docs/git)). Nothing is persisted, which matches Microsoft's advice: "Don't embed PATs in Git remote URLs, `.git/config`".
  - Caveat: arguments on the command line are visible to other local processes. A `GIT_ASKPASS` helper, or `GIT_CONFIG_COUNT/KEY/VALUE` env vars, avoids that. *(the env-var form was not confirmed on the fetched page; git(1) documents it)*
  - Note: "All existing global PATs stop working on January 27, 2027", and organisation-scoped PATs are required after that ([PAT docs](https://learn.microsoft.com/en-us/azure/devops/organizations/accounts/use-personal-access-tokens-to-authenticate?view=azure-devops)). A PAT needs the Code (Read) scope, `vso.code`, to read a repo ([Items API scopes](https://learn.microsoft.com/en-us/rest/api/azure/devops/git/items/get?view=azure-devops-rest-7.1)).
- **Isolation.** Atomize should still let user config apply, so that proxy, CA, helper and SSH settings work. `GIT_CONFIG_GLOBAL` and `GIT_CONFIG_NOSYSTEM` exist for hermetic runs ([git(1)](https://git-scm.com/docs/git)), but using them would throw away exactly the user config that makes this option attractive. Atomize should not use them by default.

### Licence

Git is GPL-2.0. Atomize only executes a separately installed binary and does not bundle or link it, so this places no licence obligations on Atomize's code. *(general licensing reading; not legal advice)*

### Performance

Native C. Uses protocol v2 and packfile negotiation. A `--depth 1` fetch of one commit transfers roughly one tree's worth of objects. There is one process spawn per operation, which is negligible next to network time.

### Failure modes

- git is missing, or is the macOS CLT stub (it shows a dialog instead of failing).
- git is too old for `--revision` (< 2.49), so Atomize needs the fallback path.
- The server rejects a want for an unadvertised SHA, because `allowReachableSHA1InWant` is off on self-hosted servers.
- A GUI-launched process gets the wrong `PATH`. Studio already has a fix (`fix_path_env`). The extension host inherits VS Code's environment.
- A credential helper pops a GUI (GCM may open a browser). That is acceptable from the CLI but surprising from a background refresh.
- Output parsing differs across git versions. Atomize should use plumbing or porcelain with exit codes, not parse human-readable output.

## Option 2: isomorphic-git (pure JS)

- **Licence: MIT** ([README](https://github.com/isomorphic-git/isomorphic-git#license), [LICENSE.md](https://github.com/isomorphic-git/isomorphic-git/blob/main/LICENSE.md)). It has small pure-JS dependencies: `pako`, `simple-get`, `async-lock` and others ([package.json](https://github.com/isomorphic-git/isomorphic-git/blob/main/package.json)). It is actively released: v1.45.13 on 2026-12-16 (GitHub releases API).
- **In Node:** "you use the native `fs` module and the provided node HTTP client", meaning `isomorphic-git/http/node` ([README](https://github.com/isomorphic-git/isomorphic-git)). It bundles under `bun build`, but the project has open reports of bundler-related breakage ([#1855 "Empty response from git server when using code bundler"](https://github.com/isomorphic-git/isomorphic-git/issues/1855)), so Atomize would need to test it in each of the three bundles.
- **Transports: HTTP(S) only.** `GitRemoteManager` registers only `http` and `https`. An SSH URL throws `UnknownTransportError` with a suggested HTTPS translation ([source](https://github.com/isomorphic-git/isomorphic-git/blob/main/src/managers/GitRemoteManager.js)). The maintainer said SSH won't be in core ([#231](https://github.com/isomorphic-git/isomorphic-git/issues/231)), and `git://` support is still open ([#665](https://github.com/isomorphic-git/isomorphic-git/issues/665)).
- **Protocol v2:** "Not yet" ([FAQ](https://isomorphic-git.org/docs/en/faq)). So there is **no `filter`, meaning no partial clone**.
- **Shallow:** `depth`, `since`, `exclude`, `relative` and `singleBranch` are supported, and each throws `RemoteCapabilityError` if the server doesn't advertise the capability ([clone docs](https://isomorphic-git.org/docs/en/clone), [fetch.js](https://github.com/isomorphic-git/isomorphic-git/blob/main/src/commands/fetch.js)).
- **Fetching by SHA: not supported.** `ref` and `remoteRef` are documented as branch names ([fetch docs](https://isomorphic-git.org/docs/en/fetch)). The implementation resolves the ref against the server's advertised refs (`GitRefManager.resolveAgainstMap({ ref: remoteRef, map: remoteRefs })`) and wants only that oid ([fetch.js](https://github.com/isomorphic-git/isomorphic-git/blob/main/src/commands/fetch.js)). Pinning to an old commit therefore means fetching a branch or tag deep enough to include it. That is fine for tags, but awkward for a SHA that is no longer near a tip.
- **Auth:**
  - HTTP Basic only, through an `onAuth` callback that runs "only ... if a server returns an HTTP error". It returns `{username, password}` or raw `headers` ([onAuth docs](https://isomorphic-git.org/docs/en/onAuth)).
  - The docs give per-host token conventions for GitHub, GitLab (`oauth2`) and Bitbucket (`x-token-auth`). Azure DevOps works but "requires authentication" ([README host table](https://github.com/isomorphic-git/isomorphic-git)), which here means a PAT as the Basic password.
  - It does **not** read the user's git credential helpers, SSH agent, or git proxy and CA config. Every credential has to come from Atomize.
- **Performance.** The docs publish no benchmarks. It runs pack parsing and delta resolution in JS, single-threaded, on the extension host or sidecar thread. For a depth-1 fetch of a small template repo this is fine. It degrades on large repos.
- **Failure modes:**
  - SSH URLs are rejected outright.
  - Servers without a needed capability throw `RemoteCapabilityError`.
  - Corporate proxies and custom CAs are ignored unless Atomize wires them into the HTTP client.
  - Bundler issues (see #1855 above).
  - A large repo blocks the event loop.

## Option 3: host archive / tarball APIs

| Host | Endpoint | Ref | Auth | Notes |
|---|---|---|---|---|
| GitHub | `GET /repos/{owner}/{repo}/tarball/{ref}` (or `zipball`) | branch, tag, SHA | `Authorization: Bearer` | Responds `302` to a temporary URL; private links "expire after five minutes" ([docs](https://docs.github.com/en/rest/repos/contents#download-a-repository-archive-tar)). Unauthenticated limit is 60 requests per hour, authenticated is 5,000 per hour ([rate limits](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api)). "An archive of a commit ID will always have the same file contents", but "the outer compressed archive may have a different byte layout", so the bytes cannot be pinned by checksum. The top-level directory includes the repo name ([archives](https://docs.github.com/en/repositories/working-with-files/using-files/downloading-source-code-archives)). |
| GitLab | `GET /projects/:id/repository/archive[.format]?sha=&path=` | "tag, branch reference, or SHA"; `path` downloads a subfolder | public without auth, private needs a token | GitLab.com limit: **5 requests per minute** ([docs](https://docs.gitlab.com/api/repositories/)). |
| Azure Repos | `GET …/_apis/git/repositories/{repo}/items?scopePath=/&$format=zip&versionDescriptor.version=&versionDescriptor.versionType=commit\|branch\|tag` | branch, tag, commit | PAT through Basic auth, `vso.code` scope | "zipped content ... is always returned as a download" ([Items – Get](https://learn.microsoft.com/en-us/rest/api/azure/devops/git/items/get?view=azure-devops-rest-7.1)). It can scope to a subfolder. |
| Bitbucket Cloud | `https://bitbucket.org/<ws>/<repo>/get/<branch-or-commit>.zip\|.gz\|.bz2` | branch, commit | Atlassian account email and API token with `read:repository:bitbucket` | Documented only in a support KB, not the REST reference. Large-repo download bug BCLOUD-23142 ([KB](https://support.atlassian.com/bitbucket-cloud/kb/how-to-download-repositories-using-the-api/)). |

- **Shallow and partial:** inherently a single snapshot, and GitLab and Azure can return just a subfolder.
- **Performance:** one HTTP GET plus extraction. This is the fastest for small repos and needs no git objects.
- **Licence:**
  - Node has no built-in tar or zip reader, so Atomize would need an extractor. `node-tar` is BlueOak-1.0.0 (GitHub repo metadata), and zip needs another library.
  - A Bun `--compile` sidecar has `Bun`-specific options. *(unverified)*
- **Failure modes:**
  - Atomize would need a separate client for every host, and none at all exists for self-hosted Gitea, plain git servers, or Bitbucket Data Center at a different URL.
  - Atomize has to recognise the host from the URL.
  - SSH URLs need rewriting.
  - Rate limits apply, and GitLab's 5 per minute is easy to hit during a multi-source refresh.
  - Auth schemes differ per host, and user git credentials are not used.
  - Redirects to expiring URLs.
  - Archives omit git metadata, so "which commit is this?" must be recorded by Atomize from the resolved SHA. Resolving a branch to a SHA is a separate per-host API call.

## Comparison

| | System `git` | isomorphic-git | Host archive APIs |
|---|---|---|---|
| Install requirement | user must have git (≥ 2.49 for `--revision`) | none (bundled JS) | none (+ tar/zip lib) |
| Hosts | any git host | any smart-HTTP host | GitHub, GitLab, Azure, Bitbucket only, each coded separately |
| SSH | yes (user's ssh/agent) | **no** | no |
| Credential helpers / GCM | yes | no | no |
| Azure DevOps PAT | yes (`-c http.extraHeader` or askpass) | yes (`onAuth`) | yes (Basic header) |
| Fetch exact SHA | yes (`--revision`; or fetch-by-SHA if server allows) | **no** (advertised refs only) | yes |
| Shallow | yes | yes | n/a (snapshot) |
| Partial / subfolder | `--filter` + sparse | no | GitLab `path`, Azure `scopePath` |
| Proxy / custom CA | user's git config | must be wired manually | must be wired manually |
| Licence impact | none (separate process) | MIT | per extractor lib |
| Main failure | git absent / old | SSH URL, large repo, bundler | rate limits, unknown host |

## Recommendation for #394

1. **Primary path: spawn the system `git`** in atomize-core behind a small fetcher interface.
   - Resolve the ref with `ls-remote` to get the pinned SHA.
   - Shallow-fetch that SHA into a cache directory. Use `--revision` on git ≥ 2.49, and `init` plus `fetch <sha>` with a fallback otherwise.
   - Set `GIT_TERMINAL_PROMPT=0` whenever there is no TTY.
   - Inject a Connection Profile PAT only for Azure DevOps hosts, and only per invocation.
   - Give a clear error that includes install guidance when git is missing or too old.
2. **Keep the interface narrow** (`resolve(url, ref) → sha` and `materialise(url, sha, dir)`). That leaves room to add isomorphic-git or an archive fast path later without changing callers. Do not build either one now: neither covers SSH or credential helpers, and isomorphic-git cannot fetch an arbitrary pinned SHA.
3. **Studio:** reuse the existing `PATH` repair so the sidecar finds `git` the same way it finds `gh`.

## Open questions for later tickets

- Should the cache keep a bare shallow repo per source (cheap re-fetch at a new SHA) or only an extracted tree per SHA? This feeds the "Cache and offline" item in #394.
- Is the minimum git version (2.49 for `--revision`) acceptable, or does the fallback path need first-class testing on Git for Windows and Apple git?
- Should Atomize ever trigger GCM's browser sign-in from a background refresh in Studio or VS Code, or run with `GIT_TERMINAL_PROMPT=0` plus `credential.interactive=false` and surface the auth failure instead? *(`credential.interactive` not verified in this research)*
