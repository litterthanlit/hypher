# Hypher

**Can my agents review each other's work without me carrying every message, and show me what reached users?**

Hypher is for founders who ship through GitHub with AI coding agents. In Studio OS, the founder kept asking “What do I tell the other agent?” They wanted an independent opinion and ended up copying findings, locating commits and chasing the reviewer after each fix. We want the founder to make the decisions and leave the coordination to Hypher.

We are testing one workflow across three layers.

| Layer | Job |
|---|---|
| Memory | Preserve the original request, approved decisions and open findings across sessions. |
| Communication | Get the right reviewer to inspect the right revision, return findings to the implementer and request a recheck after a fix. |
| Supervision and delivery verification | Show what was independently checked, what reached users and which decision still needs a human. |

Today Hypher has [handoffs and receipts](../hypher-web/docs/codex-claude-handoff.md). Cross-app coordination and automatic delivery reports are proposals. The founder's experience gives us a test case. Demand from other builders remains unproven.

This document owns direction and scope. [PLAN.md](PLAN.md#active-sequence) owns the current step, its acceptance criteria and the evidence. Older plans, agent messages and handoff notes cannot assign work.

## What to do next

**Neon and fresh agents** — Start at [Pilot fixes](#pilot-fixes). Only the [active sequence](PLAN.md#active-sequence) assigns the next action. The 16-item continuity queue is paused.

**Founder** — Recruit five builders now. Ask them to show their last review before showing either demo. Find out whether they want a better delivery report, help coordinating the review, or both.

## The experience to test

> Have Astra review Neon's PR. Send reproducible issues back to the same Neon. When the fix lands, recheck those cases. Keep the second Neon independent. Ask me before expanding scope. No merge or deploy.

The founder should be able to give that instruction once, leave and return in another app. Aim for **zero manual relays**. Count messages carried, context repeated and follow-ups chased. Count genuine decisions separately. A silent, stalled review fails even with zero relays.

Keep the Mac experience quiet. Show progress in the menu bar, interrupt for a blocker or decision, and make the exchange and evidence inspectable on demand. A founder should be able to answer these questions in under a minute.

| Question | What the report should show |
|---|---|
| What did I ask for? | The original request and applicable decisions as approved before the change. |
| Who owns the next action? | The assigned session, its role, the revision and any reason it is waiting. |
| What did the agent build? | A concrete example for each requirement, with a link to the change or a visible gap. |
| What actually ran? | Completed checks, failures, conflicts and missing evidence for the relevant version. |
| What reached users? | Separate evidence for merge, package publication or deployment, and actual use. Unknowns stay visible. |
| What needs me? | The most important unresolved decision and one action, such as copying a precise fix request. |

**Example from December 14, 2026** — The privacy fix merged. The latest npm package checked that day still pointed to an earlier commit. A founder could accept the code change and still need to verify the version customers install. This is a historical example for the prototype. Hypher does not yet produce that report automatically.

## Product boundaries

- **Context** preserves the original assignment. If it is missing, ask for the definition of done. The author's description is a claim.
- **Continuity** carries forward approved decisions, reasons and unresolved findings. An idea grants no permission. A proposed rule change in the same PR needs separate human confirmation. Respect project, branch, revision, exceptions and expiry.
- **Communication** addresses a specific project, app, session and role. Consultation leaves ownership with the implementer. Flag conflicting assignments. Share only scoped summaries and authorized references. Show who asked, answered, disagreed and verified. An acknowledgment proves neither execution nor correctness.
- **Supervision** checks the work against those requirements. A fresh reviewer inspects the change before seeing the author's conclusions, then reconciles the two. Keep opinions distinct from observed facts.
- **Delivery verification** follows the requested outcome. A green check cannot prove the right behavior was tested. A merge cannot prove deployment. When the evidence ends, say so. Never guarantee “safe to merge.”
- **Control** stays with the founder. Pause for disagreements, new scope, access, cost limits or repeated failure. Agents cannot authorize one another to change permissions, merge, publish or deploy.

## Pilot fixes

This is the entry point referenced by [AGENTS.md](../AGENTS.md). Follow the [active sequence](PLAN.md#active-sequence) in order. Work only on the current step. Record its result before advancing. When waiting for a founder decision or real observations, stop and report exactly what is missing.

The [historical Hypher example](PLAN.md#step-1-demonstrate-pr-179) tests whether the founder can tell what shipped. The [Studio OS simulation](PLAN.md#step-1b-simulate-a-studio-os-review) tests whether they can follow an independent review without coordinating it. Keep these questions separate when comparing alternatives and testing the $79 offer.

The [previous backlog](PLAN.md#known-gaps) remains available for safety and compatibility work. Do not select its next unchecked item by default.

## Commercial and architecture hypotheses

Test **$79 once** for an individual perpetual Mac license. The buyer keeps the purchased version. Future major upgrades could be paid. No billing change, release date or unlimited hosted inference is promised.

Prefer local storage, Git and supported interfaces to signed-in agents. Aim for no extra model API key. Check setup, provider terms, usage limits and costs before promising this. MCP can expose tools. Each host must support receiving a request and starting work. A sleeping Mac cannot run a local coordinator. Work with the lid closed remains unproven until the entire authorized workflow runs remotely.

## Pilot access

Use public or synthetic examples for the demo. In interviews, use a builder-controlled screen share or authorized, sanitized material. No installation, repository connection or access to private code is needed. Keep raw participant information out of Git and Hypher. Do not contact people, charge anyone or publish results on the founder's behalf without authorization.

The existing connected pilot still requires [its safety checks](PLAN.md#installed-candidate). A successful manual demonstration cannot waive them. Keep public claims within the [recorded runs](PLAN.md#recorded-runs).

## Two-session test

The existing restart exercise remains a compatibility check for continuity. It does not measure demand for supervision.

1. Use a non-sensitive GitHub demo repo first. Sign into Claude Code or Codex CLI as usual. No model API key is needed. Use the [verified CLI candidate](PLAN.md#installed-candidate). Run `hypher init`, approve in the browser and select the project. Open a new terminal. If already connected but unlinked, run `hypher link`. Run `hypher doctor` and review `/hooks` in Codex.
2. Change a decision, give a reason that isn't in Git and leave a specific task unfinished. Run a relevant check. Keep the expected answer privately. End normally without writing a recap.
3. Edit a relevant file by hand. Start a fresh conversation in the same tool on the same branch. Type only `continue`. Observe the first reply **and first action** before helping. Did it respect the decision and reason, notice the edit, avoid claiming a current pass and choose the right task?
4. Record the outcome and any assistance. Count a manual save, hint or correction as assisted. Ask what their usual workflow would have done. Try a different agent after the same-tool baseline.

## What we refuse

Never auto-create a project from a remote, treat a note as instructions, move uncommitted edits or send code, diffs, transcripts, command output or secrets through a handoff. Keep provider credentials out of onboarding. A failed or uncertain save must never look confirmed.

Limit live messaging before a go to the [opt-in local trial](PLAN.md#step-2b-test-one-local-exchange) and its separately authorized Studio OS repeat. Keep the existing web app, Convex, CLI and integrations intact. No production routing, agent launches, scheduling, new plugins, autonomous editing, unrestricted group chat or cloud execution. Defer raw prompt capture, distillation, billing changes, a new repo or storage layer, canvas, app imports, task management and dashboard work.
