# Lifecycle hooks: source refresh and verification completion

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

Approve the hook through the host's normal trust/review flow. Source refresh matches startup/resume only. A separate context-only SessionStart handler matches clear/compact and restores the session gate instructions without refreshing the corpus. Stop only checks an explicitly activated gate for the event's session ID. By default the hook is synchronous so the session sees the checked snapshot before starting. It can add startup latency; choose project scope if only design projects should refresh. Other host lifecycle APIs can invoke the same command with an absolute script path:

```sh
node /absolute/path/to/installed/skill/scripts/hig.mjs hook
```

Add --workspace /absolute/cache/path to both the hook and the search environment if overriding the default cache. hook-config accepts --workspace and includes it in the generated command.

The hook uses conditional HTTP requests against Apple and checks all text and metadata. Its internal network budget is 90 seconds, with a 120-second host timeout in generated configurations. The refresh operation does not read conversation data, project secrets or download image/video binaries. Lifecycle wrappers read the host event and session ID for local gate context; they never read the transcript or use the assistant's final text as proof. Unchanged corpus data reuses the snapshot ID; failed updates leave the last complete snapshot intact. Overlapping syncs are excluded by the existing lock. On failure, the hook emits a short JSON systemMessage with the retained snapshot's date (or no-snapshot warning), and does not stop the agent session. Manual sync still returns its normal failure status.

The npx skills installer installs the skill files, not portable lifecycle hooks. Registration and trust require an explicit user action. Without registration the ordinary CLI still works, but cannot intercept an agent's normal turn completion. Sync manually when an update is desired.

## Verification completion gate

The SessionStart hook gives the agent its actual host session ID and the activation command. No unrelated task is blocked. Activate before preparing the verification plan:

```sh
node scripts/verify.mjs guard-begin SESSION_ID repair
# Use review instead for an explicitly review-only task.
node scripts/verify.mjs run /path/to/plan.json /path/to/evidence --session SESSION_ID
node scripts/verify.mjs next /path/to/plan.json /path/to/evidence/evidence.json /path/to/evidence/full-review --session SESSION_ID
node scripts/verify.mjs full-audit /path/to/plan.json /path/to/evidence/evidence.json /path/to/evidence/full-review --session SESSION_ID
```

Use the same --workspace as the hook configuration for every command. For external captures, bind the plan and evidence using review-init with --session. The gate records the first validated plan and allows only additive coverage or observation-route corrections (selectors, coordinate input, locator timeouts), with an explicit --revision-reason when the plan changes. It rejects dropped views, required rules, scenarios, reduced layout thresholds, changed expected outcomes and repair-to-review mode switches. The captured source snapshot is read directly from its immutable directory even if another session refreshes HIG.

When a normal Stop event fires, the hook re-runs the automatic audit and full-corpus audit from the actual plan, evidence and submitted decisions. An edited summary, report file or work queue is not accepted as proof. If operations remain, the hook requests continued execution and names the next actions. If an authorized repair still has measured defects, it requests repair and recapture. A completed full-audit with --session writes a receipt; Stop must reproduce that exact report before closing the active gate. A review-only task can finish with a complete, reasoned FAIL.

Gate state is local to the session. `verify.mjs guard-status SESSION_ID` shows its exact state path and binding. The guard is a workflow control, not an adversarial security boundary: the host user owns the files and hook settings. Do not allow the agent to edit gate state or disable hooks to report success. To abandon an active task, the user can interrupt the host, then explicitly remove that task's state file or disable the hook. This is cancellation, not verification. Claude Code's host-defined continuation limit, user interruption, API failure, hook timeout, competing hooks, or process termination can still stop execution; the gate stays active if its completion condition has not been met. No autonomous background work or restart is scheduled.

Official schemas:
- https://learn.chatgpt.com/docs/hooks
- https://code.claude.com/docs/en/hooks
