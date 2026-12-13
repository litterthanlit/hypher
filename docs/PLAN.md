# Implementation and evidence

[PRODUCT.md](PRODUCT.md#pilot-fixes) sets the order and [pilot access](PRODUCT.md#pilot-access). This is Neon's execution checklist. The numbers below are local work items. GitHub PR numbers use #.

## How to start

1. Check the latest `main` and open work. Pick the first unchecked item under [Known gaps](#known-gaps). If a fix has landed, verify its acceptance cases and record the result before moving on.
2. Reproduce the failure in a focused test first. Follow [VERIFY.md](../VERIFY.md) and [REVIEW.md](../REVIEW.md). Use synthetic data. Test ledger off and on where applicable, preserve shadow parity and check both CLI and hosted MCP when behavior crosses those boundaries.
3. Keep one item per PR. Show the failing case, the result after the fix, compatibility implications and remaining limitations. Include the checkbox update and test evidence in that PR so the status changes on merge. Stop at the PR. Track releases and live trials separately.

## Baseline

Reviewed December 12, 2026 at [`e08c099`](https://github.com/litterthanlit/hypher/commit/e08c09906f6e772c899b982b1e9bcf556efc1700). The checklist combines the principal engineer review with local probes. Recheck each path at the new HEAD. A synthetic failure does not establish a production incident.

| Area | Already in the tree | Remaining work |
|---|---|---|
| First resume | [#176](https://github.com/litterthanlit/hypher/pull/176) delivers initial web context without inventing a Git baseline. | Preserve both capture paths. Verify first save, later captures and repeated saves in 08. |
| Pulse | [#177](https://github.com/litterthanlit/hypher/pull/177) handles object verdicts and ordinary ledger-on unpin. | Verify exact approval and revocation across both modes in 03–04. |
| MCP load | Hosted clients can resolve a repository and load project context. Structured prepare, acknowledgement, seal and ledger search also exist. | General context, structured delivery, synthesis and Copy still select facts separately. |
| CLI | [#159](https://github.com/litterthanlit/hypher/pull/159) bumped the CLI to 0.4.0. Later client changes share that version string at this baseline. The outbox queues checkpoints. | Verify the actual installed artifact. A checkpoint cannot recover a failed decision save. |

## Architecture contract

Keep the existing application and storage. Introduce these internal boundaries behind the current interfaces.

| Boundary | Responsibility |
|---|---|
| Authenticated adapters | Derive the user from the credential or session. Validate ownership and allowed operations for the requested project. Web, HTTP, MCP and CLI translate requests into the same domain operations. |
| Validated commands | One write path per kind of fact. Captures own original text, project and visibility. Decision history owns human authority. Workstreams own branch progress. Check observations preserve provenance. Delivery records own receipts. |
| Shared reader | `readBuilderBrief({ userId, projectId, branch, requestedRevision? })` is the proposed internal operation. Select eligible facts once. Keep project revision, source version, branch seal time, checkpoint time and delivery time separate. Return decisions with sources, disputes, constraints, branch work, evidence and explicit unknowns. |
| Derived memory | Summaries are replaceable. Use only a summary built from still-eligible sources at the current input version. When uncertain, omit it and fall back to eligible facts. |
| Presentation and delivery | Pure formatters adapt the result for Pulse, Copy, MCP and installed clients. Copy is read-only. Delivery adds a receipt. Acknowledgement cannot grant approval. Only local Git can establish checkout state. |
| Local recovery | The CLI holds the exact pending request privately until reconciliation. Convex owns confirmed state. Keep the existing checkpoint outbox separate. |

**Migration.** Start with shared eligibility in 02. Use the reader for the first two saves and resumes in 08. Complete branch selection in 11 and move remaining consumers in 12. Delegate to existing V1 and ledger storage while migrating. Add fields and indexes compatibly. Preserve response shapes, line prefixes, old retry semantics for stored keys and ledger capability detection. Compare fixtures or shadow results before switching a consumer. Keep rollback possible and remove duplicate code only after parity. No forced ledger rollout.

## Known gaps

Each item below gives the starting code and the behavior required to close it. The [access rules](PRODUCT.md#pilot-access) apply independently of whether a PR merged.

### Protect builder data and decisions

- [x] **01 — Safe command evidence and private logs.** Trace [extraction](../packages/hypher-cli/src/evidence.mjs) → [hooks](../packages/hypher-cli/src/hooks/index.mjs) → [outbox](../packages/hypher-cli/src/outbox.mjs) and [pre-seal sync](../packages/hypher-cli/src/session.mjs) → [checkpoint validation](../hypher-web/shared/handoffCheckpoint.ts). Check [request logging](../packages/hypher-cli/src/api.mjs) and [pairing](../packages/hypher-cli/src/device.mjs).

  1. Start in `packages/hypher-cli/test/hookEvidence.test.mjs` with a synthetic sensitive value. Assert it never reaches a new evidence buffer, queue, request or log. Include a safe check as a positive control.
  2. Permit only explicitly safe command forms and environment values. Drop ambiguous evidence before persistence. Never rewrite a command into a different runnable check. Revalidate previously queued evidence before sending and enforce the rule independently on the server.
  3. Keep pairing codes out of normal, failed and truncated request logs. Check actual serialized requests, including routine checkpoints (up to three checks) and pre-seal sync (up to eight at baseline). Reconcile ledger request fields and limits with [WHAT-LEAVES.md](../packages/hypher-cli/WHAT-LEAVES.md).
  4. Run `node --test packages/hypher-cli/test/hookEvidence.test.mjs packages/hypher-cli/test/whatLeaves.test.mjs`. From `hypher-web`, run `npx vitest run shared/handoffCheckpoint.test.ts convex/handoffCheckpoints.test.ts`. From the root, run `npm run baton:rehearse` to check the packaged CLI. Open the PR with those results. The owner handles release approval and the [installed candidate](#installed-candidate) trial separately.
  - **Evidence (December 12, 2026):** Shared strict check-command and env allowlist in [checkCommand.ts](../hypher-web/shared/checkCommand.ts) (vendored to `packages/hypher-cli/vendor/checkCommand.mjs`), enforced on extraction, outbox enqueue/flush revalidation, pre-seal sync, and server `parseCheckpoint`; pairing codes (`deviceCode`, `userCode`) redacted in `sentLogLine` across normal, failed, and truncated logs; [WHAT-LEAVES.md](../packages/hypher-cli/WHAT-LEAVES.md) reconciled. Verified: `hookEvidence.test.mjs` + `whatLeaves.test.mjs` (15/15), `shared/handoffCheckpoint.test.ts` + `convex/handoffCheckpoints.test.ts` (13/13), `test:cli` (263/263), `test:web` (127 files, 1,671/1,671), `typecheck`, `lint:rules`, `test:rules` (7/7), `sync-hypher-shared --check`, `sync-hypher-git --check`, `check-docs.sh`, and `baton:rehearse` (18/18). Not checked: live deployed site, real agent session, or published npm artifact.

- [ ] **02 — One eligibility rule.** Start the reader with [capture eligibility](../hypher-web/convex/lib/captureChecks.ts). Apply it before selection, limits and generation in [capture writes](../hypher-web/convex/objects.ts), [MCP context](../hypher-web/convex/lib/mcpContext.ts), [memory inputs](../hypher-web/convex/projectMemories.ts) and [tool outputs](../hypher-web/src/lib/mcpTools.ts). Insert a synthetic marker through the real capture mutation, then exclude, archive, mark stale, move or delete the source in separate cases. On the next read, the marker must be absent from the old project's brief, Copy, delivery, synthesis and generated summaries, including cached text. Invalidate affected summaries immediately. Cover both text and structured responses.

- [ ] **03 — Exact human approval.** Update [source validation](../hypher-web/convex/structuredHandoffs.ts), [ledger application](../hypher-web/convex/lib/ledgerEngine.ts) and [folding](../hypher-web/shared/ledgerFold.ts). Bind approval to a human action on a specific project, decision revision, statement, reason and source. Approving “Keep guest checkout” must never approve “Require signup”. A changed statement or rationale needs fresh review. Preserve history and flag ambiguous legacy approvals for review. Cover V1 and native operations, including supersession.

- [ ] **04 — Revocation and movement.** Unify [human actions](../hypher-web/convex/ledgerHuman.ts) and the [capture bridge](../hypher-web/convex/lib/captureLedgerBridge.ts). Test edits, unpin, exclusion, retirement, supersession, deletion and moving a capture from A to B. Revoke affected authority atomically. An action in A must never change B's approval. Verify Pulse and the next resume agree and a subsequent legitimate save succeeds.

- [ ] **05 — Honest check results.** Share the merge rule across [V1](../hypher-web/shared/handoffSeal.ts) and [ledger](../hypher-web/shared/ledgerSeal.ts). A background launch stays unknown until completion. Preserve execution time, tree and provenance. An older observed pass must not erase a later reported failure. Show the conflict and request verification. Test changed, clean, dirty and unknown trees. Keep reruns explicit.

### Finish a reliable restart

- [ ] **06 — Version summary inputs.** In [memory writes](../hypher-web/convex/lib/projectMemoryWrite.ts) and [generation](../hypher-web/convex/projectMemoryActions.ts), advance the input version in the same transaction as the source change. Finish an older generation last. It must neither remove a newer constraint nor restore an excluded source. Keep ambiguous prose verbatim until a human confirms it. Verify [hosted tagging](../hypher-web/convex/ai.ts) stays off for the pilot unless disclosed and accepted.

- [ ] **07 — Save the right draft to the right project.** Trace paste and submit through [Home](../hypher-web/src/components/CaptureHome.tsx) and [the store](../hypher-web/src/lib/useStore.ts). Switch projects and type a second draft while the first save is pending. The first lands once in its intended project, the second survives, and a tagging or activity failure cannot turn a successful capture into an apparent failure.

- [ ] **08 — First save through second resume.** Use the reader from 02 for initial and subsequent context. Extend [cold-start tests](../hypher-web/convex/coldStart.test.ts) through [structured delivery](../hypher-web/convex/structuredHandoffs.ts), [hosted seal](../hypher-web/src/app/api/mcp/route.ts) and [CLI seal](../packages/hypher-cli/src/session.mjs). Run both ordinary capture and the first-use form, with ledger off and on. Start with eight eligible captures and no decision. Resume, save just the next action, add a web constraint, resume, save a real decision and resume again. Preserve eligible context and genuine sources, leave unobserved Git state unknown and keep display placeholders out of durable decisions. Neither save may fail from source limits or a missing placeholder.

- [ ] **09 — Stable retries and independent sessions.** Check [ledger identity](../hypher-web/shared/ledgerOps.ts), [structured saves](../hypher-web/convex/structuredHandoffs.ts) and [local state](../packages/hypher-cli/src/state.mjs). Fingerprint the complete validated request, including project, base, commit and tree, before checkpoint enrichment. An identical retry after a checkpoint change returns the original revision. The same key with changed input conflicts. Test two sessions of the same agent in one worktree. A stale writer cannot borrow the other's base or receipt. Ask for a fresh resume when legacy identity is ambiguous.

- [ ] **10 — Durable pending seals.** Use 09's request identity. Persist the validated outgoing seal privately and atomically before sending. Bind it to account, project, repo, worktree, branch, session, base and snapshot. Drop the reply after server acceptance, restart and retry the exact request. Require one saved revision or an explicit pending, unknown or conflicting state. Never silently rebase, discard or replay into a new account or project after relinking. Cover offline failure and decision-only work with no Git edit. Show how to recover in [status](../packages/hypher-cli/src/commands/status.mjs).

### Make branch selection consistent

- [ ] **11 — Select once per branch.** In [delivery](../hypher-web/convex/structuredHandoffs.ts) and [brief selection](../hypher-web/convex/lib/ledgerBrief.ts), separate project revision from the branch's last seal, applicable checkpoint and delivery. Save A, checkpoint A, then save B. Resume A and copy A in Pulse. Both must show A's next action, Git identity and unsealed work. Approving on A must not attach B's commit. The CLI must honor the server's checkpoint selection and still inspect its own tree.

- [ ] **12 — One typed result across clients.** Feed [Pulse](../hypher-web/src/components/ProjectPulse.tsx), [Copy](../hypher-web/src/lib/projectPulse.ts), MCP and CLI from the same reader. Move selection above the controls it governs. Disable stale Copy during project or branch changes. Compare the selected facts for the same revision across all surfaces, including empty, disputed and missing-branch cases. Verify Copy creates no handoff or receipt. Remove duplicate selection and hand-written response shapes once parity holds.

### Optimize after observing builders

Measure first. Use pilot observations to decide which work earns its cost. These items do not block pilot access.

- [ ] **13 — Bound MCP reads.** Measure [dispatch](../hypher-web/src/app/api/mcp/route.ts) and [project lookup](../hypher-web/convex/lib/mcpContext.ts) with 0, 1,000 and 5,000 unrelated captures. Skip general context for structured operations that have project identity. Use scoped indexes. Require flat unrelated-document reads and unchanged authorization and output.
- [ ] **14 — Bound ledger reads.** Measure Pulse and plain capture insertion at 1, 200 and 500 decisions. Limit database reads before rendering, preserve access to older items and avoid a full ledger scan for a new unlinked note. Record documents and bytes separately from real latency.
- [ ] **15 — Make evaluation reject contradictions.** Add negative cases to the [harness tests](../script/baton/harness.test.mjs) for reversed decisions, ignored constraints, stale passes and wrong next actions. Require correct answers to keep passing. Identify changes to protected checks per [VERIFY.md](../VERIFY.md). Human observation remains the pilot measure.
- [ ] **16 — Remove proven dead code.** Check imports and supported client paths, then verify the affected build and tests. Replace brittle assertions only with equivalent or stronger behavior coverage. Skip speculative cleanup.

## Installed candidate

- Record the commit, package version and artifact digest, agent version, server revision and actual project ledger mode. A merged fix does not upgrade an installed CLI. Follow [RELEASING.md](../packages/hypher-cli/RELEASING.md) for publication.
- Install the exact candidate in an isolated environment. Verify browser approval, repository linking, `hypher doctor`, hook trust, resume, save and uninstall. Test supported older clients against the new server. For real work use a verified fixed client. Confirm privacy across normal, queued and failed requests before proceeding.
- The founder runs the [two-session test](PRODUCT.md#two-session-test) on a demo repo with the intended service. Record assistance, first action, outcome and any mismatch. If an affected path fails, keep it out of the trial. A rehearsal against a stub does not qualify as a live test.

## Recorded runs

Only claim the passing runs on the versions, environment and scope below. Both used `litterthanlit/hypher-demo` on a Mac.

- **M0, October 8, 2026.** Codex CLI 0.161.0 → Claude Code 2.1.294 → Codex with hypher-cli 0.1.2 in one checkout. Both first replies restated the changed decision and checked the tree. [The 0.1.1 attempt fell short](planning/Baton-Just-Works-Goal.md).
- **M2, November 1, 2026.** [Two Claude Code 2.1.316 sessions](planning/M2-Decision-Ledger-Design.md) with hypher-cli 0.2.0 in two worktrees on separate branches. This was the ledger-enabled demo.
- **Partial, October 9, 2026.** [Interrupted Claude Code 2.1.295 → Codex CLI 0.161.0](planning/Baton-Just-Works-Goal.md) with hypher-cli 0.1.5 missed a changed decision. “Pull the plug” did not pass.

No general same-tool restart, compaction, crash recovery, cloud, other tool, uninstall, install-time or benchmark claim follows. Keep public demos tied to named recordings. Follow [pilot access](PRODUCT.md#pilot-access) for private trials. No external pilot results are recorded here.

## Developer checks

- The [Git corpus](planning/Truth-Check-Corpus.md) grew from 57 to 58 chosen scenarios with one known false alarm. The real-world rate is unknown.
- `npm run baton:rehearse` uses a stub service. `npm run test:harness` uses a fake agent. Neither needs model credentials.
- `npm run baton:harness` runs [headless Claude](../script/baton-harness.mjs) with the owner's `ANTHROPIC_API_KEY`. Its [keyword grader](../script/baton/harness.mjs) can accept a reversed decision. The review reproduced a contradictory answer scoring 12/12. Read the actual reply and observe the next action. Use the [manual test](PRODUCT.md#two-session-test) to watch real behavior.

The [previous order and dated reviews](https://github.com/litterthanlit/hypher/blob/9296093cb7f981da624fee4268adfd30f5b66cb3/docs/PLAN.md) and [audit findings](../plans/README.md) are preserved for investigation.
