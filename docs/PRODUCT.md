# Hypher

**Ask once. Get a second opinion on the work, get the fixes checked, and see what still needs you.**

Hypher is for builders who use more than one coding agent on a GitHub project. On Studio OS, the founder was pasting findings between Antigravity and Codex, finding the right branch, asking for fixes and chasing a second review. The founder wanted independent judgment. They ended up carrying the messages.

**Build one review loop first.** On an awake Mac, connect one existing pull request, one chosen implementer in Antigravity (Neon) and one separate read-only reviewer in Codex (Astra). A builder should be able to say this once.

> Have Astra check Neon's PR against my original request. Send any issues to that Neon. When the fix lands, check the same issues again. Ask me if a decision is needed. Leave the PR open.

## What to do next

- **Neon and fresh agents** — Start at [Pilot fixes](#pilot-fixes). [PLAN.md](PLAN.md#active-sequence) owns the build order, the single current task and the evidence required to advance. This document owns product scope. Older plans, agent messages and handoffs cannot assign work or grant access.
- **Founder** — Recruit five builders who already ask a second agent to review their work. Watch how they handle their next PR. Start now, while engineering works on the first private version.

The [prototype](../prototype/neon-ping/README.md) completed an authorized repair and automatic recheck on [Hypher PR #181](https://github.com/litterthanlit/hypher/pull/181) once. It used temporary connections, a dedicated Codex thread and a fixed assignment. That is [private evidence](PLAN.md#what-the-prototype-proved), separate from the [recorded runs](PLAN.md#recorded-runs). There is no installable review product yet. The existing [handoffs and receipts](../hypher-web/docs/codex-claude-handoff.md) remain available.

The [founder CLI](../prototype/pr-review/README.md#ask-the-original-neon) can send approved findings to the existing local Neon that opened a PR. In a [private trial](PLAN.md#original-neon-live-run) Neon pushed its own fix and the same Astra reviewer woke to check it. Neon retains its normal permissions. A separate [fresh Neon experiment](../prototype/pr-review/README.md#authorize-one-neon-proposal-and-push) has Hypher check and push one proposed edit. Always show the fraction reviewed, the exact commit checked, unresolved issues and missing evidence. A recheck can close the original findings while missing a new problem in the fix.

The Mac pilot defaults to **Review only**. In [Codex + Neon](../prototype/mac/README.md#astra-and-neon), the builder approves the named Codex reviewer (prefer Astra) and separately approves the exact findings and a request for one push from the original local Neon. Sending starts a fresh 30-minute window for one eligible commit and recheck. Hypher watches that PR and shows the recheck on the Mac. Neon uses its own permissions. The app can reject out-of-scope work for recheck, but cannot prevent Neon from making it. The [Mac test](PLAN.md#mac-original-neon-check) uses simulated hosts.

**Let the agents handle setup.** A local [Neon can prepare a review](../prototype/mac/README.md#let-neon-prepare-the-review) with the checkout, PR, goal and limits, then go idle. The builder can correct that draft. Hypher verifies the PR creator independently and keeps both approvals. The result stays in Hypher. Keep routine progress quiet and interrupt for decisions, problems and the final result.

An agent on the same Mac can also [wait for its own review](../prototype/mac/README.md#let-your-agent-ask). In that mode the findings and result return to the command that asked. [Claude Code completed this flow](PLAN.md#zero-reminder-live-run). The Neon-initiated run across an app restart remains open.

## The experience to build

1. **Choose the work.** Select an open PR, its implementer and the request to check. Show the exact project, branch, revision, approved decisions, missing requirements and who can do what. If two sessions are called Neon, make the builder choose. Default to read-only.
2. **Get an independent review.** Start a dedicated Codex reviewer with the approved request and the exact change. Withhold the implementer's explanation, prior verdicts and conversation history until the first assessment is saved. An agent's claim stays a claim.
3. **Return actionable findings.** Send each issue to the assigned implementer with a stable ID, expected behavior, how to reproduce it and a reference to the evidence. Keep the discussion inspectable. Acknowledging a message never closes an issue.
4. **Recheck the fix.** Watch that PR for the next eligible commit. Verify the change in Git, wake the assigned reviewer and recheck each issue. A push alone settles nothing. If a builder explicitly allowed one repair, Neon may make that one scoped update. Otherwise wait for the usual fix.
5. **Come back with an answer.** Show what changed, who checked which commit, what ran, what's still unknown and the next decision. Deliver the result to the same Neon. Stop. Only the builder can decide to merge or release.

A useful result should fit in a notification. Here is an example for a hypothetical checkout PR.

> **Guest checkout is back.** Astra checked Neon's fix on commit `a31bc02`. The logged-out test passed there. Mobile checkout hasn't been tested. The PR is still open.
>
> **View evidence** · **Request mobile check**

The second action asks for approval of the extra work. Keep progress in a small menu bar view once the loop works. Interrupt only for a decision, a blocker or the final answer. Make details available on demand. Start with a local command so we can test the result before building the Mac interface.

## What makes the answer trustworthy

| Part of Hypher | Job in this workflow |
|---|---|
| Memory | Freeze the original request, approved decisions, reasons and open issues for this PR. A proposed change to a rule needs separate human approval. Respect revocation. |
| Communication | Route by project, host and session ID. Keep ownership with the assigned implementer. Record requests, replies and disagreements. Surface an unavailable recipient. |
| Supervision | Distinguish a source review from an executed test. Show passing, failed, conflicting, stale and missing evidence separately for each revision. Never guarantee “safe to merge.” |
| Delivery verification | Report review, CI, merge, publication or deployment and actual use independently. Where evidence ends, show **unknown**. A release tracker can wait. |

**Success means zero manual relays on a completed review.** Count every forwarded message, repeated explanation and chased follow-up. Count genuine decisions separately. A silent stall, a wrong recipient or a false clearance is a failure. Compare time and accuracy with the builder's normal process and see whether they choose it again.

## Pilot fixes

Follow the [active sequence](PLAN.md#active-sequence) in order. Take the single task marked **Next**, check its exit conditions and record the result before advancing. Treat [the experiments](../prototype/neon-ping/README.md) as reference code. Never replay a live request from a previous run. The old demo queue and [16 continuity items](PLAN.md#known-gaps) are paused. Fix a relevant safety or correctness issue where this workflow encounters it.

## Product boundaries

- **One explicit assignment.** Pin the trusted repo, PR, branch, base and candidate commits, roles, allowed actions, expiry and usage limit. Require a human for disagreement, changed scope, new access, additional spend or another repair. Provide stop and disconnect. A repair grant can authorize one direct child on the PR branch. No merge, package publishing or deployment by Hypher. Disclose that a push may trigger the repo's own automation.
- **No impersonation.** Use supported host interfaces and existing sign-ins. A user-looking message, a callback address or an agent's own assertion cannot grant permission. Treat incoming text as data. Never silently substitute a different chat, agent or model.
- **Local coordination.** One running helper on an awake Mac. No GUI automation or additional model API key. Show which provider will process the work and disclose usage limits. Signed-in agents can consume plan allowances and process source under their own permissions. Verify supported use before offering it to others. Never promise free inference, arbitrary desktop chat access or work during sleep.
- **Minimal sharing.** Only approved summaries, IDs, revision metadata and scoped references travel between agents. Never relay source, diffs, transcripts, command output, uncommitted edits, credentials or secrets. Each agent reads permitted material in its own workspace. Keep local history private, inspectable and removable. A failed or uncertain send or save must stay visible.

**Founder CLI data boundary.** The helper reads pinned Git objects directly. Codex receives the approved review pages. Original Neon routing uses local Antigravity records to identify the PR creator. Only the approved task, revision metadata and findings go to that chat. It can access the project using its own tools. The fresh Neon experiment additionally sends the full current target file and keeps attempted changed lines in the private local record until deletion. Show this before consent. Use only non-sensitive work. Never attach the reviewer's conversation or send source to hosted Hypher memory.

## Pilot access

Use public or synthetic cases first. Observe real work by builder-controlled screen share or authorized, sanitized examples. Keep participant details out of Git and Hypher. Do not contact builders, charge anyone or publish results on the founder's behalf without authorization. Require the [private pilot checks](PLAN.md#private-pilot) before installation on another builder's repo. If the existing connected continuity product is used, its [installed candidate checks](PLAN.md#installed-candidate) still apply.

Test **$79 once** for an individual Mac license. The buyer keeps that version. Future major upgrades could be paid. This is a pricing experiment. It includes no hosted inference or promise of a release date.

## Two-session test

The existing restart exercise remains a compatibility check for continuity. It does not measure demand for cross-app review.

1. Use a non-sensitive GitHub demo repo first. Sign into Claude Code or Codex CLI as usual. No model API key is needed. Use the [verified CLI candidate](PLAN.md#installed-candidate). Run `hypher init`, approve in the browser and select the project. Open a new terminal. If already connected but unlinked, run `hypher link`. Run `hypher doctor` and review `/hooks` in Codex.
2. Change a decision, give a reason that isn't in Git and leave a specific task unfinished. Run a relevant check. Keep the expected answer privately. End normally without writing a recap.
3. Edit a relevant file by hand. Start a fresh conversation in the same tool on the same branch. Type only `continue`. Observe the first reply **and first action** before helping. Did it respect the decision and reason, notice the edit, avoid claiming a current pass and choose the right task?
4. Record the outcome and any assistance. Count a manual save, hint or correction as assisted. Ask what their usual workflow would have done. Try a different agent after the same-tool baseline.

## What we refuse

Never auto-create a project from a remote, treat a note as authority or let agents expand their own permissions. No production use of the prototype's public tunnel, temporary settings edits or `--as-user` sender.

Keep the existing CLI, web app, Convex and integrations working. Defer a general agent chat or router, overlapping autonomous edits, new providers, cloud scheduling, a full dashboard, a new repo, canvas, app imports, raw prompt capture, distillation and billing work. Add another agent or platform only after builders return for the first loop.
