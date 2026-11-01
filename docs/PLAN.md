# Build order

[`PRODUCT.md`](./PRODUCT.md) is what Hypher is. This file is **order**.

Working promise: **Switch agents without starting over.**

This milestone is reliable continuation between two agents on the same local working tree. First pair: Codex CLI and Claude Code. Explicit handoff and resume come first; then Baton makes the handoff continuous, automatic, and verified. The loop stays dump / capture → one note → writeback. A warmer session 2 and a switch to another agent are the same job.

`docs/planning/` is the detail behind this sequence. If it disagrees with [`PRODUCT.md`](./PRODUCT.md) or this file about what to build next, those two win.

---

## Already in the product

Do not rebuild these to start the spike.

- **Phase 1a — done.** After a dump is assigned, and after a matched `handoff` / `build_log`, Hypher updates the note: summary, direction, decisions, constraints, next action. Same guts as `/api/project-memory/generate`. No Generate button. Receipts thicken the note without Accept. Accept stays for `question` and `suggestion`. GitHub `build_log`s stay signals.
- **Phase 1b — in the Cursor plugin.** `extensions/cursor/hooks/hooks.json` runs `session-start.mjs` and `session-end.mjs`. Automatic inject and hook writeback need `HYPHER_ACCESS_TOKEN` or `HYPHER_API_KEY` in the hook process. Hooks do not run on Cursor cloud agents. `/hypher-brief` and `/hypher-handoff` stay manual overrides.
- **MCP load — keep using it.** Cloud agents and any session the hooks miss call `resolve_project_for_repo`, then `get_project_context` once, and post one `handoff` at the end. [`AGENTS.md`](../AGENTS.md) carries that. Skipping it makes the next session cold.
- GitHub stays a signal. Unmatched repos do not mint projects. Pulse stays three things: latest captures, the note, writebacks.

Packet quality still matters. It is not the next coding slice.

---

## This milestone

### P0. Doc lock

This change. [`PRODUCT.md`](./PRODUCT.md), this file, and [`AGENTS.md`](../AGENTS.md) name the promise, the handoff contents, the first proof, what already works, and what is parked.

Done when: those three files tell one story, and they do not describe Codex or Claude adapters as shipped.

### Done. Integration spike

Codex CLI and Claude Code on one workspace. Same local working tree.

On each side, show three things: a useful checkpoint, storage, and delivery into a new session. Explicit save and resume are the path. Automatic checkpoints may be built and rehearsed under the M0a extension (owner decision, September 30, 2026), but count only where lifecycle support is verified on the recorded version. Use supported tools. Do not build on private transcript formats.

Record the exact client versions.

Acceptance: one real switch in each direction, including a changed decision and unfinished work, with source references and the correct destination project. The destination verifies branch, commit, and dirty state. Memory does not move code.

If a surface cannot do this, narrow the support list immediately. Do not wrap an unproven integration in UI.

Recorded October 8, 2026: Codex CLI 0.161.0 → Claude Code 2.1.294 → Codex on `litterthanlit/hypher-demo` with `@litterthanlit/hypher-cli` 0.1.2, both directions, with a changed decision and unfinished work. Each destination's first reply restated the handoff and checked the working tree. The 0.1.1 run the same day is the honest failure. The support list is those two CLIs on macOS; other versions are untested. Details: [`planning/Baton-Just-Works-Goal.md`](./planning/Baton-Just-Works-Goal.md).

### Then. Smallest round trip

Reuse the existing Convex app and MCP tools. Do not add a second database for this proof.

Active agent → structured proposal → Hypher validation and revision → durable memory → destination note → delivery receipt.

- The active agent proposes the handoff. It already has the conversation. No compulsory second model call on every switch.
- Every write has an idempotency key and an expected base revision. A stale write reconciles against the current revision.
- The proposal matches the handoff in [`PRODUCT.md`](./PRODUCT.md): goal, constraints, decisions and reasons, completed versus unverified work, blockers, next action, sources, repository / branch / commit, dirty state as metadata.
- Preparation records the destination and revision. A separate destination acknowledgment records that the agent reports reading the handoff; useful continuation still needs a real observed run.
- Reuse current MCP endpoints. Do not invent a second protocol beside them.

Tests that belong on this ticket: duplicate submission, stale revision, changed decision, wrong project, failed delivery.

The revisioned save and resume path lives on the existing Convex `handoffs` table and MCP (`post_agent_event` to save, `prepare_handoff` to prepare, `acknowledge_handoff` after the destination reads it). The latest structured snapshot is the Builder Brief; old note entries remain history. A simulated round trip covers failure cases. That is not the live proof.

Done when: Codex → Claude Code → Codex on one repo leaves a stored handoff with sources and a receipt, and the return trip carries the changed decision, without a manually written recap. Recorded October 8, 2026 (above): revisions 4 to 7 with receipts, and the return trip carried the changed decision. See [`hypher-web/docs/codex-claude-handoff.md`](../hypher-web/docs/codex-claude-handoff.md).

### Baton, in order

[`planning/Baton-Implementation-Plan.md`](./planning/Baton-Implementation-Plan.md) is the design. Each step ends in a proof, not a feature list. Do not start a step before the previous proof exists.

| Step | Work | Done when |
|---|---|---|
| M0. Honest explicit path | Handoff text in tool results; reject `FILL:` placeholders; tree-hash dirty fingerprint; any repository, not only this one; hook receipts do not mark a structured note stale; a revision diff in the note; `CLAUDE.md` imports `AGENTS.md` | Unit tests green, then the Mac recording above, with the handoff text visible in both transcripts. **Recorded October 8, 2026** (Claude Code 2.1.294, Codex CLI 0.161.0, hypher-cli 0.1.2) |
| M0a. Sign in, one command (pulled forward from M5 before the M0 recording) | Hypher sign-in accepts Claude Code and Codex (loopback callbacks, their client ID metadata documents); Settings → Integrations shows one command per tool; the MCP server carries the save and resume steps, so other repositories do not need the helper script; the repo's MCP configs no longer demand `HYPHER_API_KEY` | Unit tests green; the M0 Mac recording then uses this path: connect both apps once, save and resume by asking. Extended by the owner on September 30, 2026, still ahead of the M0 recording, with the thin slice of M1 (local truth check), M3 (Claude Code hooks, outbox, checkpoints), and M5 (`npx @litterthanlit/hypher-cli init`, one-click connect, uninstall) in [`planning/Baton-Just-Works-Goal.md`](./planning/Baton-Just-Works-Goal.md), served to any agentic tool through open standards. The M0 recording used this path; its own proofs (Pull the plug, same-tool checks, another tool, uninstall, pilot install time) are not passed and claim nothing (Pull the plug has one recorded partial, October 9, 2026). M2, the recorded M4 proof, and M6 stay in order |
| M1. Truth check | Verdicts (identical, committed since, ahead, edited since, rewritten, behind, diverged, wrong repository), `refs/hypher/*`, “what changed since”, evidence records | Fixtures for every verdict; false alarms under 5%. **Done on test scenarios** (owner decision, October 13, 2026): fixtures for all eight verdicts; 1 false alarm in a chosen corpus of 57 scenarios (1.8%, down from 12), no missed alarm or edit ([`planning/Truth-Check-Corpus.md`](./planning/Truth-Check-Corpus.md)). A chosen corpus is not real resumes, so the false-alarm rate on real resumes is not measured. Evidence records from explicit saves are in: an agent reports the checks it ran (command and exit code), each is bound to the working-tree hash at the save and labeled an agent report, and the next note says whether that tree still matches. Nothing re-runs a command. Unit-tested and rehearsed. The server side is deployed (web app and Convex) and `hypher-cli` 0.1.7 is on npm, checked October 9, 2026, but no live end-to-end run was made and nothing is recorded; the owner closed M1 without one |
| M2. Ledger and ops v2 | Decision ledger with stable IDs, retire, supersede, approve; workstreams per branch; server-side fold, rebase, and disputes; v1 snapshots diffed into ops | Two agents writing at once lose nothing; no silent constraint loss; v1 callers unchanged. **Recorded November 1, 2026** (Claude Code 2.1.316, hypher-cli 0.2.0; [`planning/M2-Decision-Ledger-Design.md`](./planning/M2-Decision-Ledger-Design.md), row 15): all six slices merged; their server parts are deployed and hypher-cli 0.2.0 is on npm. The shadow comparison on `litterthanlit/hypher-demo` was clean for all 15 saved revisions, including a live save that changed something; the project now runs in mode `on`, where a save and a resume went through the ledger, an agent read the ledger and wrote ops through `record_ops`, and two simultaneous `record_ops` calls both landed (design row 14, on production); 0.2.0 run from a checkout against production showed the ledger note and the whole ledger before it was released. The parallel-sessions check is recorded: two sessions in two worktrees on two branches saved about a minute apart, each kept its own next action, a decision both made merged into one item (a second take with the same two sessions), and two replacements of one decision were both marked disputed, with the second writer told to ask the user |
| M3. Flight recorder on Claude Code | `hypher` bridge and outbox; Claude Code plugin hooks; session-start injection including after compaction; seal on stop; `hypher init --repo` kit so cloud sessions get the same hooks; a "Hypher unavailable" notice when the network blocks it | Kill the session mid-task; a new session resumes with zero commands; checkpoint under 5 minutes old |
| M4. Codex parity | Codex kit, `notify` checkpoints, resume first; the destination distills checkpoints that were never sealed | The Baton proof in [`PRODUCT.md`](./PRODUCT.md), both directions, recorded |
| M5. Install and approve | `npx @litterthanlit/hypher-cli init` and uninstall (hooks, bridge, and anything M0a's two commands do not cover), keychain credential, one-tap approval, handoff card inside the Pulse writeback row, API keys scoped to one project for cloud environments | A pilot installs on their own repository in under 2 minutes |
| M6. Harness | Headless `claude -p` and `codex exec` scenarios, seeded-fact probes, maintained-file baseline | Sample size and failures published |

`hypher switch <agent>` comes after M5. It seals and starts the other CLI with a resume prompt. Nothing more.

#### Same-tool switches

A switch inside one tool is the same product and the most frequent case. Each check belongs to the milestone that makes it pass; that milestone is not done until its check is recorded too.

| Check | Setup | Pass | Milestone |
|---|---|---|---|
| New session, same tool | Claude Code works, saves, `/clear` or quit; a new Claude Code session starts. Repeat with Codex → Codex | The new session names the last decision, unverified work, and next action without a recap | M0 explicit, M3 automatic |
| Compaction round trip | A long Claude Code session sets a constraint early, then compacts | After compaction the session still honors the constraint; the checkpoint predates the compaction | M3 |
| Parallel sessions | Two sessions of the same tool on two branches or worktrees, saving within a minute of each other | Neither overwrites the other's next action; shared decisions merge; a real conflict shows as disputed | M2 |
| Limit hit, same tool | A Claude Code session is killed; a Claude Code session on another account or API key continues | Same as the Baton proof, one tool | M3 |
| Cloud session | A Claude Code web or Codex cloud session on the same repository | Loads the note at start, or says plainly that Hypher is unreachable | M3 |
| Subagent | A main session delegates a task to a subagent | The subagent's decisions and evidence land in the ledger; Hypher never directs the subagent | M3 |

### After the round trip. Evaluation

With/without stays secondary until that proof exists. M6 is where it runs.

Compare native context, a maintained handoff file, and Hypher. Hold the task, the starting tree, the destination settings, and the tools fixed inside each comparison. Report the sample size and the failures. A schema-valid note can still be wrong. Do not treat an unrun benchmark as a launch.

---

## Out of scope

Not this milestone:

- Canvas, moodboard, list tab, public or demo canvases
- Daily digest, email digest, health rings, ambient ask, extra Pulse panels
- Notion import, Generate-memory buttons, activation checklists
- Auto-minting projects from unmatched repos
- Pricing changes and new checkout offers
- Local SQLite Core, `packages/memory-core`, or a second canonical storage stack. The Baton bridge (`packages/hypher-cli`) is an outbox and adapter, not a store.
- Plugins or installers beyond Cursor, Claude Code, and Codex CLI
- Replacement coding harness or a host UI for two agents
- Agent orchestration inside Hypher. `hypher switch` starting one CLI with a resume prompt is the only launch.
- Uploading code, diffs, or full transcripts
- An always-on reasoning service
- Native Mac or iOS rewrite
- Slack or mail ingestion

---

## How to use this

| Read | For |
|---|---|
| [`PRODUCT.md`](./PRODUCT.md) | What Hypher is |
| This file | What to build next |
| [`planning/Baton-Implementation-Plan.md`](./planning/Baton-Implementation-Plan.md) | Baton design, data model, milestones |
| [`planning/Handoff-Gap-Analysis.md`](./planning/Handoff-Gap-Analysis.md) | Verified gaps behind M0–M2 |
| [`planning/Hypher-Implementation-Plan.md`](./planning/Hypher-Implementation-Plan.md) | Spike, storage, and evaluation detail |
| [`planning/Hypher-Business-Plan.md`](./planning/Hypher-Business-Plan.md) | Who it is for, and pricing hypotheses to leave alone |
| [`planning/Astra-Plan.md`](./planning/Astra-Plan.md) | Strategy history |
| [`bots/hypher-ceo.md`](./bots/hypher-ceo.md) | Ship-or-cut judgment after this file |

Next: Baton M3, the flight recorder on Claude Code (table above). Much of it shipped in the M0a extension (hooks, outbox, checkpoints, `init`), so it starts with a short design pass on what is missing (the `hypher init --repo` kit for cloud sessions, the unavailable notice) and ends in its proof, Pull the plug, recorded. M2 is recorded (November 1, 2026; design doc, row 15). Merging to `main` deploys Convex and the web app together; nobody deploys Convex by hand. M1 is closed on test scenarios (table above). The M0a extension's remaining recordings in [`doors/mac-proof-script.md`](./doors/mac-proof-script.md) (Pull the plug, same-tool switches, another tool, uninstall, pilot install time) can be recorded on the Mac at any time; each claims nothing until it is recorded. Pull the plug was tried once without a recording on October 9, 2026 (partial), then recorded once the same day as a partial (hypher-cli 0.1.5, not passed; [`planning/Baton-Just-Works-Goal.md`](./planning/Baton-Just-Works-Goal.md)), and 0.1.6 fixes what the recording showed. Do not deploy from a cloud agent.
