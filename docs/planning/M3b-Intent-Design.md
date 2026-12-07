# M3b design: local-until-seal intent capture and subagents

November 19, 2026 · [PRODUCT.md](../PRODUCT.md) · [PLAN.md](../PLAN.md) · [Mac proof script](../doors/mac-proof-script.md) · [M3b evidence design](M3b-Evidence-Design.md) · [Injected context security review](Injected-Context-Security-Review.md) · [WHAT-LEAVES.md](../../packages/hypher-cli/WHAT-LEAVES.md) *(M3 historical design archived in git at `1b3c6ae`)*

**Status, November 19, 2026: live design (WS-4.3).** [`docs/PRODUCT.md`](../PRODUCT.md) and [`docs/PLAN.md`](../PLAN.md) win. Evidence capture (Plan 013 + D1) is built; intent capture waits on this design before coding so that raw user prompts never leave the machine.

---

## A. Why this exists

1. In the October 9, 2026 Pull the plug trial (`Baton-Just-Works-Goal.md`), killing Claude Code mid-turn lost the four-step plan and the builder's last instruction. Checkpoints knew *which files changed* and (after M3b evidence) *which check ran*, but not *what the session was trying to finish*.
2. `docs/PLAN.md` (November 12, 2026, Decision 3) requires M3b's intent capture before the Pull the plug recording, under a strict privacy rule: **the user's own words stay in the local outbox and are uploaded only when a seal explicitly cites them.**
3. `docs/PLAN.md` also assigns the **Subagent** same-tool check to M3b: a delegated subagent's decisions and evidence land in the ledger while Hypher never directs or orchestrates the subagent.

Product guardrails that bind this design:

- **Never upload raw user prompts, transcripts, code, diffs, or command output.**
- **Every field that leaves the machine is listed in `packages/hypher-cli/WHAT-LEAVES.md` and pinned by `packages/hypher-cli/test/whatLeaves.test.mjs`.**
- **Secret scan runs before anything is stored locally or uploaded** (`hypher-web/shared/secretScan.ts`, widened in Plan 012).
- **Hypher never orchestrates subagents** (`docs/PRODUCT.md`: *"No agent orchestration"*).

---

## B. Two distinct surfaces: task list vs. user prompts

| Signal | Hook event (Claude Code) | Local storage | Leaves machine? |
|---|---|---|---|
| Agent task list | `PostToolUse` on task tools (`TodoWrite`, `TaskCreate`, `TaskUpdate`) | `~/.hypher/state/intent/<sha256(root)>.json` (mode `0600`, max 12 open/in-progress items, 7-day TTL) | **Only bounded task titles** (secret-scanned, `noteText`-sanitized, max 8 items, 160 chars each) on unsealed checkpoints so another machine or cloud session sees open tasks after `kill -9`. |
| User's last instruction | `UserPromptSubmit` | `~/.hypher/state/intent/<sha256(root)>.json` (mode `0600`, latest 1 prompt summary per branch, max 280 chars, secret-scanned; dropped if a secret matches) | **Never uploaded on checkpoints.** Stays strictly local on disk. Only read locally on the same machine at next `SessionStart` after an unsealed crash, or cited when the agent explicitly seals a goal/nextAction. |

### Why keep user prompts strictly local until seal
- Builders paste stack traces, curl commands, customer emails, and scratch notes into chat prompts. Uploading `UserPromptSubmit` automatically would turn Hypher into a transcript uploader, violating `docs/PRODUCT.md`.
- Keeping the latest secret-scanned prompt summary in the local `0600` intent file still solves same-machine `kill -9` (including switching from Claude Code to Codex on the same Mac) without ever transmitting raw prompt text over the network.
- On a different machine or cloud container, the checkpoint still carries the bounded, secret-scanned open task list, changed file names, tree hash, and hook-captured check results — never raw user prompts.

---

## C. Hook payload contract and privacy canary

Every Claude Code hook payload field below is **from the documentation (`https://code.claude.com/docs/en/hooks`), not yet verified against a real Claude Code binary fixture**; Slice 1 must capture a sanitized fixture on the recorded Claude Code version before release.

1. **`PostToolUse` on task tools (`TodoWrite`, `TaskCreate`, `TaskUpdate`)**:
   - Reads only `cwd`, `tool_name`, and the structured task title + status (`pending` / `in_progress` / `completed`).
   - Ignores free-form descriptions, notes, file paths, or arbitrary tool metadata.
   - Drops any task title matching `findSecret()` and runs `noteText(title, 160)` (stripping newlines, angle brackets, ANSI escapes, bidi overrides, and zero-width chars).
2. **`UserPromptSubmit`**:
   - Reads only `cwd` and `prompt` (string).
   - If `findSecret(prompt)` matches, writes nothing and clears any stale local prompt for that branch.
   - Otherwise stores a single-line, `noteText`-sanitized snippet (max 280 chars) + `capturedAt` + current `branch` in `~/.hypher/state/intent/<sha256(root)>.json` (`0600`).
   - **Never enqueues an outbox upload and never calls `fetch`.**
3. **Privacy canary test (mandatory gate)**:
   - Unit test in `packages/hypher-cli/test/` plants a unique canary string inside `UserPromptSubmit` and inside non-task `tool_input` fields (`Edit.new_string`, `Write.content`, `Bash.tool_response.stdout`).
   - Asserts zero occurrences of the canary in the outbox JSON, in any mocked HTTP request body (`POST /api/cli/checkpoints`, `POST /api/cli/verdicts`, `POST /api/mcp`), and in `WHAT-LEAVES.md`.

---

## D. How intent appears in the next session

When `resumeHere` (`packages/hypher-cli/src/session.mjs`) renders the note at `SessionStart`:

1. **Normal sealed handoff (no newer unsealed checkpoint):** the local intent buffer is ignored (the sealed handoff already has the authoritative `Goal:` and `Next:`).
2. **Newer unsealed checkpoint exists (crash / `kill -9`):**
   - `Last checkpoint:` shows age, UTC clock, source, event, branch, changed files, captured checks (D1), and up to 5 open task titles (`open tasks: ...`) if present.
   - If the local intent file on the same machine has a prompt newer than the last sealed handoff on the same branch, the CLI appends one local-only line inside `<hypher-memory>`:
     `Local last prompt (never uploaded, <age> ago): <sanitized snippet>.`
   - Once a new `hypher seal` succeeds on that branch, the local prompt and completed tasks for that branch are cleared.

---

## E. Subagent slice (same-tool check row 6)

`docs/PLAN.md` requires: *"A main session delegates a task to a subagent → The subagent's decisions and evidence land in the ledger; Hypher never directs the subagent."*

- **Problem:** A subagent in Claude Code shares the same worktree and hooks (`PostToolUse` / `PostToolUseFailure`), or writes via MCP `record_ops`, but carries its own `session_id` and terminates before the parent session's `Stop` hook fires.
- **Design:**
  - Hook-captured evidence in `~/.hypher/state/evidence/<sha256(root)>.json` is already keyed by `(worktreeRoot, branch)`, so any allowlisted check a subagent runs is automatically merged when either the subagent or the parent seals.
  - Subagent decisions written through `record_ops` use the same `idempotencyKey` and optimistic `baseRevision` concurrency model verified in M2 (`ledgerFold.ts`), so concurrent parent + subagent writes merge without silent loss and flag genuine conflicts as disputes.
  - Claude Code's `SubagentStop` hook (if present on the recorded binary) may record a passive checkpoint (`event: "SubagentStop"`) without blocking (`decision: "block"` is **never** returned on `SubagentStop` so Hypher never hijacks or loops a subagent).

---

## F. Slices and acceptance bar

1. **Slice 1 (Fixture + local intent store):** Capture real sanitized `TodoWrite`/`TaskCreate`/`UserPromptSubmit` hook payload fixtures on the owner's Mac; implement `packages/hypher-cli/src/intent.mjs` (`0600` storage, secret scan, TTL, clear-on-seal) + privacy canary tests.
2. **Slice 2 (Checkpoint open tasks + local prompt line):** Add optional `openTasks?: string[]` to `handoffCheckpoint.ts` (strictly bounded, secret-scanned, documented in `WHAT-LEAVES.md` + `whatLeaves.test.mjs`, wire-compatible fallback for older servers); render local-only prompt line in `resumeHere` when an unsealed checkpoint is newer than the last seal.
3. **Slice 3 (Subagent passive checkpoint + harness probe):** Add `SubagentStop` passive checkpoint (non-blocking) and a `baton:harness` scenario verifying that a destination names the open task from a crash checkpoint without inventing status.
4. **Closure:** Harness run green + one owner `kill -9` Mac run with saved transcript and `hypher status` output (November 14, 2026 Decision 6).
