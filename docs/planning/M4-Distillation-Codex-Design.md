# M4 design: unsealed-checkpoint distillation, ledger compaction, and Codex parity

November 19, 2026 · [PRODUCT.md](../PRODUCT.md) · [PLAN.md](../PLAN.md) · [Ledger runbook](../../hypher-web/docs/agent-handoff.md) · [M3b evidence design](M3b-Evidence-Design.md) · [M3b intent design](M3b-Intent-Design.md) · [Injected context security review](Injected-Context-Security-Review.md) *(M2 historical design archived in git at `1b3c6ae`)*

**Status, November 19, 2026: live design (WS-4.3).** [`docs/PRODUCT.md`](../PRODUCT.md) and [`docs/PLAN.md`](../PLAN.md) win. Per `docs/PLAN.md` M4 row: *"A design pass first: what a destination does with unsealed checkpoints, an interrupted task list, and a diff, before any code."*

---

## A. What M4 must prove

From [`docs/PRODUCT.md`](../PRODUCT.md) (*The Baton proof*):

> *"Claude Code is mid-change. Kill it — no save command. Edit a file by hand. Open Codex and type 'continue.' Codex names the workstream, the changed decision and who approved it, the failing test captured at the handoff tree, and your hand edit. Then kill Codex and do it back in Claude Code."*

No second hosted model call is allowed (`docs/PRODUCT.md`: *"Hypher stores the note; it does not host the model and does not use MCP sampling"*). Distillation happens inside the destination agent's first turn using the structured facts Hypher already captured.

---

## B. Unsealed-checkpoint distillation protocol (destination side)

When the destination starts and `resumeHere` detects a **newer unsealed checkpoint** (`checkpoint.capturedAt > handoff.savedAt`), the destination has four distinct inputs:

1. **Last sealed ledger state** (`Constraints`, `Disputes`, `Decisions` with `approved; pinned decision` / `human-sourced` / `agent report` standing, `Goal`, `Next`).
2. **Local truth check (`Tree:` line)** comparing the working tree now against the handoff tree (e.g., `edited-since` naming the builder's hand-edited file, or `behind`/`diverged` emitting `Stop:`).
3. **Unsealed crash checkpoint (`Last checkpoint:` line)**: age, UTC clock, source agent, event (`PostToolUse`, `PostToolUseFailure`, `Stop`, `SubagentStop`), branch, changed files at crash time, hook-captured checks (`capturedBy: "hook"` with exit code and tree), and (after M3b intent) bounded `openTasks`.
4. **Local-only last prompt line** (same machine only, never uploaded, cleared on next seal).

### Deterministic first-turn rules for the destination
Instead of asking Hypher to summarize code diffs on a server, `handoffNote.ts` / `ledgerNote.ts` emit one concise distillation directive when an unsealed checkpoint is present:

1. **Always use full `NOTE_FIRST_REPLY`** (never `NOTE_FIRST_REPLY_QUIET`, even on a same-tool resume; D4 already enforces `!checkpoint` before enabling quiet mode).
2. **Inspect changed files before acting:** If `Tree:` names files changed since the last seal OR `Last checkpoint:` names uncommitted files not covered by the last seal, the destination inspects `git status` / `git diff` locally and compares what is on disk against the standing decisions in the note.
3. **State five facts in the first reply:**
   - Workstream / branch and last sealed goal.
   - Standing decisions (explicitly naming any `approved; pinned decision` or open dispute).
   - Latest captured check (`<command> exit <code>`, noting whether its tree matches now or is stale).
   - Unsealed checkpoint state (open tasks if present, and any hand edits on disk since the checkpoint).
   - Proposed next action (asking the builder first if a hand edit contradicts a decision, if a dispute is open, or if `Tree:` says `Stop:`).
4. **Promote distilled state on the next seal:** When the destination finishes its turn or seals, `record_ops` / `hypher seal` writes a fresh sealed revision that supersedes the unsealed checkpoint; completed tasks close via `task.upsert`, stale evidence is replaced by newly run checks, and the local intent buffer clears.

---

## C. Ledger distillation and compaction without breaking the append-only log

Over weeks of work on a single project, `handoffOps` grows and `ledgerItems` accumulates retired and older active items.

### Invariants that must never change
- **`handoffOps` stays strictly append-only** (`docs/planning/M2-Decision-Ledger-Design.md`). History is never rewritten or deleted except when the entire project is deleted (`cascadeDeleteProject`).
- **Retired items never reappear by prose** in the rendered note — only as `Replaces d-N`.
- **Standing priority in `renderLedgerNote` stays strict:** human constraints → agent constraints → open disputes → approved decisions → active agent decisions (newest first), with an explicit `N more ... (ids)` line when truncated under `NOTE_BUDGET` (9,000 chars).

### Compaction & retrieval strategy
1. **Retrieval for cut items (already shipped in WS-3.4):** Agents call `search_ledger` over MCP (`includeRetired: true` optional) to look up any decision cut by `NOTE_BUDGET` or cited in `Replaces d-N`.
2. **Fold checkpoints (already shipped in `ledgerCheckpoints`):** Incremental fold continues from the latest `ledgerCheckpoints` snapshot instead of replaying the full `handoffOps` log on every write.
3. **Human retirement & branch closure:**
   - Builders retire stale decisions in one click in Pulse or via `hypher retire d-N` (already shipped in WS-3.2 / WS-3.3).
   - In M5, a merged GitHub PR matching a workstream branch marks that workstream archived/closed so inactive branches stop competing for attention in Pulse while staying searchable in the log.

---

## D. Codex CLI parity and Cursor boundary

### Codex CLI parity
| Capability | Claude Code today | Codex CLI today | M4 parity plan |
|---|---|---|---|
| `SessionStart` note injection + `systemMessage` | Shipped | Shipped (`hypher-cli` hook) | Keep identical renderer (`handoffNote.ts` / `ledgerNote.ts`). |
| `Stop` checkpoint + one-shot seal ask | Shipped | Shipped | Keep identical `recordCheckpoint` + `sealRequest`. |
| `PostToolUse` / `PostToolUseFailure` (file edits, Bash evidence, task list) | Shipped (edits + Bash evidence; task list in M3b) | Not exposed by Codex CLI hooks | Use Codex `notify` hook (when available on the target Codex version) to record mid-session checkpoints with tree hash + changed files; record exact Codex CLI version in `docs/doors/README.md`. Keep Bash evidence agent-reported on Codex until Codex exposes tool-completion hooks with command/exit status — never scrape private Codex transcripts. |
| `hypher verify` / `hypher approve` / `hypher retire` | Shipped | Shipped | Identical CLI commands; works in any shell. |

### Cursor boundary (locked by November 7, 2026 cut)
- Per `docs/PLAN.md` (*Cuts, November 7, 2026*), **do not move the Cursor plugin to `record_ops`**. Cursor stays supported via v1 saves (`post_agent_event`), which the server already diffs into ledger ops when a project's ledger mode is `on`.
- Cursor's `session-start.mjs` and `session-end.mjs` continue using the shared `hypher-git` truth check and `secretScan` vendor copies.

---

## E. Same-tool quiet resume (D4) and M4 recording gate

1. **D4 (`HYPHER_QUIET_SAME_TOOL=1`):** Already implemented behind an opt-in flag (`NOTE_FIRST_REPLY_QUIET` used only when `sameTool && verdict.kind === "identical" && !checkpoint && !notice && openDisputes === 0`) and covered by `npm run baton:harness -- --mode same-tool-quiet`.
   - Before making quiet same-tool default, run `baton:harness --mode same-tool-quiet` against live Claude API + real owner runs to verify the destination still respects constraints and never claims code was transferred.
2. **Pre-recording prerequisites (all must be green before shooting the M4 video):**
   - `Injected-Context-Security-Review.md` guards merged and tested (WS-4.1, done).
   - M3b intent capture built and verified with privacy canary tests.
   - `baton:harness` green on the unsealed-checkpoint distillation scenario (failing hook-captured test + approved decision + hand-edited file + open task).
3. **M4 Pull the plug video proof (Decision 6):**
   - Recorded once in public quality, both directions (Claude Code → `kill -9` → hand edit → Codex → `kill -9` → Claude Code) on exact recorded client versions, showing all five distilled facts in each destination's first reply.
