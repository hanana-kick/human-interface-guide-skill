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

A complete sync publishes an immutable snapshot using an atomic manifest switch. Failed syncs preserve the previous snapshot. Only `sync` and `media get` use the network. Every other command operates on the current local snapshot even when the network is unavailable. The default freshness interval is 24 hours: run `sync --if-stale` at task start or from an external scheduler. It skips all network requests when the snapshot is recent. No daemon or scheduled service is installed. `sync` forces a conditional check; `sync --refresh` bypasses validators.

HTTP ETag/Last-Modified are used only by synchronization. `retrievedAt` records body download time and `checkedAt` its last HTTP validation; `syncedAt` records the published snapshot.

| Command | Function |
| --- | --- |
| status | Snapshot age, sync date and freshness |
| sync [--if-stale] [--refresh] | Synchronize the whole text corpus and metadata |
| catalog | Paginated local topic tree, full catalog path |
| list [topic] | Direct child topics |
| search KEYWORDS [--scope catalog] | Whole-corpus BM25, or catalog-only search |
| get TOPIC ... | Markdown, official section links, document paths |
| grep PATTERN | Local evidence lines; optional regex |
| links TOPIC | Related HIG document links |
| media TOPIC[#ANCHOR] | Media metadata, official variants and section links |
| media get TOPIC ASSET-ID [--variant dark] | Download one selected image/video only |

`media get` streams the selected asset to a local file and returns its original URL and path. It reuses the asset within the same snapshot and downloads on demand after a new snapshot. Images and videos are never prefetched. If the content type, URL or file size is unsupported, use the official URL instead.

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
