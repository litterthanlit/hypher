/**
 * M3 slice 5b (CLI 0.3.1), after the owner's first live cloud check: the session start in a fresh container said
 * "Hypher unavailable" while the same hook run by hand a few minutes later returned the note in 0.94 s.
 *
 * - In cloud mode the session start is patient: 10 seconds a request, and one retry of the whole start after about a
 *   second. On a laptop it is what it was: 2.5 seconds, no retry.
 * - Every start records its outcome locally (`~/.hypher/state/last-start.json`), and `hypher status` prints one line for
 *   it. Never a body, never the key.
 * - In cloud mode, with the repo kit present, `doctor` and `status` do not call the user-level install and hooks
 *   broken: the kit does both jobs there.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { hideOtherAgents } from "./claudeOnly.mjs";
import { Readable } from "node:stream";
import { main } from "../src/cli.mjs";
import { saveLink } from "../src/config.mjs";
import { CLI_VERSION, paths } from "../src/env.mjs";
import { handleAgentHook } from "../src/hooks/index.mjs";
import { listOutbox } from "../src/outbox.mjs";
import { describeCause, readStartOutcome, startOutcomeLine } from "../src/startOutcome.mjs";
import { installRoute } from "../src/commands/status.mjs";

const KEY = `hyp_${"fedcba9876543210".repeat(4)}`;
const BODY_CANARY = "CANARY-PROXY-BODY-77c1";

/**
 * A fake Hypher for acme/widgets, linked to project p1, with no handoff saved. `rule({ n, tool, toolN })` may delay a
 * request (`delayMs`) or cut its connection (`destroy`); `answer` makes every request be answered by something that
 * is not Hypher (a proxy), as `{ status, type, body }`.
 */
async function fakeHypher({ rule = () => ({}), answer = null } = {}) {
  const state = { requests: [], checkpoints: [], tools: [], counts: {} };
  let n = 0;
  const server = createServer((req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      let message = null;
      try {
        message = req.url.startsWith("/api/mcp") ? JSON.parse(raw) : null;
      } catch {
        message = null;
      }
      const tool = message?.params?.name ?? `${req.method} ${req.url.split("?")[0]}`;
      n += 1;
      state.counts[tool] = (state.counts[tool] ?? 0) + 1;
      state.requests.push({ method: req.method, url: req.url, body: raw, tool });
      if (message?.params?.name) state.tools.push(message.params.name);
      const act = rule({ n, tool, toolN: state.counts[tool] }) ?? {};
      const reply = () => {
        if (act.destroy) return req.socket.destroy();
        const json = (status, value) => {
          res.writeHead(status, { "content-type": "application/json" });
          res.end(JSON.stringify(value));
        };
        if (answer) {
          res.writeHead(answer.status, answer.type ? { "content-type": answer.type } : {});
          return res.end(answer.body);
        }
        if (req.url.startsWith("/api/cli/checkpoints") && req.method === "POST") {
          state.checkpoints.push(JSON.parse(raw));
          return json(200, { ok: true });
        }
        if (req.url.startsWith("/api/cli/checkpoints")) return json(200, { ok: true, checkpoint: state.checkpoints.at(-1) ?? null });
        if (req.url.startsWith("/api/mcp")) {
          if (message.params?.name === "resolve_project_for_repo") {
            return json(200, { jsonrpc: "2.0", id: message.id, result: { structuredContent: { matched: true, repo: "acme/widgets", projectId: "p1", projectName: "Widgets" }, content: [{ type: "text", text: "resolved" }] } });
          }
          if (message.params?.name === "list_projects") {
            return json(200, { jsonrpc: "2.0", id: message.id, result: { structuredContent: { projects: [{ id: "p1" }] }, content: [{ type: "text", text: "ok" }] } });
          }
          return json(200, { jsonrpc: "2.0", id: message.id, result: { structuredContent: { ok: false, code: "no-handoff", error: "No structured handoff is stored for this project." }, content: [{ type: "text", text: "none" }] } });
        }
        return json(404, { ok: false, error: "not found" });
      };
      if (act.delayMs) setTimeout(reply, act.delayMs);
      else reply();
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    state,
    url: `http://127.0.0.1:${server.address().port}`,
    posts: () => state.requests.filter((request) => request.method === "POST" && request.url.startsWith("/api/cli/checkpoints")),
    close: () => { server.closeAllConnections?.(); server.close(); },
  };
}

/** A git repository for acme/widgets, an empty HOME, and a fake `claude` (so a laptop's tools are known). */
function world() {
  const root = mkdtempSync(path.join(os.tmpdir(), "hypher-coldstart-test-"));
  const home = path.join(root, "home");
  const repo = path.join(root, "repo");
  const bin = path.join(root, "bin");
  for (const dir of [home, repo, bin]) mkdirSync(dir);
  writeFileSync(path.join(bin, "claude"), "#!/bin/sh\necho 2.1.999\n");
  chmodSync(path.join(bin, "claude"), 0o755);
  hideOtherAgents(bin);
  const git = (...args) => execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
  git("init", "-q", "-b", "main");
  git("config", "user.email", "t@example.com");
  git("config", "user.name", "t");
  git("remote", "add", "origin", "git@github.com:acme/widgets.git");
  writeFileSync(path.join(repo, "a.txt"), "one\n");
  git("add", "-A");
  git("commit", "-qm", "init");
  return { root, home, repo, bin };
}

/** A container: an empty HOME, the key only in HYPHER_API_KEY, CLAUDE_CODE_REMOTE=true. */
const cloudEnv = (w, url, over = {}) => ({ HOME: w.home, PATH: `${w.bin}:${process.env.PATH}`, HYPHER_CREDENTIAL_STORE: "file", HYPHER_API_URL: url, HYPHER_API_KEY: KEY, CLAUDE_CODE_REMOTE: "true", ...over });

/** A laptop: a stored key, the repository linked, no cloud variables. */
function laptopEnv(w, url) {
  const env = { HOME: w.home, PATH: `${w.bin}:${process.env.PATH}`, HYPHER_CREDENTIAL_STORE: "file", HYPHER_API_URL: url };
  mkdirSync(path.join(w.home, ".hypher"), { recursive: true });
  writeFileSync(path.join(w.home, ".hypher", "credentials"), JSON.stringify({ apiKey: KEY }));
  saveLink("acme/widgets", { projectId: "p1", projectName: "Widgets" }, env);
  return env;
}

async function run(args, env, cwd) {
  const out = [];
  const code = await main(args, { env, cwd, stdout: { write: (text) => out.push(text) }, stderr: { write: (text) => out.push(text) }, stdin: Readable.from([]) });
  return { code, text: out.join("") };
}

const start = (env, repo, over = {}) => handleAgentHook("claude-code", "SessionStart", { session_id: "s-1", source: "startup", cwd: repo, ...over }, env);
const UNAVAILABLE = /Hypher unavailable; starting without it/;
const lastStartLine = async (env, repo) => (await run(["status"], env, repo)).text.split("\n").find((line) => line.includes("Last session start:"));
const queuedStartCheckpoints = (env) => listOutbox(env).filter((entry) => entry.item.body?.event === "SessionStart");

// ---------------------------------------------------------------- patience, in the cloud only

test("cloud mode: a first answer that takes about 4 seconds still gives the note, with no retry", async () => {
  const w = world();
  const fake = await fakeHypher({ rule: ({ n }) => (n === 1 ? { delayMs: 4_000 } : {}) });
  try {
    const env = cloudEnv(w, fake.url);
    const began = Date.now();
    const output = await start(env, w.repo);
    const took = Date.now() - began;
    assert.doesNotMatch(output.hookSpecificOutput.additionalContext, UNAVAILABLE);
    assert.match(output.hookSpecificOutput.additionalContext, /no handoff saved yet/);
    assert.equal(output.systemMessage, undefined, "nothing to tell the person: Hypher was there");
    assert.ok(took >= 3_900, `the start did not wait for the slow answer (${took} ms)`);
    assert.equal(fake.state.counts.resolve_project_for_repo, 1, "asked once: a slow answer is not retried");
    const outcome = readStartOutcome(env);
    assert.equal(outcome.result, "ok");
    assert.equal(outcome.retried, false);
    assert.ok(outcome.elapsedMs >= 3_900);
  } finally {
    fake.close();
  }
});

test("a laptop: the same slow answer is 'unavailable' after 2.5 seconds, with no retry, as before", async () => {
  const w = world();
  const fake = await fakeHypher({ rule: ({ n }) => (n === 1 ? { delayMs: 4_000 } : {}) });
  try {
    const env = laptopEnv(w, fake.url);
    const began = Date.now();
    const output = await start(env, w.repo);
    const took = Date.now() - began;
    assert.match(output.hookSpecificOutput.additionalContext, UNAVAILABLE);
    assert.equal(output.systemMessage, output.hookSpecificOutput.additionalContext);
    assert.ok(took < 3_800, `the laptop start waited ${took} ms: it must give up at 2.5 s`);
    assert.equal(fake.state.counts.prepare_handoff, 1, "a laptop never retries");
    assert.deepEqual(readStartOutcome(env), { ...readStartOutcome(env), result: "unavailable", retried: false, cause: { kind: "timeout", timeoutMs: 2_500 } });
    assert.match(await lastStartLine(env, w.repo), /^ {2}Last session start: unavailable · timeout after 2\.5 s · retried: no$/);
  } finally {
    fake.close();
  }
});

test("cloud mode: a first attempt that fails at once is retried, shows the note, and queues one SessionStart checkpoint", async () => {
  const w = world();
  const fake = await fakeHypher({ rule: ({ n }) => (n === 1 ? { destroy: true } : {}) });
  try {
    const env = cloudEnv(w, fake.url);
    const began = Date.now();
    const output = await start(env, w.repo);
    const took = Date.now() - began;
    assert.doesNotMatch(output.hookSpecificOutput.additionalContext, UNAVAILABLE);
    assert.match(output.hookSpecificOutput.additionalContext, /no handoff saved yet/);
    assert.ok(took >= 900 && took < 9_000, `the pause before the retry was ${took} ms`);
    assert.equal(fake.state.counts.resolve_project_for_repo, 2, "the whole start was asked again");
    // One start, one checkpoint: the retry did not record a second one.
    const events = fake.posts().map((request) => JSON.parse(request.body).event);
    assert.deepEqual(events, ["SessionStart"], "exactly one SessionStart checkpoint reached Hypher");
    assert.equal(listOutbox(env).length, 0, "and none is left queued twice");
    const outcome = readStartOutcome(env);
    assert.equal(outcome.result, "ok");
    assert.equal(outcome.retried, true);
    assert.equal(outcome.firstCause.kind, "connection");
    assert.match(await lastStartLine(env, w.repo), /^ {2}Last session start: ok · \d\d:\d\d UTC · \d+(\.\d)? s · retried: yes \(first try: connection error/);
  } finally {
    fake.close();
  }
});

test("cloud mode: when the handoff request dies half way, the retry asks again; one checkpoint, and the second receipt is the one kept", async () => {
  const w = world();
  const fake = await fakeHypher({ rule: ({ tool, toolN }) => (tool === "prepare_handoff" && toolN === 1 ? { destroy: true } : {}) });
  try {
    const env = cloudEnv(w, fake.url);
    const output = await start(env, w.repo);
    assert.doesNotMatch(output.hookSpecificOutput.additionalContext, UNAVAILABLE);
    assert.equal(fake.state.counts.prepare_handoff, 2, "the server was asked to prepare twice: the first may have been prepared there and never acknowledged, which is harmless");
    assert.equal(fake.state.counts.resolve_project_for_repo, 1, "the link kept by the first attempt was used, not asked again");
    assert.deepEqual(fake.posts().map((request) => JSON.parse(request.body).event), ["SessionStart"]);
    assert.equal(queuedStartCheckpoints(env).length, 0);
  } finally {
    fake.close();
  }
});

test("cloud mode: when Hypher stays unavailable, the start retries once and says so", async () => {
  const w = world();
  const fake = await fakeHypher({ answer: { status: 403, type: "text/plain", body: BODY_CANARY } });
  try {
    const env = cloudEnv(w, fake.url);
    const output = await start(env, w.repo);
    assert.match(output.hookSpecificOutput.additionalContext, UNAVAILABLE);
    assert.equal(fake.state.requests.length, 2, "one try and one retry, no more");
    const outcome = readStartOutcome(env);
    assert.equal(outcome.result, "unavailable");
    assert.equal(outcome.retried, true);
    assert.match(await lastStartLine(env, w.repo), /^ {2}Last session start: unavailable · answered HTTP 403 \(text\/plain\) · retried: yes$/);
  } finally {
    fake.close();
  }
});

// ---------------------------------------------------------------- the recorded outcome

test("the recorded outcome: ok, with the time and how long it took", async () => {
  const w = world();
  const fake = await fakeHypher();
  try {
    const env = laptopEnv(w, fake.url);
    assert.match(await lastStartLine(env, w.repo), /^ {2}Last session start: none recorded yet$/);
    await start(env, w.repo);
    const line = await lastStartLine(env, w.repo);
    assert.match(line, /^ {2}Last session start: ok · \d\d:\d\d UTC · \d+(\.\d)? s$/);
    assert.doesNotMatch(line, /retried/);
    assert.equal(readStartOutcome(env).result, "ok");
  } finally {
    fake.close();
  }
});

test("the recorded outcome: a timeout names the limit and the time spent; an answer that is not Hypher's names its status and type", async () => {
  const w = world();
  const slow = await fakeHypher({ rule: () => ({ delayMs: 3_500 }) });
  const proxy = await fakeHypher({ answer: { status: 403, type: "text/plain; charset=utf-8", body: BODY_CANARY } });
  try {
    const env = laptopEnv(w, slow.url);
    await start(env, w.repo);
    const timeout = readStartOutcome(env);
    assert.deepEqual(timeout.cause, { kind: "timeout", timeoutMs: 2_500 });
    assert.ok(timeout.elapsedMs >= 2_400 && timeout.elapsedMs < 3_400, `elapsed ${timeout.elapsedMs}`);
    assert.match(await lastStartLine(env, w.repo), /^ {2}Last session start: unavailable · timeout after 2\.5 s · retried: no$/);

    const w2 = world();
    const env2 = laptopEnv(w2, proxy.url);
    await start(env2, w2.repo);
    assert.deepEqual(readStartOutcome(env2).cause, { kind: "answer", status: 403, contentType: "text/plain" });
    assert.match(await lastStartLine(env2, w2.repo), /^ {2}Last session start: unavailable · answered HTTP 403 \(text\/plain\) · retried: no$/);
  } finally {
    slow.close();
    proxy.close();
  }
});

test("the recorded outcome: a refused connection names its code", async () => {
  const w = world();
  // A port nothing listens on: open one and close it.
  const closed = await fakeHypher();
  const url = closed.url;
  closed.close();
  const env = laptopEnv(w, url);
  await start(env, w.repo);
  const outcome = readStartOutcome(env);
  assert.equal(outcome.result, "unavailable");
  assert.deepEqual(outcome.cause, { kind: "connection", code: "ECONNREFUSED" });
  assert.match(await lastStartLine(env, w.repo), /^ {2}Last session start: unavailable · connection error ECONNREFUSED · retried: no$/);
});

test("the recorded outcome holds no body and no key", async () => {
  const w = world();
  const proxy = await fakeHypher({ answer: { status: 403, type: "text/plain", body: BODY_CANARY } });
  try {
    const env = cloudEnv(w, proxy.url);
    await start(env, w.repo);
    const file = paths(env).lastStart;
    const text = readFileSync(file, "utf8");
    assert.doesNotMatch(text, new RegExp(BODY_CANARY));
    assert.equal(text.includes(KEY), false);
    assert.deepEqual(Object.keys(JSON.parse(text)).sort(), ["at", "cause", "elapsedMs", "firstCause", "result", "retried", "status"]);
    // Nothing else under ~/.hypher holds the body or the key either.
    const stack = [path.join(w.home, ".hypher")];
    const holders = [];
    while (stack.length) {
      const dir = stack.pop();
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) stack.push(full);
        else if (readFileSync(full, "utf8").match(new RegExp(`${BODY_CANARY}|${KEY}`))) holders.push(full);
      }
    }
    assert.deepEqual(holders, [], "the proxy's body or the key was written to disk");
  } finally {
    proxy.close();
  }
});

test("a start that has no note to give does not look like an outage", async () => {
  const w = world();
  const env = { HOME: w.home, PATH: process.env.PATH, HYPHER_CREDENTIAL_STORE: "file", HYPHER_API_URL: "http://127.0.0.1:9" };
  await start(env, w.repo);
  const outcome = readStartOutcome(env);
  assert.equal(outcome.result, "no-note");
  assert.match(await lastStartLine(env, w.repo), /^ {2}Last session start: no note \((?:not connected|unlinked)\) · \d\d:\d\d UTC$/);
});

test("the lines read well, exactly", () => {
  const at = Date.UTC(2026, 10, 2, 19, 51, 30);
  const now = Date.UTC(2026, 10, 2, 20, 30);
  assert.equal(startOutcomeLine({ at, result: "ok", status: "ready", elapsedMs: 1_230, retried: false }, now), "ok · 19:51 UTC · 1.2 s");
  assert.equal(startOutcomeLine({ at, result: "unavailable", status: "unavailable", elapsedMs: 2_510, retried: false, cause: { kind: "timeout", timeoutMs: 2_500 } }, now),
    "unavailable · timeout after 2.5 s · retried: no");
  assert.equal(startOutcomeLine({ at, result: "unavailable", status: "unavailable", elapsedMs: 21_000, retried: true, cause: { kind: "timeout", timeoutMs: 10_000 } }, now),
    "unavailable · timeout after 10 s · retried: yes");
  assert.equal(startOutcomeLine({ at, result: "ok", status: "ready", elapsedMs: 11_400, retried: true, firstCause: { kind: "timeout", timeoutMs: 10_000 } }, now),
    "ok · 19:51 UTC · 11.4 s · retried: yes (first try: timeout after 10 s)");
  assert.equal(startOutcomeLine({ at, result: "unavailable", status: "unavailable", elapsedMs: 300, retried: false, cause: { kind: "answer", status: 503, contentType: "" } }, now),
    "unavailable · answered HTTP 503 (no content type) · retried: no");
  assert.equal(startOutcomeLine({ at: Date.UTC(2026, 10, 1, 8, 5), result: "ok", status: "no-handoff", elapsedMs: 900, retried: false }, now), "ok · 08:05 UTC, 2026-11-01 · 0.9 s");
  assert.equal(describeCause({ kind: "connection" }), "connection error");
  assert.equal(describeCause(undefined), "no detail");
});

// ---------------------------------------------------------------- doctor and status in the cloud

test("cloud doctor: with the repo kit and no user-level install, nothing is called broken and it exits 0", async () => {
  const w = world();
  const fake = await fakeHypher();
  try {
    const env = cloudEnv(w, fake.url);
    assert.equal((await run(["init", "--repo"], env, w.repo)).code, 0);
    await start(env, w.repo); // links the repository, as a real session start does
    const doctor = await run(["doctor"], env, w.repo);
    assert.equal(doctor.code, 0, doctor.text);
    assert.doesNotMatch(doctor.text, /✗/);
    assert.match(doctor.text, new RegExp(`– Hypher CLI ${CLI_VERSION.replaceAll(".", "\\.")}\\s+not needed here \\(repo kit\\)`));
    assert.match(doctor.text, /– Claude Code 2\.1\.999\s+user-level hooks not needed \(repo kit\)/);
    assert.match(doctor.text, /✓ Repo kit\s+present/);
    assert.match(doctor.text, /✓ Credential\s+key "Hypher CLI" \(HYPHER_API_KEY\)/);
    assert.match(doctor.text, /All green\./);
  } finally {
    fake.close();
  }
});

test("doctor outside the cloud is unchanged: the same repo kit does not excuse a missing install or missing hooks", async () => {
  const w = world();
  const fake = await fakeHypher();
  try {
    const cloud = cloudEnv(w, fake.url);
    assert.equal((await run(["init", "--repo"], cloud, w.repo)).code, 0);
    const laptop = { ...cloud };
    delete laptop.CLAUDE_CODE_REMOTE;
    const doctor = await run(["doctor"], laptop, w.repo);
    assert.equal(doctor.code, 1);
    assert.match(doctor.text, new RegExp(`✗ Hypher CLI ${CLI_VERSION.replaceAll(".", "\\.")}\\s+not installed on this computer`));
    assert.match(doctor.text, /✗ Claude Code 2\.1\.999\s+hooks missing: /);
    assert.doesNotMatch(doctor.text, /not needed/);
  } finally {
    fake.close();
  }
});

test("cloud doctor without the repo kit still calls the missing install and hooks broken", async () => {
  const w = world();
  const fake = await fakeHypher();
  try {
    const doctor = await run(["doctor"], cloudEnv(w, fake.url), w.repo);
    assert.equal(doctor.code, 1);
    assert.match(doctor.text, /✗ Hypher CLI/);
    assert.match(doctor.text, /✗ Claude Code 2\.1\.999\s+hooks missing: /);
    assert.doesNotMatch(doctor.text, /not needed/);
  } finally {
    fake.close();
  }
});

test("cloud status: 'Installed' says the repo kit installed the CLI; a laptop's line is unchanged", async () => {
  const w = world();
  const fake = await fakeHypher();
  try {
    const cloud = cloudEnv(w, fake.url);
    assert.match((await run(["status"], cloud, w.repo)).text, /Installed: {2}no \(run hypher init\)/, "no kit: the line is what it was");
    assert.equal((await run(["init", "--repo"], cloud, w.repo)).code, 0);
    const status = (await run(["status"], cloud, w.repo)).text;
    assert.match(status, new RegExp(`Installed: {2}repo kit \\(this checkout\\) · ${CLI_VERSION.replaceAll(".", "\\.")}\\n`));
    assert.doesNotMatch(status, /run hypher init/);
    const laptop = { ...cloud };
    delete laptop.CLAUDE_CODE_REMOTE;
    assert.match((await run(["status"], laptop, w.repo)).text, /Installed: {2}no \(run hypher init\)/, "a laptop with only the kit is still not installed");
  } finally {
    fake.close();
  }
});

test("CLI resume and first seal over unanchored cold-start memory carry the constraint with no false stop", async () => {
  const w = world();
  const savedRequests = [];
  const server = createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      const json = (status, value) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(value));
      };
      if (req.url.startsWith("/api/cli/checkpoints")) return json(200, { ok: true, checkpoint: null });
      const msg = JSON.parse(raw);
      const name = msg.params?.name;
      if (name === "prepare_handoff") {
        return json(200, {
          jsonrpc: "2.0",
          id: msg.id,
          result: {
            structuredContent: {
              ok: true,
              code: "prepared",
              revision: 0,
              destination: "claude-code",
              sourceAgent: "human",
              savedAt: Date.now() - 10_000,
              repoMatch: true,
              proposal: {
                schemaVersion: 1,
                goal: "No goal recorded on this branch yet.",
                constraints: ["Don't widen OAuth"],
                decisions: [{ decision: "No decision recorded in the ledger yet.", reason: "Placeholder: a handoff needs at least one decision." }],
                completed: [],
                unverified: [],
                blockers: [],
                nextAction: "No next action recorded on this branch yet; ask the user what to do next.",
                sources: [{ ref: "cap-1", kind: "capture", sourceId: "cap-1" }],
                repo: { repository: "acme/widgets", branch: "unobserved", commit: "unobserved", dirty: false },
              },
            },
          },
        });
      }
      if (name === "post_agent_event") {
        savedRequests.push(msg.params.arguments);
        return json(200, {
          jsonrpc: "2.0",
          id: msg.id,
          result: { structuredContent: { ok: true, code: "saved", revision: 1, headRevision: 1 } },
        });
      }
      return json(200, { jsonrpc: "2.0", id: msg.id, result: { structuredContent: { ok: true } } });
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  try {
    const env = { HOME: w.home, PATH: process.env.PATH, HYPHER_API_URL: url, HYPHER_API_KEY: KEY };
    saveLink("acme/widgets", { projectId: "p1", projectName: "Widgets" }, env);

    const resumed = await run(["resume"], env, w.repo);
    assert.equal(resumed.code, 0, resumed.text);
    assert.match(resumed.text, /Don't widen OAuth/);
    assert.match(resumed.text, /Tree: no Git baseline recorded yet/);
    assert.doesNotMatch(resumed.text, /Stop:/);
    assert.doesNotMatch(resumed.text, /0000000/);
    assert.doesNotMatch(resumed.text, /acknowledge this handoff/i);
    assert.match(resumed.text, /Decisions: none recorded\./);

    const sealed = await run([
      "seal",
      "--goal", "Finish OAuth flow",
      "--decision", "Use PKCE only",
      "--why", "No client secret on device",
      "--next", "Add callback tests",
    ], env, w.repo);
    assert.equal(sealed.code, 0, sealed.text);
    assert.equal(savedRequests.length, 1);
    const saved = savedRequests[0];
    assert.equal(saved.expectedBaseRevision, 0);
    assert.deepEqual(saved.proposal.constraints, ["Don't widen OAuth"]);
    assert.deepEqual(saved.proposal.decisions.map((d) => d.decision), ["Use PKCE only"]);
    assert.equal(saved.proposal.repo.branch, "main");
    assert.match(saved.proposal.repo.commit, /^[0-9a-f]{40}$/);
  } finally {
    server.close();
  }
});


test("how the CLI is installed, from where it runs", () => {
  assert.equal(installRoute("/usr/local/lib/node_modules/@litterthanlit/hypher-cli/src/commands/status.mjs"), "npm global");
  assert.equal(installRoute("/root/.nvm/versions/node/v22.1.0/lib/node_modules/@litterthanlit/hypher-cli/src/commands/status.mjs"), "npm global");
  assert.equal(installRoute("/root/.npm/_npx/ab12/node_modules/@litterthanlit/hypher-cli/src/commands/status.mjs"), "npx");
  assert.equal(installRoute("/home/me/hypher/packages/hypher-cli/src/commands/status.mjs"), "this checkout");
});
