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

Merge the printed `hooks.SessionStart` and `hooks.Stop` entries into your agent's existing configuration, replacing any prior HIG-specific entries, and approve them through the host's hook trust mechanism. Codex uses `~/.codex/hooks.json` or project `.codex/hooks.json`; Claude Code uses `~/.claude/settings.json` or project `.claude/settings.json`. The generator does not overwrite settings or register automatically. Use `node scripts/hig.mjs hook` from other agents' lifecycle hooks. See [hook registration](skills/human-interface-guidelines/references/hooks.md).

## Verification completion gate

For a host with the registered lifecycle hooks, the SessionStart context supplies the real session ID. The agent activates `verify.mjs guard-begin SESSION_ID repair` (or `review` for review-only), then includes `--session SESSION_ID` on `run`, `review-init`, `next` and `full-audit`. Stop independently recomputes the entire audit from actual evidence, rather than trusting a written report or agent summary. It blocks premature normal completion, disallows reducing frozen scope/criteria and requires a fresh final audit receipt. In repair mode, only a verified OK closes the gate. Review-only mode can close after every check is executed and reports observed FAIL. Host cancellation, permissions and continuation limits remain authoritative. See [hook details](skills/human-interface-guidelines/references/hooks.md).

## Verify the complete HIG corpus against a real interface

The verification scope is **all synchronized HIG source text and indexed media**, not a fixed list of 32 rules. The existing 32 UI/UX checks remain an automatic measurement layer. Every source unit must also receive an explicit applicability disposition; applicable requirements need separately recorded screenshot observations and exact runtime DOM/view-tree facts. Interaction rules additionally require ordered before/after observations and real actions.

From the installed skill directory:

```sh
node scripts/verify.mjs corpus --out /path/to/hig-corpus.json
node scripts/verify.mjs run /path/to/plan.json /path/to/evidence
node scripts/verify.mjs review-batch /path/to/evidence/full-review --limit 30
# Execute nextActions and submit bound review batches after actual inspection.
node scripts/verify.mjs next /path/to/plan.json /path/to/evidence/evidence.json /path/to/evidence/full-review
# Only after all required operations are executed:
node scripts/verify.mjs full-audit /path/to/plan.json /path/to/evidence/evidence.json /path/to/evidence/full-review
```

- `corpus` indexes every authored Markdown block, table row, list item and all media metadata, plus unresolved source links. It checks source-line accounting; it does not semantically translate every recommendation into a deterministic rule.
- `run` captures actual screenshot/DOM pairs, automatically retries unstable observations, executes the automatic measurements, and initializes mandatory review work. It does not issue a product verdict.
- `review-batch` returns unreviewed and rejected source units with actual evidence paths. The agent must inspect both modalities, interpret the original guideline, and submit evidence-backed decisions. Media bytes remain on-demand.
- `next` recomputes the work queue. Execute every returned operation: repair capture, replay actions, restore sources, obtain real measurements, and correct rejected reviews. Missing evidence is never a product failure or a permitted skip.
- `full-audit` validates all source coverage and real evidence. It cannot issue a verdict while required work remains. A completed product verdict is exactly OK or FAIL. FAIL identifies a real observed violation and the conflicting criterion. No reason-only failure or unsupported exclusion completes a requirement.
- For a native or external inspector, capture actual runtime evidence with the same contract and use `review-init`. The web adapter uses the target project's Playwright installation; core verification and review commands are dependency-free.

See [complete verification workflow](skills/human-interface-guidelines/references/full-review.md), [runtime adapter reference](skills/human-interface-guidelines/references/verification.md), and [example plan](skills/human-interface-guidelines/examples/verification-plan.json).

This is complete **source coverage with agent-assisted review**, not a claim that arbitrary HIG guidance is fully decidable by DOM mathematics. The code checks the binding and completeness of evidence; a vision-capable reviewer must make the actual visual judgment. For native/system-only behavior or a surface the default collector cannot see, the agent must use an appropriate runtime inspector or implement a read-only observation adapter. External permission/capability restrictions cannot be bypassed by the skill; no product verdict is fabricated.

## Storage

Persistent per-user cache: macOS ~/Library/Caches/apple-hig, Linux $XDG_CACHE_HOME/apple-hig (or ~/.cache/apple-hig), Windows %LOCALAPPDATA%/apple-hig. Override using HIG_WORKSPACE or --workspace. Keep runtime files outside the repository.

See [retrieval reference](skills/human-interface-guidelines/references/retrieval.md). Previous snapshots are retained so active verifications can use their pinned immutable source; use `--snapshot ID` on local reads. Remove older directories only when no task uses them. No Apple document or media corpus is distributed with the skill.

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
