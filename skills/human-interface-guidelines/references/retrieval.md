# Retrieval reference

Commands below run from the installed skill directory. All results are JSON except `--help`.

## Commands

| Command | Behavior |
| --- | --- |
| `node scripts/hig.mjs catalog` | Follow the full live topic tree and return the first page of topics, abstracts, and their parent-child edges. |
| `node scripts/hig.mjs catalog --limit 50 --offset 50` | Return the next catalog page; use the previous result's `nextOffset` for subsequent pages. |
| `node scripts/hig.mjs list [topic]` | Return a collection's direct children. The default is the HIG root. |
| `node scripts/hig.mjs search "navigation search"` | Rank catalog titles and abstracts using lexical BM25. |
| `node scripts/hig.mjs get layout accessibility` | Retrieve complete Markdown and write document files with provenance sidecars. |
| `node scripts/hig.mjs search "keyboard focus" --scope body` | Rank the downloaded corpus, including article text. |
| `node scripts/hig.mjs grep "focus" --context 2` | Return literal line matches and surrounding text in downloaded documents. |
| `node scripts/hig.mjs links sidebars` | Return linked HIG articles and section anchors from the article body. |
| `node scripts/hig.mjs sync layout sidebars` | Revalidate the catalog and the specified documents. |
| `node scripts/hig.mjs sync` | Revalidate the catalog and all already downloaded documents. |
| `node scripts/hig.mjs sync --all` | Revalidate the catalog and download/revalidate all catalog articles plus saved documents. |

Topic arguments accept IDs such as `layout` or official URLs such as `https://developer.apple.com/design/human-interface-guidelines/layout`. Section fragments are accepted; `get` reads the full article. `links` preserves fragment URLs for later navigation.

## Catalog pages and saved snapshot

`catalog` discovers the complete reachable hierarchy, including article pages that may have children, but emits **50 topics per page** by default. Its `total`, `limit`, `offset`, and `nextOffset` describe pagination; `nextOffset: null` means there is no next page. `complete` reports retrieval completeness, not whether all topics are displayed on this page.

Inspect remaining pages or use `catalogPath` to read/filter the full saved snapshot. Direct reads of that same-task snapshot can reuse its recorded source checks without repeatedly fetching the tree. The file contains all discovered topics, edges, and per-resource `sources`, even when CLI output is paginated. Check the snapshot's freshness and source `checkedAt` before reusing it for another task.

CLI `sourceSummary` contains counts and source-check time bounds only; it is not a substitute for per-resource provenance. Catalog search similarly emits source records only for the matching results and provides `sourceSummary` plus `catalogPath`. Read the saved catalog for the complete source records.

## Search and scope

Search uses normalized whole-word tokens, with title, abstract, and body field weights. It does not translate, stem words, generate synonyms, or perform semantic similarity. Translate the user's intent into relevant English terms and expand alternative expressions in the agent's reasoning.

`--scope body` and `grep` search only downloaded documents. They first revalidate those documents online unless `--offline` is explicit. Use `get` to expand the corpus selectively; use `sync --all` for broad coverage. Catalog totals in `coverage` come from the last catalog snapshot. `catalogSnapshotAt` is its assembly time, `catalogSourceCheckedAt` is the oldest source check time, and `catalogSnapshotFreshness`/`catalogSnapshotComplete` identify its verification status.

Search hits include `score`, `matchedTerms`, and a `snippet` when supporting Markdown is present. Snippets identify the heading path and original Markdown `lineStart`/`lineEnd`. Catalog-only hits can have `snippet: null`. Scores express lexical relevance, not guideline authority or confidence.

`grep` matches raw Markdown body lines while excluding machine metadata and Apple's copyright footer. It returns the matched `line`, surrounding text, heading path, and line range. Its default is a case-insensitive literal substring. Optional `--regex` uses JavaScript regular-expression syntax; `--case-sensitive` changes case handling. Read surrounding sections before converting a match into guidance.

| Option | Supported by | Meaning |
| --- | --- | --- |
| `--workspace <path>` | All commands | Choose the document workspace. |
| `--offline` | All except `sync` | Use valid saved responses without network access; freshness remains unverified. |
| `--refresh` | Online commands | Download unconditionally instead of sending cached validators. |
| `--scope catalog\|body` | `search` | Select catalog metadata or downloaded text. Default: `catalog`. |
| `--limit <n>` | `catalog`, `search`, `grep` | Page size, 1–1000. Defaults: 50 / 20 / 50. |
| `--offset <n>` | `catalog`, `search`, `grep` | Number of topics or matches to skip, starting at 0. |
| `--context <n>` | `grep` | Surrounding lines on each side, 0–20. Default: 2. |
| `--regex`, `--case-sensitive` | `grep` | Explicit pattern and case behavior. |

Use `--` before positional text beginning with `--`. Do not combine `--offline` with `--refresh`, or `sync --all` with explicit topics.

## Workspace and provenance

Workspace selection order is `--workspace`, then `HIG_WORKSPACE`, then `apple-hig-<username>` under the OS temporary directory. Reuse one writable workspace for a task. Runtime files are generated separately from the installed skill:

- `documents/<topic>.md`: complete downloaded Markdown, usable with `rg` and file readers.
- `documents/<topic>.md.json`: document metadata and provenance.
- `catalog.json`: the full latest discovered topic-tree snapshot, including per-resource provenance; returned as `catalogPath`.
- `http/`: response bodies and HTTP validator records used for revalidation.

Use the `path` returned by `get` or body-search results to locate files without assuming an installation-specific path. CLI offline retrieval uses validated response records; manually editing a downloaded Markdown mirror does not change the official source.

Each source record includes:

| Field | Meaning |
| --- | --- |
| `url` | Retrieved Markdown or DocC endpoint. The document's `url` is the canonical HIG article link. |
| `retrievedAt` | Time the stored body was downloaded successfully. |
| `checkedAt` | Time Apple last confirmed the representation, by HTTP 200 or 304. |
| `etag`, `lastModified` | Validators supplied by Apple when available. |
| `sha256` | Hash of the stored response body. |
| `cacheStatus` | `downloaded`, `revalidated`, or `offline`. |
| `freshness` | `checked` for an online response; `unverified` for offline use. |
| `httpStatus` | 200 or 304 for online results; null when offline. |

A 304 response advances `checkedAt` without changing `retrievedAt`. An offline read preserves the recorded check time and cannot establish currentness. Apple/CDN propagation can affect what the official endpoint serves; retrieval timestamps are not publication timestamps.

## Errors and completeness

Exit code **0** means success for the requested operation, **1** a fatal or usage error, and **2** a partial retrieval failure. Inspect `complete` and `errors`; retain supported findings while identifying inaccessible sources. A successful body search means the downloaded set was searched, not that the whole HIG corpus was searched.

Online HTTP failures do not silently return stale bodies. Explicit offline reads require a previously saved, valid response. A 404 or 410 removes the unavailable document's saved response and Markdown mirror. For source-format changes or access failures, follow the official-page fallback in SKILL.md.
