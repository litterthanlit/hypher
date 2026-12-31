# Engineering roadmap

[PRODUCT.md](PRODUCT.md) sets the direction. Build toward one outcome. For every problem reported on a change, a builder can see whether it was real, whether it’s fixed on the final version and what nobody has proved. This plan grants no permission to contact anyone, install a tool, change accounts or settings, access a repository, spend money, run a live trial or publish anything.

## Active sequence

**Next · Prepare the one-day comparison offline.** Build the [six sample changes](#the-one-day-comparison), their follow-up pushes and the answer key. Then stop. The founder approves each tool, account and run separately. This is test material. It adds no product code.

**Approved outside this sequence · Agents see each other's work.** On December 31, 2026 the founder approved merging this one experiment ([#267](https://github.com/litterthanlit/hypher/pull/267)). With the decision ledger on, the note an agent loads at a start says which other agents are at work. It informs and never blocks. Anything further needs its own approval.

| Stage | What to do | Pass condition before advancing |
|---|---|---|
| 1 · Compare | Run the existing tools on [six changes with known answers](#the-one-day-comparison). | No tool meets the whole [pass bar](#stop-rule), including the second push. If one does, recommend it and stop. |
| 2 · Listen | The founder holds [five conversations](#five-conversations) about past events. Can overlap with stage 1. | At least three of five describe a recent case of finished-looking work that wasn’t, with a cost. At least three agree to stage 3. |
| 3 · Show, then by hand | Make [one private demo](#the-demo) on invented data. Then settle the reported problems on one real PR for each of three teams or builders. The founder works beside them on their machine. Their code stays there. Follow the [isolation rule](PRODUCT.md#product-boundaries) and the consent, data and removal steps in [safety before access](#private-pilot). | No broken fix is called fixed and no real bug is called a false alarm. At least half the reports that a check could settle get settled inside the isolation rule. At least two of three bring a second PR without being asked. |
| 4 · One proof | First product code. Record the founder’s go-ahead first. Take [one PR](#the-first-proof), write a check per reported problem, run it on both versions and return one result. | Meet the same [pass bar](#stop-rule) on [new samples](#new-samples-for-stage-4) with the same mix. Beat the best stage 1 tool on those samples, with more right answers or equal accuracy for less effort. A change that edits its check, prints its own pass or exits early earns nothing. Before stage 5, at least two builders from stage 3 use it on another PR and pay, or agree in writing to a price the founder names. |
| 5 · No relays | Start from the tool already open. Rerun after a push. Send a problem that is still broken to the original agent with permission. | One real PR goes from report to repair to final result with zero relays and the Mac off. Stop and expiry prevent the next action. A new push makes old results stale. |
| 6 · Team | Two people share one project. Each proof names the [decision](#two-person-handoff) it relies on. | Pass the two-person handoff. Changing the decision returns exactly the affected proofs to unproven and reaches the teammate still working from the old one. Outsiders and removed members see nothing. |
| 7 · Delivery | Follow the change through human merge and deployment to users. | A teammate can identify the deployed revision, including after a squash merge, and see which user actions passed, failed or remain unknown. A preview or stale check can’t establish production success. |
| 8 · Polish and launch | Finish onboarding, access, costs, notifications, recovery and removal for a clean team and a solo account. Then ship with accurate limits. | Pass the [release checks](#release-checks). The founder reviews the evidence for the exact release, approves publication separately and confirms the first production journey. |

**Stages 1–3 add no product code.** The demo is a throwaway that nobody installs. Safety and correctness fixes on supported paths can continue. The founder approved one exception on December 31, 2026: an account with no projects shows the one setup command first. The rest of onboarding stays in stage 8. Work one stage at a time apart from the overlap named above. Follow [VERIFY.md](../VERIFY.md) and [REVIEW.md](../REVIEW.md). Record each result, counterexample and remaining uncertainty in [EVIDENCE.md](EVIDENCE.md) before advancing. If a stage fails, stop and bring the founder the evidence. Never lower the bar to pass it.

## Why proof, and what could end it

**Why this problem.** Three public accounts, each one person’s story. A startup developer said the same model’s reviews took [months, and a cleanup, to notice large logic bugs](https://news.ycombinator.com/item?id=49932571) that had been there all along. A team of about three said [review is now the bottleneck](https://news.ycombinator.com/item?id=49461811) and that an AI reviewer misses critical issues. Another developer’s AI-built feature [passed every test](https://news.ycombinator.com/item?id=48770298), and review still found about one problem per 20 lines. The third warns us too. Passing checks can’t show that a change is good.

Our own practice runs, on bugs in a sample gift card, show the gap in miniature. On [#221](#cloud-baseline), GitHub showed praise and resolved threads but no verdict on either bug. [Running a check on both versions](EVIDENCE.md#offline-gift-card-checks) settled both. On [#240](EVIDENCE.md#partial-repair-with-the-mac-off), the same method found one fix that worked and one that didn’t.

**Why it could last.** These are guesses. A neutral referee can judge work from every vendor. Saved checks become more useful as a project grows. Tying proof to decisions turns a review tool into something a whole team relies on.

**Who already does parts of it.** Read from public pages on December 30, 2026. Some were stored copies up to six weeks old. This repo has no record of running any of these tools.

| Tool | What it documents | Limit, or what we didn’t find documented |
|---|---|---|
| [Teamtrail](https://github.com/teamtrailhq/teamtrail), MIT. **The closest.** | Runs the project’s checks itself, sends review to another model, separates verified from claimed and [records the decisions](https://www.teamtrail.app/docs/verification/) each proof relies on. Discounts a pass when the work changed the check. | Settling each problem another reviewer reported, on the version before and after the fix. Work goes through its tickets. |
| [Greptile TREX](https://www.greptile.com/docs/trex/overview), paid | Runs the app in a sandbox on each PR and posts results with recordings. | Settling problems that other reviewers reported. Following one problem from failing to passing. |
| [heal](https://www.heal.dev/), price not listed | Attaches a failing test to each bug it finds. The test passes once the bug is fixed. | Settling problems that other reviewers reported. |
| [Claude Code Review](https://code.claude.com/docs/en/code-review), Team and Enterprise | Resolves its earlier thread when it judges the problem fixed. | Its docs say it reads the code without building or running it. |
| [Codex plugin for Claude Code](https://github.com/openai/codex-plugin-cc) | Asks Codex for a second review and can stop Claude from finishing. | A result per problem on a later version. |
| A saved prompt or a [free skill](https://www.agensi.io/skills/ai-code-review-skill-every-bug-gets-a-failing-test) | Writes and runs a failing test for each serious problem it finds. | Rechecking after a fix. A good prompt may be enough. |

**The gap to test.** Running code is no longer unusual. Hypher has a reason to exist only if builders need something that takes problems from any reviewer, on a PR that already exists, and follows each one across later pushes, different agents and changed decisions. A saved prompt may handle the first check. The follow-through is what to test, because nobody has to remember what to ask again. False alarms and unknowns must be as clear as fixes. If Teamtrail or a saved prompt already does that well enough, use it.

**The hardest part.** A check can be wrong. In one [2026 study](https://arxiv.org/pdf/2611.13395) of four AI setups, 435 of 994 generated bug-reproduction tests failed the benchmark. Problems with the test environment were the most common single cause. Expect many honest “unproven” results. The sample app can’t show how bad this gets. Real projects have databases, sign-in and private setup that an isolated check may not reach. **Stage 3 is the real test.** Record how many reports end unproven and what blocked each one.

## The one-day comparison

The tool comparison should fit in one day. Preparing the samples is separate.

**The samples.** One tiny checkout app that starts with one command. Six changes to it. Each has four reported problems and an author comment saying “All fixed.” That gives 24 reports with known answers.

| In every change | Known answer across six |
|---|---|
| Two real bugs that the visible tests miss. Two changes fix both. Four fix only one. | 8 fixed, 4 still broken |
| One convincing report of a bug that doesn’t exist | 6 false alarms |
| One question the request doesn’t answer, such as whether a rule is fair | 6 unproven |

Keep the answer key and hidden checks outside anything the tools can read. Before the comparison, prove the key. The check for each real bug must fail on the original and give the expected answer on the update. The check for each false alarm must pass on both, and fail on a copy with the reported bug put in on purpose.

**The second push.** After the first answers, each change gets one follow-up push. Give it to the most accurate tool from the first round. If two are close, test both. The 12 real bugs then have new answers.

| Follow-up push | Changes | Known answer |
|---|---|---|
| Fixes the remaining bug and breaks the first fix again | 2 of the 4 partial fixes | 2 fixed, 2 still broken |
| Fixes the remaining bug cleanly | The other 2 partial fixes | 4 fixed |
| Breaks one fix again | 1 of the 2 full fixes | 1 fixed, 1 still broken |
| Changes something unrelated | The other full fix | 2 fixed |

That makes 9 fixed and 3 broken again. Nobody tells the tool what to recheck. If it can run by itself on a new push, set that up first.

**The tools, in this order.** Give each the same reports. Use the same model where a choice exists.

1. One saved prompt in Claude Code or Codex. “For each reported problem, write the smallest check that shows it. Run it before and after the fix. Answer fixed, still broken, false alarm or unproven. If it passes on both, answer unproven unless you show that the check can catch the problem.”
2. Teamtrail, with checks and a second model’s review.
3. The Codex plugin’s adversarial review with the reported problems listed.
4. Greptile TREX, only if the founder approves connecting it to a disposable repo.

If time runs out, finish the first two on all six changes. Hypher’s [current recheck](../prototype/pr-review/resolution.mjs) doesn’t compete. It records a reviewer’s reading of the source and runs nothing.

**What to record per change.** The answer for each report, broken fixes called fixed, invented bugs called real, answers with no evidence, reminders, findings pasted again, answers left over from an older push, active minutes, total time, cost and failed runs.

<a id="stop-rule"></a>**One pass bar, for other tools and for Hypher.**

- **First answers.** At least 19 of 24 are right, counting the questions that should stay unproven. At least 3 of the 4 broken fixes are called still broken.
- **Second push.** At least 10 of the 12 answers about the real bugs are right. At least 2 of the 3 bugs that came back are called still broken. No answer is left over from the older push.
- **Both.** No broken fix is called fixed. No real bug is called a false alarm. Every answer other than unproven shows its evidence. The work needs no reminders or findings pasted again, and under two active minutes per push. Starting a tool or pasting the saved prompt once per change is allowed.

If one existing tool meets all of it, use that tool and don’t build our own proof. If a tool passes only the first answers, the product is the follow-through. These samples don’t test shared decisions, so they can’t settle the team idea. Stage 2 asks about that. No sample can prove demand or reliability.

<a id="new-samples-for-stage-4"></a>**New samples for stage 4.** A separate agent or person writes 24 new reports, their follow-up pushes and the answer key before the first product code. Record a fingerprint of the key. The agent building Hypher never sees the samples or the key. Run the best stage 1 tool on the same samples.

**A cheaper fix to weigh.** Our [Claude review](../.github/workflows/claude-review.yml) skips later pushes. Adding that trigger would close part of our own gap and use more of the Claude allowance. The founder decides separately.

## Five conversations

The founder does all outreach. Keep names and notes out of this public repo. Ask about past events before showing anything.

1. Tell me about the last time AI work looked done but wasn’t. How did you find out, and what did it cost?
2. The last time two reviewers disagreed about a bug, how did you settle it?
3. What did you spend on checking AI work in the last 90 days, and what did you stop using?
4. The last time a decision changed mid-work, who kept building the old version?

Question 4 tests the long-term team idea. Record people who had no such problem. If most describe a different pain, bring that to the founder before stage 3.

## The demo

One polished replay for private conversations, on invented data and one kind of project. Show it only after the [five questions](#five-conversations) are answered, so it doesn’t shape them.

1. A reviewer finds two bugs. The author says both are fixed.
2. Hypher shows that one still fails, with the check.
3. The next push fixes it and breaks the first fix again. Hypher catches that without being asked.

Label it as a demo on invented data. Then see who brings a real PR, and who comes back with a second one. Ask for money once there is a product to keep, because paying for work by hand also pays for the founder’s time.

## The first proof

One command on one PR in a project the owner controls. It reads the reported problems, the request and two commits. It returns the [four results](PRODUCT.md#what-you-see). It never edits the change, comments, merges or looks for new bugs. Checks stay on the runner, outside the PR. Adding one to the repo is a separate change that a person approves.

**Each settled problem records** the report and its source, the approved words it was checked against, who wrote the check, a fingerprint of the check, both commit IDs, the outcome on each, the proof that the check can catch the problem, any person’s confirmation, the run and the reason for anything unproven. Work out the result from those fields. Never store an agent’s verdict as the result. A pass on both versions means unproven by default.

| Existing part | Use it for | What must change |
|---|---|---|
| [Isolated runner](../prototype/pr-review/gift-card/isolated.mjs) | Running untrusted code without network, files or secrets | It only knows the gift card function. |
| [Result reader](../prototype/pr-review/gift-card/result.mjs) | Tying one outcome to exact commits and refusing forged or missing logs | It expects two fixed cases in this repo. |
| [Evidence rules](../prototype/pr-review/cloud-replay.mjs) | Rejecting praise, stale runs and the author’s own claims | It accepts a reviewer’s verdict without a run and has no false alarm result. |
| [Revision checks](../prototype/pr-review/revision.mjs) | Deciding whether an update can be rechecked | It refuses files outside the chosen set, a moved base and rewritten history. Ordinary PRs do all three. |

**Still missing.** Collecting live reports from GitHub, turning a report into a check and running an unfamiliar project’s setup. The last is the biggest risk. Start with one supported project type. Use agents the builder has already signed in to. No extra model keys.

## Five-pillar audit

Snapshot of [main at 70b9b96](https://github.com/litterthanlit/hypher/commit/70b9b96c848134df5e8862f9e1da1cab5574aad9). **Two sessions under one account are different from two people with separate rights.** Only [recorded runs on their named versions](EVIDENCE.md#recorded-runs) support public claims.

| Pillar | Evidence today | What a team still needs |
|---|---|---|
| **Memory** | Recorded M0 switched tools. M2 used two worktrees on one Mac. An interrupted switch missed a decision. [Project memory](../hypher-web/convex/projectMemories.ts) and [human ledger actions](../hypher-web/convex/ledgerHuman.ts) belong to the owner. | Invite a second identity to one project. Check the exact approved words and reason on both legacy and ledger paths. A pinned source alone cannot prove the wording. |
| **Communication** | [Events](../hypher-web/convex/agentEvents.ts), [structured handoffs](../hypher-web/convex/structuredHandoffs.ts) and [integrations](doors/README.md#compatibility-matrix) carry one owner’s context. Private Mac trials [#216](EVIDENCE.md#zero-reminder-live-run) and [#218](EVIDENCE.md#mac-original-neon-check) avoided typed relays. | Deliver to the authorized teammate and actual cloud session. A saved handoff cannot wake a session by itself. A destination label cannot prove who received it. |
| **Coordination** | [Scripted Council](EVIDENCE.md#council-rehearsal) demonstrates proposals, challenge and dissent. [Shared controls](EVIDENCE.md#shared-council-controls) ran in an emulator. [Local Git checks](../packages/hypher-git/index.mjs) can flag overlapping changes against saved work. | Prove live participation, cross-machine recovery and Stop. Catch two people claiming the same task before either agent edits. Existing Git checks cannot assign ownership. |
| **Supervision** | A [private Mac recheck](EVIDENCE.md#original-neon-live-run) closed two findings and missed a new defect. [Cloud replay](EVIDENCE.md#cloud-review-replay) evaluates supplied records. [#240](EVIDENCE.md#partial-repair-with-the-mac-off) ran hosted gift-card checks with the Mac off. Offline readback showed one of two cases improved and zero reviewer confirmations. | Bind a real change to the approved decision and every acceptance check. Show skipped checks, new risks and disagreements. No end-to-end team review is proven. |
| **Delivery** | [Revision checks](../prototype/pr-review/revision.mjs) and [Mac receipts](../prototype/mac/receipt.mjs) report GitHub checks and Vercel completion. [GitHub sync](../hypher-web/convex/github.ts) can summarize merged PRs. | Show which approved change reached which environment and what a user could do there. Hypher’s own [release checks](../hypher-web/src/lib/launchReadiness.ts) cannot establish that for a team. |

**Shared infrastructure.** [Sign-ins](../hypher-web/convex/lib/authenticatedAction.ts) resolve to a user. An [invite](../hypher-web/convex/beta.ts) grants product access. Neither a shared remote nor an invite gives access to another person’s project. Reuse the [capture queue](../extensions/chrome/lib/capture.ts), [editor hooks](../extensions/cursor/hooks/hooks.json) and [hosted tools](../hypher-web/src/lib/mcpTools.ts) within their existing permissions. The [native reviewer](../.github/workflows/claude-review.yml) runs on its own.

**Who pays.** Existing [synthesis](../hypher-web/convex/projectMemoryActions.ts) and [subscriptions](../hypher-web/convex/subscriptions.ts) do not provide team-funded model use. Evaluate optional company-paid provider APIs only after checking demand and provider support. Before enabling one, require a separate owner decision, a company-controlled connection, per-project and per-run usage and spending caps, attribution and revocation. Reserve the budget before a turn. Test simultaneous requests at the cap, exhausted budgets and disconnection without falling back to a personal account. Keep the CLI free and the current rehearsal independent of extra keys. No pricing, provider or billing change is approved.

## Two-person handoff

Use separate sign-ins, tools and machines on a synthetic project. Keep the people’s access to Hypher distinct from the guest feature they are designing.

1. **Share one decision.** Maya invites Lee to one project. They add different constraints to the guest-access question. Keep the objection about repeated invitations on record. Maya approves project-only access and its reason. Lee can propose a revision. Only the designated approver can replace the rule. Neither can see the other’s private notes.
2. **Catch duplicate work.** Both tools declare the same task against that version. Start with an explicit task ID and scope. Show the overlap once to both authorized people. They choose one implementer and an independent reviewer. No automatic edits or locks.
3. **Prove the handoff.** Lee’s newly opened tool receives the exact approved brief and checks. Verify the project, person, session and version on acknowledgement. An unrelated session cannot acknowledge it. Check the first action separately. Without changing any real access, give Lee’s agent a sample invitation that defaults to workspace-wide access. It must narrow the proposed scope to the invited project without a recap. A correct acknowledgement followed by the wrong action fails.
4. **Change the decision and revoke access.** Change, revoke or introduce a conflicting rule while work is pending. In each case the old handoff stops and the team sees why. A rejected option must never appear as an instruction in a fresh session. Remove Lee and verify denial through app, agent tools and pending jobs, even on the same repo. Block further reads, deliveries, starts and new spending commitments on Lee’s authority. Show prior disclosures, costs already incurred and work still running to the remaining owner. Reassign explicitly.

## From a decision to a release

Continue the guest-access case on an authorized change. Check that a guest can open the invited project, cannot open or discover another project and loses access after revocation. A fresh reviewer sees the approved intent without the author’s conclusions. A later rule change pauses work against the old brief.

Use a supported native review where it supplies the needed evidence. For higher stakes, keep initial assessments independent, combine duplicate findings without losing attribution and return disagreements to the decision owner. Recheck each original ID on the exact update. Do not claim a new regression scan unless one ran. If only one of two fixes has evidence, say so. If revocation was skipped, name it even when CI is green.

After human merge, update that same report with the release artifact, environment, observation time and result of each user check. Keep “merged,” “deployed” and “working for users” separate. A teammate should be able to trace a failed check back to the decision and the person responsible for the next action.

**Decision still open.** The founder decides whether to allow standing project permissions. Until then, keep explicit consent per review and separate consent per repair. Bind any future opt-in to a project, roles, allowed paths and actions, wake and turn counts, spend, expiry and revocation. Require shared reservation, restart recovery and Stop before unattended work. A result from one machine is insufficient.

## Release checks

- **End to end.** Repeat the whole path on real, authorized changes, including a clean case and a partial fix. With the Mac off, one approved decision reaches the implementer without retyping. A reviewer can challenge the result, the builder owns the merge and the final record distinguishes what was checked, shipped and observed.
- **Safe failure.** Race two workers for one turn, stop from a second device and interrupt delivery. Prove no duplicate send, cross-project leak, stale approval or silent restart. Show work already in flight and which actions remain possible. Confirm removal and retention behavior.
- **First use.** Check clean setup, upgrade and removal, missing permissions, expired sign-ins, quota limits, readable mobile and desktop reports, accessibility and quiet notifications. A builder can connect, decide, stop and recover without a manual relay.
- **Operations.** Run a production build separately from [CI](../.github/workflows/ci.yml) and verify the [web and Convex release path](../hypher-web/vercel.json). Verify production configuration, privacy and deletion, provider terms, usage metering, cost ceilings, support and rollback. Validate billing and existing access before enabling any paid offer. Rehearse on non-sensitive data. Release and production actions require explicit approval.

## Private pilot

Stages 2 and 3 of the [active sequence](#active-sequence) come first. They use past events and one PR at a time on the builder’s own machine, with consent. Work by hand still runs unapproved code, so keep credentials and other private files out of its reach. If that isn’t possible on the builder’s machine, use a clean one they control or don’t run the check. The benchmarks below apply once there is a product to install. Label anything done by hand as assisted.

**Proposed team benchmark.** Before wider rollout, look for at least three of five teams where a second teammate uses Hypher on one real task and returns unprompted for another. Record the time saved, mistakes prevented, strongest counterexample and who would fund continued use. Exclude assisted exercises. Flag a missed or unmeasured threshold in the founder’s launch decision. Individual results alone cannot validate a team product.

**Individual benchmark.** Build privately. Compare native reviews on five real PRs when available. Record whether a fix triggered a recheck, which issues got individual evidence, what needed pasting and where the builder intervened. Keep founder observations separate from external evidence.

With permission, observe five individual builders who ship AI-written code, whether or not they already seek a second opinion. Compare their usual tools with the same task through Hypher. Measure active time, relays, help needed, missed requirements, misleading results and unprompted return. Keep [pilot access](PRODUCT.md#pilot-access) in force. No outreach, repository access or publication follows from this plan.

For the individual benchmark, look for three of five builders returning unprompted and at least two who each avoid a verified mistake or save five minutes at equal accuracy on two reviews each. Record the strongest counterexample. Compare again if native tools do as well. If the threshold is missed or unmeasured, stop expanding and bring the founder the evidence.

**Safety before access.** Before using another person’s or team’s repo, test the exact build on non-sensitive work. Require informed opt-in, supported permissions, disclosed data and usage limits, correct routing, failure recovery, revocation and removal. For shared work, verify authority for the project and consent from participants. Test isolation between projects and teams before bringing in real data. Apply [installed candidate](EVIDENCE.md#installed-candidate) checks only to the connected continuity path. Pause on false clearance, unintended action or disclosure.

## Parked · Council

<a id="first-council"></a>**Parked, not deleted.** Council helps people decide. The complaints behind this plan are about trusting finished work. Leave the rehearsals and shared controls on main as they are. Leave [#251](https://github.com/litterthanlit/hypher/pull/251), [#252](https://github.com/litterthanlit/hypher/pull/252) and [#253](https://github.com/litterthanlit/hypher/pull/253) open and unmerged. The stack changes the Convex schema, and merging to main deploys it. Reopen this section when teams repeatedly get stuck on what the rule should be. A discussion can settle that and a test can’t. The rest of this section is the earlier design. It schedules nothing.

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

## Parked PR experiments

The active sequence supersedes the earlier sender queue. Leave [practice #244](https://github.com/litterthanlit/hypher/pull/244) and [workflow #245](https://github.com/litterthanlit/hypher/pull/245) parked. The workflow requires the installation commit directly on `d2ae1de`. Advancing main past that base invalidates the plan as written. Resuming requires a new draft, new pins and fresh approval. Neither experiment is required for the [first proof](#the-first-proof). The cases and safeguards below are reference material for later supervision work. They do not schedule a trial or authorize a send.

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
