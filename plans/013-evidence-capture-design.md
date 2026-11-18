# Plan 013: A design for hook-captured evidence, so every handoff says how the work was verified

> **Executor instructions**: This is a design plan. Its product is one
> document and one small probe, not product code. Follow it step by step. If
> anything in the "STOP conditions" section occurs, stop and report — do not
> improvise. When done, update the status row for this plan in
> `plans/README.md` — unless a reviewer dispatched you and told you they
> maintain the index. Read `VERIFY.md` and `AGENTS.md` first.
>
> **Drift check (run first)**: `git diff --stat 1222ff2..HEAD -- packages/hypher-cli/src/hooks packages/hypher-cli/src/session.mjs packages/hypher-cli/src/throttle.mjs hypher-web/shared/structuredHandoff.ts hypher-web/shared/handoffNote.ts hypher-web/shared/ledgerOps.ts docs/PLAN.md`
> If any of those changed since this plan was written, re-read them before
> relying on the "Current state" section.

## Status

- **Priority**: P1
- **Effort**: M
- **Risk**: LOW (no product code changes)
- **Depends on**: plans/012-widen-the-secret-scan.md (must be merged before any build that follows from this design; the design itself can be written now)
- **Category**: direction
- **Planned at**: commit `1222ff2`, 2026-11-18

## Why this matters

`docs/PRODUCT.md` says "A reported test pass is not a captured test result",
and the launch message is "Checked, not trusted". Today nothing is captured.
An agent may report a check it ran (`hypher seal --evidence`), and the note
labels that honestly as an "agent report". The hook that runs after every
Bash command records only that the files changed.

As more work is checked by agents themselves, the proof is what a handoff
loses: the next agent reads "tests pass" and cannot tell whether that is
still true for the files in front of it. On November 18, 2026 the owner
decided (`docs/PLAN.md`, "Review of November 12, 2026", decision 7):

> M3b's evidence half comes before its intent half: a command an agent ran
> is recorded by the hook with its exit code and the tree it ran against,
> and every handoff says how the work was verified, including "nothing was
> run". [...] Hypher records that work was checked; it does not run a
> project's tests and does not review code.

This touches what leaves the builder's machine, what installed CLIs and the
server send each other for good, and the note's wording. Those are expensive
to get wrong, so the design comes first, as the M2 and M3 designs did.

## Current state

Facts read from the code at `1222ff2`. Confirm each before relying on it.

### What exists

- **An evidence record.** `hypher-web/shared/structuredHandoff.ts`: a
  handoff may carry `evidence`, "newest first, at most 8". Each entry is
  `{ command, exitCode, tree, capturedBy, capturedAt }`: `command` is one
  line, `exitCode` is 0 to 255, `tree` is a 40 or 64 character hex hash.
- **The writer accepts only agent reports.** Line 287, in the strict parser
  used for a save: `"evidence.capturedBy must be agent"`. The lenient reader
  (line 535) already accepts `"agent"` or `"hook"`.
- **The note already has words for both.** `hypher-web/shared/handoffNote.ts`,
  line 183: `const who = item.capturedBy === "hook" ? "captured by a hook" : "agent report";`
  and each entry says whether its tree is the tree now. With no evidence the
  note prints no evidence line at all.
- **A ledger op.** `hypher-web/shared/ledgerOps.ts` defines `evidence.record`.
- **The agent's own report.** `packages/hypher-cli/src/cli.mjs`:
  `hypher seal --evidence "<command>=<exit code>"`. `session.mjs` drops
  evidence when the tree hash is unknown, and retries a save without the
  field when an older server refuses it (`NO_EVIDENCE_LINE`).
- **The hook after a tool runs.** `packages/hypher-cli/src/hooks/index.mjs`,
  `postToolUse`: Claude Code only; for `Bash` and the edit tools; it queues a
  checkpoint and nothing else. Its comment:

  > The payload carries the tool's input, which can be file contents, so
  > nothing but `cwd` and `tool_name` is read from it. A call inside its
  > window answers from one small file, with no git call.

  `packages/hypher-cli/src/throttle.mjs` allows one Bash checkpoint per 60
  seconds per working directory.
- **The privacy rule for this milestone.** `docs/PLAN.md`, the M3b row:
  "Nothing from `tool_input` beyond the task list and the command line
  leaves the machine, checked by the privacy canary."
- **The secret scan** (`hypher-web/shared/secretScan.ts`), applied to
  handoff text and to file names. Plan 012 widens it.

### What is not known (the reason this is a design, not a build)

1. **What the hook is given.** Whether Claude Code's `PostToolUse` payload
   for `Bash` carries the exit code, where, and what it looks like for a
   command that was interrupted, timed out, or sent to the background. No
   file in this repository records that payload.
2. **Codex.** `docs/doors/README.md` says Codex has `SessionStart` and `Stop`
   hooks only. Whether anything gives its command results is unverified.

## What to produce

1. `docs/planning/M3b-Evidence-Design.md`, in the form of
   `docs/planning/M3-Flight-Recorder-Design.md`: a status line, "In plain
   words", the evidence, the design, slices each ending in a proof, and
   questions for the owner with a recommendation each.
2. A probe that records what the hook actually receives, kept out of the
   product: `script/baton/fixtures/claude-code-<version>-posttooluse-bash.json`
   with every string value replaced by a placeholder of the same type. See
   Step 2.
3. One line in `docs/README.md`'s planning-docs table for the new file.

Nothing under `packages/`, `hypher-web/`, or `extensions/` changes.

## Steps

### Step 1: Read

Read, in this order: `docs/PRODUCT.md`; `docs/PLAN.md` (the M3b row, gaps 1
and 2 of November 6, and the review of November 12 with its decisions);
`docs/planning/M3-Flight-Recorder-Design.md` sections D and F;
`docs/planning/M2-Decision-Ledger-Design.md` sections C ("read leniently,
write strictly") and I (risks); then the code named under "Current state".

**Verify**: you can state, from the files, the answer to each line under
"What exists". Correct this plan's summary in your report where it is wrong.

### Step 2: Find out what the hook receives

Use the vendor's own documentation for Claude Code hooks first, and quote
the passage about `PostToolUse` input for `Bash` in the design, with its
address and the date read. Do not guess field names.

Then, only if a real `claude` is available to you with a way to run it that
your operator has allowed, capture one real payload: a temporary settings
file with a `PostToolUse` hook for `Bash` that writes its standard input to
a file in a temp directory, one harmless command (`true`), one failing
command (`false`). Save the two payloads as the fixture named above, with
every string value replaced by `"<string>"` and paths by `"<path>"`, so the
fixture holds field names and types only.

If no real run is possible, say so in the design, mark every payload field
"from the documentation, not seen", and make "capture a real payload on the
recorded version" the first slice.

**Verify**: the design states, with its source, where the command and the
exit code are found, and what is present when a command is interrupted.

### Step 3: Write the design

The design must decide each of these, with the alternative it rejected and
why. Where the owner must choose, put the question in the last section with
a recommendation.

1. **Which commands become evidence.** Every Bash command is noise, and a
   risk. Options to weigh: only commands that look like checks (a short list
   of verbs such as test, build, lint, typecheck); only commands the agent
   names at seal time, with the hook supplying the exit code and tree it
   captured; everything, capped. Say what a wrongly included command costs
   and what a wrongly excluded one costs.
2. **Where it is kept before a seal.** On the builder's machine, per
   worktree, bounded in size and age. Nothing is uploaded when the command
   runs. Say what is uploaded, and when (the M3b row: only when a seal
   carries it).
3. **The tree it ran against.** Evidence is only worth something if it is
   bound to the exact files. The tree hash costs a git call, and the hook
   has a time budget (M3 design, section D: under 250 ms when throttled,
   under 1 second when recording). Say how a check run inside the 60-second
   throttle window is still bound to a tree, or say plainly that it is not.
4. **Secrets in command lines.** A command that matches the secret scan is
   never stored in full, locally or remotely. Decide what replaces it (the
   whole entry dropped, or the exit code kept with the command withheld) and
   what the note then says.
5. **What "captured by a hook" may claim.** The server cannot see the
   builder's machine: `capturedBy: "hook"` is what a client says. Decide how
   the note words it so it promises no more than that, and what stops an
   agent from sending `"hook"` through the MCP tool.
6. **The wire, both ways, for good.** Installed CLIs never update
   themselves. Cover: a new CLI against an older server (the strict writer
   refuses `"hook"` today), an older CLI reading a handoff with hook
   evidence, and the ledger path (`evidence.record`) against the snapshot
   path. Follow "read leniently, write strictly".
7. **"How was this verified", on every handoff.** When nothing was captured
   at the tree being handed over, the note should say so in one line,
   instead of saying nothing. Give the exact words for both renderers, the
   golden fixtures that will change, and how the wording is checked against
   an agent (`npm run test:harness`, and the owner's real harness run). The
   line prefixes `Goal:`, `Tree:`, `Last checkpoint:`, `Next:` must not
   change (`REVIEW.md`, item 6).
8. **Codex and other agents.** What they get without this hook: the agent's
   own report, labeled as one.
9. **`hypher verify`.** The M3b row includes re-running a captured command
   at the destination. Say whether it belongs in this design's slices or
   after them, and what running a stored command line means for safety.
10. **The checks.** For each slice: the unit tests, the rehearsal check
    (extend `privacy`: a canary in a command's output and in a file the
    command read must appear in no outbox file, log line, or request), and
    what closes it under the owner's rule of November 14, 2026 (a harness
    run; no video).

Bind the design to the product rules, quoting them: never upload code,
diffs, or transcripts; Hypher does not run a project's tests and does not
review code; a model never approves a decision; no new Pulse panel.

**Verify**:
- `bash .audit/fix-agent-context/check-docs.sh` → `ok agent-facing docs match shipped loop`.
- Every one of the ten points above has a heading or a clearly marked
  paragraph in the design.
- The design contains no real command output, token, or path from your machine.

### Step 4: Slices

End the design with a table of slices in the style of the M3 design's
section G: one pull request each, in order, each with what it changes on the
server, in the CLI, whether it needs a CLI release, and the proof it ends
in. The first slice must be safe to merge with nothing switched on.

**Verify**: each slice names its proof as a command and an expected result,
or as a harness run.

### Step 5: Commit

One commit with the design, the fixture if one was captured, and the
`docs/README.md` line. End the message with a `Verified:` line.

## Scope

**In scope**:

- `docs/planning/M3b-Evidence-Design.md` (create)
- `script/baton/fixtures/claude-code-<version>-posttooluse-bash.json` (create, only from a real run)
- `docs/README.md` (one table row)
- `plans/README.md` (status row only)

**Out of scope** (do NOT touch):

- Any file under `packages/`, `hypher-web/`, or `extensions/`.
- `docs/PRODUCT.md`, `docs/PLAN.md`, `AGENTS.md`. The reviewer records the
  design's status there after the owner has read it.
- Intent capture (the agent's task list and the user's own words). That is
  M3b's other half and has its own design.

## STOP conditions

- The vendor documentation and a real payload disagree about where the exit
  code is. Report both; do not pick one.
- The exit code is not available to the hook at all. That changes the
  decision the owner made; report it before designing around it.
- Capturing a real payload would need a credential or a sign-in your
  operator has not given you for this.
- A design choice seems to need something `docs/PRODUCT.md` refuses, such as
  uploading a command's output or running a project's tests for the builder.

## Maintenance notes

- **This plan is done when the owner has read the design and answered its
  questions**, not when the file exists. Build plans follow from the answers.
- **Plan 012 must be merged before any slice that stores a command line.**
- **Reviewer focus:** every claim about a hook payload names its source;
  nothing in the design lets more than the command line, its exit code, a
  tree hash, and a time leave the machine.
