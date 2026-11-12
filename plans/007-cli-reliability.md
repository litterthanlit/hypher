# Plan 007: A large working tree, one bad MCP message, or a long request no longer makes the CLI report something false

> **Executor instructions**: Follow this plan step by step. Run every
> verification command and confirm the expected result before moving to the
> next step. If anything in the "STOP conditions" section occurs, stop and
> report — do not improvise. When done, update the status row for this plan
> in `plans/README.md` — unless a reviewer dispatched you and told you they
> maintain the index.
>
> **Drift check (run first)**: `git diff --stat 0774fe0..HEAD -- packages/hypher-git packages/hypher-cli/src/commands/mcp.mjs packages/hypher-cli/src/api.mjs packages/hypher-cli/src/commands/status.mjs packages/hypher-cli/vendor/hypher-git.mjs extensions/cursor/scripts/vendor/hypher-git.mjs script/sync-hypher-git.mjs`
> If any of those changed since this plan was written, compare the
> "Current state" excerpts against the live code before proceeding; on a
> mismatch, treat it as a STOP condition.

## Status

- **Priority**: P1
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: bug
- **Planned at**: commit `0774fe0`, 2026-11-12

## Why this matters

Three small defects in the CLI each make Hypher say something untrue. They
are findings 10, 21 and 23 of the audit recorded in `plans/README.md`.

1. **A large working tree reads as clean.** Every git call goes through one
   helper that uses Node's default output limit of 1 MiB and turns any
   failure into "no output". A `git status` longer than that (a few thousand
   changed or untracked files) is treated as empty, so the handoff records
   `dirty: false` with no changed files. That feeds the truth check, which is
   the part of Baton that tells the next agent whether the files match.
2. **One unexpected error ends the MCP bridge.** The bridge is the local MCP
   server that agents use to resume and save. A message whose handling
   throws leaves an unhandled promise rejection, and Node ends the process.
   The agent loses the Hypher tools for the rest of the session with no
   answer to its call.
3. **The "what left this machine" log can lie.** Each request is appended to
   `sent.jsonl`, cut at 20,000 characters after it is turned into JSON. A cut
   line is not valid JSON, and `hypher status --last` then prints "Nothing
   has been sent from this computer yet." The file also grows forever.

## Current state

### Defect 1: `packages/hypher-git/index.mjs`, lines 24–37

```js
export function git(cwd, args, { env, timeoutMs = GIT_TIMEOUT_MS, trim = true, input } = {}) {
  try {
    const out = execFileSync("git", args, {
      encoding: "utf8",
      timeout: timeoutMs,
      stdio: [input === undefined ? "ignore" : "pipe", "pipe", "ignore"],
      ...(input === undefined ? {} : { input }),
      ...(cwd ? { cwd } : {}),
      ...(env ? { env: { ...process.env, ...env } } : {}),
    });
    return trim ? out.trim() : out;
  } catch {
    return null;
  }
}
```

and its use in `repoIdentity` (same file, lines 112–113):

```js
  const status = git(cwd, ["status", "--porcelain"], { ...opts, trim: false });
  const changedFiles = (status ?? "").split("\n").map((line) => line.trimEnd()).filter(Boolean);
```

`execFileSync` throws `ENOBUFS` when stdout passes `maxBuffer` (default
1024 × 1024 bytes). The `catch` returns `null`, and `null` becomes `""`.

**This file is copied, byte for byte, to two other places** by
`node script/sync-hypher-git.mjs`:

- `packages/hypher-cli/vendor/hypher-git.mjs`
- `extensions/cursor/scripts/vendor/hypher-git.mjs`

`node script/sync-hypher-git.mjs --check` exits 1 when a copy is stale, and
CI runs it. Never edit the copies by hand: edit `packages/hypher-git/index.mjs`,
then run the sync script without `--check`.

Tests: `packages/hypher-git/index.test.mjs` (`node:test`). Its helper:

```js
function tempRepo({ remote = "git@github.com:acme/widgets.git", commit = true } = {}) {
  const dir = tempDir();
  const run = (...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8" }).trim();
  ...
  return { dir, run, commitFile, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}
```

and the exemplar test to model on (lines 62–82):

```js
test("repoIdentity reads root, origin, branch, commit, and changed files", () => {
  const repo = tempRepo();
  try {
    ...
    const dirty = repoIdentity(repo.dir);
    assert.equal(dirty.dirty, true);
    assert.deepEqual(dirty.changedFiles, [" M a.txt", "?? new.txt"]);
  } finally {
    repo.cleanup();
  }
});
```

### Defect 2: `packages/hypher-cli/src/commands/mcp.mjs`, the end of `run` (lines 322–344)

```js
export async function run({ io }) {
  const client = createClient({ env: io.env, timeoutMs: 20_000 });
  const session = { env: io.env, cwd: io.cwd, clientName: null };
  const lines = createInterface({ input: io.stdin, crlfDelay: Infinity });
  const pending = [];
  for await (const line of lines) {
    if (!line.trim()) continue;
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      io.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } })}\n`);
      continue;
    }
    // initialize is answered before anything else runs, so tools know the client's name.
    const answer = message?.method === "initialize" ? await handleMessage(client, message, session) : null;
    if (answer) {
      io.stdout.write(`${JSON.stringify(answer)}\n`);
      continue;
    }
    pending.push(handleMessage(client, message, session).then((result) => {
      if (result) io.stdout.write(`${JSON.stringify(result)}\n`);
    }));
  }
  await Promise.all(pending);
```

`handleMessage` can throw: `proxy` (same file) rethrows any error that is
not `HypherUnavailable` or `HypherRejected`, and the local tools write state
files. The `.then` has no `.catch`, and `Promise.all` is reached only after
stdin closes. The awaited `initialize` call is not guarded either.

`handleMessage` is exported and already unit-tested in
`packages/hypher-cli/test/core.test.mjs` (line 134 onward), for example:

```js
  assert.deepEqual(await handleMessage(noKey, { jsonrpc: "2.0", id: 1, method: "ping" }, session), { jsonrpc: "2.0", id: 1, result: {} });
```

### Defect 3: `packages/hypher-cli/src/api.mjs`, lines 58–78

```js
const MAX_LOG_BYTES = 20_000;
...
function logSent(env, entry) {
  try {
    const file = paths(env).sentLog;
    mkdirSync(path.dirname(file), { recursive: true });
    appendFileSync(file, `${JSON.stringify(entry).slice(0, MAX_LOG_BYTES)}\n`, { mode: 0o600 });
  } catch {
    // The log is a convenience; never fail a request over it.
  }
}
```

It is called once per request (line 106):

```js
    logSent(env, { at: Date.now(), method, route, body: body ?? null });
```

The reader, `packages/hypher-cli/src/commands/status.mjs`, lines 16–23:

```js
export function lastSent(env) {
  try {
    const lines = readFileSync(paths(env).sentLog, "utf8").trim().split("\n");
    return JSON.parse(lines[lines.length - 1]);
  } catch {
    return null;
  }
}
```

used by `hypher status --last` (same file, lines 81–85):

```js
    const entry = lastSent(env);
    io.out(entry ? JSON.stringify(entry, null, 2) : "Nothing has been sent from this computer yet.");
```

The file header of `api.mjs` states the purpose: "appends what it sent
(never the key) to a local log, so `hypher status --last` can show exactly
what left the machine." Keep that true: a long request must still be
visible, in valid JSON.

### Conventions

- Plain `.mjs`, no dependencies, `node:test` with full-sentence test names.
- Comments state the reason in a plain sentence.
- CLI tests use a temp `HOME` (see `world()` in
  `packages/hypher-cli/test/flightRecorder.test.mjs`); never touch the real
  `~/.hypher`.

## Commands you will need

| Purpose | Command (from the repository root) | Expected on success |
|---|---|---|
| Git helper tests | `npm run test:git` | exit 0; 17 passed at planning time |
| CLI tests | `npm run test:cli` | exit 0; 199 passed at planning time |
| Cursor plugin tests | `npm run test:cursor` | exit 0, 23 passed |
| Write the vendored copies | `node script/sync-hypher-git.mjs` | exit 0 |
| Check the vendored copies | `node script/sync-hypher-git.mjs --check` | exit 0, no output |
| Truth-check corpus | `npm run baton:false-alarms` | exit 0 |
| Rehearsal | `npm run baton:rehearse` | exit 0, `18 passed, 0 failed` (needs `npm ci --ignore-scripts --no-audit --no-fund` first) |

Run each command on its own; do not chain commands with `&&` or `;`.

## Scope

**In scope**:

- `packages/hypher-git/index.mjs`
- `packages/hypher-git/index.test.mjs`
- `packages/hypher-cli/vendor/hypher-git.mjs` and
  `extensions/cursor/scripts/vendor/hypher-git.mjs` — only by running
  `node script/sync-hypher-git.mjs`
- `packages/hypher-cli/src/commands/mcp.mjs`
- `packages/hypher-cli/src/api.mjs`
- `packages/hypher-cli/src/commands/status.mjs`
- `packages/hypher-cli/test/reliability.test.mjs` (create)
- `plans/README.md` (status row only)

**Out of scope** (do NOT touch):

- `packages/hypher-cli/package.json` — no version bump; releasing is the owner's.
- `packages/hypher-cli/src/outbox.mjs`, `src/state.mjs` — the outbox races
  are a separate, unconfirmed finding.
- `packages/hypher-cli/src/snapshot.mjs` — it calls the same `git()` and
  inherits the fix.
- Telling "git failed" apart from "no output" in `repoIdentity`. It changes
  what a handoff records and needs its own decision (Maintenance notes).
- Any existing test: add tests, edit none.

## Git workflow

- Branch: `advisor/007-cli-reliability`, or the branch your operator named.
- Three commits, one per defect. Plain-sentence messages, for example:
  `A git status longer than 1 MB is read in full instead of as a clean tree`
- Do NOT push or open a pull request unless the operator instructed it.

## Steps

### Step 1: Baseline

Run `npm run test:git`, `npm run test:cli`, `npm run test:cursor`, and
`node script/sync-hypher-git.mjs --check`.

**Verify**: all exit 0. Note the pass counts. If anything fails, STOP.

### Step 2 (defect 1): failing test, then the fix

Add to `packages/hypher-git/index.test.mjs`, after the test
`"repoIdentity reads root, origin, branch, commit, and changed files"`:

```js
test("a status longer than 1 MB is read in full, not as a clean tree", () => {
  const repo = tempRepo();
  try {
    // 7,000 untracked files with long names: about 1.3 MB of `git status --porcelain`.
    const count = 7000;
    for (let i = 0; i < count; i += 1) {
      writeFileSync(path.join(repo.dir, `untracked-${String(i).padStart(5, "0")}-${"x".repeat(165)}.txt`), "");
    }
    const identity = repoIdentity(repo.dir);
    assert.equal(identity.dirty, true);
    assert.equal(identity.changedFiles.length, count);
  } finally {
    repo.cleanup();
  }
});
```

**Verify**: `npm run test:git` → this test fails with `dirty` false (the
other 17 pass). If it passes before the fix, STOP: the output did not pass
the limit, or the limit is not where this plan says.

Then, in `packages/hypher-git/index.mjs`:

1. Next to the existing `GIT_TIMEOUT_MS` constant, add:

   ```js
   /**
    * How much output one git call may return. Node's default is 1 MiB, and past it the call
    * throws, which read as "no output": a tree with a few thousand changed files looked clean.
    */
   const GIT_MAX_BUFFER = 64 * 1024 * 1024;
   ```

2. In `git()`, add `maxBuffer: GIT_MAX_BUFFER,` to the options object, after
   `timeout: timeoutMs,`.

3. Run `node script/sync-hypher-git.mjs` (without `--check`) to write the two
   vendored copies.

**Verify**:
- `npm run test:git` → 18 pass.
- `node script/sync-hypher-git.mjs --check` → exit 0, no output.
- `git status --short` → exactly four files: `packages/hypher-git/index.mjs`,
  `packages/hypher-git/index.test.mjs`, and the two vendored copies.
- `npm run test:cli` and `npm run test:cursor` → exit 0.

Commit.

### Step 3 (defect 2): failing test, then the fix

Create `packages/hypher-cli/test/reliability.test.mjs`:

```js
// One bad message must not end the bridge, and the sent log must stay readable.
import { test } from "node:test";
import assert from "node:assert/strict";
import { answerMessage } from "../src/commands/mcp.mjs";

test("a message whose handling throws gets a JSON-RPC error with its own id", async () => {
  const logged = [];
  const answer = await answerMessage(async () => { throw new Error("disk full"); }, { jsonrpc: "2.0", id: 7, method: "tools/call" }, (line) => logged.push(line));
  assert.deepEqual(answer, { jsonrpc: "2.0", id: 7, error: { code: -32603, message: "Hypher bridge error. Run `hypher doctor`." } });
  assert.equal(logged.length, 1);
  assert.match(logged[0], /disk full/);
});

test("a notification whose handling throws gets no answer, and nothing is thrown", async () => {
  const answer = await answerMessage(async () => { throw new Error("boom"); }, { jsonrpc: "2.0", method: "notifications/initialized" }, () => {});
  assert.equal(answer, null);
});

test("a message handled normally is answered unchanged", async () => {
  const result = { jsonrpc: "2.0", id: 1, result: {} };
  assert.equal(await answerMessage(async () => result, { jsonrpc: "2.0", id: 1, method: "ping" }, () => {}), result);
});
```

**Verify**: `node --test packages/hypher-cli/test/reliability.test.mjs`
→ fails at import (`answerMessage` is not exported yet). Expected.

Then, in `packages/hypher-cli/src/commands/mcp.mjs`:

1. Above `export async function run`, add:

   ```js
   /**
    * One message's answer. When handling it throws, the client still gets an answer for that id
    * and the bridge keeps running: an unhandled rejection would end the process and take the
    * Hypher tools away for the rest of the session.
    * @param {(message: any) => Promise<any>} handle
    * @param {any} message
    * @param {(line: string) => void} logError where the reason goes (stderr); never the client
    */
   export async function answerMessage(handle, message, logError) {
     try {
       return await handle(message);
     } catch (error) {
       logError(`hypher mcp: ${message?.method ?? "message"} failed: ${error instanceof Error ? error.message : String(error)}`);
       // A notification has no id and expects no answer.
       if (message?.id === undefined || message?.id === null) return null;
       return { jsonrpc: "2.0", id: message.id, error: { code: -32603, message: "Hypher bridge error. Run `hypher doctor`." } };
     }
   }
   ```

2. In `run`, route both calls through it. Define once, before the loop:

   ```js
   const handle = (message) => handleMessage(client, message, session);
   const logError = (line) => { try { io.stderr?.write(`${line}\n`); } catch { /* stderr is closed: nothing to tell */ } };
   ```

   and replace the two `handleMessage(client, message, session)` calls inside
   the loop with `answerMessage(handle, message, logError)`. Change nothing
   else in the loop.

   First check what `io` offers: run
   `grep -n "stderr" packages/hypher-cli/src/cli.mjs packages/hypher-cli/src/commands/mcp.mjs`.
   If `io` has no `stderr` stream but has another error writer (for example
   `io.err`), use that instead and say so in your report.

**Verify**:
- `node --test packages/hypher-cli/test/reliability.test.mjs` → 3 pass.
- `grep -c "handleMessage(client, message, session)" packages/hypher-cli/src/commands/mcp.mjs`
  → `1` (only inside the `handle` definition).
- `npm run test:cli` → exit 0.

Commit.

### Step 4 (defect 3): failing tests, then the fix

Append to `packages/hypher-cli/test/reliability.test.mjs` (add the imports
it needs at the top of the file):

```js
import { mkdtempSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { sentLogLine, trimSentLog } from "../src/api.mjs";
import { lastSent } from "../src/commands/status.mjs";

function tempHome(t) {
  const home = mkdtempSync(path.join(os.tmpdir(), "hypher-reliability-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  return { HOME: home };
}
const sentLog = (env) => path.join(env.HOME, ".hypher", "state", "sent.jsonl");

test("a request too long to keep whole is logged as valid JSON that still shows how it began", () => {
  const entry = { at: 1, method: "POST", route: "/api/mcp", body: { text: "y".repeat(50_000) } };
  const line = sentLogLine(entry);
  assert.ok(line.length <= 20_000);
  const parsed = JSON.parse(line);
  assert.equal(parsed.route, "/api/mcp");
  assert.equal(parsed.truncated, JSON.stringify(entry).length);
  assert.match(parsed.bodyStart, /^\{"text":"yyyy/);
  assert.equal("body" in parsed, false);
});

test("a short request is logged exactly as it is", () => {
  const entry = { at: 1, method: "GET", route: "/api/cli/ledger", body: null };
  assert.equal(sentLogLine(entry), JSON.stringify(entry));
});

test("status --last reads the newest line that parses, past a damaged one", (t) => {
  const env = tempHome(t);
  mkdirSync(path.dirname(sentLog(env)), { recursive: true });
  writeFileSync(sentLog(env), `${JSON.stringify({ at: 1, route: "/first" })}\n${JSON.stringify({ at: 2, route: "/second" })}\n{"at":3,"route":"/cut-off\n`);
  assert.deepEqual(lastSent(env), { at: 2, route: "/second" });
});

test("the sent log is cut back to its newest lines once it passes its size limit", (t) => {
  const env = tempHome(t);
  mkdirSync(path.dirname(sentLog(env)), { recursive: true });
  const lines = Array.from({ length: 500 }, (_, i) => JSON.stringify({ at: i, route: `/r${i}`, body: "z".repeat(3000) }));
  writeFileSync(sentLog(env), `${lines.join("\n")}\n`, { mode: 0o600 });
  trimSentLog(sentLog(env));
  const kept = readFileSync(sentLog(env), "utf8").trim().split("\n");
  assert.equal(kept.length, 200);
  assert.equal(JSON.parse(kept[kept.length - 1]).at, 499);
  assert.equal(JSON.parse(kept[0]).at, 300);
  assert.equal(statSync(sentLog(env)).mode & 0o777, 0o600);
});

test("a sent log under its size limit is left alone", (t) => {
  const env = tempHome(t);
  mkdirSync(path.dirname(sentLog(env)), { recursive: true });
  writeFileSync(sentLog(env), `${JSON.stringify({ at: 1 })}\n`, { mode: 0o600 });
  trimSentLog(sentLog(env));
  assert.equal(readFileSync(sentLog(env), "utf8"), `${JSON.stringify({ at: 1 })}\n`);
});
```

**Verify**: the file fails at import (`sentLogLine` is not exported yet).

Then:

1. In `packages/hypher-cli/src/api.mjs`, replace `logSent` and add two
   exported helpers. Add `renameSync`, `statSync`, `readFileSync` and
   `writeFileSync` to the `node:fs` import as needed.

   ```js
   const MAX_LOG_BYTES = 20_000;
   /** Past this size the log is cut back to its newest lines, so it cannot grow without end. */
   const MAX_LOG_FILE_BYTES = 1_000_000;
   const KEPT_LOG_LINES = 200;

   /**
    * One line of the sent log. A request too long to keep whole is not cut mid-string, which
    * would leave a line `hypher status --last` cannot read: it becomes a shorter valid entry
    * that keeps the route, how the body began, and how long the whole entry was.
    */
   export function sentLogLine(entry) {
     const whole = JSON.stringify(entry);
     if (whole.length <= MAX_LOG_BYTES) return whole;
     const head = { at: entry.at, method: entry.method, route: entry.route, truncated: whole.length };
     const body = JSON.stringify(entry.body ?? null);
     // JSON-escaping can lengthen the text, so shorten until the whole line fits.
     let keep = MAX_LOG_BYTES - JSON.stringify({ ...head, bodyStart: "" }).length;
     let line = JSON.stringify({ ...head, bodyStart: body.slice(0, keep) });
     while (line.length > MAX_LOG_BYTES && keep > 0) {
       keep -= line.length - MAX_LOG_BYTES;
       line = JSON.stringify({ ...head, bodyStart: body.slice(0, Math.max(keep, 0)) });
     }
     return line;
   }

   /** Keep only the newest lines of a sent log that has passed its size limit. */
   export function trimSentLog(file) {
     if (statSync(file).size <= MAX_LOG_FILE_BYTES) return;
     const lines = readFileSync(file, "utf8").split("\n").filter(Boolean);
     const tmp = `${file}.${process.pid}.tmp`;
     writeFileSync(tmp, `${lines.slice(-KEPT_LOG_LINES).join("\n")}\n`, { mode: 0o600 });
     renameSync(tmp, file);
   }

   function logSent(env, entry) {
     try {
       const file = paths(env).sentLog;
       mkdirSync(path.dirname(file), { recursive: true });
       appendFileSync(file, `${sentLogLine(entry)}\n`, { mode: 0o600 });
       trimSentLog(file);
     } catch {
       // The log is a convenience; never fail a request over it.
     }
   }
   ```

   The test's 500 lines of about 3,000 characters are 1.5 MB, so it passes
   the limit; do not lower `MAX_LOG_FILE_BYTES` to make a test pass.

2. In `packages/hypher-cli/src/commands/status.mjs`, replace `lastSent`:

   ```js
   /** The newest line of the sent log that parses. A damaged line (a crash mid-write, an older CLI's cut line) is skipped. */
   export function lastSent(env) {
     let lines;
     try {
       lines = readFileSync(paths(env).sentLog, "utf8").split("\n");
     } catch {
       return null;
     }
     for (let i = lines.length - 1; i >= 0; i -= 1) {
       if (!lines[i].trim()) continue;
       try {
         return JSON.parse(lines[i]);
       } catch {
         // Not this one: try the line before it.
       }
     }
     return null;
   }
   ```

**Verify**:
- `node --test packages/hypher-cli/test/reliability.test.mjs` → 8 pass.
- `npm run test:cli` → exit 0, with 8 more passing tests than the Step 1 count.
- `npm run test:git` → 18 pass. `npm run test:cursor` → exit 0.
- `node script/sync-hypher-git.mjs --check` → exit 0.
- After `npm ci --ignore-scripts --no-audit --no-fund`:
  `npm run baton:rehearse` → exit 0, `18 passed, 0 failed`, and
  `npm run baton:false-alarms` → exit 0.

Commit.

## Test plan

- `packages/hypher-git/index.test.mjs`: one new test (a 1.3 MB status).
- `packages/hypher-cli/test/reliability.test.mjs` (new): three tests for the
  bridge, five for the sent log.
- No existing test is edited. The existing sent-log assertion in
  `packages/hypher-cli/test/core.test.mjs` (around line 126) must still pass.

## Done criteria

- [ ] `npm run test:git` exits 0 with 18 passing
- [ ] `npm run test:cli` exits 0 with 8 more passing tests than the baseline
- [ ] `npm run test:cursor` exits 0
- [ ] `node script/sync-hypher-git.mjs --check` exits 0
- [ ] `npm run baton:rehearse` exits 0 with `18 passed, 0 failed`
- [ ] `grep -n "slice(0, MAX_LOG_BYTES)" packages/hypher-cli/src/api.mjs` prints nothing
- [ ] `git diff 0774fe0..HEAD --stat -- packages/hypher-cli/package.json packages/hypher-cli/src/outbox.mjs packages/hypher-cli/src/state.mjs hypher-web` prints nothing
- [ ] `git diff 0774fe0..HEAD -- packages/hypher-cli/test/core.test.mjs packages/hypher-cli/test/flightRecorder.test.mjs` prints nothing
- [ ] Only the in-scope files are modified
- [ ] `plans/README.md` status row updated

## STOP conditions

- The 1 MB test passes before the `maxBuffer` change.
- `node script/sync-hypher-git.mjs --check` still fails after running the
  sync script, or the sync script changes a file other than the two copies.
- The rehearsal's `privacy` check fails after Step 4. It reads `sent.jsonl`
  (`script/baton/checks.mjs`, near line 391) to prove canaries never leave
  the machine. A log format change must not hide a request from it; report
  what it printed.
- An existing test asserts the exact old cut-off behaviour and now fails.
  Report the test; do not edit it.
- `io` has no way to write to stderr and adding one would mean editing
  `packages/hypher-cli/src/cli.mjs`.

## Maintenance notes

- **Still open in `git()`.** Any failure, not only a long output, still
  returns `null`, and `repoIdentity` still reads that as a clean tree (for
  example a git timeout on a very slow disk). Recording "unknown" instead of
  "clean" changes what a handoff says and what the truth check compares, so
  it needs a decision and its own corpus scenarios.
- **Reported, not confirmed, and not fixed here:** hook-run `git status` may
  take git's optional index lock and collide with the agent's own git
  command. Setting `GIT_OPTIONAL_LOCKS=0` for read-only calls is the likely
  fix; confirm it first.
- **The sent log is a transparency feature.** A long entry now shows how its
  body began and its full length, not the whole body. If the owner wants the
  whole body kept, raise `MAX_LOG_BYTES`; do not go back to cutting the line.
- **Needs a release.** These reach builders with the next CLI version, and
  the Cursor plugin's copy of the git helper ships with the plugin.
- **Reviewer focus:** the vendored copies were written by the sync script
  and are byte-identical to the source; `answerMessage` never sends an
  error's text to the client, only to stderr.
