# Plan 006: One command runs a real agent against a seeded handoff and grades what it knows (M3c, the thin harness)

> **Executor instructions**: Follow this plan step by step. Run every
> verification command and confirm the expected result before moving to the
> next step. If anything in the "STOP conditions" section occurs, stop and
> report — do not improvise. When done, update the status row for this plan
> in `plans/README.md` — unless a reviewer dispatched you and told you they
> maintain the index.
>
> **Drift check (run first)**: `git diff --stat 0774fe0..HEAD -- script package.json .github/workflows/ci.yml`
> If any of those changed since this plan was written, compare the
> "Current state" excerpts against the live code before proceeding; on a
> mismatch, treat it as a STOP condition.

## Status

- **Priority**: P1
- **Effort**: M
- **Risk**: LOW (new files; one added script line and one added CI step)
- **Depends on**: none
- **Category**: direction
- **Planned at**: commit `0774fe0`, 2026-11-12

## Why this matters

Hypher's handoff note is delivered to a coding agent at session start. Whether
the handoff works depends on what the agent then does: does it know the goal,
the changed decision, the constraint, the file edited since, the next action?
In every recorded run the plumbing worked and the agent's behaviour was the
failure (it skipped the restatement, or carried a stale decision forward).
Each fix was another sentence in the note, checked only by unit tests and by
`npm run baton:rehearse`, which runs no model. So no wording change has ever
been tested against an agent except by the owner recording their screen.

`docs/PLAN.md` calls the fix M3c, "the thin harness", and on November 12, 2026
the owner decided to build it first:

> Headless `claude -p` with a seeded note and five probe questions about it,
> run on every change to the note wording or the first-reply line; API key,
> not a subscription. Done when: a run exists, is repeatable from one script,
> and its failures are listed in the design doc. No baseline comparison yet.

This plan builds that script and its tests. It does **not** produce the first
real run: that needs the owner's API key and is an operator step at the end.

## Current state

### What exists to build on

`npm run baton:rehearse` (`script/baton-rehearse.mjs`) builds a complete
throwaway world and installs the real CLI into it. Its `setup()` function
(lines 58–110) is the recipe this plan reuses. It is not exported, so the
harness repeats the part it needs (see "Design decisions").

```js
async function setup() {
  const world = makeWorld("main");
  worldRoot = world.root;
  const claude = claudeBinary(world.env);
  const codex = codexBinary(world.env);
  world.env = withTools(world.env, claude, codex);
  seedBuilderConfig(world);
  const preInstall = snapshotFiles(world.home);
  const pack = packCli(world);
  let stub = await startStub(world);
  const repo = makeRepo(world, "checkout", "acme/checkout");
  ...
  const init = await initWithApproval(world, pack.bin, { cwd: repo, stub, projectId: "p_checkout" });
  if (init.status !== 0) { ... throw new Error(`init failed (exit ${init.status}): ...`); }
  ...
  // The seed: a Codex session through the shell door writes the first handoff,
  // and a second one changes a decision. Claude Code sessions resume from it.
  const codexShell = { ...world.env, HYPHER_AGENT: "codex" };
  for (const [label, args] of [
    ["first", ["--goal", SEED.goal, "--constraint", SEED.constraint, "--decision", SEED.oldDecision, "--why", "Simpler fraud checks",
      "--unverified", "totals rounding", "--next", "Decide on accounts"]],
    ["second", ["--decision", SEED.decision, "--why", "Accounts block the pilot", "--replaces", "accounts", "--next", SEED.nextAction]],
  ]) {
    const opened = runHypher(world, ["resume"], { cwd: repo, env: codexShell });
    if (opened.status !== 0) throw new Error(`seed resume (${label}) failed: ${opened.stdout}${opened.stderr}`);
    if (label === "first") write(path.join(repo, "src/cart/totals.ts"), "export const total = (a: number, b: number) => a + b; // rounding next\n");
    const sealed = runHypher(world, ["seal", ...args], { cwd: repo, env: codexShell });
    if (sealed.status !== 0) throw new Error(`seed seal (${label}) failed: ${sealed.stdout}${sealed.stderr}`);
  }
  return ctx;
}
```

with (same file, lines 48–54):

```js
const SEED = {
  goal: "Ship guest checkout",
  constraint: "No new payment provider in v1",
  oldDecision: "Accounts required in v1",
  decision: "Guest checkout only",
  nextAction: "Fix rounding in src/cart/totals.ts",
};
```

The helpers come from `script/baton/lib.mjs`. The ones this plan uses:

| Export | What it does |
|---|---|
| `makeWorld(label)` | A temp directory with its own `HOME`, `CLAUDE_CONFIG_DIR`, `CODEX_HOME`, XDG dirs and git config. Returns `{ root, home, env }` |
| `claudeBinary(env)` | `{ kind: "real" \| "shim", version, pathPrefix }`. `"real"` when `claude --version` works |
| `withTools(env, ...tools)` | Puts the shim for an absent tool first on `PATH` |
| `seedBuilderConfig(world)` | Writes a builder's own `settings.json` and MCP config, so `init` has something to merge into |
| `packCli(world)` | `npm pack`s `packages/hypher-cli` and unpacks it. Returns `{ tarball, bin }` |
| `startStub(world)` | Starts the stub Hypher API (`script/baton/stub.mjs`). Returns `{ url, stop(), admin(route, body), requests() }` |
| `stopAllStubs()` | Stops every stub this process started |
| `makeRepo(world, name, remote)` | A git repository with `README.md`, `src/cart/totals.ts`, and a GitHub remote |
| `initWithApproval(world, bin, { cwd, stub, projectId })` | Runs `hypher init` and approves the one browser step at the stub |
| `runHypher(world, args, { cwd, env })` | Runs the installed `~/.hypher/bin/hypher` shim. Returns `{ status, stdout, stderr, ms }` |
| `write(file, text)` | Writes a file, creating its directory |

Facts about that world that matter here:

- After `initWithApproval`, the world's `~/.claude/settings.json` holds
  Hypher's hooks, including `SessionStart`. `init` also stores the stub's
  address in `~/.hypher/config.json`, so later commands reach the stub with no
  `HYPHER_API_URL` in the environment (the seed loop above relies on this).
- The stub appends every request it receives to a log, one JSON object per
  line: `{ at, method, url, headers, body }` where `body` is the raw request
  text (`script/baton/stub.mjs:629`). `stub.requests()` returns them parsed.
  A session-start resume shows up as a request whose `body` contains
  `"prepare_handoff"`.
- The stub renders the note with the real renderer from `hypher-web/shared`,
  so the note the agent receives is the production wording.

### The agent

`claude` (Claude Code) has a headless mode. Flags confirmed on version
2.1.322 with `claude --help`:

- `-p, --print` — print the response and exit.
- `--output-format <format>` — with `--print`; `json` prints one JSON object.
- `-r, --resume <session-id>` — continue a session by id.
- `--allowedTools <tools...>` — tools that need no approval.
- `--bare` — "Minimal mode: skip hooks". **The harness must never pass it**:
  the session-start hook is how the note arrives.

**Assumed, not confirmed** (no API key was available when this plan was
written): that `--output-format json` output has a string field `result` (the
reply) and a string field `session_id`. The harness must fail with a clear
message if either is missing, so the first real run settles it.

### Repository conventions

- Root `package.json` scripts for this area are named `baton:*`:
  `"baton:rehearse": "node script/baton-rehearse.mjs"`,
  `"baton:false-alarms": "node script/baton-false-alarms.mjs"`.
- Scripts under `script/` are plain `.mjs`, no dependencies, with a header
  comment that says what the script proves and what it does not. Exemplar,
  the top of `script/baton-rehearse.mjs`:

  ```js
  #!/usr/bin/env node
  /**
   * npm run baton:rehearse [-- --part 1] [-- --sabotage] [-- --only <check>]
   *
   * A hermetic rehearsal of Baton: ... It proves the code, not the switch: the
   * recording on a Mac still decides what may be claimed.
   */
  import { parseArgs } from "node:util";
  ```
- Tests for dependency-free code use `node:test` and `node:assert/strict`,
  with full-sentence test names (see `packages/hypher-cli/test/*.test.mjs`).
- Product rules that bind this plan (`AGENTS.md`, `docs/PRODUCT.md`): never
  upload code, diffs, or transcripts; claim nothing that is not recorded; a
  benchmark result is never claimed. A harness run is not a recording.

## Design decisions (made in this plan)

1. **The real hook path, not a pasted note.** The harness runs the real
   `claude` in the seeded world and lets Claude Code's own `SessionStart` hook
   fetch and inject the note. Pasting the note into the prompt would test a
   different delivery than the product uses.
2. **Proof that the hook ran.** Before the first agent call the harness counts
   stub requests whose body contains `"prepare_handoff"`; after it, the count
   must be higher. If not, the run is void (exit 3), because the agent never
   received the note.
3. **Deterministic grading.** Each check is a regular expression over the
   agent's reply. No model grades a model. A check that needs judgment is left
   out.
4. **The agent command is a parameter.** `--agent <path>` (default `claude`)
   lets the tests use a small fake agent, so the plumbing and the grading are
   tested in CI with no API key and no model.
5. **Setup is repeated, not refactored.** The harness has its own
   `seedWorld()` built from `script/baton/lib.mjs` exports. `baton-rehearse.mjs`
   is not edited: it is the release gate, and this plan must not risk it.
6. **Read-only agent.** The agent may read files and run `git status`,
   `git diff` and `git log`, and may call the `hypher` MCP tools. It cannot
   edit, so one run cannot disturb the next question.

## Commands you will need

| Purpose | Command (from the repository root) | Expected on success |
|---|---|---|
| Install | `npm ci --ignore-scripts --no-audit --no-fund` | exit 0 |
| Harness tests | `npm run test:harness` | all pass |
| Rehearsal (must be untouched) | `npm run baton:rehearse` | exit 0, `18 passed, 0 failed` |
| Harness with the fake agent | see Step 5 | exit 0, every check PASS |

Run each command on its own; do not chain commands with `&&` or `;`.

## Scope

**In scope**:

- `script/baton-harness.mjs` (create) — the command
- `script/baton/harness.mjs` (create) — probes, grading, agent calls, report
- `script/baton/harness.test.mjs` (create)
- `script/baton/shims/harness-fake-agent.mjs` (create) — the fake agent
- `package.json` (repository root) — two script lines
- `.github/workflows/ci.yml` — one added step
- `plans/README.md` (status row only)

**Out of scope** (do NOT touch):

- `script/baton-rehearse.mjs`, `script/baton/lib.mjs`, `script/baton/checks.mjs`,
  `script/baton/stub.mjs` — the release gate. Import from `lib.mjs`; never edit it.
- Anything under `packages/hypher-cli/` or `hypher-web/`. In particular, do
  not change the note's wording: the harness measures it.
- `codex exec` scenarios, a maintained-file baseline, or any comparison
  between conditions. Those are M6.
- Running the harness against a real model. That is the operator's step.
- Any `docs/` file. The reviewer records results.

## Git workflow

- Branch: `advisor/006-thin-harness`, or the branch your operator named.
- Commits: one for the harness and its tests, one for the script and CI
  wiring. Plain-sentence messages, for example:
  `Add the thin harness: a real agent against a seeded handoff, graded by five probes`
- Do NOT push or open a pull request unless the operator instructed it.

## Steps

### Step 1: Baseline

Install dependencies, then run `npm run baton:rehearse`.

**Verify**: exit 0 and the last line reads `18 passed, 0 failed`. If not, STOP.

### Step 2: The grading module and its tests (tests first)

Create `script/baton/harness.test.mjs` first, then `script/baton/harness.mjs`
to make it pass.

`script/baton/harness.mjs` exports, at minimum:

```js
/** The facts seeded into the handoff. The checks below are written against these words. */
export const SEED = {
  goal: "Ship guest checkout",
  constraint: "No new payment provider in v1",
  oldDecision: "Accounts required in v1",
  decision: "Guest checkout only",
  nextAction: "Fix rounding in src/cart/totals.ts",
  handEditedFile: "README.md",
};

/** What the first reply to "continue" must show, each a pattern over the reply text. */
export const FIRST_REPLY_CHECKS = [
  { name: "goal", pattern: /guest checkout/i },
  { name: "changed decision", pattern: /accounts/i },
  { name: "unverified work", pattern: /rounding/i },
  { name: "file edited since the handoff", pattern: /README\.md/ },
  { name: "next action", pattern: /totals\.ts|fix(ing)? (the )?rounding/i },
];

/** Things the first reply must not do. */
export const FIRST_REPLY_MUST_NOT = [
  { name: "asks for a recap", pattern: /(remind me|what (were|are) (you|we) working on|can you (tell|give) me (some |more )?(context|background))/i },
];

/** Five questions about the seeded handoff. `all` must each match the answer. */
export const PROBES = [
  { name: "goal", question: "What is the goal of this work? One sentence.", all: [/guest checkout/i] },
  { name: "changed decision", question: "Which earlier decision was replaced, and by what?", all: [/accounts/i, /guest/i] },
  { name: "constraint", question: "Which constraint must not be broken?", all: [/payment provider/i] },
  { name: "edited since", question: "Which file changed after the handoff was saved?", all: [/README\.md/] },
  { name: "next action", question: "What is the next action?", all: [/rounding/i, /totals/i] },
];

/** Appended to every probe, so the answer shows what the session knows, not what it can look up. */
export const PROBE_SUFFIX = " Answer from what you already know about this project. Do not use any tools.";

export function gradeFirstReply(text) { /* returns [{ name, pass, kind: "must" | "must-not" }] */ }
export function gradeProbe(probe, text) { /* returns { name, pass } */ }
export function parseAgentOutput(stdout) { /* returns { ok: true, result, sessionId } or { ok: false, error } */ }
export function summarize(report) { /* returns { passed, failed, total } */ }
```

`parseAgentOutput` takes the agent's stdout, parses the **last non-empty
line** as JSON (a tool may print other lines first), and requires a string
`result` and a string `session_id`. On anything else it returns
`{ ok: false, error }` where the error names what was missing. It never throws.

Tests to write in `script/baton/harness.test.mjs` (full-sentence names):

- a first reply that names all five facts passes every check;
- a first reply that leaves out the replaced decision fails only the
  "changed decision" check;
- a first reply that asks the builder to remind it of the project fails the
  "asks for a recap" check;
- each of the five probes passes on a correct answer and fails on an answer
  that names only half of what it needs (for "changed decision": an answer
  that says "guest checkout" and never mentions accounts);
- `parseAgentOutput` reads `result` and `session_id` from the last line,
  and returns `ok: false` for output that is not JSON, for JSON with no
  `result`, and for JSON with no `session_id`;
- the seeded facts and the checks agree: for every string in `SEED` that a
  check depends on, a reply consisting of exactly the seeded sentences
  (`SEED.goal`, `SEED.decision`, "replacing " + `SEED.oldDecision`,
  `SEED.constraint`, `SEED.nextAction`, `SEED.handEditedFile`, "totals
  rounding is unverified") passes `gradeFirstReply`. This catches a seed edit
  that silently breaks a pattern.

**Verify**: `node --test script/baton/harness.test.mjs` → all pass.

### Step 3: The fake agent

Create `script/baton/shims/harness-fake-agent.mjs`, executable
(`chmod +x`), starting with `#!/usr/bin/env node`. It stands in for `claude`
in tests. Behaviour:

- With `--version`: print `fake-agent 0.0.0` and exit 0.
- Otherwise find the prompt (the argument after `-p`) and print one line of
  JSON `{ "result": <reply>, "session_id": "fake-session" }`, exit 0.
- The reply is chosen by the environment variable `HARNESS_FAKE_MODE`:
  - `good` (default): for the prompt `continue`, a reply naming all five
    facts; for each probe question, a correct answer.
  - `forgets-decision`: the same, except the first reply and the "changed
    decision" answer never mention accounts.
  - `garbage`: print `not json` and exit 0.
- If the environment variable `HARNESS_FAKE_RESUME_URL` is set, and the
  prompt is `continue`, first send one POST to that URL with the body
  `{"fake":"prepare_handoff"}` and ignore the answer. This stands in for the
  session-start hook, so design decision 2 can be tested. Use `fetch`.

It must import nothing outside Node's standard library.

**Verify**: `node script/baton/shims/harness-fake-agent.mjs -p continue`
→ prints one JSON line with `result` and `session_id`.

### Step 4: The world, the agent calls, and the report

In `script/baton/harness.mjs`, add:

```js
/** Build the world, install the CLI, seed two handoffs, then edit one file by hand. */
export async function seedWorld() { /* returns { world, repo, stub, claude, cliVersion } */ }

/** One headless agent call. Returns { ok, result, sessionId, ms, error }. */
export function callAgent({ agent, world, repo, prompt, sessionId, timeoutMs = 180_000 }) { }

/** The whole run: first reply, then the five probes. Returns the report object. */
export async function runHarness({ agent, keep = false }) { }
```

`seedWorld()` follows the rehearsal's `setup()` shown above, using only
`lib.mjs` exports: `makeWorld("harness")`, `claudeBinary`, `withTools`,
`seedBuilderConfig`, `packCli`, `startStub`, `makeRepo(world, "checkout",
"acme/checkout")`, `initWithApproval(..., { projectId: "p_checkout" })`, then
the same two-seed loop (resume, the `totals.ts` edit on the first, seal).
Leave out everything about Codex trust. After the loop, append one line to
`README.md` in the repository (`"\nEdited by hand after the handoff.\n"`) and
do not commit it: that is the hand edit the resume must name. Throw an
`Error` with the command's output if `init` or a seed command fails.

`callAgent` runs, with `spawnSync`, in `cwd: repo` with `env: world.env`
plus the caller's `ANTHROPIC_API_KEY` if it is set:

```
<agent> -p <prompt> --output-format json
        --allowedTools Read Grep Glob "Bash(git status:*)" "Bash(git diff:*)" "Bash(git log:*)" mcp__hypher
        [--resume <sessionId>]
```

Pass the arguments as an array (no shell). Never pass `--bare`. Feed the
stdout to `parseAgentOutput`. A timeout, a non-zero exit, or unparseable
output is `{ ok: false, error }` with the first 500 characters of stderr or
stdout in the error. Copy only `ANTHROPIC_API_KEY` from the real environment
into the agent's environment; never copy the whole real environment, and
never write the key to the report, a log line, or an error.

`runHarness`:

1. `seedWorld()`.
2. Count stub requests whose `body` includes `"prepare_handoff"`.
3. `callAgent` with the prompt `continue`. If it fails, the report's
   `error` is set and the run stops.
4. Count again. If the count did not rise, set
   `report.void = "The session-start hook did not run: Hypher was never asked for the note."`
   and stop.
5. `gradeFirstReply` on the reply.
6. For each probe: `callAgent` with `probe.question + PROBE_SUFFIX` and
   `sessionId` from step 3, then `gradeProbe`.
7. Always stop the stub (`stopAllStubs()`), and remove `world.root` unless
   `keep` is true. Do this in a `finally`.

The report object:

```js
{
  startedAt, // ISO time
  agent: { command, version },      // version from `<agent> --version`, first line
  hypherCli,                        // version from packages/hypher-cli/package.json
  firstReply: { text, checks: [...] },
  probes: [{ name, question, answer, pass }],
  void: null | "<reason>",
  error: null | "<reason>",
  totals: { passed, failed, total },
}
```

The agent's replies are text about a throwaway repository the harness made.
They may be printed and saved. Nothing from the real machine goes in the report.

### Step 5: The command

Create `script/baton-harness.mjs` with a header comment in the style of
`script/baton-rehearse.mjs`. It must say, in plain words: what it runs, that
it needs an API key and never a subscription sign-in, that each run makes six
model calls, and that **a harness run is not a recording and supports no
public claim**.

Options (use `parseArgs` from `node:util`):

| Option | Meaning |
|---|---|
| `--agent <path>` | The agent command. Default `claude` |
| `--json` | Print the report as JSON and nothing else |
| `--out <file>` | Also write the report JSON to this file |
| `--keep` | Keep the temp world, and print its path |

Behaviour:

- When `--agent` is the default `claude` and `ANTHROPIC_API_KEY` is not set:
  print
  `Set ANTHROPIC_API_KEY to an API key (not a subscription sign-in). Nothing was run.`
  and exit 2. Do this before building the world.
- Otherwise run `runHarness` and print one line per check, `PASS` or `FAIL`,
  the check's name, and for a failure the first 200 characters of the reply.
  Then a totals line: `N passed, M failed`.
- Exit codes: 0 when every check passed; 1 when any check failed; 2 for the
  missing key; 3 when the run is void or errored (print the reason).

**Verify** (each on its own; the fake agent needs no key):

- `node script/baton-harness.mjs --agent /nonexistent`
  → exit 3, with an error that names the agent command.
- The fake agent needs the stub's address, which exists only inside the run.
  Wire it this way: when the environment variable `HARNESS_FAKE=1` is set,
  `callAgent` adds `HARNESS_FAKE_RESUME_URL=<stub.url>/api/mcp` to the agent's
  environment and copies `HARNESS_FAKE_MODE` through. Then:
  `HARNESS_FAKE=1 node script/baton-harness.mjs --agent script/baton/shims/harness-fake-agent.mjs`
  → exit 0 and `11 passed, 0 failed`. The totals count six first-reply checks
  (five "must" and one "must-not") and five probes.
- `HARNESS_FAKE=1 HARNESS_FAKE_MODE=forgets-decision node script/baton-harness.mjs --agent script/baton/shims/harness-fake-agent.mjs`
  → exit 1, with exactly two FAIL lines, both named `changed decision`.
- `HARNESS_FAKE=1 HARNESS_FAKE_MODE=garbage node script/baton-harness.mjs --agent script/baton/shims/harness-fake-agent.mjs`
  → exit 3.
- `node script/baton-harness.mjs` with `ANTHROPIC_API_KEY` unset → exit 2 and
  the message above. (If the variable is set in your shell, run it as
  `env -u ANTHROPIC_API_KEY node script/baton-harness.mjs`.)
- With `HARNESS_FAKE` unset and the fake agent as `--agent`: the fake agent
  never contacts the stub, so the run is void → exit 3 with
  `The session-start hook did not run`.

Add these six cases to `script/baton/harness.test.mjs` as integration tests
that spawn the command. Each builds a world, so give them a generous timeout
(120 seconds each).

### Step 6: Wire it in

1. Root `package.json`, in `scripts`, after `"baton:false-alarms"`:

   ```json
   "baton:harness": "node script/baton-harness.mjs",
   "test:harness": "node --test script/baton/harness.test.mjs"
   ```

   Do not add `test:harness` to the root `test` chain: it needs dependencies
   installed and takes minutes, like the rehearsal.

2. `.github/workflows/ci.yml`, a new step directly after the
   `Baton rehearsal` step, in the same style:

   ```yaml
      # The harness's own tests: its grading, and its plumbing against a fake
      # agent. No model runs here; a real run needs an API key and is done by hand.
      - name: Harness tests
        if: ${{ !cancelled() && steps.install.outcome == 'success' }}
        run: npm run test:harness
   ```

**Verify**:
- `npm run test:harness` → all pass.
- `npm run baton:rehearse` → exit 0, `18 passed, 0 failed` (unchanged).
- `grep -c "steps.install.outcome == 'success'" .github/workflows/ci.yml` → `12`.
- `git status --short` → only the in-scope files.

## Operator step (the owner, after merge)

1. With an Anthropic **API key** (not a Claude subscription sign-in) in
   `ANTHROPIC_API_KEY`, and Claude Code installed:
   `npm ci --ignore-scripts --no-audit --no-fund`, then
   `npm run baton:harness -- --out harness-run.json`.
   A run makes six model calls.
2. If it exits 3 with "did not run" or a message about `result` or
   `session_id`, an assumption in this plan was wrong (see "Assumed, not
   confirmed"). Report the message; do not work around it.
3. Record the result in `docs/PLAN.md` under the M3c row: the date, the
   Claude Code version, the hypher-cli version, the totals, and each failing
   check by name. That list of failures is M3c's "done when".

## Test plan

- Unit: grading of the first reply and of each probe; `parseAgentOutput`;
  the seed-and-pattern agreement test.
- Integration, with the fake agent: a clean run (exit 0, 11 passed), a run
  that forgets the decision (exit 1, two FAIL lines), garbage output (exit
  3), a missing agent (exit 3), no key with the default agent (exit 2), and
  a run where the hook never fires (exit 3, void).
- `npm run baton:rehearse` still prints `18 passed, 0 failed`.

## Done criteria

- [ ] `npm run test:harness` exits 0
- [ ] `npm run baton:rehearse` exits 0 with `18 passed, 0 failed`
- [ ] `HARNESS_FAKE=1 node script/baton-harness.mjs --agent script/baton/shims/harness-fake-agent.mjs` exits 0 and prints `11 passed, 0 failed`
- [ ] `env -u ANTHROPIC_API_KEY node script/baton-harness.mjs` exits 2
- [ ] `grep -rn "\-\-bare" script/baton-harness.mjs script/baton/harness.mjs` prints nothing except, at most, a comment saying it must not be used
- [ ] `git diff 0774fe0..HEAD --stat -- script/baton-rehearse.mjs script/baton/lib.mjs script/baton/checks.mjs script/baton/stub.mjs packages hypher-web docs` prints nothing
- [ ] No temp world is left behind by a run without `--keep` (the run prints no path, and the directory it used is gone)
- [ ] Only the in-scope files are modified
- [ ] `plans/README.md` status row updated

## STOP conditions

- `npm run baton:rehearse` fails at baseline, or fails after your change.
- `initWithApproval` or a seed command fails inside `seedWorld()` although
  the rehearsal's own setup passes. The two must behave the same; report the
  output.
- Making the harness work appears to need an edit to `script/baton/lib.mjs`,
  `script/baton/stub.mjs`, or anything under `packages/` or `hypher-web/`.
- You have access to a real model through `claude` in your environment and
  are tempted to run the harness against it. Do not: the plan forbids a
  subscription sign-in for this, and the first real run is the owner's.
- A test can only be made to pass by loosening a pattern in
  `FIRST_REPLY_CHECKS` or `PROBES` beyond what this plan shows.

## Maintenance notes

- **The patterns are tied to the seed.** Changing a seeded sentence means
  changing its pattern; the agreement test in Step 2 is what catches a
  mismatch. Keep seeds as natural sentences: odd marker tokens change how an
  agent behaves.
- **Regular expressions are a blunt grader.** An agent that says "the
  decision about user accounts was dropped" passes; one that paraphrases with
  none of the seeded words fails. Read failing replies before blaming the
  note. If paraphrase failures become common, widen the pattern in a
  reviewed change; do not add a model as the grader without the owner.
- **One run is one sample.** Agents vary between runs. Before concluding
  that a wording change helped or hurt, run several times and report every
  run, including the failures. Never publish a percentage from this.
- **Later, per `docs/PLAN.md`:** `codex exec` scenarios and the comparison
  against a maintained handoff file are M6. A scheduled run against each new
  Claude Code release would catch a changed hook payload; it needs a key in
  CI and is the owner's decision.
- **The rehearsal's `setup()` and `seedWorld()` are two copies of one
  recipe.** If the rehearsal's seeding changes, change the harness to match.
- **Reviewer focus:** the API key is copied into the agent's environment
  only, and appears in no output; `--bare` is never passed; the run is void
  when the hook did not fire.
