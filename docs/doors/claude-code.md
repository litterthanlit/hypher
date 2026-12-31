# Claude Code door

Pilot · M0 switch (October 8, 2026, Claude Code 2.1.294) and M2 parallel ledger (November 1, 2026, 2.1.316) recorded; automatic Pull the plug, same-tool checks, and cloud sessions not yet recorded. See the [matrix](README.md#compatibility-matrix).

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
2. `Stop` records a checkpoint (tree hash, branch, commit, changed file names) and normally says nothing. When this session changed something and nobody saved why, it asks the agent once, in one short sentence ([what you see](README.md#what-you-see)). Work that arrived from someone else, such as a pull, a merge of a fetched branch, or a branch switch, is not this session's work. Neither is committing or rebasing what was already saved. It never asks twice in a row, twice about the same files, or within 15 minutes of the last time, and it asks nothing of the agent when Hypher cannot be reached or refuses the key: it tells you, once for each outage (built after 0.5.0, not released).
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
- **Where they go.** A checkpoint is queued in `~/.hypher/state/outbox`, one per repository and branch, and uploaded when the next session starts in that repository on this computer, or at a turn end once the oldest has waited 5 minutes. On a laptop the `PostToolUse` hook uploads nothing (in a cloud session it does; see Cloud sessions below). `hypher status` prints the newest checkpoint for this worktree: its event, the clock time (local and UTC), its age, and whether it is still queued here or uploaded.
- **Privacy.** The `PostToolUse` payload carries the tool's input, which can be a whole file. The hook reads only `cwd`, the tool's name and the session's ID from it (this hook sends the ID nowhere), and the body stays what the server's checkpoint check allows (identity, tree hash, file names, source, event, time). A secret-looking string and file contents placed in `tool_input` are tested to appear in no outbox file, no log line, and no request.
- **Cost.** A call inside its window answers from one small file keyed by the working directory, with no call to the repository tooling; the rehearsal asserts under 250 ms throttled and under 1 second when recording, and the installed timeout is 5 seconds.
- **Other agents (experiment, built, not released).** After a file changed, the same hook asks Hypher at most once a minute who else is at work. It sends the repository, the branch, and the agent's name. It speaks only if another agent was seen on this branch since the session started, or if someone changed the same file on another branch in the last 2 hours. It informs and never blocks. If Hypher does not answer in 1.5 seconds it stays silent and asks again after 5 minutes.
- **Codex is unchanged in M3.** Its hooks stay `SessionStart` and `Stop`; it gets no `PostToolUse` hook and queues no `SessionStart` checkpoint. Codex parity is M4.

### When the project's decision ledger is on (CLI 0.2.0; built and rehearsed, not recorded)

For a project whose ledger the owner switched to `on`, the server sends the note as a field of `prepare_handoff`, and the `SessionStart` hook shows it with the CLI's four changes: your own truth-check line in place of the server's, a tools line that names `seal` (not `record_ops`), the last checkpoint before `Next:`, and the acknowledge hint on it. Decisions and constraints then have IDs (`d-3`, `c-2`), a new branch is shown the most recently active workstream, labeled, and the start asks Hypher for nothing extra. The `seal` tool takes those IDs: `replaces: d-3` replaces a decision, and what you list is added to the ledger and never replaces it (a task listed under `completed` is closed). `hypher resume --full` lists every item, dispute, and workstream. Two sessions on two branches of one repository keep separate next actions; a decision both change is shown as disputed, and the session is told to ask you. Projects that are not `on` are as they were in 0.1.8.

A repository a person linked in Hypher is found at the first session start on each connected computer, with no click there (built after 0.5.0, not released). In a repository no human linked, the hooks send nothing about it (the lookup carries no repository name) and inject one line pointing at `hypher link`. If Hypher is down, or the network answers in its place (a proxy's `403 Host not in allowlist` in plain text, an HTML page, an empty body), the session starts with one line: "Hypher unavailable; starting without it. Run `hypher doctor`." Queued checkpoints stay queued and upload at a later start. From the next CLI release (0.2.1) the hook also tells you, not only the model (after 0.5.0: in plain words, a failure once a day and an unlinked repository once ever; not released); installed CLIs keep showing it to the model alone until you run `npx @litterthanlit/hypher-cli@latest init`. `hypher doctor` names the host and what came back (status and content type, never a body).

## Cloud sessions (CLI 0.3.0; built and rehearsed, not recorded)

A Claude Code cloud session runs the repository's `.claude/settings.json` hooks, not the ones in your `~/.claude/settings.json`, and starts in a fresh container with no `hypher`, no link from the repository to a project, and a disk that dies with the session. `hypher init --repo`, run by a person on their laptop inside the repository, writes the kit that fixes those three. It never commits or pushes; it prints the `git add` line and what to put in the cloud environment.

| File | What `init --repo` puts in it |
|---|---|
| `.claude/settings.json` | The same hook events as the laptop (`SessionStart`, `Stop`, `PreCompact`, `SessionEnd`, and `PostToolUse` as its two entries), each running `.claude/hooks/hypher.sh <Event>`, merged after any hooks and settings already there (the file's indentation is kept). The script's path in the command is what marks an entry as Hypher's. `SessionStart` has a 120-second timeout, for a first-run install; the others keep the laptop's (10, 15, 15, and 5 seconds) |
| `.claude/hooks/hypher.sh` | About twenty lines of POSIX `sh`, executable. It exits at once, silently, unless `CLAUDE_CODE_REMOTE=true`, so a laptop that has the user-level hooks as well never fires twice. If `hypher` is missing it runs `npm install -g @litterthanlit/hypher-cli@<version>`, the exact version of the CLI that ran `init --repo`, never `latest`, with npm's output discarded. With no `HYPHER_API_KEY` it prints one line naming that variable at `SessionStart` and does nothing else. Otherwise it runs `hypher hook claude-code <Event>` with the payload on stdin. It never prints the key |
| `AGENTS.md` | The marked block `init` writes today |

It does not write `.mcp.json`: a project-level `hypher` entry overrides the user's own, and a container has no browser for the sign-in. The agent in a cloud session therefore reaches Hypher through the hooks and the shell command `hypher`.

**What you do.** Commit the three files. A committed hook runs a script at session start for anyone who clones the repository, so Claude Code asks them to trust it; this pilot is meant for the owner's own repository (`hypher-demo`), not for repositories with other contributors. In the cloud environment for the repository add one variable, `HYPHER_API_KEY`, with a Hypher API key from Settings → API keys, named for that environment and revoked when you are done (a key reaches the whole account until project-scoped keys exist). The environment's network policy must let `npm` reach the registry and `www.hypher.app`. A person must have linked the repository to a project. From the release after 0.5.0 (built, not released), `init --repo` runs `hypher link` at the end when you are in a terminal on a connected computer, so that yes needs no separate trip to Settings → Integrations. The key is the one thing to paste: Claude's documentation describes only its web page for adding an environment variable.

**What changes in the CLI when `CLAUDE_CODE_REMOTE=true` and the key comes from `HYPHER_API_KEY`.** Nothing else changes, and a laptop is as it was.

- **Linked without a click.** With no link in the container, the CLI asks for the account's projects (`list_projects`), matches this repository in the container, and keeps the answer in the container's `~/.hypher`. A repository nobody linked uploads nothing, and the session start says so in one line; Hypher never makes a project. A later session start asks again; the other hooks do not ask for every edit.
- **Uploaded as it goes.** Each checkpoint is queued and then uploaded, at most once a minute per repository and branch. A checkpoint that has to wait stays queued, and a newer one replaces it, so the newest is the one that goes. `Stop`, `PreCompact`, and `SessionEnd` always try to upload. The `SessionStart` checkpoint uses the minute too, so an edit in the first minute is uploaded by the next hook after it ends. What leaves the container is the same body as on a laptop (identity, tree hash, file names, source, event, time); never code, diffs, or transcripts.
- **Saving goes through the shell.** The session start tells the agent to run `hypher seal ...` in the shell, because a container has no signed-in MCP entry. On a laptop it names the `seal` tool first.

`hypher doctor` inside a repository says whether the kit is present and which version its script pins (a mismatch with the running CLI is a warning, a missing hook or a script that is not executable is a problem). `hypher uninstall --repo` removes only the kit: the tagged hooks, the script, and the `AGENTS.md` block, giving back the files exactly as they were when Hypher recorded them (the record is in the repository's `.git`, never committed) and deleting a file only if Hypher created it and nothing else is left. In a clone with no record it removes Hypher's entries and deletes nothing. Plain `hypher uninstall` is unchanged. To move the pin, run `npx @litterthanlit/hypher-cli@latest init --repo` and commit the result; a cloud container installs the pinned version on its first start, never a newer one. After updating the CLI, rerun `init --repo` and commit the new pin. From the release after 0.5.0 (built, not released), a plain `init` run inside the repository moves an older pin too. It never adds a kit, never moves a newer pin back, and leaves a script you may have edited alone, with a line that says so.

**CLI 0.3.1 (built and rehearsed, not recorded).** A cloud session start waits up to 10 seconds a request and asks the whole start once more after about a second if Hypher is unavailable (a laptop: 2.5 seconds, no retry), because the owner's first live cloud check (November 2, 2026) got "Hypher unavailable" on a fresh container's first start; the cause is not proven. Every start records its outcome on the computer, and `hypher status` prints it as `Last session start: …`. In the cloud with the kit present, `hypher doctor` shows the user-level install and hooks as `–` (not needed), and `hypher status` names the kit as the install. Requires re-running `init --repo` to move the pin.

**CLI 0.3.2 (built and rehearsed, not recorded).** The kit's script checks `hypher --version` and installs its exact pin when the installed CLI is missing or any other version (seen live: a reused cloud container kept 0.3.0 after the pin moved to 0.3.1). In the cloud, `hypher doctor` fails the Repo kit line when the running CLI differs from the pin. Requires re-running `init --repo` to get the new script.

Not recorded: no live cloud session has run the kit. The rehearsal (`cloud-kit`) runs the script, the hooks as the repository configures them, and the CLI from `npm pack` against the stub, with the npm install faked.

## Check and undo

`hypher doctor` lists the hooks (and names any missing, `PostToolUse` included), which `hypher` entry Claude Code uses, and flags a project-level entry that overrides it. `hypher uninstall` removes exactly the hooks and entry `init` added, `PostToolUse` included, and keeps later edits and the builder's own hooks, even their own `PostToolUse` ones.
