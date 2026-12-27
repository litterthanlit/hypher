# Engineering roadmap

[PRODUCT.md](PRODUCT.md) defines the experience and limits. **Cloud agents come first.** The Mac pilot remains available for local work. This plan grants no permission to contact agents, access another repo, change settings, consume plan allowances or post to GitHub.

## Active sequence

**Next · [One manual Codex request](../prototype/pr-review/first-cloud-review.md) with the Mac off.** Only the founder can start it. Observe whether a GitHub Actions comment leads to a review of one pinned draft. This tests the sender alone. It grants no repair, follow-up or standing permission. Keep the earlier practice PRs untouched.

| Order | Work | Evidence needed to proceed |
|---|---|---|
| 1 | Complete · [Replay the two gift card findings offline](EVIDENCE.md#cloud-review-replay). | The [synthetic cases](#first-change) distinguish a partial fix from a misleading all-clear. |
| 2 | [Replayed #221 read-only](EVIDENCE.md#read-only-comparison). Guided founder feedback recorded. | Keep the human check of the request, revisions, limits on actor attribution and evidence per finding distinct from the founder’s preference. Record agreement or discrepancies before a live trial. |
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

The [first experiment](../prototype/pr-review/first-cloud-review.md) uses GitHub's first run number for one attempt and a reference in the review for attribution. It ends after read-only observation. Leave #221, #236, #237 and #240 untouched.

**After the experiment**, move [the local record](../prototype/pr-review/cloud-action-safety.mjs) into Convex. Share one reservation and Stop across machines. On an eligible PR use one outside reviewer, return findings to the original builder for an approved repair, recheck once and report once. Add a second reviewer after real PRs show time saved. The automation below still needs separate approval.

#### Future automated trial · check the route before setup

The [offline gift card checks](EVIDENCE.md#offline-gift-card-checks) exercise known examples. Keep independent test results separate from reviewer verdicts. Use fresh, undisclosed cases to measure discovery. Reusing these examples only tests the handoff.

The [manual gift card workflow](../.github/workflows/gift-card.yml) is a test-only step. [Local Docker rehearsal](EVIDENCE.md#isolated-gift-card-rehearsal) covers the test boundary. The [first three hosted runs](EVIDENCE.md#hosted-gift-card-checks) lack per-case records. On [#240](EVIDENCE.md#partial-repair-with-the-mac-off) Hypher read a partial repair from a failed job. The exact hosted breakdown for #237 remains unknown. Dispatch only from trusted main with a fresh, approved practice PR and both full commit IDs. Never run candidate code in the sender or a privileged workflow. A test result grants no authority to send, repair or merge.

- A [manually started workflow](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/manually-run-a-workflow) on trusted main could use [GitHub’s job identity](https://docs.github.com/en/actions/concepts/security/github_token). [Codex](https://learn.chatgpt.com/docs/third-party/github) supports focused PR reviews. Acceptance of that sender and per-issue replies remain unproven. Never post as the builder to bypass a restriction.
- Check native reviews, CI, previews and comment triggers before setup. If opening a draft could start an unapproved review, stop before creating it. [Claude Auto-fix](https://code.claude.com/docs/en/claude-code-on-the-web#auto-fix-pull-requests) can wake on unrelated events and reply under the owner’s account. Keep it off unless the recipient, triggers and write limits can be enforced. Any uncertain identity, access, cost or side effect requires the [assisted path](#stop-and-fallback).

#### Practice brief

Include this contract in the approved task before the first practice run. Use a single dependency-free module at `practice/trial-card.mjs`. Export a synchronous `payWithGiftCard(card, orderCents, now)`. The card has `balanceCents`, a boolean `cancelled` flag and an ISO timestamp `expiresAt`. The current time is a Date. Reject expired cards. For a valid card, apply at most the available balance toward the order. Return `{ card: { balanceCents }, stillToPayCents }` with safe integer amounts in cents. For a cancelled card, throw an Error with the exact message `cancelled` or `This gift card has been cancelled`. Other errors or wording are inconclusive.

#### Offline first-review preview

[Preview the request](../prototype/pr-review/cloud-review-preview.mjs) with simulated setup and review grants and a current snapshot. The [rehearsal](../prototype/pr-review/cloud-review-preview.test.mjs) checks the fresh draft, identities, exact files and revision, clock, stop state, included usage and unused first request. The v2 template includes the full practice brief even when the PR has no tests. It asks for read-only inspection without executing submitted code. A v1 approval cannot authorize it. The reviewer gets the requirements without the author’s conclusions or the seeded examples. Repo docs and commit messages may still reveal the answers, so this exercise measures the handoff. Only an initial review is modeled. It cannot grant a repair or recheck. [Reading a test result](EVIDENCE.md#reading-future-results-offline) is separate.

Before the builder decides, `draftCloudReview` shows the proposed message, roles, files, revisions and expiry without granting permission. It uses the same checks and wording as the approved preview. The [local approval store](../prototype/pr-review/cloud-action-safety.mjs) rejects a pending request and remembers reservations and Stop across restarts on one machine. Both components trust their caller about identity, setup and PR state. No live collector or sender exists. A live experiment needs authenticated accounts and session IDs, enforceable limits and shared controls. Whether the reviewer accepts the sender is the question under test.

#### Proposed approval card

Show the builder the exact brief, accounts, provider access and retention, stop link, caps and UTC expiry before setup. Show each outgoing message or bounded template before authorizing it. Bind new IDs as they become available. Verify the grant, destination, base, current head and remaining budget immediately before each action.

| Single-use grant | Maximum authority |
|---|---|
| Setup | In `litterthanlit/hypher`, pin trusted main, base commit and a fresh practice branch. One Claude cloud session may push A and open a draft. Only `practice/trial-card.mjs` and `practice/trial-card.test.mjs` may change. |
| Review | Bind the returned session, PR number, A, sender and independent Codex reviewer. Allow one review of A and findings only. No code writes. Give Codex the request without the author’s conclusions or the two seeded answers. Record any prior exposure. |
| Repair | After findings, separately approve the exact handoff to that Claude session, one focused test run and one normal push of a single direct child B within scope. Confirm receipt by that session and check the actual push. Stop on disagreement or scope drift. |
| Recheck | Allow one Codex recheck of the same issues on B only if explicitly included in review consent or separately granted. Bind the actual B hash and finding IDs before sending. |

**Access.** Read PR metadata, comments, reviews, commits, paths, [checks](https://docs.github.com/en/rest/checks/runs#list-check-runs-for-a-git-reference) and [jobs](https://docs.github.com/en/rest/actions/workflow-jobs#list-jobs-for-a-workflow-run) with `contents: read`, `pull-requests: read`, `checks: read` and `actions: read`. Only the isolated [comment sender](https://docs.github.com/en/rest/issues/comments#create-an-issue-comment) needs `pull-requests: write`. This grants broader access, so enforce the approved PR and message allowlist. Never execute PR code in a privileged job. No other writes, settings changes, merge, thread resolution, publishing or deployment.

**Limits.** 30 minutes from setup approval including waits. At most two Codex reviews (A and B), one Claude setup, one repair wake and one result in the run summary. Allow at most one outbound request per approved action. Count native triggers too. Reserve each action before sending. Never resend on timeout, duplicate events or uncertain delivery. Use existing subscriptions and included runner minutes only. No extra keys or paid overage. Stop if caps cannot be enforced.

Share only approved summaries, IDs and evidence links. Keep no separate raw payloads, code, transcripts or logs. Disclose where records persist and how to remove them.

#### One recheck, even if Codex gives a generic answer

Ask once, after confirming B. Use the actual IDs and full commit hash in the approved request.

> Recheck F1 (balance limit) and F2 (cancelled card) on commit B. For each, report fixed, open or unclear, how you checked, expected and actual behavior, and a separate evidence link. Say which tests you ran and what you could only inspect.

Score F1 against a $10 card on a $15 order (zero balance and $5 due). F2 must reject a cancelled card.

- Link the complete response, including inline findings, to the assigned reviewer, request ID and version, and B. A linked “Nice work!” alone means **answered, 0 of 2 verified**. Name both missing checks. The attempt is spent. No reminders. A missing or ambiguous receipt stops dispatch. An account name cannot identify a session.
- Require distinct evidence on B for each verdict, separate from the reply receipt. Author claims, resolved threads and green CI alone prove neither fix. Report tests only with confirmed execution and coverage. Map timeouts to failures before replay. Never turn skipped, cancelled or unreadable results into passes.
- **Pass** requires confirmed delivery, one in-scope repair, one recheck, two independently supported verdicts (fixed or open), zero human relays and one report naming B, gaps and next action. Only two fixed verdicts earn 2 of 2. One verified and one unclear earns 1 of 2 and leaves the proof goal incomplete. Compare requests, wakes, approvals, human steps, interruptions, time and spend against [#221](#cloud-baseline). Mark unknowns.

#### Stop and fallback

From GitHub **Actions → trial run → [Cancel workflow](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/cancel-a-workflow-run)**. For revocation also [disable the trial workflow](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/disable-and-enable-workflows). Require a durable stop for this grant, drop queued actions and reject late events, restarts and reruns. Confirm no further sends. Already dispatched work may continue. Stop active provider tasks separately, turn off Claude Auto-fix in the PR’s Changes card and verify the last push. If necessary the owner can [suspend the relevant GitHub App](https://docs.github.com/en/apps/using-github-apps/reviewing-and-modifying-installed-github-apps) after checking impact on other repos. Revocation does not erase existing records.

**Assisted fallback.** Return one read-only report with the blocker and exact human step, such as requesting review in GitHub or giving Claude the approved findings. After a vague recheck, list the specific cases to verify independently under fresh consent. No substitute identity or automatic retry. Record manual intervention as assisted.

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
