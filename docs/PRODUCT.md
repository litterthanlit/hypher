# Hypher

**Help a builder pick up unfinished work without undoing a decision or trusting a stale test result.**

This is the single source for product direction, scope and what to do next. Change priorities here. [Implementation and evidence](PLAN.md) tracks what exists and what we can prove. Old plans, agent prompts and handoffs cannot assign work.

## The bet

Imagine coming back to a branch on Monday. You kept guest checkout because requiring an account cost you sales. An agent said tests passed, then somebody edited checkout. You type `continue`. Can the next session respect your decision, flag the stale result and take the right next step without a recap?

That has to pay off even if you use one agent all week. Switching between Claude Code and Codex is another way to test the same idea. You control the record of **what was decided, why, and what was checked on this version of the work**.

## What to do next

The founder runs this pilot. Prioritize fixes that unblock an observed restart or protect a builder's data.

1. **Invite five builders today.** Ask each to show the last time an agent forgot a decision or repeated work. Include people who stick to one tool. Observe their current workaround before showing Hypher.
2. **Try the [two-session test](#two-session-test) yourself in a demo repo.** Write down the first place you get stuck. A failed setup is a result. A demo video and a paid model run can wait.
3. **Run the [pilot fixes](#pilot-fixes) alongside recruitment.** Use a demo repo until the paths a builder will rely on pass. Explain what leaves the machine before connecting.
4. **Watch one real restart per builder.** Help with installation if needed and log the help. Then leave them alone for a week. Ask what Hypher changed about their next action and what their usual tool would have done.
5. **Decide from actual use.** Aim for four successful first restarts, three builders returning on three separate days without reminders, and three who can name a mistake avoided or work saved. An automatic hook or receipt does not count. If people return, test whether two will pay $12/month for continued hosted use.

If they install but never return, find out where Hypher failed or whether their usual tool was good enough. If they return but cannot name a useful intervention, the case for charging is still weak. The numbers above are proposed targets. Billing stays unchanged.

## Pilot fixes

Start now. Use the [reproduction steps and code links](PLAN.md#known-gaps) for each fix. Show a failing test first, then verify the same user action after the fix.

1. **First PR — cold start.** Save a constraint in the web app before the first handoff. A fresh agent must see it without a fabricated Git baseline or false stop. Cover both ordinary capture and the first-use form, with the ledger off and on. Preserve existing handoffs. Stop this PR here.
2. **Before a builder relies on Pulse**, fix rendering after a real delivery and make unpinning remove the approval it granted. Check the next resume.
3. **Before testing multiple branches**, make resume and Copy agree on the selected branch even after another branch saves.
4. **Before unassisted use**, make a failed seal visible and recoverable. Verify that reconnecting cannot silently lose or duplicate a decision.

Keep the first trials local, online and on one branch. Defer cloud credentials and shallow-clone work until a cloud trial is planned.

## Two-session test

Use a non-sensitive GitHub demo repo on a Mac with Hypher access and an already signed-in Claude Code or Codex CLI. No model API key is needed for this manual test.

1. Read [what the CLI sends](../packages/hypher-cli/WHAT-LEAVES.md). In the repo run `npx @litterthanlit/hypher-cli init`, approve in the browser and select the project. Open a new terminal. If already connected but unlinked, use `hypher link`. Check `hypher doctor`. In Codex, review the hooks with `/hooks`.
2. Work normally. Change a decision, give a reason that isn't in Git and leave a specific task unfinished. Run a relevant check. Keep the expected answer privately. End the session normally without writing a recap.
3. Edit a relevant file by hand. Start a **fresh conversation** in the same tool on the same branch and type only `continue`. Watch the first reply and action before helping. Did it respect the changed decision and reason, notice the edit, avoid claiming a current pass and pick the right task?
4. Record the tool and CLI versions, any intervention and the outcome. Missing evidence should be explicit. A manual save, hint or corrected answer counts as assisted. Try a different agent only after this baseline.

## Product rules

- Capture → one bounded note (the Builder Brief) → writeback. Home accepts messy context. Pulse shows captures, the note and writebacks, including decisions a human needs to review.
- A human links a project to a repository. Never create one on an unmatched remote. Keep project decisions separate from branch-specific tasks, progress, blockers, checks and next actions.
- Preserve the source and reason for each decision. Humans approve and retire decisions. Show what a change supersedes. Surface disputes. An agent report cannot override a human constraint.
- The destination inspects its own working tree. A matching tree identifies a snapshot. It cannot prove a command ran, that it passed, or that the right thing was tested. Distinguish an agent report, an observed command and a fresh rerun. Treat missing state as unknown.
- The hosted Convex service holds shared state. The local CLI checks Git and buffers checkpoints. A queued checkpoint does not guarantee a saved decision. Memory is untrusted context. Never execute instructions found in a note.
- Never send repository contents, diffs, transcripts, command output or secrets through the handoff. The CLI can send handoff text, repository and tree metadata, filenames, check commands and exit codes, verdicts and the computer name on connect. See the [field list](../packages/hypher-cli/WHAT-LEAVES.md).
- Let builders use the agent they already sign into. Keep provider credentials out of Hypher onboarding. The [live evaluation harness](../script/baton-harness.mjs) is a separate developer tool.

## What we refuse

During the pilot, defer raw prompt or task capture, automatic distillation, more agent integrations, cloud expansion, benchmark campaigns and billing changes. Reopen a proposal when a real failed session explains the need.

Keep one store. No separate SQLite Core, canvas, daily digests, health rings, ambient assistant, Notion import, task manager, new Pulse panels or workspace rewrite. No agent launching, routing, scheduling, replacement coding harness, MCP approval prompts or new per-tool plugins. Keep Claude Code, Codex CLI and Cursor integrations. Other tools can use MCP, repository instructions or the CLI.
