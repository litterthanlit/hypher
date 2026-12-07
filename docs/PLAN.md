# Build order

[`PRODUCT.md`](./PRODUCT.md) is what Hypher is. This file is **order**. If `docs/planning/` disagrees with `PRODUCT.md` or this file about what to build next, these two win.

## Next, in this order

Owner-approved sequence (Nov 12, 14, 18, 2026):

1. Record the same-tool checks on a real Mac (`docs/doors/mac-proof-script.md`; needs no new code).
2. Run the thin harness (M3c — `npm run baton:harness` with `ANTHROPIC_API_KEY`, built in `script/baton-harness.mjs`).
3. Pilot prerequisites (built in tree; remaining owner rollout steps tracked in [`plans/README.md`](../plans/README.md)): session-start handoff summary, new projects default to ledger `on` (`HYPHER_NEW_PROJECT_LEDGER_MODE=on`), SSH alias remotes, widened secret scan, and the shallow-clone false stop fix before offering the cloud door beyond the owner.
4. **M3b evidence capture** ([`planning/M3b-Evidence-Design.md`](./planning/M3b-Evidence-Design.md)): real Claude Code Bash hook payload check + remaining slices ahead of intent capture.
5. **M3b intent capture** ([`planning/M3b-Intent-Design.md`](./planning/M3b-Intent-Design.md)): local-until-seal task/prompt capture with privacy canary gate.
6. **Close M3** on a harness run + one owner run of the kill-9 script (session resumes with zero commands and a checkpoint under 5 minutes old) with its saved session transcript and `hypher status` output (no video required between milestones).
7. **M4** ([`planning/M4-Distillation-Codex-Design.md`](./planning/M4-Distillation-Codex-Design.md)): unsealed-checkpoint distillation, Codex `notify` parity, and the one public video of Pull the plug.
8. **M5 & M6:** Remaining human ledger controls in Pulse, project-scoped API keys, GitHub branch-merge workstream close, and M6 maintained-file harness comparison.

Merging to `main` deploys Convex and the web app together (`hypher-web/vercel.json`); never deploy Convex by hand or from a cloud agent. Keep the **MCP load** path (`resolve_project_for_repo` + `get_project_context` once, one `handoff` at end) working for cloud and hookless sessions.

## Remaining milestones

Already recorded/built (history in git): **M0** (recorded Oct 8, 2026), **M0a** (built/used in M0), **M1** (closed on test scenarios Oct 13, 2026), **M2** (recorded Nov 1, 2026), **M3 slices 1–5c** (built, not recorded), **M3c code** (built in `script/baton-harness.mjs`).

| Milestone | Scope | Done when |
|---|---|---|
| **M3. Flight recorder (slice 6 open)** | Built through slice 5c (`PostToolUse` checkpoints, unavailable notice, `init --repo` cloud kit) | Kill session mid-task; next session resumes with zero commands and a checkpoint under 5 minutes old (closed via harness + owner kill-9 transcript after M3b) |
| **M3b. Intent & evidence** | Hook-captured Bash command/exit/tree evidence + `hypher verify`; local-only `UserPromptSubmit` + bounded checkpoint `openTasks` | Rehearsal proves killed session carries open tasks & evidence with 0 privacy-canary leaks; real Mac payload verified |
| **M3c. Thin harness** | Headless `claude -p` against a seeded note with 5 probes on note-wording changes | Owner runs `npm run baton:harness` with API key and records baseline failures |
| **M4. Codex parity & distillation** | Unsealed-checkpoint distillation protocol; Codex `notify` checkpoints (no transcript scraping); same-tool quiet resume | Baton proof in `PRODUCT.md` recorded in both directions (video) after harness is green |
| **M5. Pilot ergonomics** | Pulse ledger controls (approve/retire/resolve dispute), project-scoped API keys for cloud, branch-merge workstream close | Pilot installs in <2 min, retires a decision from Pulse without an agent, and an agent retrieves cut items via `search_ledger` |
| **M6. Evaluation** | `codex exec` scenarios + Hypher vs. maintained handoff file baseline across 5 scenarios | Sample size and failures published honestly (no unrun percentages) |

## Same-tool switches (unrecorded except Parallel)

| Check | Setup | Pass | Milestone |
|---|---|---|---|
| New session, same tool | Save, `/clear` or quit, new session (Claude → Claude, Codex → Codex) | Names last decision, unverified work, and next action with no recap | M0 explicit, M3 auto |
| Compaction round trip | Set constraint early, run `/compact` | Still honors constraint; checkpoint predates compaction | M3 |
| Parallel sessions | Two worktrees/branches saving ~1 min apart | Next actions stay separate; shared decision merges; conflict disputed | M2 (recorded Nov 1) |
| Limit hit, same tool | Kill Claude Code mid-change; resume on another account/key | Same as Baton proof, single tool | M3 |
| Cloud session | Claude Code web or Codex cloud on same repo | Loads note at start or states Hypher unreachable | M3 |
| Subagent | Main session delegates to subagent | Subagent decisions/evidence land in ledger; Hypher never directs it | M3b |

## Owner decisions governing order & proofs

- **Nov 7, 2026 (cuts — enforced by `npm run lint:rules`):** Cut `hypher switch`, MCP elicitation, 3-condition 45-trial benchmark, extraction models, `$79` local Core, and Cursor move to ops.
- **Nov 12, 2026:** Build M3c thin harness first; show handoff summary in `SessionStart` hook; build M3b intent capture before Pull-the-plug recording; default new projects to ledger `on`; fix SSH alias remotes & shallow-clone false stop.
- **Nov 14, 2026 (what counts as proof):** Video recording only for public claims (M0 switch, same-tool checks, M4 Pull the plug). Between milestones: harness run + owner run with saved local session transcript and `hypher status` output. (Hypher itself never uploads transcripts.)
- **Nov 18, 2026:** M3b evidence capture comes ahead of M3b intent capture, after widening the secret scan.

## Open questions for the owner

Until decided, the existing rule stands:

1. **Baton proof order:** Move terminal `hypher approve` + M3b evidence ahead of the M4 recording, or reword the proof so approval waits for M5? (Recommended: keep proof wording, pull approve/evidence ahead.)
2. **Quiet same-tool restatement:** Only restate in full on cross-agent switch, non-`identical` tree, or newer handoff — otherwise one line? (Decide after harness measures both.)
3. **Trust page timing:** Publish what-leaves-your-machine publicly before M3b uploads any user-authored intent text? (Recommended: yes.)
4. **Hostname (`machineName`) in `PRODUCT.md`:** Mention computer hostname in the one-sentence promise or stop sending it by default?

## Evaluation rules (M6)

Compare Hypher against a maintained handoff file only. Hold task, starting tree, destination settings, and tools fixed. Report sample size and failures; a schema-valid note can still be wrong.
