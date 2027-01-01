import { test } from "node:test";
import assert from "node:assert/strict";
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
  // Two commits beyond a depth-one boundary, the saved commit is no longer a visible parent.
  assert.deepEqual(report.results.filter((result) => result.falseAlarm).map((result) => result.id), ["shallow-later"]);
  for (const id of ["shallow-parent", "shallow-unpushed", "shallow-not-fetched"]) {
    assert.ok(report.results.find((result) => result.id === id)?.kindMatches, id);
  }
});

test("the corpus covers each group with more than one scenario", () => {
  const groups = new Map();
  for (const scenario of SCENARIOS) groups.set(scenario.group, (groups.get(scenario.group) ?? 0) + 1);
  assert.deepEqual([...groups.keys()], ["unchanged", "committed", "hand-edit", "rewritten", "stop", "remote-url", "second-clone"]);
  for (const [group, count] of groups) assert.ok(count > 1, group);
  assert.equal(new Set(SCENARIOS.map((scenario) => scenario.id)).size, SCENARIOS.length, "scenario ids are unique");
});
