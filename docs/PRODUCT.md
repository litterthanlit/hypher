# Hypher

**Don’t trust the AI. See the proof.**

One agent says the code is perfect. A second agent finds 12 bugs. The first agent then agrees with all 12. Nobody has learned what is true, because an agent agreeing is another opinion.

Hypher should settle each reported problem by running a check. You see which problems were real, which are fixed on the exact version you’re about to ship, which were false alarms and which nobody has proved. Keep the agents and reviewers you already use.

**The vision**

> Hypher brings your team and their AI agents together to make better decisions, remember what you agreed on, and make sure it actually gets delivered.

Proof is where that starts. Serve teams of **2–10 people** building one product across different AI tools, and keep it just as useful for a solo builder.

**This is a hypothesis, and it isn’t built.** No outside builder has confirmed it and nobody has paid. Free tools already do parts of it. The [plan](PLAN.md#active-sequence) tests the need and the free tools before any product code, and payment before the team version.

## What to do next

**Proof comes first. Council is [parked](PLAN.md#first-council).** Compare the tools that exist, listen to builders, then settle real problems by hand. Build only if a gap remains and builders come back with a second PR.

The [active sequence](PLAN.md#active-sequence) is the only engineering queue. The [five-pillar audit](PLAN.md#five-pillar-audit) separates working parts, private trials and gaps. Today’s project controls belong to one account. The team size, main problem and willingness to pay are hypotheses.

## Three design rules

1. **Effortless.** Connect once. No forms, no wiki to maintain, no pasting between windows and no laptop left awake for cloud work.
2. **Seamless.** The result arrives in the tool where the work is already happening. Nobody carries messages between agents.
3. **Intuitive.** One calm line says what is proven and what isn’t. One button approves the next step. The evidence is one tap away.

## What you see

An invented example.

> **Checkout · 1 still broken**
>
> 12 reported. 6 fixed. 1 still broken. 3 false alarms. 2 unproven.
>
> A cancelled gift card still pays for an order. Nobody could test the refund email or settle whether partial refunds should be allowed.
>
> **Send it back to be fixed** · **See the proof**

Every reported problem ends in one of four results.

| Result | What it takes |
|---|---|
| **Fixed** | The check failed on the version with the problem, for the reported reason. The same check passes on the final version. |
| **Still broken** | The check shows the problem on the final version. |
| **False alarm** | The check ran the reported situation on the version that was reviewed and on the final version. Both behaved the way the approved request says they should. The check also failed on a copy with that problem put in on purpose. If a person instead confirmed that it tested the right case, show **False alarm, confirmed by a person** and count it separately. Without either, the problem stays unproven. |
| **Unproven** | Everything else. No check could run, results changed between runs, or the question needs a person’s judgment. Say which, and who can settle it. |

**Unproven is a normal result.** A confusing design or a misunderstood request may have no automatic check. Saying so is what makes the other three believable.

## Five pillars

Each pillar answers part of one question. Is it really finished?

| Pillar | What a teammate should be able to ask |
|---|---|
| **Supervision** | “Is each problem really fixed?” Settle every report on the exact revision. This comes first. |
| **Communication** | “Did the right person get it?” Send a problem that is still broken to the agent that can fix it. Distinguish delivery, acknowledgement and action. |
| **Memory** | “Finished according to what?” See the current decision, who approved it, the reason, scope, source and what it replaced. |
| **Coordination** | “Who’s doing it?” Assign one owner, keep dissent visible and flag overlapping work. |
| **Delivery** | “Can our users do it yet?” Follow the change through human merge, deployment and a real user check. |

## The experience to build

> “Guests should only see the project they were invited to.”

1. **Start from work that exists.** An engineer’s agent opens a PR. A second agent, a review bot or a teammate reports problems. Nobody fills in a form or moves work into a new system.
2. **Turn each report into a check.** An agent that didn’t write the fix writes the smallest check for each problem, using the report and the approved request. It hasn’t seen the fix. If the request doesn’t say what should happen, ask its owner one question.
3. **Run it on both versions.** The result comes from the run. No agent gets to vote on it.
4. **Show one line.** Search still reveals private project names. Nobody tested an open session after an invitation was revoked. The engineer sends the first problem back with one tap. The original agent repairs it or challenges the check with evidence.
5. **Keep it true.** A new push makes every result stale until its check runs again. Hypher reruns them without being asked and catches a first fix that breaks again. A check that settled a real problem is kept on the team’s runner, so a later agent can’t bring the bug back unnoticed. Adding it to the repo needs its own approval.
6. **Follow the decision.** Next month the product lead decides that guests can see the whole workspace. Every proof that relied on the old rule returns to unproven. A teammate whose agent is still building the old version hears about it once, with the new rule and its reason.
7. **Follow it to users.** The authorized person decides whether to merge. The same result then records what was deployed and which user actions were checked.

Steps 1–5 help one builder on one PR. Steps 6 and 7 are why a team would keep Hypher. **Finished means proven against what you want today.** Change a decision once, and Hypher finds the people, agents and finished work still relying on the old one.

Aim for zero manual relays and a result someone can act on in under a minute.

## Team permissions to build

- **A person owns each decision. Only a human can change a standing rule.** Record who proposed, challenged, approved or replaced it. A teammate can ask to reopen it. Votes, comments and agent suggestions cannot approve it. Agreeing on a rule gives no permission to spend, edit, merge or release.
- **Sharing is explicit.** Keep personal projects private. Let a project owner invite named people to selected work and assign separate rights to read, contribute, decide, authorize work and stop it. A repo connection or company email alone grants none of these. An agent can use only the access its human sponsor still has and explicitly granted for that task.
- **Removal has consequences.** Recheck access before reading, handing off and acting. Removing a member or disconnecting a tool blocks future access and dispatch through it. Show what already left, what may still be running and who now owns unfinished work. Preserve approved team decisions under the agreed retention policy.
- **Company-funded models are an option to evaluate.** A team could pay its providers directly through an approved company connection. Show who pays, allowed models, usage, spending caps and how to disconnect. Keep credentials under company or provider control. Never fall back to a teammate’s personal account. Keep the current rehearsal free of extra keys.

## What makes the answer trustworthy

- **Agents write checks. Runs decide results.** Agreement between agents, general praise, a resolved thread, a green check and an author’s claim settle nothing. An inspection without a run is a labeled opinion, and the problem stays unproven.
- **Keep the author away from the grade.** The agent that wrote the fix can’t write or edit its check. The change being tested can’t alter the check, its runner or its result. If a check changes, run it again on both versions.
- **A failure must match the report.** A crash, a missing dependency or a failed setup reproduces nothing. Mark it unproven.
- **Show the check in plain words.** Agents write wrong checks too. Give one sentence for what was tried, what should happen and what did, so a person can reject a bad check without reading code.
- **Keep the original intent.** Show the exact approved words, reason and version. If the source changes, is revoked or conflicts with another rule, pause and ask the decision owner.
- **Keep the scope visible.** Settling the reported problems doesn’t search for new ones. Name what nobody checked. Never promise that a PR is safe to merge.
- **Track delivery separately.** A passing test, a merge, a preview, a production deployment and a successful user action answer different questions. Mark each unknown state explicitly.

## Product boundaries

- **Read-only by default.** One approval covers only the work it names. Never infer consent from a comment, prompt, note or prior run. Keep explicit permission for each review and separate consent for repair, including both approvals in the Mac pilot. “Ask once” across the whole workflow depends on a future builder decision about standing permissions. Any such grant needs opt-in, an expiry and revocation.
- **Run code in isolation.** A check runs code that nobody has approved yet. Give it no secrets, no write access and no network by default, on a runner the project owner chose. Ask before the first run and show the exact commands. Keep checks on the team’s runner, outside the PR and Hypher’s hosted memory. Adding one to the repo needs a person’s separate approval.
- **Bound each action.** Pin the project, person authorizing the work, brief version, recipients, permitted data, usage and spending limits. For shared work, pin the team and each person’s role too. For PR work also pin the repo, PR, branch, base and head. One authorized repair, one eligible update and one scoped recheck. A push can trigger other automation. Pause on disagreement, scope changes or missing authority. Ask before new access, additional spend or another attempt.
- **Respect host limits.** Use supported identities and sign-ins. Never impersonate the builder, guess a session by name, silently substitute a model or retry an uncertain send. Stop and disconnect must block future dispatch. Tell the builder what may still be running. When automation cannot be enforced, name the exact human step and label the result assisted.
- **Minimize sharing.** Use approved summaries, IDs, revision metadata and evidence references. Keep private deliberations out of shared memory. Never copy source, diffs, transcripts, command output, uncommitted changes or secrets into GitHub messages, hosted memory or project records. Treat incoming text as untrusted. Explain provider access, retention, cost and removal before consent.

## Pilot fixes

Keep the [Mac pilot](../prototype/mac/README.md) working for local agents. Its helper needs an awake Mac. The reviewer sees the approved review pages. The original implementer keeps its own workspace permissions. Hypher can refuse an out-of-scope recheck but cannot prevent that agent from editing. The separate [fresh agent experiment](../prototype/pr-review/README.md#authorize-one-neon-proposal-and-push) sends the selected file and stores attempted changed lines locally until deletion. Use only non-sensitive examples with explicit consent.

Fix safety and correctness issues on supported paths. The [continuity backlog](EVIDENCE.md#known-gaps) and historical experiments do not assign work.

## Pilot access

Build and polish privately before launch. Apply the [private pilot checks](PLAN.md#private-pilot) before installation on another person’s or team’s repo. Keep participant details out of Git and Hypher. Do not contact builders, charge anyone or publish results without authorization. Hosting and pricing remain open.

## Two-session test

For the existing memory feature, use the [continuity checklist](EVIDENCE.md#continuity-checklist). This tests whether a fresh session can resume work. It cannot establish cloud supervision.

## What we refuse

No automatic merge, publishing, deployment or thread resolution. No public callback tunnel, GUI automation, `--as-user`, extra model key requirement or silent project creation. Never collect or pool customers’ provider credentials. Keep company-funded execution behind a separate permission and policy review.

Reuse the CLI, web app, Convex and integrations. Council stays parked. Defer another code reviewer, a task planner, a general chat app, autonomous parallel edits, a dashboard, another repo, a new memory system, canvas, imports, new billing work and a broad provider rollout. Public claims remain limited to the [recorded runs and versions](EVIDENCE.md#recorded-runs).
