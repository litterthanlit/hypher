import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { protectedPaths, readWorkflow } from "./preflight.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CI = readFileSync(path.join(ROOT, ".github/workflows/ci.yml"), "utf8");

// Preflight follows the workflow, so a check dropped from the workflow would vanish from both.
// Dropping one on purpose means editing this list too.
const REQUIRED = [
  "node script/sync-hypher-git.mjs --check",
  "node script/sync-hypher-shared.mjs --check",
  "bash .audit/fix-agent-context/check-docs.sh",
  "npm run lint:rules",
  "npm run test:rules",
  "node --test prototype/*/*.test.mjs",
  "npm run typecheck",
  "npm run test:web",
  "npm run test:extension",
  "npm run test:core",
  "npm run test:git",
  "npm run test:cli",
  "npm run test:cursor",
  "npm run baton:false-alarms",
  "npm run baton:rehearse",
  "npm run test:harness",
];

const step = (name, run) => `      - name: ${name}\n        if: \${{ !cancelled() && steps.install.outcome == 'success' }}\n        run: ${run}\n`;
const workflow = (steps) => `name: CI
on:
  pull_request:
jobs:
  checks:
    runs-on: ubuntu-latest
    defaults:
      run:
        shell: bash
    steps:
      - uses: actions/checkout@v5
      - name: Install
        id: install
        run: npm ci
${steps}`;

function preflight(steps, { env = {}, version = "1.0.0", args = [], files: extra = {} } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), "hypher-preflight-test-"));
  try {
    const files = {
      ".github/workflows/ci.yml": workflow(steps),
      "VERIFY.md": "5. **Checks.**\n   - `VERIFY.md`\n6. Next\n",
      "package.json": JSON.stringify({ name: "x", version: "1.0.0", dependencies: { a: "^1.0.0" } }),
      "package-lock.json": JSON.stringify({ name: "x", version: "1.0.0", lockfileVersion: 3, packages: { "": { name: "x", version: "1.0.0", dependencies: { a: "^1.0.0" } }, "node_modules/a": { version: "1.0.0" } } }),
      "node_modules/.package-lock.json": JSON.stringify({ packages: { "node_modules/a": { version } } }),
      ...extra,
    };
    for (const [file, text] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
      writeFileSync(path.join(dir, file), text);
    }
    assert.equal(spawnSync("git", ["init", "-q"], { cwd: dir }).status, 0);
    const run = spawnSync(process.execPath, [path.join(ROOT, "script/preflight.mjs"), "--root", dir, ...args], { encoding: "utf8", env: { ...process.env, TMPDIR: dir, ...env } });
    return { code: run.status, out: run.stdout + run.stderr };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("preflight and CI", () => {
  it("runs every required check, from the real workflow", () => {
    const commands = readWorkflow(CI).checks.flatMap((check) => check.run.split("\n"));
    assert.deepEqual(REQUIRED.filter((command) => !commands.includes(command)), []);
  });

  it("leaves no root suite or script test out of CI", () => {
    const { scripts } = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8"));
    const commands = readWorkflow(CI).checks.flatMap((check) => check.run.split("\n"));
    const suites = Object.keys(scripts).filter((name) => /^(test|lint):/.test(name));
    assert.deepEqual(suites.filter((name) => !commands.includes(`npm run ${name}`)), []);
    const tests = readdirSync(path.join(ROOT, "script"), { recursive: true }).map((file) => `script/${file.replaceAll("\\", "/")}`).filter((file) => file.endsWith(".test.mjs"));
    assert.deepEqual(tests.filter((file) => !suites.some((name) => scripts[name].split(" ").includes(file))), []);
  });

  it("stops on workflow content it cannot reproduce", () => {
    const good = step("A", "true");
    assert.equal(readWorkflow(workflow(good)).checks.length, 1);
    for (const [bad, message] of [
      [workflow(`${good}        env:\n          X: 1\n`), /"env" is not supported/],
      [workflow(`${good}        continue-on-error: true\n`), /"continue-on-error" is not supported/],
      [workflow(good.replace(/ {8}if:.*\n/, "")), /unsupported condition/],
      [workflow(`${good}      - uses: someone/scan@v1\n`), /cannot run here/],
      [workflow(good).replace("jobs:", "env:\n  X: 1\njobs:"), /"env" is not supported/],
      [`${workflow(good)}  extra:\n    runs-on: ubuntu-latest\n    defaults:\n      run:\n        shell: bash\n    steps:\n      - name: B\n        run: npm run other\n`, /preflight would miss it/],
      [workflow(""), /then run checks/],
    ]) assert.throws(() => readWorkflow(bad), message);
  });
});

describe("running preflight", () => {
  it("passes when every step passes, with CI set and golden updates off", () => {
    const { code, out } = preflight(step("Env", "test \"$CI\" = true && test -z \"$UPDATE_GOLDEN\""), { env: { UPDATE_GOLDEN: "1", CI: "" } });
    assert.equal(code, 0, out);
    assert.match(out, /1 of 1 steps passed/);
  });

  for (const args of [[], ["--jobs", "3"]]) {
    it(`fails, names each failed step and still runs the rest ${args.join(" ")}`, () => {
      const { code, out } = preflight([
        step("First line fails", "|\n          false\n          true"),
        step("Pipe fails", "false | cat"),
        step("Signal", "kill -9 $$"),
        step("Later", "echo reached"),
      ].join(""), { args });
      assert.equal(code, 1, out);
      assert.match(out, /ok {3}Later/);
      assert.match(out, /1 of 4 steps passed/);
      for (const name of ["First line fails", "Pipe fails", "Signal"]) assert.match(out, new RegExp(`FAIL ${name}`));
    });
  }

  it("finishes when a step leaves a process holding its output open", () => {
    const started = Date.now();
    const { code, out } = preflight(step("Orphan", "sleep 20 & echo before; exit 3") + step("Later", "true"));
    assert.equal(code, 1, out);
    assert.match(out, /FAIL Orphan/);
    assert.match(out, /before\n.*left a process running/s);
    assert.match(out, /ok {3}Later/);
    assert.ok(Date.now() - started < 15_000, "preflight waited for the leftover process");
  });

  it("refuses to run on dependencies that do not match the lockfile", () => {
    const { code, out } = preflight(step("A", "true"), { version: "0.9.0" });
    assert.equal(code, 2, out);
    assert.match(out, /node_modules\/a is 0\.9\.0, package-lock\.json has 1\.0\.0/);
  });

  it("refuses a package.json change that the lockfile does not have, though the install still matches it", () => {
    const { code, out } = preflight(step("A", "true"), { env: { npm_config_loglevel: "silent", npm_config_prefix: ROOT }, files: {
      "package.json": JSON.stringify({ name: "x", version: "1.0.0", dependencies: { a: "^1.0.0", "local-dep": "file:./local-dep" } }),
      "local-dep/package.json": JSON.stringify({ name: "local-dep", version: "1.0.0" }),
    } });
    assert.equal(code, 2, out);
    assert.match(out, /package\.json and package-lock\.json disagree.*local-dep/);
    assert.doesNotMatch(out, /ok {3}A/);
  });

  it("reads the protected files from VERIFY.md", () => {
    const listed = protectedPaths(readFileSync(path.join(ROOT, "VERIFY.md"), "utf8"));
    for (const file of ["script/lint-repo-rules.mjs", "hypher-web/convex/policy.test.ts", "hypher-web/shared/fixtures/", ".github/workflows/ci.yml"]) assert.ok(listed.includes(file), file);
  });
});
