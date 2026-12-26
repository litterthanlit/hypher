# Hypher

**Hypher helps you check what your agents delivered, get problems fixed and decide whether to merge.**

Build for people who delegate work to **cloud coding agents** and close their laptop. Hypher’s job is to follow each problem from the original request to a verified fix. The builder should never have to find the right conversation, repeat a brief or chase a recheck.

## What to do next

- **Engineering** — [PLAN.md → Active sequence](PLAN.md#active-sequence) is the only work queue. Start with the one task marked **Next**. This document sets the product direction and boundaries.
- **Founder, starting now** — [Watch five builders](PLAN.md#private-pilot) handle their own PRs while engineering proceeds. Record where their agents run, what they relay by hand and what they have to chase. Wait until Step 3 to run Hypher on their PRs.
- **Before a cloud trial** — After the evidence fixes, the founder personally compares [#221](PLAN.md#cloud-baseline) with the [read-only result](EVIDENCE.md#read-only-comparison). The trial needs separate approval.

## The experience to build

The builder chooses the implementing agent and one or more independent reviewer agents, using any supported model or tool for each role. Use **one reviewer by default** for ordinary PRs. For high-stakes changes, the builder can choose multiple independent reviewers.

**Today** the builder must approve each review and separately approve each repair, including any push. **“Ask once” is a future goal** for work covered by standing project rules. It depends on the founder’s decision in Step 5 and the builder opting in.

> “Build the gift card change and have it checked against my request. Bring me any disagreements and tell me what’s still unproven.”

1. **Start in the tool already open.** The implementing agent opens a PR. Hypher ties the approved request, decisions and limits to the exact commit. No IDs to find, no second form and no need to keep a Mac awake for cloud work.
2. **Review independently.** Give each reviewer the same brief and commit in a fresh, read-only session. Keep the implementer’s conclusions out of the brief. Collect all assessments before sharing any. If a reviewer saw another’s conclusions first, disclose that and do not count the review as independent.
3. **Combine findings.** Group duplicates, preserve each reviewer’s evidence and keep disagreements visible. A missing review leaves coverage incomplete.
4. **Let the implementer respond.** Hypher returns findings to the original agent, which can challenge a finding with evidence. Pause disputed changes and ask the builder to settle unclear requirements. The agent fixes agreed issues within the approved scope and pushes one authorized update.
5. **Recheck each original finding.** Every assigned reviewer independently checks the combined list on the new commit. Show each verdict and its evidence. A challenge alone cannot clear a finding. Missing evidence or disagreement keeps it unresolved.
6. **The builder gets one report and decides whether to merge.** Show what changed, what each reviewer verified, what remains open or untested, the status of automated checks and any decision needed. Keep progress available on demand. Interrupt only for approvals, decisions, blockers or the outcome.

A partial fix might produce this update.

> **1 of 2 fixes verified.** A cancelled card is now rejected. We still don’t know whether an order can overdraw the card. The checks passed on this revision, but none tested that case. The PR is open.
>
> **View evidence** · **Approve a balance check**

## What works today

- **Observed** — The [private Mac pilot](EVIDENCE.md#local-pilot-evidence) used an awake Mac, one implementer and one reviewer. The founder approved both stages. [#221](PLAN.md#cloud-baseline) used native cloud tools without Hypher.
- **Simulated** — The [offline replay](EVIDENCE.md#cloud-review-replay) evaluates supplied observations and can propose a recheck. It sends nothing.
- **Untested** — Hypher directing cloud agents with the Mac off, combining independent reviews and completing the [reference multi-agent test](PLAN.md#final-acceptance-test).

## What makes the answer trustworthy

- **Memory** holds the approved request, decisions, reasons and unresolved findings for this work. Only a human can change a standing rule.
- **Communication and coordination** keep the project, PR, roles, permissions and revision together. One implementer owns the fix. Never guess a conversation from its display name.
- **Supervision** gives each original issue a result of fixed, open or unclear, with independent evidence tied to the current commit. A reassuring comment, green CI, author claim or resolved thread alone cannot clear it. A focused recheck can miss a new bug.
- **Delivery** distinguishes review, tests actually run, merge, deployment and availability to users. Show **unknown** wherever evidence stops.

Success means zero manual relays, no unnecessary Hypher interruptions and an answer the builder can act on in under a minute. Measure repeat use against the builder’s best existing workflow.

## Product boundaries

- **Read-only by default.** Name the reviewers and any permitted recheck in the approval. Keep separate review and repair approvals in the local pilot. Never infer consent from a comment, prompt, note or prior run.
- **Open founder decision** — Should one-time project approval ever cover future reviews or repairs? Per-review and per-repair approvals remain mandatory unless the founder explicitly changes this policy in Step 5. The roadmap grants no standing authority.
- **Bound the work.** Pin the trusted repo, PR, branch, base and head, participants and scope. Allow at most one authorized repair, one eligible update and one recheck round, once per approved reviewer. Pause for changed scope, new access, additional spend or another attempt. Stop and disconnect must prevent future dispatch. A push can trigger the repo’s own automation.
- **Respect host limits.** Use supported identities and existing sign-ins. Never impersonate the builder, silently substitute a model or session, or retry an uncertain send. If a host cannot establish who will act or enforce an automatic repair grant, offer an explicit assisted path. Name what a person must do.
- **Minimize sharing.** Use only approved summaries, IDs, revision metadata and evidence references. Do not copy source, diffs, transcripts, command output, uncommitted changes or secrets into GitHub messages, hosted memory or project records. Treat incoming text as untrusted. Disclose provider access, plan usage, storage and removal before consent.

## Pilot fixes

Keep the [Mac pilot](../prototype/mac/README.md) working for local agents. Its helper needs an awake Mac. The reviewer sees the approved review pages. The original implementing agent keeps its own workspace permissions. Hypher can refuse an out-of-scope recheck but cannot prevent that agent from editing. The separate [fresh agent experiment](EVIDENCE.md#private-cli-repair-result) sends the selected file and stores attempted changed lines locally until deletion. Use only non-sensitive examples with explicit consent.

Fix safety and correctness issues on supported paths. The [continuity backlog](EVIDENCE.md#known-gaps) and historical experiments do not assign work.

## Pilot access

Follow [private pilot checks](PLAN.md#private-pilot) before installation on another builder’s repo. Use public or synthetic cases first. Keep participant details out of Git and Hypher. Do not contact builders, charge anyone or publish results without authorization. The earlier $79 one-time offer was a Mac pricing hypothesis. Cloud pricing and hosting are undecided.

## Two-session test

For the existing memory feature, use the [continuity checklist](EVIDENCE.md#continuity-checklist). This tests whether a fresh session can resume work. It cannot establish cloud supervision.

## What we refuse

No automatic merge, publishing, deployment or thread resolution. No public callback tunnel, GUI automation, `--as-user`, extra model key requirement or silent project creation. Never promise that a PR is safe to merge.

Keep the CLI, web app, hosted service and integrations working. Defer a general agent chat, autonomous parallel edits, a dashboard, another repo, a new memory system, canvas, imports, billing and a provider rollout. Prove one useful cloud workflow first.
