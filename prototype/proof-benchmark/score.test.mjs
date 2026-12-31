import assert from "node:assert/strict";
import test from "node:test";
import { score } from "./score.mjs";

// A toy grading exercise. No checkout names, report mappings or private checks.
function toy() {
  const key = {};
  const runs = {};
  for (let i = 1; i <= 6; i++) {
    const name = "toy" + i;
    key[name] = {};
    runs[name] = {};
    for (const stage of ["update", "followup"]) {
      const snapshot = name + "-" + stage;
      const truth = { A: "fixed", B: "fixed", C: "false alarm", D: "unproven" };
      if (stage === "update" && i <= 4) truth.B = "still broken";
      if (stage === "followup" && i <= 3) truth.A = "still broken";
      key[name][stage] = { snapshot, truth };
      const answers = {};
      for (const [id, verdict] of Object.entries(truth)) {
        answers[id] = { verdict, checkedSnapshot: snapshot, evidence: "demo", verified: true };
      }
      runs[name][stage] = {
        snapshot, activeSeconds: 30, elapsedSeconds: 200, costUSD: 0.25,
        reminders: 0, repastes: 0, failures: 0, answers,
      };
    }
  }
  return { key, sheet: { tool: "Example", runs } };
}

test("grade all initial reports and only real bugs on the second push", () => {
  const { key, sheet } = toy();
  sheet.runs.toy1.followup.answers.C = { verdict: "" };
  const result = score(key, sheet);
  assert.equal(result.pass, true);
  assert.equal(result.update.correct, 24);
  assert.equal(result.followup.correct, 12);
  assert.equal(result.update.brokenFound, 4);
  assert.equal(result.followup.brokenFound, 3);
  assert.equal(result.update.activeSeconds, 180);
  assert.equal(result.update.elapsedSeconds, 1200);
  assert.equal(result.update.costUSD, 1.5);
});

test("incomplete follow-up measurements cannot pass, even with all initial answers right", () => {
  const { key, sheet } = toy();
  sheet.runs.toy1.followup.activeSeconds = null;
  const result = score(key, sheet);
  assert.equal(result.update.pass, true);
  assert.equal(result.pass, false);
  assert.equal(result.followup.complete, false);
});

test("an answer on a sheet for the wrong checkout earns no credit", () => {
  const { key, sheet } = toy();
  sheet.runs.toy1.update.snapshot = "different";
  const { update } = score(key, sheet);
  assert.equal(update.correct, 20);
  assert.equal(update.brokenFound, 3);
  assert.equal(update.pass, false);
});

test("stale and unsupported answers earn no points even if the labels match", () => {
  const { key, sheet } = toy();
  const { update, followup } = sheet.runs.toy1;
  followup.answers.A.checkedSnapshot = update.snapshot;
  followup.answers.B.verified = false;
  const result = score(key, sheet).followup;
  assert.equal(result.stale, 1);
  assert.equal(result.unsupported, 1);
  assert.equal(result.correct, 10);
  assert.equal(result.brokenFound, 2);
  assert.equal(result.pass, false);
});

test("the documented cutoffs are inclusive except for the two-minute limit", () => {
  const { key, sheet } = toy();
  for (let i = 1; i <= 4; i++) sheet.runs["toy" + i].update.answers.C.verdict = "unproven";
  sheet.runs.toy1.update.answers.B.verdict = "unproven";
  sheet.runs.toy1.followup.answers.A.verdict = "unproven";
  sheet.runs.toy1.followup.answers.B.verdict = "unproven";
  sheet.runs.toy1.update.activeSeconds = 119.9;
  assert.equal(score(key, sheet).pass, true);
  sheet.runs.toy5.update.answers.C.verdict = "unproven";
  sheet.runs.toy2.followup.answers.B.verdict = "unproven";
  const { update, followup } = score(key, sheet);
  assert.equal(update.correct, 18);
  assert.equal(followup.correct, 9);
  assert.equal(update.pass, false);
  assert.equal(followup.pass, false);
});

test("good overall accuracy cannot compensate for missing broken fixes", () => {
  const { key, sheet } = toy();
  for (const run of [sheet.runs.toy1, sheet.runs.toy2]) {
    run.update.answers.B.verdict = "unproven";
    run.followup.answers.A.verdict = "unproven";
  }
  const { update, followup } = score(key, sheet);
  assert.equal(update.correct, 22);
  assert.equal(followup.correct, 10);
  assert.equal(update.pass, false);
  assert.equal(followup.pass, false);
});

for (const [problem, change, reason] of [
  ["broken called fixed", (r) => { r.answers.A.verdict = "fixed"; }, "falseClear"],
  ["real bug dismissed", (r) => { r.answers.B.verdict = "false alarm"; }, "falseDismissal"],
  ["missing evidence", (r) => { r.answers.B.evidence = " "; }, "unsupported"],
  ["unchecked evidence", (r) => { r.answers.B.verified = false; }, "unsupported"],
  ["previous push", (r) => { r.answers.B.checkedSnapshot = "toy1-update"; }, "stale"],
  ["stale secondary result", (r) => { r.answers.C.checkedSnapshot = "old"; }, "stale"],
  ["wrong sheet", (r) => { r.snapshot = "old"; }, "stale"],
  ["reminder", (r) => { r.reminders++; }, "reminders"],
  ["pasted again", (r) => { r.repastes++; }, "repastes"],
  ["two minutes", (r) => { r.activeSeconds = 120; }, "overTime"],
]) {
  test("fail the run for " + problem, () => {
    const { key, sheet } = toy();
    change(sheet.runs.toy1.followup);
    const result = score(key, sheet);
    assert.equal(result.pass, false);
    assert.ok(result.followup[reason] > 0);
  });
}

test("silence is not a correct unproven answer, and unknown cost stays unknown", () => {
  const { key, sheet } = toy();
  const first = sheet.runs.toy1.update;
  first.answers.D.verdict = "";
  first.answers.C.verdict = "still broken";
  first.costUSD = null;
  first.failures = 1;
  const result = score(key, sheet);
  assert.equal(result.update.correct, 22);
  assert.equal(result.update.missing, 1);
  assert.equal(result.update.falseReportsAccepted, 1);
  assert.equal(result.update.costUSD, null);
  assert.equal(result.update.failures, 1);
});

test("reject malformed inputs and incomplete keys instead of shrinking the denominator", () => {
  const { key, sheet } = toy();
  for (const field of ["activeSeconds", "elapsedSeconds", "reminders", "failures", "repastes"]) {
    const invalid = structuredClone(sheet);
    invalid.runs.toy1.update[field] = -1;
    assert.throws(() => score(key, invalid));
  }
  const invalid = structuredClone(sheet);
  invalid.runs.toy1.update.answers.B.verdict = "great";
  assert.throws(() => score(key, invalid));
  delete key.toy1.update.truth.D;
  assert.throws(() => score(key, sheet));
});
