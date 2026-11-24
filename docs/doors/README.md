# Doors into Hypher

Pilot · M0 Codex ↔ Claude Code switch (October 8, 2026) and M2 parallel decision ledger (November 1, 2026) are recorded on named Mac versions; automatic crash recovery ("Pull the plug"), same-tool checks, and other tools are not yet recorded. [`docs/PRODUCT.md`](../PRODUCT.md) wins over this page.

A door is a way into the note, not a sync of the repository. Every door gets the same note and the same truth check against the working tree. Only hashes, file names, repository and commit identity, and agent-written handoff text leave the machine ([what leaves your machine](../../packages/hypher-cli/WHAT-LEAVES.md)).

| Door | Page | How it resumes and saves |
|---|---|---|
| Claude Code | [claude-code.md](claude-code.md) | Hooks: automatic |
| Codex CLI | [codex.md](codex.md) | Hooks after one `/hooks` trust: automatic. Otherwise the `~/.codex/AGENTS.md` block |
| Cursor | [cursor.md](cursor.md) | The Cursor plugin's `sessionStart` and `sessionEnd` hooks |
| Any other agent | [any-other-agent.md](any-other-agent.md) | Instructed: the repository's `AGENTS.md` block, with the `hypher` MCP server or `hypher resume` and `hypher seal` in a shell |

Setup for all of them: one command in a git repository, then Approve once in the browser.

```sh
npx @litterthanlit/hypher-cli init
```

From a checkout, the same command is `node packages/hypher-cli/bin/hypher.mjs init`. `hypher doctor` checks every piece; `hypher uninstall` puts the machine back.

## Compatibility matrix

"Tested" means someone ran a real session of that tool on that version, did a resume and a save, and wrote it down here. The rehearsal (`npm run baton:rehearse`) does not count: it runs each tool only for config commands and simulates the sessions.

| Tool | Version | Tier | Limits | Tested |
|---|---|---|---|---|
| Claude Code | 2.1.294 (owner's Mac, October 8, 2026); 2.1.285 for config commands in the rehearsal | Automatic through hooks: `SessionStart` (startup, resume, clear, compact), `Stop`, `PreCompact`, `SessionEnd`, and from 0.2.1 `PostToolUse` for file edits and commands (a checkpoint after each, throttled; built and rehearsed, not recorded) | Hook payloads follow the vendor docs; a live session ran them on 2.1.294 (October 8, 2026). The desktop app reading the same user settings is not verified. Cloud sessions run repository hooks, not user hooks; from 0.3.0 `hypher init --repo` writes that kit (built and rehearsed against the stub, not run in a cloud session; see [Claude Code](claude-code.md#cloud-sessions-cli-030-built-and-rehearsed-not-recorded)). A project-level `hypher` MCP entry overrides the user-level one in that repository (`doctor` flags it). The note arrives as hidden context; from 0.1.2 a line in it asks for a restatement in the first reply, which the 0.1.2 run recorded. After `kill -9` it leaves the terminal tab in mouse-reporting mode; close that tab | yes (October 8, 2026, 2.1.294 with hypher-cli 0.1.2): Codex → Claude Code → Codex; its first reply restated the handoff (goal, decisions with the replaced ones named, unverified, next action); acknowledged, saved, and replaced a decision through the bridge. With 0.1.1 the same day: partial (no restatement; `hypher ack` off PATH). A killed session: tried once without a recording (October 9, 2026, 2.1.295 with hypher-cli 0.1.4), partial. Recorded once on October 9, 2026 (2.1.295 with hypher-cli 0.1.5), partial, ended by closing the tab rather than `kill -9`; see the brief. Not yet: same-tool switches, compaction |
| Codex CLI | 0.161.0 (owner's Mac, October 8, 2026); 0.159.2 (config commands, `features list`, and `app-server` `hooks/list` in the rehearsal; hook input and output checked against the schemas in that binary) | Automatic through hooks (`SessionStart`, `Stop`) after the builder trusts them once with `/hooks`; instructed through the `~/.codex/AGENTS.md` block until then | `codex exec` skips untrusted `SessionStart` hooks. The trust click is simulated in the rehearsal. No `PreCompact` or `SessionEnd` hooks, so a killed Codex session's last checkpoint uploads at the next session start. Commands an agent runs inside Codex's sandbox reach neither the Keychain nor the network; from 0.1.2 they say so | yes (October 8, 2026, 0.161.0 with hypher-cli 0.1.2): hooks trusted with `/hooks`; its first reply restated the handoff and named the changed decision and what it replaced; it acknowledged and saved with `hypher ack` and `hypher seal` in its shell, one approval prompt each. With 0.1.1 the same day: partial. A killed session: tried once without a recording (October 9, 2026, 0.161.0 with hypher-cli 0.1.4), partial; it acknowledged through the bridge's tool with no approval prompt. Recorded once on October 9, 2026 (0.161.0 with hypher-cli 0.1.5), partial, ended by closing the tab rather than `kill -9`; see the brief. Not yet: same-tool switches |
| Cursor | not checked for Baton | Automatic through the Cursor plugin's hooks, which now also read the key `init` stored | Hooks do not run on Cursor cloud agents. The stored key was unit-tested only | no (the Cursor loop itself exists; see `PRODUCT.md`) |
| Any other MCP client | the official MCP SDK client 1.31.0 in the rehearsal | Instructed: `AGENTS.md` block plus the `hypher` MCP server — local stdio (`hypher mcp`) or hosted `/api/mcp` (`resume`, `seal`, `acknowledge`, `search_ledger`; `claude.ai` remote MCP OAuth registered, built and unit-tested, not recorded) | No hooks, so nothing is automatic. The tool must connect to Hypher's MCP server and read `AGENTS.md` (existing `CLAUDE.md` files get `@AGENTS.md` on `init` / `link`), or be told to call `resume` | no |
| Any agent with a shell | a plain shell in the rehearsal | Instructed: `AGENTS.md` block plus `hypher resume` and `hypher seal` | Same as above | no |
| Claude Code Projects (parallel threads under one coordinator) | not checked | Hosted `/api/mcp` serves ID-free `resume`, `seal`, and `acknowledge` (including unsealed crash checkpoints and `dirtyFingerprint` evidence checks) for web coordinators, and `init --repo` + `@AGENTS.md` in `CLAUDE.md` covers repository threads (built in tree, November 24, 2026; not yet run live) | Not yet verified live on the Mac: whether user-level hooks run in a local project thread; whether each thread has its own working tree or branch (the ledger keeps one workstream per branch); whether the coordinator's own chat calls `resume` automatically. To check, on the Mac, about ten minutes: in a repository where `hypher doctor` is all green, start a project with two small tasks; in each thread look for the handoff in its first reply; then run `hypher status` and see whether a checkpoint from each thread is listed | no |

A tool moves to "yes" only with its name, version, date, and what was tried. Copy that names another tool waits for that row.

Not supported on any door (November 6, 2026): Windows, because the hook shim is POSIX `sh` and the credential store is the macOS Keychain or libsecret; and shared projects, because every table is scoped to one user, so a teammate's agent cannot read your note.
