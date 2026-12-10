# Human Interface Guidelines Skill

An unofficial Agent Skills project for Apple Human Interface Guidelines (HIG).

**Status:** Installable scaffold only. The HIG reference material and agent workflow are not implemented yet.

## Installation

Install in the current project:

```sh
npx skills add hanana-kick/human-interface-guide-skill
```

Install globally:

```sh
npx skills add hanana-kick/human-interface-guide-skill -g
```

List available skills without installing:

```sh
npx skills add hanana-kick/human-interface-guide-skill --list
```

## Structure

```text
skills/
└── human-interface-guidelines/
    └── SKILL.md
```

The skill uses the [Agent Skills specification](https://agentskills.io/specification) and the standard discovery layout of the [skills CLI](https://github.com/vercel-labs/skills). No npm package publication or project runtime is required.

## Official source

- [Apple Human Interface Guidelines](https://developer.apple.com/design/human-interface-guidelines/)

This is an independent project and is not affiliated with or endorsed by Apple.
