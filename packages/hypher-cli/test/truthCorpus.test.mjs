import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { takeSnapshot } from "../src/snapshot.mjs";
import { truthCheck } from "../vendor/hypher-git.mjs";
import { runTruthCorpus, SCENARIOS } from "./truthCorpus.mjs";

const VERDICTS = ["identical", "committed-since", "ahead", "edited-since", "rewritten", "behind", "diverged", "wrong-repository"];

test("the truth check's false alarms stay under 5% of the corpus, with no missed alarm or edit", () => {
  const report = runTruthCorpus();
  const describe = (results) => results.map((result) => `${result.id}: expected ${result.expected}, got ${result.got}${result.stop ? " (stop)" : ""} ${JSON.stringify(result.files)}`).join("\n");
  assert.equal(report.total, SCENARIOS.length);
  assert.ok(report.falseAlarmRate < 0.05, `false alarms ${report.falseAlarms}/${report.total}:\n${describe(report.results.filter((result) => result.falseAlarm))}`);
  assert.equal(report.missedAlarms, 0, describe(report.results.filter((result) => result.missedAlarm)));
  assert.equal(report.missedEdits, 0, describe(report.results.filter((result) => result.missedEdits.length)));
  // Every verdict is expected somewhere in the corpus, and given where it is expected.
  for (const kind of VERDICTS) {
    assert.ok(report.results.some((result) => result.expected === kind && result.kindMatches), `no scenario gets ${kind}`);
  }
  // The one known false alarm: a shallow clone cannot see the handoff's commit, so it stops.
  assert.deepEqual(report.results.filter((result) => result.falseAlarm).map((result) => result.id), ["shallow-later"]);
});

for (const id of ["shallow-unpushed", "shallow-not-fetched", "shallow-later"]) {
  test(`${id}: only a checkout containing the handoff can continue after fetching history`, () => {
    const scenario = SCENARIOS.find(s => s.id === id);
    const { results: [result] } = runTruthCorpus({ scenarios: [{
      ...scenario,
      after(w) {
        scenario.after(w);
        const before = truthCheck(w.dest, takeSnapshot(w.laptop).currentRepo);
        assert.deepEqual([before.stop, before.shallow, before.commitMissing], [true, true, true]);
        // The tracking remote is the fixture's local bare repository. Fetch leaves HEAD in place.
        execFileSync("git", ["fetch", "--unshallow"], { cwd: w.dest, env: { ...process.env, GIT_ALLOW_PROTOCOL: "file" } });
      },
    }] });
    assert.equal(result.stop, id !== "shallow-later");
    assert.equal(result.got, id === "shallow-later" ? "ahead" : "behind");
    if (id === "shallow-later") assert.deepEqual(result.files, scenario.expect.files);
  });
}

test("the corpus covers each group with more than one scenario", () => {
  const groups = new Map();
  for (const scenario of SCENARIOS) groups.set(scenario.group, (groups.get(scenario.group) ?? 0) + 1);
  assert.deepEqual([...groups.keys()], ["unchanged", "committed", "hand-edit", "rewritten", "stop", "remote-url", "second-clone"]);
  for (const [group, count] of groups) assert.ok(count > 1, group);
  assert.equal(new Set(SCENARIOS.map((scenario) => scenario.id)).size, SCENARIOS.length, "scenario ids are unique");
});
