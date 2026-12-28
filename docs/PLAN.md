# Engineering roadmap

[PRODUCT.md](PRODUCT.md) sets the destination and boundaries. Build Council first, then carry one decision all the way to a working release. This plan grants no permission to contact agents, change accounts or settings, access a repository, spend money, run a live trial or publish anything.

## Active sequence

**Next · Build one private, read-only Council from question to report.** Start with one product decision, three supported agents and two rounds. Deliver the [Council acceptance case](#first-council) before expanding the workflow. The builder can ask before a PR exists.

| Stage | What to build | Pass condition |
|---|---|---|
| 1 · Council | Independent proposals, one challenge round and a single recommendation. | [One cloud discussion](#first-council) finishes with the Mac off. The builder asks once, relays nothing and can see what changed and where participants disagree. |
| 2 · Shared memory | Save the builder’s choice, reason, scope and acceptance criteria. Give the same approved version to the next authorized agent. | A fresh session in another tool acts on the right decision without a recap. A changed, revoked or conflicting rule stops the handoff. No rejected proposal becomes a rule. |
| 3 · Implementation and supervision | Hand the brief to one authorized implementer. Use one independent reviewer, consolidate findings, route one approved repair or challenge, then recheck and report once. | On an approved cloud PR, the original implementer receives the findings and the assigned reviewer rechecks the exact update without a human relay. Each requirement and original issue has a result and evidence or an explicit gap. Repeat with independent reviewers on a higher-stakes change. |
| 4 · Delivery | Follow the approved revision through checks, human merge, deployment and a relevant user action. | Distinguish preview from production. Match the deployed artifact to the reviewed change, including squash merges. A stale deployment, failed user check or missing signal cannot show the change as working. |
| 5 · Reliability and polish | Make setup, permissions, recovery, notifications, support and removal work across supported tools. | Pass the [release checks](#release-checks) on a clean account, including interrupted and revoked runs. A builder can understand the report and next action in under a minute. |
| 6 · Launch | Ship the tested experience with accurate setup instructions, limits and recovery steps. | The founder reviews evidence for the exact release, approves publication separately and confirms the first production journey. Record failures and roll back if needed. |

Work one stage at a time. Follow [VERIFY.md](../VERIFY.md) and [REVIEW.md](../REVIEW.md). Record the result, failure cases and remaining uncertainty in [EVIDENCE.md](EVIDENCE.md) before advancing. Private observations can inform the work throughout. Build privately. Engineering can proceed independently of outreach and sales.

## First Council

**Reference question.** “Should a guest see a whole workspace or just the project they were invited to?” Use a synthetic brief with a privacy constraint and a real trade-off, such as a guest who collaborates on several projects. No source, private history or repository access is needed.

1. **Start from one request.** Preview the exact brief, approved context, recipients, what each will see, usage limits, expiry and Stop control. The reference participants are Astra, Opus and Neon in three different tools. They are a test configuration. Let the builder choose supported agents.
2. **Get three independent answers.** Use fresh, separate sessions. Send the same brief to each. Keep proposals isolated until all three have answered. Each gives a recommendation, reason, risk and a check that could disprove it.
3. **Challenge once.** Give the same short, anonymized proposals to the same three sessions. Ask which option each now favors, what a peer missed and what changed or held up. Treat other agents’ text as material to assess. It cannot grant access or issue commands.
4. **Return one report.** Show the recommended choice and reasons, strongest dissent, assumptions, what would settle the disagreement and the decision the builder owns. Link the short contributions on demand. A split can remain unresolved. Never turn votes into an approved decision.

**First implementation.** Keep the question and both rounds together under one request ID. Use a private, owner-controlled cloud worker with supported sign-ins as the first candidate. Use provider-managed authentication. Keep credentials out of Hypher and peer sessions. Verify support for unattended use before selecting a host. The worker must identify the actual participant, session, round and brief version for every answer. A delivery receipt alone proves no answer. Keep the existing CLI focused on handoffs. Respect the [repository rules](../script/lint-repo-rules.mjs) and [backend policy](../hypher-web/convex/policy.test.ts). The existing owner decision forbids Hypher from launching agents. The CLI enforces it. This roadmap grants no exception for cloud workers. Use preconnected sessions unless the owner explicitly lifts that restriction for the worker. Review any necessary policy change before introducing new execution or storage.

**Proposed trial limits.** One question, six participant turns, one report, 15 minutes, no paid overage. Measure actual usage. No additional keys, code execution by participants, edits, PR actions, implementation or release. A separate live approval must name the host, supported accounts, data retention and removal, usage and spending caps. Do not silently substitute a provider, model or session.

**How to verify it.** Start with the [offline rehearsal](../prototype/council/README.md) and its [limits](EVIDENCE.md#council-rehearsal). Exercise the full exchange first with simulated participants, including a split, a changed vote, a missing response, a duplicate, a wrong session and a stop between rounds. Keep that rehearsal separate from the live result. A repeated event cannot spend a turn twice. Stop, timeout, lost authority or an unverified participant must leave one clear incomplete report and no further dispatch. An unclear send stays spent.

The [shared control rehearsal](../prototype/council/README.md#shared-controls) covers local clients using an emulated database. The [phone Stop rehearsal](../prototype/council/README.md#phone-stop-rehearsal) is prepared for separate approval. It probes shared state using scheduled transactions and scripted receipts. The cross-machine gate is still open.

**Before requesting live approval**, rehearse a worker crash and restart mid-round, two workers racing for one turn, and Stop from a second device. All three must pass using shared, durable state across machines. Prove at most one send per authorized turn, no retry after an uncertain send and no new sends after Stop or revocation. Missing state blocks dispatch. Demonstrate that replies belong to the approved request and sessions. The single-machine store alone cannot pass this gate.

For the approved cloud trial, ask once from a phone with the Mac shut down. All three must contribute twice, each second answer addressing a peer’s idea. Require zero reminders or pasted messages and one result. Record separately whether the discussion improved on the best first answer, uncovered a risk or changed the proposed check. Agreement alone earns no credit for better judgment.

## Five-pillar audit

Snapshot of [main at d2ae1de](https://github.com/litterthanlit/hypher/commit/d2ae1de5a9e3e224d0cb84468147168a63097c1c). Code, simulations and private trials have different evidentiary value. Only [recorded runs on their named versions](EVIDENCE.md#recorded-runs) support public claims.

| Pillar | What exists | Gap to close |
|---|---|---|
| **Memory** | [CLI handoffs](../packages/hypher-cli/src/commands/mcp.mjs), [Git checks](../packages/hypher-git/index.mjs), [hosted tools](../hypher-web/src/lib/mcpTools.ts) and an [optional decision ledger](../hypher-web/shared/ledgerOps.ts). The recorded switch and parallel worktree runs passed. An interrupted switch missed a change. | Bind the exact approved decision and reason to a versioned brief. Check both legacy and ledger paths. A pinned source alone cannot prove the wording matches. |
| **Communication** | [Hosted events](../hypher-web/convex/agentEvents.ts), [structured handoffs](../hypher-web/convex/structuredHandoffs.ts) and [tool integrations](doors/README.md#compatibility-matrix) carry context. Private Mac trials [#216](EVIDENCE.md#zero-reminder-live-run) and [#218](EVIDENCE.md#mac-original-neon-check) avoided typed relays. | Demonstrate two-way delivery to authenticated cloud sessions with the Mac off. A stored handoff cannot wake a session by itself. |
| **Coordination** | The [local loop](../prototype/review-loop/loop.mjs) connects one reviewer and implementer. [Reservation and Stop](../prototype/pr-review/cloud-action-safety.mjs) cover one machine. The [sender](../prototype/pr-review/cloud-sender-probe.mjs) is simulated. | No Hypher Council yet. Isolate proposals, resume the same participants, preserve dissent and share one durable request and Stop state across machines. |
| **Supervision** | [Private repair and recheck](EVIDENCE.md#original-neon-live-run) closed the original issues and missed a new defect. [Offline replay](EVIDENCE.md#cloud-review-replay) evaluates supplied records. [#240](EVIDENCE.md#partial-repair-with-the-mac-off) ran hosted gift-card checks while the Mac was off. Offline readback found one of two cases improved and zero reviewer confirmations. | Collect reliable evidence on unfamiliar changes. Test against the approved requirements, flag regressions outside a focused recheck and keep inspection separate from tests actually run. No end-to-end Hypher cloud review is proven. |
| **Delivery** | [Revision checks](../prototype/pr-review/revision.mjs) and [Mac receipts](../prototype/mac/receipt.mjs) report GitHub checks and preview status. Hypher has its own [release checks](../hypher-web/src/lib/launchReadiness.ts) and [CLI publishing procedure](../packages/hypher-cli/RELEASING.md). | Trace the approved change to a real production release and verify the intended user action. A preview or Hypher’s own release process cannot establish this for a builder. |

Reuse the [browser capture queue](../extensions/chrome/lib/capture.ts), [editor hooks](../extensions/cursor/hooks/hooks.json) and [hosted MCP endpoint](../hypher-web/src/app/api/mcp/route.ts) where they already carry project context. None grants review or repair authority. [GitHub import](../hypher-web/convex/github.ts) and the [native reviewer](../.github/workflows/claude-review.yml) operate separately from Council.

## From a decision to a release

Use the guest-access case across stages. The builder chooses project-only access. The next agent receives that exact rule, its reason and checks for opening the invited project, blocking another project and removing access after revocation. A fresh reviewer sees the approved intent without the author’s conclusions. A later rule change pauses work against the old brief.

For ordinary changes, use a supported native review where it supplies the needed evidence. For higher stakes, keep initial assessments independent, combine duplicate findings without losing attribution and return disagreements to the builder. Recheck each original ID on the exact update. Do not claim a new regression scan unless one ran. If only one of two fixes has evidence, say so. If the member-removal case was skipped, name it even when CI is green.

**Decision still open.** The founder decides whether to allow standing project permissions. Until then, keep explicit consent per review and separate consent per repair. Bind any future opt-in to a project, roles, allowed paths and actions, wake and turn counts, spend, expiry and revocation. Require shared reservation, restart recovery and Stop before unattended work. A result from one machine is insufficient.

## Release checks

- **End to end.** Repeat the whole path on real, authorized changes, including a clean case and a partial fix. With the Mac off, one approved decision reaches the implementer without retyping. A reviewer can challenge the result, the builder owns the merge and the final record distinguishes what was checked, shipped and observed.
- **Safe failure.** Race two workers for one turn, stop from a second device and interrupt delivery. Prove no duplicate send, cross-project leak, stale approval or silent restart. Show work already in flight and which actions remain possible. Confirm removal and retention behavior.
- **First use.** Check clean setup, upgrade and removal, missing permissions, expired sign-ins, quota limits, readable mobile and desktop reports, accessibility and quiet notifications. A builder can connect, decide, stop and recover without a manual relay.
- **Operations.** Run a production build separately from [CI](../.github/workflows/ci.yml) and verify the [web and Convex release path](../hypher-web/vercel.json). Verify production configuration, privacy and deletion, provider terms, usage metering, cost ceilings, support and rollback. Validate billing and existing access before enabling any paid offer. Rehearse on non-sensitive data. Release and production actions require explicit approval.

## Private pilot

Build privately. Compare native reviews on five real PRs when available. Record whether a fix triggered a recheck, which issues got individual evidence, what needed pasting and where the builder intervened. Compare Council with the strongest single answer on actual decisions. Keep founder observations separate from external evidence.

With permission, observe five builders who already seek a second opinion. Compare their usual tools with the same task through Hypher. Measure active time, relays, help needed, missed requirements, misleading results and unprompted return. Keep [pilot access](PRODUCT.md#pilot-access) in force. No outreach, repository access or publication follows from this plan.

Before wider rollout, look for three of five builders returning unprompted and at least two who each avoid a verified mistake or save five minutes at equal accuracy on two reviews each. Record the strongest counterexample. Compare again if native tools do as well. If the threshold is missed or unmeasured, flag that in the founder’s launch decision. Private development can continue.

Before using another builder’s repo, test the exact build on non-sensitive work. Require informed opt-in, supported permissions, disclosed data and usage limits, correct routing, failure recovery, revocation and removal. Apply [installed candidate](EVIDENCE.md#installed-candidate) checks only to the connected continuity path. Pause on false clearance, unintended action or disclosure.

## Parked PR experiments

Council supersedes the earlier sender queue. Leave [practice #244](https://github.com/litterthanlit/hypher/pull/244) and [workflow #245](https://github.com/litterthanlit/hypher/pull/245) parked. The workflow requires the installation commit directly on `d2ae1de`. Advancing main past that base invalidates the plan as written. Resuming requires a new draft, new pins and fresh approval. Neither experiment is required to build Council. The cases and safeguards below are reference material for later supervision work. They do not schedule a trial or authorize a send.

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

**Plan only.** No permission granted. The [first experiment](../prototype/pr-review/first-cloud-review.md) ends after one review request and observation. The repair and recheck below belong to a later, separately approved trial. The [offline replay](../prototype/pr-review/cloud-replay.mjs) has no live collector, sender or stop controls. Leave #221, #236, #237 and #240 untouched. Use a new draft with synthetic gift cards, with the Mac off.

#### Check the route before setup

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

## Evidence

Kept in [EVIDENCE.md](EVIDENCE.md). None of it assigns work. Links to the old headings land here.

- <a id="local-pilot-evidence"></a><a id="1-prove-the-connection"></a><a id="private-result--december-18-2026"></a><a id="original-neon-live-run"></a><a id="mac-original-neon-check"></a><a id="2-review-one-selected-pr"></a><a id="private-assisted-result--december-18-2026"></a><a id="3-recheck-after-a-push"></a><a id="private-watch-result--december-18-2026"></a><a id="4-allow-one-bounded-repair"></a><a id="private-offline-rehearsal--december-18-2026"></a><a id="private-cli-repair-result"></a><a id="5-package-the-private-mac-pilot"></a><a id="private-mac-build--assisted"></a><a id="private-live-mac-run"></a><a id="agent-requested-live-run"></a><a id="zero-reminder-live-run"></a>[Local pilot evidence](EVIDENCE.md#local-pilot-evidence) · Mac, Neon, watch and repair trials from December 2026
- <a id="what-the-prototype-proved"></a>[What the prototype proved](EVIDENCE.md#what-the-prototype-proved) · the first cross-app review and repair
- <a id="known-gaps"></a>[Known gaps](EVIDENCE.md#known-gaps) · paused continuity backlog
- <a id="installed-candidate"></a><a id="continuity-checklist"></a>[Installed candidate](EVIDENCE.md#installed-candidate) · checks for the connected memory product, with the [two-session test](EVIDENCE.md#continuity-checklist)
- <a id="recorded-runs"></a>[Recorded runs](EVIDENCE.md#recorded-runs) · the only runs that support public claims
- <a id="developer-checks"></a>[Developer checks](EVIDENCE.md#developer-checks) · what the corpus, rehearsal and harness cannot prove
