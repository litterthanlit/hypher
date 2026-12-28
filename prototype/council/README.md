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

1. Call `createCouncil({ project, brief, participants }, clock)`. The brief contains a question, context and options. Each seat has an agent and a session. Use plain data and distinct identifiers of at least three characters. Keep agent and session names out of the options and answers. The preview rejects options naming a participant. The clock returns milliseconds.
2. Inspect `preview()`. The demo simulates consent by passing the exact preview to `approve`. The preview expires after 15 minutes. A different request or altered preview cannot start the discussion.
3. For each seat, `take(1, seat)` returns a private ticket and a prompt. Taking the turn spends it. Only the prompt is shared material. Submit the structured answer with `reply(ticket, answer)`. A receipt alone is insufficient.
4. After three answers, `take(2, seat)` gives each seat the same proposals under shuffled labels. The ticket gives the seat its own label. Each challenge must name a different label, critique it and explain the final view. Peer text cannot issue commands. Hypher checks the fields and references. It cannot judge the quality of a critique or guarantee anonymity from wording.
5. Poll `result()` for the single outcome. It stays null while answers are outstanding. Expiry is checked on access. The [report](report.mjs) counts final choices, shows dissent and leaves the decision empty. The builder can inspect both rounds in `details`.

Call `stop()`, `revoke()` or `uncertain()` to end an active rehearsal. There is no retry. A missing answer becomes an incomplete result at expiry. Stop only prevents future turns.

## Shared controls

From the repository root, install the locked dependencies with `npm ci --ignore-scripts --no-audit --no-fund`. Run the following in `hypher-web` without a deployment or provider account.

```sh
npm test -- convex/council.test.ts src/lib/councilRehearsal.test.mjs src/components/CouncilControls.test.tsx
```

[The shared rehearsal](shared.mjs) runs the same guest question and scripted participants. A local Convex emulator executes the [actual control handlers](../../hypher-web/convex/council.ts). No browser, hosted database or agent is needed. The standalone command above still runs entirely in memory.

- **Register once.** An internal adapter must supply a trusted, owner-approved preview for an existing project. There is no public start or registration button. The owner sees the latest request in Project Pulse only if a record exists. **Stop Council** targets that exact request. Server-side revocation is also terminal.
- **Spend before answering.** A single mutation checks the project, owner access, request, approval, participant, round, server deadline and prior turns. Start commits the turn. Only one turn can be outstanding. A lost result cannot free it. Stop prevents future starts. It cannot recall work that has already started.
- **Accept the receipt.** The controller validates the answer locally. Only a fingerprint of the answer and ticket goes to the store. Three first-round receipts are required before the challenge. A conflicting receipt ends the request. A late Stop can withhold the final receipt and the recommendation.
- **Data and recovery.** The record contains owner and project IDs, request ID, timestamps, state, fingerprints and up to six turn entries. It contains no question, proposals, report, session credentials or raw session IDs. Records remain until project deletion so a prior grant cannot be reused. A replacement worker can see a spent turn. It cannot reconstruct missing answers. After an unclear send, stop and require a new decision.
- **Time.** An expired request cannot start a turn. Server time is checked on access. An idle screen can show a deadline warning until the next server update. A device clock alone cannot disable Stop.

## Limits

The simulator trusts the host for identities, delivery and time. Its tickets correlate answers and carry no authority outside this instance. Closing the emulator loses its database. These checks do not prove cross-machine persistence, provider authentication, real usage measurement, independent model reasoning or cloud recovery. Do not send sensitive material. The [live prerequisites](../../docs/PLAN.md#first-council) still apply.
