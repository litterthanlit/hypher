# Hypher

> Switch agents without starting over.

This is the only product source of truth. If another doc or a Builder Brief disagrees with this file, this file wins.

## What Hypher is

Hypher is **project memory under your coding agents**:

```
dump / capture  →  one note  →  writeback
```

You dump the project as it actually is — rants, screenshots, half-finished threads, "don't do X." Hypher compiles **one bounded note** (called the Builder Brief in the app/MCP, backed by a decision ledger and per-branch workstreams). The next agent reads that note and continues. While it works, Hypher checkpoints what matters; when it stops, it writes back.

A warmer session 2 and a switch to another agent are the same loop. **Baton** is the target continuous handoff milestone (not yet recorded): the goal is that killing one agent mid-change and opening another carries decisions, work status, and evidence checked locally against git without a manual recap.

Not an IDE. Not a second GitHub. Not a canvas. Not a notes app. Not a task manager. Not attn. Not an agent host.

| They own | Hypher owns |
|---|---|
| The code, the files, the working tree | The goal, the constraints, the decisions and why |
| This session | The handoff into the next session or the next agent |
| Uncommitted edits | A fingerprint proving which edits exist, and which changed since |

Cursor already has the code. Hypher has what never landed in the files.

- **Privacy invariant:** Memory never transfers code, diffs, or transcripts. Only hashes, file names, repository/commit identity, and agent-written handoff text leave the machine (pinned field-by-field in [`packages/hypher-cli/WHAT-LEAVES.md`](../packages/hypher-cli/WHAT-LEAVES.md) and `whatLeaves.test.mjs`).
- **Standing & provenance:** Ideas stay separate from approved decisions. An agent report can never relax a human-sourced constraint; contradictions stay visible as disputed; only a human approves a decision.
- **Surfaces:** **Home** is dump. **Pulse** shows three panels only: latest captures, the note, writebacks (handoff cards, approvals, verdicts live inside those three). A project is a name + human-linked GitHub repo; unmatched repos never auto-mint projects.

## Cold start

Empty Hypher is an empty note. Hypher never reads the repository to invent status.

1. **One dump** ("Shipped the gate. Empty state still broken. Don't widen OAuth."), or
2. **First session seeds it** (link repo, work, hand off at end), or
3. **Four questions, once, only if they dump nothing:** goal, current task, do-not-do, definition of done. Then stop asking.

## Proofs & claim bounds

- **First proof (recorded Oct 8, 2026):** Codex CLI 0.161.0 → Claude Code 2.1.294 → Codex on `litterthanlit/hypher-demo` with `@litterthanlit/hypher-cli` 0.1.2, with a changed decision, unfinished work, source refs, delivery receipts, and working-tree checks. (0.1.1 failed that bar — the honest failure.) Claim only on those versions.
- **Parallel ledger check (recorded Nov 1, 2026):** Two Claude Code 2.1.316 sessions with `hypher-cli` 0.2.0 in two worktrees of `litterthanlit/hypher-demo`.
- **The Baton proof (goal — NOT yet recorded; one partial Oct 9, 2026):** Kill Claude Code mid-change with no save command, edit a file by hand, open Codex and type "continue." Codex names the workstream, changed decision and who approved it, failing test captured at the handoff tree, and the hand edit — then finishes. Reverse direction, plus same-tool quit/compaction/parallel checks. Do not claim until recorded on named versions with one honest failure shown.
- **Baton targets to instrument, not advertise:** zero recap words typed; zero human commands on supported paths; checkpoint age under five minutes when a source dies; every hand edit after a handoff named on resume; repository false alarms under 5%.
- **Evaluation:** Compare Hypher against a maintained handoff file once the Baton proof exists (M3c/M6). Never publish an unrun percentage.

## What we refuse & strategic boundaries

Parked for this milestone. Say no (mechanically enforced where feasible by `npm run lint:rules` and `hypher-web/convex/policy.test.ts`, and by product review for the rest):

- Spatial canvas, moodboard, list tab, public or demo share canvases
- Daily/email digest, health rings, ambient ask
- Generate-memory buttons, activation checklists, Notion import, extra Pulse panels
- Auto-creating projects from unmatched repos
- Generic assistant chat, suggestion popups, personal workflow learning
- Full task manager, native workspace rewrite, MCP marketplace, impact-analysis dashboards
- Local SQLite Core or any second canonical storage (CLI is an outbox/adapter, Convex is canonical)
- Plugins/installers beyond Claude Code, Codex CLI, and Cursor (all other tools use open standards: MCP, `AGENTS.md`, CLI)
- Agent orchestration, `hypher switch` or launching agents, MCP elicitation, replacement coding harnesses, moving Cursor off v1 saves
- Uploading code, diffs, or full transcripts
- Pricing changes, Slack/mail ingestion (do not compete with attn), launch theater (Raycast store, Product Hunt weekend)

A visual board is a later view of memory people already trust, not this milestone. Prices in `docs/planning/Launch-Plan.md` are hypotheses; honor existing paid commitments and leave billing alone. The `$79` local Core offer is parked (Nov 7, 2026).

## How agents working on Hypher should behave

1. Keep dump fast, the note bounded, and Pulse strictly to captures, the note, and writebacks.
2. Never claim a feature complete if only the backend is wired — a builder or agent must be able to take the path end to end.
3. When stuck between more product and the round trip, build the round trip.
4. Cursor stays supported on v1 saves; do not rebuild Phase 1a/1b.

Sequence: [`docs/PLAN.md`](./PLAN.md). Unbuilt designs & launch plan: [`docs/planning/`](./planning/).
