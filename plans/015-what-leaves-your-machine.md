# Plan 015: A page that says what leaves the builder's machine, field by field, and a test that keeps it true

> **Executor instructions**: Follow this plan step by step. Run every
> verification command and confirm the expected result before moving to the
> next step. If anything in the "STOP conditions" section occurs, stop and
> report — do not improvise. When done, update the status row for this plan
> in `plans/README.md` — unless a reviewer dispatched you and told you they
> maintain the index. Read `VERIFY.md`, `REVIEW.md`, and `AGENTS.md` first.
>
> **Drift check (run first)**: `git diff --stat 9419b4e..HEAD -- packages/hypher-cli/src packages/hypher-cli/package.json packages/hypher-cli/README.md hypher-web/shared/handoffCheckpoint.ts hypher-web/shared/structuredHandoff.ts`
> Changes there are expected (plans 010, 012, 014 and the evidence work touch
> the CLI). This page describes the code **as it is when you write it**, so
> re-read every file named under "Current state" instead of trusting the
> excerpts. A mismatch is not a STOP condition here; a request this plan
> does not mention is something to document.

## Status

- **Priority**: P1
- **Effort**: M
- **Risk**: LOW (one new document, one new test, one line in the package's file list)
- **Depends on**: none. See "Order with other plans" for 014
- **Category**: direction
- **Planned at**: commit `9419b4e`, 2026-11-18

## Why this matters

Hypher asks a builder to install a tool that runs on every turn of their
coding agent and talks to a server. The promise is one sentence
(`docs/PRODUCT.md`): "Only hashes, file names, repository and commit
identity, and the handoff text the agent writes leave the machine." A pilot
has no way to check that sentence except by reading the source.

The review of November 12, 2026 (`docs/PLAN.md`, open question 4) asked
for a page that says what leaves the machine, and recommended it exist "before M3b uploads any of the user's own words". On November 18 the
owner moved evidence capture up, which will send command lines. The page
has to exist first, and it has to stay true as that work lands.

Two things in the code today are not in the one-sentence promise, and a
builder would want to know both:

- the computer's name is sent when it connects (see below);
- an agent that calls a Hypher tool sends whatever text it puts in the call.

The page says these plainly. A page that only repeats the sentence is the
thing this plan must not produce.

## Current state

Read at `9419b4e`. Re-read each before writing.

### One function sends everything (`packages/hypher-cli/src/api.mjs`)

```js
/**
 * The only code that talks to Hypher. Every request goes through `send`, which
 * appends what it sent (never the key) to a local log, so `hypher status --last`
 * can show exactly what left the machine.
 */
...
  async function send(method, route, { body, auth = true, timeoutMs: perCall } = {}) {
    const url = `${base}${route}`;
    const headers = { accept: "application/json", "user-agent": `hypher-cli/${CLI_VERSION}` };
    if (body !== undefined) headers["content-type"] = "application/json";
    if (auth && key) headers.authorization = `Bearer ${key}`;
    const payload = body === undefined ? undefined : JSON.stringify(body);
    logSent(env, { at: Date.now(), method, route, body: body ?? null });
```

`client.tool(name, args)` and `client.mcpRaw(message)` are built on `send`
and post to `/api/mcp`. The log is `paths(env).sentLog`, trimmed to about
20,000 bytes; `lastSent` in `src/commands/status.mjs` reads its newest line.

### The requests found at `9419b4e`

| Call site | Request | What it carries |
|---|---|---|
| `src/device.mjs:32` | `POST /api/cli/device` | `purpose`, `machineName`, and `repository` when linking |
| `src/device.mjs:49` | `POST /api/cli/device/token` | `deviceCode` |
| `src/outbox.mjs:111` | `POST /api/cli/checkpoints` | a checkpoint (below) |
| `src/session.mjs:112` | `GET /api/cli/checkpoints?repository=…&branch=…` | repository and branch, in the address |
| `src/ledger.mjs:15` | `GET /api/cli/ledger?…` | `section`, `kind`, `limit`, `cursor`, `projectId`, `branch`, in the address |
| `src/commands/uninstall.mjs:102` | `DELETE /api/cli/key` | nothing but the key |
| `src/session.mjs:111` | tool `prepare_handoff` | `projectId`, `destination`, `currentRepo` |
| `src/session.mjs:296` | tool `post_agent_event` | `kind`, `source`, `projectId`, `proposal`, `expectedBaseRevision`, `idempotencyKey` |
| `src/session.mjs:418` | tool `record_ops` | built by `checkLedgerCall` in `vendor/ledgerSeal.mjs` |
| `src/commands/ack.mjs:23` | tool `acknowledge_handoff` | read the call |
| `src/commands/link.mjs:43`, `src/cloud.mjs:86` | tool `resolve_project_for_repo` | `repo` |
| `src/commands/mcp.mjs:213` | `tools/list` | nothing of the builder's |
| `src/commands/mcp.mjs:245` | whatever the agent's MCP client sent | see "The bridge" |

Plan 014, if merged, adds `POST /api/cli/verdicts`.

### A checkpoint (`src/hooks/index.mjs`, `recordCheckpoint`)

```js
  const changedFiles = snapshot.changedFiles
    .slice(0, MAX_FILES)
    .map((name) => (findSecret(name) ? "[file name withheld]" : name));
  return enqueue({
    kind: "checkpoint",
    key: `${snapshot.repository.toLowerCase()}#${snapshot.branch}`,
    body: {
      repository: snapshot.repository,
      branch: snapshot.branch,
      commit: snapshot.commit,
      treeHash: snapshot.tree,
      dirty: snapshot.dirty,
      changedFiles: [...new Set(changedFiles)],
      source: agent,
      event,
      capturedAt: now,
    },
  }, { env, now });
```

The server refuses any other key (`hypher-web/shared/handoffCheckpoint.ts`,
`ALLOWED`) and keeps only the latest checkpoint per repository and branch.

### What a save and a resume say about the repository (`src/snapshot.mjs`)

```js
  const currentRepo = {
    ...(identity.repository ? { repository: identity.repository } : {}),
    branch: identity.branch,
    commit: identity.commit,
    dirty: identity.dirty,
    ...(identity.dirty && tree ? { dirtyFingerprint: `tree:${tree}` } : {}),
  };
```

The CLI does **not** send the checkout's folder path. The server would
accept one (`repo.worktreePath` in `hypher-web/shared/structuredHandoff.ts`),
`packages/hypher-git/index.mjs` has a helper that includes it
(`handoffRepoSnapshot`), and the MCP instructions tell agents to leave it
out (`hypher-web/src/lib/mcpTools.ts:89`, "Omit worktreePath"). Find out who
calls `handoffRepoSnapshot`, and say on the page exactly which client, if
any, sends a folder path.

A save's handoff (`HandoffProposalV1` in `structuredHandoff.ts`) holds
`schemaVersion`, `goal`, `constraints`, `decisions` (`decision`, `reason`,
`status`, `sourceRefs`, `supersedes`), `completed`, `unverified`, `blockers`,
`nextAction`, `sources`, `repo`, and `evidence` (`command`, `exitCode`,
`tree`, `capturedBy`, `capturedAt`). The CLI also writes a session label
(`src/session.mjs:243`): `` `${agent} session on ${snapshot.branch}, ${iso} UTC` ``.

### The computer's name (`src/env.mjs:74`)

```js
export function machineName(env = process.env) {
  const host = (env.HYPHER_MACHINE_NAME || os.hostname() || "this computer").replace(/\.local$/i, "");
  return host.replace(/[^\w.-]+/g, "-").slice(0, 60) || "this-computer";
}
```

A Mac's host name is often its owner's name. It is sent once, at
`hypher init` and `hypher link`, and `HYPHER_MACHINE_NAME` replaces it.

### The bridge (`src/commands/mcp.mjs`)

`hypher mcp` is the MCP server an agent talks to. Its own tools (`resume`,
`seal`, `acknowledge`) build requests from the code above. Every other tool
call is passed on as the agent sent it (line 294: "record_ops and every
other tool go to Hypher exactly as the client sent them"). So the text an
agent puts in a Hypher tool call leaves the machine. Read which calls are
scanned for secrets before they go, on the bridge and on the server, and
state only what the code does.

### What is read and never sent

`postToolUse` in `src/hooks/index.mjs`: "The payload carries the tool's
input, which can be file contents, so nothing but `cwd` and `tool_name` is
read from it." The rehearsal's `privacy` check (`script/baton/checks.mjs`,
`privacyCheck`) plants three canaries (in a tracked file, an untracked file,
and a transcript) and fails if any appears in a request, a log line, or an
outbox file.

### Conventions

- The published package ships what `packages/hypher-cli/package.json` lists
  under `"files"`: `bin`, `src`, `vendor`, `README.md`.
- Docs are plain: short sentences, no claims beyond `AGENTS.md`'s "What is
  recorded, and what may be claimed". `bash .audit/fix-agent-context/check-docs.sh`
  must still print `ok agent-facing docs match shipped loop`.
- CLI tests: `node:test`, temp `HOME`, a local fake of Hypher. See
  `packages/hypher-cli/test/flightRecorder.test.mjs` (`fakeHypher`).

## Design decisions (made in this plan)

1. **The page ships with the tool it describes**:
   `packages/hypher-cli/WHAT-LEAVES.md`, added to the package's `"files"`.
   Installed CLIs never update themselves, so a page on a website would
   describe a newer CLI than the one on the builder's machine. This one is
   the same version as the code beside it.
2. **A test pins the page to the code**, in one direction: everything the
   code sends must be on the page. The page may list a field the test's run
   did not exercise.
3. **The page covers the CLI, its hooks, and its bridge.** It names what it
   does not cover (the Cursor plugin, the browser extension, the web app,
   an agent that reaches Hypher's MCP server without the CLI) instead of
   implying they behave the same.
4. **No new claim.** The page describes what the code sends. It does not say
   how long the server keeps anything unless the code says so (a checkpoint:
   only the latest per repository and branch).

## Commands you will need

| Purpose | Command (from the repository root) | Expected on success |
|---|---|---|
| Install | `npm ci --ignore-scripts --no-audit --no-fund` | exit 0 |
| One CLI test file | `node --test packages/hypher-cli/test/whatLeaves.test.mjs` | all pass |
| CLI tests | `npm run test:cli` | exit 0 |
| Rehearsal | `npm run baton:rehearse` | exit 0, `18 passed, 0 failed` |
| Docs check | `bash .audit/fix-agent-context/check-docs.sh` | `ok agent-facing docs match shipped loop` |
| What the package ships | `npm pack --dry-run`, run inside `packages/hypher-cli` | lists `WHAT-LEAVES.md` |

Run each command on its own; do not chain commands.

## Scope

**In scope**:

- `packages/hypher-cli/WHAT-LEAVES.md` (create)
- `packages/hypher-cli/test/whatLeaves.test.mjs` (create)
- `packages/hypher-cli/package.json` — add `"WHAT-LEAVES.md"` to `"files"`, nothing else
- `packages/hypher-cli/README.md` — one link, beside the sentence at line 35
- `docs/doors/README.md` — one link, beside the sentence at line 5
- `docs/README.md` — one row or line pointing at the page
- A test that pins the package's file list, if one exists: add this one file to what it expects, and say so at the top of your report (`REVIEW.md`, item 19)
- `plans/README.md` (status row only)

**Out of scope** (do NOT touch):

- Any file under `packages/hypher-cli/src/` or `vendor/`. This plan changes
  no behaviour. If the page would be embarrassing to write because of what
  the code sends, that is a finding to report, not something to fix here.
- `docs/PRODUCT.md`, `AGENTS.md`, `docs/PLAN.md`, the landing page copy. The
  reviewer decides whether the one-sentence promise needs a word about the
  computer's name.
- `hypher --help` text and `script/baton/`.
- A web page. `docs/planning/Launch-Plan.md` lists a trust page for launch;
  it can be built from this file then.

## Git workflow

- Branch: `advisor/015-what-leaves-your-machine`, or the branch your operator named.
- One commit. A plain-sentence message ending with a `Verified:` line.
- Do NOT push or open a pull request unless the operator instructed it.

## Steps

### Step 1: Baseline

Install. Run `npm run test:cli`, `npm run baton:rehearse`, and the docs check.

**Verify**: all pass. If not, STOP.

### Step 2: List every request, from the code

Search `packages/hypher-cli/src` (not `vendor/`) for every call of
`.send(`, `.tool(`, and `.mcpRaw(`. For each, read the function around it
and write down: the method and route or the tool name; every field of the
body or the address, and where each value comes from; which command or hook
triggers it, and how often; whether the key is sent (`auth`).

Compare your list with the table under "Current state". Anything you find
that the table lacks goes on the page and in your report.

**Verify**: your list has a row for every match of
`grep -rnE "\.(send|tool|mcpRaw)\(" packages/hypher-cli/src --include=*.mjs`
outside `src/api.mjs` itself.

### Step 3: The test (write it before the page)

Create `packages/hypher-cli/test/whatLeaves.test.mjs`. It reads the page
with `new URL("../WHAT-LEAVES.md", import.meta.url)` and has three tests.

1. **Every route and tool in the source is on the page.** Read every `.mjs`
   file under `src/` (not `vendor/`). Collect every string that matches
   `/api/[a-z/-]+` and every tool name passed as the first argument of
   `.tool("…")`. Each must appear on the page inside backticks. The failure
   message names the missing one and says: "add it to WHAT-LEAVES.md".
2. **Every route on the page is in the source.** Each `` `/api/…` `` on the
   page must be found in `src/`, so the page cannot keep describing a
   request that was removed.
3. **Every field that is really sent is on the page.** In a temp `HOME` and
   a temp git repository linked to a fake Hypher (copy the few lines you
   need from `flightRecorder.test.mjs`; do not import from another test
   file), run through the real code: a session start that loads a handoff,
   an edit and a `PostToolUse` hook, a `seal` with one decision and one
   `--evidence` entry, a `Stop` hook, and an acknowledge. Then read every
   line of the sent log and flatten each body into key paths
   (`params.arguments.proposal.repo.branch`; an array's items as
   `decisions[].reason`). For the JSON-RPC wrapper, start the path at
   `arguments`. Each path must appear on the page, in backticks, in the
   section for that route or tool.

   The page marks its sections with headings that hold the route or tool
   name in backticks, and lists fields in tables whose first column is the
   key path in backticks. The test reads those; keep its parsing to a few
   lines and say in a comment what shape it expects.

**Verify**: with no page, all three fail with a message that names what is
missing. Paste one failure line into your report.

### Step 4: Write the page

`packages/hypher-cli/WHAT-LEAVES.md`. For a builder who is deciding whether
to install, and for one who wants to check. Plain words. In this order:

1. **In short.** Five or six lines: what is sent, what never is, and how to
   see it yourself.
2. **See it yourself.** `hypher status --last`; the file that holds the log,
   how much it keeps, and that it never holds the key.
3. **Every request.** One section per route or tool. For each: when it is
   sent and how often; a table of fields (key path, what it is, an example
   with made-up values, where it comes from); what is withheld (a file name
   that looks like a secret becomes `[file name withheld]`; at most
   `MAX_FILES` names, with the number read from the code).
4. **With every request.** The key, `user-agent: hypher-cli/<version>`, and
   what any server sees of a caller: its network address.
5. **What your agent sends.** The bridge passes on what the agent puts in a
   Hypher tool call. Say what the handoff text is, that an agent writes it,
   which parts are scanned for secrets and where, and what a scan does when
   it finds one.
6. **Your computer's name.** When it is sent, what it looks like, and
   `HYPHER_MACHINE_NAME`.
7. **What is read and not sent.** File contents are hashed on the machine
   (the tree hash); the hook's payload beyond `cwd` and `tool_name`; the
   transcript; command output. Name the check that guards it
   (`npm run baton:rehearse`, check `privacy`).
8. **What stays on your machine.** The files under `~/.hypher`, read from
   `src/env.mjs`, and where the key is kept.
9. **Not covered by this page.** The Cursor plugin, the browser extension,
   the web app, an agent connected to Hypher's MCP server without this CLI
   (it sends what it chooses, and the server accepts a folder path from it).
10. **This page and the code.** One line: a test fails when the CLI sends
    something this page does not list, and the page is for the version it
    ships with.

Rules for the writing:

- Every statement comes from a line of code you read. Where the code does
  not say (how long the server keeps something), the page says nothing.
- Examples use made-up values: `acme/widgets`, a hash of zeros and ones. No
  value from your machine, no real key or token shape.
- No sentence about what works with which agent or version; `AGENTS.md`
  owns those.

**Verify**:
- `node --test packages/hypher-cli/test/whatLeaves.test.mjs` → all pass.
- Remove one field row from the page and run it again: it fails and names
  that field. Put the row back.
- The docs check passes.

### Step 5: Ship it and link it

Add `"WHAT-LEAVES.md"` to `"files"` in `packages/hypher-cli/package.json`.
Add the three links named under "Scope".

**Verify**:
- `npm pack --dry-run`, run inside `packages/hypher-cli`, lists
  `WHAT-LEAVES.md` and no test file (47 files at `9419b4e`, so 48).
- `npm run test:cli` → exit 0. `npm run baton:rehearse` → `18 passed, 0 failed`.
- `git status --short` → only in-scope files.

Commit.

### Step 6: Report what the page had to admit

In your report, list each thing the page says that the one-sentence promise
in `docs/PRODUCT.md` does not: at least the computer's name, branch names,
times, the agent's name, and the session label. For each, say where it is
sent. The reviewer takes that list to the owner.

## Order with other plans

- **Plan 014** adds `POST /api/cli/verdicts`. If it is merged when you start,
  document it. If this plan merges first, 014's executor will see this
  plan's first test fail and must add the section; 014 says so.
- **Plans that follow the evidence design (013)** will send command lines.
  Each must add its fields to this page in the same pull request. The test
  makes that hard to forget.

## Test plan

- Three new tests, described in Step 3. The third runs the real hooks and
  commands against a fake server and reads the real sent log.
- Shown to fail: with no page; and with one field row removed.
- Unchanged and passing: `npm run test:cli`, `npm run baton:rehearse`, the docs check.

## Done criteria

- [ ] `packages/hypher-cli/WHAT-LEAVES.md` exists and has the ten parts
- [ ] `node --test packages/hypher-cli/test/whatLeaves.test.mjs` passes, and fails when a field row is removed
- [ ] `npm pack --dry-run` inside `packages/hypher-cli` lists the page
- [ ] `git diff 9419b4e..HEAD --stat -- packages/hypher-cli/src packages/hypher-cli/vendor script hypher-web` prints nothing from this commit
- [ ] `npm run test:cli` exits 0; `npm run baton:rehearse` prints `18 passed, 0 failed`; the docs check passes
- [ ] The report lists what the page says beyond the one-sentence promise
- [ ] The commit ends with a `Verified:` line; `plans/README.md` status row updated

## STOP conditions

- The code sends something `docs/PRODUCT.md` forbids: code, a diff, a
  transcript, or a tool's input. Do not write around it. Report the call
  site.
- A request cannot be traced to its fields with confidence (a body built
  from an object you cannot follow). Report which.
- The third test cannot drive a save through the real code against a fake
  server in under about 60 lines of setup. Report it; do not weaken the test
  to a hand-written list of fields.
- Making the page true would need a change under `src/`.

## Maintenance notes

- **Owner decision this plan raises:** whether the one-sentence promise
  should mention the computer's name, or whether the CLI should stop sending
  it by default. The page tells the truth either way.
- **A change that sends a new field fails the test** until the page lists
  it. That is the point; do not relax the test to pass (`VERIFY.md`, rule 5).
- **The launch trust page** should be generated from or copied from this
  file, not written separately.
- **Reviewer focus:** `REVIEW.md` items 5, 12, 16, 17, and 19. Read the page
  against `src/` yourself for at least three requests; check that no example
  is a real value; check that the third test reads the real sent log.
