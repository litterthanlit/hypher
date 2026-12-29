# Council rehearsal

Try the [first Council question](../../docs/PLAN.md#first-council) with scripted Astra, Opus and Neon replies. This is a local simulation. It launches no agents, uses no accounts and sends nothing. From the repository root with Node 22 run

```sh
node prototype/council/rehearse.mjs
```

- Add `--details` to see each proposal and objection.
- Add `--split` to see three different final choices and no recommendation.
- Add `--stop` to end the discussion after the first three turns.
- Run `node --test prototype/council/*.test.mjs` for the controller, report and command tests.

## How it works

The [example](example.mjs) supplies the content. The [controller](council.mjs) handles one question in memory. An offline caller can use another synthetic brief with three options and three distinct participants.

1. Call `createCouncil({ project, brief, participants }, clock)`. The brief contains a question, context and options. Each seat has an agent and a session. Use plain data and distinct identifiers of at least three characters. Keep agent and session names out of the question, context, options and answers. The clock returns milliseconds.
2. Inspect `preview()`. The demo simulates consent by passing the exact preview to `approve`. The preview expires after 15 minutes. A different request or altered preview cannot start the discussion.
3. For each seat, `take(1, seat)` returns a private ticket and a prompt. Taking the turn spends it. Only the prompt is shared material. Submit the structured answer with `reply(ticket, answer)`. A receipt alone is insufficient.
4. After three answers, `take(2, seat)` gives each seat the same proposals under shuffled labels. The ticket gives the seat its own label. Each challenge must name a different label, critique it and explain the final view. Peer text cannot issue commands. Hypher checks the fields and references. It cannot judge the quality of a critique or guarantee anonymity from wording.
5. Poll `result()` for the single outcome. It stays null while answers are outstanding. Expiry is checked on access. The [report](report.mjs) counts final choices, shows dissent and leaves the decision empty. The builder can inspect both rounds in `details`.

Call `stop()`, `revoke()` or `uncertain()` to end an active rehearsal. There is no retry. A missing answer becomes an incomplete result at expiry. Stop only prevents future turns.

## Shared controls

From the repository root, install the locked dependencies with `npm ci --ignore-scripts --no-audit --no-fund`. Run the following in `hypher-web` without a deployment or provider account.

```sh
npm test -- convex/council.test.ts convex/councilPractice.test.ts src/lib/councilRehearsal.test.mjs src/components/CouncilControls.test.tsx
```

[The shared rehearsal](shared.mjs) runs the same guest question and scripted participants. A local Convex emulator executes the [actual control handlers](../../hypher-web/convex/council.ts). No browser, hosted database or agent is needed. The standalone command above still runs entirely in memory.

- **Register once.** The [consent rehearsal](#private-consent-rehearsal) checks the exact owner-approved preview for an existing project. The lower-level worker tests seed their controls directly. Only the fixed Stop rehearsal below has a start button. It grants no discussion permission. The owner sees the latest request in Project Pulse only if a record exists. **Stop Council** targets that exact request. Server-side revocation is also terminal.
- **Spend once.** The worker generates a fresh private attempt ID before asking to start. One transaction checks ownership, access, the request, approval, participant, round, remaining time and prior turns. Only the winner receives a permit. A lost permit stays spent. No retry or replacement can reclaim that turn.
- **Check again before sending.** The scripted worker checks the same attempt against the server and checks elapsed time locally. The permit lasts five seconds including time waiting for the server. A slow or lost confirmation ends the attempt. Stop blocks later turns, but a pause after the last check can still let one already authorized request go out. This simulation has no external transport or charges.
- **Bound the wait.** A discussion turn requires two minutes left. If the answer is missing at two minutes, server reads and a scheduled check mark the outcome uncertain, or expired at the overall deadline. The worker also bounds its waits for store calls. A timeout never frees the turn. The separate phone rehearsal below keeps its own timing and four-job limit.
- **Accept the receipt.** The controller validates the answer locally. Only the winning attempt may record its fingerprint and reported usage in millionths of a US dollar (zero for scripted answers). Keep the first usage amount even if the answer arrives after Stop, revocation or expiry. Late answers cannot count toward a recommendation. A conflicting receipt closes an active discussion. Three first-round receipts are required before the challenge.
- **Data and recovery.** The control record holds owner, project, request and attempt IDs, timestamps, state, fingerprints and usage for up to six turns. It contains no question, proposals, report, session credentials or raw session IDs. Only the worker handling the attempt should know its ID. Owner status omits attempt IDs and usage. Records remain until project deletion. A replacement worker cannot reconstruct missing answers.
- **Trust boundary.** These are internal calls by a trusted adapter. Matching an attempt does not authenticate a remote worker, prove a provider sent the answer or verify a bill. Separate worker authentication, spending controls and real cross-machine recovery remain unproven.

## Private consent rehearsal

Run these checks in `hypher-web` with the locked dependencies installed.

```sh
npm test -- convex/councilConsent.test.ts src/lib/councilConsent.test.mjs
```

[The rehearsal](../../hypher-web/src/lib/councilConsent.test.mjs) uses a signed-in synthetic owner, three scripted participants and the local controller. No public discussion start or live worker is connected. The phone rehearsal uses its own consent and control record. A selected practice project cannot start a discussion.

1. **Preview.** The internal `council.preview` mutation takes the project and a brief with a question, context and three choices. The [server](../../hypher-web/convex/lib/councilConsent.ts) sets the participants, sessions, exact tasks, sharing, read-only scope, retention, zero spending limit, Stop disclosure and deadline. It stores one pending fingerprint with owner, project, request and expiry. No text goes into the tables. The controller checks for common secret patterns and direct identifiers. This cannot guarantee anonymity. Use synthetic text only.
2. **Confirm.** Show the returned card to the owner. Any edit requires a new preview. Only after explicit confirmation return the full card with `consent: "council-discussion-v1"` to the internal `council.approve` mutation. It reconstructs the card and compares every field. One transaction consumes the current preview and registers the exact grant. The 15 minutes start at preview. Less than two minutes remaining blocks approval. A lost confirmation calls for a status check, never another start. Stop or revoke can also withdraw a pending request.
3. **Keep the grant private.** Only the trusted rehearsal adapter receives the grant. Keep worker attempts, seat fingerprints and session identifiers out of the interface. In the first round share only the approved brief and task. In the second round add the same three proposals under shuffled labels. Keep names and private tickets out of both prompts.
4. **Separate evidence.** The signed-in owner fixture records a simulated observation with `council.observeSimulation`. The winning worker must return the matching receipt. Without the observation the receipt fails and the next turn is blocked. The owner-only `council.evidence` query separates authorized turns, simulated replies and matched receipts. Provider delivery and verification stay unknown. Only the local controller with all six validated replies and shared confirmation can supply the scripted report. No decision is saved.

The worker and observer in this check run in one test process. A dishonest observer could also fabricate a digest. The [recovery harness](#worker-recovery) deliberately seeds lower-level controls without previews to retain its original negative control. Those fixtures cannot register a discussion through a deployed function. Neither rehearsal establishes provider identity, billing or cross-machine recovery.

## Worker recovery

After the locked install above, run the [process tests](../../hypher-web/src/lib/councilRecovery.test.mjs) from the repository root on Linux or macOS with Node 24.

```sh
npm --prefix hypher-web test -- src/lib/councilRecovery.test.mjs
```

Each case creates a new synthetic grant and an in-memory Convex database. The test process forwards calls to the same Council handlers and keeps the local discussion. Separate [worker processes](recovery/worker.mjs) generate their own attempts, use the [shared permission checks](shared.mjs) and send HTTP requests over a private Unix socket.

A separate [receiver](recovery/receiver.mjs) counts complete requests before replying, dropping the response or holding it. Each request carries only the request ID, round, seat fingerprint and a hash of the private attempt ID. The receiver has no store access and never deduplicates. No account, external network or model is involved.

The emulator serializes mutations. The two race cases put each worker first in turn. Both require one matching request. The duplicate-send control must produce two receiver entries for one recorded turn and trip the same check.

The tests use `SIGKILL` for crashes. A replacement has to request a new start. The grant survives worker death while the emulator stays up. For freezes the parent confirms suspension with `ps`, writes the pending reply to the worker while it is stopped and checks the receiver before `SIGCONT`. Only the wall clock is synthetic. The worker's monotonic clock and store-call timeout still run in real time. A five-second stall can therefore cause a permission or timeout failure.

The branch exclusions in [Vercel configuration](../../hypher-web/vercel.json) prevent previews during offline development. Remove each entry when its branch is retired.

See the [observations and limits](../../docs/EVIDENCE.md#worker-recovery-on-one-machine), including a request that leaves **after** Stop. These tests run with the web suite and are separate from the phone rehearsal.

## Phone Stop rehearsal

**Prepared only.** This exercises shared controls with fixed guest-access receipts. It makes no model calls, sends no messages and starts no real discussion. Merging alone schedules nothing. A separate approval must cover one existing, non-sensitive project, the signed-in admin who owns it, the hosted deployment, the limits and the retention below.

### Setup after approval

1. Confirm the web app and its Convex deployment both contain this version. The web preview alone skips backend deployment. Use the existing sign-in. No new key, computer left running or GitHub Action is required.
2. Select an existing admin-owned practice project with no previous Council records. Set only the hosted Convex variable `COUNCIL_REHEARSAL_PROJECT_ID` to that project's exact Convex object ID. Leave it unset outside the approved rehearsal. Do not change admin membership or use a real customer project.
3. Allow one run in this project. A start commits a maximum 15-minute window, four scheduled mutations and up to two simulated first-round turns. No polling loop, retry or paid model usage. Ordinary hosting usage applies. Keep the existing hosting limits and do not enable overages.

### On the phone

1. Shut the Mac down completely. On your phone sign in to Hypher and open the approved project under **Projects**. Find **Rehearse Stop once for this project** under **Pulse**. If it is missing, check setup. Do not switch to a different project.
2. Read the limits and tap **Start rehearsal** once. If confirmation is lost, reopen the same project to check status. Do not start again.
3. When you see **Tap Stop now** and one answer, tap **Stop rehearsal**. You have two minutes from the server opening this window. A Stop is safe at any time, including before the prompt. An early Stop leaves the check inconclusive. Retry only an unconfirmed Stop for the same request.
4. Wait for the displayed check time. Reopen the same project after the check to read the saved result. A stopped label alone proves only that the request ended. Look for **Stop blocked the second simulated turn** with one turn and one answer. A missed window allows the second scripted turn, then ends automatically. A late Stop, access change, missing confirmation or unexpected counts cannot establish a pass.
5. Record the observed counts, outcome and whether the Mac was off separately. Remove the deployment variable. To abandon early, press Stop first and remove the variable. Queued checks may still wake up and read state. A removal alone cannot recall work or prove a successful Stop. A fresh attempt requires new approval.

### What the result means

Two independently scheduled transactions compete to start the same turn. The second contender and a later scheduled invocation must both find it already spent. The latter records a fixed receipt for the original turn and confirms that the answered turn still cannot be spent twice. It then schedules a check of the next eligible turn. Only a confirmed refusal after a timely owner Stop counts. The check uses the same turn rules as regular Council, but practice records cannot authorize regular workers.

The control row retains owner, project and request IDs, timestamps, participant and receipt fingerprints, the winning job label, progress and result until project deletion. Scheduled arguments contain the row ID and step name. Platform job history may have separate retention. Removing the variable leaves the record intact. Deleting a project removes its other data too.

The restart is simulated. Even a successful hosted run would not establish a physical machine boundary, recovery after a real process crash, agent identity, message delivery or quality of advice. Keep the [full cloud gate](../../docs/PLAN.md#first-council) open.

## Limits

The simulator trusts the host for identities, delivery and time. Its tickets correlate answers and carry no authority outside this instance. Closing the emulator loses its database. These checks do not prove cross-machine persistence, provider authentication, real usage measurement, independent model reasoning or cloud recovery. Do not send sensitive material. The [live prerequisites](../../docs/PLAN.md#first-council) still apply.
