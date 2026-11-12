// One bad message must not end the bridge, and the sent log must stay readable.
import { test } from "node:test";
import assert from "node:assert/strict";
import { answerMessage } from "../src/commands/mcp.mjs";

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
