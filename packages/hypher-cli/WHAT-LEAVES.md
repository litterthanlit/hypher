# What leaves your machine

This page lists every request `@litterthanlit/hypher-cli` sends to Hypher, field by field.

## 1. In short

- **Sent:** GitHub repository name (`owner/repo`), branch name, commit hash, working-tree hash, changed file names (up to 200 per checkpoint), timestamps, agent name, truth-check verdict counts and flags, your computer's host name when connecting, and the handoff or ledger text you or your agent write.
- **Never sent by this CLI:** file contents, diffs, command output, session transcripts, hook tool inputs, or your checkout's folder path.
- **See it yourself:** run `hypher status --last` to print the newest request body, or inspect `~/.hypher/state/sent.jsonl`.

## 2. See it yourself

Every network request in this CLI passes through one function (`send` in `src/api.mjs`). Before returning, it appends one JSON line to `~/.hypher/state/sent.jsonl` (or `$HYPHER_HOME/state/sent.jsonl`) with the timestamp, HTTP method, route, request body, HTTP status, and error category if the call failed. The API key is never written to that file.

- `hypher status --last` prints the newest valid line of `sent.jsonl`.
- A single log line is capped at 20,000 bytes; longer requests are recorded as a valid JSON line with `truncated` and `bodyStart`.
- When `sent.jsonl` exceeds 1,000,000 bytes, it is trimmed to its newest 200 lines.

## 3. Every request

All requests go to `https://www.hypher.app` by default (or `HYPHER_API_URL`, which must be `https://` unless pointing at loopback `127.0.0.1`, `localhost`, or `[::1]`).

### `POST /api/cli/device`

Sent once when you run `hypher init` (without a key), `hypher link` (with a key), or `hypher approve` / `hypher retire` (with a key) to start browser confirmation on `/connect`.

| Field | What it is | Example | Source |
|---|---|---|---|
| `purpose` | Why confirmation was requested (`connect`, `link`, `approve`, or `retire`) | `"connect"` | CLI command (`src/device.mjs`) |
| `machineName` | Short label for this computer | `"builder-mac"` | `HYPHER_MACHINE_NAME` or `os.hostname()` (`src/env.mjs`) |
| `repository` | GitHub `owner/repo` (for `link`, `approve`, or `retire`) | `"acme/widgets"` | `git remote get-url origin` |
| `projectId` | Linked Hypher project ID (when linked locally, for `approve` / `retire`) | `"proj_0001"` | `~/.hypher/links.json` |
| `itemId` | Ledger display ID (`d-N` or `c-N`, for `approve` / `retire`) | `"d-1"` | CLI positional argument |
| `branch` | Current git branch name (for `approve` / `retire`) | `"main"` | `git rev-parse --abbrev-ref HEAD` |
| `reason` | Optional retirement reason (secret-scanned locally before sending, for `retire`) | `"Superseded"` | `--reason` flag on `hypher retire` |

### `POST /api/cli/device/token`

Polled without an API key while waiting for you to click Approve in the browser during `hypher init`, `hypher link`, `hypher approve`, or `hypher retire`.

| Field | What it is | Example | Source |
|---|---|---|---|
| `deviceCode` | Temporary pairing code issued by `/api/cli/device` | `"dev-code-0001"` | Response from `POST /api/cli/device` |

### `POST /api/cli/checkpoints`

Sent when the outbox flushes: at `SessionStart`, `PreCompact`, `SessionEnd`, throttled at `Stop`, before a `seal` that carries hook-captured evidence, and after checkpoints in cloud sessions (`CLAUDE_CODE_REMOTE=true`). Checkpoints are queued at `SessionStart`, `PostToolUse` (at most every 10 s for file edits and 60 s for non-check commands; allowlisted check commands bypass the 60 s throttle), `PostToolUseFailure` (only for allowlisted Bash check commands), `Stop`, `PreCompact`, and `SessionEnd`.

The server refuses any key outside this list (`hypher-web/shared/handoffCheckpoint.ts`) and keeps only the latest checkpoint per repository and branch. At most **200** file names (`MAX_FILES = 200` in `src/hooks/index.mjs`) are included; any file name that matches a secret shape is replaced with `[file name withheld]`. At most **3** recent allowlisted, secret-scanned check summaries (`evidence[]`) are attached when present; command output (`stdout`, `stderr`, raw `error` text) is never read or sent.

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
| `evidence[].command` | Optional allowlisted, secret-scanned check command line (max 3, never output) | `"npm test"` | `PostToolUse` / `PostToolUseFailure` Bash hook (`src/evidence.mjs`) |
| `evidence[].exitCode` | Integer exit code (`0`–`255`) | `0` | `0` on `PostToolUse`, parsed integer `1`–`255` on `PostToolUseFailure` |
| `evidence[].tree` | Working-tree hash when the check finished | `"1111111111111111111111111111111111111111"` | Local git tree hash |
| `evidence[].capturedBy` | Always `"hook"` for checkpoint evidence | `"hook"` | `src/evidence.mjs` |
| `evidence[].capturedAt` | Check completion timestamp in milliseconds since Unix epoch | `1760000000000` | Local clock (`Date.now()`) |

### `GET /api/cli/checkpoints`

Sent once per `resume` (including `SessionStart`) to fetch the latest checkpoint for this repository and branch. Sends no request body.

| Query parameter | What it is | Example | Source |
|---|---|---|---|
| `repository` | GitHub `owner/repo` | `"acme/widgets"` | `git remote get-url origin` |
| `branch` | Current git branch name | `"main"` | `git rev-parse --abbrev-ref HEAD` |

### `GET /api/cli/ledger`

Sent when you run `hypher resume --full` on a project with the decision ledger enabled, or when `hypher seal --replaces "<words>"` looks up active decision IDs. Sends no request body.

| Query parameter | What it is | Example | Source |
|---|---|---|---|
| `section` | Ledger section (`active`, `workstream`, `disputes`, `retired`, or `all`) | `"all"` | `src/ledger.mjs` |
| `kind` | Optional item filter (e.g. `decision`) | `"decision"` | `src/ledger.mjs` |
| `limit` | Page size (up to 100) | `"100"` | `src/ledger.mjs` |
| `cursor` | Pagination cursor returned by the previous page | `"cursor-1"` | Previous server response |
| `projectId` | Linked Hypher project ID | `"proj_0001"` | `~/.hypher/links.json` |
| `branch` | Current git branch name | `"main"` | `git rev-parse --abbrev-ref HEAD` |

### `POST /api/cli/verdicts`

Sent best-effort at `Stop`, `PreCompact`, and `SessionEnd` (up to 5 queued reports per flush) to record the truth-check verdict from a prior resume receipt. Never includes file names, repository names, or handoff text.

| Field | What it is | Example | Source |
|---|---|---|---|
| `receiptId` | Receipt ID returned by `prepare_handoff` | `"rcpt-0001"` | Prior `prepare_handoff` response |
| `verdict.kind` | Truth-check verdict kind (`identical`, `committed-since`, `ahead`, `edited-since`, `rewritten`, `behind`, `diverged`, `wrong-repository`, `different-branch`, `unverified`) | `"identical"` | Local `truthCheck` (`vendor/hypher-git.mjs`) |
| `verdict.stop` | Whether the verdict told the agent to pause and inspect | `false` | Local `truthCheck` |
| `verdict.ahead` | Optional commit count ahead of saved commit | `1` | Local `truthCheck` |
| `verdict.behind` | Optional commit count behind saved commit | `0` | Local `truthCheck` |
| `verdict.filesChanged` | Optional count of differing files (count only, never names) | `2` | `verdict.files.length` |
| `verdict.filesUnavailable` | Optional boolean when git could not list differing files | `true` | Local `truthCheck` |
| `verdict.commitMissing` | Optional boolean when saved commit is absent locally | `true` | Local `truthCheck` |
| `verdict.shallow` | Optional boolean when the checkout is a shallow clone | `true` | Local `truthCheck` |

### `POST /api/cli/human`

Sent when an interactive macOS terminal unlocks your Touch ID human presence token (`hyh_…` in Keychain) during `hypher approve`, `hypher retire`, `hypher dont`, or `hypher seed`. Secret-scanned locally before sending.

| Field | What it is | Example | Source |
|---|---|---|---|
| `action` | Human ledger action (`approve`, `retire`, `dont`, or `seed`) | `"approve"` | CLI command |
| `projectId` | Optional linked Hypher project ID | `"proj_0001"` | `~/.hypher/links.json` |
| `repository` | Optional GitHub `owner/repo` | `"acme/widgets"` | `git remote get-url origin` |
| `branch` | Optional current git branch name | `"main"` | `git rev-parse --abbrev-ref HEAD` |
| `itemId` | Ledger display ID (`d-N` or `c-N`, for `approve` / `retire`) | `"d-1"` | CLI positional argument |
| `reason` | Optional retirement reason (for `retire`) | `"Superseded"` | `--reason` flag on `hypher retire` |
| `text` | Standing constraint text (for `dont`) | `"Never store tokens in plain files"` | CLI positional argument |
| `rules[]` | Candidate constraint lines approved by the builder (for `seed`) | `"Always validate request bodies"` | `src/seedRules.mjs` |

### `POST /api/cli/capture`

Sent when you run `hypher note`, `hypher dont` (without Touch ID), or `hypher seed` (without Touch ID), authenticated with this computer's `hyp_` API key. Secret-scanned locally before sending; never mints `origin: "human"`.

| Field | What it is | Example | Source |
|---|---|---|---|
| `kind` | Capture kind (`note`, `constraint`, or `seed`) | `"note"` | CLI command |
| `projectId` | Optional linked Hypher project ID | `"proj_0001"` | `~/.hypher/links.json` |
| `repository` | Optional GitHub `owner/repo` | `"acme/widgets"` | `git remote get-url origin` |
| `branch` | Optional current git branch name (for `constraint` / `seed`) | `"main"` | `git rev-parse --abbrev-ref HEAD` |
| `text` | Note or constraint text (for `note` / `constraint`) | `"Webhook needs raw body buffer"` | CLI positional argument |
| `rules[]` | Candidate constraint lines confirmed by the builder (for `seed`) | `"Always validate request bodies"` | `src/seedRules.mjs` |

### `DELETE /api/cli/key`

Sent once when you run `hypher uninstall` to revoke this computer's CLI API key (and any paired Touch ID human presence token) on Hypher. Sends no request body.

### `POST /api/mcp`

Every MCP tool call and MCP bridge pass-through is posted as JSON-RPC 2.0 to `/api/mcp`.

- `hypher mcp` calls `tools/list` (`{ "jsonrpc": "2.0", "id": "tools", "method": "tools/list", "params": {} }`) when an MCP client lists tools. That call carries none of your repository or session data.
- For all tool calls sent by this CLI below, the JSON-RPC wrapper is `{ "jsonrpc": "2.0", "id": <number>, "method": "tools/call", "params": { "name": "<tool>", "arguments": { ... } } }`. The tables below list paths starting at `arguments`.

### Tool `prepare_handoff`

Sent on `hypher resume`, `SessionStart`, and the MCP bridge's `resume` tool or `hypher://handoff` resource.

| Field | What it is | Example | Source |
|---|---|---|---|
| `arguments.projectId` | Linked Hypher project ID | `"proj_0001"` | `~/.hypher/links.json` |
| `arguments.destination` | Resuming agent name | `"claude-code"` | Hook caller, MCP `clientInfo.name`, or `HYPHER_AGENT` |
| `arguments.currentRepo.repository` | GitHub `owner/repo` | `"acme/widgets"` | `git remote get-url origin` |
| `arguments.currentRepo.branch` | Current git branch name | `"main"` | `git rev-parse --abbrev-ref HEAD` |
| `arguments.currentRepo.commit` | Current `HEAD` commit SHA | `"0000000000000000000000000000000000000001"` | `git rev-parse HEAD` |
| `arguments.currentRepo.dirty` | Whether uncommitted changes exist | `false` | `git status --porcelain` |
| `arguments.currentRepo.dirtyFingerprint` | Present only when `dirty` is `true`: `"tree:<sha>"` | `"tree:1111111111111111111111111111111111111111"` | Temporary git index + `git write-tree` |

### Tool `post_agent_event`

Sent on `hypher seal` (and the MCP bridge's `seal` tool) for projects not using the decision ledger, or for a project's first handoff.

| Field | What it is | Example | Source |
|---|---|---|---|
| `arguments.kind` | Always `"handoff"` | `"handoff"` | `src/session.mjs` |
| `arguments.source` | Saving agent name | `"claude-code"` | CLI / MCP caller |
| `arguments.projectId` | Linked Hypher project ID | `"proj_0001"` | `~/.hypher/links.json` |
| `arguments.expectedBaseRevision` | Revision this session read before saving | `1` | `~/.hypher/state/worktrees/<hash>.json` |
| `arguments.idempotencyKey` | `"seal-<sha256 prefix>"` derived from base revision and request body | `"seal-0123456789abcdef0123456789abcdef01234567"` | `src/session.mjs` |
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

Sent on `hypher seal` (and the MCP bridge's `seal` tool) when the project's decision ledger is on (`prepared.ledgerNote` was present on resume). Checked locally before sending (at most 50 ops, at most 25,000 bytes).

| Field | What it is | Example | Source |
|---|---|---|---|
| `arguments.source` | Saving agent name | `"claude-code"` | CLI / MCP caller |
| `arguments.projectId` | Linked Hypher project ID | `"proj_0001"` | `~/.hypher/links.json` |
| `arguments.baseRevision` | Revision this session read | `2` | `~/.hypher/state/worktrees/<hash>.json` |
| `arguments.idempotencyKey` | `"seal-<sha256 prefix>"` derived from base revision and ops | `"seal-0123456789abcdef0123456789abcdef01234567"` | `src/session.mjs` |
| `arguments.repo.repository` | GitHub `owner/repo` | `"acme/widgets"` | `git remote get-url origin` |
| `arguments.repo.branch` | Current git branch name | `"main"` | `git rev-parse --abbrev-ref HEAD` |
| `arguments.repo.commit` | Current `HEAD` commit SHA | `"0000000000000000000000000000000000000001"` | `git rev-parse HEAD` |
| `arguments.repo.dirty` | Whether uncommitted changes exist | `true` | `git status --porcelain` |
| `arguments.repo.dirtyFingerprint` | Present only when `dirty` is `true`: `"tree:<sha>"` | `"tree:1111111111111111111111111111111111111111"` | Temporary git index + `git write-tree` |
| `arguments.ops[].type` | Ledger op type (`workstream.goal`, `workstream.next`, `decision.add`, `decision.replace`, `decision.retire`, `decision.amend`, `decision.approve`, `constraint.add`, `constraint.retire`, `task.upsert`, `task.drop`, `blocker.add`, `blocker.resolve`, `evidence.record`) | `"decision.add"` | `vendor/ledgerSeal.mjs` or raw `ops` |
| `arguments.ops[].text` | Text for goal, next action, decision, constraint, task, or blocker ops | `"Use strict validation"` | Seal input |
| `arguments.ops[].reason` | Reason for decision add/replace/retire/amend or constraint retire | `"Catch drift early"` | Seal input |
| `arguments.ops[].replaces` | ID of decision replaced by `decision.replace` | `"d-1"` | Seal `--replaces` / `replaces` |
| `arguments.ops[].id` | Item ID for retire, amend, approve, drop, or resolve ops | `"d-1"` | Seal `ops` |
| `arguments.ops[].status` | Task status (`open`, `unverified`, `done`) for `task.upsert` | `"done"` | Seal input |
| `arguments.ops[].sourceRefs[]` | Session labels or capture IDs backing a decision or constraint | `"claude-code session on main, 2026-10-08 14:22 UTC"` | `src/session.mjs` |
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

### Tool `resolve_project_for_repo`

Sent by `hypher link` and by cloud sessions (`CLAUDE_CODE_REMOTE=true`) when looking up whether a human already linked this repository in Hypher.

| Field | What it is | Example | Source |
|---|---|---|---|
| `arguments.repo` | GitHub `owner/repo` | `"acme/widgets"` | `git remote get-url origin` |

### Tool `search_ledger`

Sent when you run `hypher search "<query>" [--retired] [--all]` to search ledger decisions, constraints, goals, tasks, and blockers.

| Field | What it is | Example | Source |
|---|---|---|---|
| `arguments.query` | Search words or phrase | `"OAuth"` | CLI positional argument |
| `arguments.projectId` | Optional linked Hypher project ID (omitted with `--all`) | `"proj_0001"` | `~/.hypher/links.json` |
| `arguments.repository` | Optional GitHub `owner/repo` when unlinked locally (omitted with `--all`) | `"acme/widgets"` | `git remote get-url origin` |
| `arguments.includeRetired` | Optional boolean (`true` when `--retired` is set) | `true` | `--retired` flag |

### Tool `list_projects`

Sent once when you run `hypher doctor` (or when `hypher init` checks whether an existing stored key is still accepted) to verify that Hypher is reachable and that this computer's API key works. Sends an empty `arguments` object (`{}`).

| Field | What it is | Example | Source |
|---|---|---|---|
| `arguments` | Empty object `{}` | `{}` | `src/commands/doctor.mjs`, `src/commands/init.mjs` |

## 4. With every request

- `authorization: Bearer <key>` on every authenticated request (omitted on `POST /api/cli/device` when `purpose` is `"connect"`, and on `POST /api/cli/device/token`; `POST /api/cli/human` sends the biometric-gated `hyh_…` token instead of `hyp_…`).
- `user-agent: hypher-cli/<version>` (for example `hypher-cli/0.4.0`).
- `accept: application/json`, plus `content-type: application/json` whenever a request has a body.
- As with any HTTPS request, the server and network intermediaries see your caller IP address.

## 5. What your agent sends

`hypher mcp` serves three local tools (`resume`, `seal`, `acknowledge`) that build requests using the code above. Every other MCP tool call from your agent is forwarded to Hypher's `/api/mcp` as the agent sent it (except a bare `read_ledger` call with no `projectId` or `repository`, to which the bridge adds the current `repository` and `branch`). Whatever text an agent puts into a forwarded tool call leaves the machine.

The handoff text (goal, constraints, decisions and reasons, completed, unverified, open tasks, blockers, next action, and reported check commands) is written by the agent or passed to `hypher seal`.

Where secret scanning runs (using the shared list in `hypher-web/shared/secretScan.ts` / `vendor/secretScan.mjs`):

- **Before leaving the machine:**
  - `hypher seal` and the MCP `seal` tool scan the whole seal input (`findSecretInValue(seal)` in `src/session.mjs`) and refuse the save with the field name and secret shape, sending nothing.
  - `hypher note`, `hypher dont`, `hypher retire --reason`, and `hypher seed` scan their text locally and refuse secrets before sending anything.
  - Ledger saves (`record_ops` built by `seal`) also scan every op and `repo` field (`vendor/ledgerOps.mjs`) and refuse locally, sending nothing.
  - Checkpoints scan each file name (`findSecret(name)` in `src/hooks/index.mjs`) and replace any match with `[file name withheld]`.
  - Forwarded MCP calls other than `seal` are not scanned by `hypher mcp` before forwarding.
- **On the Hypher server:**
  - `post_agent_event` scans the full `proposal` (`hypher-web/shared/structuredHandoff.ts`) as well as `title` and `body` (`hypher-web/convex/structuredHandoffs.ts`) and rejects the save without storing it.
  - `record_ops`, `/api/cli/human`, and `/api/cli/capture` scan every text field and reject matches without storing them.

## 6. Your computer's name

`POST /api/cli/device` sends `machineName` during `hypher init` and `hypher link` so Hypher can label the API key created for this computer.

By default, `machineName` (`src/env.mjs`) takes `os.hostname()`, strips a trailing `.local`, replaces characters outside `A-Z`, `a-z`, `0-9`, `_`, `.`, `-` with `-`, and caps the result at 60 characters (for example `builder-mac`). On macOS, a computer's host name often contains its owner's name. Set `HYPHER_MACHINE_NAME` before running `hypher init` or `hypher link` to send a custom label instead.

## 7. What is read and not sent

- **File contents:** hashed locally with `git` into a temporary index file to compute `treeHash` / `dirtyFingerprint`. File contents never leave the machine (except concise bullet rules you explicitly review and confirm during `hypher seed`).
- **`PostToolUse` and `PostToolUseFailure` hook payloads:** Claude Code passes `tool_input`, `tool_response`, and `error` (which can include file contents and command output). For edit tools, `postToolUse` in `src/hooks/index.mjs` reads only `cwd` and `tool_name`. For `Bash`, `extractBashEvidence` (`src/evidence.mjs`) reads only `tool_input.command` (kept only if it matches the single-line check-command allowlist and passes secret/credential scanning), `tool_response.interrupted` / `is_interrupt`, and the integer exit code parsed from `error` — never `stdout`, `stderr`, or raw `error` text.
- **Session transcripts and command output:** never read or uploaded by this CLI.
- **Checkout folder path (`worktreePath`):** omitted by this CLI (`src/snapshot.mjs`). Only the standalone helper script `hypher-web/tools/codex-claude-handoff.mjs` calls `handoffRepoSnapshot` (which includes `worktreePath`); this CLI does not call it.

The `privacy` check in `npm run baton:rehearse` (`script/baton/checks.mjs`) plants canary strings in a tracked file, an untracked file, and a transcript, and fails if any canary appears in a request body, a log line, or an outbox file.

## 8. What stays on your machine

Local state lives under `~/.hypher` (or `$HYPHER_HOME`), read from `src/env.mjs` and its callers:

- `bin/hypher` and `lib/` — installed CLI shim and pinned package copy.
- `config.json` — installed version, API base URL, and key name (never the key itself).
- `links.json` — local mapping of `owner/repo` to Hypher `projectId` and `projectName`.
- `manifest.json` — record of files and hooks `hypher init` added, used by `hypher uninstall`.
- `credentials` — mode `0600` file holding the `hyp_…` API key only when the credential store is `file` (otherwise stored in the macOS Keychain under service `hypher-cli` / account `api-key`, Linux `libsecret` via `secret-tool`, or provided via `HYPHER_API_KEY`). On macOS, the Touch ID human presence token (`hyh_…`) is stored separately in Keychain under service `com.hypher.cli.human-presence` with `kSecAccessControlBiometryCurrentSet` (never in `~/.hypher/credentials` or any plain file) and removed on `hypher uninstall`.
- `state/sent.jsonl` — local log of requests sent by this CLI (never the key).
- `state/last-start.json` — timing and status of the newest session start (never a response body or key).
- `state/outbox/`, `state/outbox-meta.json`, and `state/uploaded/` — queued checkpoints, flush timestamps, and last uploaded checkpoint per branch.
- `state/evidence/` — mode `0600` per-worktree buffer (max 20 entries, 7-day TTL) of allowlisted, secret-scanned check summaries (`command`, `exitCode`, `tree`, `capturedBy`, `capturedAt`, `branch`; never command output).
- `state/worktrees/` — per-worktree revision, receipt ID, last handoff snapshot, and branch seal baseline.
- `state/throttle/` — per-worktree timestamps for the `PostToolUse` 10 s / 60 s windows.
- `state/verdicts/` — queued truth-check verdict reports waiting for the next `Stop`/`PreCompact`/`SessionEnd` flush.
- `state/cloud/` — cloud session repository-link cache and checkpoint upload throttle.
- `state/hook-errors.log` — local error log if a hook throws unexpectedly.

## 9. Not covered by this page

This page covers only `@litterthanlit/hypher-cli`, its hooks, and `hypher mcp`. It does not cover:

- the Cursor plugin (`extensions/cursor`),
- the browser extension (`hypher-extension`),
- the Hypher web app (`hypher-web`),
- the standalone repo helper `hypher-web/tools/codex-claude-handoff.mjs` (which calls `handoffRepoSnapshot` and includes `worktreePath`), or
- any agent connected directly to Hypher's `/api/mcp` server without this CLI (that agent sends whatever arguments it chooses, and the server accepts `repo.worktreePath` if supplied).

## 10. This page and the code

`packages/hypher-cli/test/whatLeaves.test.mjs` fails whenever this CLI sends a route, MCP tool, or request field that this page does not list, and this page ships inside `@litterthanlit/hypher-cli` beside the exact version of the code it describes.
