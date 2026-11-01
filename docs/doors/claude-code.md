# Claude Code door

Pilot · not yet recorded. See the [matrix](README.md#compatibility-matrix).

## Two ways in

| | Sign-in only (M0a) | With the installer |
|---|---|---|
| Setup | `claude mcp add --transport http --scope user hypher https://www.hypher.app/api/mcp && claude mcp login hypher` | `npx @litterthanlit/hypher-cli init` in a git repository, then Approve in the browser |
| Resume | Ask: "resume from Hypher" | Automatic at every session start, after `/clear`, and after compaction |
| Save | Ask: "save to Hypher" | Checkpoints at session start, after file edits and commands, and at every turn end (see below); asked once for decisions and the next action when the tree changed |

The installer keeps the sign-in entry when it finds one and never adds a second `hypher` server. Without one, it adds the local bridge (`~/.hypher/bin/hypher mcp`).

## What `init` changes

- `~/.claude/settings.json`: five hooks, after the builder's own: `SessionStart` (matcher `startup|resume|clear|compact`), `Stop`, `PreCompact`, `SessionEnd`, and, from CLI 0.2.1, `PostToolUse` as two entries (matcher `Edit|Write|MultiEdit|NotebookEdit`, and matcher `Bash`, each with a 5-second timeout). Each runs `~/.hypher/bin/hypher hook claude-code <Event>` with a short timeout. A computer set up with 0.2.0 has the first four; run `npx @litterthanlit/hypher-cli@latest init` again to add `PostToolUse` (a run after that says "Already set up").
- `~/.claude.json` (or `$CLAUDE_CONFIG_DIR/.claude.json`): the bridge, through `claude mcp add --scope user`, only when there is no `hypher` entry.
- The repository's `AGENTS.md`: the marked Hypher block. Claude Code reads `CLAUDE.md`, not `AGENTS.md`, unless `CLAUDE.md` imports it; its hooks do the work either way.

## What happens in a session

1. `SessionStart` uploads any checkpoint a killed session left, loads the handoff, checks it against the working tree, prepares a receipt, and injects the note as `additionalContext` (under 10,000 characters). It never acknowledges; the note asks the agent to run `hypher ack`. From 0.2.1 it then queues a checkpoint of its own (below).
2. `Stop` records a checkpoint (tree hash, branch, commit, changed file names). When the tree changed since the last seal and Hypher has not asked in 15 minutes, it blocks once and asks for `hypher seal --decision "…" --why "…" --next "…"`, or the `seal` tool. It never blocks twice in a row.
3. `PreCompact` and `SessionEnd` record a checkpoint and upload the outbox.

### When checkpoints are written (CLI 0.2.1; built and rehearsed, not recorded)

A checkpoint holds repository and commit identity, the branch, the working-tree hash, the names of changed files, the source, the event, and the time. Never file contents, diffs, or transcripts.

| When | Event | How often |
|---|---|---|
| A session starts | `SessionStart` | Once, after the note is read, so the note never names its own checkpoint. An older checkpoint never replaces a newer one on the server |
| A file is edited (`Edit`, `Write`, `MultiEdit`, `NotebookEdit`) | `PostToolUse` | At most once every 10 seconds |
| A command runs (`Bash`) | `PostToolUse` | At most once every 60 seconds, counted apart from edits |
| A turn ends, before compaction, at exit | `Stop`, `PreCompact`, `SessionEnd` | Each time, as before |

- **Why.** `kill -9` runs no `Stop` and no `SessionEnd`. Before 0.2.1 a session killed in its first turn left nothing of that turn; now the newest checkpoint is about 10 seconds behind the last edit and 60 behind the last command. The gap that stays: more than 5 minutes after the last tool call (an approval prompt, a long model turn, one long command), the checkpoint is accurate but old.
- **Where they go.** A checkpoint is queued in `~/.hypher/state/outbox`, one per repository and branch, and uploaded when the next session starts in that repository on this computer, or at a turn end once the oldest has waited 5 minutes. The `PostToolUse` hook never calls the network. `hypher status` prints the newest checkpoint for this worktree: its event, the clock time (local and UTC), its age, and whether it is still queued here or uploaded.
- **Privacy.** The `PostToolUse` payload carries the tool's input, which can be a whole file. The hook reads only `cwd` and the tool's name from it, and the body stays what the server's checkpoint check allows (identity, tree hash, file names, source, event, time). A secret-looking string and file contents placed in `tool_input` are tested to appear in no outbox file, no log line, and no request.
- **Cost.** A call inside its window answers from one small file keyed by the working directory, with no call to the repository tooling; the rehearsal asserts under 250 ms throttled and under 1 second when recording, and the installed timeout is 5 seconds.
- **Codex is unchanged in M3.** Its hooks stay `SessionStart` and `Stop`; it gets no `PostToolUse` hook and queues no `SessionStart` checkpoint. Codex parity is M4.

### When the project's decision ledger is on (CLI 0.2.0; built and rehearsed, not recorded)

For a project whose ledger the owner switched to `on`, the server sends the note as a field of `prepare_handoff`, and the `SessionStart` hook shows it with the CLI's four changes: your own truth-check line in place of the server's, a tools line that names `seal` (not `record_ops`), the last checkpoint before `Next:`, and the acknowledge hint on it. Decisions and constraints then have IDs (`d-3`, `c-2`), a new branch is shown the most recently active workstream, labeled, and the start asks Hypher for nothing extra. The `Stop` request names IDs only in such a project: `--replaces d-3` replaces a decision, and what you list is added to the ledger and never replaces it (a task listed under `completed` is closed). `hypher resume --full` lists every item, dispute, and workstream. Two sessions on two branches of one repository keep separate next actions; a decision both change is shown as disputed, and the session is told to ask you. Projects that are not `on` are as they were in 0.1.8.

In a repository no human linked, the hooks upload nothing and inject one line pointing at `hypher link`. If Hypher is down, or the network answers in its place (a proxy's `403 Host not in allowlist` in plain text, an HTML page, an empty body), the session starts with one line: "Hypher unavailable; starting without it. Run `hypher doctor`." Queued checkpoints stay queued and upload at a later start. From the next CLI release (0.2.1) the hook also shows that line, and the "not connected" and "not linked" lines, to you as a `systemMessage`, not only to the model; installed CLIs keep showing it to the model alone until you run `npx @litterthanlit/hypher-cli@latest init`. `hypher doctor` names the host and what came back (status and content type, never a body).

## Check and undo

`hypher doctor` lists the hooks (and names any missing, `PostToolUse` included), which `hypher` entry Claude Code uses, and flags a project-level entry that overrides it. `hypher uninstall` removes exactly the hooks and entry `init` added, `PostToolUse` included, and keeps later edits and the builder's own hooks, even their own `PostToolUse` ones.
