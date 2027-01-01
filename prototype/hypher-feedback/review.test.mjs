import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { checkLedgerCall, planLedgerSeal } from "../../packages/hypher-cli/vendor/ledgerSeal.mjs";
import "../../script/baton/register-ts.mjs";
import { readWorkstreams, summarize } from "./review.mjs";

const read = (file) => readFileSync(new URL("../../" + file, import.meta.url), "utf8");

test("the repo asks for real use and feedback through the same handoff across agent entry points", () => {
  const rules = read("AGENTS.md");
  assert.match(rules, /Hypher check/);
  assert.match(rules, /docs\/hypher-feedback\.md/);
  for (const file of ["CLAUDE.md", "GEMINI.md", ".cursor/rules/hypher.mdc", ".github/copilot-instructions.md"]) {
    assert.match(read(file), /AGENTS\.md/, file);
  }
  for (const file of [".agents/skills/hypher-save/SKILL.md", ".claude/commands/hypher-save.md"]) {
    assert.match(read(file), /hypher-feedback\.md/, file);
  }
});

const head = "a".repeat(40);
const old = "b".repeat(40);
const task = (text, status = "done") => ({ text, status });
const line = (observation, agent = "codex", use = "ack", commit = head) =>
  `Hypher check | ${agent} | ${use} | ${commit} | ${observation}`;
function stream(branch, tasks, commit = head, dirty = false) {
  return { branch, tasks, repo: { branch, commit, dirty, repository: "litterthanlit/hypher" } };
}

test("keeps concrete observations from a lead and a worker separate from no effect and missing reports", () => {
  const helped = task(line("helped avoided repeating a check | missing no prior result"));
  const result = summarize([
    stream("one", [helped, helped, task(line("friction asked twice", "neon", "shared"))]),
    stream("two", [task(line("none", "claude", "read"))]),
    stream("three", [task("ordinary completion")]),
  ]);
  assert.deepEqual(result.observations, { helped: 1, missing: 1, friction: 1, none: 1 });
  assert.equal(result.reports.length, 3);
  assert.equal(result.reports[0].helped, "avoided repeating a check");
  assert.equal(result.reports[1].use, "shared");
  assert.equal(result.reports[2].agent, "claude");
  assert.deepEqual(result.gaps, [{ branch: "three", reason: "no report" }]);
});

test("audit against requested heads catches absent notes, old reports, dirty work and stale branch saves", () => {
  const report = task(line("helped kept scope"));
  const result = summarize([
    stream("dirty", [report], head, true),
    stream("stale", [report], old),
    stream("new", [task(line("helped earlier", "codex", "ack", old))]),
    stream("unrelated", [report]),
  ], ["absent", "dirty", "stale", "new"].map(branch => branch + "=" + head));
  assert.deepEqual(result.gaps, [
    { branch: "absent", reason: "no note" },
    { branch: "dirty", reason: "dirty at save" },
    { branch: "stale", reason: "different head" },
    { branch: "new", reason: "no report" },
  ]);
  assert.equal(result.reports.length, 1, "keep dirty feedback but flag the uncertainty");
  assert.throws(() => summarize([], ["foo=short"]));
});

test("a missed read is visible. No unrelated note, malformed entry or unfinished task is echoed", () => {
  const result = summarize([stream("demo", [
    task(line("friction had to recheck the goal", "codex", "missed")),
    task(line("missing no receipt", "neon", "blocked")),
    task("private handoff details"), task(line("none"), "open"), task(line("helped private\noutput")),
    task(line("friction private\u001b[0m")), task(line("helped private | none")), task(line("helped private | helped twice")),
    task(line("fiction private")), task(line("private", "owner", "approved")),
  ])]);
  assert.doesNotMatch(JSON.stringify(result), /private/);
  assert.deepEqual(result.reports.map(r => r.use), ["missed", "blocked"]);
  assert.equal(result.observations.none, 0);
  assert.equal(result.gaps[0].reason, "no direct read reported");
});

function page(list, next, revision = 2, total = 2) {
  return { structured: { ok: true, ledgerOn: true, revision, matchedProjectId: "linked",
    workstreams: { total, returned: list.length, list, next } } };
}

test("the private review only reads this repo's workstreams across pages, without resuming or saving", async () => {
  const calls = [];
  const first = stream("first", []);
  const second = stream("second", []);
  const rows = await readWorkstreams({ tool: async (name, args) => {
    calls.push([name, args]);
    return args.cursor ? page([second], null) : page([first], "o:1");
  } });
  const query = { repository: "litterthanlit/hypher", section: "workstreams", limit: 25 };
  assert.deepEqual(calls, [["read_ledger", query], ["read_ledger", { ...query, cursor: "o:1" }]]);
  assert.deepEqual(rows, [first, second]);
});

test("a case change keeps verified rows and isolates rows with an unconfirmed repository", async () => {
  const valid = stream("valid", [task(line("none"))]);
  valid.repo.repository = "Litterthanlit/Hypher";
  const other = stream("other", [task(line("helped unrelated"))]);
  other.repo.repository = "another/project";
  const rows = await readWorkstreams({ tool: async () => page([valid, other], null) });
  const result = summarize(rows);
  assert.deepEqual(result.reports.map(r => r.branch), ["valid"]);
  assert.deepEqual(result.gaps, [{ branch: "other", reason: "unconfirmed repository" }]);
  assert.doesNotMatch(JSON.stringify(result), /unrelated/);
});

test("partial, failed, unlinked or moving snapshots never look like zero feedback", async () => {
  const rows = [stream("one", [])];
  for (const bad of [page(rows, null), page(rows, "o:1"), page([stream("two", [])], null, 3), { structured: { ok: true, ledgerOn: false } }, {}]) {
    let calls = 0;
    await assert.rejects(readWorkstreams({ tool: async () => ++calls === 1 ? page(rows, "o:1") : bad }));
    assert.ok(calls <= 2);
  }
});

test("no arguments print usage without connecting", () => {
  const result = spawnSync(process.execPath, ["prototype/hypher-feedback/review.mjs"], { encoding: "utf8", env: {} });
  assert.equal(result.status, 0);
  assert.match(result.stdout, /--linked/);
});

test("the documented check fits a normal seal and does not create a decision or replace the real task", async () => {
  const { LedgerSim } = await import("../../hypher-web/shared/ledgerTestKit.ts");
  const { renderLedgerNote } = await import("../../hypher-web/shared/ledgerNote.ts");
  const { completed } = JSON.parse(read("docs/hypher-feedback.md").split("```json")[1].split("```")[0]);
  const plan = planLedgerSeal({
    seal: { goal: "Check the sample", nextAction: "Review it", completed },
    tree: head, labeled: false, now: 1_800_000_000_000, sessionRef: "synthetic",
  });
  const row = stream("trial", []);
  const checked = checkLedgerCall({ ...plan, repo: row.repo, source: "codex", projectId: "test", baseRevision: 0 });
  assert.equal(checked.ok, true, checked.error);
  assert.deepEqual(checked.ops.map(op => op.type), ["seal", "task.upsert", "task.upsert"]);
  row.tasks = checked.ops.slice(1);
  const sim = new LedgerSim();
  sim.accept(checked.ops, { branch: "trial" });
  const note = () => renderLedgerNote({ state: sim.state(), branch: "trial", revision: sim.head, now: 1_800_000_000_000 });
  assert.match(note(), /^Completed .*: Finished the sample\. Hypher check/m);
  for (let i = 1; i <= 7; i++) sim.accept([{ type: "task.upsert", text: "More work " + i, status: "done" }], { branch: "trial" });
  assert.match(note(), /Finished the sample/);
  assert.doesNotMatch(note(), /Hypher check/);
  assert.deepEqual(summarize([row]).observations, { helped: 1, missing: 1, friction: 0, none: 0 });
});

test("a lead's check cannot hide a missing worker or a skipped read", () => {
  const rows = [stream("trial", [
    task(line("none")), task(line("friction context unavailable", "neon", "blocked")),
  ])];
  assert.deepEqual(summarize(rows, ["trial=" + head + ":codex,neon,claude"]).gaps, [
    { branch: "trial", agent: "neon", reason: "blocked" },
    { branch: "trial", agent: "claude", reason: "no report" },
  ]);
});

test("only the requested roster contributes words, counts and direct reads", () => {
  const result = summarize([stream("trial", [
    task(line("helped unrelated", "prior-agent", "read")), task(line("none", "worker", "shared")),
  ])], ["trial=" + head + ":worker"]);
  assert.deepEqual(result.observations, { helped: 0, missing: 0, friction: 0, none: 1 });
  assert.doesNotMatch(JSON.stringify(result), /prior-agent|unrelated/);
  assert.deepEqual(result.gaps, [{ branch: "trial", reason: "no direct read reported" }]);
});

test("an unattributed snapshot or a different repo cannot establish coverage", () => {
  for (const repository of [undefined, "", "another/project"]) {
    const row = stream("trial", [task(line("helped unrelated"))]);
    row.repo.repository = repository;
    const result = summarize([row]);
    assert.deepEqual(result.reports, []);
    assert.deepEqual(result.gaps, [{ branch: "trial", reason: "unconfirmed repository" }]);
  }
});

test("even explicit linked review in CI exits quietly before trying a connection", () => {
  const result = spawnSync(process.execPath, ["prototype/hypher-feedback/review.mjs", "--linked"], {
    encoding: "utf8", env: { CI: "true", HYPHER_API_URL: "invalid", HOME: "/dev/null" },
  });
  assert.equal(result.status, 0);
  assert.equal(result.stdout + result.stderr, "");
});

test("guidance protects a full handoff and never holds an agent for a report", () => {
  const guide = read("docs/hypher-feedback.md");
  assert.match(guide, /50 operations/);
  assert.match(guide, /[Ss]kip.*full snapshot/);
  assert.match(guide, /[Nn]ever wait/);
  assert.match(guide, /sent\.jsonl/);
  assert.match(guide, /handoffOps/);
  assert.match(read("AGENTS.md"), /observation may be saved to project memory/);
  assert.match(guide, /no prior completions/);
});
