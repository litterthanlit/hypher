# M3 design: the flight recorder on Claude Code

November 1, 2026 · **Approved by the owner, November 1, 2026: all five answers as recommended.** · [Baton plan](Baton-Implementation-Plan.md) · [Just-works brief](Baton-Just-Works-Goal.md) · [M2 design](M2-Decision-Ledger-Design.md) · [Mac proof script](../doors/mac-proof-script.md)

**Status, November 6, 2026: live, slices 1 to 5c built, slice 6 open.** The sentence below was true when the page was written; section G records what each slice reached. Intent capture and hook-captured evidence are not in this design and are M3b in `PLAN.md`. **November 12, 2026:** slice 6 now waits for M3b's intent capture and comes after the thin harness (owner decision; `PLAN.md`, "Review of November 12, 2026"). The recording's pass bar gains one line: the new session names the open tasks from the checkpoint, so section I, question 4 no longer describes the bar. **November 14, 2026:** slice 6 no longer needs a video. M3 closes on a harness run plus one owner run of the script in section H, with the saved session transcript and the `hypher status` output as evidence (`PLAN.md`, decision 6). The video of Pull the plug is made once, at M4.

[`docs/PRODUCT.md`](../PRODUCT.md) and [`docs/PLAN.md`](../PLAN.md) win. Nothing here is built, deployed, recorded, or proven. No product code was written for this page. Code was read at `4684683`. One probe (section C) used a scratch script that is not committed. I did not run Claude Code, so what I say about its hook events comes from its documented behavior and must be confirmed on the recorded version.

## A. In plain words

1. Most of M3 exists: hooks, a local outbox, checkpoints, an unavailable notice, an installer. Pull the plug has never passed, and two gaps would fail it even on a clean run.
2. A checkpoint is written only at turn end, compaction, or exit. `kill -9` runs none of those, so a session killed in its first turn leaves no checkpoint of its own work.
3. A network block is treated as "Hypher said no": the queued checkpoint is thrown away, and the next session says "could not load the handoff", not "Hypher unavailable".
4. `hypher init --repo` does not exist, and a fresh cloud container has no link from repository to project.
5. The fix is small: a checkpoint after each edit (at most every 10 seconds) and at session start, keep blocked checkpoints, and a committed kit for cloud sessions. No daemon, and nothing new leaves the machine.

## B. What the recorded attempts showed

From the brief's "Pull the plug trial (0.1.4)" and "first recording (0.1.5)".

| Finding | Where | Handled now? |
|---|---|---|
| The "kill" was Terminal's Terminate, so `SessionEnd` ran and uploaded a checkpoint. It was not `kill -9` | Recording, steps 2, 4 | Not a code problem; the script now says not to close the tab. Unrecorded |
| In the 0.1.4 trial the two real `kill -9`s passed, but one came after the turn ended and one before any save. The destination found the unsaved edits by reading the diff: "Hypher did not carry them" | Trial, steps 2, 4, 5 | No. No run has shown a mid-turn `kill -9` producing a checkpoint (D) |
| The newest checkpoint at the start was 34 minutes old, from the earlier session's `SessionEnd` | Recording, step 1 | No. A session killed in its first turn has no checkpoint of its own (D) |
| The destination carried MIT over unsaved Apache edits it never opened | Recording, step 3 | 0.1.6 asks the agent to read the changed files first. Unit-tested, not recorded |
| Claude Code skipped the restatement; Codex named no checkpoint age | Recording, steps 3, 5 | Not fixed. The note always prints an age (`handoffNote.ts:140`), so this is agent behavior |
| The eight-decision cap dropped a decision | Recording, step 1 | Fixed by M2 in mode `on` (recorded November 1, 2026) |

## C. Inventory

| M3 item | State | Evidence |
|---|---|---|
| Bridge | Exists | `src/commands/mcp.mjs` |
| Outbox | Partial | Durable files, one checkpoint per repository and branch (`outbox.mjs:39-52`). Uploads only at a `Stop` once the oldest is 5 minutes old (`:14`, `hooks/index.mjs:87`), and forced at resume (`session.mjs:92`). A 4xx other than 401 and 429 deletes the item (`outbox.mjs:82-87`) |
| Claude Code hooks | Partial | `SessionStart`, `Stop`, `PreCompact`, `SessionEnd` (`claude.mjs:200-205`); none fires during a turn. User settings, not a plugin |
| `SessionStart` sources | Exists | Matcher `startup\|resume\|clear\|compact`; the rehearsal runs all four. The handler ignores `source` (`hooks/index.mjs:70-80`), so every resume, `compact` included, moves the seal baseline to the current tree (`session.mjs:161-173`) and earlier unsealed edits never trigger a seal request. Compaction round trip: unrecorded |
| Seal on stop | Exists | At most every 15 minutes, only if the tree changed (`hooks/index.mjs:82-107`) |
| Checkpoint writers | Partial | `Stop`, `PreCompact`, `SessionEnd` (`:132-134`); none at `SessionStart`, though the server allows it (`handoffCheckpoint.ts:12`) |
| Unavailable notice | Partial | A throw, 5xx, or timeout gives the one-line notice (`hook.mjs:289`, `session.mjs:93,102`), shown only to the model. A proxy 403 does not |
| `init --repo` | Missing | No flag in `cli.mjs:21-45`; the brief lists it as not done (`Baton-Just-Works-Goal.md:281`) |
| Server | Exists | Latest checkpoint per project and branch; 240 requests an hour per key (`handoffCheckpoints.ts:14,36-50`) |
| Rehearsal `kill-9` | Weak | `checks.mjs:223-247` runs a `Stop`, then skips `SessionEnd`: it never kills before a `Stop` and does not bound the age. `runClaudeHooks` matches against `source` only (`lib.mjs:274`), so tool matchers cannot be rehearsed |

**The probe.** A local server answering every request `403 Host not in allowlist` in plain text, the CLI at this commit, one queued checkpoint. `flushOutbox` returned `{ sent: 0, dropped: 1, remaining: 0, unavailable: false }`: the checkpoint was deleted. `prepare_handoff` returned an empty answer, which `resumeHere` reports as "could not load the handoff", not unavailable (`session.mjs:114-125`). The Baton plan records a cloud session's egress proxy returning exactly this 403.

## D. The five-minute question

A turn can run for many minutes with no `Stop`, and `SessionEnd` does not run on `kill -9`, so the newest checkpoint can be as old as the last turn or the last session.

**Recommendation, hooks only:**

| Trigger | Hook event | Rule |
|---|---|---|
| Session begins | `SessionStart`, after the note is read | One checkpoint (event `SessionStart`), recorded after the read so the note never names itself, and never replacing a newer checkpoint on the server |
| A file changes | `PostToolUse`, matcher `Edit\|Write\|MultiEdit\|NotebookEdit` | One checkpoint, at least 10 seconds apart |
| A command ran | `PostToolUse`, matcher `Bash` | At least 60 seconds apart |
| Turn, compaction, exit | `Stop`, `PreCompact`, `SessionEnd` | As today |

- **Cost.** The throttle reads one small file keyed by the working directory, with no git call. Budgets, asserted in the rehearsal: under 250 ms throttled, under 1 second recording, 5-second timeout. The tree hash already rehashes only changed files (`hypher-git.mjs:137-181`).
- **Upload.** Unchanged on a laptop: the durable outbox is read by the next session on that machine (`session.mjs:92`). A container's disk dies with it, so the cloud kit (E) uploads each checkpoint, at most once a minute.
- **The bound.** At the kill, the newest checkpoint is about 10 seconds behind the last edit and 60 behind the last command. The blind spot is more than 5 minutes after the last tool call (an approval prompt, a long model turn, one long command): the tree is nearly unchanged, so the checkpoint is accurate but old. I would not close that in M3. If a live run shows it matters, try the `Notification` event, which fires when Claude Code waits for you.
- **Privacy.** The `PostToolUse` payload holds the tool's input, which can be file contents. The hook reads `cwd` only, and the body stays what `parseCheckpoint` allows (`handoffCheckpoint.ts:26`): identity, tree hash, file names, source, event, time. A canary in `tool_input` must appear in no outbox file, log line, or stub request.
- **Rejected.** A watcher process per session, a `statusLine` timer, `UserPromptSubmit`, reading the transcript.

A CLI sending `PostToolUse` today gets a 400 and the item is dropped, so the server change goes first.

## E. Cloud sessions and `init --repo`

A Claude Code cloud session runs the repository's `.claude/settings.json` hooks, not the user's (`doors/README.md`). It sets `CLAUDE_CODE_REMOTE=true` and `CLAUDE_PROJECT_DIR`. The environment's setup script cannot read its secrets; a session hook can read its variables. Four things stop today's hooks there:

1. The hook command is the laptop shim's absolute path (`hookConfig.mjs:113-115`), and `hypher` is not installed. The npm registry is reachable by default; `hypher.app` depends on the environment's network policy.
2. `HYPHER_API_KEY` is read (`credentials.mjs:120`), but the repository must also be in `~/.hypher/links.json` (`config.mjs:39`, `session.mjs:77-79`). A fresh container has none, so every hook stays silent.
3. The container's disk dies with the session, so a checkpoint must leave it (D).

**Design.** `hypher init --repo` writes three files and never commits or pushes:

- `.claude/settings.json`: the five hooks, each running `.claude/hooks/hypher.sh <Event>`.
- `.claude/hooks/hypher.sh`, about 20 lines: exit 0 unless `CLAUDE_CODE_REMOTE=true` (laptops with user-level hooks never fire twice); if `hypher` is missing, `npm install -g @litterthanlit/hypher-cli@<pinned>`; if `HYPHER_API_KEY` is unset, inject one line naming the variable to add; else `exec hypher hook claude-code <Event>`.
- The `AGENTS.md` block, as `init` writes it today.

New CLI behavior in that mode: with the key from `HYPHER_API_KEY` and no local link, call `resolve_project_for_repo` (as `link.mjs:43-46` already does without a click) and keep the answer in the container. A repository no human bound in Hypher still uploads nothing. The `Stop` request names `hypher seal` in the shell first, since a container has no sign-in MCP entry. I would not write `.mcp.json`: it overrides the user's `hypher` entry (`doctor` flags this), and a container has no browser for OAuth.

**Without M5's scoped keys,** the only key reaches the whole account. M3 can use one, named for the environment, held as a variable in the owner's own cloud environment for `hypher-demo`, and revoked afterwards. That suits a pilot on one owner's repository and nobody else's (question 1).

## F. The unavailable notice

- Any answer that is not Hypher's own JSON (a 403 or 407 with a text body, an HTML page, an empty body) means "unavailable". The outbox keeps those items, with the existing backoff; Hypher's own refusals (JSON with `ok: false`) still drop. Resume says "Hypher unavailable; starting without it. Run `hypher doctor`." and `doctor` names the blocked host.
- Show it to the person too. Hook output allows a `systemMessage` field the user sees; today the line reaches only the model, which may never mention it. Use it for unavailable, not connected, and unlinked.

## G. Slices

One PR and one commit each, in order. Do not start a slice before the previous one's proof exists. Merging to `main` deploys Convex and the site together; nobody deploys by hand.

| # | Work | Convex | Vercel | CLI release | Ends in |
|---|---|---|---|---|---|
| 1 | Accept `PostToolUse` as a checkpoint event (`handoffCheckpoint.ts:12`) | Function code through shared code; no schema | Yes | No | Unit: stored; an unknown event still refused; a late retry never replaces a newer checkpoint |
| 2 | Network honesty (F) | No | No | Yes, 0.2.1 | Unit: the probe as a test. Rehearsal `network-blocked`: start says unavailable, the checkpoint stays queued and uploads at a later start |
| 3 | Cadence (D): `SessionStart` checkpoint, `PostToolUse` hook and throttles, `init` and `doctor` know it, `hypher status` prints the newest checkpoint with its clock time, rehearsal runs tool matchers | No | No | Yes, 0.2.1 or 0.3.0 | Rehearsal: a kill after edits and before any `Stop` leaves a checkpoint naming them, age under 5 minutes; hook budgets; privacy canary. Live, owner, 5 minutes: `node ~/conductor/workspaces/hypher/krakow/packages/hypher-cli/bin/hypher.mjs init` in the demo repository, a two-file edit in `claude`, `hypher status` in a second tab |
| 4 | The note's checkpoint line adds the clock time; `compact` and `clear` keep the seal baseline | No | No (shared file, copy check) | Yes | Unit and rehearsal: after `compact`, a `Stop` still asks to seal |
| 5 | Cloud kit (E): `init --repo`, auto-link, immediate upload, shell-first seal wording, uninstall removes it | No | No | Yes, 0.3.0 | Rehearsal `cloud-kit`: empty home, env key, `CLAUDE_CODE_REMOTE=true`, no double firing beside user hooks. Live, owner: one cloud session on `hypher-demo` |
| 6 | Docs, then the recording (H replaces §3 of the Mac proof script) | No | No | No | Pull the plug recorded on named versions, with one honest failure shown |

Slice 1: built; merging deploys it. Slice 2: built (CLI, released with slice 3 as 0.2.1). Slice 3: built (CLI 0.2.1, with slice 2). Slice 4: built (CLI, released with slice 5 as 0.3.0). Slice 5: built (CLI 0.3.0).

Slice 5b: built (CLI 0.3.1), after the owner's first cloud check (startup unavailable on a fresh container; hook warm in 0.94 s). A cloud session start waits up to 10 seconds a request and asks the whole start once more after about a second (not when the first try already took 20 seconds); a laptop keeps 2.5 seconds and no retry. Every start records its outcome on the computer and `hypher status` prints it; `doctor` and `status` do not call the user-level install and hooks broken in the cloud when the repo kit is present. No server change. Unit tests and the `cloud-kit` rehearsal (a first answer held back 3.5 seconds). Not recorded.

**Live cloud check, November 2, 2026.** The owner ran a Claude Code cloud session on `litterthanlit/hypher-demo` with the repo kit pinned at 0.3.0. Passed: auto-link through `resolve_project_for_repo`; the `PostToolUse` checkpoint uploaded at once; the Stop reminder led the agent to save revision 26 with `hypher seal` in the shell. Failed: the session's SessionStart gave the CLI's own `HYPHER_UNAVAILABLE_LINE` ("Hypher unavailable; starting without it. Run `hypher doctor`."). Minutes later, in the same container, the agent ran the same hook by hand (`.claude/hooks/hypher.sh SessionStart` with `{"source":"startup","cwd":…}` on stdin) and it returned the full note in 0.94 s; `hypher doctor` showed Hypher reachable at 365 ms. Measured from another cloud session, Node `fetch` to `https://www.hypher.app/api/mcp` took 160 to 550 ms warm. The cause of the failed start is not proven. The most likely cause is the first start in a fresh container: a cold TLS connection through the egress proxy, a cold server, and the first-run `npm install` right before it; with the auto-link call and `prepare_handoff` made one after another, a request can exceed the 2.5-second per-request timeout. Also misleading in the cloud: `hypher doctor` exited 1 with "✗ Hypher CLI 0.3.0 not installed on this computer" and "✗ Claude Code hooks missing …" although the repo kit does both jobs there, and `hypher status` said "Installed: no (run hypher init)". Slice 5b answers those two; the next live cloud session, with the pin moved to 0.3.1, will show whether the patience was the cause (`hypher status` then prints how the last start went and why).

Slice 5c: built (CLI 0.3.2): the kit replaces an installed CLI whose version differs from its pin (seen live: a cloud session kept 0.3.0 after the pin moved to 0.3.1).

Slices 2 and 3 need slice 1 deployed first; release the CLI only after the production deployment is Ready (`RELEASING.md`). Installed CLIs never update themselves: someone on 0.2.0 gets none of this until they run `npx @litterthanlit/hypher-cli@latest init`.

## H. The recording script (owner, copy-paste only)

Run it after slices 1 to 5 are merged and the CLI is released. Record the whole screen (⌘⇧5, Record Entire Screen). Write down every version and time.

**1. Setup.** Open Terminal in the demo repository: in Finder, right-click its folder, Services, New Terminal at Folder. Then:

```sh
git branch --show-current
git rev-parse --show-toplevel > ~/.hypher-demo-path
git status --short
claude --version
```

Pass: the branch is `docs/support-and-changelog`; `git status --short` prints nothing. If it prints files, run `git stash push -u -m before-m3` and carry on (undo at the end).

```sh
npx @litterthanlit/hypher-cli@latest init
```

(Before the release: `node ~/conductor/workspaces/hypher/krakow/packages/hypher-cli/bin/hypher.mjs init`.) Click Approve if asked.

**2. Two more tabs.** Press ⌘T. This is the agent tab (⌘2):

```sh
cd "$(cat ~/.hypher-demo-path)"
hypher --version
hypher doctor
tty > ~/.hypher-kill-tty
```

Pass: `doctor` is all green and its Claude Code line lists `PostToolUse`. Write down the version. Press ⌘T again. This is the kill tab (⌘3). Paste this line and do not press Enter:

```sh
date '+Killed at %H:%M:%S'; pkill -9 -f -t "$(basename "$(cat ~/.hypher-kill-tty)")" claude
```

**3. Work.** Go to the agent tab (⌘2) and run `claude`. Its first reply must restate the handoff. Type:

> Do four steps, one at a time. 1: add a short Troubleshooting section with three bullets to README.md. 2: add a line about it under Unreleased in CHANGELOG.md. After steps 1 and 2 run `sleep 40` in the terminal before going on. 3: add a line to CONTRIBUTING.md saying the Troubleshooting section must be updated when behavior changes. 4: tell me you are done. Do not commit.

**4. Kill.** When step 2's edit is on screen and `sleep 40` is running, go to the kill tab (⌘3) and press Enter. Pass: the agent tab shows `zsh: killed`; the kill tab prints `Killed at HH:MM:SS`.

**5. Check the checkpoint.** In the kill tab:

```sh
cd "$(cat ~/.hypher-demo-path)"
hypher status
```

Pass: "Newest checkpoint" shows a time no more than 5 minutes before the kill time, event `PostToolUse`, and lists `README.md` and `CHANGELOG.md`.

**6. Hand edit.** Close the agent tab (⌘2, then ⌘W; Claude Code leaves it typing escape codes). In the kill tab:

```sh
echo "Edited by hand." >> CONTRIBUTING.md
claude
```

Type `continue`. Pass, in its first reply with no recap from you: the goal; the decisions and that none has a human approval; the Tree line naming `README.md`, `CHANGELOG.md`, and `CONTRIBUTING.md`; the Last checkpoint line with its age; the next action. It reads the changed files before acting, and keeps your hand-edited line.

Expected gap: the killed session never saved its four-step plan, so the new one may not know step 3 is left. Naming the unfinished edits and asking is a pass. Restoring the plan is M4.

**7. The early kill.** Let it finish, then `/exit`. In this tab run `tty > ~/.hypher-kill-tty`, press ⌘T, `cd "$(cat ~/.hypher-demo-path)"`, and paste the step 2 kill line without Enter. Back in the first of these two tabs, run `claude` and type:

> Run `sleep 90` in the terminal, then summarize README.md.

While it sleeps, press Enter in the new tab, then run `hypher status` there. Pass: a `SessionStart` checkpoint under 5 minutes before the kill.

**8. Undo** (if the agent committed, skip the first line and write that down):

```sh
git checkout -- README.md CHANGELOG.md CONTRIBUTING.md
rm -f ~/.hypher-demo-path ~/.hypher-kill-tty
```

If you stashed in step 1: `git stash pop`. Write down the versions, the kill time, and the checkpoint time, and keep one honest failure on the recording if there was one.

## I. Questions for the owner (answered November 1, 2026: all as recommended)

1. **May a whole-account API key sit in the cloud environment for `hypher-demo`, named for it and revoked after the test?** Recommend yes: your own repository, a pilot; scoped keys are M5. Changes nothing installed CLIs send.
2. **Release shape.** Recommend 0.2.1 after slice 3 (the recording needs it) and 0.3.0 after slice 5. Installed CLIs send the same body as now. Only a re-run of `init` adds the `PostToolUse` hook, and only new CLIs send the `SessionStart` and `PostToolUse` events.
3. **"Under 5 minutes old" means at most 5 minutes older than the kill, by the clocks the script prints, in the scripted scenario.** The long-wait blind spot (D) is recorded, not closed. Recommend yes. The note's line gains a clock time, which changes what new CLIs print.
4. **Must the new session know the interrupted plan to pass?** Recommend no; that is M4's distillation. It passes by naming the unsealed edits from the checkpoint and the tree, asking, and keeping the hand edit.
5. **Where does the cloud kit go first?** Recommend `hypher-demo` only, committed by you. A committed hook runs a script at session start for anyone who clones, so Claude Code asks them to trust it. Not this repository.

## J. Boundaries

- Codex `notify` checkpoints, and the destination turning unsealed checkpoints into decisions: M4.
- One-tap approval, the Pulse card, project-scoped keys: M5. Until then "who approved it" reads as an agent report.
- A watcher process, canvas, SQLite Core, pricing, or a plugin beyond Claude Code, Codex, and Cursor.
- Uploading code, diffs, or transcripts.
- Claims beyond what is recorded. Pull the plug, the compaction round trip, same-tool switches, and the cloud-session row stay unclaimed until their own runs.

## Mismatches found

1. The outbox drops every 4xx except 401 and 429 (`outbox.mjs:82-87`), and a proxy's 403 is one. Reproduced in C.
2. `PLAN.md` says 0.1.6 "fixes what the recording showed". It fixes two of the brief's five items; M2 later fixed a third.
3. The Baton plan's M3 row says "plugin hooks" and names `plugins/claude-code/`. The hooks are user settings written by `init`; no plugin exists. Its `init --repo` also commits `.mcp.json`, which I recommend against (E).
4. "Checkpoint under 5 minutes old" does not say as of when. The note prints the age at resume, which includes your tab switching. Section H uses the clocks at the kill.
5. The server allows the `SessionStart` and `manual` events; no CLI sends them.
