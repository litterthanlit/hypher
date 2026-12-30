# Documentation

**[PRODUCT.md](PRODUCT.md)** sets direction and boundaries. **[PLAN.md → Active sequence](PLAN.md#active-sequence)** is the single work queue. **[EVIDENCE.md](EVIDENCE.md)** holds past results, recorded runs and parked work.

| I need to… | Read |
|---|---|
| Understand the proof-first plan | [What a builder sees](PRODUCT.md#what-you-see) · [Rivals and risks](PLAN.md#why-proof-and-what-could-end-it) · [The one-day comparison](PLAN.md#the-one-day-comparison) |
| Look up Council, now parked | [Guest-access example](../prototype/council/README.md) · [Why it’s parked](PLAN.md#first-council) · [What the rehearsal proves](EVIDENCE.md#council-rehearsal) |
| Understand cloud review | [What happened on #221](PLAN.md#cloud-baseline) · [First acceptance cases](PLAN.md#first-change) · [Trial boundaries](PLAN.md#cloud-trial) |
| Use the private local pilot | [Mac app](../prototype/mac/README.md) · [Terminal reviewer](../prototype/pr-review/README.md) · [Local results](EVIDENCE.md#local-pilot-evidence) |
| Try project memory | [Two-session test](EVIDENCE.md#continuity-checklist) · [Client setup](doors/README.md) · [Data sent by the CLI](../packages/hypher-cli/WHAT-LEAVES.md) |
| Change or review the repo | [Agents](../AGENTS.md) · [Verification](../VERIFY.md) · [Review](../REVIEW.md) |
| Understand the handoff | [Events](../hypher-web/docs/agent-handoff.md) · [Structured save and resume](../hypher-web/docs/codex-claude-handoff.md) · [Cursor](../extensions/cursor/README.md) |
| Review risk or reproduce a check | [Injected content](planning/Injected-Context-Security-Review.md) · [Git scenarios](planning/Truth-Check-Corpus.md) · [Recorded runs](EVIDENCE.md#recorded-runs) |
| Change the UI or release the CLI | [Web styling](../hypher-web/STYLING.md) · [Design tokens](design-tokens.md) · [CLI releases](../packages/hypher-cli/RELEASING.md) |

## Historical references

Use these to understand earlier tradeoffs. Check the code for today's behavior. None of the milestone lists, prompts or launch gates assigns work.

- [Mac run reports](planning/Baton-Just-Works-Goal.md), [decision ledger](planning/M2-Decision-Ledger-Design.md), [flight recorder](planning/M3-Flight-Recorder-Design.md) and [command evidence](planning/M3b-Evidence-Design.md)
- [Earlier launch proposal](planning/Launch-Plan.md), [engineering audit](../plans/README.md), [Mac continuity checklist](doors/mac-proof-script.md) and [original Cursor plugin design](https://github.com/litterthanlit/hypher/blob/7f08ef6124949b7826f022102a156fa8ccc46c01/docs/product/cursor-plugin-v1-spec.md)
- [Earlier strategy and implementation plans](https://github.com/litterthanlit/hypher/tree/9296093cb7f981da624fee4268adfd30f5b66cb3/docs/planning), including [Astra](https://github.com/litterthanlit/hypher/blob/9296093cb7f981da624fee4268adfd30f5b66cb3/docs/planning/Astra-Plan.md), [Baton](https://github.com/litterthanlit/hypher/blob/9296093cb7f981da624fee4268adfd30f5b66cb3/docs/planning/Baton-Implementation-Plan.md), [intent capture](https://github.com/litterthanlit/hypher/blob/9296093cb7f981da624fee4268adfd30f5b66cb3/docs/planning/M3b-Intent-Design.md) and [distillation](https://github.com/litterthanlit/hypher/blob/9296093cb7f981da624fee4268adfd30f5b66cb3/docs/planning/M4-Distillation-Codex-Design.md)

For offline history use `git show 9296093:docs/PLAN.md` or substitute the original path.
