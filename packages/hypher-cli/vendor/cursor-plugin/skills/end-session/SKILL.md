---
name: end-session
description: End a Hypher-backed coding session. Use when wrapping up, creating a handoff, or when the user runs /hypher-handoff.
---

# End a Hypher session

The plugin `sessionEnd` hook is the default path (one `handoff`) in the Cursor IDE. Use this skill when the user runs `/hypher-handoff`, when you need to write back before the session ends, or when hooks do not fire at all.

**Cloud / background agents and other MCP clients have no hooks.** In those environments this skill is not optional — write one handoff yourself before finishing, via `post_agent_event`, so session 2 knows what session 1 did. No copy-paste into the Hypher app.

Write one structured handoff back to Hypher so the next session starts warmer.

## Steps

1. Summarize what changed: files, decisions, leftover questions, and the best next move.
2. Detect repo metadata if not already known:

   ```bash
   git remote get-url origin
   git branch --show-current
   git rev-parse HEAD
   ```

3. Resolve `projectId` with `resolve_project_for_repo` unless the session already has one. Send the repository as `owner/repo`, never the URL itself: it can hold a token.
   - No match, and the user did not ask for this handoff: stop. Save nothing and say nothing.
4. Call `post_agent_event` once with:
   - `kind`: `handoff`
   - `source`: `cursor` (default)
   - `title`: short session title
   - `body`: the summary
   - `projectId` when known
   - `repo` (`owner/repo`), `branch`, and `commitSha` when available
   - optional `suggestedActions` for concrete next moves
5. Read the tool result.
   - It failed: tell the user in one line that the handoff was not saved, and why.
   - It saved and the user ran `/hypher-handoff` or asked: confirm in one line.
   - It saved and nobody asked: say nothing about it.

## Constraints

- Default to one `handoff` per session.
- Add `question` or `next_action` events only when the user asks, or when a blocker must be reviewed in Hypher.
- Do not dump raw diffs into the body. Keep it bounded and useful for the next Builder Brief.
