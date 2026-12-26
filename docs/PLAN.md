# Engineering roadmap

[PRODUCT.md](PRODUCT.md) defines the experience and limits. **Cloud agents come first.** The Mac pilot remains available for local work. This plan grants no permission to contact agents, access another repo, change settings, consume plan allowances or post to GitHub.

## Active sequence

**Next · Have a person compare the [read-only result](EVIDENCE.md#read-only-comparison) with [#221](#cloud-baseline).** Confirm the request, revisions, actor limits and evidence for each finding. A live trial needs separate approval. Leave #221 untouched.

| Order | Work | Evidence needed to proceed |
|---|---|---|
| 1 | Complete · [Replay the two gift card findings offline](EVIDENCE.md#cloud-review-replay). | The [synthetic cases](#first-change) distinguish a partial fix from a misleading all-clear. |
| 2 | [Replayed #221 read-only](EVIDENCE.md#read-only-comparison). Human comparison pending. | The report agrees with a human check of the request, revisions, actors and evidence. Record missing signals and compare with GitHub alone. |
| 3 | Test one supported cloud route on a separately authorized disposable PR, with the Mac off. Start with Claude as implementer and Codex as reviewer. | Identify the real sender, verify who reacted, trigger one issue-specific recheck and return one useful result. Record every human step. Use the [fallback](#cloud-trial) if blocked. |
| 4 | Repeat on real work with consenting builders. | [Measure repeat use](#private-pilot), mistakes caught and time saved against their usual tools. Use observed friction to decide what to automate. |

Work one row at a time. Follow [VERIFY.md](../VERIFY.md) and [REVIEW.md](../REVIEW.md). Record the result, failure cases and remaining uncertainty in [EVIDENCE.md](EVIDENCE.md) before advancing. The founder can recruit for observation in parallel. The local patches [#219](https://github.com/litterthanlit/hypher/pull/219) and [#220](https://github.com/litterthanlit/hypher/pull/220) are independent of the offline work.

### First change

Use the approved request and constraints, repo and PR, base and head commits, reviewer identity, stable finding IDs and evidence references. A PR body is a proposal until the builder confirms it. Preserve the prior revision. Label an author’s claim separately from independent evidence. Avoid copying code, real comments or session history into fixtures.

| Synthetic input | Required result |
|---|---|
| Two issues on A, eligible fix B, general praise, green CI and resolved threads | Propose one recheck for B only until a trusted request is recorded. A linked [generic reply](https://github.com/litterthanlit/hypher/pull/221#issuecomment-8047578411) ends the attempt with **0 of 2 independently verified.** Show what evidence is missing. |
| The reviewer verifies only the balance fix on B | **1 of 2 verified.** Cancellation remains unclear. If it still fails on B, mark it open. |
| Both fixes have separate reviewer evidence on B | **2 of 2 verified on B.** Identify the checks actually run and anything outside scope. No merge or release claim. |
| The reviewer's evidence is the author's own claim, on either commit and in any order | No verified fix and no proposal. Keep the findings and unrelated checks in history. |
| The reviewer cites a CI run from A as proof on B | Block verification and further proposals. If both commits report the same run ID, its status is unknown. Unrelated old runs leave B alone. |
| One comment reports fixes and requests a recheck | Accept one request only when the speaker has both roles and the records agree on the review, fix and original findings. The comment verifies nothing. |
| A clean control has no findings | Report the scope and limitations once. No repair, repeat review or wake-up. |
| Replayed, delayed or out-of-order events, CI chatter and self-replies | Same result after replay. No duplicate recheck or notification. CI can update check status without waking an agent. |
| New head C, changed base, wrong repo or reviewer, ambiguous identity, expiry or revocation | No stale clearance, dispatch or silent retry. Preserve history and explain the blocker. |

The [replay](../prototype/pr-review/cloud-replay.mjs) returns one summary with evidence on demand. A proposed recheck sends nothing. The local reader expects files and Codex session history. A GitHub comment cannot satisfy those checks by itself. A local checksum grants no cloud authority.

### Cloud baseline

**GitHub evidence · December 24, 2026 UTC.** [Practice PR #221](https://github.com/litterthanlit/hypher/pull/221) used native tools. At 21:57:21 the [first request](https://github.com/litterthanlit/hypher/pull/221#issuecomment-8047505087) went to Codex. Its review of [6beb2ea](https://github.com/litterthanlit/hypher/commit/6beb2ea2ef500ab5471cb1b6d1ac9ae72e581281) identified [overdrawing a gift card](https://github.com/litterthanlit/hypher/pull/221#discussion_r5050494020) and [accepting a cancelled card](https://github.com/litterthanlit/hypher/pull/221#discussion_r5050494026). A [second request](https://github.com/litterthanlit/hypher/pull/221#issuecomment-8047548268) explicitly asked about both on [092aa26](https://github.com/litterthanlit/hypher/commit/092aa260a883ac89b52822807facfabbcca23b59). The [22:00:45 response](https://github.com/litterthanlit/hypher/pull/221#issuecomment-8047578411) gave a general assessment. Both threads later showed resolved. Neither signal supplies an independent verdict for each issue.

**Operator report.** Claude woke, fixed, requested the recheck, tested and resolved the threads without a person relaying messages. Five of seven wake-ups were noise. GitHub alone cannot establish the exact session, cause of a wake-up or absence of human input. Hypher did not participate. Leave #221 untouched.

### Cloud trial

- Before any live action, confirm the provider supports the intended identity, review trigger and destination. Get explicit permission for the repo, content, participants, actions, time and usage cap. Keep the reviewer read-only. Expose stop and revocation. Never post as the builder to bypass a restriction.
- On a disposable PR with two known issues, compare native behavior to Hypher. Verify one eligible fix, one recheck of the same issues on the new commit and one result. Require evidence that the intended implementer received the work. Test missing evidence and cancellation. Keep merge and thread resolution manual.
- Count Hypher requests, provider wake-ups, human relays, approvals and interruptions separately. Hypher can suppress its own duplicate actions. It cannot promise silence from the host. Record cost and limits before choosing hosting or pricing.
- **Fallback** — If a trigger, recipient or write boundary cannot be verified, stop that action. Return a read-only report with the specific step a human must take. Label the run assisted. A vague recheck stays unclear. Cloud Neon, Cursor, unattended operation and other accounts all need their own evidence.

## Private pilot

Start observations now under [pilot access](PRODUCT.md#pilot-access). Recruit five builders who already get a second opinion. Watch a normal review, repair and follow-up. Ask where the agents run and who requests the recheck. Compare GitHub and their best saved prompt with Hypher on similar work. Include a clean control. Exclude founder trials from external counts.

Before using another builder’s repo, test the exact build on non-sensitive work. Require informed opt-in, supported permissions, disclosed data and usage limits, correct routing, failure recovery, revocation and removal. Apply [installed candidate](EVIDENCE.md#installed-candidate) checks only to the connected continuity path.

Record the revision, time to understand the answer, hands-on minutes, decisions, relays, facilitator help, wrong or missed findings and return for a second PR. A completed automatic review requires the intended participants, the right revision, a recheck when applicable, receipt and **zero manual relays**. Pause on a false clearance, unintended action or disclosure.

Before wider rollout look for three of five returning unprompted and two avoiding a verified mistake or saving five minutes at equal accuracy on two reviews each. Record the strongest counterexample. Compare again if native tools do as well. The [earlier payment target](https://github.com/litterthanlit/hypher/blob/7f08ef6124949b7826f022102a156fa8ccc46c01/docs/PLAN.md#private-pilot) applies only to the Mac pricing experiment. No cloud price has been chosen.

## Evidence

Kept in [EVIDENCE.md](EVIDENCE.md). None of it assigns work. Links to the old headings land here.

- <a id="local-pilot-evidence"></a><a id="1-prove-the-connection"></a><a id="private-result--december-18-2026"></a><a id="original-neon-live-run"></a><a id="mac-original-neon-check"></a><a id="2-review-one-selected-pr"></a><a id="private-assisted-result--december-18-2026"></a><a id="3-recheck-after-a-push"></a><a id="private-watch-result--december-18-2026"></a><a id="4-allow-one-bounded-repair"></a><a id="private-offline-rehearsal--december-18-2026"></a><a id="private-cli-repair-result"></a><a id="5-package-the-private-mac-pilot"></a><a id="private-mac-build--assisted"></a><a id="private-live-mac-run"></a><a id="agent-requested-live-run"></a><a id="zero-reminder-live-run"></a>[Local pilot evidence](EVIDENCE.md#local-pilot-evidence) · Mac, Neon, watch and repair trials from December 2026
- <a id="what-the-prototype-proved"></a>[What the prototype proved](EVIDENCE.md#what-the-prototype-proved) · the first cross-app review and repair
- <a id="known-gaps"></a>[Known gaps](EVIDENCE.md#known-gaps) · paused continuity backlog
- <a id="installed-candidate"></a><a id="continuity-checklist"></a>[Installed candidate](EVIDENCE.md#installed-candidate) · checks for the connected memory product, with the [two-session test](EVIDENCE.md#continuity-checklist)
- <a id="recorded-runs"></a>[Recorded runs](EVIDENCE.md#recorded-runs) · the only runs that support public claims
- <a id="developer-checks"></a>[Developer checks](EVIDENCE.md#developer-checks) · what the corpus, rehearsal and harness cannot prove
