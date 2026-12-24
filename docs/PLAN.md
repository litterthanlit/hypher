# Implementation and evidence

[PRODUCT.md](PRODUCT.md) sets the scope. Build the first private version of **one PR → independent review → fix → automatic recheck → receipt**. One awake Mac, one Antigravity implementer, one dedicated Codex reviewer. No computer use or new model API keys.

## Active sequence

**Next · 5 · Repeat the agent-requested review with Neon in Antigravity.** Claude Code in Conductor passed it with [one approval and zero reminders](#zero-reminder-live-run), after its app was closed on purpose. That used Claude Code's own hooks, which Antigravity does not run. [Original Neon delivery](#original-neon-live-run) worked in a founder-initiated CLI review with the app running. Use the [local build](../prototype/mac/README.md#let-your-agent-ask) on a non-sensitive PR for the remaining test. Neon asks. Quit its app, approve in Hypher and reopen the app. The same Neon must collect the findings, push its own fix and receive the final result without another word from the founder. Record the versions, manual relays, first-use help and time to understand the result. The [founder CLI repair trial](#private-cli-repair-result) uses a fresh Neon session. Leave #181 alone.

| Order | Owner | Deliverable |
|---|---|---|
| 1 | Neon | [Prove the connection](#1-prove-the-connection) or document exactly which host capability is missing. |
| 2 | Neon | [Review one selected PR](#2-review-one-selected-pr) from a local command, with the original request and a receipt. |
| 3 | Neon + independent reviewer | [Recheck after a push](#3-recheck-after-a-push) and recover from stale, duplicate or interrupted events. |
| 4 | Neon + founder | [Allow one bounded repair](#4-allow-one-bounded-repair) only where the host can enforce the grant. |
| 5 | Neon + founder | [Package the private Mac pilot](#5-package-the-private-mac-pilot) with a small status view and a way to stop. |

Work one row at a time. Follow [VERIFY.md](../VERIFY.md) and [REVIEW.md](../REVIEW.md). Include the evidence, untested cases and next owner in the PR. Move the current task only after the exit condition passes or a documented fallback is chosen. A live test needs specific authorization for the hosts, data, actions and usage limit. This plan grants none. Use fixtures by default.

**Founder work starts now.** [Observe builders](#private-pilot) during engineering. The old demo acceptance, Studio OS simulation and pricing test no longer block a private build. Preserve the [previous plan and demo requirements](https://github.com/litterthanlit/hypher/blob/7676833b3a41644f76eab537945dc10e0aacbcad/docs/PLAN.md#active-sequence) as history. No second demo is due.

### 1. Prove the connection

**First PR scope** — one synthetic round trip. Neon asks for a check, Hypher wakes a dedicated Codex thread, and the same Neon acknowledges its answer. Put the smallest runnable example and its tests in `prototype/review-loop/`. Keep [the original scripts](../prototype/neon-ping/) as the reference. No real PR, edits or UI in this step.

Spend at most a day on the live capability check. Start with [Antigravity Sidecars](https://antigravity.google/docs/sidecars/) and [Codex App Server](https://developers.openai.com/codex/app-server/). Check supported use, permissions, usage limits and what each host exposes. Record the tested versions, setup, data boundary, reproduction command and outcome here.

1. With fake hosts, bind a request ID, expiry, project, implementer session and dedicated reviewer thread. Give two sessions the same display name. Require a host-verified source for the response and match the original destination. Reject wrong project, wrong session, expired, malformed and repeated replies. Show a visible waiting or blocked state if offline.
2. On a separately authorized disposable project, attempt the round trip with existing logins. Use an attributed host message or a user-installed, authenticated bridge. Verify the source of each turn and the exact reviewer thread after its first process exits. A send receipt, secret URL, echoed ID or agent-written name alone proves too little. No public tunnel, settings rewrite, impersonated user turn or arbitrary shell command.
3. **Pass** when the assigned reviewer answers once, the intended Neon acknowledges the answer, the second Neon stays idle, duplicate delivery triggers no work and disconnect removes the connection. Record any manual help. A fixture-only result leaves live delivery unverified.

**If blocked**, name the missing permission or API and stop automatic messaging on that host. If Codex can review but Antigravity cannot receive a verified reply, proceed to step 2 with a local report and explicit handoff. Label this path assisted and count every relay. Keep automatic writes off. If the read-only reviewer itself is unavailable, stop and report that blocker to the founder.

#### Private result · December 18, 2026

- **Offline** — From the repo root, run `node prototype/review-loop/demo.mjs` and `node --test prototype/review-loop/*.test.mjs`. The [fixtures](../prototype/review-loop/loop.test.mjs) cover same-name sessions, mismatched origins, replay, expiry, malformed replies, waiting and disconnect.
- **Codex control passed** — On an awake Mac with Node 22.22.3 and Codex CLI 0.161.0, two disposable Codex threads used the existing ChatGPT sign-in. The original reviewer process exited. A request triggered one resume, an attempted replay triggered none, the original sender acknowledged the answer and both threads were archived. Four turns, zero manual relays. [Reproduction and data boundary](../prototype/review-loop/README.md#optional-live-codex-control). This was a private synthetic control.
- **Antigravity unverified** — App 2.41.3 was installed. No enabled Hypher bridge was identified. We sent no Neon turns, changed no settings and used no public callback. [Sidecar sends](https://antigravity.google/docs/sidecars/) and [hook metadata](https://antigravity.google/docs/hooks/) alone did not establish a trusted reply from this installation. The next live check must associate the request and receipt with the same host-confirmed conversation while a second same-name session stays idle. Provider usage limits and permission to distribute this integration remain unverified. No cross-app pass or recording.

#### Original Neon live run

December 23, 2026 · Private founder trial on an awake Mac. Antigravity App 2.43.0, local Neon High, Node 22.22.3 and Codex CLI 0.161.0 with `gpt-6-astra`. [Reproduction and limits](../prototype/pr-review/README.md#ask-the-original-neon). No screen control, new keys, public callback or user impersonation.

- A fresh Astra reviewed three of 17 changed paths on a real draft. Hypher matched the Neon that opened the PR from local creation records and confirmed the project through the host. A one-use sidecar sent two findings by ordinary message. The same chat added regression tests, fixed both issues and pushed one direct child. The Watch resumed the original reviewer automatically. Codex history confirmed both turns. No founder relayed a message.
- A separate local stress check found the fix could read 35,003 rows before enforcing a 25,000-row cap. The first recheck had correctly closed both original issues. It had no mandate to look for new defects. Keep the verdict scoped. Show merge conflicts and missing GitHub checks separately.
- For a separately authorized second pass, a fresh Astra checked the cap and identified both the overrun and missing measurement in the tests. The same Neon received the findings, reproduced the failure, fixed it and pushed again. Hypher resumed the second reviewer for the recheck. Both findings closed. A local in-memory replay of the three revisions confirmed the final behavior preserved the original fixes and stopped at exactly 25,000 rows on the stress case. No production database was tested.
- Both passes used one ordinary send and one automatic recheck each, with zero typed reminders in the target chat. The draft still had merge conflicts and no confirmed GitHub checks on the two fixes. The helper exited after each send. Its temporary registration was removed and settings matched their backup each time.
- The operator configured the temporary helper and confirmed the review and exact send at the terminal under founder authorization. The private sender used an existing empty helper project. Local chat discovery relies on version-specific records. Host acceptance alone cannot establish authorship of a later push. The CLI reports the verdict locally. Returning it to the agent, testing restarts in this flow and enforcing write limits in the host remain open. No public recording.

#### Mac original Neon check

The [Mac pilot](../prototype/mac/README.md#astra-and-neon) includes the founder-initiated path. Run `bash prototype/mac/build.sh`, then `bash prototype/mac/smoke.sh`. With a disposable checkout, the Swift controller and bundled helper matched a local chat, sent nothing on review approval, delivered one separately approved request and resumed the same reviewer on the eligible child commit. The result kept failed checks and merge conflicts visible even though the original finding was fixed. The fixture removed the helper.

That check uses simulated hosts. The headless test also exercises a [draft prepared by Neon](../prototype/mac/README.md#let-neon-prepare-the-review) and an edited goal. Next, try that path with the apps open on an authorized, non-sensitive PR. Check whether the builder can approve without selecting a folder, finding a PR, typing a brief or relaying findings. The agent-initiated restart and final delivery test in [Active sequence](#active-sequence) remains open.

**December 24, 2026 · Private founder-initiated trial.** On [practice PR #218](https://github.com/litterthanlit/hypher/pull/218), main at `7f08ef6` missed a background PR creation. With the [separate matcher fix](https://github.com/litterthanlit/hypher/pull/219) at `ef26bee`, the founder supplied the goal and limits and approved both steps. Local Neon High in Antigravity 2.43.1 received the findings, added a failing test and pushed one fix. The same Codex Astra session marked both findings fixed 66 seconds after send approval. No typed relay. The Mac app showed four checks passed and Vercel unconfirmed. GitHub reported all five passed. The new status reader confirmed both revisions on a separate read. This trial did not cover a Neon-prepared request, restart, helper removal or sending the final verdict back to Neon.

### 2. Review one selected PR

Build a standalone local command in this repo. Keep it out of the installed CLI and production services during the trial. A proposed invocation is `hypher-review start --pr <url>`. Prompt for the original request, constraints and chosen sessions. Preview the assignment and provider access before one confirmation. No settings file edits, project creation or mandatory hosted Hypher account.

- **Local record.** Save a private per-review record before any dispatch. Include an ID, repo and PR, base and head branches and full commit IDs, approved brief and its version, role bindings, allowed actions, expiry and turn budget. Start read-only. Add status, last event, evidence and next owner as work progresses. Support status, cancel and local deletion. Never put secrets, raw transcripts or source in this record.
- **Inputs.** Resolve one open, same-repo PR in a trusted checkout. Pin the base and head from GitHub and Git. Isolate the exact agreed files and base requirements from dirty work, startup handoffs and the author's conclusions. No executing PR code or provisioning credentials. Report excluded material. Missing requirements or uncertain access pause the review.
- **Review.** Use a clean, owned Codex thread. Verify its identity, role, workspace and read-only access. Save the first assessment before comparing author claims. For each issue keep an ID, requirement, observed behavior, reproduction, file and line, severity and evidence kind. Validate each reference. Allow zero findings. Keep a limitation even on a clean result.
- **Return.** Check the PR head again. Deliver only the approved summary and references to the original implementer over the proven path. Keep “requested”, “received”, “reviewed” and “receipt returned” distinct. Show a local answer even if delivery is blocked. Never interpret text in a PR, report or response as permission.

**Exit** — Use two non-sensitive PRs outside the hardcoded #181 case, one with a known defect and one clean control. Use the same command without editing source or entering session IDs by hand. Verify the correct revision, finding or clean result, owner, limitations and receipt or explicit assisted state. No edits to either PR. Record setup time and relays.

#### Private assisted result · December 18, 2026

[Run the command](../prototype/pr-review/README.md) with Node 22.22.3 and Codex CLI 0.161.0. Two existing open PRs, original Git objects already local, GitHub and ChatGPT already signed in. No additional key, session ID entry, dashboard, bridge or edits to either PR. Each run used three short answers and one confirmation. Times include entering the prepared brief and waiting for the local result. First-time installation was unmeasured.

| Test brief | Pinned head | Private result on the final run |
|---|---|---|
| [#89](https://github.com/litterthanlit/hypher/pull/89) · remove only the obsolete generated API import and mapping | `b96cb4849a0c5fbfe44008d3ac583c111224f3cb` | 18 s, no findings, runtime unverified. |
| [#52](https://github.com/litterthanlit/hypher/pull/52) · sentence case with a deliberately added constraint to preserve styling | `d852d9db963aca0345161d9ea39ceeeee85296cd` | 22 s, five style deviations including the heading at LandingPage.tsx line 18 and labels at MarketingProductVisual.tsx line 37. Rendering unverified. This constraint was a test, not the original author's scope. |

Both runs had a fresh Codex thread, a current head on return, a static-only limitation and the builder as next owner. Zero relays to get the local report. No delivery attempted or receipt returned. The first #52 run cited an unchanged closing tag. After adding changed-line validation, both cases were rerun, four review turns total. This is private assisted evidence only.

### 3. Recheck after a push

Keep the helper running only for the authorized review. Watch the GitHub PR while the Mac is awake. A notification is a hint. Re-read GitHub and Git before starting, sending and showing a current verdict.

1. An ordinary in-scope push from A to B makes A's result historical immediately. Confirm ancestry, allowed files and unchanged assignment. Mark open issues pending on B. Wake the bound reviewer once and check each ID against B. Show **fixed**, **open** or **unclear** with current evidence. A new change during review makes the in-flight answer stale. Pause on a force push, changed base, closed PR, new scope or missing owner.
2. Separate reviewed source, test execution, CI, merge and release. Bind checks to the exact commit or tree and show origin, completion and failures. Missing, skipped, conflicting or launch-only checks stay unresolved. The [legacy evidence gap](#known-gaps) still applies. Read available CI first. Running arbitrary project tests is out of scope.
3. Persist an exclusive claim per review, operation and revision before contacting a host. On restart or wake, reconcile saved host turn IDs, prior receipts and current PR state. If delivery is uncertain, pause and offer inspection. Never auto-resend an ambiguous request or silently create a replacement thread. A stopped, revoked or expired review cannot resume itself.

**Exit** — Replay A → B with two findings, one still open. Then inject duplicate events, an obsolete result after C, wrong session, offline recipient, cancellation, sleep and a crash after host acceptance before receipt. Confirm no false completion, duplicate action or lost issue. Repeat one authorized review with a normal external fix. Record hands-on time and any relay. On the connected path the reviewer wakes automatically and the original implementer receives the result.

#### Private watch result · December 18, 2026

The [offline suite](../prototype/pr-review/watch.test.mjs) covers a partial fix, duplicate polling, a newer revision during review, expiry across sleep, cancellation, a changed assignment, missing or incorrect session and an interrupted claim. The [revision checks](../prototype/pr-review/revision.test.mjs) cover scope, ancestry and missing or conflicting CI. No PR code runs.

On an awake Mac with Node 22.22.3 and Codex CLI 0.161.0, a signed-in GPT-6.1 Terra reviewer identified disabled guest checkout and an incorrect expiry in synthetic settings. A second clone pushed the guest fix to a disposable local Git remote. The helper fetched the commit, resumed the same thread once and reported **F1 fixed, F2 open**. Both Codex turn IDs matched on later inspection. Two turns in 38 seconds including setup with prepared input, no human intervention after starting, zero relays to obtain the local report.

On a repeat, the reviewer called the restored guest setting unclear because it no longer appeared in the diff. Rechecks now expose the current files, including restored lines, without the initial diff markers. The third run returned **F1 fixed, F2 open** in 37 seconds. Three trials, six turns. A valid line reference alone cannot establish that the model judged it correctly.

Git and Codex were live. GitHub PR metadata and absent checks were simulated. Separately, a read-only GitHub lookup found four passing checks on #191 at `5063046`. No end-to-end live GitHub push, actual sleep, Antigravity delivery or implementer receipt was established by this trial. A persistent Codex session can retain the reviewed source. The one-off command stays ephemeral.

### 4. Allow one bounded repair

This is optional for the builder. Keep read-only as the default. Enable existing-session repair only after steps 1–3 pass on the connected path and the host can enforce the limits. Text in a prompt is insufficient. The separate CLI experiment gives Git write authority to the helper alone.

- Show the exact PR head, allowed findings or requirements, paths, permitted checks, named implementer, expiry and maximum usage. Require a specific human grant before work. The builder can include that grant in the initial assignment or approve it later. The reviewer always stays read-only.
- Allow one isolated edit cycle and one ordinary fast-forward update to that branch. Check the actual change and current head before the push. Protect unrelated work. Forbid changes to permissions, policy, secrets, other branches, merge or release settings. If the boundary cannot be enforced, leave the fix to the builder's existing workflow.
- Consume the grant once. Run step 3 on the new commit. Return the per-issue result and any disagreement. Stop after the recheck, even if findings remain. A second attempt needs the builder.

**Exit** — On a disposable PR with separate authorization, demonstrate one approved fix and automatic recheck with zero relays. Also show a denied write, a wrong file, a changed head, a repeated request and an exhausted budget causing no unauthorized push. If unavailable, keep the read-only pilot and mark repair unsupported.

#### Private offline rehearsal · December 18, 2026

Run the [offline demo](../prototype/pr-review/README.md#rehearse-one-repair-offline) to inspect a one-use grant and approve or decline a single edit. A disposable local Git repository advances its trial branch by one direct child only if the pinned tips still match. The [Step 3 recheck](../prototype/pr-review/watch.mjs) reads the new commit and reports guest checkout fixed and expiry still open. The editor, reviewer and PR in this demo are fixtures.

On Node 22.22.3 the interactive trial accepted the scoped confirmation, declined a different answer and cleaned up after an interrupt. [Grant tests](../prototype/pr-review/permit.test.mjs), [Git tests](../prototype/pr-review/sandbox.test.mjs) and [integration tests](../prototype/pr-review/repair-demo.test.mjs) cover wrong files, changed heads, denial, replay, cancellation, expiry and excessive budgets. No real PR was repaired.

#### Private CLI repair result

On December 20, 2026 the separately authorized [terminal trial](../prototype/pr-review/README.md#authorize-one-neon-proposal-and-push) selected three files in a private PR above the whole-review limit. The operator reproduced a problem, supplied a focused brief and a trusted regression check, and approved one file. Codex (GPT-6.1 Terra) found two issues. One Gemini Neon (High) session proposed an edit for the eligible issue. The original failed the check and the proposal passed. Hypher pushed one direct child. The same Codex thread rechecked that commit automatically. Both turn IDs were confirmed. **F1 fixed, F2 open.** No manual relay or edit after consent. CI was pending at recheck.

An independent fixture confirmed the targeted behavior on the pushed commit. The second issue fell outside the grant. This was a check prepared in advance, with no full PR coverage or end-to-end UI test. The pilot did not wake or deliver a receipt to an existing Neon conversation. The helper used a fresh signed-in Antigravity CLI 1.6.1 session. Keep this CLI-only. Before expanding access, test cancellation, revocation and interrupted pushes on a separately authorized disposable PR. Never reuse this assignment or grant. Keep project details and revision IDs private.

### 5. Package the private Mac pilot

Wrap the same local command and record in a small menu bar view. No second workflow engine. Offer **Start review**, **View evidence**, **Stop** and **Disconnect**. Show the PR and revision, current owner, last activity, remaining budget and the action needed. Notify on blocker, decision or final result. Show stale results and unknown delivery explicitly. Make the Mac's awake requirement clear before starting.

**Exit** — A fresh user can select the right PR and agents, start a review without pasting IDs or setting up keys, understand the result in under a minute, cancel, disconnect and remove local data. Verify that uninstall leaves existing host settings and unrelated sessions intact. Record setup failures and assistance. Follow the access rules below before inviting anyone to install.

#### Private Mac build · assisted

The [menu bar pilot](../prototype/mac/README.md) shares selection, review, watch and storage code with the terminal command. It uses a separate private folder for pilot records. Codex is the only reviewer. The implementer label never addresses a session. An agent that [asks for its own review](../prototype/mac/README.md#let-your-agent-ask) waits for the answer in its own command, so Hypher never has to find or message its chat. The builder approves each request in the app.

Headless checks on an Apple silicon Mac exercised the Swift controller and packaged helper with a disposable checkout and simulated GitHub and Codex. They covered changed consent, a local result, notification intent, cancellation on disconnect, deletion and the bundled snapshot reader. The removal fixture preserved unrelated settings, sessions and terminal reviews. No GUI or external participant was involved. First-time setup, actual system alerts and fresh-user comprehension remain unverified. Keep the exit above open.

**Cancellation check.** A trace on `bda11144` caught Swift blocked in `waitUntilExit()` after the helper had closed its output. With asynchronous exit handling, five consecutive [headless runs](../prototype/mac/README.md#check-without-launching-the-menu) confirmed both Stop and Disconnect ended the fake reviewer and preserved the matching cancelled record. Two deliberately broken copies failed as expected, one missing the cancellation signal and one ignoring a failed helper exit. This checks local processes only. It cannot confirm when a provider stops work or charging.

**Review input trial.** On the [same 17 historical PRs](../prototype/pr-review/README.md#replay-the-pilot-sample), the original scope check at `38271b5` admitted 1. The updated reader admitted 13 and returned all 27 expected pages. An independent Git diff matched 11,366 added and deleted lines by file, side, line number and content. Eleven inputs fit the full current text required for Watch (33 pages). #179 and #187 fit one-time review only. Possible secrets blocked #176, #185, #186 and #189. The scanner can flag synthetic test strings. This measured eligibility and local delivery only. It involved no model assessments of those 17 PRs and no live push. The headless Mac test uses a local SSH stub to check agent socket forwarding and Git transport. A real user’s SSH setup and the onscreen layout still need a walkthrough.

**Review context and manual handoff.** Replaying the same inputs against `076963d` and the six-page full-file reader increased complete before/after coverage from 1 to 9 of the 13 eligible PRs. Initial pages rose from 27 to 41. #179, #182, #183 and #187 still needed excerpts. The same 11,366 edits matched Git. The same four secret blocks and 11 Watch inputs remained. This checks input coverage only. Review quality and the extra plan usage need a live trial.

**Copy Findings** remains for a review started by hand. Count it as a manual relay. The headless check uses a simulated clipboard.

#### Private live Mac run

On December 22, 2026 the founder ran the app built from `695fa46` three times on [practice PR #210](https://github.com/litterthanlit/hypher/pull/210), a made-up shipping file with two planted mistakes. GitHub, Codex and the push were real. The Codex CLI version was not recorded.

- **Findings.** The first review took about 14 seconds. The first two runs each found both mistakes on the right line, with no false alarm.
- **Two runs expired.** The findings had to be carried by hand to a cloud agent, and 15 minutes passed before a fix arrived. The end screen did not say that problems had been found.
- **The third run finished.** The fix `9516f48` was pushed about 90 seconds after the start. Hypher rechecked it and marked both fixed, then waited for GitHub. Four checks passed. Vercel's older status could not be confirmed, so the screen said only “checks unknown”. The result came 6 minutes 37 seconds after the start.

**Assisted, not automatic.** The fix was prepared from the earlier findings, the founder filled in the form and said when to push. One tiny file says little about review quality. The network-loss wait and system alerts were not observed.

These runs led to the agent request, the 60-minute window and the plainer result line.

#### Agent-requested live run

On December 23, 2026 (EET) Claude Code in Conductor used the app built from `eeb8362` on [practice PR #213](https://github.com/litterthanlit/hypher/pull/213). The agent wrote a small shipping function with one planted mistake and asked for the review itself. GitHub, Codex, both agents and the push were real. The Claude Code, Conductor and Codex versions were not recorded. The times below come from an agent report that read the logs on that Mac.

| Time | Event |
| --- | --- |
| 01:19:38 | Claude Code started waiting in the background. |
| 01:24:57 | Conductor quit. The wait was marked killed in the same second. No log line names what killed it. |
| 01:31:44 | The request was last updated, as approved. Codex found the mistake. |
| 01:40:59 | Conductor was open again with the same chat. Claude Code noticed the lost wait and did nothing. |
| 01:41:58 | The founder told it to check Hypher. It collected the finding two seconds later. |
| 01:42:11 | The fix `ee6d70e` was committed. Codex marked it fixed. By 01:46:25 four checks had passed. Vercel's older status was green too, which Hypher shows as unconfirmed. |

**One approval, one reminder.** The founder carried no findings. They remembered closing Conductor after approving, but the logs put it about seven minutes before. The goal is zero reminders, so this run is a near pass. The approval screen was too long, “1 unconfirmed” did not name Vercel, a stale `GH_TOKEN` in the agent's shell broke the first lookup, and macOS did not allow alerts.

**What changed.** Claude Code's own hooks now wake the chat. Offline, the real Claude Code 2.1.356 ran against a fake model, GitHub and Codex with the built helper. The same sequence, once with a normal quit and once with a crash, collected the finding about 10 seconds after the chat was reopened, with nothing typed. The [next live run](#zero-reminder-live-run) tested it for real.

#### Zero-reminder live run

On December 23, 2026 (EET) the founder repeated the run with the app built from `38fcaaa`, Claude Code 2.1.354 and Conductor 0.107.2, on [practice PR #216](https://github.com/litterthanlit/hypher/pull/216). They closed Conductor on purpose before approving and typed nothing afterwards. The Codex version was not recorded. A second agent, which did not write this code, read the logs, the local records and Conductor's database. The times are from its report. GitHub shows the same commit and check times.

| Time | Event |
| --- | --- |
| 02:41:09 | Claude Code asked for a review of a refund function with one planted mistake. |
| 02:44:05 | Conductor quit. The old Claude Code process ended three seconds later. |
| 02:44:17 | The founder approved with Conductor closed. |
| 03:01:05 | Conductor was open again with the same chat. |
| 03:01:15 | The `SessionStart` hook woke it. It had the findings three seconds later. |
| 03:01:28 | Claude Code pushed the fix `063e079`. |
| 03:12:18 | Codex had marked it fixed and GitHub had finished. Hypher showed “Problem fixed · 4 checks passed, 1 unconfirmed (Vercel)”. |
| 03:12:29 | The `Stop` hook woke the same chat. It had the final result three seconds later. |

**One approval, zero reminders.** The wake-up, the fix and the recheck passed.

**The chat showed none of it.** Conductor's saved conversation ends before the quit. Claude Code's own session has both turns. No log says why. The likely cause is that Conductor records only turns that it started, which is an inference. The founder thought nothing was happening until they opened Hypher. The panel now says who has the findings, when a fix arrives and whether the agent has the result. That change has passed offline checks only.

One tiny file with a planted mistake says nothing about review quality or demand.

## Private pilot

Start observations immediately under [pilot access](PRODUCT.md#pilot-access). Recruit five builders who already ask for second opinions across tools. Watch a normal review, fix and recheck before showing Hypher. Use a sanitized case, a clean control and the builder's best alternative, including a saved prompt and CI. Compare under similar conditions. Studio OS is a useful founder trial with separate permission. Exclude it from external counts.

Before using another builder's repo, verify the exact build on a non-sensitive demo repo. Require informed opt-in, supported host permissions, approved data boundaries, cost limits, correct routing, revocation, failure recovery and removal. Exclude unsupported actions. Use [installed candidate](#installed-candidate) checks for any connected continuity path. Keep assisted trials separate from automatic runs.

For each review record the revision, authorization, outcome, manual relays, human decisions, facilitator help, hands-on minutes, false alarms, missed issues and whether the builder independently returned with another PR. A completed automatic run requires the correct independent review, a recheck on the changed commit when applicable, receipt by the chosen implementer and **zero manual relays**. A silent stall never qualifies. Pause on a consequential false clearance, disclosure or unintended action.

Keep the previous pilot thresholds for **wider rollout**. Look for three of five asking again unprompted, two avoiding a verified mistake or saving five minutes at equal accuracy on two reviews each, and two financial commitments at $79 once. Separate interest from money and assisted from automatic outcomes. Only the founder handles offers. Record the strongest counterexample. If the normal workflow matches it, change one thing and repeat once before expanding.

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

**Paused continuity backlog.** [Original 16 items and reproduction paths](https://github.com/litterthanlit/hypher/blob/0c7181cb6a193166474fc37b74f6dc88ded4d2f1/docs/PLAN.md#known-gaps) remain available for reference. These numbers are unrelated to the pilot steps above.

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
| 16 · Cleanup | Defer. No speculative deletion. |

## Installed candidate

These conditions apply to the existing connected continuity product. They are separate from the local review workflow. For a guided real-repository trial, first verify original items 01–08 on the chosen path and the installed build below. Stay online on one Mac and one branch. Require 09–10 before unassisted use and 11–12 before multiple branches. Keep cloud trials deferred. Explain [what leaves the machine](../packages/hypher-cli/WHAT-LEAVES.md) and leave optional hosted AI processing off unless explicitly accepted.

- Record the commit, package version and artifact digest, agent version, server revision and actual project ledger mode. A merged fix does not upgrade an installed CLI. Follow [RELEASING.md](../packages/hypher-cli/RELEASING.md) for publication.
- Install the exact candidate in an isolated environment. Verify browser approval, repository linking, `hypher doctor`, hook trust, resume, save and uninstall. Test supported older clients against the new server. For real work use a verified fixed client. Confirm privacy across normal, queued and failed requests before proceeding.
- The founder runs the [two-session test](PRODUCT.md#two-session-test) on a demo repo with the intended service. Record assistance, first action, outcome and any mismatch. If an affected path fails, keep it out of the trial. A rehearsal against a stub does not qualify as a live test.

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
