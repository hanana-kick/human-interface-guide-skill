# Human Interface Guidelines Skill

Unofficial Agent Skills project for Apple's Human Interface Guidelines. Provides source-grounded guidance through a local searchable snapshot. Compliance, visual quality and usability evaluation are future phases.

## Install

```sh
npx skills add hanana-kick/human-interface-guide-skill
# Global:
npx skills add hanana-kick/human-interface-guide-skill -g
```

Use **Node.js 26+**, on a current supported stable release. No npm dependencies, API key, vector database, or embedding model. From the repository root:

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

## Storage

Persistent per-user cache: macOS ~/Library/Caches/apple-hig, Linux $XDG_CACHE_HOME/apple-hig (or ~/.cache/apple-hig), Windows %LOCALAPPDATA%/apple-hig. Override using HIG_WORKSPACE or --workspace. Keep runtime files outside the repository.

See [retrieval reference](skills/human-interface-guidelines/references/retrieval.md). Previous snapshots are retained to avoid invalidating active reads; remove older directories only when no task uses them. No Apple document or media corpus is distributed with the skill.

## Tests

```sh
node --test tests/*.test.mjs
```

- [Official Apple HIG](https://developer.apple.com/design/human-interface-guidelines/)
- [Agent Skills specification](https://agentskills.io/specification)

Independent project; not affiliated with or endorsed by Apple.
