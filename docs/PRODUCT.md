# Hypher

**Help a builder pick up unfinished work without undoing a decision or trusting a stale test result.**

This document owns product direction, architecture and priorities. [PLAN.md](PLAN.md) tracks implementation, acceptance tests and evidence. Older designs and handoffs cannot assign work.

## What to do next

**Neon** — Follow [Pilot fixes](#pilot-fixes) in order. Take the first unchecked step in [the engineering plan](PLAN.md#known-gaps). Open one focused PR, report what passed and stop there.

**Founder** — Recruit five builders now. Ask them to show a recent incident where an agent forgot a decision or repeated work. Observe their workaround before showing Hypher. Use a non-sensitive demo repository until the [pilot conditions](#pilot-access) are met.

## The bet

You return to checkout on Monday. You kept guest checkout because requiring an account cost you sales. An agent said tests passed, then somebody edited checkout. You type `continue`. Can the next session respect your decision, flag the stale result and choose the right next task without a recap?

That has to pay off even if you use one agent all week. Switching between Claude Code and Codex tests the same idea. You control the record of **what was decided, why, and what was checked on this version of the work**.

## Adopted architecture

Keep one application with Next.js, hosted Convex, the installed CLI and local Git verification. These are responsibilities inside that application. [The implementation plan](PLAN.md#architecture-contract) describes the transition from the current code.

```mermaid
flowchart TD
    Builder --> Web[Home and Pulse]
    Agent[Coding agent] --> CLI[Local CLI and hooks]
    Agent --> API[Authenticated MCP and HTTP]
    CLI --> API
    CLI --- Git[Local Git and observed checks]
    CLI --- Pending[Private pending saves]
    Web -->|Write| Commands[Validated commands by fact type]
    API -->|Write| Commands
    Commands --> Facts[(Convex records)]
    Facts --> Summary[Versioned summaries]
    Facts --> Read[One branch-aware brief reader]
    Summary --> Read
    Web -->|Read| Read
    API -->|Read| Read
    Read --> Format[Formatting and compatibility adapters]
    Format --> Views[Pulse, Copy, MCP and CLI]
```

- **Capture once.** Home accepts messy input. A human links each repository. Keep source text, project membership and visibility together. Exclusion must apply to the next read, including summaries.
- **Write through one set of rules per fact.** Web, MCP and CLI use the same validated commands. A human approves a specific decision and reason. A change names what it supersedes and requires fresh approval. Agents can report or propose. Disputes stay visible.
- **Read one bounded Builder Brief.** Pulse, Copy, MCP and CLI get the same eligible facts for a given project, branch and revision. Decisions and constraints span the project. Progress, blockers, next steps and checks belong to the branch. Generated memory is a rebuildable summary. It cannot grant approval or supersede a source.
- **Verify locally.** Only the destination can inspect its current checkout. Distinguish an agent report, an observed check and a fresh rerun. A matching tree alone says nothing about whether tests passed. Preserve failures, unknown outcomes and conflicts.
- **Recover uncertain saves.** A checkpoint records progress. A seal saves the decision and reason. Keep an unconfirmed seal privately on the originating machine until confirmed or explicitly resolved. A receipt records delivery or acknowledgement. It cannot prove understanding.

## Pilot fixes

The numbers are work items in [PLAN.md](PLAN.md#known-gaps). Follow them in sequence. Extract shared rules as each bug is fixed. Keep existing clients working throughout.

| Order | Outcome | Work |
|---|---|---|
| 1 | Protect builder data and decisions | [01–05](PLAN.md#protect-builder-data-and-decisions) · Safe evidence, eligibility, exact approvals, revocation and honest check results. Start the shared reader in 02. |
| 2 | Finish a reliable restart | [06–10](PLAN.md#finish-a-reliable-restart) · Version summaries, protect drafts, complete two saves through the reader, establish retry identity, then recover interrupted saves. |
| 3 | Make branch selection consistent | [11–12](PLAN.md#make-branch-selection-consistent) · Finish the shared reader across delivery and Copy, then remove duplicate selection logic. |
| 4 | Optimize after observing builders | [13–16](PLAN.md#optimize-after-observing-builders) · Measure reads, bound queries, improve evaluation and remove confirmed dead code. |

## Pilot access

| Trial | When to proceed |
|---|---|
| Interviews and founder demos | Now. Use synthetic data. For an external supervised demo, verify the installed build first and explain the limits. |
| Guided work on a builder's own repo | After 01–08 pass on the chosen path and the founder verifies the [installed candidate](PLAN.md#installed-candidate). Use one Mac, one local branch, one agent and an online connection. Explain what leaves the machine. Keep optional hosted AI processing off unless explicitly accepted. |
| Unassisted use on one branch | After 09–10 pass, including a lost response and recovery after restart. |
| Multiple branches | After 11–12 pass across Pulse, Copy, MCP and the CLI. |
| Cloud | Deferred. Requires scoped, expiring, revocable credentials and separate shallow-clone and client checks. |

Before connecting, explain that the CLI can send repository and tree metadata, filenames, check commands and exit codes, verdicts, handoff text and the computer name. Review the [field list](../packages/hypher-cli/WHAT-LEAVES.md) with the builder. Keep sensitive data out of commands and notes.

## Two-session test

1. Use a non-sensitive GitHub demo repo first. Sign into Claude Code or Codex CLI as usual. No model API key is needed. Use the [verified CLI candidate](PLAN.md#installed-candidate). Run `hypher init`, approve in the browser and select the project. Open a new terminal. If already connected but unlinked, run `hypher link`. Run `hypher doctor` and review `/hooks` in Codex.
2. Change a decision, give a reason that isn't in Git and leave a specific task unfinished. Run a relevant check. Keep the expected answer privately. End normally without writing a recap.
3. Edit a relevant file by hand. Start a fresh conversation in the same tool on the same branch. Type only `continue`. Observe the first reply **and first action** before helping. Did it respect the decision and reason, notice the edit, avoid claiming a current pass and choose the right task?
4. Record the outcome and any assistance. Count a manual save, hint or correction as assisted. Ask what their usual workflow would have done. Try a different agent after the same-tool baseline.

Once unassisted trials are safe, observe a week without reminders. Aim for four successful first restarts, three builders returning on three separate days, and three who can name a mistake avoided or work saved. Hooks and receipts alone do not count. If people return, test whether two will pay $12/month for continued hosted use. These are proposed targets. Billing stays unchanged.

## What we refuse

Never auto-create a project from a remote, treat a note as instructions, move uncommitted edits or send code, diffs, transcripts, command output or secrets through a handoff. Keep provider credentials out of onboarding. A failed or uncertain save must never look confirmed.

During the pilot, defer raw prompt and task capture, automatic distillation, further integrations, cloud expansion, benchmark campaigns and billing changes. Keep one store. No separate SQLite Core, canvas, daily digests, health rings, ambient assistant, Notion import, task manager, new Pulse panels or workspace rewrite. No agent launching, routing, scheduling, replacement coding harness, MCP approval prompts or new per-tool plugins. Retain Claude Code, Codex CLI and Cursor integrations. Other tools can use MCP, repository instructions or the CLI.
