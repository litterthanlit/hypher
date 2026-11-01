/**
 * M2 slice 6, the parity proof: for a project whose decision ledger is `off` or `shadow`, the CLI sends
 * and prints exactly what 0.1.8 did. `fixtures/cli-0.1.8-v1.golden.json` was recorded by `v1Parity.mjs`
 * on the unmodified tree, before the CLI learned to speak ops (its header names the commit). This plays
 * the same scenarios again and compares every request's route and body, all printed text, the hook and
 * bridge results, and the worktree state file.
 *
 * ONE difference is declared: when a list in the note is cut, the note's "(N more: run `hypher resume`)"
 * now says "run `hypher resume --full`", because `--full` prints the rest (mismatch 8 of the design). It
 * appears only where a list was cut, and nowhere else.
 *
 * A SECOND difference is declared (M3 slice 2): a SessionStart hook's output gains a `systemMessage` the person sees,
 * but only for the three statuses where Hypher is not there, and it is exactly the line already given to the model as
 * `additionalContext`. The check below removes that key only from such an output, so any other `systemMessage`, any
 * `systemMessage` that differs from its context, and any other change still fails the comparison with the golden.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { recordV1Parity } from "./v1Parity.mjs";
import { SANDBOX_LINE } from "../src/env.mjs";
import { HYPHER_UNAVAILABLE_LINE } from "../vendor/handoffNote.mjs";

const GOLDEN = JSON.parse(readFileSync(new URL("./fixtures/cli-0.1.8-v1.golden.json", import.meta.url), "utf8"));
const OLD_HINT = "run `hypher resume`";
const NEW_HINT = "run `hypher resume --full`";

test("the golden is a recording of 0.1.8 from a named commit", () => {
  assert.equal(GOLDEN.header.cliVersion, "0.1.8");
  assert.match(GOLDEN.header.recordedAtCommit, /^[0-9a-f]{7}$/);
  assert.ok(GOLDEN.scenarios.length >= 20);
});

const NOT_CONNECTED = "Hypher is not connected on this computer; starting without it. Run `hypher init` in a terminal.";
const UNLINKED = /^Hypher: [^\n]+ is not linked to a Hypher project, so nothing was shared\. To link it, run `hypher link` in a terminal\.$/;
const allowedSystemMessage = (line) => line === HYPHER_UNAVAILABLE_LINE || line === SANDBOX_LINE || line === NOT_CONNECTED || UNLINKED.test(line);

/** Remove the declared `systemMessage` from a hook output line; any other line comes back as it was. Returns the count removed. */
function stripDeclaredSystemMessage(line) {
  let output;
  try {
    output = JSON.parse(line);
  } catch {
    return { line, removed: 0 };
  }
  if (!output || typeof output !== "object" || !("systemMessage" in output)) return { line, removed: 0 };
  const context = output.hookSpecificOutput?.additionalContext;
  const declared = output.hookSpecificOutput?.hookEventName === "SessionStart"
    && typeof context === "string" && output.systemMessage === context && allowedSystemMessage(context);
  if (!declared) return { line, removed: 0 };
  const { systemMessage: _gone, ...rest } = output;
  return { line: JSON.stringify(rest), removed: 1 };
}

test("off and shadow: every request, every printed line, and the state file are as in 0.1.8, except the --full hint", async () => {
  const now = await recordV1Parity();
  const text = JSON.stringify(now.scenarios);

  // The declared difference, and only it: every "--full" is the hint inside a cut list's "(N more: …)".
  const hints = text.match(/--full/g) ?? [];
  const inCutLists = text.match(/\(\d+ more: run `hypher resume --full`\)/g) ?? [];
  assert.equal(hints.length, inCutLists.length, "--full appears outside a cut list");
  const wasCut = JSON.stringify(GOLDEN.scenarios).match(/\(\d+ more: run `hypher resume`\)/g) ?? [];
  assert.equal(inCutLists.length, wasCut.length, "the hint changed in a different number of places than the lists that were cut");

  const replayed = JSON.parse(text.split(NEW_HINT).join(OLD_HINT));
  let systemMessages = 0;
  for (const scenario of replayed) {
    for (const step of scenario.steps) {
      if (!Array.isArray(step.stdout)) continue;
      step.stdout = step.stdout.map((line) => {
        const stripped = stripDeclaredSystemMessage(line);
        systemMessages += stripped.removed;
        return stripped.line;
      });
    }
  }
  // Exactly the three recorded SessionStart hooks where Hypher is not there: it answers 503, nothing listens, the repository is not linked.
  assert.equal(systemMessages, 3, "the declared systemMessage appeared in a different number of places");
  assert.deepEqual(replayed.map((item) => item.scenario), GOLDEN.scenarios.map((item) => item.scenario));
  for (const [index, scenario] of GOLDEN.scenarios.entries()) {
    assert.equal(replayed[index].steps.length, scenario.steps.length, `${scenario.scenario}: number of steps`);
    for (const [at, step] of scenario.steps.entries()) {
      assert.deepEqual(replayed[index].steps[at], step, `${scenario.scenario} / ${step.step}`);
    }
  }
});
