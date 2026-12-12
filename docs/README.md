# Documentation

**[PRODUCT.md](PRODUCT.md)** is the only place to set direction or choose the next task. [PLAN.md](PLAN.md) tracks implementation, known gaps and recorded runs.

| I need to… | Read |
|---|---|
| Try Hypher on a real restart | [Two-session test](PRODUCT.md#two-session-test) · [Client setup](doors/README.md) · [Data sent by the CLI](../packages/hypher-cli/WHAT-LEAVES.md) |
| Change or review the repo | [Agents](../AGENTS.md) · [Verification](../VERIFY.md) · [Review](../REVIEW.md) |
| Understand the handoff | [Events](../hypher-web/docs/agent-handoff.md) · [Structured save and resume](../hypher-web/docs/codex-claude-handoff.md) · [Cursor](../extensions/cursor/README.md) |
| Review risk or reproduce a check | [Injected content](planning/Injected-Context-Security-Review.md) · [Git scenarios](planning/Truth-Check-Corpus.md) · [Mac proof script](doors/mac-proof-script.md) |
| Change the UI or release the CLI | [Web styling](../hypher-web/STYLING.md) · [Design tokens](design-tokens.md) · [CLI releases](../packages/hypher-cli/RELEASING.md) |

## Historical references

Use these to understand earlier tradeoffs. Check the code for today's behavior. None of the milestone lists, prompts or launch gates assigns work.

- [Mac run reports](planning/Baton-Just-Works-Goal.md), [decision ledger](planning/M2-Decision-Ledger-Design.md), [flight recorder](planning/M3-Flight-Recorder-Design.md) and [command evidence](planning/M3b-Evidence-Design.md)
- [Earlier launch proposal](planning/Launch-Plan.md) and [engineering audit](../plans/README.md)
- [Earlier strategy and implementation plans](https://github.com/litterthanlit/hypher/tree/9296093cb7f981da624fee4268adfd30f5b66cb3/docs/planning), including [Astra](https://github.com/litterthanlit/hypher/blob/9296093cb7f981da624fee4268adfd30f5b66cb3/docs/planning/Astra-Plan.md), [Baton](https://github.com/litterthanlit/hypher/blob/9296093cb7f981da624fee4268adfd30f5b66cb3/docs/planning/Baton-Implementation-Plan.md), [intent capture](https://github.com/litterthanlit/hypher/blob/9296093cb7f981da624fee4268adfd30f5b66cb3/docs/planning/M3b-Intent-Design.md) and [distillation](https://github.com/litterthanlit/hypher/blob/9296093cb7f981da624fee4268adfd30f5b66cb3/docs/planning/M4-Distillation-Codex-Design.md)

For offline history use `git show 9296093:docs/PLAN.md` or substitute the original path.
