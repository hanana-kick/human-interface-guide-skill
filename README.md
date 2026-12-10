# Human Interface Guidelines Skill

An unofficial Agent Skills project for Apple Human Interface Guidelines (HIG).

**Phase 1: live guidance retrieval.** The skill discovers and reads Apple's current official documentation on demand and turns it into task-specific design guidance. Design review, visual quality evaluation, and usability verification are not implemented.

## Install

```sh
npx skills add hanana-kick/human-interface-guide-skill
# Global:
npx skills add hanana-kick/human-interface-guide-skill -g
# Discover:
npx skills add hanana-kick/human-interface-guide-skill --list
```

The skill name is `human-interface-guidelines`. Compatible agents read SKILL.md. No npm package publication, API key, hosted service, or dependency installation is required. The bundled CLI uses Node.js 20+ and HTTPS access to developer.apple.com; agents with web tools can retrieve official pages without Node.

## Live documentation CLI

From the repository root:

```sh
node skills/human-interface-guidelines/scripts/hig.mjs list
node skills/human-interface-guidelines/scripts/hig.mjs list components
node skills/human-interface-guidelines/scripts/hig.mjs search "sidebar navigation"
node skills/human-interface-guidelines/scripts/hig.mjs get layout typography accessibility
```

`list` retrieves the requested live collection and its direct topics. `search` discovers the current root collections and follows nested collection links with missing abstracts, as used by Apple's component index. It ranks English title/abstract keywords, not the full article corpus; browse collection links or use official web search for deeper or newly structured topics. Partial collection failures appear in the JSON errors field. `get` retrieves full Markdown for selected IDs or canonical official HIG URLs with title, retrieval timestamp, source URL, and HTTP ETag/Last-Modified when present. Invalid documents and HTTP errors fail explicitly. No offline cache or static HIG snapshot is shipped.

The skill's guidance is refreshed on each new task rather than by a scheduled sync. Freshness means the response currently served by Apple (including any upstream CDN caching), not a guarantee of immediate publication propagation. If Apple's Markdown endpoints change, use the official HTML pages as directed by SKILL.md.

## Tests

```sh
node --test tests/hig.test.mjs
```

Tests use synthetic Apple-shaped responses, including changed documents and partial failures. Live checks require internet access; run the CLI examples above.

## Sources

- [Apple Human Interface Guidelines](https://developer.apple.com/design/human-interface-guidelines/)
- [Apple HIG Markdown index](https://developer.apple.com/design/human-interface-guidelines.md)
- [Agent Skills specification](https://agentskills.io/specification)
- [skills CLI](https://github.com/vercel-labs/skills)

This independent project is not affiliated with or endorsed by Apple. Apple's documentation remains Apple's property and is retrieved from its official site when needed.
