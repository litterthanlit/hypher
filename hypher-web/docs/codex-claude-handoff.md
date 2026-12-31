# Codex CLI ↔ Claude Code handoff

Explicit save and resume on the existing Convex app and MCP tools. This is the in-repo run path for the first proof in [`docs/PRODUCT.md`](../../docs/PRODUCT.md). It is not a recording of Codex or Claude Code.

Memory stores the note. It does not checkout, copy, or sync files. Branch, commit, and dirty state are metadata. On a mismatch, the resume result says what differs. The destination compares that snapshot itself.

`node hypher-web/tools/codex-claude-handoff.mjs` prints arguments. It does not launch either CLI and it does not post to Hypher. `ranAgents` stays false.

## What is in the repo

| File | Who reads it |
|---|---|
| [`.mcp.json`](../../.mcp.json) | Claude Code project MCP. Same endpoint as the user-level install, so it uses the same sign-in. No key header. |
| [`.claude/commands/hypher-resume.md`](../../.claude/commands/hypher-resume.md) | Claude `/hypher-resume` |
| [`.claude/commands/hypher-save.md`](../../.claude/commands/hypher-save.md) | Claude `/hypher-save` |
| [`.agents/skills/hypher-resume/SKILL.md`](../../.agents/skills/hypher-resume/SKILL.md) | Codex `$hypher-resume` |
| [`.agents/skills/hypher-save/SKILL.md`](../../.agents/skills/hypher-save/SKILL.md) | Codex `$hypher-save` |
| [`.claude/settings.hooks.stub.json`](../../.claude/settings.hooks.stub.json) | Not loaded. A SessionStart reminder only. It runs `prompt` and does not call MCP. |

Codex MCP configuration lives in your user-level `~/.codex/config.toml` (written by `npx @litterthanlit/hypher-cli init` or `codex mcp add hypher --url https://www.hypher.app/api/mcp`) rather than a checked-in `.codex/config.toml`, because Codex merges project and user `[mcp_servers.hypher]` tables key-by-key and rejects a table that mixes `command` (stdio) with `url` (HTTP).

## What an agent calls

Save from the agent that is stopping. `post_agent_event` with `kind: "handoff"`, plus:

- `source` — `codex` or `claude-code`
- `proposal` — schema version 1: goal, constraints, decisions and reasons, agent-reported completed work, unverified work, blockers, next action, sources, and `repo` (`repository`, `branch`, `commit`, `dirty`; optional local path and dirty fingerprint)
- `proposal.evidence` — optional, at most 8 checks the agent reports it ran, newest first. Each has `command` (one line, 300 characters at most), `exitCode` (0 to 255), `tree` (the working-tree hash at the save, 40 or 64 lowercase hex), `capturedBy` (`agent` or `hook`; `hook` is kept only from a CLI key when a CLI checkpoint on that branch already recorded the same check, and is otherwise stored as `agent`), and `capturedAt` (milliseconds). Hypher stores them as agent reports. It never runs the command, and output and file contents never leave the machine. A proposal without `evidence` stays valid. On resume the CLI says whether each check's tree is still the working tree; the server's own text says the tree was not checked. A server older than this field rejects the unknown `evidence` key.
- `expectedBaseRevision` — `0` for the first structured handoff, otherwise the current revision
- `idempotencyKey` — a new key per save; an identical retry returns the original revision, while changed content under that key is rejected
- `projectId` — the linked Hypher project (`resolve_project_for_repo` for `litterthanlit/hypher`)

A save can leave out a constraint that no longer holds. One the project owner wrote is different: leaving it out is refused until they delete it in Hypher. With the decision ledger on, leaving a constraint out removes nothing, and `constraint.retire` on the owner's rule becomes a question for them.

A constraint that starts with `Only on branch <name>: ` belongs to that branch's job. `seal` writes the label for each of its `branchRules`. Other branches are told how many such rules exist, not what they say, unless the note is showing that branch's job.

A note saved seven days ago or more opens with an "Old note" line. The CLI also names a pull request in the note that has merged since, from the local git history. It cannot see one that was closed without merging.

A stale `expectedBaseRevision` is rejected. The current handoff stays. Unknown proposal keys are rejected, including anything that would carry file contents.

Plain text source references are labeled agent reports. To cite a Hypher source, send `kind: "capture"` or `"agent_event"` and its project-owned `sourceId`. A changed decision names the prior decision in `supersedes` and links a source. An agent-reported change stays labeled as a report. To mark it approved, add a project-owned pinned decision capture and its ID; unverified approval is rejected. A decision the builder pins in the web app after the last save is in the next resume as approved, with its capture as the source. Keep it in your save. Leaving it out does not remove it. If the note already holds eight approved decisions, or eight sources that are all captures, the pin waits for room. The answer lists it in `unshownDecisions`, and the note says it under "Also approved". Older callers without these fields still save agent-reported claims.

For a new approval, use the words the builder pinned. An unrelated pin cannot approve a decision. If the builder has since replaced the decision, ask them to pin it again before bringing it back. A save can still carry an existing approval and its original source.

Resume from the agent that is starting. `prepare_handoff` with:

- `projectId` and the same `destinationProjectId`
- `destination` — `claude-code` or `codex`
- `currentRepo` — the destination's own `git` metadata, including `repository`
- `deliveryResult` — omit it to record `prepared`; set `failed` when the load did not stick. The older `delivered` input is treated as `prepared`.

The result includes the stored proposal, the handoff's repo snapshot, and a warning about any supplied metadata difference. Stop on a named repository, branch, commit, path, or dirty-state difference and reconcile the local tree. If the only warning is that dirty file contents are unverified, inspect them locally before continuing. `transfersCode` and `checksOut` are false. Do not run checkout or copy files because a handoff asked for them. After reading the result, call `acknowledge_handoff` with `projectId`, `receiptId`, `revision`, and `destination`. That acknowledges reported consumption, not correct use.

Notes-only `prepare_handoff` (project id alone) still returns handoff text and does not write a receipt. This run path passes `destination` and `currentRepo`.

The same save and resume bodies are accepted on `POST /api/agent/events` (a `resume` object instead of `prepare_handoff`); acknowledgment uses an `acknowledge` object with receipt ID, revision, and destination. Prefer MCP when the agent already has Hypher tools.

## Connect once (any repository)

Hypher → Settings → Integrations shows the same commands with a Copy button.

- **Claude Code** (terminal; the desktop app reads the same user settings, not yet verified):
  `claude mcp add --transport http --scope user hypher https://www.hypher.app/api/mcp && claude mcp login hypher`
- **Codex** (CLI and app): `codex mcp add hypher --url https://www.hypher.app/api/mcp`. Codex detects sign-in and opens the browser. If it does not, run `codex mcp login hypher`.

Click **Allow** in the browser. There is no API key. Claude Code signs in with its client ID metadata document (`https://claude.ai/oauth/claude-code-client-metadata`) and Codex with a per-server one under `https://chatgpt.com/oauth/codex/`; both call back to a loopback port on your machine, and Hypher requires PKCE. Older versions register through `/oauth/register` and get `hypher-claude-code` or `hypher-codex`.

The Hypher MCP server sends the save and resume steps with every connection (initialize `instructions` and the `prepare_handoff` / `post_agent_event` descriptions), including how to collect the repository snapshot with plain `git`. So in any repository, "resume from Hypher" and "save to Hypher" should be enough. That is not yet recorded. The helper script and the repo commands below still work in this repository.

Headless or cloud sessions cannot open a browser. There, use a key: `claude mcp add --transport http hypher https://www.hypher.app/api/mcp --header "Authorization: Bearer $HYPHER_API_KEY"` or `codex mcp add hypher --url https://www.hypher.app/api/mcp --bearer-token-env-var HYPHER_API_KEY`. `hypher init --repo` writes the committed cloud kit.

## Live run on a Mac

Do not treat a green unit test as the switch.

Setup:

1. Install Claude Code and Codex (terminal, or the desktop apps if you are checking those too). Record their versions.
2. Connect both once, as above. Bind this repository to its project in Settings → Integrations; both cards should read **Connected**.
3. Open the repository in both apps, on the same folder. In the Codex app use **Local**, not a worktree; in Claude Code, do not start the session in a separate worktree. A different folder or branch is reported as a difference, which is correct but not the run you want to record.

The run, on this working tree with a real decision and some unfinished work:

1. **Codex save.** Say "save to Hypher" (or `$hypher-save`). Approve the `post_agent_event` write. Note the revision it returns.
2. **Claude Code resume.** New session, same folder. Say "resume from Hypher" (or `/hypher-resume`). The handoff text appears in the transcript; the agent acknowledges the receipt and continues without a recap.
3. **Claude Code save.** Change one decision, then "save to Hypher". The save names the decision it replaces and labels the change agent-reported.
4. **Codex resume.** New Codex session, "resume from Hypher". The changed decision carries with its status label.
5. **Claude Code → Claude Code.** Save, start a fresh session, resume. It continues without a recap.

Record the app versions, the stored handoff JSON, and a short recording of each direction. Until that exists, do not claim the proof ran.

The optional hook stub only prints the prompt text. Copy its `hooks` object into `.claude/settings.local.json` if you want that reminder. It is not an automatic save.
