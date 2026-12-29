import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from "vitest";
import { lab } from "./councilLab.mjs";
import { prepareShared } from "../../../prototype/council/shared.mjs";
import { processes } from "../../../prototype/council/recovery/processes.mjs";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: 1_800_000_000_000 });
  vi.stubEnv("BETA_INVITE_GATE_ENABLED", "true");
  vi.stubEnv("BETA_ADMIN_USER_IDS", "");
});
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

function wire({ requestId, seat, round, attemptId }) {
  // Attribute each request without giving the receiver a usable attempt ID.
  const attemptHash = createHash("sha256").update(attemptId).digest("hex");
  return { requestId, seat, round, attemptHash };
}

function checkRequests(requests, claims) {
  // A second attempt ID must not disguise a second spend of the same turn.
  const keys = requests.map(({ requestId, round, seat }) => JSON.stringify([requestId, round, seat]));
  assert.equal(new Set(keys).size, requests.length, "duplicate send");
  assert.deepEqual(requests, claims.map(wire));
}

async function setup(mode = "reply") {
  const state = await lab();
  const { store, projectId } = state;
  const discussion = prepareShared(projectId, store);
  const { grant } = discussion;
  expect(await store.register(grant)).toBe(true);
  const { receiver, snapshot, worker } = await processes(mode, onTestFinished);
  const first = discussion.take(1, 0);

  async function contend(job = first, mode) {
    const child = worker({ ...job, mode });
    const { args: claim } = await child.next("start");
    expect(claim).toMatchObject(job.turn);
    return { child, claim };
  }

  async function reserve({ child, claim }, granted) {
    const permit = granted ?? await store.start(claim);
    expect(permit).toMatchObject({ attemptId: claim.attemptId });
    child.respond(permit);
    expect((await child.next("canSend")).args).toEqual(claim);
    return permit;
  }

  async function authorize(w, granted) {
    await reserve(w, granted);
    const allowed = await store.canSend(w.claim);
    expect(allowed).toBe(true);
    w.child.respond(allowed);
  }

  async function refuse(job = first) {
    const { child, claim } = await contend(job);
    const permit = await store.start(claim);
    expect(permit).toBe(false);
    child.respond(permit);
    await child.done("refused");
    return claim;
  }

  async function uncertain({ child, claim }, reason, expected = true) {
    const { args } = await child.next("uncertain");
    expect(args).toEqual(claim);
    const saved = await store.uncertain(args);
    expect(saved).toBe(expected);
    child.respond(saved);
    await child.done(reason);
  }

  async function finish(w, accepted = true) {
    const { child, claim } = w;
    const { args } = await child.next("reply");
    expect(args).toMatchObject({ ...claim, usageMicros: 42 });
    const { ticket, answer, ...attempt } = args;
    const receipt = { ...attempt, answer: discussion.receipt(ticket, answer) };
    const saved = await store.finish(receipt);
    expect(saved).toBe(accepted);
    child.respond(saved);
    if (accepted) await child.done("answered");
    else await uncertain(w, "Receipt unconfirmed", false);
    return receipt;
  }

  async function submit(receipt, accepted, child = worker({ receipt })) {
    const { args } = await child.next("finish");
    expect(args).toEqual(receipt);
    const saved = await store.finish(args);
    expect(saved).toBe(accepted);
    child.respond(saved);
    await child.done(saved);
  }

  async function incomplete(reason, turns = 1, answers = 0) {
    expect(await state.status()).toMatchObject({ state: reason, started: turns, answered: answers });
    expect(await discussion.report()).toEqual({
      id: grant.requestId, status: "incomplete", reason, summary: null, turns, answers,
    });
  }

  return { ...state, discussion, grant, first, receiver, snapshot,
    contend, reserve, authorize, refuse, uncertain, finish, submit, incomplete };
}

it("negative control detects two real sends even when the ledger has only one turn", async () => {
  const s = await setup();
  const w = await s.contend(s.first, "duplicate");
  await s.authorize(w);
  await s.finish(w);
  expect(await s.status()).toMatchObject({ started: 1, answered: 1 });
  const requests = await s.snapshot();
  expect(requests).toEqual([wire(w.claim), wire(w.claim)]);
  expect(() => checkRequests(requests, [w.claim])).toThrow("duplicate send");
});

it.each(["A", "B"])("worker %s enters first and is the only one to spend and send", async first => {
  const s = await setup();
  // Both workers have submitted a start before either mutation is issued.
  // convex-test serializes transactions. Exercise each entry order explicitly.
  const contenders = await Promise.all([s.contend(), s.contend()]);
  const [a, b] = contenders;
  expect(new Set([process.pid, a.child.pid, b.child.pid, s.receiver.pid]).size).toBe(4);
  expect(a.claim.attemptId).not.toBe(b.claim.attemptId);
  if (first === "B") contenders.reverse();
  const permits = await Promise.all(contenders.map(w => s.store.start(w.claim)));
  expect(permits.filter(Boolean)).toHaveLength(1);
  const index = permits.findIndex(Boolean);
  const winner = contenders[index];
  expect(winner).toBe(first === "A" ? a : b);
  const loser = contenders[1 - index];
  expect(permits[1 - index]).toBe(false);
  expect(await s.store.canSend(loser.claim)).toBe(false);
  expect(await s.store.uncertain(loser.claim)).toBe(false);
  loser.child.respond(permits[1 - index]);
  await s.authorize(winner, permits[index]);
  await loser.child.done("refused");
  const receipt = await s.finish(winner);
  expect(await s.status()).toMatchObject({ state: "active", started: 1, answered: 1 });
  expect((await s.row()).turns).toMatchObject([{
    attemptId: winner.claim.attemptId, answer: receipt.answer, usageMicros: 42,
  }]);
  checkRequests(await s.snapshot(), [winner.claim]);
});

async function kill(child) {
  expect(child.kill("SIGKILL")).toBe(true);
  expect(await child.exit).toEqual([null, "SIGKILL"]);
}

it("a death before the store gets the claim leaves the first authorized start available", async () => {
  const s = await setup();
  const original = await s.contend();
  await kill(original.child); // start has not reached Convex
  expect(await s.status()).toMatchObject({ state: "active", started: 0, answered: 0 });
  checkRequests(await s.snapshot(), []);
  const fresh = await s.contend();
  expect(fresh.claim.attemptId).not.toBe(original.claim.attemptId);
  await s.authorize(fresh);
  await s.finish(fresh);
  await s.refuse(); // now only the duplicate-turn rule blocks a fresh attempt
  expect(await s.status()).toMatchObject({ state: "active", started: 1, answered: 1 });
  checkRequests(await s.snapshot(), [fresh.claim]);
});

// Inspect the committed state, including the scheduled timeout. A read alone
// can project uncertainty before the database has persisted the transition.
async function abandoned(s, w, sent) {
  const restart = await s.refuse();
  expect(restart.attemptId).not.toBe(w.claim.attemptId);
  expect(await s.store.start(w.claim)).toBe(false);
  const next = s.discussion.take(1, 1);
  await s.refuse(next); // no advancing while a prior send is unresolved
  expect(await s.status()).toMatchObject({ state: "active", started: 1, answered: 0 });
  await vi.advanceTimersByTimeAsync(120_000);
  await s.db.finishInProgressScheduledFunctions();
  expect(await s.row()).toMatchObject({
    state: "uncertain", turns: [{ attemptId: w.claim.attemptId, answer: null }],
  });
  expect((await s.row()).turns[0].usageMicros).toBeUndefined();
  await s.refuse(next);
  await s.incomplete("uncertain");
  checkRequests(await s.snapshot(), sent ? [w.claim] : []);
}

it.each(["before permission arrives", "after permission", "after sending"])("SIGKILL %s", async phase => {
  const s = await setup("hold");
  const w = await s.contend(s.first, phase === "after permission" ? "gap" : undefined);
  if (phase === "before permission arrives") {
    // The mutation commits. Kill the worker without ever returning the permit.
    expect(await s.store.start(w.claim)).toMatchObject({ attemptId: w.claim.attemptId });
  } else {
    await s.authorize(w);
    if (phase === "after permission") await w.child.next("checked");
    else expect((await s.receiver.next("received")).request).toEqual(wire(w.claim));
  }
  await kill(w.child);
  await abandoned(s, w, phase === "after sending");
});

it("the receiver accepts a request and drops its response, without a retry", async () => {
  const s = await setup("drop");
  const w = await s.contend();
  await s.authorize(w);
  await s.uncertain(w, "ECONNRESET");
  await s.refuse();
  await s.incomplete("uncertain");
  expect((await s.row()).turns[0].usageMicros).toBeUndefined();
  checkRequests(await s.snapshot(), [w.claim]);
});

it("no store at start gives no authority to send", async () => {
  const s = await setup();
  const w = await s.contend();
  w.child.disconnect();
  expect(await w.child.exit).toEqual([1, null]);
  expect((await s.row()).turns).toEqual([]);
  expect(await s.discussion.report()).toMatchObject({ status: "incomplete", reason: "uncertain", summary: null });
  checkRequests(await s.snapshot(), []);
});

it.each(["before dispatch", "after acceptance"])("the store connection breaks %s", async phase => {
  const s = await setup();
  const w = await s.contend();
  if (phase === "before dispatch") await s.reserve(w);
  else {
    await s.authorize(w);
    expect((await w.child.next("reply")).args.usageMicros).toBe(42);
  }
  // Break the worker's only store channel while it awaits confirmation.
  w.child.disconnect();
  expect(await w.child.exit).toEqual([1, null]);
  await abandoned(s, w, phase === "after acceptance");
});

function expectFrozen(child) {
  // A successful kill() alone only confirms that the signal was sent.
  const state = execFileSync("ps", ["-o", "state=", "-p", String(child.pid)], { encoding: "utf8" });
  expect(state.trim()).toMatch(/^T/);
}

async function releaseWhileFrozen(child, result) {
  expect(child.kill("SIGSTOP")).toBe(true);
  expectFrozen(child);
  // Wait for the IPC write to finish. Only the OS suspension should be
  // holding the worker back by the time the test takes its snapshot.
  await new Promise((resolve, reject) => {
    child.respond(result, error => error ? reject(error) : resolve());
  });
  expectFrozen(child);
}

it("owner Stop while frozen before the shared recheck blocks the send", async () => {
  const s = await setup();
  const w = await s.contend();
  const permit = await s.store.start(w.claim);
  expect(permit).toMatchObject({ attemptId: w.claim.attemptId });
  await releaseWhileFrozen(w.child, permit);
  expect(await s.stop(s.grant.requestId)).toBe(true);
  checkRequests(await s.snapshot(), []);
  expectFrozen(w.child);
  expect(w.child.kill("SIGCONT")).toBe(true);
  expect((await w.child.next("canSend")).args).toEqual(w.claim);
  const allowed = await s.store.canSend(w.claim);
  expect(allowed).toBe(false);
  w.child.respond(allowed);
  await s.uncertain(w, "Permission lost", false);
  await s.refuse();
  await s.incomplete("stopped");
  checkRequests(await s.snapshot(), []);
});

it.each(["stop", "revoke"])("a restart after %s cannot take the next eligible turn", async action => {
  const s = await setup();
  const w = await s.contend();
  await s.authorize(w);
  await s.finish(w);
  const next = s.discussion.take(1, 1);
  expect(await s[action](s.grant.requestId)).toBe(true);
  await s.refuse(); // already answered
  await s.refuse(next); // neither a duplicate nor blocked by a pending answer
  await s.incomplete(action === "stop" ? "stopped" : "revoked", 1, 1);
  checkRequests(await s.snapshot(), [w.claim]);
});

it.each(["before", "after"])("permission expires %s the server recheck, before the final clock check", async phase => {
  const s = await setup();
  const w = await s.contend();
  const permit = await s.reserve(w);
  if (phase === "before") vi.setSystemTime(permit.sendUntil);
  const allowed = await s.store.canSend(w.claim);
  expect(allowed).toBe(phase === "after");
  vi.setSystemTime(permit.sendUntil); // a delayed true must also fail closed
  w.child.respond(allowed);
  await s.uncertain(w, "Permission lost");
  await s.refuse();
  await s.incomplete("uncertain");
  checkRequests(await s.snapshot(), []);
});

it.each(["stop", "revoke", "expiry"])("a pause AFTER the final check exposes the send gap (%s)", async action => {
  const s = await setup();
  const w = await s.contend(s.first, "gap");
  await s.authorize(w);
  await w.child.next("checked"); // server and local clocks already checked
  await releaseWhileFrozen(w.child);
  if (action === "expiry") vi.setSystemTime(Date.now() + 5_000);
  else expect(await s[action](s.grant.requestId)).toBe(true);
  expect(await s.store.canSend(w.claim)).toBe(false);
  checkRequests(await s.snapshot(), []);
  expectFrozen(w.child);
  expect(w.child.kill("SIGCONT")).toBe(true);
  // No atomic fence connects that check to the receiver. A real request
  // escapes, even though a new check would now refuse it.
  await s.finish(w, action === "expiry");
  await s.refuse();
  if (action === "expiry") {
    // The send window ended. The separate answer deadline has not.
    expect(await s.status()).toMatchObject({ state: "active", started: 1, answered: 1 });
  } else {
    await s.incomplete(action === "stop" ? "stopped" : "revoked");
    expect((await s.row()).turns[0]).toMatchObject({ answer: null, usageMicros: 42 });
  }
  checkRequests(await s.snapshot(), [w.claim]);
});

it("the loser and mismatched attempts, requests and seats cannot answer or add usage", async () => {
  const s = await setup("hold");
  const w = await s.contend();
  await s.authorize(w);
  await s.receiver.next("received");
  const loser = await s.contend(s.first, "losing-reply");
  const denied = await s.store.start(loser.claim);
  expect(denied).toBe(false);
  loser.child.respond(denied);
  const fake = { answer: "f".repeat(64), usageMicros: 13 };
  await s.submit({ ...loser.claim, ...fake }, false, loser.child);
  for (const mismatch of [
    { attemptId: randomUUID() }, { requestId: randomUUID() },
    { seat: s.grant.seats[1] }, { round: 2 },
  ]) await s.submit({ ...w.claim, ...fake, ...mismatch }, false);
  expect((await s.row()).turns[0].usageMicros).toBeUndefined();
  expect(await s.status()).toMatchObject({ state: "active", started: 1, answered: 0 });
  s.receiver.send({ type: "release" });
  await s.finish(w);
  expect((await s.row()).turns[0].usageMicros).toBe(42);
  checkRequests(await s.snapshot(), [w.claim]);
});

it("a winning attempt returning the wrong session fails ticket validation", async () => {
  const s = await setup();
  const w = await s.contend(s.first, "wrong-session");
  await s.authorize(w);
  const { args } = await w.child.next("reply");
  expect(args.ticket).toEqual({ ...s.first.ticket, session: "unapproved-session" });
  expect(() => s.discussion.receipt(args.ticket, args.answer)).toThrow("Invalid reply");
  w.child.respond(false);
  await s.uncertain(w, "Receipt unconfirmed");
  await s.incomplete("uncertain");
  expect((await s.row()).turns[0].usageMicros).toBeUndefined();
  checkRequests(await s.snapshot(), [w.claim]);
});

it("trust boundary: a process given the winning claim can fabricate an internal receipt", async () => {
  const s = await setup();
  const w = await s.contend();
  await s.reserve(w);
  await kill(w.child);
  // Deliberately leak the exact claim to a new process. No PID, session
  // credential or receiver proof authenticates an internal finish call.
  expect(await s.store.canSend(w.claim)).toBe(true);
  expect(await s.store.canSend(w.claim)).toBe(true);
  await s.submit({ ...w.claim, answer: "f".repeat(64), usageMicros: 13 }, true);
  expect(await s.status()).toMatchObject({ started: 1, answered: 1 });
  expect((await s.discussion.report()).summary).toBeNull();
  checkRequests(await s.snapshot(), []);
});

it.each(["answer", "usage"])("a duplicate counts once and conflicting %s closes the grant", async field => {
  const s = await setup();
  const w = await s.contend();
  await s.authorize(w);
  const first = await s.finish(w);
  const stored = await s.row();
  await s.submit(first, true);
  expect(await s.row()).toEqual(stored);
  const conflict = field === "answer" ? { answer: "e".repeat(64) } : { usageMicros: 99 };
  await s.submit({ ...first, ...conflict }, false);
  expect((await s.row()).turns).toEqual(stored.turns);
  await s.refuse(s.discussion.take(1, 1));
  await s.incomplete("uncertain", 1, 1);
  checkRequests(await s.snapshot(), [w.claim]);
});

it.each([false, true])("the sixth response releases a recommendation only with shared confirmation (Stop=%s)", async stop => {
  const s = await setup("hold");
  const claims = [];
  let last;
  for (let i = 0; i < 6; i++) {
    const job = i === 0 ? s.first : s.discussion.take(i < 3 ? 1 : 2, i % 3);
    const w = await s.contend(job);
    claims.push(w.claim);
    await s.authorize(w);
    expect((await s.receiver.next("received")).request).toEqual(wire(w.claim));
    const late = stop && i === 5;
    if (late) {
      expect(await s.status()).toMatchObject({ state: "active", started: 6, answered: 5 });
      expect(await s.stop(s.grant.requestId)).toBe(true);
      await s.incomplete("stopped", 6, 5);
      expect((await s.row()).turns[5].usageMicros).toBeUndefined();
    }
    s.receiver.send({ type: "release" });
    last = await s.finish(w, !late);
  }
  if (stop) {
    // The first late reply must carry the usage. A replay could otherwise
    // fill in a missing amount and hide the loss.
    const stopped = await s.row();
    expect(stopped.turns[5]).toMatchObject({ answer: null, usageMicros: 42 });
    await s.submit(last, false);
    expect(await s.row()).toEqual(stopped);
    await s.submit({ ...last, usageMicros: 99 }, false);
    expect(await s.row()).toEqual(stopped);
    await s.incomplete("stopped", 6, 5);
  } else {
    expect(await s.discussion.report()).toMatchObject({
      status: "complete", turns: 6, answers: 6, summary: { recommendation: "Project only", decision: null },
    });
    // A fallback status read can recover counts but never authorize a report.
    s.store.status = vi.fn(s.status).mockRejectedValueOnce(new Error("lost status"));
    expect(await s.discussion.report()).toEqual({
      id: s.grant.requestId, status: "incomplete", reason: "uncertain", turns: 6, answers: 6, summary: null,
    });
    s.store.status = async () => { throw new Error("offline"); };
    expect(await s.discussion.report()).toEqual({
      id: s.grant.requestId, status: "incomplete", reason: "uncertain", turns: null, answers: null, summary: null,
    });
  }
  expect((await s.row()).turns.map(t => t.usageMicros)).toEqual([42, 42, 42, 42, 42, 42]);
  checkRequests(await s.snapshot(), claims);
});
