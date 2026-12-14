import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const dir = path.dirname(fileURLToPath(import.meta.url));
const data = require("./data.js");

test("opens with the required historical label, headline, date, and release discrepancy", () => {
  assert.equal(data.PROTOTYPE_LABEL, "Prototype · historical example");
  assert.equal(data.OBSERVED_DATE, "December 14, 2026");
  assert.equal(
    data.REVISIONS.merged.headline,
    "Privacy fix merged. Published CLI still predates it."
  );
  assert.equal(data.RELEASE_FACT.mainShort, "0c7181c");
  assert.equal(data.RELEASE_FACT.prHeadShort, "4281f17");
  assert.equal(data.RELEASE_FACT.npmVersion, "0.4.0");
  assert.equal(data.RELEASE_FACT.npmGitHeadShort, "1eea939");
});

test("switching between initial and corrected revisions reflects real review closures without hiding separate unknowns", () => {
  const inScope = data.FINDINGS.filter((f) => f.scope === "in-scope");
  const separate = data.FINDINGS.filter((f) => f.scope === "separate-issue");

  assert.equal(inScope.length, 3);
  assert.equal(separate.length, 1);

  for (const finding of inScope) {
    assert.equal(finding.statusByRevision.initial.tone, "fail");
    assert.equal(finding.statusByRevision.merged.tone, "ok");
    assert.ok(finding.supportingCheck.command.length > 0);
    assert.ok(finding.supportingCheck.observed.includes("49044511796"));
  }

  // Separate background-launch issue remains unknown in both revisions.
  assert.equal(separate[0].statusByRevision.initial.tone, "unknown");
  assert.equal(separate[0].statusByRevision.merged.tone, "unknown");
});

test("simulated recheck with missing release evidence or uncompleted launch stays unresolved", () => {
  const missingRelease = data.runSimulatedRecheck("merged", "missing-release");
  assert.equal(missingRelease.resolved, false);
  assert.equal(missingRelease.tone, "warn");
  assert.match(missingRelease.headline, /unresolved/i);
  assert.match(missingRelease.headline, /1eea939/);

  const bgLaunch = data.runSimulatedRecheck("merged", "background-launch");
  assert.equal(bgLaunch.resolved, false);
  assert.equal(bgLaunch.tone, "unknown");
  assert.match(bgLaunch.badge, /Unknown/i);

  const editOnly = data.runSimulatedRecheck("initial", "missing-release");
  assert.equal(editOnly.resolved, false);
  assert.equal(editOnly.tone, "fail");
  assert.match(editOnly.headline, /Code edits alone cannot close/i);
});

test("prototype files stay isolated with zero network calls or production imports", () => {
  const html = fs.readFileSync(path.join(dir, "index.html"), "utf8");
  const appJs = fs.readFileSync(path.join(dir, "app.js"), "utf8");
  const dataJs = fs.readFileSync(path.join(dir, "data.js"), "utf8");

  assert.match(html, /Prototype · historical example/);
  assert.match(data.REVISIONS.merged.date, /Dec 14, 2026/);
  assert.match(data.REVISIONS.merged.subhead, /December 14, 2026/);
  assert.doesNotMatch(html, /https?:\/\/fonts\.|cdn\./i);

  for (const src of [appJs, dataJs]) {
    assert.doesNotMatch(src, /\bfetch\s*\(/);
    assert.doesNotMatch(src, /\b(?:XMLHttpRequest|WebSocket|EventSource)\b/);
    assert.doesNotMatch(src, /(?:import\s+.*from|require\s*\()\s*["'][^"']*(?:hypher-web|convex|packages\/)/);
  }
});
