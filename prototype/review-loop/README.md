# Step 1 · Does the right agent answer?

This experiment handles one synthetic request, one answer and one receipt on an awake Mac. It has no install hooks, listener, PR access or automatic writes. See [the assignment](../../docs/EVIDENCE.md#1-prove-the-connection).

## Run offline

From the repository root with Node 22, run either command. No packages, logins or network are needed.

```sh
node prototype/review-loop/demo.mjs
node --test prototype/review-loop/*.test.mjs
```

The demo simulates two implementers with the same display name. Only the assigned session can request or acknowledge a check. An offline peer leaves a visible waiting state until expiry or disconnect.

The [loop](loop.mjs) accepts a source supplied by a trusted local adapter and a line of data. It binds the actual endpoint objects and their original project, app and session. A copied object has no authority. The request ID correlates the three lines. It cannot authenticate anyone. Never construct the source from a message or accept caller-selected session IDs.

| From                 | Accepted line        | Effect                                 |
| -------------------- | -------------------- | -------------------------------------- |
| Assigned implementer | `CHECK <id>`         | Wake the assigned reviewer once.       |
| Assigned reviewer    | `ANSWER <id> <code>` | Return the result to that implementer. |
| Original implementer | `ACK <id> <code>`    | Mark the exchange complete.            |

An ID has 16 lowercase hex characters and the code has eight. Unmatched, malformed and repeated lines yield no action. The loop retains state in memory only. Disconnection stops further routing. It cannot recall an already submitted turn or recover across a process crash.

## Optional live Codex control

Run only with approval to consume **four signed-in Codex turns**. It uses the visible default CLI model, two new read-only threads, empty temporary directories and synthetic text. No existing chat, model API key, Antigravity session, settings change or public callback is involved.

```sh
node prototype/review-loop/control.mjs --codex-control
```

The [control](control.mjs) uses the [existing Hypher helper](../neon-ping/wake.mjs) over private [Codex App Server](https://developers.openai.com/codex/app-server/) connections. The reviewer remembers a random code and its first process exits. A different thread requests a check. Hypher rejects a replay, resumes the exact reviewer by ID and checks its answer against the withheld code. It sends the answer to the original requester and checks the receipt. Each reply must match the host's stored thread, workspace, turn IDs and input. This assumes a trusted local CLI and operating system.

A successful run archives both disposable threads. A failed or interrupted run may leave threads unarchived. Inspect them before deciding whether to start a new experiment. Temporary directories and host history can remain. No automatic retry.

If Codex reports an active writer, the control stops before sending the review turn. Another process can own a thread even when a new server sees it as unloaded. The control checks the stored turn IDs again on resume. This narrows the race window but cannot guarantee exclusive ownership across processes.

## What remains open

The live control uses Codex at both ends. [Antigravity Sidecars](https://antigravity.google/docs/sidecars/) documents sending to a conversation. [Hooks](https://antigravity.google/docs/hooks/) expose conversation metadata. We still need a user-enabled integration that can attribute the exact reply to the chosen session and deliver the result there without acting as the user. Never infer that from a callback, a matching string or an acknowledgment of a send. No automatic Antigravity handoff or repair is enabled.
