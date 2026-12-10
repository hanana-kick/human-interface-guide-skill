# Local HIG retrieval

Run from the installed skill directory using a current stable Node.js 26+.

- `status` is local and reports initialization, snapshot ID, last successful `syncedAt`, `publishedAt`, and informational ageMs. Age is not a refresh trigger.
- `sync` always revalidates; `--refresh` downloads all source text/JSON without validators. `sync --all` is a compatibility alias. The old `--if-stale` option is removed. `hook` triggers synchronization on demand, fails open with an explicit warning, and `hook-config` prints host registration JSON. See [hooks](hooks.md). No automatic network use during reading, TTL or scheduler.
- `catalog --limit 50 --offset 50`, `list components`, `search "keyboard focus"`, `grep "focus" --context 2`, `get layout`, and `links layout` all read the published snapshot. Search defaults to all saved text; `--scope catalog` uses titles/abstracts. Results include sourceUrl and snapshot information; body hits include line/section evidence. Actual DocC anchors are matched against Markdown headings; unmatched headings use the original article URL.
- `media layout#Visual-hierarchy` lists metadata only. `media layout --all` includes reference thumbnails/icons. `media get layout layout-background-extention-view.png --variant dark` fetches one asset. Use `--variant` with an exact URL or variant trait, `--refresh` to redownload. Each download returns the local path, original media URL and official article/section. Images are limited to 25 MiB, video to 256 MiB; use the original URL for other formats or larger assets.
- Output is JSON. Exit 0 success, 1 fatal/usage error, 2 partial retrieval. A failed sync does not publish a partial snapshot; unresolved linked URLs are recorded separately from required corpus errors. Source-check dates are separate from source publication dates.

Workspace:
```
manifest.json
snapshots/<id>/catalog.json
snapshots/<id>/documents/<topic>.md
snapshots/<id>/documents/<topic>.md.json
snapshots/<id>/metadata/<topic>.json
snapshots/<id>/media-index.json
http/
media/
```

The manifest atomically selects the complete snapshot. Identical source hashes and intact local content reuse the existing snapshot ID; the manifest's syncedAt advances while publishedAt and immutable per-source check dates stay unchanged. Shared HTTP validators are reused at sync time only. A sync lock prevents simultaneous publishers; after a crash, remove sync.lock only after verifying no sync process is running. Earlier snapshots remain readable; old directories may be manually removed when not in use. Asset bytes are downloaded on demand and kept separately. Web fallback is available for inaccessible source formats or assets.
