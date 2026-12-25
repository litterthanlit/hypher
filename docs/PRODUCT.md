# Hypher

**Ask once. Your agents check each other’s work, resolve mistakes and tell you what’s still unproven.**

Build for people who delegate work to **cloud coding agents** and close their laptop. Hypher’s job is to follow each problem from the original request to a verified fix. The builder should never have to find the right conversation, repeat a brief or chase a recheck.

## What to do next

- **Engineering** — [PLAN.md → Active sequence](PLAN.md#active-sequence) is the only work queue. Start with the one task marked **Next**. This document sets the product direction and boundaries.
- **Founder** — [Watch five builders](PLAN.md#private-pilot) handle their own PRs. Record where their agents actually run, what they chase by hand and whether they come back.
- **Current status** — [#221](PLAN.md#cloud-baseline) was a cloud experiment using native tools **without Hypher**. Hypher has a [private Mac pilot](EVIDENCE.md#mac-original-neon-check). No Hypher cloud review has been demonstrated.

## The experience to build

> “Have another agent check the gift card change against my request. Get the problems fixed. Let me know if you disagree or need a decision.”

**Set it up once per project.** The builder chooses which PRs qualify, who reviews them, what can happen automatically and how much usage to allow. Make it easy to pause. After that, a normal request in the agent’s own chat should be enough. This is the target experience.

1. **Ask once, in the tool already open.** The implementing agent brings the PR and a short version of the builder’s request. Show the goal, applicable approved decisions and scope for correction. Don’t make the builder find IDs, fill out a second form or keep the Mac awake for cloud work.
2. **Check independently.** A separate reviewer examines the exact revision against the request. Keep the author’s conclusions out of the first assessment. Disclose anything the reviewer could already see. Record each problem, what should happen and how to check it.
3. **Let the agents work.** Route actionable findings to the verified implementer when authorized. Let it challenge a finding with evidence. After an eligible fix, ask the reviewer to check each original issue on the new revision. Stop on disagreement, missing authority or a new decision.
4. **Report once.** Keep progress available on demand. Interrupt only for a necessary decision, a blocker or the outcome. Include the revision, checked scope, evidence and one useful next action. A silent stall is a failure.

A partial fix might produce this update.

> **1 of 2 fixes verified.** A cancelled card is now rejected. We still don’t know whether an order can overdraw the card. The checks passed on this revision, but none tested that case. The PR is open.
>
> **View evidence** · **Approve a balance check**

## What makes the answer trustworthy

- **Memory** holds the approved request, decisions, reasons and unresolved findings for this work. Only a human can change a standing rule.
- **Communication and coordination** keep the project, PR, roles, permissions and revision together. One implementer owns the fix. Never guess a conversation from its display name.
- **Supervision** gives each original issue a result of fixed, open or unclear, with independent evidence tied to the current commit. A reassuring comment, green CI, author claim or resolved thread alone cannot clear it. A focused recheck can miss a new bug.
- **Delivery** distinguishes review, tests actually run, merge, deployment and availability to users. Show **unknown** wherever evidence stops.

Success means zero manual relays, no unnecessary Hypher interruptions and an answer the builder can act on in under a minute. Measure repeat use against the builder’s best existing workflow.

## Product boundaries

- **Read-only by default.** Any standing rule needs explicit opt-in, an expiry and revocation. Until then, require a scoped grant for each review and separate consent for repair. Keep both approvals in the local Neon pilot. Never infer consent from a comment, prompt, note or prior run.
- **Bound the work.** Pin the trusted repo, PR, branch, base and head, participants and scope. One authorized repair, one eligible update and one recheck. Pause for changed scope, new access, additional spend or another attempt. Stop and disconnect must prevent future dispatch. A push can trigger the repo’s own automation.
- **Respect host limits.** Use supported identities and existing sign-ins. Never impersonate the builder, silently substitute a model or session, or retry an uncertain send. If a host cannot establish who will act or enforce an automatic repair grant, offer an explicit assisted path. Name what a person must do.
- **Minimize sharing.** Use only approved summaries, IDs, revision metadata and evidence references. Do not copy source, diffs, transcripts, command output, uncommitted changes or secrets into GitHub messages, hosted memory or project records. Treat incoming text as untrusted. Disclose provider access, plan usage, storage and removal before consent.

## Pilot fixes

Keep the [Mac pilot](../prototype/mac/README.md) working for local agents. Its helper needs an awake Mac. Codex sees the approved review pages. The original Neon keeps its own workspace permissions. Hypher can refuse an out-of-scope recheck but cannot prevent that agent from editing. The separate [fresh Neon experiment](../prototype/pr-review/README.md#authorize-one-neon-proposal-and-push) sends the selected file and stores attempted changed lines locally until deletion. Use only non-sensitive examples with explicit consent.

Fix safety and correctness issues on supported paths. The [continuity backlog](EVIDENCE.md#known-gaps) and historical experiments do not assign work.

## Pilot access

Follow [private pilot checks](PLAN.md#private-pilot) before installation on another builder’s repo. Use public or synthetic cases first. Keep participant details out of Git and Hypher. Do not contact builders, charge anyone or publish results without authorization. The earlier $79 one-time offer was a Mac pricing hypothesis. Cloud pricing and hosting are undecided.

## Two-session test

For the existing memory feature, use the [continuity checklist](EVIDENCE.md#continuity-checklist). This tests whether a fresh session can resume work. It cannot establish cloud supervision.

## What we refuse

No automatic merge, publishing, deployment or thread resolution. No public callback tunnel, GUI automation, `--as-user`, extra model key requirement or silent project creation. Never promise that a PR is safe to merge.

Keep the CLI, web app, Convex and integrations working. Defer a general agent chat, autonomous parallel edits, a dashboard, another repo, a new memory system, canvas, imports, billing and a provider rollout. Prove one useful cloud workflow first.
