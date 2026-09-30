# Doors into Hypher

Pilot · not yet recorded. [`docs/PRODUCT.md`](../PRODUCT.md) wins over this page. Nothing here says Baton works: the Mac recording decides that.

A door is a way into the note, not a sync of the repository. Every door gets the same note and the same truth check against the working tree. Only hashes, file names, repository and commit identity, and agent-written handoff text leave the machine.

| Door | Page | How it resumes and saves |
|---|---|---|
| Claude Code | [claude-code.md](claude-code.md) | Hooks: automatic |
| Codex CLI | [codex.md](codex.md) | Hooks after one `/hooks` trust: automatic. Otherwise the `~/.codex/AGENTS.md` block |
| Cursor | [cursor.md](cursor.md) | The Cursor plugin's `sessionStart` and `sessionEnd` hooks |
| Any other agent | [any-other-agent.md](any-other-agent.md) | Instructed: the repository's `AGENTS.md` block, with the `hypher` MCP server or `hypher resume` and `hypher seal` in a shell |

Setup for all of them: one command in a git repository, then Approve once in the browser.

```sh
npx @hypher/cli init        # not on npm yet: a human step (see the brief)
```

Until it is published, run it from a checkout: `node packages/hypher-cli/bin/hypher.mjs init`. `hypher doctor` checks every piece; `hypher uninstall` puts the machine back.

## Compatibility matrix

"Tested" means someone ran a real session of that tool on that version, did a resume and a save, and wrote it down here. The rehearsal (`npm run baton:rehearse`) does not count: it runs each tool only for config commands and simulates the sessions.

| Tool | Version | Tier | Limits | Tested |
|---|---|---|---|---|
| Claude Code | 2.1.285 (config commands in the rehearsal) | Automatic through hooks: `SessionStart` (startup, resume, clear, compact), `Stop`, `PreCompact`, `SessionEnd` | Hook payloads follow the vendor docs; no live session has run them. The desktop app reading the same user settings is not verified. Cloud sessions run repository hooks, not user hooks. A project-level `hypher` MCP entry overrides the user-level one in that repository (`doctor` flags it) | no |
| Codex CLI | 0.159.2 (config commands, `features list`, and `app-server` `hooks/list` in the rehearsal; hook input and output checked against the schemas in that binary) | Automatic through hooks (`SessionStart`, `Stop`) after the builder trusts them once with `/hooks`; instructed through the `~/.codex/AGENTS.md` block until then | `codex exec` skips untrusted `SessionStart` hooks. The trust click is simulated in the rehearsal. No `PreCompact` or `SessionEnd` hooks, so a killed Codex session's last checkpoint uploads at the next session start | no |
| Cursor | not checked for Baton | Automatic through the Cursor plugin's hooks, which now also read the key `init` stored | Hooks do not run on Cursor cloud agents. The stored key was unit-tested only | no (the Cursor loop itself exists; see `PRODUCT.md`) |
| Any other MCP client | the official MCP SDK client 1.31.0 in the rehearsal | Instructed: `AGENTS.md` block plus the `hypher` MCP server (`resume`, `seal`, `acknowledge`; `resume` and `save` prompts; `hypher://handoff`) | No hooks, so nothing is automatic. The tool must run a stdio MCP server and read `AGENTS.md`, or be told to call `resume` | no |
| Any agent with a shell | a plain shell in the rehearsal | Instructed: `AGENTS.md` block plus `hypher resume` and `hypher seal` | Same as above | no |

A tool moves to "yes" only with its name, version, date, and what was tried. Copy that names another tool waits for that row.
