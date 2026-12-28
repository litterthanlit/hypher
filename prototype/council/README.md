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

## Limits

The simulator trusts the host for identities, delivery and time. Its tickets correlate answers and carry no authority outside this instance. Closing the process loses all state. No storage, provider authentication, real usage measurement, independent model reasoning or cloud recovery is demonstrated. Do not send sensitive material. The [live prerequisites](../../docs/PLAN.md#first-council) still apply.
