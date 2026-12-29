# Evidence and parked work

Results from past trials, the runs that support public claims, and the paused continuity work. **Nothing here assigns work or authorizes a live action.** Use [PRODUCT.md](PRODUCT.md) for direction and [PLAN.md → Active sequence](PLAN.md#active-sequence) for the next task.

## Council rehearsal

**Offline simulation.** Run [the guest-access example](../prototype/council/README.md) with `node prototype/council/rehearse.mjs`. Three scripted participants give different first answers. In the challenge round, the simulated Opus switches from workspace access to project-only access after the concern about private project names. The simulated Neon still favors a bundle because a contract may end across several projects at once. The result is a 2–1 recommendation with no decision recorded. The suggested access checks were not run.

The split example leaves all three choices open. Stop after the first round ends the request at three turns. The [controller tests](../prototype/council/council.test.mjs) cover missing and conflicting answers, duplicate events, wrong sessions, changed approvals, expiry and revocation in one process. The host supplies the roster and clock. No live agent, authenticated handoff, durable state, cross-device Stop or Mac-off Council was tested. Scripted answers cannot establish whether a discussion improves on one agent's advice.

### Shared Council controls

**Offline only.** The [shared rehearsal](../prototype/council/README.md#shared-controls) used the same six scripted turns with the Convex handlers in a local emulator. The complete run returned the same recommendation and dissent. Two clients requested the same turn and only one succeeded. A worker thread was terminated after its start committed but before it received confirmation. A fresh thread could not take that turn again.

A second signed-in test client stopped the rehearsal after three or five answers. No later turn started. Stop before the sixth receipt prevented the local recommendation from being released. Another project owner could neither read nor stop the request. Project deletion removed the control records in a separate cleanup test.

The emulator serializes mutations. The workers shared one local database that stayed up. This does not establish real cross-machine contention, database durability, phone access, live identity, real agent delivery or recovery of discussion text. The Stop control was checked through server-rendered markup and handler tests only. No live trial is authorized.

### Worker recovery on one machine

**Offline, December 29, 2026.** The [recovery harness](../prototype/council/README.md#worker-recovery) exercised the shared Council controls from [PR #251](https://github.com/litterthanlit/hypher/pull/251) at `dfd3bf5` on Linux with Node 24.22.3. The revised tests below ran on macOS with Node 22.22.3. Counts below are complete HTTP requests observed by the receiver. All participants and usage amounts were synthetic.

| Scenario | Expected | Observed | Remaining uncertainty |
|---|---|---|---|
| 1. Two workers, one turn | One permit and one send | Both entry orders yielded one start, one matching request and one answer | The emulator serializes mutations |
| 2. Crash before permission arrives | A committed start stays spent | 0 sends at death. Replacement sent once if no start committed, 0 times if only the permit was lost | A missing acknowledgement alone cannot distinguish the two |
| 3. Crash after permission, before send | Keep the turn spent | 0 sends, restart refused, stored uncertainty at 120 s | No recovery of the lost work |
| 4. Crash after acceptance | No replay | 1 send, no answer, restart refused, stored uncertainty at 120 s | Actual usage unknown |
| 5. Receiver drops response | No automatic retry | 1 send, connection reset, uncertain | Acceptance alone supplies no answer |
| 6. Stop while frozen before recheck | Block dispatch | Permit queued during suspension. Recheck refused on resume, 0 sends | Depends on reaching the check |
| 7. Restart after Stop or revocation | Block the next eligible turn | 1 earlier send, 0 more for either action | Explicit owner controls only |
| 8. Five-second permit expires | Refuse at the deadline | 0 sends for a denied check or a delayed positive check | Shared synthetic wall clock |
| 9. Wrong worker, attempt, request or session | Reject misattributed replies | Loser, wrong attempt, request, seat and round added no answer or usage. Wrong session ended incomplete | The internal adapter must protect the winning claim |
| 10. Replay or conflict | Count once, halt on conflict | 1 send and 1 answer. Conflicting answer or usage kept the original and ended uncertain | Only reported amounts are known |
| 11. Shared state unavailable | Fail closed | 0 sends on lost start or recheck, 1 on lost receipt, no replay. Unreadable status withheld the report | Worker connection loss, no database crash |
| 12. Sixth answer after Stop | Retain usage without resuming | 6 sends, 5 answers, 42 synthetic microdollars recorded once for the late reply. Still stopped, no recommendation. Uninterrupted control returned a 6-answer report | No real billing or advice quality tested |
| Pause after the last check | Expose the gap | 0 requests with the worker suspended and the message released. 1 on resume after Stop, revocation or permit expiry in each case | Stop cannot recall a send past the check |
| Deliberate duplicate | Detector must fail | 2 requests for 1 recorded turn triggered the duplicate assertion | No receiver-side deduplication |

**What holds locally.** A committed start spends that seat and round even if its permit is lost. Cooperative workers request a new start on restart and do not replay uncertain sends. A matching attempt can still report usage after Stop. The report requires all six local answers and shared confirmation for that request.

**What remains open.** The final check and an external send cannot commit together. Stop or revocation prevents later permission, but an already checked worker may still send. In the expiry case the reply still counted inside the separate two-minute answer window. The permission query can return true more than once. In a separate control a new process deliberately given the winning claim recorded an internal receipt with **zero** receiver requests. Attempt matching cannot authenticate a worker or prove delivery. A strict bound on external effects needs cooperation at the receiving end.

**Smallest hosted check to approve separately.** With the Mac off, use two identified workers on different hosts, shared durable state, a phone and an independent scripted receiver. Race one synthetic turn, kill the winner after acceptance, restart on the other host and require one request through timeout. On a fresh grant, hold an accepted response, press Stop from the phone, release it and verify usage once with no recommendation. Restart and try the same turn and the next one. On another grant, revoke before the final check and resume. Require zero further requests after each refusal, including on loss of the store connection. Keep agents and paid calls out of this check. The [live prerequisites](PLAN.md#first-council) still apply.

### Owner consent and privacy

**Offline only.** In the [consent rehearsal](../prototype/council/README.md#private-consent-rehearsal) two clients submitted the same preview. One approval succeeded. A stale card, a changed disclosure, a different owner or participant session and a shifted deadline could not grant a turn. The six scripted replies matched six owner-side observations. Only the in-memory controller produced a recommendation. No decision was saved.

The earlier worker-only receipt control still reproduces on a low-level fixture. For a preview-bound discussion, the same winning claim without an owner observation left one authorized turn, zero matched replies and an uncertain outcome. Stop after the last check left a possible outstanding send. The late receipt recorded synthetic usage without accepting the reply. The two sides of the observation are simulated in one process. This cannot prove delivery to an external provider or recall a request.

### Phone Stop rehearsal

**Offline only.** The [scheduled rehearsal tests](../hypher-web/convex/councilPractice.test.ts) used fake time and an in-memory Convex database. Two scheduled contenders spent one turn. A later invocation could not repeat it. A second client stopped during the two-minute window. The delayed check refused the next turn. Without Stop the second simulated turn started. An early Stop, changed receipt, revoked permission or expired request could not earn a successful result.

The [phone instructions](../prototype/council/README.md#phone-stop-rehearsal) describe a future run. No deployment, device, model, physical crash or simultaneous execution on separate machines was tested. The emulator serializes mutations. The controls were checked through rendered markup and handlers only.

## Cloud review replay

**Offline · December 25, 2026.** Run `node --test prototype/pr-review/cloud-replay.test.mjs` to see the three summaries. The [fixture](../prototype/pr-review/cloud-replay.test.mjs) models [#221](PLAN.md#cloud-baseline) with synthetic identities, commits and evidence references. It never contacts GitHub or a model.

| What the reviewer established on the new commit | Independent result |
|---|---|
| General praise, passing CI, an author claim and resolved threads, without a recorded request | 0 of 2. Both unclear. One proposed recheck. |
| Only the balance check passed | 1 of 2. Cancellation stays unclear unless the reviewer reports that it still fails. |
| Separate checks confirmed the balance and cancellation fixes | 2 of 2. Only those original findings were checked. |

The [replay](../prototype/pr-review/cloud-replay.mjs) takes an approved brief, observations for one review and the current PR and permission state. A clean result requires a completed report from the assigned reviewer for that review and original commit. An empty list alone proves nothing.

Reordering or repeating the batch gives the same report. A changed head or base, an uncertain reviewer, conflicting evidence, expiry, any revocation or an unknown event blocks clearance and further proposals. So does evidence from another review, on either commit. Earlier uncontested checks stay in history. If two approved fixes compete, each keeps its own checks. An unauthorized or out-of-scope revision never enters history. The replay scans identifiers and evidence references for the same secret patterns as review text.

Claims never count as proof, even when the reviewer posted them. The replay compares IDs across the whole batch. A safe integer and its decimal text identify the same record. An original finding, verdict, reply or clean report cannot borrow a comment from another actor, review, repository, PR, branch or commit. An edited comment needs a matching snapshot and version. A reply to an edited request must identify that request version. Disputed evidence stays out of the verified count. Unrelated checks and a valid request and reply stay in history.

A reviewer citing CI must identify a check that ran for that finding on the exact revision. A pass can support “fixed” and a failure can support “still open.” A job needs a matching parent run if it names one. A missing, conflicting or stale parent leaves the job unconfirmed. A passing job cannot prove a fix if its parent failed.

The replay compares results within each run or job. Mixing numbered and unnumbered results leaves their order unknown. If any current test for a finding failed, a reviewer cannot mark it fixed by citing a different pass or a comment. A later result for the same check can supersede an earlier one when the order is clear. Failures for other findings stay visible in CI without erasing independent evidence. Passing CI alone verifies no finding.

The test supplies the identities, scope decision and structured verdicts. It cannot authenticate an actor, interpret a real comment, run the gift card checks, deliver a request or prove a release. The last two rows are controls. Neither is evidence about the real fix on #221.

### Offline gift card checks

From a trusted checkout on Node 22.13+ run `node prototype/pr-review/gift-card.mjs` for synthetic examples. Append `--saved <original.mjs> <fixed.mjs>` to check the exact archived practice files locally. Neither mode fetches code. The [runner](../prototype/pr-review/gift-card.mjs) checks the source and test fingerprints before executing each version in a fresh process without inherited credentials, filesystem grants or child process access. Only the pinned, dependency-free samples are supported. Node permissions alone cannot isolate arbitrary PR code.

| Independent check | Saved original `6beb2ea` | Saved fix `092aa26` |
|---|---|---|
| F1 · A $10 card on a $15 order leaves zero balance and $5 due | Failed | Passed |
| F2 · A cancelled card is rejected | Failed | Passed |

The [report](../prototype/pr-review/gift-card/report.mjs) feeds separate check records for each finding and revision into the replay. With modeled permission, identities and a generic reply, the result was **2 of 2 independently tested, 0 of 2 confirmed by the reviewer**. The recheck was spent. This shows two specific behaviors offline. It says nothing about a live cloud run or the rest of the PR.

### Isolated gift card rehearsal

**Local Docker only.** With the exact image from the [workflow](../.github/workflows/gift-card.yml) cached, run `node --test prototype/pr-review/gift-card/rehearse.test.mjs` from trusted code. This uses local Git pull refs and no image downloads. The ordinary prototype suite checks the contract without starting Docker.

- Both synthetic cases and both saved cases failed on the original and passed on the fix. A partial fix passed only F1. A printed passing grade, extra output and a crash earned no credit. The container probe confirmed an empty environment, non-root execution, denied file reads and writes, and no external network route.
- Each purchase runs in a new restricted container. Only the candidate module and one input go in. The host checks returned amounts or rejection against [trusted tests](../prototype/pr-review/gift-card/checks.mjs). No candidate text enters the summary. A program could still special-case known inputs. These checks cover only these examples.

**Manual workflow.** The public repository must allow checkout with no granted token permissions. The host fetches the image and numbered pull ref. The original must directly follow the dispatch commit on main, and the repair must be its single child at the fetched PR head. Both revisions must change `practice/trial-card.mjs` (regular file, at most 4096 bytes). Only `practice/trial-card.test.mjs` may also change. The runner ignores those tests.

The Actions summary identifies the run, PR and revisions at fetch time. Only two failed-then-passed checks make the job green. Reviewer confirmation stays at zero. No agent, sender, artifact upload or PR write is involved. The summary and normal job metadata remain in GitHub's run history until deletion or expiry. This test-only workflow does not implement the approval, stop or budget controls for an agent trial.

### Hosted gift card checks

**GitHub evidence · December 27, 2026 UTC.** Three separate manual dispatches ran on GitHub's Ubuntu 24.04 runners. Each was attempt 1, using [trusted main](https://github.com/litterthanlit/hypher/commit/a8ff4db7687b07f4cd997f7b864c0fb102c79eb4) and the [same original](https://github.com/litterthanlit/hypher/commit/19fb6932bb4056a7d3fadddd1cb524c94ec78f6a). No agent review or repair ran through this workflow.

| Draft | Update | Run (created to last updated) | Observed |
|---|---|---|---|
| [#236](https://github.com/litterthanlit/hypher/pull/236) | [5cddecd](https://github.com/litterthanlit/hypher/commit/5cddecdb0030c432529072dda396ad9934d4534e) | [10:49:42–10:49:57](https://github.com/litterthanlit/hypher/actions/runs/52097345861) | Grading passed |
| #236 again | Same update | [10:50:02–10:50:15](https://github.com/litterthanlit/hypher/actions/runs/52097380849) | Grading passed |
| [#237](https://github.com/litterthanlit/hypher/pull/237) | [1d2c28c](https://github.com/litterthanlit/hypher/commit/1d2c28cd466a1a62021cc81fe9fd1e8291b88470) | [10:50:34–10:50:49](https://github.com/litterthanlit/hypher/actions/runs/52097442586) | Setup passed, grading failed |

**Interpretation.** The [grader at that revision](https://github.com/litterthanlit/hypher/blob/a8ff4db7687b07f4cd997f7b864c0fb102c79eb4/prototype/pr-review/gift-card/dispatch.mjs) required both cases to fail on the original and pass on the update for a green result. The retrieved logs lacked the per-case summary. Local rehearsal of #237 showed F1 fixed and F2 still accepting cancelled cards. This fits the hosted failure, but its exact breakdown remains unconfirmed.

**Mac status for #236 and #237.** The founder reported starting the runs from a phone. Local records showed the display back on at 10:48:11 UTC, before the first dispatch, and power management activity during testing. The cause is unknown. These three runs do not establish that the Mac was off.

### Reading future results offline

The [trusted dispatch](../prototype/pr-review/gift-card/dispatch.mjs) now writes one `HYPHER_GIFT_V1` line to the grade job log after writing the human summary. It contains the run and PR numbers, three commit IDs and the original and updated outcomes for F1 and F2. It contains no submitted program output. Refusals emit no result. This format was absent from all three runs above.

Use [readGiftResult](../prototype/pr-review/gift-card/result.mjs) with independent pins `{ runId, pr, base, original, fix }` and trusted GitHub REST data `{ run, job, log }` from that grade job. Use the raw job log, without added CLI prefixes. The reader checks the manual workflow on main, first attempt, completed job, matching revisions and consistent conclusion. It recomputes the report with zero reviewer events. Missing, ambiguous or inconsistent evidence returns `null` (unknown). The caller must authenticate the source, never accept records supplied by the PR, and recheck the current head before acting. The reader fetches nothing and grants no authority.

**Local controls.** [Docker tests](../prototype/pr-review/gift-card/rehearse.test.mjs) read back complete and partial repairs and a forged grade using simulated GitHub metadata. The [reader tests](../prototype/pr-review/gift-result.test.mjs) also cover timestamped log lines.

### Partial repair with the Mac off

**GitHub evidence · December 27, 2026 UTC.** [Draft #240](https://github.com/litterthanlit/hypher/pull/240) used two consecutive commits directly after [trusted main](https://github.com/litterthanlit/hypher/commit/262cf19fb91924381388b99e8bc9d1f50f8370d1). GitHub ran the [manual workflow](https://github.com/litterthanlit/hypher/actions/runs/52169359513) on Ubuntu 24.04 from 20:48:30 to 20:48:43, attempt 1. The [grade job](https://github.com/litterthanlit/hypher/actions/runs/52169359513/job/161320579410) failed as expected.

**Offline readback.** Using the pinned commits, GitHub metadata and original job log, `readGiftResult` reported **1 of 2 cases went from failing to passing, 0 of 2 confirmed by a reviewer**.

| Independent check | [Original](https://github.com/litterthanlit/hypher/commit/5635b200ad55e293c78dbb274c85bb9c24047dc7) | [Update](https://github.com/litterthanlit/hypher/commit/379702f8f27776251cb67fd5e218d997daee8863) |
|---|---|---|
| F1 · A $10 card on a $15 order leaves zero balance and $5 due | Failed | Passed |
| F2 · A cancelled card is rejected | Failed | Failed |

The reader rejected a different PR, a different update commit, a duplicate log and a substituted green conclusion. No agent review ran or was authorized by this check.

**Mac status for #240.** The founder reported starting the test from a phone. Local records put shutdown at 20:47 UTC and the next boot at 20:49:49 UTC. The entire hosted run fell between them.

### Read-only comparison

**Private check · [#221](PLAN.md#cloud-baseline).** The request covered spending up to the available balance in whole cents, reporting the remainder and refusing expired or cancelled cards. The fix `092aa26` directly followed `6beb2ea` and changed only the two practice files. [CI passed](https://github.com/litterthanlit/hypher/actions/runs/51674354465) without running those tests.

**Founder feedback · Guided retrospective.** The founder said they would have merged based on GitHub alone. The warning that neither fix had independent proof on GitHub would have made them reconsider. They wanted Hypher to get that proof automatically within approved limits and said the report would increase their confidence. This walkthrough captured one founder’s preference. It did not independently verify records or agent identities, establish demand from other builders or authorize a live trial.

- **GitHub alone.** The owner account [asked for a recheck](https://github.com/litterthanlit/hypher/pull/221#issuecomment-8047548268) on the fix. The [reviewer answered](https://github.com/litterthanlit/hypher/pull/221#issuecomment-8047578411) without an individual verdict on either problem. The owner account also reported the fixes. A different account authored the commits. Their relationship and the underlying session remain unconfirmed.
- **Offline replay.** An agent mapped the GitHub records and linked that request and response by hand. With no historical Hypher approval the replay stopped. With an assignment modeled only for comparison, it proposed one recheck before the request and none while pending or after the reply. Both fixes stayed unclear. Mapping both claims to the fix left both unattributed. Linking the commenting account in a separate control credited two claims and zero checks.
- **Independent local tests.** Both new tests failed on the original code. All four passed on the fix. Separate checks passed for 70 balance and order pairs, three cancelled-card cases and an expired card. The local reviewer control credited only the findings with supplied results, first one and then both. This covers the two original defects only.
- **GitHub's original pins.** GitHub still attaches the balance reply to `6beb2ea`, although it describes the fix. Using those pins leaves only the cancellation claim on `092aa26` and still verifies zero fixes. A modeled verdict citing the earlier balance reply blocks verification.
- **Old test run control.** The [first CI run](https://github.com/litterthanlit/hypher/actions/runs/51674090885) was cancelled. A modeled verdict on the fix citing that run counted as one verified fix at `014d5b0`. It now blocks with zero. The actual reviewer did not cite it.
- **Current test run control.** On the saved inputs, a modeled verdict citing the passing CI run on the fix counted as one verified fix at `54caa0c`. That run skipped the gift card tests. The replay now blocks the citation. Adding simulated evidence that the balance check ran and passed credits only the balance finding. The actual GitHub reply still verifies neither finding.
- **Combined comment control.** The actual claims and request were separate. Giving them one ID and explicitly authorizing the same account for both roles produced one pending request. A generic reply verified zero fixes. Adding separate evidence for the balance verified only that finding.

Run `node --test prototype/pr-review/cloud*.test.mjs` for the synthetic controls. Only the implementer may supply the fix and only the assigned reviewer may verify it. A trusted `recheck-requested` record requires an explicit `requester`. The reviewer's `recheck-answered` record needs its own ID and a link to that request on the same review and fix. Ordinary comments supply neither record.

Keep one ID when a comment both claims fixes and requests a recheck. The requester must be the implementer or the explicitly linked `claimActor`. Every claim under that ID must name an original finding. All records of the comment must agree on the speaker, review and revision. The ID can never serve as the reviewer's answer or evidence.

Missing or unreadable claim and CI IDs block the replay on either revision. Comments with unreadable IDs and edits without IDs also block it. Plain chatter without a reference supplies no evidence. The future GitHub adapter must supply a complete batch with stable IDs, exact comment versions and per-finding test results. The replay cannot authenticate those inputs or detect omitted records. Live collection, account linking and dispatch were not tested.

## Local pilot evidence

The numbered headings below preserve earlier links. They describe the [previous local plan](https://github.com/litterthanlit/hypher/blob/7f08ef6124949b7826f022102a156fa8ccc46c01/docs/PLAN.md#active-sequence) and its private trials. Use the [active sequence](PLAN.md#active-sequence) for work. The Mac restart and final delivery test with Neon is still unproven and parked. Never replay a past authorization.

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

1. Use a non-sensitive GitHub demo repo first. Sign into Claude Code or Codex CLI as usual. No model API key is needed. Use the [verified CLI candidate](#installed-candidate). Run `hypher init`, approve in the browser and select the project. Open a new terminal. If already connected but unlinked, run `hypher link`. Run `hypher doctor` and review `/hooks` in Codex.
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
