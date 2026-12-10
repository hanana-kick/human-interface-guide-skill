# Human Interface Guidelines Skill

Unofficial Agent Skills project for Apple's Human Interface Guidelines. Provides source-grounded guidance through a local searchable snapshot, and verifies normal UI layout and HIG interaction patterns using actual rendered geometry and user-action evidence. This is not an aesthetic scoring system or full-product certification.

## Install

```sh
npx skills add hanana-kick/human-interface-guide-skill
# Global:
npx skills add hanana-kick/human-interface-guide-skill -g
```

Use **Node.js 26+**, on a current supported stable release. Core commands use built-in Node.js modules; no API key, vector database, or embedding model. Web capture optionally uses the target project's Playwright installation. From the repository root:

```sh
node skills/human-interface-guidelines/scripts/hig.mjs sync
node skills/human-interface-guidelines/scripts/hig.mjs status
node skills/human-interface-guidelines/scripts/hig.mjs search "keyboard focus"
```

## Synchronization and local reads

`sync` retrieves official topic-tree Markdown, including the root and collections, plus DocC topic relationships, exact section anchors and media metadata. It discovers additional linked documents and reports unresolved links. Legacy component paths with known canonical slugs are identified as local aliases, not verified redirects.

A complete sync publishes an immutable snapshot using an atomic manifest switch. Failed syncs preserve the previous snapshot. Only `sync`, `hook`, and `media get` use the network. All reads operate on the current local snapshot without network access. There is no TTL, polling, scheduled refresh, or per-task synchronization. Use the host's `SessionStart` lifecycle hook (startup/resume), or run `sync` explicitly. Unchanged sources reuse the same snapshot instead of duplicating files. `sync --refresh` bypasses HTTP validators.

HTTP ETag/Last-Modified are used only by synchronization. `retrievedAt` records body download time and `checkedAt` its last HTTP validation; `syncedAt` records the last successful full source check, and `publishedAt` records when the immutable snapshot was created. On an unchanged refresh, the manifest's check date advances while immutable per-resource records retain their original dates.

| Command | Function |
| --- | --- |
| status | Snapshot age, sync date and freshness |
| sync [--refresh] | Synchronize the whole text corpus and metadata |
| hook | Lifecycle refresh; preserve previous snapshot and report failure without stopping the host |
| hook-config codex\|claude-code | Generate registration JSON; does not edit host settings |
| catalog | Paginated local topic tree, full catalog path |
| list [topic] | Direct child topics |
| search KEYWORDS [--scope catalog] | Whole-corpus BM25, or catalog-only search |
| get TOPIC ... | Markdown, official section links, document paths |
| grep PATTERN | Local evidence lines; optional regex |
| links TOPIC | Related HIG document links |
| media TOPIC[#ANCHOR] | Media metadata, official variants and section links |
| media get TOPIC ASSET-ID [--variant dark] | Download one selected image/video only |

`media get` streams the selected asset to a local file and returns its original URL and path. It reuses the asset within the same snapshot and downloads on demand after a new snapshot. Images and videos are never prefetched. If the content type, URL or file size is unsupported, use the official URL instead.

## Register the refresh hook

From the **installed skill directory** (not a temporary clone):

```sh
node scripts/hig.mjs hook-config codex
# Or:
node scripts/hig.mjs hook-config claude-code
```

Merge the printed `hooks.SessionStart` entry into your agent's existing configuration and approve it through the host's hook trust mechanism. Codex uses `~/.codex/hooks.json` or project `.codex/hooks.json`; Claude Code uses `~/.claude/settings.json` or project `.claude/settings.json`. The generator does not overwrite settings or register automatically. Use `node scripts/hig.mjs hook` from other agents' lifecycle hooks. See [hook registration](skills/human-interface-guidelines/references/hooks.md).

## Verify a real interface

The verification module checks **32 rule types** (16 UI and 16 UX). It binds them to original HIG sections in the synchronized corpus. It distinguishes Apple recommendations, derived checks, project layout contracts, and cross-platform adaptations. Native logical points and web CSS pixels are not interchangeable.

- UI: unintended overlap/clipping/overflow, safe area, spacing, alignment, insets, equal size, typography, control dimensions, hit regions and obstruction, contrast, image aspect ratio and action prominence.
- UX: press feedback, tab navigation/state/availability, toggles, modal dismissal/blocking/draft protection, alerts and undo, progress, errors, segmented controls and menu depth.
- Geometry and actual interaction checkpoints produce findings with measured values, expected values, selectors or targets, screenshot paths and original HIG links. Missing or invalid evidence cannot count as a pass.

From the installed skill directory:

```sh
node scripts/verify.mjs rules --platform web
node scripts/verify.mjs inventory layout buttons tab-bars
node scripts/verify.mjs run /path/to/plan.json /path/to/evidence
```

The last command uses the target project's Playwright installation (or an explicitly supplied installed module through `HIG_PLAYWRIGHT_MODULE`) to capture a running web app and execute planned user actions. Install Playwright/Chromium in the target's existing test environment when necessary. The verifier itself is dependency-free. For native apps and other runtime tools, import real observations with the same schema and run `audit`. The built-in browser adapter does not capture native Apple views.

Read [verification](skills/human-interface-guidelines/references/verification.md) and the [example plan](skills/human-interface-guidelines/examples/verification-plan.json). The agent must inspect real screenshots, add checks for applicable HIG guidance outside the built-in rules, and repair/retest authorized implementation work. No blanket HIG conformity claim is made.

## Storage

Persistent per-user cache: macOS ~/Library/Caches/apple-hig, Linux $XDG_CACHE_HOME/apple-hig (or ~/.cache/apple-hig), Windows %LOCALAPPDATA%/apple-hig. Override using HIG_WORKSPACE or --workspace. Keep runtime files outside the repository.

See [retrieval reference](skills/human-interface-guidelines/references/retrieval.md). Previous snapshots are retained to avoid invalidating active reads; remove older directories only when no task uses them. No Apple document or media corpus is distributed with the skill.

## Tests

```sh
node --test tests/*.test.mjs
# With Playwright and Chromium installed:
HIG_PLAYWRIGHT_MODULE=/path/to/node_modules/playwright node --test tests/verification-browser.test.mjs
```

CI runs the latest stable Node, binds the rules to freshly synchronized HIG, and tests normal and deliberately defective interfaces in real Chromium.

- [Official Apple HIG](https://developer.apple.com/design/human-interface-guidelines/)
- [Agent Skills specification](https://agentskills.io/specification)

Independent project; not affiliated with or endorsed by Apple.
