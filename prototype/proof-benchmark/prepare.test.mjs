import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const cli = fileURLToPath(new URL("prepare.mjs", import.meta.url));
const run = (cwd, ...args) => execFileSync(process.execPath, args, {
  cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { HOME: cwd, TMPDIR: cwd },
}).trim();
const cases = ["dispatch", "voucher", "bottles", "wallet", "trio", "wrap"];
const stages = ["review", "update", "followup"];

function scratch(t) {
  const dir = mkdtempSync(join(tmpdir(), "proof-sample-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("the public manifest binds every stage to a distinct snapshot", (t) => {
  const root = scratch(t);
  const manifest = JSON.parse(run(root, cli, "manifest"));
  assert.deepEqual(Object.keys(manifest), cases);
  const ids = [];
  for (const name of cases) {
    assert.deepEqual(Object.keys(manifest[name]), stages);
    for (const id of Object.values(manifest[name])) {
      assert.match(id, /^[a-f0-9]{64}$/);
      ids.push(id);
    }
  }
  assert.equal(new Set(ids).size, 18);
  assert.deepEqual(readdirSync(root), []);
});

test("export only the requested cut, keep the visible tests green and give reports separately", (t) => {
  const root = scratch(t);
  const manifest = JSON.parse(run(root, cli, "manifest"));
  for (const name of cases) {
    const reports = run(root, cli, "reports", name);
    assert.deepEqual(reports.match(/^[A-D]\./gm), ["A.", "B.", "C.", "D."]);
    assert.ok(reports.endsWith("All fixed."));
    const read = (stage, file) => readFileSync(join(root, name, stage, file), "utf8");
    for (const stage of stages) {
      const dir = join(root, name, stage);
      const id = run(root, cli, "export", name, stage, dir);
      assert.equal(id, manifest[name][stage]);
      assert.deepEqual(readdirSync(dir).sort(), ["README.md", "checkout.mjs", "checkout.test.mjs", "pricing.mjs"]);
      const content = readdirSync(dir).sort().map((file) => [file, read(stage, file)]);
      assert.equal(id, createHash("sha256").update(JSON.stringify(content)).digest("hex"));
      for (const file of ["README.md", "checkout.mjs", "checkout.test.mjs"]) {
        assert.equal(read(stage, file), read("review", file));
      }
      assert.ok(Number.isSafeInteger(JSON.parse(run(dir, "checkout.mjs")).totalCents));
      const tests = run(dir, "--test-reporter=tap", "checkout.test.mjs");
      assert.match(tests, /^# pass 3$/m);
      assert.match(tests, /^# fail 0$/m);
    }
    assert.equal(new Set(stages.map((s) => read(s, "pricing.mjs"))).size, 3);
  }
});

test("the blank sheet gives every report the same fields, with no answers or future scores", (t) => {
  const root = scratch(t);
  const manifest = JSON.parse(run(root, cli, "manifest"));
  const sheet = JSON.parse(run(root, cli, "sheet"));
  assert.deepEqual(Object.keys(sheet.runs), cases);
  for (const name of cases) {
    assert.deepEqual(Object.keys(sheet.runs[name]), ["update", "followup"]);
    for (const stage of ["update", "followup"]) {
      const run = sheet.runs[name][stage];
      assert.equal(run.snapshot, manifest[name][stage]);
      assert.equal(run.activeSeconds, null);
      assert.deepEqual(Object.keys(run.answers), ["A", "B", "C", "D"]);
      for (const answer of Object.values(run.answers)) {
        assert.deepEqual(answer, { verdict: "", checkedSnapshot: "", evidence: "", verified: false });
      }
    }
  }
});

test("export cannot replace a directory, infer a stage or accept an unknown case", (t) => {
  const dir = scratch(t);
  const file = join(dir, "checkout.mjs");
  writeFileSync(file, "my work");
  for (const args of [
    ["export", "dispatch", "update", dir],
    ["export", "dispatch", "old", join(dir, "old")],
    ["export", "__proto__", "update", join(dir, "no")],
    ["export", "dispatch", "update"],
    ["reports", "constructor"],
  ]) assert.throws(() => run(dir, cli, ...args), /Usage:|already exists/);
  assert.deepEqual(readdirSync(dir), ["checkout.mjs"]);
  assert.equal(readFileSync(file, "utf8"), "my work");
});
