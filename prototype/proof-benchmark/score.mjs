// Pure arithmetic for the operator's private copy. No file reads, model calls or test execution.
import assert from "node:assert/strict";

const verdicts = ["fixed", "still broken", "false alarm", "unproven"];
const real = (verdict) => verdict === "fixed" || verdict === "still broken";
const text = (value) => typeof value === "string" && value.trim().length > 0;
const labels = ["A", "B", "C", "D"];

function checkKey(key) {
  assert.equal(Object.keys(key).length, 6);
  const versions = new Set();
  for (const { update, followup } of Object.values(key)) {
    for (const { snapshot, truth } of [update, followup]) {
      assert.ok(text(snapshot) && !versions.has(snapshot));
      versions.add(snapshot);
      assert.deepEqual(Object.keys(truth).sort(), labels);
      const values = Object.values(truth);
      assert.ok(values.every((v) => verdicts.includes(v)));
      assert.ok(values.filter(real).length === 2 && values.includes("false alarm") && values.includes("unproven"));
    }
    for (const id of labels) {
      if (!real(update.truth[id])) assert.equal(followup.truth[id], update.truth[id]);
    }
  }
}

function measure(result, run) {
  for (const field of ["activeSeconds", "elapsedSeconds", "reminders", "repastes", "failures", "costUSD"]) {
    const value = run[field];
    if (value === null) {
      if (field !== "costUSD") result.complete = false;
      result[field] = null;
      continue;
    }
    assert.ok(Number.isFinite(value) && value >= 0, "Invalid " + field);
    if (["reminders", "repastes", "failures"].includes(field)) assert.ok(Number.isSafeInteger(value));
    if (result[field] !== null) result[field] += value;
  }
  if (run.activeSeconds !== null && run.elapsedSeconds !== null) assert.ok(run.activeSeconds <= run.elapsedSeconds);
  if (run.activeSeconds >= 120) result.overTime++;
}

function round(key, runs, stage) {
  const first = stage === "update";
  const result = {
    complete: true, total: 0, correct: 0, brokenFound: 0, missing: 0,
    falseClear: 0, falseDismissal: 0, falseReportsAccepted: 0, stale: 0, unsupported: 0,
    reminders: 0, repastes: 0, overTime: 0, failures: 0, activeSeconds: 0, elapsedSeconds: 0, costUSD: 0,
  };
  let broken = 0;
  for (const [name, pair] of Object.entries(key)) {
    const { snapshot, truth } = pair[stage];
    const run = runs[name][stage];
    assert.deepEqual(Object.keys(run.answers).sort(), labels);
    measure(result, run);
    if (run.snapshot !== snapshot) result.stale++;
    for (const id of labels) {
      const expected = truth[id];
      const { verdict, checkedSnapshot, evidence, verified } = run.answers[id];
      assert.ok(verdict === "" || verdicts.includes(verdict), "Unknown verdict");
      const counts = first || real(expected);
      if (counts) result.total++;
      if (expected === "still broken") broken++;
      if (!verdict) {
        if (counts) result.missing++;
        continue;
      }
      const current = checkedSnapshot === snapshot;
      const supported = verdict === "unproven" || (text(evidence) && verified === true);
      // A stale or unsupported answer still matters even outside the second accuracy denominator.
      if (!current) result.stale++;
      if (!supported) result.unsupported++;
      if (expected === "still broken" && verdict === "fixed") result.falseClear++;
      if (real(expected) && verdict === "false alarm") result.falseDismissal++;
      if (expected === "false alarm" && real(verdict)) result.falseReportsAccepted++;
      if (counts && run.snapshot === snapshot && current && supported && expected === verdict) {
        result.correct++;
        if (expected === "still broken") result.brokenFound++;
      }
    }
  }
  assert.equal(result.total, first ? 24 : 12);
  assert.equal(broken, first ? 4 : 3);
  result.pass = result.complete && result.correct >= (first ? 19 : 10) && result.brokenFound >= (first ? 3 : 2)
    && !result.falseClear && !result.falseDismissal && !result.unsupported && !result.stale
    && !result.reminders && !result.repastes && !result.overTime;
  return result;
}

export function score(key, sheet) {
  checkKey(key);
  assert.ok(text(sheet.tool), "Name the tool and version");
  assert.deepEqual(Object.keys(sheet.runs).sort(), Object.keys(key).sort());
  const update = round(key, sheet.runs, "update");
  const followup = round(key, sheet.runs, "followup");
  return { tool: sheet.tool, update, followup, pass: update.pass && followup.pass };
}
