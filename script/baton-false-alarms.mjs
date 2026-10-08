#!/usr/bin/env node
// Measure the truth check's false alarms over the scenario corpus in
// packages/hypher-cli/test/truthCorpus.mjs, with the code `hypher resume` runs.
// Prints one row per scenario and the totals; `--json` prints the raw results.
// Exits 1 when false alarms reach 5% or any alarm or hand edit is missed.
import { runTruthCorpus } from "../packages/hypher-cli/test/truthCorpus.mjs";

const started = Date.now();
const report = runTruthCorpus();
const seconds = ((Date.now() - started) / 1000).toFixed(1);

if (process.argv.includes("--json")) {
  console.log(JSON.stringify(report, null, 2));
} else {
  const mark = (result) => (result.falseAlarm ? "FALSE ALARM" : result.missedAlarm ? "MISSED ALARM" : result.missedEdits.length ? "MISSED EDIT" : "ok");
  console.log("| Scenario | Group | Expected | Got | Result |");
  console.log("|---|---|---|---|---|");
  for (const result of report.results) {
    const got = `${result.got}${result.stop ? " (stop)" : ""}${result.files?.length ? `: ${result.files.join(", ")}` : ""}`;
    console.log(`| ${result.story} | ${result.group} | ${result.expected} | ${got} | ${mark(result)} |`);
  }
  const percent = (report.falseAlarmRate * 100).toFixed(1);
  console.log("");
  console.log(`${report.total} scenarios in ${seconds} s · false alarms ${report.falseAlarms} (${percent}%) · missed alarms ${report.missedAlarms} · missed edits ${report.missedEdits} · verdict kind differs ${report.kindMismatches}`);
}

if (report.falseAlarmRate >= 0.05 || report.missedAlarms > 0 || report.missedEdits > 0) process.exitCode = 1;
