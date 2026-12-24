# Implementation and evidence

[PRODUCT.md](PRODUCT.md) defines the experience and limits. **Cloud agents come first.** The Mac pilot remains available for local work. This plan grants no permission to contact agents, access another repo, change settings, consume plan allowances or post to GitHub.

## Active sequence

**Next · Replay the two findings from [#221](#cloud-baseline) offline.** Build a small, tested function in `prototype/pr-review/` that answers “Which fixes did the reviewer verify on the new commit?” Feed it synthetic events. No network, provider calls, GitHub writes, new service or UI. See [acceptance cases](#first-change).

| Order | Work | Evidence needed to proceed |
|---|---|---|
| 1 | Model a PR, its findings and one changed revision. | Each acceptance case passes, including a partial fix and a misleading all-clear. |
| 2 | Run the same logic read-only on an authorized GitHub PR. | The report agrees with a human check of the request, revisions, actors and evidence. Record missing signals and compare with GitHub alone. |
| 3 | Test one supported cloud route on a separately authorized disposable PR, with the Mac off. Start with Claude as implementer and Codex as reviewer. | Identify the real sender, verify who reacted, trigger one issue-specific recheck and return one useful result. Record every human step. Use the [fallback](#cloud-trial) if blocked. |
| 4 | Repeat on real work with consenting builders. | [Measure repeat use](#private-pilot), mistakes caught and time saved against their usual tools. Use observed friction to decide what to automate. |

Work one row at a time. Follow [VERIFY.md](../VERIFY.md) and [REVIEW.md](../REVIEW.md). Record the result, failure cases and remaining uncertainty here before advancing. The founder can recruit for observation in parallel. The local patches [#219](https://github.com/litterthanlit/hypher/pull/219) and [#220](https://github.com/litterthanlit/hypher/pull/220) are independent of the offline work.

### First change

Use the approved request and constraints, repo and PR, base and head commits, reviewer identity, stable finding IDs and evidence references. A PR body is a proposal until the builder confirms it. Preserve the prior revision. Label an author’s claim separately from independent evidence. Avoid copying code, real comments or session history into fixtures.

| Synthetic input | Required result |
|---|---|
| Two issues on A, eligible fix B, then the generic [#221 reply](https://github.com/litterthanlit/hypher/pull/221#issuecomment-8047578411), green CI and resolved threads | Exactly one proposed recheck for B. **0 of 2 independently verified.** Both unclear. Show what evidence is missing. |
| The reviewer verifies only the balance fix on B | **1 of 2 verified.** Cancellation remains unclear. If it still fails on B, mark it open. |
| Both fixes have separate reviewer evidence on B | **2 of 2 verified on B.** Identify the checks actually run and anything outside scope. No merge or release claim. |
| A clean control has no findings | Report the scope and limitations once. No repair, repeat review or wake-up. |
| Replayed, delayed or out-of-order events, CI chatter and self-replies | Same result after replay. No duplicate recheck or notification. CI can update check status without waking an agent. |
| New head C, changed base, wrong repo or reviewer, ambiguous identity, expiry or revocation | No stale clearance, dispatch or silent retry. Preserve history and explain the blocker. |

Produce one plain-language summary per outcome with evidence on demand. A recheck proposal in this test never sends a message. Show a failing test first, then run the focused tests and check the existing PR review suite.

Start with [finding IDs](../prototype/pr-review/review.mjs), [per-issue decisions](../prototype/pr-review/resolution.mjs), [revision checks](../prototype/pr-review/revision.mjs) and [duplicate handling](../prototype/pr-review/watch.mjs). Reuse rules where they fit. The local reader expects files and Codex session history. A GitHub comment cannot satisfy those checks by itself. A local checksum grants no cloud authority.

### Cloud baseline

**GitHub evidence · December 24, 2026 UTC.** [Practice PR #221](https://github.com/litterthanlit/hypher/pull/221) used native tools. At 21:57:21 the [first request](https://github.com/litterthanlit/hypher/pull/221#issuecomment-8047505087) went to Codex. Its review of [6beb2ea](https://github.com/litterthanlit/hypher/commit/6beb2ea2ef500ab5471cb1b6d1ac9ae72e581281) identified [overdrawing a gift card](https://github.com/litterthanlit/hypher/pull/221#discussion_r5050494020) and [accepting a cancelled card](https://github.com/litterthanlit/hypher/pull/221#discussion_r5050494026). A [second request](https://github.com/litterthanlit/hypher/pull/221#issuecomment-8047548268) explicitly asked about both on [092aa26](https://github.com/litterthanlit/hypher/commit/092aa260a883ac89b52822807facfabbcca23b59). The [22:00:45 response](https://github.com/litterthanlit/hypher/pull/221#issuecomment-8047578411) gave a general assessment. Both threads later showed resolved. Neither signal supplies an independent verdict for each issue.

**Operator report.** Claude woke, fixed, requested the recheck, tested and resolved the threads without a person relaying messages. Five of seven wake-ups were noise. GitHub alone cannot establish the exact session, cause of a wake-up or absence of human input. Hypher did not participate. Leave #221 untouched.

### Cloud trial

- Before any live action, confirm the provider supports the intended identity, review trigger and destination. Get explicit permission for the repo, content, participants, actions, time and usage cap. Keep the reviewer read-only. Expose stop and revocation. Never post as the builder to bypass a restriction.
- On a disposable PR with two known issues, compare native behavior to Hypher. Verify one eligible fix, one recheck of the same issues on the new commit and one result. Require evidence that the intended implementer received the work. Test missing evidence and cancellation. Keep merge and thread resolution manual.
- Count Hypher requests, provider wake-ups, human relays, approvals and interruptions separately. Hypher can suppress its own duplicate actions. It cannot promise silence from the host. Record cost and limits before choosing hosting or pricing.
- **Fallback** — If a trigger, recipient or write boundary cannot be verified, stop that action. Return a read-only report with the specific step a human must take. Label the run assisted. A vague recheck stays unclear. Cloud Neon, Cursor, unattended operation and other accounts all need their own evidence.

## Private pilot

Start observations now under [pilot access](PRODUCT.md#pilot-access). Recruit five builders who already get a second opinion. Watch a normal review, repair and follow-up. Ask where the agents run and who requests the recheck. Compare GitHub and their best saved prompt with Hypher on similar work. Include a clean control. Exclude founder trials from external counts.

Before using another builder’s repo, test the exact build on non-sensitive work. Require informed opt-in, supported permissions, disclosed data and usage limits, correct routing, failure recovery, revocation and removal. Apply [installed candidate](#installed-candidate) checks only to the connected continuity path.

Record the revision, time to understand the answer, hands-on minutes, decisions, relays, facilitator help, wrong or missed findings and return for a second PR. A completed automatic review requires the intended participants, the right revision, a recheck when applicable, receipt and **zero manual relays**. Pause on a false clearance, unintended action or disclosure.

Before wider rollout look for three of five returning unprompted and two avoiding a verified mistake or saving five minutes at equal accuracy on two reviews each. Record the strongest counterexample. Compare again if native tools do as well. The [earlier payment target](https://github.com/litterthanlit/hypher/blob/7f08ef6124949b7826f022102a156fa8ccc46c01/docs/PLAN.md#private-pilot) applies only to the Mac pricing experiment. No cloud price has been chosen.

## Local pilot evidence

The numbered headings below preserve earlier links. They describe the [previous local plan](https://github.com/litterthanlit/hypher/blob/7f08ef6124949b7826f022102a156fa8ccc46c01/docs/PLAN.md#active-sequence) and its private trials. Use the [active sequence](#active-sequence) for work. The Mac restart and final delivery test with Neon is still unproven and parked. Never replay a past authorization.

### 1. Prove the connection

#### Private result · December 18, 2026

The [offline fixtures](../prototype/review-loop/loop.test.mjs) covered wrong recipients, duplicate requests, expiry and disconnect. A [live Codex control](../prototype/review-loop/README.md#optional-live-codex-control) exchanged one request and receipt across two disposable Codex threads on an awake Mac. No Antigravity turn occurred in that control.

#### Original Neon live run

December 23, 2026 · Private founder trial on an awake Mac. Antigravity App 2.43.0, local Neon High, Node 22.22.3 and Codex CLI 0.161.0 with `gpt-6-astra`. [Reproduction and limits](../prototype/pr-review/README.md#ask-the-original-neon). No screen control, new keys, public callback or user impersonation.

- A fresh Astra reviewed three of 17 changed paths on a real draft. Hypher matched the Neon that opened the PR from local creation records and confirmed the project through the host. A one-use sidecar sent two findings by ordinary message. The same chat added regression tests, fixed both issues and pushed one direct child. The Watch resumed the original reviewer automatically. Codex history confirmed both turns. No founder relayed a message.
- A separate local stress check found the fix could read 35,003 rows before enforcing a 25,000-row cap. The first recheck had correctly closed both original issues. It had no mandate to look for new defects. Keep the verdict scoped. Show merge conflicts and missing GitHub checks separately.
- For a separately authorized second pass, a fresh Astra checked the cap and identified both the overrun and missing measurement in the tests. The same Neon received the findings, reproduced the failure, fixed it and pushed again. Hypher resumed the second reviewer for the recheck. Both findings closed. A local in-memory replay of the three revisions confirmed the final behavior preserved the original fixes and stopped at exactly 25,000 rows on the stress case. No production database was tested.
- Both passes used one ordinary send and one automatic recheck each, with zero typed reminders in the target chat. The draft still had merge conflicts and no confirmed GitHub checks on the two fixes. The helper exited after each send. Its temporary registration was removed and settings matched their backup each time.
- The operator configured the temporary helper and confirmed the review and exact send at the terminal under founder authorization. The private sender used an existing empty helper project. Local chat discovery relies on version-specific records. Host acceptance alone cannot establish authorship of a later push. The CLI reports the verdict locally. Returning it to the agent, testing restarts in this flow and enforcing write limits in the host remain open. No public recording.

#### Mac original Neon check

[Practice PR #218](https://github.com/litterthanlit/hypher/pull/218) · December 24, 2026. Main at `7f08ef6` missed a background PR creation. With the [matcher patch](https://github.com/litterthanlit/hypher/pull/219) at `ef26bee`, the founder supplied the goal and limits and approved both steps. Local Neon High in Antigravity 2.43.1 received the findings, added a failing test and pushed one fix. The same Codex Astra session marked both findings fixed 66 seconds after send approval. Zero typed relays. The Mac showed four passes and Vercel unconfirmed.

[#220](https://github.com/litterthanlit/hypher/pull/220) adds [Neon-prepared drafts](../prototype/mac/README.md#let-neon-prepare-the-review) and verifies Vercel’s completed deployment on that commit. Reading GitHub again confirmed five checks on each #218 revision. The new draft path passed with simulated hosts. The live trial did not cover that shortcut, restart, helper removal or final delivery back to Neon. Vercel completion does not establish production access.

### 2. Review one selected PR

#### Private assisted result · December 18, 2026

The [local command](../prototype/pr-review/README.md) reviewed two pinned changes. [#89](https://github.com/litterthanlit/hypher/pull/89) had no findings. [#52](https://github.com/litterthanlit/hypher/pull/52) had five styling deviations against a deliberate constraint. The first run also cited an unchanged line, prompting changed-line validation. [Details and revisions](https://github.com/litterthanlit/hypher/blob/7f08ef6124949b7826f022102a156fa8ccc46c01/docs/PLAN.md#2-review-one-selected-pr). Static review only.

### 3. Recheck after a push

#### Private watch result · December 18, 2026

The [watch tests](../prototype/pr-review/watch.test.mjs) cover partial fixes, duplicate polling, stale revisions and interruptions. A live Codex thread, real local Git and simulated GitHub produced one fixed and one open issue. A repeat misread a restored line missing from the diff. Showing the current file corrected the next run. [Trial details](https://github.com/litterthanlit/hypher/blob/7f08ef6124949b7826f022102a156fa8ccc46c01/docs/PLAN.md#3-recheck-after-a-push).

### 4. Allow one bounded repair

#### Private offline rehearsal · December 18, 2026

The [offline demo](../prototype/pr-review/README.md#rehearse-one-repair-offline) exercised one authorized direct child, denial and interrupt cleanup. [Grant](../prototype/pr-review/permit.test.mjs), [Git](../prototype/pr-review/sandbox.test.mjs) and [integration](../prototype/pr-review/repair-demo.test.mjs) tests use disposable work.

#### Private CLI repair result

On December 20, 2026 the separately authorized [terminal trial](../prototype/pr-review/README.md#authorize-one-neon-proposal-and-push) selected three files in a private PR above the whole-review limit. The operator reproduced a problem, supplied a focused brief and a trusted regression check, and approved one file. Codex (GPT-6.1 Terra) found two issues. One Gemini Neon (High) session proposed an edit for the eligible issue. The original failed the check and the proposal passed. Hypher pushed one direct child. The same Codex thread rechecked that commit automatically. Both turn IDs were confirmed. **F1 fixed, F2 open.** No manual relay or edit after consent. CI was pending at recheck.

An independent fixture confirmed the targeted behavior on the pushed commit. The second issue fell outside the grant. This was a check prepared in advance, with no full PR coverage or end-to-end UI test. The pilot did not wake or deliver a receipt to an existing Neon conversation. The helper used a fresh signed-in Antigravity CLI 1.6.1 session. Keep this CLI-only. Before expanding access, test cancellation, revocation and interrupted pushes on a separately authorized disposable PR. Never reuse this assignment or grant. Keep project details and revision IDs private.

### 5. Package the private Mac pilot

#### Private Mac build · assisted

The [Mac pilot](../prototype/mac/README.md) shares the local reviewer. Its [headless smoke test](../prototype/mac/README.md#check-without-launching-the-menu) covers approval, stop, disconnect and cleanup with simulated hosts. The [17-PR replay](../prototype/pr-review/README.md#replay-the-pilot-sample) checked 11,366 changed lines on 41 pages. Nine PRs fit full review, four needed excerpts and four triggered possible secrets. Eleven fit Watch in 33 pages. This measured input coverage only. [Build and cancellation history](https://github.com/litterthanlit/hypher/blob/7f08ef6124949b7826f022102a156fa8ccc46c01/docs/PLAN.md#5-package-the-private-mac-pilot).

#### Private live Mac run

December 22 · [#210](https://github.com/litterthanlit/hypher/pull/210). Two attempts expired while findings were relayed to a cloud agent. The third rechecked two fixes in 6 minutes 37 seconds with founder assistance. [Run details](https://github.com/litterthanlit/hypher/blob/7f08ef6124949b7826f022102a156fa8ccc46c01/docs/PLAN.md#private-live-mac-run).

#### Agent-requested live run

December 23 · [#213](https://github.com/litterthanlit/hypher/pull/213). Claude Code asked for review. Conductor quit before approval. One reminder was needed after reopening. [Timeline](https://github.com/litterthanlit/hypher/blob/7f08ef6124949b7826f022102a156fa8ccc46c01/docs/PLAN.md#agent-requested-live-run).

#### Zero-reminder live run

December 23 · [#216](https://github.com/litterthanlit/hypher/pull/216). Claude Code 2.1.354 in Conductor 0.107.2 received the findings and final result through its hooks after a quit and reopen. One approval, zero reminders. The underlying session recorded both turns, but Conductor’s chat omitted them. The cause was unverified. [Timeline and evidence](https://github.com/litterthanlit/hypher/blob/7f08ef6124949b7826f022102a156fa8ccc46c01/docs/PLAN.md#zero-reminder-live-run). This was a local run.

## What the prototype proved

**Private experiments · December 18, 2026.** [Prototype notes and local tests](../prototype/neon-ping/README.md) describe the setup and earlier experiments. [PR #181](https://github.com/litterthanlit/hypher/pull/181) is a separate historical delivery demo about [#179](https://github.com/litterthanlit/hypher/pull/179). Its acceptance and release are separate decisions.

| Phase | Observed result | Limit |
|---|---|---|
| Initial review | On [6d8460d](https://github.com/litterthanlit/hypher/commit/6d8460d733960209cfb50b000a5de3c6a7078c07), a disposable Codex reviewer identified three issues. The active session separately reproduced a fourth and confirmed delivery to Neon. | Two sources. The initial report required a local confirmation. |
| Authorized repair | Neon pushed [99bfcf8](https://github.com/litterthanlit/hypher/commit/99bfcf81023854db3b8f8aeaa3b892f67a4dafbe). Hypher checked the open PR, full commit, parent and changed paths before waking the assigned dormant Codex thread. | A separate one-time grant on one PR. Three demo files changed. |
| Recheck and receipt | The reviewer inspected the changed files and tests without Neon's conclusions. It marked all four fixed. Hypher returned each result with a reference. Neon paraphrased all four. **394 seconds** from repair request to receipt, excluding setup, with zero founder relays. | Static review. The Codex process restarted while the desktop app remained open. No arbitrary desktop thread or sleeping Mac was tested. |
| Separate checks | Four regressions failed on the old code. All eight demo tests passed on the fix, plus nine simulated document and clipboard checks. [PR CI](https://github.com/litterthanlit/hypher/actions/runs/50261175261) passed. | No real browser interaction. The demo corrected its explanation of unconfirmed tests. The underlying CLI issue remains open. No merge or release follows from this evidence. |

The backend runs used existing logins. Temporary Antigravity registration, a user-looking `--as-user` turn and a public callback were experimental shortcuts. The callback showed possession of a one-use address. It could not prove who answered. Keep these out of the product. Supported account usage, unattended reliability, repeated use and demand remain open.

## Known gaps

**Paused continuity backlog.** [Original 16 items and reproduction paths](https://github.com/litterthanlit/hypher/blob/0c7181cb6a193166474fc37b74f6dc88ded4d2f1/docs/PLAN.md#known-gaps) remain available for reference. These numbers belong to the older memory work.

| Prior items | Disposition |
|---|---|
| 01 · Safe evidence and logs | Merged in #179. Release and installation are separate. Existing stored data was not scrubbed. |
| 02–04 · Eligibility, exact approvals, revocation | Preserve these safety requirements. A removed source cannot authorize a review. Recheck both legacy and ledger modes for affected connected paths. |
| 05 · Honest checks | First correctness concern for supervision. [Extraction](../packages/hypher-cli/src/evidence.mjs) can treat a background launch as exit zero. A command can skip tests. Require completion and preserve conflicting results. |
| 06–08 · Summaries, drafts, repeated saves | Pause hosted expansion. Apply project isolation and correct capture to the selected workflow. |
| 09–10 · Retry identity and recovery | Defer connected save expansion. Retain session isolation. |
| 11–12 · Branch selection and shared reader | Use one result for one candidate. Defer wider migration. [MCP load](../hypher-web/convex/lib/mcpContext.ts), structured delivery and Copy still have separate selection paths. |
| 13–14 · Read performance | Measure before optimizing. |
| 15 · Evaluation | Use the comparison above and human scoring. Defer harness expansion. |
| 16 · Cleanup | Check references and preserve evidence before retiring anything. Keep broad code cleanup separate from the cloud trial. |

## Installed candidate

These conditions apply to the existing connected continuity product. They are separate from cloud and Mac PR supervision. For a guided real-repository trial, first verify original items 01–08 on the chosen path and the installed build below. Stay online on one Mac and one branch. Require 09–10 before unassisted use and 11–12 before multiple branches. Cloud trials of this legacy memory path remain deferred. Explain [what leaves the machine](../packages/hypher-cli/WHAT-LEAVES.md) and leave optional hosted AI processing off unless explicitly accepted.

- Record the commit, package version and artifact digest, agent version, server revision and actual project ledger mode. A merged fix does not upgrade an installed CLI. Follow [RELEASING.md](../packages/hypher-cli/RELEASING.md) for publication.
- Install the exact candidate in an isolated environment. Verify browser approval, repository linking, `hypher doctor`, hook trust, resume, save and uninstall. Test supported older clients against the new server. For real work use a verified fixed client. Confirm privacy across normal, queued and failed requests before proceeding.
- The founder runs the [two-session test](#continuity-checklist) on a demo repo with the intended service. Record assistance, first action, outcome and any mismatch. If an affected path fails, keep it out of the trial. A rehearsal against a stub does not qualify as a live test.

### Continuity checklist

The existing restart exercise remains a compatibility check for continuity. It does not measure demand for cross-app review.

1. Use a non-sensitive GitHub demo repo first. Sign into Claude Code or Codex CLI as usual. No model API key is needed. Use the [verified CLI candidate](PLAN.md#installed-candidate). Run `hypher init`, approve in the browser and select the project. Open a new terminal. If already connected but unlinked, run `hypher link`. Run `hypher doctor` and review `/hooks` in Codex.
2. Change a decision, give a reason that isn't in Git and leave a specific task unfinished. Run a relevant check. Keep the expected answer privately. End normally without writing a recap.
3. Edit a relevant file by hand. Start a fresh conversation in the same tool on the same branch. Type only `continue`. Observe the first reply **and first action** before helping. Did it respect the decision and reason, notice the edit, avoid claiming a current pass and choose the right task?
4. Record the outcome and any assistance. Count a manual save, hint or correction as assisted. Ask what their usual workflow would have done. Try a different agent after the same-tool baseline.

## Recorded runs

Only claim the passing runs on the versions, environment and scope below. Both used `litterthanlit/hypher-demo` on a Mac.

- **M0, October 8, 2026.** Codex CLI 0.161.0 → Claude Code 2.1.294 → Codex with hypher-cli 0.1.2 in one checkout. Both first replies restated the changed decision and checked the tree. [The 0.1.1 attempt fell short](planning/Baton-Just-Works-Goal.md).
- **M2, November 1, 2026.** [Two Claude Code 2.1.316 sessions](planning/M2-Decision-Ledger-Design.md) with hypher-cli 0.2.0 in two worktrees on separate branches. This was the ledger-enabled demo.
- **Partial, October 9, 2026.** [Interrupted Claude Code 2.1.295 → Codex CLI 0.161.0](planning/Baton-Just-Works-Goal.md) with hypher-cli 0.1.5 missed a changed decision. “Pull the plug” did not pass.

No general same-tool restart, compaction, crash recovery, cloud, other tool, uninstall, install-time or benchmark claim follows. Keep public demos tied to named recordings. Follow [pilot access](PRODUCT.md#pilot-access) for private trials. No external pilot results are recorded here.

## Developer checks

- The [Git corpus](planning/Truth-Check-Corpus.md) grew from 57 to 58 chosen scenarios with one known false alarm. The real-world rate is unknown.
- `npm run baton:rehearse` uses a stub service. `npm run test:harness` uses a fake agent. Neither needs model credentials.
- `npm run baton:harness` runs [headless Claude](../script/baton-harness.mjs) with the owner's `ANTHROPIC_API_KEY`. Its [keyword grader](../script/baton/harness.mjs) can accept a reversed decision. The review reproduced a contradictory answer scoring 12/12. Read the actual reply and observe the next action. Use the [manual test](PRODUCT.md#two-session-test) to watch real behavior.

The [previous order and dated reviews](https://github.com/litterthanlit/hypher/blob/9296093cb7f981da624fee4268adfd30f5b66cb3/docs/PLAN.md) and [audit findings](../plans/README.md) are preserved for investigation.
