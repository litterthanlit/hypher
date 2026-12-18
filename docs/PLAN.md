# Implementation and evidence

**Active phase · Test independent review across apps and verify delivery.** [PRODUCT.md](PRODUCT.md) sets direction. Only the sequence below assigns work.

## Active sequence

**Current handoff · Step 1 — Neon.** As of December 18, 2026, [PR #181](https://github.com/litterthanlit/hypher/pull/181) contains the #179 demo. Founder acceptance is unrecorded.

1. Check main and the PR before editing. From the PR checkout root, run `node --test prototype/pr-179-demo/demo.test.mjs`.
2. Open `prototype/pr-179-demo/index.html` and walk the founder through the [four checks](#step-1-demonstrate-pr-179). Fix only demonstrated gaps on that branch.
3. **Stop for founder acceptance.** Do not rebuild the demo, merge it or start live messaging. Once accepted, record the result and move to 1b.

| Order | Owner | Deliverable and exit condition | Status |
|---|---|---|---|
| 1 | Neon + founder | [Hypher #179](#step-1-demonstrate-pr-179). Founder explains what shipped and accepts or requests changes to #181. | **Next** |
| 1b | Neon + founder | [Studio OS simulation](#step-1b-simulate-a-studio-os-review). Founder can identify the reviewer, evidence and pending decision without relaying a message. | Waiting |
| 2 | Reviewer + founder | [Compare alternatives](#step-2-compare-with-existing-tools). Score #179, a clean change and the usual manual review process. | Waiting |
| 2b | Neon + Astra | [One local exchange](#step-2b-test-one-local-exchange). Record verified behavior or the precise blocker. | Requires founder opt-in |
| 2c | Founder | [Try the workflow on Studio OS](#step-2c-observe-one-studio-os-review). Count manual interventions on one real review. | Waiting |
| 3 | Founder | [Observe five builders](#step-3-observe-five-builders). Show both scenarios, measure repeat use and test $79 once. | Recruit now |
| 4 | Founder | [Decide](#step-4-decision-rule) which workflow, if any, warrants building. | Waiting |
| 5 | Neon | [One working review](#step-5-only-after-a-go) on a demo repo, then stop. | Blocked on go |

Target one week for validation. Follow the single row marked **Next**. After each accepted result, update the handoff and move the marker together. Record the date, evidence reference, limitation and next owner. Mark a skipped or blocked trial explicitly. Keep participant details private. Recruitment and observing existing workflows can start today. Never delay interviews for an integration.

### Step 1. Demonstrate PR #179

Review the standalone mockup in #181 against these fixed, dated facts. Keep it offline and labeled “Prototype · historical example”. Show evidence inline without an account. Both demos exclude production routes, backend writes, credentials, agent launches, billing and live connections.

**Use this evidence.** Scope the assignment to privacy and safe command capture. General evidence accuracy is a separate open issue.

| Stage | What the demo may say | Source or limit |
|---|---|---|
| Requested | Keep sensitive command data and pairing codes out of automatic evidence and logs, including old queues. | [Original item 01 before the PR](https://github.com/litterthanlit/hypher/blob/89ee1552ecf1b455f4b1b67a59b742325d84048e/docs/PLAN.md#known-gaps) |
| Reviewed | The first patch still accepted Playwright list-only commands. The follow-up tightened directory checks, rejected listing-only commands and revalidated older hook evidence. | Compare [initial patch](https://github.com/litterthanlit/hypher/commit/aba905be23607f47808c8006186fc8a66891389d) with [follow-up](https://github.com/litterthanlit/hypher/commit/4281f17f723c1159914235bf39631bb41c36b2d5). |
| Tested | The follow-up passed [PR CI](https://github.com/litterthanlit/hypher/actions/runs/49044511796). The packaged rehearsal used a stub service. | Name the tested revision and distinguish agent claims from observed checks. |
| Merged | [#179](https://github.com/litterthanlit/hypher/pull/179) merged as [0c7181c](https://github.com/litterthanlit/hypher/commit/0c7181cb6a193166474fc37b74f6dc88ded4d2f1). | The merge commit and PR head have different identifiers. |
| Published | On December 14, 2026, npm latest was [0.4.0](https://registry.npmjs.org/@litterthanlit%2fhypher-cli/0.4.0) from [1eea939](https://github.com/litterthanlit/hypher/commit/1eea939e17b92c357d490849e0fb65ad8563cb30), before #179. | Recheck with `npm view @litterthanlit/hypher-cli@latest version gitHead --json` before making a current claim. Compare source ancestry and artifact identity, not just version strings. |
| Available to users | Installed client, deployed service and successful customer use remain unverified in this example. | State exactly which evidence is missing. Never infer a live result. |

**Demo acceptance**

1. Open on “Privacy fix merged. Published CLI still predates it.” Include the observation date. Show the original request, strongest evidence, one unresolved decision and a link to each source.
2. Switch between the initial and corrected revisions. Show which finding changed, why it closed and which questions remain. Let the founder expand the supporting check. A code edit alone cannot close a finding.
3. Make **Copy next instructions** copy a specific request, with a visible fallback. Example — “Prepare a release candidate containing #179. Identify its source and package digest. Verify a clean install and the original privacy cases against the intended service. Report remaining unknowns. Wait for release approval.”
4. A simulated recheck with missing release evidence must stay unresolved. No automatic merge, publishing, sending or fabricated customer success. Show that a test launch without completion is unknown, even when the command returned successfully.

### Step 1b. Simulate a Studio OS review

After acceptance, reuse the report and recheck interaction in a separate prototype PR. Start from the accepted demo revision and declare any dependency on #181. Label every view **Simulation · no messages sent**. Use invented data based on the founder's experience. Studio OS #185 is unrelated to Hypher #185. Do not import private material.

1. **Ask once.** Show the project, branch, PR, original requirement and candidate A. With six screens and Home focused, the first click on Add should center the selected screen. Neon 1 in Antigravity owns the fix. Astra in Codex reviews read-only. Neon 2 is a separate, unassigned session. Show the conflict if both Neons try to own the same edit.
2. **Review independently.** Give Astra the requirement and revision before revealing Neon 1's explanation. Show five sample findings with stable IDs, reproduction steps and authorized evidence references. Return them only to Neon 1. Keep a short history of requests, replies and disagreements behind the summary.
3. **Recheck.** A push of candidate B reopens affected checks. Show the original five cases pending, then the simulated local results on B. A push, acknowledgment or test launch cannot close a finding. If the recipient is offline, show who is waiting and how to resume.
4. **Return in another app.** Show “Five cases passed locally on B. Signed-in cloud use and delivery to users remain unverified.” Ask whether Neon 2 should check that editing one button leaves other components unchanged. Keep this new scope paused. No merge or deploy.

**Exit** — In under a minute, can the founder explain who checked which revision, what reached users and which decision remains? Try a stale result and a disconnected session. Neither may look complete. Record comprehension and confusion. A simulation cannot establish message delivery or time saved.

### Step 2. Compare with existing tools

Start with #179 and one clean change. Expand to eight historical or controlled cases if the first pair is informative. Include correct and defective implementations with both current and stale checks. Include a correction and a merged change missing from a release. Freeze the original request, base, candidate, release target and answer key before review. Keep later fixes out of the reviewer's initial view.

Compare native review with maintained project instructions and CI, a saved two-stage prompt, and the same prompt with a manually assembled Hypher report. Include the strongest accessible existing review tool. Record unavailable comparisons. Keep the model, facts, time and tools equal where possible. Measure gathering missing evidence separately.

Use clean sessions. The [startup hook](../packages/hypher-cli/src/hooks/index.mjs) can reveal the previous agent's conclusions before review. Withhold the author's claims until after the first assessment. Then reconcile claims, check history and release evidence. Have a human score anonymized decisions against the answer key. Record correct holds, false holds, missed defects, stale checks, resolved findings, preparation and recheck time. Count a dangerous false clearance separately. Keyword scores cannot establish correctness.

For coordination, first observe a normal manual review through the fix and recheck. Count each time the founder forwards material, repeats context or chases a response. Record elapsed time, hands-on minutes and genuine decisions separately. Use the same counts in steps 2c and 3.

### Step 2b. Test one local exchange

With explicit founder approval, spend at most one day on a disposable experiment. Use one awake Mac, a synthetic repo, two already authorized sessions and read-only access. Check the installed versions, supported permissions, provider terms, account usage and cost limit first. Investigate [Antigravity Sidecars](https://antigravity.google/docs/sidecars/) and [Codex App Server](https://developers.openai.com/codex/app-server/). Verify which conversations they can actually address. Do not assume access to arbitrary desktop chats.

- Bind each role to the project, app and session ID. Use a unique request ID, branch, PR, exact revision and approved scope. Send only a sanitized requirement, findings with IDs and authorized references. Never select by display name or pass credentials between tools.
- Have Neon request a review from Astra. Return one reproducible finding to the same Neon. Use a second prepared revision to trigger one recheck of that finding. No autonomous edits. Record prepared, acknowledged, acted on and independently checked separately. [Handoff receipts](../hypher-web/docs/codex-claude-handoff.md) cover only the first two.
- Replay the same request and verify it starts no duplicate work. Test an unavailable recipient and a wrong session. Stop on mismatch, denied access, conflict, changed scope, exhausted budget or failed recheck. Surface the blocker and next human action. No automatic retries into a different session.

**Exit** — Record versions, which sessions received and responded, which checks completed on each revision, manual relays and costs. Pass only with the intended recipients, one completed recheck, zero manual relays and no unintended action. If unavailable, declined or time runs out, document the gap and use manual coordination for the remaining observations. Do not build a general router.

### Step 2c. Observe one Studio OS review

With the founder, observe one bounded review from request to recheck. Use a founder-controlled screen share or sanitized replay by default. Repeat the local exchange on Studio OS only if 2b passed, the founder separately authorized it and the [installed candidate checks](#installed-candidate) passed. Keep private artifacts in their original tools. If unavailable, record the limitation and proceed to interviews.

Compare with step 2. Aim for zero manual relays while preserving independent findings, correct ownership and human approval. A stalled request or a missed decision fails. Label manual, simulated and live portions separately. Founder use does not count toward the five external builders.

### Step 3. Observe five builders

Recruit founders who already ship through GitHub with coding agents and personally decide whether to accept work. Ask for the last time they needed a second opinion. Observe their current approach first. Use [pilot access](PRODUCT.md#pilot-access) throughout.

Show both demos, alternating which comes first. Ask which they would use on their next PR. Manually prepare a report on an authorized example. If they choose coordination, walk through a fix and recheck too. Count any work the facilitator takes over. Never credit a simulation with saving real time. Ask what they would do before and after the review. Verify any claimed catch.

Offer another review without reminders. Record which workflow they return for and what they would buy. Explain what is simulated and what the proposed $79 Mac license would cover. Track interest, written commitments and payments separately. The founder handles offers, terms and refunds.

| Anonymous ID | Usual workflow | Relays before / after and assistance | Decision changed and confirmed reason | Minutes saved and accuracy | False holds or misses | Returned for which workflow | $79 response |
|---|---|---|---|---|---|---|---|

### Step 4. Decision rule

These are proposed screening thresholds for this small pilot. They do not prove market size.

- **Go** only if at least three of five request another review unprompted, at least two builders each avoid a confirmed mistake or save five minutes on two reviews at equal accuracy, and two make a financial commitment at $79. Count a paid reservation or preorder. A verbal yes does not count. Require an advantage over the best available alternative and no dangerous false clearance.
- **Revise once** if a measurable benefit exists but the result is incomplete. Name the obstacle, change one variable and repeat with a new group. Too few participants means insufficient evidence. No automatic build. If the single repeat misses the go criteria, stop.
- **Stop** if the free workflow matches outcomes and effort, nobody returns or nobody will pay after a fair test. Pause immediately if a report wrongly clears a consequential defect. Investigate before further trials.

Record the decision, sample size, strongest counterexample, unresolved risks and next owner. Attribute repeat use and payments to the workflow offered. Do not infer demand for coordination from purchases of a report alone. Only the founder can authorize step 5.

### Step 5. Only after a go

Build one read-only Mac workflow for one repository, one branch and one user-initiated review. Prove **request → review → external fix → re-review → release check**. Start with the report. Include the two-session exchange only if builders selected it, step 2b passed and the founder authorized it. Otherwise keep the manual fix request. Use local Git, approved decisions, available CI and one package or deployment source. Flag changes to the rules themselves. Require human confirmation for changes of authority.

Bind every finding to the requirement, candidate and evidence. Supersede stale findings only after checking the relevant behavior again. Track the release separately. A reviewer opinion cannot authorize a merge. Stop at a private demonstration on a demo repository. Revisit access, privacy and rollback with the founder before any new integration touches a customer project. Verify supported integration and costs before relying on an installed agent. Defer the storage choice and retain existing services.

For implementation follow [VERIFY.md](../VERIFY.md) and [REVIEW.md](../REVIEW.md). Reproduce failures first, preserve supported clients and distinguish local checks from deployed results.

## Known gaps

**Paused continuity backlog.** [Original 16 items and reproduction paths](https://github.com/litterthanlit/hypher/blob/0c7181cb6a193166474fc37b74f6dc88ded4d2f1/docs/PLAN.md#known-gaps) remain available for reference. These numbers are unrelated to the pilot steps above.

| Prior items | Disposition |
|---|---|
| 01 · Safe evidence and logs | Merged in #179. Release and installation are separate. Existing stored data was not scrubbed. |
| 02–04 · Eligibility, exact approvals, revocation | Preserve these safety requirements. A removed source cannot authorize a review. Recheck both legacy and ledger modes for affected connected paths. |
| 05 · Honest checks | First correctness concern for supervision. [Extraction](../packages/hypher-cli/src/evidence.mjs) can treat a background launch as exit zero. A command can skip tests. Require completion and preserve conflicting results. |
| 06–08 · Summaries, drafts, repeated saves | Pause hosted expansion. Apply project isolation and correct capture to the selected workflow. |
| 09–10 · Retry identity and recovery | Defer connected save expansion. Retain session isolation. |
| 11–12 · Branch selection and shared reader | Use one result for one candidate. Defer wider migration. [MCP load](../hypher-web/convex/lib/mcpContext.ts), structured delivery and Copy still have separate selection paths. |
| 13–14 · Read performance | Measure before optimizing. |
| 15 · Evaluation | Use the comparison above and human scoring. Defer harness expansion. |
| 16 · Cleanup | Defer. No speculative deletion. |

## Installed candidate

These conditions apply to the existing connected continuity product. They are separate from the manual review experiment. For a guided real-repository trial, first verify original items 01–08 on the chosen path and the installed build below. Stay online on one Mac and one branch. Require 09–10 before unassisted use and 11–12 before multiple branches. Keep cloud trials deferred. Explain [what leaves the machine](../packages/hypher-cli/WHAT-LEAVES.md) and leave optional hosted AI processing off unless explicitly accepted.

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
