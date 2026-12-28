import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api, internal } from "../../convex/_generated/api";
import schema from "../../convex/schema";
import * as council from "../../../prototype/council/council.mjs";
import { rehearseShared } from "../../../prototype/council/shared.mjs";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  vi.setSystemTime(1_800_000_000_000);
  vi.stubEnv("BETA_INVITE_GATE_ENABLED", "true");
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.useRealTimers(); });

async function lab() {
  const db = convexTest(schema, {
    "./_generated/api.js": () => import("../../convex/_generated/api"),
    "./council.ts": () => import("../../convex/council"),
  });
  const userId = "demo-builder";
  const projectId = await db.run(async ({ db }) => {
    await db.insert("betaAccess", { userId, grantedAt: Date.now() });
    return db.insert("objects", { kind: "project", userId, createdAt: Date.now(), modifiedAt: Date.now() });
  });
  const owner = db.withIdentity({ subject: userId });
  const phone = db.withIdentity({ subject: userId });
  const status = () => phone.query(api.council.status, { projectId });
  const stop = requestId => phone.mutation(api.council.stop, { projectId, requestId });
  const store = {
    register: grant => owner.mutation(internal.council.register, grant),
    start: args => db.mutation(internal.council.start, args),
    canSend: args => db.query(internal.council.canSend, args),
    finish: args => db.mutation(internal.council.finish, args),
    uncertain: args => db.mutation(internal.council.uncertain, args),
    status,
  };
  return { db, projectId, store, status, stop };
}

it("runs the real two-round controller with shared receipts and leaves all discussion text local", async () => {
  const { db, projectId, store, status } = await lab();
  const outcome = await rehearseShared(projectId, store);
  expect(outcome.summary).toMatchObject({ recommendation: "Project only", decision: null });
  expect(outcome.summary.dissent[0].agent).toBe("Neon");
  expect(await status()).toMatchObject({ requestId: outcome.id, state: "complete", started: 6, answered: 6 });
  const row = await db.run(({ db }) => db.query("councilControls").unique());
  expect(row.turns.map(t => t.round)).toEqual([1, 1, 1, 2, 2, 2]);
  expect(new Set(row.turns.map(t => t.answer)).size).toBe(6);
  expect(new Set(row.turns.map(t => t.attemptId)).size).toBe(6);
  for (const { attemptId } of row.turns) {
    expect(attemptId).toMatch(/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
    expect(JSON.stringify(outcome)).not.toContain(attemptId);
  }
  expect(JSON.stringify(row)).not.toMatch(/Astra|Opus|Neon|guest|workspace|practice|invitation/i);
});

it.each([
  "Stop after start", "slow start", "delayed permission", "Stop during delay", "clock rollback",
  "wrong attempt", "invalid deadline", "lost permission",
])("%s prevents even a scripted reply", async fault => {
  const { projectId, store, stop, status } = await lab();
  const create = council.createCouncil;
  let reply;
  vi.spyOn(council, "createCouncil").mockImplementationOnce(input => {
    const controller = create(input);
    reply = vi.spyOn(controller, "reply");
    return controller;
  });
  let elapsed = 100;
  vi.spyOn(performance, "now").mockImplementation(() => elapsed);
  const { start, canSend } = store;
  store.start = vi.fn(async args => {
    if (fault === "slow start") elapsed += 5000;
    const permit = await start(args);
    if (fault === "Stop after start") await stop(args.requestId);
    if (fault === "wrong attempt") return { ...permit, attemptId: args.requestId };
    if (fault === "invalid deadline") return { ...permit, sendUntil: permit.sendUntil + 1 };
    return permit;
  });
  store.canSend = async args => {
    const allowed = await canSend(args);
    if (fault === "Stop during delay") {
      await stop(args.requestId);
      elapsed += 5000;
    }
    if (fault === "delayed permission") vi.setSystemTime(Date.now() + 5000);
    if (fault === "clock rollback") elapsed -= 1;
    if (fault === "lost permission") throw new Error("unknown");
    return allowed;
  };
  store.finish = vi.fn(store.finish);
  const result = await rehearseShared(projectId, store);
  expect(reply).not.toHaveBeenCalled();
  expect(store.finish).not.toHaveBeenCalled();
  expect(store.start).toHaveBeenCalledTimes(1);
  const reason = fault.startsWith("Stop") ? "stopped" : "uncertain";
  expect(result).toMatchObject({ status: "incomplete", reason, summary: null });
  expect(await status()).toMatchObject({ state: reason, started: 1, answered: 0 });
});

it.each([3, 5])("Stop from a second client after %i answers blocks every later start", async n => {
  const { projectId, store, stop, status } = await lab();
  const finish = store.finish;
  store.finish = async args => {
    const ok = await finish(args);
    if ((await status()).answered === n) expect(await stop(args.requestId)).toBe(true);
    return ok;
  };
  const result = await rehearseShared(projectId, store);
  expect(result).toMatchObject({ status: "incomplete", reason: "stopped", summary: null, turns: n });
  expect(await status()).toMatchObject({ state: "stopped", started: n, answered: n });
});

it("a late Stop can withhold the sixth receipt and the local recommendation", async () => {
  const { projectId, store, stop, status } = await lab();
  const finish = store.finish;
  store.finish = async args => {
    if ((await status()).started === 6) expect(await stop(args.requestId)).toBe(true);
    return finish(args);
  };
  expect(await rehearseShared(projectId, store)).toMatchObject({
    status: "incomplete", reason: "stopped", summary: null, turns: 6, answers: 5,
  });
});

it("a lost start acknowledgement stays spent across a worker restart", async () => {
  const { projectId, store, status } = await lab();
  let lost;
  const restarted = store.start;
  store.start = async args => {
    lost = args;
    await restarted(args);
    throw new Error("private provider error");
  };
  const result = await rehearseShared(projectId, store);
  expect(result).toMatchObject({ status: "incomplete", reason: "uncertain", summary: null });
  expect(JSON.stringify(result)).not.toContain("private");
  expect(await restarted(lost)).toBe(false);
  expect(await status()).toMatchObject({ started: 1, answered: 0 });
});

it("a worker killed after commit cannot repeat the turn in a fresh thread", async () => {
  const { projectId, store, status } = await lab();
  const target = {
    projectId, requestId: "12345678-1234-4111-9999-123456789012", approval: "a".repeat(64),
  };
  const seats = ["1", "2", "3"].map(s => s.repeat(64));
  expect(await store.register({ ...target, seats, expires: Date.now() + 900_000 })).toBe(true);
  const workerData = { ...target, seat: seats[0], round: 1 };
  const { Worker } = await import("node:worker_threads");
  const { once } = await import("node:events");
  const script = new URL("../../../prototype/council/worker-fixture.mjs", import.meta.url);
  // Only the parent has access to the emulator. Kill the first worker without
  // delivering the committed start response. The replacement shares no heap.
  let original;
  for (const restart of [false, true]) {
    const worker = new Worker(script, { workerData, env: {} });
    try {
      const [claim] = await once(worker, "message");
      const accepted = await store.start(claim);
      if (!restart) {
        expect(accepted).toMatchObject({ attemptId: claim.attemptId });
        original = claim;
      } else {
        expect(claim.attemptId).not.toBe(original.attemptId);
        expect(accepted).toBe(false);
        worker.postMessage(accepted);
        expect(await once(worker, "message")).toEqual(["blocked"]);
      }
    } finally {
      await worker.terminate();
    }
  }
  expect(await status()).toMatchObject({ started: 1, answered: 0 });
  expect(await store.uncertain(original)).toBe(true);
  expect((await status()).state).toBe("uncertain");
});

it.each([1, 5, 6])("lost receipt confirmation after answer %i cannot leave an active grant", async n => {
  const { projectId, store, status } = await lab();
  const finish = store.finish;
  let spent;
  store.finish = async args => {
    const ok = await finish(args);
    if ((await status()).answered === n) {
      spent = args;
      throw new Error("receipt confirmation lost");
    }
    return ok;
  };
  const outcome = await rehearseShared(projectId, store);
  expect(outcome).toMatchObject({ status: "incomplete", reason: "uncertain", summary: null, answers: n });
  expect(await status()).toMatchObject({ state: n === 6 ? "complete" : "uncertain", started: n, answered: n });
  expect(await finish(spent)).toBe(false);
});

it.each(["start", "canSend", "finish"])("a hung %s call ends the worker without replay", async method => {
  const { projectId, store, status } = await lab();
  const original = store[method];
  let release;
  const hung = new Promise(resolve => { release = resolve; });
  store[method] = vi.fn(async args => {
    if (method === "start") await original(args); // commit, then lose the acknowledgement
    return hung;
  });
  let result;
  const run = rehearseShared(projectId, store).then(value => { result = value; });
  await vi.advanceTimersByTimeAsync(0);
  expect(store[method]).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(method === "finish" ? 120_000 : 5_000);
  expect(result).toMatchObject({ status: "incomplete", summary: null, turns: 1, answers: 0 });
  release(true);
  await run;
  expect(store[method]).toHaveBeenCalledOnce();
  expect(await status()).toMatchObject({ state: "uncertain", started: 1, answered: 0 });
});
