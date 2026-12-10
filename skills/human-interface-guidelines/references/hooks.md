# Lifecycle refresh hooks

The skill has no TTL or background polling. A normal search/read never synchronizes.
Connect the host's lifecycle event to the installed skill's hook command.

## Register

From the installed skill directory, using the Node.js version that will execute the hook:

```sh
node scripts/hig.mjs hook-config codex
node scripts/hig.mjs hook-config claude-code
```

Choose one command for your host. It prints the hook entry using the current absolute Node executable and script path. It does not modify any agent settings. Merge the generated hooks.SessionStart array into the existing configuration; preserve unrelated hooks. Use one registration per host/scope. Re-generate if the skill or Node executable moves.

| Host | User configuration | Project configuration |
| --- | --- | --- |
| Codex | $CODEX_HOME/hooks.json (default ~/.codex/hooks.json) | .codex/hooks.json |
| Claude Code | ~/.claude/settings.json | .claude/settings.json |

Approve the hook through the host's normal trust/review flow. The provided configuration matches startup and resume only, not clear, compact, fork, user prompts, subagent starts or tool calls. By default the hook is synchronous so the session sees the checked snapshot before starting. It can add startup latency; choose project scope if only design projects should refresh. Other host lifecycle APIs can invoke the same command with an absolute script path:

```sh
node /absolute/path/to/installed/skill/scripts/hig.mjs hook
```

Add --workspace /absolute/cache/path to both the hook and the search environment if overriding the default cache. hook-config accepts --workspace and includes it in the generated command.

The hook uses conditional HTTP requests against Apple and checks all text and metadata. Its internal network budget is 90 seconds, with a 120-second host timeout in generated configurations. It never reads the hook payload, transcript, project secrets, or downloads image/video binaries. Unchanged corpus data reuses the snapshot ID; failed updates leave the last complete snapshot intact. Overlapping syncs are excluded by the existing lock. On failure, the hook emits a short JSON systemMessage with the retained snapshot's date (or no-snapshot warning), and does not stop the agent session. Manual sync still returns its normal failure status.

The npx skills installer installs the skill files, not portable lifecycle hooks. Registration requires an explicit user action. Without registration, sync manually once to initialize and thereafter when an update is desired.

Official schemas:
- https://learn.chatgpt.com/docs/hooks
- https://code.claude.com/docs/en/hooks
