# Hypher

**The vision**

> Hypher brings your team and their AI agents together to make better decisions, remember what you agreed on, and make sure it actually gets delivered.

Start with teams of **2–10 people** building one product across different AI tools. A founder makes a decision on Monday. On Wednesday, a teammate’s agent proposes a change that would undo it. Hypher should catch the conflict, show the reason for the original decision and bring the right people together before anyone ships it.

Keep it just as useful for a solo builder. Start in the tool already open. No second form, session IDs, pasted replies or laptop left awake for cloud work. The team should hear from Hypher when someone needs to decide, work is blocked or there’s a result.

## What to do next

**Council comes first.** Prove the discussion privately with one owner. Then show that a second person can act on the decision in another tool without inheriting the first person’s private context or permissions.

The [active sequence](PLAN.md#active-sequence) is the only engineering queue. The [five-pillar audit](PLAN.md#five-pillar-audit) separates working parts, private trials and gaps. Today’s project controls belong to one account. A live cloud Council and a shared team workflow are still goals. The team size, main problem and willingness to pay are hypotheses.

## Five pillars

| Pillar | What a teammate should be able to ask |
|---|---|
| **Memory** | “Why did we choose this?” See the current decision, who approved it, the reason, scope, source and what it replaced. |
| **Communication** | “Did the right person get it?” Send only the approved brief to the named teammate and agent. Distinguish delivery, acknowledgement and action. |
| **Coordination** | “What should we do, and who’s doing it?” Bring people and agents into Council, keep dissent visible, assign one owner and flag overlapping work. |
| **Supervision** | “Does this change keep our promise?” Check the exact revision against the team’s decision. Show each problem, response, independent evidence and remaining gap. |
| **Delivery** | “Can our users do it yet?” Follow the change through human merge, deployment and a real user check. Give the team one answer they can trace. |

## The experience to build

> “Should guests see the whole workspace or just the project they were invited to?”

1. **Ask once.** A product lead calls Council before there’s a PR. A teammate adds a constraint about contractors working across projects. Preview the exact brief, permitted context, participants, what each will see, usage limits, expiry and Stop.
2. **Think independently.** The team chooses supported agents across tools. Each proposes an answer and its biggest risk before seeing anyone else’s proposal. In one challenge round, each responds to a specific alternative and explains what changed or held up. Disclose prior exposure.
3. **Decide.** Show one recommendation, the strongest objection, uncertainty and a way to settle it. A split can remain unresolved. The designated human chooses project-only access to protect unrelated work. Keep the objection about repeated invitations. Only the approved decision becomes a rule.
4. **Hand off.** An engineer’s agent gets the approved rule, reason and acceptance checks in its own tool. Another teammate is already changing invitations. Show both owners the overlap and let them divide the work. If the rule changes, pause affected work and show the difference.
5. **Check and correct.** A reviewer spots that search still reveals private project names. The implementer can challenge the finding with evidence or make an authorized repair. Recheck each original problem on the exact update. Use one independent reviewer by default. For higher stakes, collect independent reviews before combining duplicates and surfacing disagreements.
6. **Follow through.** The authorized person decides whether to merge. Update the same result as release evidence arrives. Keep progress available on demand. A stalled task must show what stopped and who can unblock it.

An example before merge, visible only to authorized teammates, might read like this.

> **Guest access · Revocation still untested**
>
> Guests could open the invited project. Search hid the other project’s name. Both checks passed on the latest revision. Nobody tested an existing session after the invitation was revoked. The PR is open. Production status is unknown.
>
> **View evidence** · **Approve a revocation check**

Aim for zero manual relays and a report someone can act on in under a minute. Measure whether Council improved the strongest individual answer and whether the shipped result kept the promise.

## Team permissions to build

- **A person owns each decision. Only a human can change a standing rule.** Record who proposed, challenged, approved or replaced it. A teammate can ask to reopen it. Votes, comments and agent suggestions cannot approve it. Agreeing on a rule gives no permission to spend, edit, merge or release.
- **Sharing is explicit.** Keep personal projects private. Let a project owner invite named people to selected work and assign separate rights to read, contribute, decide, authorize work and stop it. A repo connection or company email alone grants none of these. An agent can use only the access its human sponsor still has and explicitly granted for that task.
- **Removal has consequences.** Recheck access before reading, handing off and acting. Removing a member or disconnecting a tool blocks future access and dispatch through it. Show what already left, what may still be running and who now owns unfinished work. Preserve approved team decisions under the agreed retention policy.
- **Company-funded models are an option to evaluate.** A team could pay its providers directly through an approved company connection. Show who pays, allowed models, usage, spending caps and how to disconnect. Keep credentials under company or provider control. Never fall back to a teammate’s personal account. Keep the current rehearsal free of extra keys.

## What makes the answer trustworthy

- **Keep the original intent.** Show the exact approved words, reason and version. If the source changes, is revoked or conflicts with another rule, pause and ask the decision owner.
- **Name the evidence.** An author can claim a fix. An independent reviewer can confirm it by inspection. A relevant test can establish behavior. Report these separately. A green check, resolved thread, generic praise or agreement between agents cannot prove a particular fix.
- **Keep the scope visible.** Mark each original issue fixed, open or unclear on the current revision. Show the exact check and outcome, including a failure before and a pass after where reproducible. A focused recheck can miss a new bug. A missing, skipped or ambiguous check stays unproven.
- **Track delivery separately.** A passing test, a merge, a preview, a production deployment and a successful user action answer different questions. Mark each unknown state explicitly. Never promise that a PR is safe to merge.

## Product boundaries

- **Read-only by default.** One Council grant covers only the approved discussion. Never infer consent from a comment, prompt, note or prior run. Keep explicit permission for each review and separate consent for repair, including both approvals in the Mac pilot. “Ask once” across the whole workflow depends on a future builder decision about standing permissions. Any such grant needs opt-in, an expiry and revocation.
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

Reuse the CLI, web app, Convex and integrations. Keep Council inside the builder’s workflow. Defer a general chat app, autonomous parallel edits, a dashboard, another repo, a new memory system, canvas, imports, new billing work and a broad provider rollout. Public claims remain limited to the [recorded runs and versions](EVIDENCE.md#recorded-runs).
