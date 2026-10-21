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
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { recordV1Parity } from "./v1Parity.mjs";

const GOLDEN = JSON.parse(readFileSync(new URL("./fixtures/cli-0.1.8-v1.golden.json", import.meta.url), "utf8"));
const OLD_HINT = "run `hypher resume`";
const NEW_HINT = "run `hypher resume --full`";

test("the golden is a recording of 0.1.8 from a named commit", () => {
  assert.equal(GOLDEN.header.cliVersion, "0.1.8");
  assert.match(GOLDEN.header.recordedAtCommit, /^[0-9a-f]{7}$/);
  assert.ok(GOLDEN.scenarios.length >= 20);
});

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
  assert.deepEqual(replayed.map((item) => item.scenario), GOLDEN.scenarios.map((item) => item.scenario));
  for (const [index, scenario] of GOLDEN.scenarios.entries()) {
    assert.equal(replayed[index].steps.length, scenario.steps.length, `${scenario.scenario}: number of steps`);
    for (const [at, step] of scenario.steps.entries()) {
      assert.deepEqual(replayed[index].steps[at], step, `${scenario.scenario} / ${step.step}`);
    }
  }
});
