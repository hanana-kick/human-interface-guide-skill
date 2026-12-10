# Human Interface Guidelines Skill

An unofficial Agent Skills project for Apple Human Interface Guidelines (HIG).

**Live guidance retrieval with agent-driven document exploration.** The skill discovers Apple's current topic catalog, searches titles and full text, reads complete articles, and follows references to produce task-specific guidance. It does not yet evaluate implementation compliance, visual quality, or usability.

## Install

```sh
npx skills add hanana-kick/human-interface-guide-skill
# Global:
npx skills add hanana-kick/human-interface-guide-skill -g
# Discover:
npx skills add hanana-kick/human-interface-guide-skill --list
```

The skill name is `human-interface-guidelines`. The CLI requires **Node.js 20+** and HTTPS access to `developer.apple.com`. It uses built-in Node.js modules: no package dependencies, API keys, embedding model, vector database, or hosted search service. Agents with web tools can follow the same discovery workflow using Apple's official pages.

## How the agent searches

The agent translates the user's concepts into relevant English terms, examines the official hierarchy, retrieves candidate articles, and follows evidence to related topics. BM25 provides lexical ranking; the agent supplies meaning, synonym expansion, and iterative exploration. The CLI does not provide vector or semantic similarity search.

The catalog follows Apple's DocC `topicSections` and checks every reachable topic, including article pages that may gain children. It retains parent-child relationships, titles, abstracts, and source URLs. It covers the reachable official topic tree; references in article bodies provide additional paths to related guidance. The initial catalog fetch reads structural data for the whole tree; later online calls revalidate it with HTTP validators.

## CLI

From the repository root:

```sh
node skills/human-interface-guidelines/scripts/hig.mjs catalog
node skills/human-interface-guidelines/scripts/hig.mjs catalog --limit 50 --offset 50
node skills/human-interface-guidelines/scripts/hig.mjs list components
node skills/human-interface-guidelines/scripts/hig.mjs search "sidebar navigation"
node skills/human-interface-guidelines/scripts/hig.mjs get layout sidebars accessibility
node skills/human-interface-guidelines/scripts/hig.mjs search "keyboard focus" --scope body
node skills/human-interface-guidelines/scripts/hig.mjs grep "focus" --context 2
node skills/human-interface-guidelines/scripts/hig.mjs links sidebars
node skills/human-interface-guidelines/scripts/hig.mjs sync
```

| Command | Scope and result |
| --- | --- |
| `catalog` | Discover the complete reachable topic tree and return one page of topics, abstracts, and their hierarchy edges. |
| `list [topic]` | Direct children of a collection; omit the topic for root categories. |
| `search <keywords>` | BM25 ranking of catalog titles and abstracts. |
| `get <topic-or-url> [...]` | Complete official Markdown, provenance, and local document paths. |
| `search <keywords> --scope body` | BM25 ranking of downloaded documents, with section and line evidence. |
| `grep <pattern>` | Literal line matches in downloaded Markdown; optional `--regex` and `--case-sensitive`. |
| `links <topic-or-url>` | HIG references in an article, including section anchors. |
| `sync [topics...]` | Refresh the catalog and selected documents, or already downloaded documents when no topics are given. |
| `sync --all` | Refresh the catalog and download or revalidate all its articles plus previously saved documents. |

**Body search and grep search downloaded documents only.** Their `coverage` fields distinguish the workspace from the last known catalog. Use `get` to expand it selectively, or `sync --all` when a broader search is needed. An empty result does not establish that HIG has no relevant guidance. Search matches normalized word tokens; the agent should expand synonyms and word forms.

Catalog, search, and grep support `--limit` and `--offset`, with default page sizes of **50 / 20 / 50**. Results include `total`; catalog also returns `nextOffset` (null when there is no next page). A successful first catalog page does not mean all topics have been displayed. Inspect subsequent pages or read/filter the full snapshot at `catalogPath`, reusing its same-task source checks.

The saved catalog contains all discovered topics, edges, and per-resource provenance. CLI `sourceSummary` provides resource counts and check-time bounds rather than repeating all source records. Catalog search includes source records only for the returned matching topics; use `catalogPath` for the complete provenance. Commands emit JSON; exit codes are **0** for success, **1** for a fatal or usage error, and **2** for a partial retrieval failure. Check `complete`, `errors`, and `coverage` before drawing conclusions.

See the [retrieval reference](skills/human-interface-guidelines/references/retrieval.md) or run `node skills/human-interface-guidelines/scripts/hig.mjs --help` for options and output fields.

## Document workspace and freshness

The default workspace is a user-specific directory under the operating system's temporary directory. Override it with `HIG_WORKSPACE` or `--workspace <path>`. Runtime data is separate from the installed skill. Downloaded Markdown is available under `documents/` for direct reading or `rg`; each document also has a provenance sidecar. `catalog.json` stores the latest catalog snapshot, and `http/` holds HTTP response records.

Every online command contacts Apple to revalidate the sources it uses. Existing responses use `If-None-Match` with an ETag, or `If-Modified-Since` when only Last-Modified is available. A `304 Not Modified` retains the body and updates `checkedAt`; `retrievedAt` remains the time the body was downloaded. Changed responses replace the stored body. `--refresh` bypasses conditional validators and downloads again.

`--offline` explicitly uses valid saved responses and marks their freshness **unverified**. Network failures never silently fall back to old content. Within a task, an agent can reuse already checked files and their recorded `checkedAt`; a new task starts with online revalidation. Freshness refers to the response served by Apple, including its CDN, rather than a guarantee that a publication has propagated everywhere immediately.

The repository contains retrieval code and instructions, not a bundled Apple documentation corpus. If the Markdown or DocC endpoint format changes, the skill directs the agent to Apple's official HTML pages.

## Tests

```sh
node --test tests/*.test.mjs
```

The test suite exercises synthetic source responses, HTTP revalidation, corpus exploration, lexical retrieval, and error handling. The CLI examples above exercise live sources and require network access.

## Sources

- [Apple Human Interface Guidelines](https://developer.apple.com/design/human-interface-guidelines/)
- [Apple HIG Markdown index](https://developer.apple.com/design/human-interface-guidelines.md)
- [Apple HIG DocC catalog](https://developer.apple.com/tutorials/data/design/human-interface-guidelines.json)
- [Agent Skills specification](https://agentskills.io/specification)
- [skills CLI](https://github.com/vercel-labs/skills)

This independent project is not affiliated with or endorsed by Apple. Apple's documentation remains Apple's property and is retrieved from its official site when needed.
