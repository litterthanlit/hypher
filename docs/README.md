# Docs

**[PRODUCT.md](./PRODUCT.md) is the only product document.**

Everything else here is how, not what:

- [PLAN.md](./PLAN.md) — future plan (order, not a second product)
- [Hypher-Pre-Launch-Playbook.md](./Hypher-Pre-Launch-Playbook.md) — door for older agent instructions; points here
- [bots/hypher-ceo.md](./bots/hypher-ceo.md) — Grok CEO persona (judgment, not a second product)
- [product/cursor-plugin-v1-spec.md](./product/cursor-plugin-v1-spec.md) — Cursor plugin contract
- [design-tokens.md](./design-tokens.md) — UI tokens
- [WHAT-LEAVES.md](../packages/hypher-cli/WHAT-LEAVES.md) — field-by-field list of what `@litterthanlit/hypher-cli` sends to Hypher

## Planning docs and their status

Status as of November 6, 2026. Each file carries the same line at its top. "Live" means build from it after `PLAN.md`. "History" means read it for why, never for what to build.

| File | Status | Read it for |
|---|---|---|
| [Baton implementation plan](./planning/Baton-Implementation-Plan.md) | Live design; order in `PLAN.md` | The flight recorder, ledger, auto-resume, truth check, doors, data model |
| [M3 design](./planning/M3-Flight-Recorder-Design.md) | Live; slices 1 to 5c built, recording open (since November 12, 2026 it waits for intent capture) | Checkpoint cadence, the cloud kit, the recording script |
| [M3b evidence design](./planning/M3b-Evidence-Design.md) | Live design (Plan 013 + D1) | Hook-captured Bash evidence, secret scan, explicit empty-evidence line, `hypher verify` |
| [M3b intent design](./planning/M3b-Intent-Design.md) | Live design (pre-M3 slice 6) | Local-until-seal task list and prompt capture, privacy canary, subagent writeback |
| [M4 distillation and Codex parity](./planning/M4-Distillation-Codex-Design.md) | Live design (pre-M4) | Unsealed-checkpoint distillation, ledger compaction, Codex parity, Pull the plug recording bar |
| [Injected context security review](./planning/Injected-Context-Security-Review.md) | Live design (pre-M4) | Threat model and guards for cross-agent `additionalContext` and `systemMessage` |
| [M2 design](./planning/M2-Decision-Ledger-Design.md) | Done, recorded November 1, 2026 | Ops, fold, disputes, the v1 compatibility view |
| [Truth-check corpus](./planning/Truth-Check-Corpus.md) | Live | The false-alarm gate `npm run test:cli` enforces |
| [Launch plan](./planning/Launch-Plan.md) | Live | Gates, messaging, the pricing hypothesis, the checklist |
| [Baton, just works: goal brief](./planning/Baton-Just-Works-Goal.md) | Done; the record | The five Mac runs and what each showed |
| [Handoff gap analysis](./planning/Handoff-Gap-Analysis.md) | History | Why M0 to M2 were shaped as they were |
| [Implementation plan](./planning/Hypher-Implementation-Plan.md) | History | The September 2026 spike plan |
| [Business plan](./planning/Hypher-Business-Plan.md) | History, except the decision gate and the before-charging list | Pilot targets |
| [Astra Plan](./planning/Astra-Plan.md) | History | Strategy and the decision history |

Direction is locked in [PRODUCT.md](./PRODUCT.md) and [PLAN.md](./PLAN.md). The gaps found on November 6, 2026 and the cuts applied on November 7, 2026 are in `PLAN.md`. So are the review of November 12, 2026, its decisions, and the order it changed. None of these files is a shipped adapter or a second product document.
