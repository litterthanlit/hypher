# What leaves your machine

This page lists every request `@litterthanlit/hypher-cli` sends to Hypher, field by field.

## 1. In short

- **Sent fields** include GitHub repository name (`owner/repo`), branch name, commit hash, working-tree hash, changed file names (up to 200 per checkpoint), timestamps, agent name, truth-check verdict counts and flags, your computer's host name when connecting, and the handoff or ledger text you or your agent write.
- **Check evidence** can include command lines and exit codes. Claude Code hooks keep only explicitly allowlisted check commands and safe environment values, drop ambiguous or secret-bearing commands before persistence (never rewriting them), and revalidate queued checks before upload; the server enforces the same allowlist on checkpoints. You or your agent can also report checks in a seal.
- **Excluded from automatic capture** are file contents, diffs, command output, session transcripts, full tool payloads and your checkout's folder path. Keep sensitive data out of command arguments and handoff text.
- **See it yourself:** run `hypher status --last` to print the newest request body, or inspect `~/.hypher/state/sent.jsonl`.

## 2. See it yourself

Every network request in this CLI passes through one function (`send` in `src/api.mjs`). Before returning, it appends one JSON line to `~/.hypher/state/sent.jsonl` (or `$HYPHER_HOME/state/sent.jsonl`) with the timestamp, HTTP method, route, request body, HTTP status, and error category if the call failed. The API key is never written to that file, and pairing codes (`deviceCode`, `userCode`) are replaced with `"[redacted]"` before writing across normal, failed, and truncated log lines.

- `hypher status --last` prints the newest valid line of `sent.jsonl`.
- A single log line is capped at 20,000 bytes; longer requests are recorded as a valid JSON line with `truncated` and `bodyStart`.
- When `sent.jsonl` exceeds 1,000,000 bytes, it is trimmed to its newest 200 lines.

## 3. Every request

All requests go to `https://www.hypher.app` by default (or `HYPHER_API_URL`, which must be `https://` unless pointing at loopback `127.0.0.1`, `localhost`, or `[::1]`).

### `POST /api/cli/device`

Sent once when you run `hypher init` (without a key, or with one Hypher no longer accepts), `hypher link`, or `hypher init --repo` in a terminal (with a key), or `hypher approve` / `hypher retire` (with a key) to start browser confirmation on `/connect`.

| Field | What it is | Example | Source |
|---|---|---|---|
| `purpose` | Why confirmation was requested (`connect`, `link`, `approve`, or `retire`) | `"connect"` | CLI command (`src/device.mjs`) |
| `machineName` | Short label for this computer | `"builder-mac"` | `HYPHER_MACHINE_NAME` or `os.hostname()` (`src/env.mjs`) |
| `repository` | GitHub `owner/repo` (for `link`, `approve`, or `retire`, and for `connect` when `hypher init` runs in a repository with no link on this computer) | `"acme/widgets"` | `git remote get-url origin` |
| `projectId` | Linked Hypher project ID (when linked locally, for `approve` / `retire`) | `"proj_0001"` | `~/.hypher/links.json` |
| `itemId` | Ledger display ID (`d-N` or `c-N`, for `approve` / `retire`) | `"d-1"` | CLI positional argument |
| `branch` | Current git branch name (for `approve` / `retire`) | `"main"` | `git rev-parse --abbrev-ref HEAD` |
| `reason` | Optional retirement reason (secret-scanned locally before sending, for `retire`) | `"Superseded"` | `--reason` flag on `hypher retire` |

### `POST /api/cli/device/token`

Polled without an API key while waiting for you to click Approve in the browser during `hypher init`, `hypher link`, `hypher approve`, or `hypher retire`. Logged in `sent.jsonl` with `deviceCode` replaced by `"[redacted]"`.

| Field | What it is | Example | Source |
|---|---|---|---|
| `deviceCode` | Temporary pairing code issued by `/api/cli/device` (redacted in `sent.jsonl`) | `"dev-code-0001"` | Response from `POST /api/cli/device` |

### `POST /api/cli/checkpoints`

Sent when the outbox flushes: at `SessionStart` or any other resume (including the MCP bridge's `seal` tool when this session has no local read yet, or when the CLI itself stops the save because this session must resume first, but not when the server refuses a save as out of date or an earlier save is unconfirmed), `PreCompact`, `SessionEnd`, throttled at `Stop`, before a `seal` that carries hook-captured evidence (`syncHookEvidenceCheckpoint` in `src/session.mjs`), and after checkpoints in cloud sessions (`CLAUDE_CODE_REMOTE=true`). Checkpoints are queued at `SessionStart`, `PostToolUse` (at most every 10 s for file edits and 60 s for non-check commands; allowlisted check commands bypass the 60 s throttle), `PostToolUseFailure` (only for allowlisted Bash check commands), `Stop`, `PreCompact`, and `SessionEnd`.

The server refuses any key outside this list and independently enforces the safe check-command allowlist (`hypher-web/shared/handoffCheckpoint.ts` + `hypher-web/shared/checkCommand.ts`). It keeps only the latest checkpoint per repository and branch. When a new one has the same files and commit, or a session only just opened the same files at a new commit, the one of the agent that left them stays. Whenever the files are the same, the checks of both are kept (up to 8 of the new one and 8 from before), and at most 8 are shown to the next agent. It also keeps two lists from earlier checkpoints on that branch: which agents sent one in the 24 hours before the branch's last checkpoint arrived, and which files they named in the 2 hours before it. Both lists stay until that branch's next checkpoint arrives, however long that takes. At most **200** file names (`MAX_FILES = 200` in `src/hooks/index.mjs`) are included; any file name that matches a secret shape is replaced with `[file name withheld]`. Routine hook checkpoints attach at most **3** recent allowlisted check summaries (`CHECKPOINT_MAX_EVIDENCE = 3` in `src/evidence.mjs`); pre-seal sync (`syncHookEvidenceCheckpoint` in `src/session.mjs`) attaches at most **8** (`SEAL_MAX_HOOK_EVIDENCE = 8`, matching the server limit, and falling back to 3 on older servers). Previously queued evidence is revalidated before upload and unsafe entries are dropped without rewriting commands; command output (`stdout`, `stderr`, raw `error` text) is never read or sent.

| Field | What it is | Example | Source |
|---|---|---|---|
| `repository` | GitHub `owner/repo` | `"acme/widgets"` | `git remote get-url origin` |
| `branch` | Current git branch name | `"main"` | `git rev-parse --abbrev-ref HEAD` |
| `commit` | Current `HEAD` commit SHA | `"0000000000000000000000000000000000000001"` | `git rev-parse HEAD` |
| `treeHash` | Git tree SHA of the working tree (contents hashed locally) | `"1111111111111111111111111111111111111111"` | Temporary git index + `git write-tree` |
| `dirty` | Whether uncommitted changes exist | `true` | `git status --porcelain` |
| `changedFiles[]` | Deduplicated changed file paths, capped at 200, secret names replaced with `[file name withheld]` | `"src/index.ts"` | `git status --porcelain` |
| `source` | Agent name | `"claude-code"` | Hook caller argument |
| `event` | Hook event that captured the checkpoint (`SessionStart`, `PostToolUse`, `PostToolUseFailure`, `Stop`, `PreCompact`, `SessionEnd`) | `"PostToolUse"` | Hook event name |
| `capturedAt` | Capture timestamp in milliseconds since Unix epoch | `1760000000000` | Local clock (`Date.now()`) |
| `evidence[].command` | Optional allowlisted, secret-scanned check command line (up to 3 on routine checkpoints, up to 8 on pre-seal sync; never output) | `"npm test"` | `PostToolUse` / `PostToolUseFailure` Bash hook (`src/evidence.mjs`) |
| `evidence[].exitCode` | Integer exit code (`0`–`255`) | `0` | `0` on `PostToolUse`, parsed integer `1`–`255` on `PostToolUseFailure` |
| `evidence[].tree` | Working-tree hash when the check finished | `"1111111111111111111111111111111111111111"` | Local git tree hash |
| `evidence[].capturedBy` | Always `"hook"` for checkpoint evidence | `"hook"` | `src/evidence.mjs` |
| `evidence[].capturedAt` | Check completion timestamp in milliseconds since Unix epoch | `1760000000000` | Local clock (`Date.now()`) |

### `GET /api/cli/checkpoints`

Sent during `resume` (including `SessionStart`) only when an older server omits the branch checkpoint field from the handoff response. Sends no request body.

| Query parameter | What it is | Example | Source |
|---|---|---|---|
| `repository` | GitHub `owner/repo` | `"acme/widgets"` | `git remote get-url origin` |
| `branch` | Current git branch name | `"main"` | `git rev-parse --abbrev-ref HEAD` |

### `GET /api/cli/ledger`

Sent when you run `hypher resume --full`, or an agent calls the MCP bridge's `resume` tool with `full`, on a project with the decision ledger enabled (reads `items`, `disputes`, and `workstreams`, up to 20 pages of 100 rows per list, and the active items once more, alone, when retired ones filled those pages), or, on such a project, when `hypher seal --replaces "<words>"` looks up active decision IDs (`section=items`, `kind=decision`, one page of 100), or when `hypher seal --retire-constraint` is given words, or comes with new rules, and looks up active constraints (`kind=constraint`). The bridge's `seal` tool does the same lookups for `replaces` and `retireConstraints`. The `Stop` hook also sends it before it asks an agent for a save (`section=workstreams`, `limit=1`), to learn whether these files were already saved through another door; the comparison happens on this computer. On a project with the decision ledger enabled, the first save after a branch switch, with no resume in between, sends it too (same two parameters), to learn whether the new branch already has a save this session has not read. Sends no request body.

| Query parameter | What it is | Example | Source |
|---|---|---|---|
| `section` | Ledger section requested by the CLI (`items`, `disputes`, or `workstreams`) | `"items"` | `src/ledger.mjs` |
| `kind` | Optional item filter (`decision` when resolving `--replaces` by words, `constraint` for `--retire-constraint`) | `"decision"` | `src/ledger.mjs` |
| `includeRetired` | Asks for retired items too, so `hypher resume --full` can list the decisions you turned down (`section=items` there only, never at a save or `Stop`) | `"true"` | `src/ledger.mjs` |
| `limit` | Page size (`100` by default, `1` at `Stop` and at a save after a branch switch) | `"100"` | `src/ledger.mjs` |
| `cursor` | Pagination cursor returned by the previous page | `"cursor-1"` | Previous server response |
| `projectId` | Linked Hypher project ID | `"proj_0001"` | `~/.hypher/links.json` |
| `branch` | Current git branch name | `"main"` | `git rev-parse --abbrev-ref HEAD` |

### `POST /api/cli/verdicts`

Sent best-effort at `Stop`, `PreCompact`, and `SessionEnd` (up to 5 queued reports per flush) to record the truth-check verdict from a prior resume receipt. Never includes file names, repository names, or handoff text.

| Field | What it is | Example | Source |
|---|---|---|---|
| `receiptId` | Receipt ID returned by `prepare_handoff` | `"rcpt-0001"` | Prior `prepare_handoff` response |
| `verdict.kind` | Truth-check verdict kind (`identical`, `committed-since`, `ahead`, `edited-since`, `rewritten`, `behind`, `diverged`, `wrong-repository`, `no-baseline`) | `"identical"` | Local `truthCheck` (`vendor/hypher-git.mjs`) |
| `verdict.stop` | Whether the verdict told the agent to pause and inspect | `false` | Local `truthCheck` |
| `verdict.ahead` | Optional commit count ahead of saved commit | `1` | Local `truthCheck` |
| `verdict.behind` | Optional commit count behind saved commit | `0` | Local `truthCheck` |
| `verdict.filesChanged` | Optional count of differing files (count only, never names) | `2` | `verdict.files.length` |
| `verdict.filesUnavailable` | Optional boolean when git could not list differing files | `true` | Local `truthCheck` |
| `verdict.commitMissing` | Optional boolean when saved commit is absent locally | `true` | Local `truthCheck` |
| `verdict.shallow` | Optional boolean when the checkout is a shallow clone | `true` | Local `truthCheck` |

### `DELETE /api/cli/key`

Sent once when you run `hypher uninstall` to revoke this computer's CLI API key on Hypher. Sends no request body.

### `POST /api/mcp`

Every MCP tool call and MCP bridge pass-through is posted as JSON-RPC 2.0 to `/api/mcp`.

- `hypher mcp` calls `tools/list` (`{ "jsonrpc": "2.0", "id": "tools", "method": "tools/list", "params": {} }`) when an MCP client lists tools. That call carries none of your repository or session data.
- For all tool calls sent by this CLI below, the JSON-RPC wrapper is `{ "jsonrpc": "2.0", "id": <number>, "method": "tools/call", "params": { "name": "<tool>", "arguments": { ... } } }`. The tables below list paths starting at `arguments`.

### Tool `prepare_handoff`

Sent on `hypher resume`, `SessionStart`, the MCP bridge's `resume` tool, `resume` prompt or `hypher://handoff` resource, and the bridge's `seal` tool when this session has no local read yet, or when the CLI itself stops the save because this session must resume first (a save the server refuses as out of date, or an earlier save that is still unconfirmed, does not trigger this).

| Field | What it is | Example | Source |
|---|---|---|---|
| `arguments.projectId` | Linked Hypher project ID | `"proj_0001"` | `~/.hypher/links.json` |
| `arguments.destination` | Resuming agent name | `"claude-code"` | Hook caller, MCP `clientInfo.name`, or `HYPHER_AGENT` |
| `arguments.currentRepo.repository` | GitHub `owner/repo` | `"acme/widgets"` | `git remote get-url origin` |
| `arguments.currentRepo.branch` | Current git branch name | `"main"` | `git rev-parse --abbrev-ref HEAD` |
| `arguments.currentRepo.commit` | Current `HEAD` commit SHA | `"0000000000000000000000000000000000000001"` | `git rev-parse HEAD` |
| `arguments.currentRepo.dirty` | Whether uncommitted changes exist | `false` | `git status --porcelain` |
| `arguments.currentRepo.dirtyFingerprint` | Working-tree hash (`tree:<sha>`) when available on clean and dirty resumes | `"tree:1111111111111111111111111111111111111111"` | Temporary git index + `git write-tree` |

### Tool `post_agent_event`

If the CLI loses a save response or receives an unreadable answer, it sends the same tool arguments once more. This applies to both `post_agent_event` and `record_ops`. The retry uses the same explicit or server-derived idempotency key. If the result remains unknown, the CLI records the project ID locally for that branch and requires a successful `hypher resume` before another save.

For both `post_agent_event` and `record_ops`, the server applies the current command allowlist to incoming hook evidence before checking its provenance, even for matches on an older checkpoint. Explicit agent reports remain free-form, secret-scanned claims. Keep sensitive data out of them. A report alone never authorizes a rerun.

Sent on `hypher seal` (and the MCP bridge's `seal` tool) for projects not using the decision ledger.

| Field | What it is | Example | Source |
|---|---|---|---|
| `arguments.kind` | Always `"handoff"` | `"handoff"` | `src/session.mjs` |
| `arguments.source` | Saving agent name | `"claude-code"` | CLI / MCP caller |
| `arguments.projectId` | Linked Hypher project ID | `"proj_0001"` | `~/.hypher/links.json` |
| `arguments.expectedBaseRevision` | Revision this session read before saving | `1` | `~/.hypher/state/worktrees/<hash>.json` |
| `arguments.idempotencyKey` | `"seal-<sha256 prefix>"` derived from the base revision, request body and local session when available | `"seal-0123456789abcdef0123456789abcdef01234567"` | `src/session.mjs` |
| `arguments.body` | Only when the save retires a rule: the next action, each retired rule, and why it went | `"Next: Ship\nRetired rule: \"Small cleanups only\". Why: That job ended"` | Seal input + prior handoff (`vendor/handoffSeal.mjs`) |
| `arguments.proposal.schemaVersion` | Schema version (`1`) | `1` | `vendor/structuredHandoff.mjs` |
| `arguments.proposal.goal` | One-sentence work goal | `"Ship widgets"` | Seal input or prior handoff |
| `arguments.proposal.constraints[]` | Active constraints | `"No network in unit tests"` | Seal input + prior handoff |
| `arguments.proposal.decisions[].decision` | Decision statement | `"Use strict validation"` | Seal input + prior handoff |
| `arguments.proposal.decisions[].reason` | Reason for the decision | `"Catch drift early"` | Seal input + prior handoff |
| `arguments.proposal.decisions[].status` | `"reported"` or `"approved"` | `"reported"` | `vendor/structuredHandoff.mjs` |
| `arguments.proposal.decisions[].sourceRefs[]` | Session label (`"<agent> session on <branch>, <YYYY-MM-DD HH:MM> UTC"`) or capture IDs | `"claude-code session on main, 2026-10-08 14:22 UTC"` | `src/session.mjs` + prior handoff |
| `arguments.proposal.decisions[].supersedes` | Optional text of an earlier decision replaced by this one | `"Keep API plain"` | Seal `--replaces` / `replaces` |
| `arguments.proposal.completed[]` | Reported finished work | `"Updated a.txt"` | Seal input |
| `arguments.proposal.unverified[]` | Work still needing checks | `"Manual check"` | Seal input |
| `arguments.proposal.blockers[]` | Current blockers | `"Waiting on review"` | Seal input |
| `arguments.proposal.nextAction` | One next action for the next session | `"Verify release"` | Seal input |
| `arguments.proposal.sources[].ref` | Session label (`"<agent> session on <branch>, <YYYY-MM-DD HH:MM> UTC"`) or capture reference | `"claude-code session on main, 2026-10-08 14:22 UTC"` | `src/session.mjs` + prior handoff |
| `arguments.proposal.sources[].kind` | Source kind (`"agent_report"`, `"capture"`, or `"agent_event"`) | `"agent_report"` | `vendor/structuredHandoff.mjs` |
| `arguments.proposal.sources[].label` | Optional short human label carried from a prior source | `"Decision capture"` | Prior handoff |
| `arguments.proposal.sources[].sourceId` | Optional Hypher capture or event ID carried from a prior source | `"cap_0001"` | Prior handoff |
| `arguments.proposal.repo.repository` | GitHub `owner/repo` | `"acme/widgets"` | `git remote get-url origin` |
| `arguments.proposal.repo.branch` | Current git branch name | `"main"` | `git rev-parse --abbrev-ref HEAD` |
| `arguments.proposal.repo.commit` | Current `HEAD` commit SHA | `"0000000000000000000000000000000000000001"` | `git rev-parse HEAD` |
| `arguments.proposal.repo.dirty` | Whether uncommitted changes exist | `true` | `git status --porcelain` |
| `arguments.proposal.repo.dirtyFingerprint` | Present only when `dirty` is `true`: `"tree:<sha>"` | `"tree:1111111111111111111111111111111111111111"` | Temporary git index + `git write-tree` |
| `arguments.proposal.evidence[].command` | Reported or hook-captured check command line (never output) | `"npm test"` | Seal `--evidence` / `evidence` or local hook buffer |
| `arguments.proposal.evidence[].exitCode` | Reported or hook-captured integer exit code (`0`–`255`) | `0` | Seal `--evidence` / `evidence` or local hook buffer |
| `arguments.proposal.evidence[].tree` | Working-tree hash when the check or save ran | `"1111111111111111111111111111111111111111"` | Local git tree hash |
| `arguments.proposal.evidence[].capturedBy` | Who captured the check (`"agent"` or `"hook"`) | `"hook"` | `vendor/structuredHandoff.mjs` / `src/evidence.mjs` |
| `arguments.proposal.evidence[].capturedAt` | Timestamp in ms since Unix epoch | `1760000000000` | Local clock (`Date.now()`) |

### Tool `record_ops`

Sent on `hypher seal` (and the MCP bridge's `seal` tool) when the project's decision ledger is on (`prepared.ledgerNote` was present on resume), which includes the first save of a project that starts on the ledger. Checked locally before sending (at most 50 ops, at most 25,000 bytes).

| Field | What it is | Example | Source |
|---|---|---|---|
| `arguments.source` | Saving agent name | `"claude-code"` | CLI / MCP caller |
| `arguments.projectId` | Linked Hypher project ID | `"proj_0001"` | `~/.hypher/links.json` |
| `arguments.baseRevision` | Revision this session read | `2` | `~/.hypher/state/worktrees/<hash>.json` |
| `arguments.idempotencyKey` | Retry key derived from the local session and request, omitted for a manual shell without an ID | `"seal-0123456789abcdef0123456789abcdef01234567"` | `src/localSession.mjs` |
| `arguments.repo.repository` | GitHub `owner/repo` | `"acme/widgets"` | `git remote get-url origin` |
| `arguments.repo.branch` | Current git branch name | `"main"` | `git rev-parse --abbrev-ref HEAD` |
| `arguments.repo.commit` | Current `HEAD` commit SHA | `"0000000000000000000000000000000000000001"` | `git rev-parse HEAD` |
| `arguments.repo.dirty` | Whether uncommitted changes exist | `true` | `git status --porcelain` |
| `arguments.repo.dirtyFingerprint` | Working-tree hash (`"tree:<sha>"`) on ledger seals (clean and dirty trees) | `"tree:1111111111111111111111111111111111111111"` | Temporary git index + `git write-tree` |
| `arguments.ops[].type` | Ledger op type (`decision.add`, `decision.supersede`, `decision.retire`, `decision.amend`, `decision.approve`, `decision.unapprove`, `constraint.add`, `constraint.retire`, `task.upsert`, `task.drop`, `blocker.add`, `blocker.resolve`, `evidence.record`, `dispute.dismiss`, `seal`, `workstream.close`). The raw ops parser accepts `workstream.close`, but the server rejects an agent request containing it. Only the owner can close a branch in Pulse. | `"decision.add"` | `vendor/ledgerSeal.mjs` or raw `ops` |
| `arguments.ops[].id` | Target item ID (`d-N`, `c-N`, `t-N`, `b-N`, or `$n` on `decision.approve`) for `decision.supersede`, `decision.retire`, `decision.amend`, `decision.approve`, `decision.unapprove`, `constraint.retire`, optional `task.upsert`, `task.drop`, `blocker.resolve`, or `dispute.dismiss` | `"d-1"` | Seal `--replaces` / `replaces` or raw `ops` |
| `arguments.ops[].text` | Text for decision, constraint, task, or blocker ops | `"Use strict validation"` | Seal input |
| `arguments.ops[].reason` | Reason for decision add/supersede/retire/amend, constraint retire, or optional dispute dismiss | `"Catch drift early"` | Seal input |
| `arguments.ops[].goal` | Optional work goal for `seal` ops | `"Ship widgets"` | Seal input or carried branch goal |
| `arguments.ops[].nextAction` | Next action for `seal` ops | `"Verify release"` | Seal input |
| `arguments.ops[].status` | Task status (`open`, `unverified`, `done`) for `task.upsert` | `"done"` | Seal input |
| `arguments.ops[].sourceRefs[]` | Optional source labels (`"<agent> session on <branch>, <YYYY-MM-DD HH:MM> UTC"`, up to 8) on `decision.add`, `decision.supersede`, or `constraint.add` | `"claude-code session on main, 2026-10-08 14:22 UTC"` | `src/session.mjs` / `vendor/ledgerSeal.mjs` |
| `arguments.ops[].captureRef` | Capture reference for `decision.approve` | `"cap_0001"` | Seal `ops` |
| `arguments.ops[].command` | Command text for `evidence.record` (never output) | `"npm test"` | Seal `--evidence` / `evidence` or local hook buffer |
| `arguments.ops[].exitCode` | Exit code (`0`–`255`) for `evidence.record` | `0` | Seal `--evidence` / `evidence` or local hook buffer |
| `arguments.ops[].tree` | Working-tree hash for `evidence.record` | `"1111111111111111111111111111111111111111"` | Local git tree hash |
| `arguments.ops[].capturedBy` | Optional capture source (`"hook"` when captured by a Claude Code hook; omitted for `"agent"`) | `"hook"` | `src/evidence.mjs` / `vendor/ledgerSeal.mjs` |
| `arguments.ops[].capturedAt` | Timestamp rounded to the minute (ms since epoch) for `evidence.record` | `1760000000000` | Local clock |

### Tool `acknowledge_handoff`

Sent when the agent or builder runs `hypher ack` or calls the MCP bridge's `acknowledge` tool after reading a handoff.

| Field | What it is | Example | Source |
|---|---|---|---|
| `arguments.projectId` | Linked Hypher project ID | `"proj_0001"` | `~/.hypher/state/worktrees/<hash>.json` |
| `arguments.receiptId` | Receipt ID from `prepare_handoff` | `"rcpt-0001"` | `~/.hypher/state/worktrees/<hash>.json` |
| `arguments.revision` | Revision that was read | `1` | `~/.hypher/state/worktrees/<hash>.json` |
| `arguments.destination` | Resuming agent name | `"claude-code"` | `~/.hypher/state/worktrees/<hash>.json` |

### Tool `list_projects`

Sent when a session starts or an agent resumes in a GitHub repository that has no link on this computer, by `hypher init` and `hypher doctor` there, by `hypher link`, and again when Hypher refuses a saved link. In a Claude Code cloud session (`CLAUDE_CODE_REMOTE=true`) with no saved link, any other hook or a `seal` can send it too. The answer lists your account's projects and the repository each one is linked to. The CLI looks for an exact `owner/repo` match on this computer and keeps only that link, so **this lookup does not send the name of a repository you never linked**. These do send that name: `hypher link`, when it opens the browser page where you pick the project; `hypher init --repo`, which in a terminal on a connected computer finishes by running `hypher link`; `hypher init`, when it opens that page to connect this computer; `hypher approve` and `hypher retire`; a bare `read_ledger` call; and any forwarded call your agent puts it in, such as the `resolve_project_for_repo` call the Cursor plugin's text asks for ([section 10](#10-the-cursor-plugin-init-installs)). Once a link is found, the requests above apply to that repository. `hypher doctor`, and `hypher init` on a computer that already has a key, also send it to verify that Hypher is reachable and that the key works. Sends an empty `arguments` object (`{}`).

| Field | What it is | Example | Source |
|---|---|---|---|
| `arguments` | Empty object `{}` | `{}` | `src/cloud.mjs`, `src/commands/doctor.mjs`, `src/commands/init.mjs` |

## 4. With every request

- `authorization: Bearer <key>` on every authenticated request (omitted on `POST /api/cli/device` when `purpose` is `"connect"`, and on `POST /api/cli/device/token`).
- `user-agent: hypher-cli/<version>` (for example `hypher-cli/0.4.0`).
- `accept: application/json`, plus `content-type: application/json` whenever a request has a body.
- `x-hypher-no-baseline: 1` on `prepare_handoff` calls so the server knows this client handles unobserved Git baselines explicitly.
- As with any HTTPS request, the server and network intermediaries see your caller IP address.

## 5. What your agent sends

`hypher mcp` serves three local tools (`resume`, `seal`, `acknowledge`) that build requests using the code above. Before forwarding a request the bridge drops all request `_meta` fields except a string or number `progressToken`. That keeps host-specific thread and session fields local. Every other MCP tool call, and any other MCP request the bridge does not answer itself, is forwarded to Hypher's `/api/mcp` as the agent sent it, with two further changes to tool arguments. A bare `read_ledger` call with no `projectId` or `repository` gets the current `repository` and `branch`. And when a `repo` or `repository` field anywhere in the call is a URL that holds a user name, token or password, or ends in a query, the bridge removes that part before it sends or logs the call. It does not look for one anywhere else in a forwarded call. Whatever text an agent puts into a forwarded tool call leaves the machine.

The handoff text (goal, constraints, decisions and reasons, completed, unverified, open tasks, blockers, next action, and reported check commands) is written by the agent or passed to `hypher seal`.

Where secret scanning runs (using the shared list in `hypher-web/shared/secretScan.ts` / `vendor/secretScan.mjs`):

- **Before leaving the machine:**
  - `hypher seal` and the MCP `seal` tool scan the whole seal input (`findSecretInValue(seal)` in `src/session.mjs`) and refuse the save with the field name and secret shape, sending none of it.
  - Ledger saves (`record_ops` built by `seal`) also scan every op and `repo` field (`vendor/ledgerOps.mjs`) and refuse locally, sending none of them.
  - Checkpoints scan each file name (`findSecret(name)` in `src/hooks/index.mjs`) and replace any match with `[file name withheld]`. Hook-captured commands and queued checkpoint evidence must also pass the shared safe check-command allowlist (`vendor/checkCommand.mjs`) or are dropped before persistence and before upload.
  - Forwarded MCP calls other than `seal` are not scanned by `hypher mcp` before forwarding.
- **On the Hypher server:**
  - `POST /api/cli/checkpoints` (`hypher-web/shared/handoffCheckpoint.ts`) scans file names and evidence commands and independently enforces the safe check-command allowlist (`hypher-web/shared/checkCommand.ts`).
  - `post_agent_event` scans the full `proposal` (`hypher-web/shared/structuredHandoff.ts`) as well as `title` and `body` (`hypher-web/convex/structuredHandoffs.ts`) and rejects the save without storing it.
  - `record_ops` scans every op and `repo` field (`hypher-web/shared/ledgerOps.ts`) and rejects the call without storing it.

## 6. Your computer's name

`POST /api/cli/device` sends `machineName` during `hypher init`, `hypher link` (also when `hypher init --repo` runs it), `hypher approve` and `hypher retire`. Hypher shows it on the page where you confirm, and uses it to label the API key created for this computer.

By default, `machineName` (`src/env.mjs`) takes `os.hostname()`, strips a trailing `.local`, replaces characters outside `A-Z`, `a-z`, `0-9`, `_`, `.`, `-` with `-`, and caps the result at 60 characters (for example `builder-mac`). On macOS, a computer's host name often contains its owner's name. Set `HYPHER_MACHINE_NAME` before running any of these commands to send a custom label instead.

## 7. What is read and not sent

- **File contents:** hashed locally with `git`, through a temporary index file, to compute `treeHash` / `dirtyFingerprint`. Git stores the hashed files, including untracked files it does not ignore, in the repository's own `.git/objects`. No request carries file contents. After a save, Hypher also keeps them under `refs/hypher/` ([section 8](#8-what-stays-on-your-machine)).
- **`PostToolUse` and `PostToolUseFailure` hook payloads:** Claude Code passes `tool_input`, `tool_response`, and `error` (which can include file contents and command output). For edit tools in Claude Code and Codex, the hook reads only `cwd`, `session_id`, `tool_name` and, in Claude Code, the path of the edited file (`file_path` or `notebook_path`). It uses the path to find the file's checkout and to ask Git whether the file is ignored, and neither stores nor sends it. For Claude Code `Bash`, `extractBashEvidence` (`src/evidence.mjs`) reads only `tool_input.command` (kept only if it matches the single-line check-command and safe-environment allowlist in `vendor/checkCommand.mjs` and passes secret/credential scanning; never rewritten), `tool_response.interrupted` / `is_interrupt`, and the integer exit code parsed from `error` — never `stdout`, `stderr`, or raw `error` text.
- **Hosted tool confirmations:** for `seal`, `post_agent_event` and `record_ops`, the local hook or bridge checks the project and Git snapshot, the type of operation, its result and the returned revision. It stores no tool input or reply text and sends no extra request.
- **Session transcripts and command output:** never read or uploaded by this CLI.
- **Checkout folder path (`worktreePath`):** omitted by this CLI (`src/snapshot.mjs`). Only the standalone helper script `hypher-web/tools/codex-claude-handoff.mjs` calls `handoffRepoSnapshot` (which includes `worktreePath`); this CLI does not call it.

The `privacy` check in `npm run baton:rehearse` (`script/baton/checks.mjs`) plants canary strings in a tracked file, an untracked file, and a transcript, and fails if any canary appears in a request body, a log line, or an outbox file.

## 8. What stays on your machine

Local state lives under `~/.hypher` (or `$HYPHER_HOME`), read from `src/env.mjs` and its callers:

- `bin/hypher` and `lib/` — installed CLI shim and pinned package copy.
- `config.json` — installed version, API base URL, key name and ID, which credential store holds the key, this computer's label, and the path of the Node that ran `init` (never the key itself).
- `links.json` — local mapping of `owner/repo` to Hypher `projectId` and `projectName`, from `hypher link` or from a link you already made in Hypher.
- `manifest.json` — record of files and hooks `hypher init` added, used by `hypher uninstall`.
- `credentials` — mode `0600` file holding the API key only when the credential store is `file` (otherwise the key is stored in the macOS Keychain under service `hypher-cli` / account `api-key`, Linux `libsecret` via `secret-tool`, or provided via `HYPHER_API_KEY`).
- `state/sent.jsonl` — local log of requests sent by this CLI (never the key or pairing codes).
- `state/notices.json` — which problems you were already told about, and when. It can hold the name of a repository you never linked.
- `state/version-check.json` — the newest CLI version Hypher named, and when.
- `state/last-start.json` — timing and status of the newest session start (never a response body or key).
- `state/outbox/`, `state/outbox-meta.json`, and `state/uploaded/` — queued checkpoints with a local owner hash when known, flush timestamps, and last uploaded checkpoint per branch.
- `state/evidence/` — mode `0600` per-session buffer (max 20 entries, 7-day TTL) of allowlisted, secret-scanned check summaries (`command`, `exitCode`, `tree`, `capturedAt`, `branch`; never command output).
- `state/worktrees/` — per-session revision, receipt ID, hook session ID, last handoff snapshot, branch seal baseline, when it was last asked to save, and confirmed hosted revision.
- `state/checkouts/` — one file per checkout, shared by its sessions: how far the files are saved. Holds Git tree and commit hashes, the newest entry of Git's own record of `HEAD` moves (which can name a branch or quote a commit's first line), a hash per session that started or edited there, and when `Stop` last asked.
- `state/cursor/` — one small file per Cursor chat, written by the plugin (repository, remote URL without any credential in it, branch, commit, project ID, and whether a handoff was saved). Removed after about a day.
- `state/saves/` — per-session time of the last seal Hypher accepted. For a Cursor bridge without a chat ID, a second time marker uses a hash of the Git root and the exact successful tool reply. It stores no reply text.
- `state/throttle/` — per-session timestamps for the `PostToolUse` 10 s / 60 s windows.
- `state/verdicts/` — queued truth-check verdict reports waiting for the next `Stop`/`PreCompact`/`SessionEnd` flush.
- `state/cloud/` — cloud session repository-link cache and checkpoint upload throttle.
- `state/switches/` — a random marker per switched Claude conversation, keyed by a hash of the old session ID. An older bridge then directs the agent to the shell. On `/clear`, also one note per checkout and branch. If the conversation has unsaved edits of its own, it holds the Git tree, commit and latest `HEAD` move from before them, the time, and when and at which tree it was last asked to save. The conversation that starts next takes it, within two minutes. It carries no save confirmation.
- `state/hook-errors.log` — local error log if a hook throws unexpectedly.

Session files use a hash of the checkout path, host and session ID when supplied.
A bridge without an ID uses its own connection. A manual shell without an ID
uses the checkout path alone. The raw host ID stays local. A retry key depends
on both the session and the request, so different sessions can save the same words without sharing a retry. The
session files can remain on disk after the conversation ends. The evidence
age limit applies when the CLI reads the buffer.

In each repository where you save, `refs/hypher/` holds **a local copy of the working tree at the last save on each branch, including untracked files that git does not ignore**. Hypher never pushes it. A mirror remote, or a push rule that covers all refs, would push it, and `hypher doctor` warns about those. `hypher uninstall` leaves these refs in place and prints the command that deletes them.

`hypher init --repo` also keeps the original bytes of the files it changed in `hypher-repo-kit.json`, inside that repository's git directory, so `hypher uninstall --repo` can restore them.

## 9. Not covered by this page

This page covers only `@litterthanlit/hypher-cli`, its hooks, and `hypher mcp`. It does not cover:

- the Cursor plugin installed another way (`extensions/cursor`); [section 10](#10-the-cursor-plugin-init-installs) covers the copy `hypher init` installs,
- the browser extension (`hypher-extension`),
- the Hypher web app (`hypher-web`),
- npm: `npx`, and the script `hypher init --repo` writes, download this package from the npm registry,
- the standalone repo helper `hypher-web/tools/codex-claude-handoff.mjs` (which calls `handoffRepoSnapshot` and includes `worktreePath`), or
- any agent connected directly to Hypher's `/api/mcp` server without this CLI (that agent sends whatever arguments it chooses, and the server accepts `repo.worktreePath` if supplied).

## 10. The Cursor plugin `init` installs

From 0.6.0. When `hypher init` finds Cursor, it installs a plugin whose two hooks send their own requests. These go straight to Hypher, so they are **not** in `sent.jsonl`. The agent's own tool calls go through `hypher mcp` and are.

| When | Request | What it carries |
|---|---|---|
| A chat starts, and again when it ends if no linked project was found at the start | `list_projects` | Nothing about the repository. The match is made on this computer |
| A chat starts in a linked repository | `get_project_context` | The project's ID |
| A chat of 5 seconds or more ends in a linked repository | One handoff to Hypher's agent events | `owner/repo`, branch, commit, project name, why and how long the chat ran, and up to 30 changed file names with their git status. A name that looks like a secret becomes `[file name withheld]` |

In a repository nobody linked, or one linked to two projects, the two hooks send only `list_projects`. File contents, diffs and command output are never sent. When a chat ends, the hook skips the handoff if that chat already saved. It checks the matching chat’s acceptance time and, if available, the end of Cursor's transcript on this computer. For a `seal` from a bridge without a chat ID, the plugin checks a structured tool reply against the local hash and time marker. A missing match can leave an extra activity entry. The transcript is never sent.

The plugin also installs instructions for the agent: a rule, skills, the `/hypher-brief` and `/hypher-handoff` commands, and the text the start hook gives when it could not load the project. They can ask the agent to call `resolve_project_for_repo` with the repository's `owner/repo` and branch, **also when nobody linked that repository**. For a remote that is not on GitHub, the start hook's text gives the remote URL instead, without any credential in it. In a linked repository they can then ask for `get_project_context`, `get_current_state`, `get_next_move`, `get_synthesis_input`, `write_project_memory` (a project note the agent writes), and `post_agent_event` with a summary the agent writes, the repository, branch and commit. If you run `/hypher-handoff` in a repository nobody linked, the agent can send that `post_agent_event` too, and **Hypher stores it** in your account without a project. `hypher mcp` forwards these calls as [section 5](#5-what-your-agent-sends) says.

### `POST /api/agent/events`

The handoff a Cursor chat ends with. When the hook has a sign-in token instead of a key, the same fields go through the `post_agent_event` tool, with the project's ID.

| Field | What it is | Example |
|---|---|---|
| `source` | Always `cursor` | `"cursor"` |
| `kind` | Always `handoff` | `"handoff"` |
| `title` | A fixed sentence with the repository name | `"Cursor session ended (acme/widgets)"` |
| `body` | Repository, branch, commit, why and how long the chat ran, changed file names | `"Branch: main"` |
| `repo` | GitHub `owner/repo` | `"acme/widgets"` |
| `branch` | Current git branch name | `"main"` |
| `commitSha` | Current `HEAD` commit SHA | `"0000000000000000000000000000000000000001"` |
| `project` | The linked project's name | `"Widgets"` |

## 11. This page and the code

`packages/hypher-cli/test/whatLeaves.test.mjs` fails whenever this CLI sends a route, MCP tool, or request field that this page does not list. For section 10 it checks only that the route is listed. This page ships inside `@litterthanlit/hypher-cli` beside the exact version of the code it describes.
