# Agents

Read [docs/PRODUCT.md](docs/PRODUCT.md) first. It is the only product source of truth. If a Hypher note (the Builder Brief) disagrees with it, this file and `docs/PRODUCT.md` win.

Working promise: **Switch agents without starting over.** Hypher is project memory under coding agents: dump / capture → one note → writeback. A warmer next session and a switch to another agent are the same loop. Cursor already has the code. Memory does not transfer code or uncommitted files.

Build order: [docs/PLAN.md](docs/PLAN.md). Its "Next, in this order" paragraphs are the current order, and its "Status history" section holds the dated record this file carried until November 12, 2026. The planning docs each carry a status line saying whether they are live or history. Doc lock and revisioned save/resume are in the tree.

What is recorded, and what may be claimed:

- **The M0 switch is recorded** (October 8, 2026): Codex CLI 0.161.0 → Claude Code 2.1.294 → Codex on `litterthanlit/hypher-demo` with `@litterthanlit/hypher-cli` 0.1.2, in one repository on one Mac. Each destination's first reply restated the handoff, including the changed decision, and checked the working tree. The 0.1.1 run the same day failed that bar and is the honest failure.
- **The M2 parallel-sessions check is recorded** (November 1, 2026): two Claude Code 2.1.316 sessions with hypher-cli 0.2.0, in two worktrees of `litterthanlit/hypher-demo` on two branches. That project is the only one in ledger mode `on`; every other project behaves as with hypher-cli 0.1.8.
- **M1 is done on test scenarios only** (owner decision, October 13, 2026): fixtures for all eight truth-check verdicts and 1 false alarm in a chosen corpus of 57 scenarios. The rate on real resumes is not measured.
- **M3 is built through slice 5c and not recorded** (hypher-cli 0.3.2).
- Claim the M0 switch and the M2 check only on their recorded versions. Claim no other Baton proof: not "Pull the plug" (one recorded partial, October 9, 2026, not passed), the same-tool checks, another agentic tool, uninstall, or pilot install time. Unit tests and the rehearsal are not recordings.

Rules:

- Build from `docs/PLAN.md`, in its order. Do not start a step before the previous proof exists, except where `docs/PLAN.md` records an owner decision that says otherwise. On November 12, 2026 the owner decided two: the thin harness (M3c) is built first, and M3b's intent capture is built before the Pull the plug recording. On November 14, 2026 the owner decided what a proof is: a video recording only for something claimed in public (the switch, the same-tool checks, Pull the plug); between milestones, a harness run, plus an owner run with its saved session transcript where the harness cannot stand in for a real session. That transcript is the owner's own evidence file. Hypher still never uploads one. On November 18, 2026 the owner put M3b's evidence capture ahead of its intent capture, after the secret scan is widened.
- Claude Code and Codex connect with one command and a browser sign-in. Any other agentic tool is served through open standards (the `hypher` MCP server, an `AGENTS.md` block, or the `hypher` CLI in a shell), never a per-tool plugin.
- Do not implement canvas, pricing changes, local SQLite Core, plugins beyond Claude Code / Codex / Cursor, agent orchestration, `hypher switch` or any command that starts an agent, MCP elicitation for approvals, the Cursor plugin's move to ops, a three-condition benchmark, or a replacement coding harness (the last five cut on November 7, 2026).
- Before you say a change is done, run the checks [VERIFY.md](VERIFY.md) names for what you touched, and end the commit message with a `Verified:` line saying what you ran, or `Verified: none` and why.
- Never upload code, diffs, or transcripts.
- Do not rebuild Phase 1a or Phase 1b. Do not rebuild the canvas, daily digest, health rings, ambient ask, Notion import, or extra Pulse panels.

If Hypher MCP tools are connected, resolve this git remote with `resolve_project_for_repo`, then load `get_project_context` once at session start. Do not reload the full note every turn. Use the note for the last handoff, the current next move, and constraints that are not already in `docs/PRODUCT.md`. If that note is still a skeleton or heuristic dump echo, call `get_synthesis_input` once, compile identity JSON on your model from the returned prompt, then `write_project_memory` once. Skip when `needsSynthesis` is false. Hypher stores the note; it does not host the model and does not use MCP sampling. At session end, post one `handoff` with `post_agent_event`. If the repo is unmatched, point at Settings → Integrations. Do not invent status. Do not auto-mint a project.

When preparing a cross-agent handoff, structure it: current goal, constraints, decisions and reasons, reported completed work versus unverified work, blockers, next action, source references, and repository / branch / commit identity with dirty state as metadata. Save that proposal with `post_agent_event` (`proposal`, `expectedBaseRevision`, `idempotencyKey`). Use project-owned capture IDs for sourced decisions; otherwise label them agent reports. An approved decision needs a pinned decision capture, and a change names the decision it supersedes. Resume with `prepare_handoff` (`destination`, `currentRepo`), read the returned revision, then call `acknowledge_handoff` with its receipt. The destination must inspect the working tree. Do not claim code or uncommitted files were synced. An identical retry returns the original revision; a stale revision or changed body under the same key is rejected.

The Codex CLI ↔ Claude Code switch is recorded on Codex CLI 0.161.0 and Claude Code 2.1.294 with hypher-cli 0.1.2, in one repository on one Mac. Do not claim other versions, other tools, cloud sessions, or the Baton "Pull the plug" proof. Do not claim a benchmark result. Unit tests and the rehearsal are not recordings.

How, not what:

- Checking your own work: `VERIFY.md`. What a reviewer looks for: `REVIEW.md`
- Grok CEO bot: `docs/bots/hypher-ceo.md`
- Cursor plugin: `extensions/cursor/README.md`
- Handoff CLI: `hypher-web/docs/agent-handoff.md`
- Codex ↔ Claude explicit handoff: `hypher-web/docs/codex-claude-handoff.md`
- Baton design and milestones: `docs/planning/Baton-Implementation-Plan.md`
- Doors (Claude Code, Codex, Cursor, any other agent), the compatibility matrix, and the Mac proof script: `docs/doors/`
- UI styling: `hypher-web/STYLING.md`
- Planning detail: `docs/planning/`
