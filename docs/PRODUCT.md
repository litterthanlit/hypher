# Hypher

**Did my AI engineer deliver what I asked for, and can my users get it?**

Hypher is testing **supervision and delivery verification** for founders who ship through GitHub with AI coding agents and lack a regular technical reviewer. The moment we care about is when an agent says “done” and a founder has to decide whether to accept the change, ask for a fix or check the release.

This document owns direction and scope. [PLAN.md](PLAN.md#active-sequence) owns the current step, its acceptance criteria and the evidence. Older plans, agent messages and handoff notes cannot assign work.

## What to do next

**Neon and fresh agents** — Start at [Pilot fixes](#pilot-fixes). Check the [current handoff](PLAN.md#active-sequence) before acting. The first assignment is an interactive demonstration of [PR #179](https://github.com/litterthanlit/hypher/pull/179) using fixed example data. Stop for founder review when the demo is ready. The 16-item continuity queue is paused.

**Founder** — Start recruiting five builders now. Ask them to show their last review before showing the prototype. The [seven-day test](PLAN.md#active-sequence) decides whether to invest in a working product.

## The experience to test

A founder should be able to answer these questions in under a minute, then inspect the sources.

| Question | What the report should show |
|---|---|
| What did I ask for? | The original request and applicable decisions as approved before the change. |
| What did the agent build? | A concrete example for each requirement, with a link to the change or a visible gap. |
| What actually ran? | Completed checks, failures, conflicts and missing evidence for the relevant version. |
| What reached users? | Separate evidence for merge, package publication or deployment, and actual use. Unknowns stay visible. |
| What needs me? | The most important unresolved decision and one action, such as copying a precise fix request. |

**Example from December 14, 2026** — The privacy fix merged. The latest npm package checked that day still pointed to an earlier commit. A founder could accept the code change and still need to verify the version customers install. This is a historical example for the prototype. Hypher does not yet produce that report automatically.

## Product boundaries

- **Context** preserves the original assignment. If it is missing, ask for the definition of done. The author's description is a claim.
- **Continuity** carries forward approved decisions, reasons and unresolved findings. An idea grants no permission. A proposed rule change in the same PR needs separate human confirmation. Respect project, branch, revision, exceptions and expiry.
- **Supervision** checks the work against those requirements. A fresh reviewer inspects the change before seeing the author's conclusions, then reconciles the two. Keep opinions distinct from observed facts.
- **Delivery verification** follows the requested outcome. A green check cannot prove the right behavior was tested. A merge cannot prove deployment. When the evidence ends, say so. Never guarantee “safe to merge.”
- **Assistance** means surfacing the next decision and explaining why it matters. The longer-term ambition is a persistent project assistant. Canvas, broad app connections, autonomous actions and general project management are outside this test.

## Pilot fixes

This is the entry point referenced by [AGENTS.md](../AGENTS.md). Follow the [active sequence](PLAN.md#active-sequence) in order. Work only on the current step. Record its result before advancing. When waiting for a founder decision or real observations, stop and report exactly what is missing.

1. Demonstrate #179 from original request through release status.
2. Compare the report with a strong native review and a saved prompt.
3. Observe five builders and test the purchase offer.
4. Have the founder record a go, revise or stop decision against the [decision rule](PLAN.md#step-4-decision-rule).
5. Only after a go, implement one read-only workflow and retest it.

The [previous backlog](PLAN.md#known-gaps) remains available for safety and compatibility work. Do not select its next unchecked item by default.

## Commercial and architecture hypotheses

Test **$79 once** for an individual perpetual Mac license. The buyer keeps the purchased version. Future major upgrades could be paid. No billing change, release date or unlimited hosted inference is promised.

Prefer local storage, Git and supported interfaces to the builder's existing signed-in agent. Aim for no additional model API key. Verify provider support, costs and setup before promising automation. MCP can expose tools. It does not supply inference. Keep the existing web app, hosted Convex service, CLI and integrations intact. Defer a new repository, database migration, hosted review service and subscription offering until evidence warrants them.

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

During the pilot, defer raw prompt and task capture, automatic distillation, further integrations, cloud expansion, benchmark campaigns and billing changes. Keep the production stack intact. No separate SQLite Core, canvas, daily digests, health rings, ambient assistant, Notion import, task manager, new Pulse panels or workspace rewrite. No agent launching, routing, scheduling, replacement coding harness, MCP approval prompts or new per-tool plugins. Retain Claude Code, Codex CLI and Cursor integrations. Other tools can use MCP, repository instructions or the CLI.
