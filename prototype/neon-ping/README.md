# Hypher review loop prototype

**Private experiments on one awake Mac.** Start with [PRODUCT.md](../../docs/PRODUCT.md) and [the current task](../../docs/PLAN.md#active-sequence). These are the scripts behind the experiments. Nothing here runs at install, at login or when opening a PR. Past authorizations have expired.

## Run the offline checks

From the repository root with Node 22, run the following command.

```sh
node --test prototype/neon-ping/*.test.mjs
```

The tests use fake hosts, temporary settings, fixture Git reads and loopback HTTP. They need no account, dependencies, external network, PR history or API keys. They exercise routing checks, duplicate handling, the review snapshot, scoped results and receipts. They do not prove that a live host authenticates the sender.

## How to read the code

| File                                                  | Role in the experiment                                                                                                                             |
| ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| [ping.mjs](ping.mjs) and [run.mjs](run.mjs)           | Create a fixed request, check the project and send once through a temporary Antigravity sidecar.                                                   |
| [backend.mjs](backend.mjs)                            | Receive a bounded one-use reply over a temporary public URL.                                                                                       |
| [wake.mjs](wake.mjs) and [exchange.mjs](exchange.mjs) | Create a dedicated Codex thread, let the first process exit, then resume by ID and check the returned reply.                                       |
| [review.mjs](review.mjs)                              | Read the six original demo files and base assignment from Git, request a static review and require local confirmation before releasing findings.   |
| [recheck.mjs](recheck.mjs)                            | Request the single authorized repair, compare the new head, parent and paths with Git, then return structured dispositions and wait for a receipt. |

**Keep the live paths out of onboarding and CI.** They can send real messages, consume signed-in usage, change Antigravity settings, expose an HTTPS callback and, in the repair experiment, request a real push. They are unsuitable for private work or unattended use. Do not copy prompts from these scripts into an active session. The embedded wording records historical instructions and grants no authority.

## Observed on this Mac

**[PR #181](https://github.com/litterthanlit/hypher/pull/181) completed one repair and automatic recheck.** The founder authorized a single update to the existing PR. The same Neon conversation that received the findings pushed [99bfcf8](https://github.com/litterthanlit/hypher/commit/99bfcf81023854db3b8f8aeaa3b892f67a4dafbe) on top of [6d8460d](https://github.com/litterthanlit/hypher/commit/6d8460d733960209cfb50b000a5de3c6a7078c07). Only the demo logic, historical data and demo tests changed. The PR remained open.

The original process for a fresh read-only Codex thread exited before the fix request. Neon's completion callback identified the new commit. Hypher checked the open PR, full commit, parent and changed paths against GitHub and Git before automatically resuming that thread via Codex CLI 0.161.0 with the signed-in default model, `gpt-6.1-terra`. The reviewer saw the updated snapshot and acceptance criteria without the implementer's report. It marked all four findings fixed after inspecting the implementation and tests. Hypher checked the two saved turns, archived the disposable thread, checked the PR revision again and automatically sent each disposition with a file and line reference. Neon returned a matching receipt and paraphrased all four results. The interval from initiating the fix request through receipt was 394 seconds, excluding setup. The founder carried no messages.

| Finding | Independent verification                                                                                                                     |
| ------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| F1      | The demo distinguishes the required Unknown status from the legacy risk of reporting a false pass. The underlying CLI was outside this PR.   |
| F2      | The demo dates the package observation and separates the tested head from the merge.                                                         |
| F3      | Toggling evidence restores keyboard focus on expansion and collapse.                                                                         |
| F4      | Stale clipboard callbacks cannot show a confirmation or trigger fallback after switching revisions, switching back or starting a newer copy. |

The automatic verdict was static. Separately, the active session ran the four new regression tests against both revisions. All four failed on the original code. All eight demo tests passed on the updated commit. Nine additional Node checks with simulated document and clipboard objects went from eight failures to zero. No browser, GUI automation or extra API keys were used. This was an awake Mac with a running local helper, existing account allowances and temporary Cloudflare connectivity. The callback confirms possession of a one-time address. It cannot authenticate agent identity. No permanent listener, merge or deployment was requested.

**[Real PR #181](https://github.com/litterthanlit/hypher/pull/181) completed one independent review and return.** The active Codex session invited the existing Antigravity conversation to request an offline review of [6d8460d](https://github.com/litterthanlit/hypher/commit/6d8460d733960209cfb50b000a5de3c6a7078c07). The disposable reviewer had only answered READY when its first process exited. Neon's request supplied the wake marker. A new process resumed that same ChatGPT-signed-in Codex thread, using CLI 0.161.0 and `gpt-6.1-terra`. Four successful local read commands covered the six added files and the original Step 1 assignment from the parent revision. No author discussion or prior review conclusions were supplied.

The read-only review and verification took 26.5 seconds after the signal. A third process checked the two saved turns and archived the disposable thread. The active Codex session checked the cited lines and released the report with a local confirmation. Hypher delivered the three findings to the original Antigravity conversation. Neon returned the matching revision, marker, receipt, finding IDs and a correct paraphrase of each. The invitation-to-receipt time was 131.9 seconds including local verification. The founder carried no messages.

The reviewer flagged conflicting descriptions of unfinished tests, a dated release observation presented as current and keyboard focus loss when expanding evidence. This was static review. Separately, Astra reproduced a delayed clipboard confirmation crossing revisions using the PR script and simulated document and clipboard objects in Node. Neon confirmed that fourth finding in a separate receipt. The four demo tests and seven repository rule tests passed on the pinned head, as did rule lint, the documentation check and the Git sync check.

This initial review stopped before the later repair. No browser check, PR comment, edit or merge occurred during that review. This experiment used temporary Cloudflare addresses and Antigravity's user-turn interface. Both listeners and tunnels closed, and no test sidecars remained registered. The exchange was prompted and supervised. It does not establish a persistent service, identity authentication or delivery to any other host.

**Connected Neon → Hypher → dormant Codex → Neon passed once.** The original process for a disposable read-only Codex chat exited before the invitation. Antigravity recorded one successful send to the intended Neon conversation. The incoming marker triggered a fresh process that resumed the same thread using Codex CLI 0.161.0 and `gpt-6.1-terra`. A third process verified exactly two saved turns and archived the chat. The local duplicate dispatch was blocked.

The wake turn finished in 6.992 seconds. Including verification and archival, Hypher had the answer ready in 8.259 seconds. A separate matching receipt arrived 31.713 seconds later. The complete exchange took 97.264 seconds from starting the invitation, excluding tunnel and thread setup. Neither the marker nor the hidden word appeared in the invitation. The listener, tunnel and temporary sidecar registration were gone after the test.

This was one prompted exchange on an awake Mac with Hypher running. The Codex desktop app stayed open. The signal came from a live request, with no GUI access, manual relay or extra API key. The test did not cover unsolicited events, ordinary desktop threads, background operation during sleep, authenticated agent identity or general-purpose messages.

**Disposable Codex wake passed once.** Hypher created a persistent, read-only test conversation in an empty temporary folder via Codex CLI 0.161.0 using the existing ChatGPT sign-in. The desktop model override was unavailable to the CLI, so the initial attempt failed before an answer. The successful run used the CLI catalog default (`gpt-6.1-terra`) on both turns. Both disposable chats were archived.

1. The first process supplied a random word, got a completed turn and exited. Hypher waited three seconds.
2. A local test signal started a fresh Codex process. Hypher checked the saved thread ID, workspace, initial turn ID, `notLoaded` status and original `READY` reply before resuming by ID. The second prompt included a new marker and omitted the original word. The answer contained both. Signal to process exit took 6.144 seconds.
3. Hypher tried the same signal again before recording a success receipt. The exclusive local claim blocked replay. A third process read exactly the two expected turn IDs and verified the stored prompt and answer, then archived the chat.

This was a synthetic local trigger. The parent Hypher script stayed alive, the Mac was awake and the desktop app remained open. No message from Neon triggered this run. No crash was induced. The test only addresses its own disposable thread. It cannot establish exclusive access to an existing desktop chat or guarantee exactly-once delivery across machines.

**Two-turn consultation completed once.** Hypher asked how to wake Codex after quitting the desktop app. The first reply arrived in 71.7 seconds. Astra then challenged the proposal on concurrent use, lost receipts and silent replacement of a missing chat. The second reply arrived in 39.5 seconds and revised the proposal. Each time excludes tunnel setup. Antigravity recorded one successful send per question to the same conversation. Each answer matched its own fresh ID. The temporary registrations and tunnel processes were gone after the test. No GUI access, manual relay or extra API key was used.

**Earlier desktop metadata check.** A separate Codex CLI 0.161.0 [app server](https://developers.openai.com/codex/app-server/) found the active desktop thread by ID and confirmed its workspace using `thread/read` with no turns requested. It reported `notLoaded` even while the desktop conversation was active. That status alone cannot establish exclusive access. No turn was started by the probe.

**Backend round trip passed once.** A temporary [Antigravity sidecar](https://antigravity.google/docs/sidecars/) sent one challenge to an existing cloud conversation. Antigravity recorded one successful send to the intended conversation. Hypher received the matching random ID and the correct answer to 56 + 32 via HTTPS in 50.9 seconds from starting the sender, excluding tunnel setup. The waiting Codex session received the result directly from the script. No screen access, copy/paste or new API keys were involved. The temporary registration and tunnel were gone after the test.

The sender used `agentapi send-message --as-user`. It identified Astra in the text and appears as a user turn in Antigravity. The prompt asked Neon to run a single HTTPS POST with the answer. A [Cloudflare Quick Tunnel](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/) briefly exposed a dedicated test listener. It served a health check and accepted one matching reply at a random path for up to 150 seconds. The chat and normal host event history remain.

The math challenge distinguishes an answer from an echo. Anyone who sees a prompt could answer it. For the consultation, the listener accepts one matching line with 40–1500 printable ASCII characters of advice for up to 240 seconds. It treats this as untrusted text. The callback provides no independent identity check or access to ordinary chat replies. Only use fixed, non-sensitive questions. Never use the callback for private project content, credentials, approvals or commands.

An earlier experiment in Antigravity App 2.41.3 got a host receipt for an ordinary agent notification without a visible answer. An explicit user turn resumed the conversation. That earlier test used the desktop accessibility view to read the reply. The backend run above used a fresh challenge.

## Live experiment limits

The historical review targets only PR #181 at `6d8460d733960209cfb50b000a5de3c6a7078c07` with parent `f74ca9fa36ed34105fcf3be03df46bee31522a56`. It can still describe that old snapshot after the branch moves. The demo lives on the separate PR. If both Git objects are present, this optional local check reads the files without starting either agent.

```sh
node --input-type=module -e "import { snapshot } from './prototype/neon-ping/review.mjs'; console.log(Object.keys(snapshot()))"
```

The `--fix-181` run was single-use. The PR moved to `99bfcf8` and the old-head guard now refuses it. Do not reset the branch or change the guard to reproduce the experiment. No request in these scripts authorizes a new fix.

- **Antigravity** required an existing project and conversation, a running app and permission to use a one-shot sidecar. The sender temporarily rewrites `~/.gemini/config/config.json`. The app sees a user turn. A random callback only demonstrates possession of its URL. The script compares a reply to the expected format. Only an independent check can establish identity or evaluate the paraphrase.
- **Codex** used the existing ChatGPT sign-in, a dedicated thread, a local app server over stdio and a read-only sandbox. Its model can differ from the desktop model. Process-local state cannot establish that an ordinary desktop conversation is idle.
- **Network and storage** included a separately installed `cloudflared` binary, a temporary public listener, local working folders, and history in each host. Only use non-sensitive experiments with explicit authorization. Never send a credential, raw output, source or private project data through the callback. A read-only reviewer still processes the assigned files through its provider.
- **Cleanup** on normal exit removes the one-shot registration and stops the listener and tunnel. After interruption, inspect for a leftover `hypher-once-` registration, tunnel, temporary folder or unarchived disposable thread. Check the actual host history and branch before deciding what happened. An ambiguous send stays unresolved. Never retry a write automatically.
