# Plan 010: At session start the builder sees a short summary of the handoff, shown by Hypher itself

> **Executor instructions**: Follow this plan step by step. Run every
> verification command and confirm the expected result before moving to the
> next step. If anything in the "STOP conditions" section occurs, stop and
> report — do not improvise. When done, update the status row for this plan
> in `plans/README.md` — unless a reviewer dispatched you and told you they
> maintain the index.
>
> **Drift check (run first)**: `git diff --stat 0164f33..HEAD -- packages/hypher-cli/src/hooks/index.mjs packages/hypher-cli/src/session.mjs packages/hypher-cli/test hypher-web/shared/handoffNote.ts hypher-web/shared/ledgerNote.ts hypher-web/shared/ledgerNoteLocal.ts`
> If any of those changed since this plan was written, compare the
> "Current state" excerpts against the live code before proceeding; on a
> mismatch, treat it as a STOP condition.

## Status

- **Priority**: P1
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: direction
- **Planned at**: commit `0164f33`, 2026-11-14

## Why this matters

When a coding agent starts a session, Hypher's hook hands it the handoff
note. The builder never sees that note. They only learn that the handoff
arrived if the agent chooses to restate it in its first reply, and in the
recorded runs the agent sometimes did not. The proof that "the next agent
already knows" therefore rested on the agent's behaviour, which Hypher does
not control.

The owner decided on November 12, 2026 (`docs/PLAN.md`, "Review of November
12, 2026", decision 2) that the hook shows the builder the handoff summary
itself. After this plan, a session that starts with a handoff shows the
builder four or five short lines from Hypher: which handoff was loaded, the
goal, whether the files match, the last checkpoint, and the next action. The
agent still receives the full note exactly as before.

## Current state

All paths are under `packages/hypher-cli/` unless they start with `hypher-web/`.

### The hook output (`src/hooks/index.mjs`)

Lines 92–93:

```js
/** The resume statuses whose one line is also shown to the person (`systemMessage`), not only given to the model. */
const PERSON_SEES = new Set(["unavailable", "not-connected", "unlinked"]);
```

The end of `sessionStart` (lines 146–153):

```js
  if (result.status === "not-git" || !result.note) return null;
  recordStartOutcome(env, { at: began, status: result.status, elapsedMs: Date.now() - began, retried, cause: result.unavailable, firstCause });
  // After the note is read and rendered, so the note never names its own checkpoint. Queued, not uploaded:
  // the next session on this computer sends it.
  if (agent === "claude-code") await recordStartCheckpoint(env, result.snapshot, agent);
  const output = { hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: result.note } };
  // The person sees these three too: the model alone may never mention that Hypher is not there.
  return PERSON_SEES.has(result.status) ? { systemMessage: result.note, ...output } : output;
}
```

`additionalContext` goes to the model. `systemMessage` is a hook output field
that Claude Code and Codex show to the person. Today it is set only for the
three failure statuses.

### What `resumeHere` returns (`src/session.mjs`)

Its statuses include `"ready"` (a handoff was loaded) and `"no-handoff"`
(the project is linked but nothing has been saved yet). For `"ready"` it
returns (lines 195–204):

```js
  return {
    status: "ready",
    note,
    verdict,
    revision: prepared.revision,
    receiptId: prepared.receiptId,
    projectId: link.projectId,
    checkpoint: shownCheckpoint,
    snapshot,
    ...(wholeLedger ? { ledger: wholeLedger } : {}),
```

`note` is the text the model receives. It is rendered by one of two
renderers, and both put these facts on their own lines with fixed prefixes:

- `hypher-web/shared/handoffNote.ts` (a project whose ledger is off):
  `` `Goal: ${...}` ``, a line starting `Tree: `, an optional line starting
  `Last checkpoint: `, and a line starting `Next: `.
- `hypher-web/shared/ledgerNote.ts` with `ledgerNoteLocal.ts` (ledger on):
  the same prefixes. `ledgerNoteLocal.ts` names them:

  ```ts
    tree: "Tree: ",
    ...
    next: "Next: ",
  ```

Examples of the `Tree:` line (`handoffNote.ts`, lines 114–134):

```
Tree: matches the handoff exactly.
Tree: matches the handoff except files edited since: README.md.
Tree: behind the handoff by 2 commits. <a sentence telling the agent to stop>
```

The `Last checkpoint:` line (`handoffNote.ts:166`):

```
Last checkpoint: 4 min ago (14:02) from claude-code (PostToolUse), not sealed · branch ...
```

The `Next:` line can end with a hint for the agent (`ledgerNote.ts:199`):

```ts
`Next: ${nextText}${input.acknowledge ? ` Then acknowledge this handoff: ${input.acknowledge}.` : ""}`,
```

Both renderers are copied into `packages/hypher-cli/vendor/` by
`script/sync-hypher-shared.mjs`. **This plan does not edit them or their
copies.** It reads the lines out of the finished note, so the builder sees
exactly the words the agent was given.

### Tests that pin today's behaviour

- `test/networkHonesty.test.mjs`, lines 230–242: for the three failure
  statuses, `systemMessage` equals `additionalContext`. Must keep passing.
- `test/coldStart.test.mjs`, line 150, in a test whose note says
  "no handoff saved yet":

  ```js
    assert.equal(output.systemMessage, undefined, "nothing to tell the person: Hypher was there");
  ```

  That is the `"no-handoff"` status. This plan leaves it silent, so the
  assertion still holds.

### Conventions

- Plain `.mjs`, no dependencies, `node:test`, full-sentence test names.
- Comments give the reason in a plain sentence.
- Tests use a temp `HOME` (see `world()` in `test/flightRecorder.test.mjs`)
  and a fake Hypher server (see `fakeHypher()` in the same file and in
  `test/coldStart.test.mjs`). Never touch the real `~/.hypher`.
- The just-works brief's rule for this surface: "Silent when it works. One
  plain line when it does not." The owner's decision changes "silent" to "a
  short summary" for the one case where a handoff was loaded.

## Design decisions (made in this plan)

1. **Only for `"ready"`.** No summary when there is no handoff yet, and the
   three failure statuses keep their one line.
2. **The lines come from the note.** A pure function picks the `Goal:`,
   `Tree:`, `Last checkpoint:` and `Next:` lines out of the note text. The
   builder and the agent can never be shown different facts.
3. **Short.** A heading line plus at most four lines, each cut to 200
   characters. The hint to the agent after `Next:` is removed: it is an
   instruction for the model, not information for the person.
4. **If a line is missing, it is left out.** A note this CLI does not
   recognise (a future format) gives just the heading line. The summary never
   blocks or fails a session start.

## Commands you will need

| Purpose | Command (from the repository root) | Expected on success |
|---|---|---|
| CLI tests | `npm run test:cli` | exit 0; 207 passed at planning time |
| One test file | `node --test packages/hypher-cli/test/handoffSummary.test.mjs` | all pass |
| Vendored copies | `node script/sync-hypher-git.mjs --check` | exit 0 |
| Rehearsal | `npm run baton:rehearse` | exit 0, `18 passed, 0 failed` (needs `npm ci --ignore-scripts --no-audit --no-fund` first) |
| Harness tests | `npm run test:harness` | exit 0 (needs the same install) |

Run each command on its own; do not chain commands with `&&` or `;`.

## Scope

**In scope**:

- `packages/hypher-cli/src/handoffSummary.mjs` (create)
- `packages/hypher-cli/src/hooks/index.mjs`
- `packages/hypher-cli/test/handoffSummary.test.mjs` (create)
- `plans/README.md` (status row only)

**Out of scope** (do NOT touch):

- `hypher-web/shared/handoffNote.ts`, `ledgerNote.ts`, `ledgerNoteLocal.ts`,
  and everything under `packages/hypher-cli/vendor/`. The note's wording is
  measured by the harness and pinned by golden fixtures.
- `src/session.mjs`. The summary is built in the hook from `result.note`.
- The first-reply instruction in the note. Whether the agent should still
  restate the handoff is an open question for the owner (`docs/PLAN.md`,
  open question 2).
- `packages/hypher-cli/package.json` (no version bump).
- `extensions/cursor/`. The Cursor plugin has its own hook scripts.
- Any existing test.

## Git workflow

- Branch: `advisor/010-hook-shows-handoff-summary`, or the branch your operator named.
- One commit. Plain-sentence message, for example:
  `At session start the builder sees a short summary of the handoff the agent was given`
- Do NOT push or open a pull request unless the operator instructed it.

## Steps

### Step 1: Baseline

Run `npm run test:cli`.

**Verify**: exit 0. Note the pass count. If not, STOP.

### Step 2: The summary function, test first

Create `packages/hypher-cli/test/handoffSummary.test.mjs`:

```js
// What the builder is shown at session start: a few lines taken from the note the agent was given.
import { test } from "node:test";
import assert from "node:assert/strict";
import { handoffSummary } from "../src/handoffSummary.mjs";

const NOTE = [
  "<hypher-memory>",
  "Handoff from codex, revision 12, saved 14:02.",
  "Goal: Ship guest checkout",
  "Constraints:",
  "- No new payment provider in v1",
  "Tree: matches the handoff except files edited since: README.md.",
  "Last checkpoint: 4 min ago (14:02) from claude-code (PostToolUse), not sealed · branch main",
  "Next: Fix rounding in src/cart/totals.ts Then acknowledge this handoff: call the hypher acknowledge tool.",
  "</hypher-memory>",
].join("\n");

test("the summary names the handoff, the goal, the tree, the last checkpoint, and the next action", () => {
  assert.equal(handoffSummary({ note: NOTE, revision: 12 }), [
    "Hypher: handoff revision 12 loaded.",
    "Goal: Ship guest checkout",
    "Tree: matches the handoff except files edited since: README.md.",
    "Last checkpoint: 4 min ago (14:02) from claude-code (PostToolUse), not sealed · branch main",
    "Next: Fix rounding in src/cart/totals.ts",
  ].join("\n"));
});

test("the hint to the agent after the next action is not shown to the builder", () => {
  const summary = handoffSummary({ note: NOTE, revision: 12 });
  assert.doesNotMatch(summary, /acknowledge/i);
});

test("a line the note does not have is left out", () => {
  const withoutCheckpoint = NOTE.split("\n").filter((line) => !line.startsWith("Last checkpoint: ")).join("\n");
  assert.equal(handoffSummary({ note: withoutCheckpoint, revision: 3 }).split("\n").length, 4);
  assert.doesNotMatch(handoffSummary({ note: withoutCheckpoint, revision: 3 }), /Last checkpoint/);
});

test("a note in a format this CLI does not know gives the heading line alone", () => {
  assert.equal(handoffSummary({ note: "something else entirely", revision: 7 }), "Hypher: handoff revision 7 loaded.");
  assert.equal(handoffSummary({ note: "", revision: undefined }), "Hypher: handoff loaded.");
});

test("a very long line is cut to 200 characters and marked", () => {
  const long = NOTE.replace("Goal: Ship guest checkout", `Goal: ${"x".repeat(500)}`);
  const goal = handoffSummary({ note: long, revision: 12 }).split("\n")[1];
  assert.equal(goal.length, 200);
  assert.ok(goal.endsWith("…"));
});

test("only the first line with each prefix is used, and prefixes inside other lines are ignored", () => {
  const tricky = `${NOTE}\nGoal: a second goal line that must not appear\n- a decision that says Tree: something`;
  const summary = handoffSummary({ note: tricky, revision: 12 });
  assert.doesNotMatch(summary, /second goal/);
  assert.equal(summary.split("\n").filter((line) => line.startsWith("Tree: ")).length, 1);
});

test("a tree line that tells the agent to stop is shown in full, up to the cut", () => {
  const stop = NOTE.replace(/^Tree: .*$/m, "Tree: behind the handoff by 2 commits. Stop: do not continue until the builder says so.");
  assert.match(handoffSummary({ note: stop, revision: 12 }), /Tree: behind the handoff by 2 commits\. Stop:/);
});
```

**Verify**: `node --test packages/hypher-cli/test/handoffSummary.test.mjs`
→ fails at import. Expected.

Create `packages/hypher-cli/src/handoffSummary.mjs`:

```js
/**
 * What the builder is shown at session start when a handoff was loaded. The agent gets the whole note;
 * the builder gets these few lines of it, so that "the next agent already knows" does not depend on the
 * agent choosing to say so. The lines are taken from the note itself: the builder and the agent are never
 * shown different facts.
 */

/** The note's own line prefixes (hypher-web/shared/handoffNote.ts and ledgerNote.ts), in the order shown. */
const LINES = ["Goal: ", "Tree: ", "Last checkpoint: ", "Next: "];
const MAX_LINE = 200;
/** What the note appends to its Next line for the agent. It is an instruction to the model, not news for the person. */
const AGENT_HINT = / Then acknowledge this handoff: .*$/;

function cut(line) {
  return line.length <= MAX_LINE ? line : `${line.slice(0, MAX_LINE - 1)}…`;
}

/**
 * @param {{ note: string, revision?: number }} input
 * @returns {string} A heading line, then the note's goal, tree, last-checkpoint, and next lines that exist.
 */
export function handoffSummary({ note, revision }) {
  const heading = Number.isInteger(revision) ? `Hypher: handoff revision ${revision} loaded.` : "Hypher: handoff loaded.";
  const noteLines = typeof note === "string" ? note.split("\n") : [];
  const picked = [];
  for (const prefix of LINES) {
    const line = noteLines.find((entry) => entry.startsWith(prefix));
    if (!line) continue;
    picked.push(cut(prefix === "Next: " ? line.replace(AGENT_HINT, "") : line));
  }
  return [heading, ...picked].join("\n");
}
```

**Verify**: `node --test packages/hypher-cli/test/handoffSummary.test.mjs`
→ 7 pass.

Before going on, check the prefixes against the real renderers, because the
test note above was written by hand:

- `grep -n '"Goal: \|`Goal: \|Tree: \|Last checkpoint: \|"Next: \|`Next: ' packages/hypher-cli/vendor/handoffNote.mjs packages/hypher-cli/vendor/ledgerNote.mjs packages/hypher-cli/vendor/ledgerNoteLocal.mjs`
  → each of the four prefixes appears at the start of a rendered line in at
  least one of the files. If a prefix is spelled differently in the renderer
  (for example `Next action: `), STOP and report: the plan's assumption is
  wrong and the fix is not to guess.

### Step 3: Show it

Append an end-to-end test to `packages/hypher-cli/test/handoffSummary.test.mjs`
that runs the real session-start hook against a fake Hypher holding a saved
handoff. Model it on an existing test that already does this: find one with
`grep -n "handleClaudeHook\|handleAgentHook" packages/hypher-cli/test/*.test.mjs`
and reuse that file's helpers by copying the small ones you need (`world`,
`fakeHypher`) into this test file. Do not import from another test file and
do not edit one. The test must assert, for a session start where a handoff
is loaded:

```js
  assert.match(output.systemMessage, /^Hypher: handoff revision \d+ loaded\./);
  assert.match(output.systemMessage, /\nGoal: /);
  assert.match(output.systemMessage, /\nNext: /);
  assert.doesNotMatch(output.systemMessage, /acknowledge/i);
  // The agent still gets the whole note, unchanged.
  assert.ok(output.hookSpecificOutput.additionalContext.length > output.systemMessage.length);
  assert.match(output.hookSpecificOutput.additionalContext, /Goal: /);
```

and, in a second test, that a linked project with no handoff yet still gives
`output.systemMessage === undefined`.

**Verify**: the first of these two tests fails (`systemMessage` is
undefined); the second passes.

Then, in `packages/hypher-cli/src/hooks/index.mjs`:

1. Import the function: `import { handoffSummary } from "../handoffSummary.mjs";`
2. Replace the last two lines of `sessionStart` with:

   ```js
  // The person sees these three too: the model alone may never mention that Hypher is not there.
  if (PERSON_SEES.has(result.status)) return { systemMessage: result.note, ...output };
  // A handoff was loaded: the person is shown a few lines of it, by Hypher, whatever the agent then says.
  if (result.status === "ready") return { systemMessage: handoffSummary({ note: result.note, revision: result.revision }), ...output };
  return output;
   ```

Change nothing else in the file.

**Verify**:
- `node --test packages/hypher-cli/test/handoffSummary.test.mjs` → all pass (9).
- `npm run test:cli` → exit 0, with 9 more passing tests than the Step 1 count.
- After `npm ci --ignore-scripts --no-audit --no-fund`:
  `npm run baton:rehearse` → exit 0, `18 passed, 0 failed`, and
  `npm run test:harness` → exit 0.
- `git status --short` → only the three in-scope files.

Commit.

## Test plan

- Seven unit tests for `handoffSummary`: the full summary, the removed agent
  hint, a missing line, an unknown format, a long line, duplicate and
  embedded prefixes, and a stop verdict.
- Two end-to-end tests through the real hook: a loaded handoff shows the
  summary and leaves the agent's note unchanged; no handoff shows nothing.
- No existing test is edited. `test/coldStart.test.mjs` and
  `test/networkHonesty.test.mjs` must pass unchanged.

## Done criteria

- [ ] `npm run test:cli` exits 0 with 9 more passing tests than the baseline
- [ ] `npm run baton:rehearse` exits 0 with `18 passed, 0 failed`
- [ ] `npm run test:harness` exits 0
- [ ] `git diff 0164f33..HEAD --stat -- hypher-web packages/hypher-cli/vendor packages/hypher-cli/package.json packages/hypher-cli/src/session.mjs extensions` prints nothing
- [ ] `git diff 0164f33..HEAD -- packages/hypher-cli/test/coldStart.test.mjs packages/hypher-cli/test/networkHonesty.test.mjs packages/hypher-cli/test/flightRecorder.test.mjs` prints nothing
- [ ] Only the in-scope files are modified
- [ ] `plans/README.md` status row updated

## Amendment of November 18, 2026: the 0.1.8 parity test declares this difference

The first execution stopped, correctly, at the STOP condition below: an
existing test asserts that a successful session start has no
`systemMessage`. The plan's "Tests that pin today's behaviour" missed it.

The test is `packages/hypher-cli/test/v1Parity.test.mjs`. It replays recorded
scenarios and compares everything the CLI sends and prints with
`test/fixtures/cli-0.1.8-v1.golden.json`. Where a later change was meant, the
test declares it: its header lists four declared differences, each removed
from the output by a check that accepts that difference and nothing else.
The second one is the `systemMessage` for the three failure statuses.

The summary is a meant change (decision 2 of the review of November 12,
2026). So it is declared as the fifth difference, in the same way. This
changes a check, and the commit and the pull request must say so at the top
(`REVIEW.md`, item 19).

**Now in scope**: `packages/hypher-cli/test/v1Parity.test.mjs`. Still out of
scope and must not change: `test/fixtures/cli-0.1.8-v1.golden.json` and
`test/v1Parity.mjs`.

**Step 3b: declare the fifth difference**

1. In the header comment, after the fourth difference, add a paragraph: "A
   FIFTH difference is declared (plan 010)". It says that a SessionStart
   hook that loaded a handoff gains a `systemMessage` the person sees; that
   it is exactly what `handoffSummary` builds from that same output's
   `additionalContext`, so the person is shown only lines the model was
   given; and that the check removes that key only from such an output.
2. Import `handoffSummary` from `../src/handoffSummary.mjs`.
3. Beside `stripDeclaredSystemMessage`, accept one more shape and report
   which kind was removed. A `systemMessage` is the declared summary only
   when all of these hold: the output's `hookEventName` is `SessionStart`;
   `additionalContext` is a string; the message's first line matches
   `/^Hypher: handoff revision (\d+) loaded\.$/`; and the whole message
   equals `handoffSummary({ note: additionalContext, revision: <that number> })`.
   If the note's own text names the revision, require the two numbers to
   agree as well, and say in your report whether it does.
4. Leave `assert.equal(systemMessages, 3, …)` counting only the three
   failure statuses, as it does now. Collect the summaries separately as
   `"<scenario> / <step>"` labels and compare the list with the exact labels
   your run finds, the way `clocks` is compared on line 101. Check each
   label against the golden: it must be a SessionStart hook step whose
   recorded output carries a loaded handoff's note.
5. Show the check still bites. Change the hook so the summary differs by one
   character and run the test: it must fail. Put the hook back. Then make
   the hook send a summary for one other status and run the test: it must
   fail. Put the hook back.

**Verify**:
- `node --test packages/hypher-cli/test/v1Parity.test.mjs` → all pass.
- `git diff --stat -- packages/hypher-cli/test/fixtures packages/hypher-cli/test/v1Parity.mjs` prints nothing.
- `npm run test:cli` → exit 0. The rehearsal and the harness tests as before.

Also corrected by the first execution: `packages/hypher-cli/vendor/ledgerNote.mjs`
does not exist. The ledger renderer is `hypher-web/shared/ledgerNote.ts`,
which writes `Goal: `, `Tree: `, and `Next: ` at line starts.

## STOP conditions

- A prefix the summary looks for is not what the renderers write (Step 2's
  grep).
- An existing test other than `v1Parity.test.mjs` (see the amendment above),
  or a rehearsal check, asserts that a successful session start has no
  `systemMessage` and now fails. Report which; do not edit it.
- The rehearsal or the harness tests fail after the change.
- Showing the summary seems to need a change to `src/session.mjs` or to
  anything under `vendor/`.

## Maintenance notes

- **The summary depends on the note's line prefixes.** If a renderer renames
  `Goal: `, `Tree: `, `Last checkpoint: `, or `Next: `, the summary quietly
  loses that line. `ledgerNoteLocal.ts` already treats these prefixes as a
  contract between the server and installed CLIs, so a rename is a breaking
  change there too.
- **Codex.** The same `sessionStart` function serves the Codex hook, and the
  Codex hook schema in `script/baton/fixtures/` allows `systemMessage`. It
  has not been seen in a real Codex session.
- **How it looks in Claude Code** (one block, or one line per newline) has
  not been seen either. The first real session after a release shows it. If
  a multi-line message renders badly, join the lines with ` · ` in
  `handoffSummary`; nothing else depends on the newlines.
- **Open question for the owner, unchanged by this plan:** with the summary
  shown by Hypher, the agent's own restatement may be redundant for the
  everyday same-tool case (`docs/PLAN.md`, open question 2). The harness
  measures the agent's first reply; decide with its results.
- **Needs a release.** This reaches builders with the next CLI version.
- **Reviewer focus:** the agent's `additionalContext` is byte-for-byte what
  it was; the summary is built only from the note and the revision number.
