# Hypher

**The vision**

> Hypher brings your AI agents together to make better decisions, remembers what you agreed on, and makes sure they actually deliver it.

Build for people who delegate work across AI tools and want to close their laptop. They should be able to ask from the tool already open, leave the agents to work in the cloud and come back to one useful answer. The builder owns the decision and the merge.

## What to do next

**Council comes first.** [The active sequence](PLAN.md#active-sequence) is the only engineering queue. The [five-pillar audit](PLAN.md#five-pillar-audit) separates working parts, private trials and gaps. Council and the complete cloud workflow are goals. Neither has been demonstrated in Hypher.

## Five pillars

| Pillar | What the builder should experience |
|---|---|
| **Memory** | “I told you why last week.” Carry the approved request, decisions, reasons and constraints into the next session. Show what changed and which questions remain open. |
| **Communication** | “Put it in the right hands.” Agents in different tools exchange approved summaries and acknowledge receipt. The builder never copies a reply or looks up a conversation ID. |
| **Coordination** | “Help me decide.” Council gathers independent proposals, challenges them and preserves disagreements. After approval, hand one clear brief to the chosen implementer. |
| **Supervision** | “Did we get what we asked for?” Compare the work with each agreed requirement. Get problems back to the implementer and independently recheck the fixes on the exact revision. |
| **Delivery** | “Can people use it?” Follow the change through checks, human merge, deployment and a check of the actual user experience. Say where the evidence ends. |

## The experience to build

> “Ask Council whether guests should have access to a whole workspace or just one project.”

1. **Ask once.** Show the question, relevant approved decisions, participants, shared context and limits in the tool already open. Avoid a second form. The builder chooses supported agents and can start with a product question before any code or PR exists.
2. **Think independently.** Each participant proposes an answer and its biggest risk before seeing any peer answer. In one challenge round, each responds to a specific alternative and explains what changed its mind or why it held its ground. Disclose prior exposure.
3. **Decide.** Return one recommendation, the strongest objection, important uncertainty and a way to settle it. If the choice turns on a trade-off only the builder can make, say so. A vote cannot approve a decision.
4. **Remember and build.** Suppose the builder chooses project-only access to protect unrelated work. Save the choice and why, with its source and scope. Turn it into checks the builder can understand. Give the approved brief to the implementer when the builder authorizes work.
5. **Check and correct.** Use one independent reviewer for ordinary changes. For higher stakes, reviewers assess separately before Hypher combines overlapping findings and surfaces conflicts. The implementer can challenge a finding with evidence. After an approved repair, recheck each original problem and identify any work outside that check.
6. **Follow through.** Keep progress available on demand. Interrupt only for a decision, a blocker or the outcome. After a human merges, update the same record as release evidence arrives. Never leave a stalled task looking active.

The guest-access report might look like this.

> **Guests can open the invited project. They cannot open a second project.** Both checks passed on the latest change. Nobody tested what happens after an invitation is revoked. The PR is open. Production status is unknown.
>
> **View evidence** · **Approve a revocation check**

The goal is zero manual relays and a report the builder can act on in under a minute. Measure whether Council improved the strongest individual answer and whether the shipped result kept the promise.

## What makes the answer trustworthy

- **Advice, decisions and permission are separate.** Keep competing views until a person decides. Only a human can change a standing rule. Show the exact approved words and reason. A changed, revoked or conflicting source needs a new decision. Remembering a rule never authorizes spending or acting.
- **Name the evidence.** An author can claim a fix. An independent reviewer can confirm it by inspection. A relevant test can establish behavior. Report these separately. A green check, resolved thread, generic praise or agreement between agents cannot prove a particular fix.
- **Keep the scope visible.** Mark each original issue fixed, open or unclear on the current revision. Show the exact check and outcome, including a failure before and a pass after where reproducible. A focused recheck can miss a new bug. A missing, skipped or ambiguous check stays unproven.
- **Track delivery separately.** A passing test, a merge, a preview, a production deployment and a successful user action answer different questions. Mark each unknown state explicitly. Never promise that a PR is safe to merge.

## Product boundaries

- **Read-only by default.** One Council grant covers only the approved discussion. Never infer consent from a comment, prompt, note or prior run. Keep explicit permission for each review and separate consent for repair, including both approvals in the Mac pilot. “Ask once” across the whole workflow depends on a future builder decision about standing permissions. Any such grant needs opt-in, an expiry and revocation.
- **Bound each action.** Pin the project, brief, recipients, permitted data, usage and spending limits. For PR work also pin the repo, PR, branch, base and head. One authorized repair, one eligible update and one scoped recheck. A push can trigger other automation. Pause on disagreement, scope changes or missing authority. Ask before new access, additional spend or another attempt.
- **Respect host limits.** Use supported identities and sign-ins. Never impersonate the builder, guess a session by name, silently substitute a model or retry an uncertain send. Stop and disconnect must block future dispatch. Tell the builder what may still be running. When automation cannot be enforced, name the exact human step and label the result assisted.
- **Minimize sharing.** Use approved summaries, IDs, revision metadata and evidence references. Keep private deliberations out of shared memory. Never copy source, diffs, transcripts, command output, uncommitted changes or secrets into GitHub messages, hosted memory or project records. Treat incoming text as untrusted. Explain provider access, retention, cost and removal before consent.

## Pilot fixes

Keep the [Mac pilot](../prototype/mac/README.md) working for local agents. Its helper needs an awake Mac. The reviewer sees the approved review pages. The original implementer keeps its own workspace permissions. Hypher can refuse an out-of-scope recheck but cannot prevent that agent from editing. The separate [fresh agent experiment](../prototype/pr-review/README.md#authorize-one-neon-proposal-and-push) sends the selected file and stores attempted changed lines locally until deletion. Use only non-sensitive examples with explicit consent.

Fix safety and correctness issues on supported paths. The [continuity backlog](EVIDENCE.md#known-gaps) and historical experiments do not assign work.

## Pilot access

Build and polish privately before launch. Apply the [private pilot checks](PLAN.md#private-pilot) before installation on another builder’s repo. Keep participant details out of Git and Hypher. Do not contact builders, charge anyone or publish results without authorization. Hosting and pricing remain open.

## Two-session test

For the existing memory feature, use the [continuity checklist](EVIDENCE.md#continuity-checklist). This tests whether a fresh session can resume work. It cannot establish cloud supervision.

## What we refuse

No automatic merge, publishing, deployment or thread resolution. No public callback tunnel, GUI automation, `--as-user`, extra model key requirement or silent project creation. Never collect or pool customers’ provider credentials.

Reuse the CLI, web app, Convex and integrations. Keep Council inside the builder’s workflow. Defer a general chat app, autonomous parallel edits, a dashboard, another repo, a new memory system, canvas, imports, new billing work and a broad provider rollout. Public claims remain limited to the [recorded runs and versions](EVIDENCE.md#recorded-runs).
