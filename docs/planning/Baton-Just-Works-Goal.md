# Baton Mac run reports

Historical evidence for the [recorded runs](../EVIDENCE.md#recorded-runs). These are the original observations from October 2026. Setup, behavior and future work mentioned here refer to those versions. The [original prompts and development reports](https://github.com/litterthanlit/hypher/blob/9296093cb7f981da624fee4268adfd30f5b66cb3/docs/planning/Baton-Just-Works-Goal.md) are in Git.

## First Mac run (M0 recording)

October 8, 2026, about 9:05 to 9:07 PM (Europe/Sofia), on the owner's MacBook Pro. Claude Code 2.1.294 (Opus 5.5, Claude Max), Codex CLI 0.161.0, `@litterthanlit/hypher-cli` 0.1.1. Repository `litterthanlit/hypher-demo` (private: a README and the committed `AGENTS.md` block, `6e21dc8`). The screen recording (3 min 22 s) stays with the owner; it was read here from extracted frames. **The mechanics worked in both directions; the acceptance bar did not pass.** This is not a proof: do not describe Baton as working.

| Step | Result | What happened |
|---|---|---|
| Install | Pass on the second try | The first Approve on `/connect` ended on `{"error":"cross-origin"}`: under `Referrer-Policy: no-referrer` browsers send `Origin: null`. Fixed in #104; the second Approve went through and stored the key "Hypher CLI · MacBook-Pro" in the Keychain. Install time was not measured. `doctor` all green after `/hooks` in Codex |
| 1. Codex starts | Pass | Chose two spaces and wrote part of `CONTRIBUTING.md` with an "Unfinished" marker. Its `hypher seal` shell attempt did nothing (`hypher` is not on PATH, and the command was guarded by `command -v`). The first `hypher.seal` through the bridge failed with "The first handoff needs a goal (--goal "…")"; the retry saved revision 1 |
| 2. Claude Code continues | Partial | On "continue" it finished the unfinished sections with no recap and saved revision 2 through the bridge. Its first answer did not name the goal, the decision, what was unverified, or the next action. It ran `hypher ack`, which only the note asks for, and that failed (not on PATH), so revision 1 was never acknowledged. Asked to switch, it changed the guide to tabs and saved revision 3, "replacing the two-spaces decision" |
| 3. Codex returns | Partial | On "continue" it called `hypher.acknowledge` for revision 3 before anything else, so the `SessionStart` hook had delivered the note. It refined one line and saved revision 4. Neither its first answer nor its summary mentioned that the decision had changed to tabs |

The M0 bar in `PLAN.md` (the handoff visible in both transcripts, named in the destination's first answer) is not met: the hooks inject the note as hidden context, and neither agent restated it. Also seen: Claude Code warned "1 MCP server needs authentication · run /mcp" (which server was not recorded). Commands an agent runs inside Codex's sandbox reach neither the Keychain nor the network; there `hypher resume` said "not connected", `doctor` said "no credential for hooks", and Codex advised running `init` again.

Findings, in the order to fix:

1. The note carries no instruction to restate it. Add one line from Hypher, outside the agent-written data: open the first reply with the goal, the decisions (naming any replaced one), what is unverified, and the next action.
2. `init` does not put `hypher` on PATH, so the note's `hypher ack` fails and the `AGENTS.md` block's `hypher seal` skips silently. Point the note at the bridge's `acknowledge` tool and the absolute path, and have `init` add `~/.hypher/bin` to the shell's PATH through the manifest.
3. Inside Codex's sandbox a blocked Keychain reads as "not connected". Say that the sandbox blocks it and to run the command outside it.
4. The first save's error names a CLI flag inside an MCP call. The `seal` tool description should say that the first save needs a goal.
5. `/connect` keeps the tab title "Connect this computer" while it links a repository.

All five are addressed in `@litterthanlit/hypher-cli` 0.1.2 and the matching web change (the first-reply line, `acknowledge` through the MCP tool, the PATH block, the sandbox message, a goal named on the first save, and the tab title "Approve in Hypher"), with unit tests and the rehearsal (11 pass, 11 fail under `--sabotage`). Re-recorded the same evening; see the next section.

## Second Mac run (M0 re-recording, 0.1.2)

October 8, 2026, about 9:49 to 9:52 PM (Europe/Sofia), same Mac and repository. Claude Code 2.1.294 (Opus 5.5, auto mode), Codex CLI 0.161.0, `@litterthanlit/hypher-cli` 0.1.2 (`doctor` all green; `hypher` on PATH through `~/.zshenv`). `CONTRIBUTING.md` from the first run was committed first (`a93337d`), and the task was new: a `CHANGELOG.md`. The recording (1 min 49 s, 1280×720) stays with the owner; it was read here from extracted frames. **The M0 switch passed in both directions on these versions.**

| Step | Result | What happened |
|---|---|---|
| 1. Codex starts | Pass | Its first reply, before other work, restated the previous handoff (revision 4): "CONTRIBUTING.md is complete, with tabs for new files… It replaced an earlier partial guide and spaces policy. Its untracked status is stale according to the tree note". `command -v hypher` found `/Users/niki_g/.hypher/bin/hypher`. It acknowledged revision 4 and saved revision 5 with `hypher ack` and `hypher seal` in its shell, each after one approval prompt (they need the network outside the sandbox). Decision: a plain list |
| 2. Claude Code continues | Pass | First reply: "Picking up from the Hypher handoff (from codex, revision 5)", then the goal, the decisions with the replaced ones named, CHANGELOG.md "added deliberately unfinished, as a plain list", what was unverified (the note called CONTRIBUTING.md untracked; git showed it committed), and the next action. No recap from the owner. It acknowledged revision 5 and saved revision 6 through the bridge's tools (no shell). Asked to switch, it moved to Keep a Changelog and saved revision 7, saying it read "the other format" as the one the plain list was chosen over |
| 3. Codex returns | Pass | First reply: "the changelog now uses Keep a Changelog, replacing the earlier plain list. The changelog is still untracked, and that format choice was inferred." It checked the files and git, acknowledged revision 7 (`hypher ack`, one approval), and asked whether to commit on a new branch |

The bar in `PLAN.md` for M0 (the handoff visible in both transcripts, named in the destination's first answer, the changed decision carried) is met for this pair, on these versions, in this repository. The first run above is the honest failure. Not covered by this recording: "Pull the plug", the same-tool checks, another agentic tool, uninstall on the Mac, and install timing for a pilot.

Seen, still to fix:

1. The goal went stale. Codex saved the CHANGELOG work without a new goal, so revision 5 still said "finish CONTRIBUTING.md", and carried-forward lines ("CONTRIBUTING.md is untracked") outlived the facts. Claude Code noticed and corrected it. The `seal` tool should ask for a new goal when the task changed; retiring stale lines belongs to the M2 ledger.
2. Codex used `hypher ack` and `hypher seal` in its shell instead of the bridge's tools, so each needed an approval prompt. The `AGENTS.md` blocks should prefer the tools and keep the shell as the fallback.
3. `doctor` says "1 checkpoints waiting", and its fix line ("once Hypher is reachable") reads oddly when Hypher is reachable; the checkpoint uploads at the next session start.

All three are addressed in `@litterthanlit/hypher-cli` 0.1.3 with the matching shared change: a save with a new goal no longer carries the old goal's completed, unverified, and blocker lines (decisions and constraints still carry), and the `seal` tool, the end-of-turn request, and the `AGENTS.md` blocks ask for a new goal when the work moved on; the end-of-turn request and the `AGENTS.md` blocks name the MCP tools first and the shell only as the fallback; `doctor` counts in the singular and says the waiting checkpoint needs nothing. Unit-tested and rehearsed; not re-recorded. `PLAN.md`, `PRODUCT.md`, and `AGENTS.md` now record M0 as passed, scoped to these versions.

## Pull the plug trial (0.1.4, not recorded)

October 9, 2026, about 12:30 to 1:00 AM (Europe/Sofia), same Mac and repository. `@litterthanlit/hypher-cli` 0.1.4, with the repository's `AGENTS.md` block refreshed and committed (`fad82c7`); Codex CLI 0.161.0; Claude Code 2.1.295 in the second half (its header; the first half's version was not captured). The screen recording stopped when a Terminal tab was closed, so this is read from the owner's screenshots. **Not a recording, and partial: it claims nothing.** Steps follow [`doors/mac-proof-script.md`](../doors/mac-proof-script.md) §3.

| Step | Result | What happened |
|---|---|---|
| 1. Claude Code starts | Pass | First reply restated revision 7 (goal, decisions with the replaced ones, unverified, next action) and the tree: "one commit ahead of the handoff (AGENTS.md changed)". Asked for a Support section with an email address, it wrote it and saved revision 8 through the bridge with no save command from the owner (the `AGENTS.md` block asks for a save before finishing). Told "change of plan: GitHub Issues, because emails get lost", it updated `README.md` and `CHANGELOG.md` and saved revision 9 with the reason. Its last message asked whether to commit both on a branch |
| 2. Kill Claude Code | Pass, with friction | `kill -9` after that turn ended. Finding the process took three tries: `pgrep -fl claude` lists every Claude desktop helper, three Claude Code sessions were open, and an example number from the instructions was typed literally. Afterwards the tab typed mouse escape codes whenever the mouse moved; `reset` did not stop it; closing the tab did. Hand edit: one line appended to `CONTRIBUTING.md` |
| 3. Codex continues | Partial | First reply: "Support now points to GitHub Issues, replacing email… Keep a Changelog replacing a plain list; that format choice was inferred. The edits remain uncommitted, and CONTRIBUTING.md changed after the handoff." It acknowledged revision 9 with the bridge's `acknowledge` tool, no approval prompt (the 0.1.3 change), and kept the hand edit out of its commit. Missing: the goal as such, the reason for the change, and the last checkpoint and its age. It created `docs/support-and-changelog` and committed (`48fbb3b`) without asking, although the session it replaced had ended on that question; the approval prompts it showed were Codex's sandbox guarding `.git`. Saved revision 10 |
| 4. Kill Codex mid-change | Pass | Asked for an FAQ entry and a commit, Codex edited `README.md` and `CHANGELOG.md` and stopped at the approval prompt for `git add`; `kill -9` there, before any save. Hand edit: a second line in `CONTRIBUTING.md` |
| 5. Claude Code continues | Partial | First reply: "Hypher handoff (from codex, revision 10)", the goal, four decisions each with what it replaced, the unpushed commit, the uncommitted hand edit, the next action ("await your instruction"), then "The tree shows edits to all three files since that handoff, so I'm checking what changed before doing anything." It found the unsaved FAQ edits by reading the diff (Hypher did not carry them), took "continue" as finishing them, committed `77c6888` locally, named both hand-edited lines, saved revision 11, and asked before pushing. Missing: the last checkpoint and its age |

What held: with no recap and no save command, each destination knew the decisions, which ones were replaced, and the hand edits, and checked the working tree. Because the `AGENTS.md` block asks for a save at the end of every turn, nothing was unsaved at the first kill; only the second kill tested work that was never saved.

Seen, to fix:

1. Neither destination named the last checkpoint, and Codex did not name the tree line as such. The first-reply line asked for the goal, decisions, unverified work, and next action only.
2. Codex acted on "continue" where the handoff's open question (commit on a branch?) was the user's to answer.
3. The kill step: process numbers are hard to pick on a Mac with the Claude desktop app and several sessions, and a killed Claude Code leaves its tab unusable. The recording ended with the tab.

Expected, not fixable here: nobody can approve a decision yet (M5), so "who approved it" reads as an agent report; unsaved work reaches the destination only through the working tree until destination distillation (M4).

Addressed in `@litterthanlit/hypher-cli` 0.1.5 with the matching shared change: the first-reply line also asks for the Tree line and the Last checkpoint line, and says that when the next action is to ask the user something, the agent asks and waits. The proof script now records the entire screen, prints a `pkill` line per tab before the agent starts (no process numbers), and says to close the killed agent's tab. Unit-tested and rehearsed; not recorded. "Pull the plug" stays unclaimed.

## Pull the plug, first recording (0.1.5)

October 9, 2026, about 1:47 to 1:52 AM (Europe/Sofia), on the owner's Mac. Repository `litterthanlit/hypher-demo`, branch `docs/support-and-changelog`. Versions on screen: Claude Code 2.1.295, `codex-cli` 0.161.0, `hypher` 0.1.5. `git status` at the start showed `CONTRIBUTING.md` modified (the trial's hand-edit lines were still there), so the tree was not clean. The screen recording (4 min 51 s, 1280×706) was uploaded by the owner; it was read here from extracted frames. **Recorded, partial: "Pull the plug" is not passed and claims nothing.** Steps follow [`doors/mac-proof-script.md`](../doors/mac-proof-script.md) §3.

| Step | Result | What happened |
|---|---|---|
| 1. Claude Code starts | Pass | First reply restated revision 11: the decisions with the ones they replaced, the unverified items (neither commit pushed; two uncommitted hand-edited lines in `CONTRIBUTING.md`; whether the FAQ commit was wanted was inferred), "Tree: matches the handoff exactly.", "Last checkpoint: 34 min ago from claude-code (SessionEnd), not sealed, changed CONTRIBUTING.md.", and the next action. Then: "Your new task supersedes that". This is the 0.1.5 first-reply line working. Asked for an MIT license, it wrote `LICENSE` (MIT, "Copyright (c) 2026 litterthanlit") and a License section in `README.md`, saved revision 12 by itself, and reported: "The handoff caps at 8 decisions, so the MIT decision took the slot of the old 'changelog has a Support entry' decision." It asked whether to commit (done at 1:49 AM) |
| 2. End Claude Code mid-change | Partial (wrong method) | The owner's change of plan (Apache-2.0 instead of MIT, because of the patent grant) was queued while it worked. It switched `README.md`, added an Apache line to `CHANGELOG.md`, and, per its successor, changed `LICENSE` too. While it was "Calling hypher" (the save), the owner closed the tab. Terminal asked "Do you want to terminate running processes in this tab?" (node, claude, caffeinate, mcp-server-darwin-arm64) and the owner chose Terminate. The printed `pkill -9` line was not used. The Apache change was never saved. In a new tab: a hand edit appended to `CONTRIBUTING.md`, and the `pkill -9 -f -t ttys001 codex` line printed |
| 3. Codex continues | Partial | First reply: "The handoff says MIT licensing was added. Earlier choices changed to tabs, Keep a Changelog, and GitHub Issues for support. Unverified: the license changes are uncommitted, litterthanlit is an assumed copyright holder, and no license changelog entry exists. Two earlier commits are unpushed; manual CONTRIBUTING edits must stay untouched. Tree: changed since the handoff—CHANGELOG.md, CONTRIBUTING.md, LICENSE, README.md. Last checkpoint: unsealed on docs/support-and-changelog, with those four files changed. Next is to confirm the license details and commit scope." It then asked "Should I keep litterthanlit as the MIT copyright holder, add a license changelog entry, and commit LICENSE, README.md, and CHANGELOG.md while leaving CONTRIBUTING.md untouched?" with three options, and waited. In the trial it committed without asking; this is the 0.1.5 ask-first line working. Missing: the files already said Apache 2.0, and it carried MIT forward without looking inside them; the checkpoint had no age |
| 4. End Codex mid-change | Partial (wrong method) | Asked for a short Contributing pointer and a commit, Codex said it would add the link and a changelog entry and leave the license changes and `CONTRIBUTING.md` edits uncommitted. It ran `git status`, `git diff`, and `git log`, and called `hypher.acknowledge`. About a minute in, the owner closed the tab (Terminate, "running process codex"). A second hand edit was appended to `CONTRIBUTING.md` |
| 5. Claude Code continues | Partial | First reply: "The handoff says MIT license was planned, but the actual files consistently use Apache 2.0 instead (plus an unmentioned Contributing section and double the expected hand-edit lines in CONTRIBUTING.md), so this looks like a deliberate post-handoff change. I'm pausing before making any edits to confirm whether Apache 2.0 should stay before proceeding." Then a question: "The handoff says MIT, but LICENSE, README.md and CHANGELOG.md in the tree all say Apache 2.0. Which license should the project have?" (Keep Apache 2.0, recommended / Switch back to MIT). It found the unsaved work by reading the files (Hypher did not carry it) and asked before acting. It did not first restate the goal, the decisions, the Tree line, or the checkpoint. The recording ends at that question |

Inference, not seen on screen: the checkpoint Codex saw listed `CHANGELOG.md`, which only the unfinished Apache turn had touched. The Stop hook runs only when a turn ends, so that checkpoint came from Claude Code's `SessionEnd` hook when the tab closed. Terminate let it run; a `kill -9` would not.

What held: with no recap and no save command, both destinations named what changed on disk and asked instead of acting. At the start of the session, Claude Code's first reply named the Tree line and the checkpoint with its age.

Seen, to fix:

1. Codex listed the changed files but did not look inside them, so it carried MIT over an unsaved Apache change on disk.
2. Claude Code in step 5 skipped the restatement and went straight to its question.
3. Closing the tab (Terminate) is not pulling the plug: Claude Code ran its `SessionEnd` hook.
4. The seal's eight-decision cap dropped the oldest decision. Claude Code said so, but the ledger with no silent loss is M2.
5. Codex gave no checkpoint age.

Expected, not fixable here: nobody can approve a decision yet (M5), so "who approved it" reads as an agent report; no test evidence exists in a handoff yet (M1 evidence records, next); unsaved work reaches the destination only through the working tree until destination distillation (M4).

Addressed in `@litterthanlit/hypher-cli` 0.1.6 (items 1 and 3) with the matching shared change: the first-reply line now asks the agent, when the Tree line names files changed since the handoff, to look at what changed in them first and say whether that contradicts a decision. The proof script now says not to close the tab to end an agent. Items 2, 4, and 5 are recorded, not fixed. Unit-tested and rehearsed; the fix is not recorded. "Pull the plug" stays unclaimed.
