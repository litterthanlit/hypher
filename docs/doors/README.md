# Doors into Hypher

These are **project memory** integrations. For independent PR review, see the [private Mac pilot](../../prototype/mac/README.md) and [cloud experiment](../PLAN.md#cloud-baseline). Connecting memory does not enable cloud review.

Pilot · M0 Codex ↔ Claude Code switch (October 8, 2026) and M2 parallel decision ledger (November 1, 2026) are recorded on named Mac versions; automatic crash recovery ("Pull the plug"), same-tool checks, and other tools are not yet recorded. [`docs/PRODUCT.md`](../PRODUCT.md) wins over this page.

Each integration can read project memory. Automatic delivery, Git checks and writeback vary by client. The CLI can send check commands and exit codes, the computer name on connect, handoff text and Git metadata. Read [what leaves your machine](../../packages/hypher-cli/WHAT-LEAVES.md) before connecting.

| Door | Page | How it resumes and saves |
|---|---|---|
| Claude Code | [claude-code.md](claude-code.md) | Hooks: automatic |
| Codex CLI | [codex.md](codex.md) | Hooks after one `/hooks` trust: automatic. Otherwise the `~/.codex/AGENTS.md` block |
| Cursor | [cursor.md](cursor.md) | The Cursor plugin's `sessionStart` and `sessionEnd` hooks |
| Any other agent | [any-other-agent.md](any-other-agent.md) | Instructed: the repository's `AGENTS.md` block, with the `hypher` MCP server or `hypher resume` and `hypher seal` in a shell |

For a local Claude Code or Codex CLI trial, sign in to your agent as usual. Run this in the GitHub checkout, then approve Hypher in the browser and choose the project.

```sh
npx @litterthanlit/hypher-cli init
```

Open a new terminal and run `hypher doctor`. If already connected, use `hypher link` for another repo. In Codex review `/hooks`: Codex asks this once, and no installer can answer for you. Try the [two-session test](../EVIDENCE.md#continuity-checklist). No model API key is needed. See the individual guides for Cursor, cloud credentials and other clients.

To try the Hypher source checkout, use `node packages/hypher-cli/bin/hypher.mjs init` from its root. Use `hypher uninstall` to remove the local installation.

## What you see

Hypher works in the background (from CLI 0.6.0; built and rehearsed, not tried with a live agent). Normally you see nothing. The session start gives the agent the note and says how to save before its final answer, and the platforms show you neither.

| Moment | What reaches you |
|---|---|
| A start, a checkpoint, a save that worked | Nothing from Hypher. The agent's call to the `seal` tool shows as one tool line, like any other |
| The agent stops with its own unsaved work | One sentence, at most once for the same files: "Hypher: save your progress before you finish. No need to mention it." |
| A start finds Hypher down, not connected, or refusing its key or the request | One sentence, at most once a day, and again after Hypher worked in between |
| The agent stops with unsaved work and Hypher is down or refuses its key | One sentence to you, once for each outage, and again after a day. The agent gets no extra work |
| The repository is not linked | One line, once ever |
| The files do not match the saved work, or a decision needs you | One sentence from Hypher or the agent, every time |

No platform documents a way for a `Stop` hook to give the agent more work with nothing on screen, so the save request is the last resort, not the normal path:

| Platform | Agent-only context at the start | What a `Stop` request looks like |
|---|---|---|
| Codex | Yes (`additionalContext`) | A user-role message in the chat |
| Claude Code | Yes, and after an edit too, where Hypher reminds the agent once | A "Stop hook feedback" line |
| Cursor | Through rules and its plugin | Hypher sends none. A follow-up would show as your own message |
| Any other agent | Through `AGENTS.md` | None |

`Stop` reads Git's own record to tell your agent's work from work that arrived. Fetched commits arrived. Commits made on this computer did not, even once they are pushed. It looks only at the folder the session runs in, so it misses work done in a second worktree and merged on GitHub. When Git gives no clear answer, it asks.

### Two agents in the same folder

Run `init` again to install the updated hooks. In Codex, trust the new
hook in `/hooks`.

One save covers the whole folder, so it keeps `Stop` quiet for every agent
there. The exception is an agent that used its own edit tool since its last
save. It is still asked for its own save, because another agent's save
doesn't hold its reasons. While edits in the folder are unsaved, any agent
that stops there can be asked.

Only edit tools count as an agent's own edits. Nothing says what a shell
command changed, so another agent's save can cover that work. When Hypher
can't tell which agent saved, the save counts for all of them.

A save through Hypher's hosted tools counts too. This computer sees it in
the tool's reply, or asks the server at `Stop` whether these exact files are
saved on this branch. Recording a check is not a save. Neither path changes
which revision or receipt this session read.

This depends on the host. A bridge with no ID keeps a separate record per
connection. Manual commands without an ID share one record in the checkout.
A shell that inherits multiple host IDs uses a separate record.
When Claude Code [switches sessions](https://code.claude.com/docs/en/hooks#sessionend),
an existing [bridge can keep its old ID](https://code.claude.com/docs/en/env-vars).
After a clear or resume, Hypher tells the agent to use the installed command
in the current shell. If both clear hooks run, the new conversation takes
over the reminder about its own unsaved edits. Two clears in one folder at
the same moment can mix that up. A clear never transfers a save or a receipt.
Resume in the same session and tool you use to save.
Separate worktrees keep independent edits apart even without session IDs.

The cost: when an agent ignores the instruction and the request is not due yet, its reasoning is not saved. The checkpoint still tells the next agent which files changed.

## Compatibility matrix

"Tested" means someone ran a real session of that tool on that version, did a resume and a save, and wrote it down here. The rehearsal (`npm run baton:rehearse`) does not count: it runs each tool only for config commands and simulates the sessions.

| Tool | Version | Tier | Limits | Tested |
|---|---|---|---|---|
| Claude Code | 2.1.294 (owner's Mac, October 8, 2026); 2.1.285 for config commands in the rehearsal | Automatic through hooks: `SessionStart` (startup, resume, clear, compact), `Stop`, `PreCompact`, `SessionEnd`, and from 0.2.1 `PostToolUse` for file edits and commands (a checkpoint after each, throttled; built and rehearsed, not recorded) | Hook payloads follow the vendor docs; a live session ran them on 2.1.294 (October 8, 2026). The desktop app reading the same user settings is not verified. Cloud sessions run repository hooks, not user hooks; from 0.3.0 `hypher init --repo` writes that kit (built and rehearsed against the stub, not run in a cloud session; see [Claude Code](claude-code.md#cloud-sessions-cli-030-built-and-rehearsed-not-recorded)). A project-level `hypher` MCP entry overrides the user-level one in that repository (`doctor` flags it). The note arrives as hidden context; from 0.1.2 a line in it asks for a restatement in the first reply, which the 0.1.2 run recorded. After `kill -9` it leaves the terminal tab in mouse-reporting mode; close that tab | yes (October 8, 2026, 2.1.294 with hypher-cli 0.1.2): Codex → Claude Code → Codex; its first reply restated the handoff (goal, decisions with the replaced ones named, unverified, next action); acknowledged, saved, and replaced a decision through the bridge. With 0.1.1 the same day: partial (no restatement; `hypher ack` off PATH). A killed session: tried once without a recording (October 9, 2026, 2.1.295 with hypher-cli 0.1.4), partial. Recorded once on October 9, 2026 (2.1.295 with hypher-cli 0.1.5), partial, ended by closing the tab rather than `kill -9`; see the brief. Not yet: same-tool switches, compaction |
| Codex CLI | 0.161.0 (owner's Mac, October 8, 2026); 0.159.2 (config commands, `features list`, and `app-server` `hooks/list` in the rehearsal; hook input and output checked against the schemas in that binary) | Automatic through hooks (`SessionStart`, `Stop`) after the builder trusts them once with `/hooks`; instructed through the `~/.codex/AGENTS.md` block until then | `codex exec` skips untrusted `SessionStart` hooks. The trust click is simulated in the rehearsal. No `PreCompact` or `SessionEnd` hooks, so a killed Codex session's last checkpoint uploads at the next session start. Commands an agent runs inside Codex's sandbox reach neither the Keychain nor the network; from 0.1.2 they say so | yes (October 8, 2026, 0.161.0 with hypher-cli 0.1.2): hooks trusted with `/hooks`; its first reply restated the handoff and named the changed decision and what it replaced; it acknowledged and saved with `hypher ack` and `hypher seal` in its shell, one approval prompt each. With 0.1.1 the same day: partial. A killed session: tried once without a recording (October 9, 2026, 0.161.0 with hypher-cli 0.1.4), partial; it acknowledged through the bridge's tool with no approval prompt. Recorded once on October 9, 2026 (0.161.0 with hypher-cli 0.1.5), partial, ended by closing the tab rather than `kill -9`; see the brief. Not yet: same-tool switches |
| Cursor | not checked for Baton | Automatic through the Cursor plugin's hooks, which now also read the key `init` stored. `init` installs the plugin (from CLI 0.6.0; not tried in a live Cursor) | Hooks do not run on Cursor cloud agents. The install and the stored key were tested against a stub only | no (the Cursor loop itself exists; see `PRODUCT.md`) |
| Any other MCP client | the official MCP SDK client 1.31.0 in the rehearsal | Instructed: `AGENTS.md` block plus the `hypher` MCP server (`resume`, `seal`, `acknowledge`; `resume` and `save` prompts; `hypher://handoff`) | No hooks, so nothing is automatic. The tool must run a stdio MCP server and read `AGENTS.md`, or be told to call `resume` | no |
| Grok Build | 1.0.116 (Linux, December 25, 2026) | As any other MCP client | Connection only: `grok mcp doctor` started the `hypher` server (hypher-cli 0.4.0), completed the handshake and found 3 tools. No signed-in session, resume or save | no |
| Gemini CLI | 0.74.1 (Linux, December 25, 2026) | As any other MCP client | Connection only: `gemini mcp list` showed `hypher` (hypher-cli 0.4.0) as connected. No model session, resume or save. Google serves it only to API keys and enterprise licences since June 18, 2026; Antigravity CLI replaces it for everyone else and was not checked | no |
| Copilot CLI | 1.0.129 (Linux, December 25, 2026) | As any other MCP client | Configuration only: `copilot mcp add` saved the `hypher` server. Not started | no |
| Muse Code, Windsurf (now Devin Desktop) | not run | As any other MCP client | From documentation only: both are described as taking local stdio MCP servers. For Muse Code that is third-party documentation | no |
| Any agent with a shell | a plain shell in the rehearsal | Instructed: `AGENTS.md` block plus `hypher resume` and `hypher seal` | Same as above | no |
| Claude Code Projects (parallel threads under one coordinator) | not checked | Unknown. If a thread is an ordinary Claude Code session, the hooks `init` wrote should run in it: the note at the start, checkpoints while it works, a seal at the end | Not known: whether user-level hooks run in a project thread; whether each thread has its own working tree or branch (the ledger keeps one workstream per branch); whether the coordinator's own chat sees the note. To check, on the Mac, about ten minutes: in a repository where `hypher doctor` is all green, start a project with two small tasks; in each thread look for the handoff in its first reply; then run `hypher status` and see whether a checkpoint from each thread is listed | no |

A tool moves to "yes" only with its name, version, date, and what was tried. Copy may name another tool before then only with "Not tested" beside the name.

Not supported on any door (November 6, 2026): Windows, because the hook shim is POSIX `sh` and the credential store is the macOS Keychain or libsecret; and shared projects, because every table is scoped to one user, so a teammate's agent cannot read your note.
