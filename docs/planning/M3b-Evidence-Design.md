# M3b design: hook-captured evidence

November 19, 2026 · [PRODUCT.md](../PRODUCT.md) · [PLAN.md](../PLAN.md) · [Mac proof script](../doors/mac-proof-script.md) · [Ledger runbook](../../hypher-web/docs/agent-handoff.md) · [WHAT-LEAVES.md](../../packages/hypher-cli/WHAT-LEAVES.md) *(M2/M3 historical designs archived in git at `1b3c6ae`)*

**Status, November 19, 2026: live design (Plan 013 + owner decision D1 for checkpoint evidence carry-through).** [`docs/PRODUCT.md`](../PRODUCT.md) and [`docs/PLAN.md`](../PLAN.md) win. No real Claude Code binary was executed while writing this design, so every Claude Code hook payload field below is **from the documentation, not seen on a real Claude Code binary**; Slice 1 captures a real sanitized payload fixture on the recorded Claude Code version before claiming hook capture in public.

---

## A. In plain words

1. Today, `hypher seal --evidence "<command>=<exit code>"` lets an agent self-report checks it ran, and the note honestly labels them `agent report`. Hooks record only tree hashes and file names.
2. `docs/PRODUCT.md` says: *"A reported test pass is not a captured test result"* and *"Claude Code is mid-change. Kill it — no save command. Edit a file by hand. Open Codex and type 'continue.' Codex names the workstream, the changed decision and who approved it, the failing test captured at the handoff tree, and your hand edit."*
3. `docs/PLAN.md` (November 18, 2026, decision 7) puts M3b's evidence capture ahead of its intent capture, after the secret scan is widened (Plan 012, done): *"a command an agent ran is recorded by the hook with its exit code and the tree it ran against, and every handoff says how the work was verified, including 'nothing was run'. [...] Hypher records that work was checked; it does not run a project's tests and does not review code."*
4. Claude Code fires **`PostToolUse`** after a tool call succeeds and **`PostToolUseFailure`** after a tool call fails. Capturing only `PostToolUse` would miss every failing test — the exact case the Baton proof requires.
5. This design captures only allowlisted check commands (tests, typecheck, lint, build), scans every command line for secrets before storing or sending anything, binds each check to the working-tree hash at the moment the command finished, keeps the full bounded buffer locally per worktree, attaches the newest allowlisted check summary to checkpoints so a `kill -9` crash still surfaces the failing test (D1), merges hook-captured checks on `hypher seal`, prints an explicit `"nothing was run"` line when no check exists at the handoff tree, and adds opt-in `hypher verify` to re-run a captured check at the destination only when the builder asks.

Product guardrails that bind this design:

- **Never upload code, diffs, command output, or transcripts** (`docs/PRODUCT.md`: *"Only hashes, file names, repository and commit identity, and the handoff text the agent writes leave the machine."* / `docs/PLAN.md`, M3b row: *"Nothing from `tool_input` beyond the task list and the command line leaves the machine, checked by the privacy canary."*).
- **Hypher never runs a project's tests on its own and never reviews code** (`docs/PLAN.md`, decision 7). `hypher verify` is strictly explicit and builder-invoked.
- **A model never approves a decision; a human does, in one tap** (`docs/PRODUCT.md`).
- **No new Pulse panel** (`docs/PRODUCT.md`: *"Pulse shows the loop and nothing else: latest captures, the note, writebacks."*).

---

## B. What exists in the code today

Verified against the tree (post-Plan 012, Plan 014, Plan 015):

- **Evidence record schema (`hypher-web/shared/structuredHandoff.ts`):** optional `evidence` array on `HandoffProposalV1`, newest first, at most 8 items. Each entry is `{ command, exitCode, tree, capturedBy, capturedAt }` (`command` single-line up to `MAX_COMMAND`, `exitCode` integer `0..255`, `tree` 40 or 64 lowercase hex chars).
- **Strict writer vs. lenient reader:** `parseEvidence` (`structuredHandoff.ts:286`) rejects anything except `capturedBy === "agent"`; `parseHandoffProposalLenient` (`structuredHandoff.ts:535`) already accepts `"agent"` or `"hook"`.
- **Ledger op (`hypher-web/shared/ledgerOps.ts:55,316`):** `evidence.record` carries `{ type, command, exitCode, tree, capturedAt, capturedBy? }`; strict validation currently accepts only `undefined` or `"agent"`.
- **Note renderers:**
  - `hypher-web/shared/handoffNote.ts:183` already renders `item.capturedBy === "hook" ? "captured by a hook" : "agent report"` and compares `item.tree` against `currentTree` (`"same tree as now"` vs. `"the tree changed since; run it again before relying on it"`). When `evidence` is empty, it prints no `Evidence:` line.
  - `hypher-web/shared/ledgerNote.ts:196` currently hardcodes `capturedBy: "agent"` when calling `describeEvidence`, and prints no `Evidence:` line when empty.
- **Checkpoints (`hypher-web/shared/handoffCheckpoint.ts`):** strict `ALLOWED` key set (`repository`, `branch`, `commit`, `treeHash`, `dirty`, `changedFiles`, `source`, `event`, `capturedAt`); refuses unknown fields.
- **Claude Code hooks (`packages/hypher-cli/src/claude.mjs`, `src/hooks/index.mjs`):** installs `PostToolUse` for `Edit|Write|MultiEdit|NotebookEdit` (10 s throttle) and `PostToolUse` for `Bash` (60 s throttle). Does not install `PostToolUseFailure` yet. `postToolUse` reads only `cwd` and `tool_name`.
- **Secret scan (`hypher-web/shared/secretScan.ts`, widened in Plan 012):** vendored into `packages/hypher-cli/vendor/secretScan.mjs` and enforced locally on `seal` and checkpoint file names, and on the server for `post_agent_event` and `record_ops`.

---

## C. What Claude Code's hook actually receives

**Source:** Claude Code Hooks Reference, `https://code.claude.com/docs/en/hooks` (read 2026-11-19). Every field below is **from the documentation, not seen on a real Claude Code binary**.

Key documented lifecycle facts:

> `PostToolUse` — *"After a tool call succeeds"*
> `PostToolUseFailure` — *"After a tool call fails"*
>
> *"For command hooks, input arrives on stdin."*
> *"The PreToolUse event fires. Claude Code sends the tool input as JSON on stdin to the hook: `{ "tool_name": "Bash", "tool_input": { "command": "rm -rf /tmp/build" }, ... }`"*

For the built-in `Bash` tool (from `https://code.claude.com/docs/en/hooks` and Anthropic's confirmation of the documented Bash output shape in `anthropics/claude-code#68951`):

| Event | Documented fields relevant to evidence (not seen on real binary) | What is present when interrupted / failed |
|---|---|---|
| `PostToolUse` (`Bash`) | `cwd`, `tool_name` (`"Bash"`), `tool_input.command` (string), `tool_response.interrupted` (boolean), `tool_response.stdout` / `tool_response.stderr` (**never read or stored**) | Fires on successful completion (`exitCode = 0`). If `tool_response.interrupted === true`, treat as interrupted (do **not** record as a clean exit 0 pass). |
| `PostToolUseFailure` (`Bash`) | `cwd`, `tool_name` (`"Bash"`), `tool_input.command` (string), `error` (string, e.g. containing exit status), `is_interrupt` (boolean) | Fires when Bash exits non-zero, times out, or is interrupted. If `is_interrupt === true`, skip recording (interrupted run is neither a pass nor a clean failure). Otherwise parse an explicit integer exit code from `error` (`Exit code (\d+)` / `exit code (\d+)` when in `1..255`), falling back to `1` when the failure has no numeric code — never store `error` text itself (it may contain command output or secrets). |

**Why this matters:** Because `PostToolUse` does not fire on a failing test (`exit 1`) and carries no `exit_code` field, Hypher **must** hook both `PostToolUse` (`Bash`) and `PostToolUseFailure` (`Bash`) in Claude Code.

**Codex:** `docs/doors/README.md` records that Codex CLI currently provides `SessionStart` and `Stop` hooks only (no `PostToolUse` / `PostToolUseFailure`). Codex evidence stays agent-reported until Codex exposes tool-completion hooks (M4).

---

## D. Design decisions (the 10 points)

### 1. Which commands become evidence

**Decision: Allowlist of recognized check/build/lint/test verbs** (e.g. `npm test`, `npm run test*`/`lint*`/`typecheck*`/`check*`/`build*`/`verify*`, `pnpm`/`yarn`/`bun` equivalents, `vitest`, `jest`, `mocha`, `pytest`, `python -m pytest`, `node --test`, `tsc`, `eslint`, `biome`, `ruff`, `mypy`, `flake8`, `cargo test`/`check`/`clippy`/`build`, `go test`/`vet`/`build`, `make test`/`check`/`lint`/`build`, `gradle test`, `mvn test`, `phpunit`, `rspec`, `mix test`, `dotnet test`). Leading env-var assignments (`FOO=bar ...`) are stripped before verb matching — and if any env assignment or flag looks like a secret, the entire command is withheld (Point 4). Compound commands joined with `&&` / `;` are split and checked only if every segment is safe or the matched check verb is unambiguous; shell redirections with arbitrary inline scripts (`python -c`, `node -e`, `curl`, `cat`, `echo`, `git commit`, `rm`) are excluded.

- **Cost of a false positive (wrongly included command):** noise in the 8-item evidence cap, plus risk of leaking flags/arguments from ad-hoc shell commands (`curl`, `psql`, `ssh`).
- **Cost of a false negative (wrongly excluded custom check script like `./scripts/my-check.sh`):** the agent can still report it explicitly with `hypher seal --evidence`, labeled `agent report`.
- **Rejected alternatives:**
  - *Capture every Bash command, capped:* leaks ad-hoc shell traffic and fills the 8-item slot with `ls` / `git status` noise.
  - *Only commands named by the agent at seal time:* fails on `kill -9` when no `seal` ever runs.

### 2. Where it is kept before a seal (and D1 checkpoint carry-through)

- **Local buffer:** Every captured check is appended to a bounded per-worktree local file `~/.hypher/state/evidence/<sha256(repoRoot)>.json` (mode `0600`), capped at 20 entries and 7 days max age. Nothing from `stdout` / `stderr` / `error` text is ever written to disk.
- **At `hypher seal`:** Hook-captured checks for the current worktree and branch (newest first, deduplicated by normalized command, up to 8) are merged with any explicit `--evidence` entries; hook entries carry `capturedBy: "hook"` and explicit agent entries carry `capturedBy: "agent"`.
- **On `PostToolUse` / `PostToolUseFailure` checkpoints (Owner decision D1):** The newest allowlisted, secret-scanned check summary (`{ command, exitCode, tree, capturedBy: "hook", capturedAt }`, at most 3 items) travels on the checkpoint (`POST /api/cli/checkpoints`). That satisfies `docs/PRODUCT.md:89` (*"Kill it — no save command... Codex names... the failing test captured at the handoff tree"*) while keeping user prompts local-until-seal. Every checkpoint field is still bounded, secret-scanned, and pinned by `packages/hypher-cli/test/whatLeaves.test.mjs`.

### 3. The tree it ran against and hook latency budget

- Evidence without a tree hash is unverified hearsay. When an allowlisted check finishes in `PostToolUse` or `PostToolUseFailure`, the hook **bypasses the 60-second Bash checkpoint throttle** (non-check Bash commands like `ls` or `git diff` still hit the 60 s throttle with zero `git` calls) and computes `worktreeTreeHash(cwd)` once so the captured check is bound to the exact tree it ran against.
- **Latency budget:** Non-check Bash commands stay under 250 ms (no `git` call when throttled). Allowlisted check commands run after a test/build that already took seconds, and the single `worktreeTreeHash` call stays under the M3 1-second recording budget (rehashes only dirty files). If `worktreeTreeHash` returns null (e.g. unborn repo or error), the check is not stored.

### 4. Secrets in command lines

- Before storing locally or placing in a checkpoint or seal, the command string is scanned with `findSecret(command)` from `hypher-web/shared/secretScan.ts` (widened in Plan 012) plus a check for inline credential flags (`--token=`, `--password=`, `--api-key=`, `Authorization:`).
- **Decision: Drop the entire entry** (do not store a withheld placeholder like `[command withheld] exit 0`). A check whose command cannot be named cannot be inspected or re-run, and dropping it avoids tempting a builder to guess what ran. The note instead reflects only clean checks (or `"none recorded"` if none remain).
- **Rejected alternative:** Keep `"[command withheld] exit 0"` — adds an unactionable line to the note without telling the next agent what was verified.

### 5. What `"captured by a hook"` may claim (and preventing agent spoofing)

- The Hypher server cannot observe the builder's machine; `"captured by a hook"` is a client attestation from `hypher-cli`.
- **Wording:** Render `"captured by hook"` (or keep existing `"captured by a hook"` in `describeEvidence`, never `"verified by Hypher"`). When a builder later runs `hypher verify` at the destination, the local output prints `"re-verified here"`.
- **Anti-spoofing boundary:**
  - The MCP `seal` tool (`packages/hypher-cli/src/commands/mcp.mjs`) accepts only `{ command, exitCode }` in `evidence` (never `capturedBy`) and always stamps agent-supplied items as `capturedBy: "agent"`. Only `sealHere` reads `~/.hypher/state/evidence/<hash>.json` (written exclusively by `handleAgentHook`) to attach `capturedBy: "hook"` items.
  - On the server, `record_ops` and `post_agent_event` accept `capturedBy: "agent" | "hook"` from authenticated CLI clients (while MCP tool JSON schemas continue to document only `agent` for direct agent callers, and direct `mcp.mjs` `seal` never lets an agent set `"hook"`).

### 6. Wire compatibility, both ways, for good

Following M2's *"read leniently, write strictly"* rule:

- **New CLI → older server:**
  - On `post_agent_event`: if an older server rejects `evidence.capturedBy` (`"must be agent"`), `sealHere` retries once downgrading `"hook"` entries to `"agent"` (just as `NO_EVIDENCE_LINE` retries without `evidence` today) and tells the user in one line.
  - On `POST /api/cli/checkpoints`: if an older server rejects `evidence` (`"evidence is not allowed"`), `outbox.mjs` strips `evidence` from the checkpoint retry once so the checkpoint itself still lands instead of being dropped.
  - On `record_ops`: `evidence.record` adds optional `capturedBy?: "agent" | "hook"` (defaults to `"agent"` when omitted).
- **Older CLI → newer server:**
  - `hypher-cli` 0.1.7+ lenient reader (`parseHandoffProposalLenient`) already accepts `capturedBy: "hook"` (`structuredHandoff.ts:535`).
  - Older CLIs reading `GET /api/cli/checkpoints` ignore unknown fields on the checkpoint response (`checkpointFrom` picks explicit keys).
- **Ledger vs. snapshot parity:** Both `HandoffProposalV1.evidence` and ledger `evidence.record` ops preserve `capturedBy: "agent" | "hook"` through fold (`ledgerFold.ts`) and note rendering (`ledgerNote.ts`).

### 7. `"How was this verified"`, on every handoff

When a handoff has no evidence recorded at all, both `renderHandoffNote` (`hypher-web/shared/handoffNote.ts`) and `renderLedgerNote` (`hypher-web/shared/ledgerNote.ts`) emit one explicit line:

```text
Evidence: none recorded (nothing was run at this tree).
```

When evidence exists only from an older tree (none matches `currentTree`), each existing entry already prints `the tree changed since; run it again before relying on it.`, and when a checkpoint carries hook-captured evidence newer than the handoff, `describeCheckpoint` appends `; checks: \`<cmd>\` exit <code> (captured by a hook)` (capped at 3).

- **Line prefixes preserved:** `Goal:`, `Tree:`, `Last checkpoint:`, `Next:` are completely untouched (`REVIEW.md`, item 6).
- **Golden fixtures / tests affected:**
  - `packages/hypher-cli/test/v1Parity.test.mjs`: `cli-0.1.8-v1.golden.json` stays untouched; `v1Parity.test.mjs` declares an explicit narrow additive difference for the `Evidence: none recorded (nothing was run at this tree).` line on handoffs that had no `evidence`, keeping every other byte pinned to 0.1.8.
  - `hypher-web/shared/handoffNote.test.ts` and `hypher-web/shared/ledgerNote.test.ts`: updated to assert the explicit empty-evidence line and `capturedBy: "hook"` rendering.
- **Agent check:** Verified with `npm run test:harness` (deterministic stub) and the owner's real harness run (`npm run baton:harness`).

### 8. Codex and other agents

Without `PostToolUse` / `PostToolUseFailure` hooks, Codex CLI, Cursor, and generic MCP/shell agents continue to report checks via `hypher seal --evidence "<command>=<exit code>"` or the MCP `seal` tool's `evidence` argument. Those remain labeled `agent report` — never upgraded to `captured by a hook` — and when none is reported, the note prints `Evidence: none recorded (nothing was run at this tree).`.

### 9. `hypher verify`

- **Where it belongs:** Included as the final slice of this evidence track (opt-in CLI command `hypher verify`).
- **Safety rules (non-negotiable):**
  - **Never runs automatically** at `SessionStart` or inside any hook (`docs/PLAN.md`: *"Hypher does not run a project's tests"*).
  - Runs **only** when the builder explicitly invokes `hypher verify` in a terminal.
  - Prints the exact command(s) from the loaded handoff or newest checkpoint (with provenance and original exit code) and asks for confirmation (`[y/N]`) in interactive mode — or requires `--yes` / `--run <index>` in non-interactive shells, and supports `--dry-run` to list commands without executing anything.
  - Refuses commands containing shell metacharacters outside the allowlist or matching `findSecret`, executes in `cwd` with the builder's shell, captures only `{ command, exitCode, tree, capturedBy: "hook", capturedAt }` into the local evidence store (never uploads stdout/stderr), and prints `"re-verified here"` with the new exit code and tree match.

### 10. Checks and proofs

- **Unit tests:** Allowlist matcher (positive/negative cases, env stripping, compound commands), secret-bearing command drop, `PostToolUse` (pass + interrupted skip) and `PostToolUseFailure` (non-zero exit parsing + `is_interrupt` skip), checkpoint carry-through & older-server fallback, `capturedBy: "hook"` in `structuredHandoff.ts`, `ledgerOps.ts`, `ledgerFold.ts`, `ledgerNote.ts`, `handoffNote.ts`, `whatLeaves.test.mjs` (every new field documented in `WHAT-LEAVES.md`), and `hypher verify` dry-run + execution + confirmation guard.
- **Privacy canary (`script/baton/checks.mjs`):** Plant a canary in a Bash command's `tool_response.stdout`, `tool_response.stderr`, and `PostToolUseFailure.error`, plus a secret-shaped token in a Bash command line, and assert zero leaks across `~/.hypher/state/`, outbox files, `sent.jsonl`, and stub requests.
- **Closure (November 14, 2026 rule):** Harness run (`npm run test:harness` + owner real `baton:harness` run with saved transcript); no public video until M4 Pull the plug.

---

## E. Slices

| # | Work | Server (Convex / Next / Shared) | CLI | CLI release | Ends in (proof) |
|---|---|---|---|---|---|
| 1 | Real Claude Code payload probe fixture | None | None | No | Sanitized `script/baton/fixtures/claude-code-<version>-posttooluse-bash.json` captured on recorded Claude Code version for `true` (`PostToolUse`) and `false` (`PostToolUseFailure`). Safe to merge with nothing switched on. |
| 2 | Shared schema & renderers: accept `capturedBy: "hook"` in `structuredHandoff.ts`, `ledgerOps.ts`, `ledgerFold.ts`, `ledgerNote.ts`; add optional `evidence` array (max 3) to `handoffCheckpoint.ts` + Convex `handoffCheckpoints`; emit explicit `Evidence: none recorded (nothing was run at this tree).` line | Shared + Convex schema (`optional`) | Vendor sync (`sync-hypher-shared.mjs`) | No | `npm run test:web`, `npm run typecheck`, `node script/sync-hypher-shared.mjs --check`, `npm run test:cli` |
| 3 | CLI hook capture: allowlist + secret drop (`src/evidence.mjs`), `PostToolUse` + `PostToolUseFailure` hooks (`claude.mjs`, `repoKit.mjs`, `hooks/index.mjs`), checkpoint carry-through with older-server fallback, `sealHere` merge + downgrade fallback, `WHAT-LEAVES.md` update | None | `src/evidence.mjs`, `hooks/index.mjs`, `claude.mjs`, `session.mjs`, `outbox.mjs`, `WHAT-LEAVES.md` | Yes | `npm run test:cli` (including `whatLeaves.test.mjs`), `npm run baton:rehearse` (privacy canary covers stdout/stderr/error + secret command) |
| 4 | Opt-in `hypher verify` destination re-runner | None | `src/commands/verify.mjs`, `src/cli.mjs` | Yes | `npm run test:cli` (`verify.test.mjs`: `--dry-run`, interactive refuse/confirm, `--yes`, re-records local evidence bound to current tree without uploading output), `npm run test:harness` |

---

## F. Open questions for the owner

1. **Allowlist vs. opt-in repo config:** Should Slice 3 ship with only the built-in check verb allowlist, or also read custom check prefixes from a repo file later? **Recommendation:** Built-in allowlist only for M3b; add repo config only if pilots hit real custom scripts.
2. **Checkpoint evidence cap (D1):** Carrying up to 3 allowlisted checks on `PostToolUse` / `PostToolUseFailure` checkpoints ensures a `kill -9` crash surfaces the failing test without uploading arbitrary Bash history. **Recommendation:** Keep cap at 3 on checkpoints, 8 on sealed handoffs (already approved under D1).
3. **`PostToolUseFailure` hook rollout:** Existing installs need `npx @litterthanlit/hypher-cli@latest init` (and `init --repo` for cloud) to register `PostToolUseFailure`. **Recommendation:** Have `hypher doctor` flag missing `PostToolUseFailure` just as it did for `PostToolUse` in 0.2.1.
