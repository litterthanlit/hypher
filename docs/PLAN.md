# Implementation and evidence

[PRODUCT.md](PRODUCT.md#what-to-do-next) owns the build order. This page is a reference for the code reviewed at `9296093` on December 12, 2026. A merge, a published package, a deployment and a successful user session are different events.

## What exists

| Path | Implementation and limits |
|---|---|
| Capture and Pulse | [Captures](../hypher-web/convex/objects.ts) update the [project note](../hypher-web/convex/projectMemories.ts). [Pulse](../hypher-web/src/components/ProjectPulse.tsx) includes a first-use form, ledger review, approvals, disputes and delivery status. |
| MCP load | For hosted MCP, use `resolve_project_for_repo` then `get_project_context` once. The [structured route](../hypher-web/convex/structuredHandoffs.ts) handles revisioned handoffs, delivery and acknowledgements. The [tool definitions](../hypher-web/src/lib/mcpTools.ts) include `search_ledger`. |
| Decisions | The [ledger](../hypher-web/convex/lib/ledgerEngine.ts) supports decisions, supersession, branch workstreams and evidence. [New project defaults](../hypher-web/convex/lib/ledgerDefaults.ts) depend on `HYPHER_NEW_PROJECT_LEDGER_MODE`. Check the actual project's mode. The demo proves nothing about a new account. |
| Local CLI | [Install](../packages/hypher-cli/src/commands/init.mjs), [hooks](../packages/hypher-cli/src/hooks/index.mjs), [checkpoint outbox](../packages/hypher-cli/src/outbox.mjs), [resume and seal](../packages/hypher-cli/src/session.mjs), [Git checks](../packages/hypher-git/index.mjs), doctor, uninstall, browser-confirmed approve and retire exist. A failed seal needs explicit recovery. |
| Agent coverage | Claude Code hooks can capture allowlisted Bash checks and exit codes. `hypher verify` can rerun supported checks with confirmation. Codex has session start and stop hooks. [Cursor](../extensions/cursor/README.md) has its own hooks and credential requirements. See [compatibility](doors/README.md) for what was tried. |
| Releases | [#158](https://github.com/litterthanlit/hypher/pull/158) included evidence capture, review and CLI work. [#159](https://github.com/litterthanlit/hypher/pull/159) bumped the CLI to 0.4.0. Later work, including the [Codex configuration change](https://github.com/litterthanlit/hypher/commit/9296093cb7f981da624fee4268adfd30f5b66cb3), postdates that release. Record the installed version and whether the test used a checkout. |

## Known gaps

These are observations from code and local probes at the revision above. Reproduce on the trial build. Each row says how to tell whether the path is usable.

| Risk | Check |
|---|---|
| An ordinary [web capture](../hypher-web/convex/objects.ts) can populate the note but leave [structured resume](../hypher-web/convex/structuredHandoffs.ts) empty. The [first-use form](../hypher-web/convex/ledgerHuman.ts) can also create a [synthetic Git baseline](../hypher-web/convex/lib/captureLedgerBridge.ts) with commit `0000000`. | Use a fresh linked project per case. Save “Don't widen OAuth” via `objects.put` or `seedColdStart`, then call `deliverForUser` on a clean checkout before any seal. Repeat both paths with the ledger off and on. Inspect the delivered text and the local [Git verdict](../packages/hypher-git/index.mjs). The constraint must reach the agent with no invented approval, branch, commit or false stop. A later real handoff must retain its own Git identity and checks. |
| [Pulse](../hypher-web/src/components/ProjectPulse.tsx) renders a verdict as text while [the backend](../hypher-web/convex/ledgerHuman.ts) can return an object. Unpinning a decision can leave it approved in the ledger. | Open Pulse after a real delivery. Check the verdict, remove approval and verify the next resume reflects the human action. Never silently override a human decision. |
| The latest checkpoint or copied brief can come from the wrong branch. See [brief selection](../hypher-web/convex/lib/ledgerBrief.ts) and [Pulse state](../hypher-web/src/lib/projectPulse.ts). | Leave branch A unfinished, seal B, then resume and copy A. Both views must still show A's unfinished work. |
| The local outbox buffers checkpoints. A network failure can still lose the reason for a decision. | Disconnect at seal, reconnect and inspect the next resume. The builder must know what is pending, saved or missing. |
| Cloud kits use an account-wide Hypher key. | Keep the trial local. Before wider cloud use, verify project scoping, revocation and behavior on shallow clones. |

## Recorded runs

Only claim the passing runs on the versions, environment and scope below. Both used `litterthanlit/hypher-demo` on a Mac.

- **M0, October 8, 2026.** Codex CLI 0.161.0 → Claude Code 2.1.294 → Codex with hypher-cli 0.1.2 in one checkout. Both first replies restated the changed decision and checked the tree. [The 0.1.1 attempt fell short](planning/Baton-Just-Works-Goal.md).
- **M2, November 1, 2026.** [Two Claude Code 2.1.316 sessions](planning/M2-Decision-Ledger-Design.md) with hypher-cli 0.2.0 in two worktrees on separate branches. This was the ledger-enabled demo.
- **Partial, October 9, 2026.** [Interrupted Claude Code 2.1.295 → Codex CLI 0.161.0](planning/Baton-Just-Works-Goal.md) with hypher-cli 0.1.5 missed a changed decision. “Pull the plug” did not pass.

No general same-tool restart, compaction, crash recovery, cloud, other tool, uninstall, install-time or benchmark claim follows. Keep public demos tied to named recordings. Private trials can begin without a video. No external pilot results are recorded here.

## Developer checks

- The [Git corpus](planning/Truth-Check-Corpus.md) grew from 57 to 58 chosen scenarios with one known false alarm. The real-world rate is unknown.
- `npm run baton:rehearse` uses a stub service. `npm run test:harness` uses a fake agent. Neither needs model credentials.
- `npm run baton:harness` runs [headless Claude](../script/baton-harness.mjs) with the owner's `ANTHROPIC_API_KEY`. Its [keyword grader](../script/baton/harness.mjs) can accept a reversed decision. Read the actual reply. Use the [manual test](PRODUCT.md#two-session-test) to watch real behavior.

The [previous order and dated reviews](https://github.com/litterthanlit/hypher/blob/9296093cb7f981da624fee4268adfd30f5b66cb3/docs/PLAN.md) and [audit findings](../plans/README.md) are preserved for investigation.
