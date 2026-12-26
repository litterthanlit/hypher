# Engineering roadmap

[PRODUCT.md](PRODUCT.md) defines the experience and limits. **Cloud agents come first.** The Mac pilot remains available for local work. This plan grants no permission to contact agents, access another repo, change settings, consume plan allowances or post to GitHub.

## Active sequence

**Next · Step 1 only.** Close the remaining evidence gaps in the offline replay, then wait for the founder’s comparison. Leave [#221](#cloud-baseline) untouched.

Advance only after the current step passes. Follow [VERIFY.md](../VERIFY.md) and [REVIEW.md](../REVIEW.md). Record results, failures and remaining uncertainty in [EVIDENCE.md](EVIDENCE.md) before advancing. The builder must approve each review and separately approve each repair, including any push, unless the founder changes the policy in Step 5 and the builder opts in. The builder alone decides whether to merge.

**Founder track, starting now.** In parallel with engineering, [observe five builders](#private-pilot) using their own tools. Only running Hypher on their PRs waits for Step 3.

### 1. Close the evidence gaps offline

[#230](https://github.com/litterthanlit/hypher/pull/230) is on main. Keep its [stale CI and combined comment cases](#first-change) passing. Reproduce each remaining failure in [the replay](../prototype/pr-review/cloud-replay.mjs) and its cloud tests before fixing it.

In the offline fixtures, supply the exact comment version reviewed and identify which finding each test result covers. Missing or ambiguous evidence leaves the finding unverified. Live GitHub collection belongs to Step 2 and needs separate approval.

- **Reviewer evidence.** A comment or verdict from another review, PR or commit cannot verify a finding or answer a recheck. For edited comments, match the exact version reviewed. Keep a claim separate from proof even when the reviewer posted it.
- **Test evidence.** Reject unreadable IDs on the current commit as well as older commits. A cited run or job must have passed on the exact revision and checked the reported behavior. Failed, cancelled, pending or unknown runs cannot establish a fix. Unrelated failures belong in the checks summary.
- **Regression tests.** Cover numeric and text IDs in both directions, missing IDs, competing revisions, cross-review collisions and contested history. For combined comments check exact identities, repo, PR, both branches and both commits. Preserve unrelated evidence. Never turn a disputed record into clearance or a second request.

**Pass when** the remaining fixes are on main, the offline tests and replay of the recorded inputs pass and the founder personally confirms the [recorded read-only comparison](EVIDENCE.md#read-only-comparison) for #221. Check the request, commits, actors and evidence for each finding. The generic reply verifies zero fixes. Independent local tests are separate evidence. An agent's review cannot replace the founder's comparison.

### 2. Run one separately approved cloud trial

Prepare the [trial controls](#cloud-trial) offline first. After separate founder approval, use a new disposable PR with two known issues. Claude builds, Codex reviews and the founder's Mac stays off. Hypher must coordinate the exchange. [#221](#cloud-baseline) is the native baseline.

**Pass when** the original Claude session receives the findings and pushes one approved fix, then Codex rechecks each finding on that commit. Hypher returns one accurate report with evidence, no duplicate requests and zero manual relays. Record every approval and interruption. An assisted run or a generic all-clear leaves this step open.

### 3. Repeat on real work

Use the same implementer and single reviewer from Step 2 on [real PRs with consenting builders](#private-pilot). Compare with the workflow observed earlier. Keep a clean case in the sample.

**Pass when** at least three real PRs, including work from two outside builders, complete with correct routing, no manual relays and no false verification. A clean PR must end without repair. Record the time, usage, decisions and missed issues for each run. Stop on unintended access or action.

### 4. Test a second independent reviewer on a high-stakes change

Keep the Step 2 pairing for this trial. Add Neon as the second reviewer if its cloud route is supported and approved. Otherwise pause until the builder chooses and authorizes a supported alternative. Give both reviewers the same brief and revision separately. Collect both reviews before sharing either. Combine duplicates with links to the original findings. Preserve unique findings and conflicting verdicts. Ordinary PRs still default to one reviewer.

**Pass when** a controlled run demonstrates a duplicate, a finding unique to one reviewer and an evidence-backed challenge from the implementer. Both reviewers independently recheck the combined list on the same fix. The report retains attribution and shows a disagreement as unresolved. A missing reviewer leaves coverage incomplete. Hypher never silently substitutes a reviewer.

### 5. Set usage and spending limits

**Open founder decision** — May a one-time project approval cover future reviews or repairs, and under which limits? Keep per-action approval unless the founder explicitly changes [product policy](PRODUCT.md#product-boundaries).

Use existing subscriptions without extra API keys. First cap runs, wake-ups and actions per project. Count provider activity separately from requests Hypher sends. Enforce a spending cap wherever charges can accrue. Check remaining allowances before each action and pause if usage or cost cannot be bounded.

Test standing permissions offline first. If approved, limit opt-in grants to named repositories, roles, actions, allowances and an expiry. Make each grant easy to inspect, pause and revoke. “Ask once” applies only to work covered by an active grant.

**Pass when** the founder records a decision and tests prove Hypher stops before it would exceed a run, wake-up, action or spending cap. Reject unapproved work, duplicate requests and expired or revoked grants. Without a standing grant, verify that each review and repair still requires separate approval.

### 6. Make cloud operation reliable

Recover after restarts, delayed events, provider timeouts and exhausted allowances. Preserve approvals, evidence and delivery history. Show progress on demand. Notify the builder once for the outcome or when action is needed.

**Pass when** interruption and restart tests produce no duplicate work, charges or reports, an uncertain delivery pauses safely, and the final acceptance test below passes.

### Final acceptance test

**Our reference multi-agent test** runs only at the end of Step 6. Use the supported cloud agents and roles verified in Steps 2–6. The planned trial has Claude implementing, with Codex and Neon reviewing if those routes pass. Record the actual participants. This three-agent example sets no limit on the models, tools or roles a builder can choose in the [product workflow](PRODUCT.md#the-experience-to-build).

With the Mac off, the implementer opens a PR. Two reviewers assess it independently. Hypher combines their findings and shows disagreements. The original implementer can challenge findings with evidence and makes the authorized repair. Both reviewers independently recheck every original issue on the new commit. The builder receives one report with evidence, unresolved issues and checks, and decides whether to merge. Require zero manual relays, all approvals required by the chosen policy and no automatic merge.

## Reference cases and trial controls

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

The [replay](../prototype/pr-review/cloud-replay.mjs) returns one summary with evidence on demand. A proposed recheck sends nothing. The local reader expects files and reviewer session history. A GitHub comment cannot satisfy those checks by itself. A local checksum grants no cloud authority.

### Cloud baseline

**GitHub evidence · December 24, 2026 UTC.** [Practice PR #221](https://github.com/litterthanlit/hypher/pull/221) used native tools. At 21:57:21 the [first request](https://github.com/litterthanlit/hypher/pull/221#issuecomment-8047505087) went to Codex. Its review of [6beb2ea](https://github.com/litterthanlit/hypher/commit/6beb2ea2ef500ab5471cb1b6d1ac9ae72e581281) identified [overdrawing a gift card](https://github.com/litterthanlit/hypher/pull/221#discussion_r5050494020) and [accepting a cancelled card](https://github.com/litterthanlit/hypher/pull/221#discussion_r5050494026). A [second request](https://github.com/litterthanlit/hypher/pull/221#issuecomment-8047548268) explicitly asked about both on [092aa26](https://github.com/litterthanlit/hypher/commit/092aa260a883ac89b52822807facfabbcca23b59). The [22:00:45 response](https://github.com/litterthanlit/hypher/pull/221#issuecomment-8047578411) gave a general assessment. Both threads later showed resolved. Neither signal supplies an independent verdict for each issue.

**Operator report.** Claude woke, fixed, requested the recheck, tested and resolved the threads without a person relaying messages. Five of seven wake-ups were noise. GitHub alone cannot establish the exact session, cause of a wake-up or absence of human input. Hypher did not participate. Leave #221 untouched.

### Cloud trial

- Before dispatch, test the GitHub mapping offline. Use stable user and app IDs, preserve record IDs without rounding, link jobs to runs and pin comments to their actual revision even after edits. Prove a request survives a restart and two workers cannot send it twice. Test stop, expiry and cancellation without contacting agents.
- Before any live action, confirm the provider supports the intended identity, review trigger and destination. Get explicit permission for the repo, content, participants, actions, time and usage cap. Keep the reviewer read-only. Expose stop and revocation. Never post as the builder to bypass a restriction.
- On a disposable PR with two known issues, compare native behavior to Hypher. Verify one eligible fix, one recheck of the same issues on the new commit and one result. Require evidence that the intended implementer received the work. Test missing evidence and cancellation. Keep merge and thread resolution manual.
- Count Hypher requests, provider wake-ups, human relays, approvals and interruptions separately. Hypher can suppress its own duplicate actions. It cannot promise silence from the host. Record cost and limits before choosing hosting or pricing.
- **Fallback** — If a trigger, recipient or write boundary cannot be verified, stop that action. Return a read-only report with the specific step a human must take. Label the run assisted. A vague recheck stays unclear. Each new cloud provider, account and unattended workflow needs its own evidence.

## Private pilot

**Starting now**, the founder can invite five builders who already get a second opinion and observe their usual workflow under [pilot access](PRODUCT.md#pilot-access). Ask where their agents run, what they relay by hand and who requests the recheck.

**From Step 3**, run Hypher on consenting builders’ PRs. Compare GitHub and their best saved prompt with Hypher on similar work. Include a clean control. Exclude founder trials from external counts.

Before using another builder’s repo, test the exact build on non-sensitive work. Require informed opt-in, supported permissions, disclosed data and usage limits, correct routing, failure recovery, revocation and removal. Apply [installed candidate](EVIDENCE.md#installed-candidate) checks only to the connected continuity path.

Record the revision, time to understand the answer, hands-on minutes, decisions, relays, facilitator help, wrong or missed findings and return for a second PR. A completed automatic review requires the intended participants, the right revision, a recheck when applicable, receipt and **zero manual relays**. Pause on a false clearance, unintended action or disclosure.

Before wider rollout look for three of five returning unprompted and two avoiding a verified mistake or saving five minutes at equal accuracy on two reviews each. Record the strongest counterexample. Compare again if native tools do as well. The [earlier payment target](https://github.com/litterthanlit/hypher/blob/7f08ef6124949b7826f022102a156fa8ccc46c01/docs/PLAN.md#private-pilot) applies only to the Mac pricing experiment. No cloud price has been chosen.

## Evidence

Kept in [EVIDENCE.md](EVIDENCE.md). None of it assigns work. Links to the old headings land here.

- <a id="local-pilot-evidence"></a><a id="1-prove-the-connection"></a><a id="private-result--december-18-2026"></a><a id="original-neon-live-run"></a><a id="mac-original-neon-check"></a><a id="2-review-one-selected-pr"></a><a id="private-assisted-result--december-18-2026"></a><a id="3-recheck-after-a-push"></a><a id="private-watch-result--december-18-2026"></a><a id="4-allow-one-bounded-repair"></a><a id="private-offline-rehearsal--december-18-2026"></a><a id="private-cli-repair-result"></a><a id="5-package-the-private-mac-pilot"></a><a id="private-mac-build--assisted"></a><a id="private-live-mac-run"></a><a id="agent-requested-live-run"></a><a id="zero-reminder-live-run"></a>[Local pilot evidence](EVIDENCE.md#local-pilot-evidence) · Mac review, watch and repair trials from December 2026
- <a id="what-the-prototype-proved"></a>[What the prototype proved](EVIDENCE.md#what-the-prototype-proved) · the first cross-app review and repair
- <a id="known-gaps"></a>[Known gaps](EVIDENCE.md#known-gaps) · paused continuity backlog
- <a id="installed-candidate"></a><a id="continuity-checklist"></a>[Installed candidate](EVIDENCE.md#installed-candidate) · checks for the connected memory product, with the [two-session test](EVIDENCE.md#continuity-checklist)
- <a id="recorded-runs"></a>[Recorded runs](EVIDENCE.md#recorded-runs) · the only runs that support public claims
- <a id="developer-checks"></a>[Developer checks](EVIDENCE.md#developer-checks) · what the corpus, rehearsal and harness cannot prove
