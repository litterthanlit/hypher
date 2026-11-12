// One bad message must not end the bridge, and the sent log must stay readable.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { answerMessage } from "../src/commands/mcp.mjs";
import { sentLogLine, trimSentLog } from "../src/api.mjs";
import { lastSent } from "../src/commands/status.mjs";

function tempHome(t) {
  const home = mkdtempSync(path.join(os.tmpdir(), "hypher-reliability-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  return { HOME: home };
}
const sentLog = (env) => path.join(env.HOME, ".hypher", "state", "sent.jsonl");

test("a message whose handling throws gets a JSON-RPC error with its own id", async () => {
  const logged = [];
  const answer = await answerMessage(async () => { throw new Error("disk full"); }, { jsonrpc: "2.0", id: 7, method: "tools/call" }, (line) => logged.push(line));
  assert.deepEqual(answer, { jsonrpc: "2.0", id: 7, error: { code: -32603, message: "Hypher bridge error. Run `hypher doctor`." } });
  assert.equal(logged.length, 1);
  assert.match(logged[0], /disk full/);
});

test("a notification whose handling throws gets no answer, and nothing is thrown", async () => {
  const answer = await answerMessage(async () => { throw new Error("boom"); }, { jsonrpc: "2.0", method: "notifications/initialized" }, () => {});
  assert.equal(answer, null);
});

test("a message handled normally is answered unchanged", async () => {
  const result = { jsonrpc: "2.0", id: 1, result: {} };
  assert.equal(await answerMessage(async () => result, { jsonrpc: "2.0", id: 1, method: "ping" }, () => {}), result);
});

test("a request too long to keep whole is logged as valid JSON that still shows how it began", () => {
  const entry = { at: 1, method: "POST", route: "/api/mcp", body: { text: "y".repeat(50_000) } };
  const line = sentLogLine(entry);
  assert.ok(line.length <= 20_000);
  const parsed = JSON.parse(line);
  assert.equal(parsed.route, "/api/mcp");
  assert.equal(parsed.truncated, JSON.stringify(entry).length);
  assert.match(parsed.bodyStart, /^\{"text":"yyyy/);
  assert.equal("body" in parsed, false);
});

test("a short request is logged exactly as it is", () => {
  const entry = { at: 1, method: "GET", route: "/api/cli/ledger", body: null };
  assert.equal(sentLogLine(entry), JSON.stringify(entry));
});

test("status --last reads the newest line that parses, past a damaged one", (t) => {
  const env = tempHome(t);
  mkdirSync(path.dirname(sentLog(env)), { recursive: true });
  writeFileSync(sentLog(env), `${JSON.stringify({ at: 1, route: "/first" })}\n${JSON.stringify({ at: 2, route: "/second" })}\n{"at":3,"route":"/cut-off\n`);
  assert.deepEqual(lastSent(env), { at: 2, route: "/second" });
});

test("the sent log is cut back to its newest lines once it passes its size limit", (t) => {
  const env = tempHome(t);
  mkdirSync(path.dirname(sentLog(env)), { recursive: true });
  const lines = Array.from({ length: 500 }, (_, i) => JSON.stringify({ at: i, route: `/r${i}`, body: "z".repeat(3000) }));
  writeFileSync(sentLog(env), `${lines.join("\n")}\n`, { mode: 0o600 });
  trimSentLog(sentLog(env));
  const kept = readFileSync(sentLog(env), "utf8").trim().split("\n");
  assert.equal(kept.length, 200);
  assert.equal(JSON.parse(kept[kept.length - 1]).at, 499);
  assert.equal(JSON.parse(kept[0]).at, 300);
  assert.equal(statSync(sentLog(env)).mode & 0o777, 0o600);
});

test("a sent log under its size limit is left alone", (t) => {
  const env = tempHome(t);
  mkdirSync(path.dirname(sentLog(env)), { recursive: true });
  writeFileSync(sentLog(env), `${JSON.stringify({ at: 1 })}\n`, { mode: 0o600 });
  trimSentLog(sentLog(env));
  assert.equal(readFileSync(sentLog(env), "utf8"), `${JSON.stringify({ at: 1 })}\n`);
});
