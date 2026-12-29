import { createControl } from "./council";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import schema from "./schema";

const requestId = "aaaabbbb-cccc-4ddd-8eee-ffff00001111";
const nextId = "aaaabbbb-cccc-4ddd-8eee-ffff00002222";
const approval = "a".repeat(64);
const seats = ["1".repeat(64), "2".repeat(64), "3".repeat(64)];
const attemptId = "11111111-2222-4333-8444-555555555555";
const otherAttemptId = "11111111-2222-4333-8444-666666666666";
const answer = "b".repeat(64);
const receipt = { answer, usageMicros: 42 };
const owner = { subject: "owner" };

beforeEach(() => {
  vi.useFakeTimers({ now: 1_800_000_000_000 });
  vi.stubEnv("BETA_INVITE_GATE_ENABLED", "true");
  vi.stubEnv("BETA_ADMIN_USER_IDS", "");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

async function setup() {
  const t = convexTest(schema, {
    "./_generated/api.js": () => import("./_generated/api"),
    "./council.ts": () => import("./council"),
  });
  const { projectId, otherId, accessId } = await t.run(async ({ db }) => {
    const project = { kind: "project" as const, userId: owner.subject, createdAt: Date.now(), modifiedAt: Date.now() };
    const accessId = await db.insert("betaAccess", { userId: owner.subject, grantedAt: Date.now() });
    await db.insert("betaAccess", { userId: "other", grantedAt: Date.now() });
    return { projectId: await db.insert("objects", project), otherId: await db.insert("objects", project), accessId };
  });
  const device = () => t.withIdentity(owner);
  const target = { projectId, requestId };
  const grant = { ...target, approval, seats, expires: Date.now() + 900_000 };
  const first = { ...target, approval, attemptId, seat: seats[0], round: 1 as const };
  const second = { ...first, attemptId: otherAttemptId, seat: seats[1] };
  const status = () => device().query(api.council.status, { projectId });
  const register = () => device().run(ctx => createControl(ctx, grant));
  const row = async () => (await t.run(({ db }) => db.query("councilControls").unique()))!;
  const stored = async () => (await row()).turns[0];
  return { t, device, target, grant, first, second, status, register, otherId, accessId, row, stored };
}

function permit(id = attemptId) {
  const issuedAt = Date.now();
  return { attemptId: id, issuedAt, sendUntil: issuedAt + 5_000, replyUntil: issuedAt + 120_000 };
}

it("two workers race for one turn, then a restarted worker finds the lost attempt already spent", async () => {
  const { t, first, second, register, status, stored } = await setup();
  expect(await register()).toBe(true);
  // Stateless workers share only the emulated database. Convex-test serializes top-level mutations.
  const workers = [first, { ...first, attemptId: otherAttemptId }];
  const results = await Promise.all(workers.map(turn => t.mutation(internal.council.start, turn)));
  const index = results.findIndex(Boolean);
  expect(results.filter(Boolean)).toHaveLength(1);
  const winner = workers[index];
  const loser = workers[1 - index];
  expect(results[index]).toEqual(permit(winner.attemptId));
  expect(results[1 - index]).toBe(false);
  expect(await t.query(internal.council.canSend, loser)).toBe(false);
  expect(await t.mutation(internal.council.finish, { ...loser, ...receipt })).toBe(false);
  expect((await stored()).usageMicros).toBeUndefined();
  expect(await t.mutation(internal.council.uncertain, loser)).toBe(false);
  expect(await t.query(internal.council.canSend, winner)).toBe(true);
  expect(await t.mutation(internal.council.start, winner)).toBe(false);
  expect(await t.mutation(internal.council.start, second)).toBe(false);
  expect(await status()).toMatchObject({ state: "active", started: 1, answered: 0 });
  expect(await t.mutation(internal.council.uncertain, winner)).toBe(true);
  expect(await t.query(internal.council.canSend, winner)).toBe(false);
  expect(await t.mutation(internal.council.start, winner)).toBe(false);
  expect(await t.mutation(internal.council.start, second)).toBe(false);
  expect(await status()).toMatchObject({ state: "uncertain", started: 1, answered: 0 });
});

it("checks send permission up to five seconds without shortening the reply window", async () => {
  const { t, register, first, second, status, stored } = await setup();
  expect(await register()).toBe(true);
  expect(await t.query(internal.council.canSend, first)).toBe(false);
  const expected = permit();
  expect(await t.mutation(internal.council.start, first)).toEqual(expected);
  vi.setSystemTime(expected.sendUntil - 1);
  expect(await t.query(internal.council.canSend, first)).toBe(true);
  vi.setSystemTime(expected.sendUntil);
  expect(await t.query(internal.council.canSend, first)).toBe(false);
  vi.setSystemTime(expected.replyUntil - 1);
  expect(await t.mutation(internal.council.finish, { ...first, answer, usageMicros: 0 })).toBe(true);
  expect(await stored()).toMatchObject({ answer, usageMicros: 0 });
  expect(await t.mutation(internal.council.start, second)).toEqual(permit(second.attemptId));
  expect(await t.query(internal.council.canSend, { ...second, attemptId: first.attemptId })).toBe(false);
  expect(await status()).toMatchObject({ state: "active", started: 2, answered: 1 });
});

it("rejects a spent attempt ID for a different seat without consuming its turn", async () => {
  const { t, register, first, second, status } = await setup();
  expect(await register()).toBe(true);
  expect(await t.mutation(internal.council.start, first)).toEqual(permit());
  expect(await t.mutation(internal.council.finish, { ...first, ...receipt })).toBe(true);
  expect(await t.mutation(internal.council.start, { ...second, attemptId: first.attemptId })).toBe(false);
  expect(await status()).toMatchObject({ state: "active", started: 1, answered: 1 });
  expect(await t.mutation(internal.council.start, second)).toEqual(permit(second.attemptId));
});

it("refuses a short grant without spending the request ID or approval", async () => {
  const { t, register, grant, first, status } = await setup();
  grant.expires = Date.now() + 119_999;
  expect(await register()).toBe(false);
  expect(await status()).toBeNull();
  grant.expires = Date.now() + 120_000;
  expect(await register()).toBe(true);
  expect(await t.mutation(internal.council.start, first)).toEqual(permit());
});

it("requires a full two minutes of remaining authority before starting", async () => {
  const { t, register, first, grant, status } = await setup();
  expect(await register()).toBe(true);
  vi.setSystemTime(grant.expires - 119_999);
  expect(await t.mutation(internal.council.start, first)).toBe(false);
  expect(await status()).toMatchObject({ started: 0, state: "uncertain" });
});

it.each([
  ["stop", "stopped"],
  ["revoke", "revoked"],
  ["timeout", "uncertain"],
  ["expiry", "expired"],
] as const)("after %s a late reply records only private usage, once, for the winning attempt", async (action, state) => {
  const { t, register, first, second, device, target, grant, status, stored } = await setup();
  expect(await register()).toBe(true);
  // At exactly two minutes remaining a turn can start. Global expiry wins a tie.
  if (action === "expiry") vi.setSystemTime(grant.expires - 120_000);
  const expected = permit();
  expect(await t.mutation(internal.council.start, first)).toEqual(expected);
  expect(await t.query(internal.council.canSend, first)).toBe(true);
  if (action === "stop" || action === "revoke") {
    expect(await device().mutation(api.council[action], target)).toBe(true);
  } else {
    vi.setSystemTime(expected.replyUntil - 1);
    expect((await status())?.state).toBe("active");
    vi.setSystemTime(expected.replyUntil);
  }
  expect(await t.query(internal.council.canSend, first)).toBe(false);
  const closed = { requestId, expires: grant.expires, state, started: 1, answered: 0 };
  expect(await status()).toEqual(closed);
  const late = { ...first, ...receipt };
  expect(await t.mutation(internal.council.finish, { ...late, attemptId: otherAttemptId })).toBe(false);
  expect((await stored()).usageMicros).toBeUndefined();
  expect(await t.mutation(internal.council.finish, late)).toBe(false);
  expect(await stored()).toMatchObject({ answer: null, usageMicros: receipt.usageMicros });
  expect(await t.mutation(internal.council.finish, { ...late, usageMicros: 99 })).toBe(false);
  expect(await stored()).toMatchObject({ answer: null, usageMicros: receipt.usageMicros });
  expect(await register()).toBe(false);
  expect(await t.mutation(internal.council.start, first)).toBe(false);
  expect(await t.mutation(internal.council.start, second)).toBe(false);
  expect(await status()).toEqual(closed);
});

it.each(["hung", "expiry", "answered"] as const)("persists the timeout only for the pending attempt (%s)", async scenario => {
  const { t, register, grant, first, second, row } = await setup();
  expect(await register()).toBe(true);
  if (scenario === "expiry") vi.setSystemTime(grant.expires - 120_000);
  expect(await t.mutation(internal.council.start, first)).toEqual(permit());
  vi.advanceTimersByTime(119_999);
  await t.finishInProgressScheduledFunctions();
  expect((await row()).state).toBe("active");
  if (scenario === "answered") {
    expect(await t.mutation(internal.council.finish, { ...first, ...receipt })).toBe(true);
    expect(await t.mutation(internal.council.start, second)).toEqual(permit(second.attemptId));
  }
  vi.advanceTimersByTime(1);
  await t.finishInProgressScheduledFunctions();
  if (scenario === "answered") {
    expect((await row()).state).toBe("active");
    expect(await t.query(internal.council.canSend, second)).toBe(true);
    expect(await t.mutation(internal.council.finish, { ...second, ...receipt, usageMicros: 21 })).toBe(true);
    expect((await row()).turns).toMatchObject([receipt, { ...receipt, usageMicros: 21 }]);
  } else {
    expect((await row()).state).toBe(scenario === "expiry" ? "expired" : "uncertain");
  }
});

it.each([-1, 0.1, Number.MAX_SAFE_INTEGER + 1])("refuses invalid usage %s without accepting an answer", async usageMicros => {
  const { t, register, first, stored, status } = await setup();
  expect(await register()).toBe(true);
  expect(await t.mutation(internal.council.start, first)).toEqual(permit());
  expect(await t.mutation(internal.council.finish, { ...first, answer, usageMicros })).toBe(false);
  expect((await stored()).usageMicros).toBeUndefined();
  expect(await status()).toMatchObject({ state: "uncertain", answered: 0 });
});

it("a stale Stop cannot cancel a later request, and the original request cannot be resurrected", async () => {
  const { register, grant, device, target, first, t, status } = await setup();
  const next = { ...grant, requestId: nextId, approval: "c".repeat(64) };
  expect(await register()).toBe(true);
  expect(await device().run(ctx => createControl(ctx, next))).toBe(false);
  expect(await device().mutation(api.council.stop, target)).toBe(true);
  vi.setSystemTime(Date.now() + 1);
  expect(await device().run(ctx => createControl(ctx, next))).toBe(true);
  expect(await device().mutation(api.council.stop, target)).toBe(false);
  expect(await t.mutation(internal.council.start, first)).toBe(false);
  expect(await status()).toMatchObject({ requestId: nextId, state: "active", started: 0 });
});

it("keeps status private and refuses control by signed-out callers or other project owners", async () => {
  const { t, target, register, status, grant } = await setup();
  const other = t.withIdentity({ subject: "other" });
  const project = { projectId: target.projectId };
  expect(await register()).toBe(true);
  await expect(t.query(api.council.status, project)).rejects.toThrow("Unauthorized");
  expect(await other.query(api.council.status, project)).toBeNull();
  for (const action of [api.council.stop, api.council.revoke]) {
    await expect(t.mutation(action, target)).rejects.toThrow("Unauthorized");
    expect(await other.mutation(action, target)).toBe(false);
  }
  expect(await status()).toEqual({ requestId, expires: grant.expires, state: "active", started: 0, answered: 0 });
});

it("requires a real record and checks the project, approval, seat and round before spending", async () => {
  const { t, first, register, otherId, status } = await setup();
  expect(await status()).toBeNull();
  expect(await t.mutation(internal.council.start, first)).toBe(false);
  expect(await register()).toBe(true);
  for (const mismatch of [{ projectId: otherId }, { requestId: nextId }, { approval: answer },
    { seat: answer }, { round: 2 as const }, { attemptId: "invalid" }, { attemptId: attemptId.replace("-4", "-1") }]) {
    expect(await t.mutation(internal.council.start, { ...first, ...mismatch })).toBe(false);
  }
  expect(await status()).toMatchObject({ started: 0 });
});

it("duplicate answers count once and conflicting answers stop further work", async () => {
  const { t, first, second, register, status, stored } = await setup();
  expect(await register()).toBe(true);
  expect(await t.mutation(internal.council.start, first)).toEqual(permit());
  for (let i = 0; i < 2; i++) expect(await t.mutation(internal.council.finish, { ...first, ...receipt })).toBe(true);
  expect(await t.query(internal.council.canSend, first)).toBe(false);
  expect(await status()).toMatchObject({ state: "active", started: 1, answered: 1 });
  expect(await stored()).toMatchObject(receipt);
  expect(await t.mutation(internal.council.finish, { ...first, ...receipt, answer: "c".repeat(64) })).toBe(false);
  expect(await stored()).toMatchObject(receipt);
  expect(await t.mutation(internal.council.start, second)).toBe(false);
  expect(await status()).toMatchObject({ state: "uncertain", started: 1, answered: 1 });
});

it("refuses malformed approvals, reused seats, invalid deadlines and cross-owner registration", async () => {
  const { t, device, grant, register, status } = await setup();
  const invalid = [
    { requestId: "not-an-id" },
    { approval: "unbound" },
    { seats: seats.slice(1) },
    { seats: [seats[0], seats[0], seats[2]] },
    { seats: [seats[0], seats[1], "unverified"] },
    { expires: Date.now() },
    { expires: grant.expires + 1 },
  ];
  for (const change of invalid) {
    expect(await device().run(ctx => createControl(ctx, { ...grant, ...change }))).toBe(false);
  }
  const other = t.withIdentity({ subject: "other" });
  expect(await other.run(ctx => createControl(ctx, grant))).toBe(false);
  expect(await status()).toBeNull();
  expect(await register()).toBe(true);
});

it("expires at the exact server deadline and never spends the first turn", async () => {
  const { t, first, register, grant, status } = await setup();
  expect(await register()).toBe(true);
  vi.setSystemTime(grant.expires);
  expect(await t.mutation(internal.council.start, first)).toBe(false);
  expect(await status()).toMatchObject({ state: "expired", started: 0 });
});

it.each(["access", "project"] as const)("rechecks the owner's %s after registration", async lost => {
  const { t, register, first, accessId, status } = await setup();
  expect(await register()).toBe(true);
  await t.run(({ db }) => db.delete(lost === "access" ? accessId : first.projectId));
  expect(await t.mutation(internal.council.start, first)).toBe(false);
  if (lost === "access") {
    await t.run(({ db }) => db.insert("betaAccess", { userId: owner.subject, grantedAt: Date.now() }));
    expect(await t.mutation(internal.council.start, first)).toBe(false);
    expect(await status()).toMatchObject({ state: "revoked", started: 0 });
  }
});

it.each(["expiry", "access", "project"] as const)("cannot advance after a mid-turn loss of authority (%s)", async lost => {
  const { t, register, grant, first, second, accessId, stored } = await setup();
  expect(await register()).toBe(true);
  expect(await t.mutation(internal.council.start, first)).toEqual(permit());
  if (lost === "expiry") vi.setSystemTime(grant.expires);
  else await t.run(({ db }) => db.delete(lost === "access" ? accessId : first.projectId));
  expect(await t.query(internal.council.canSend, first)).toBe(false);
  expect(await t.mutation(internal.council.finish, { ...first, ...receipt })).toBe(false);
  expect(await stored()).toMatchObject({ answer: null, usageMicros: receipt.usageMicros });
  expect(await t.mutation(internal.council.start, second)).toBe(false);
});

it("Stop survives loss of beta access and blocks a fresh, otherwise eligible turn", async () => {
  const { t, register, first, second, device, target, status, accessId } = await setup();
  expect(await register()).toBe(true);
  expect(await t.mutation(internal.council.start, first)).toEqual(permit());
  expect(await t.mutation(internal.council.finish, { ...first, ...receipt })).toBe(true);
  await t.run(({ db }) => db.delete(accessId));
  expect(await device().mutation(api.council.stop, target)).toBe(true);
  await t.run(({ db }) => db.insert("betaAccess", { userId: owner.subject, grantedAt: Date.now() }));
  expect(await t.mutation(internal.council.start, second)).toBe(false);
  expect(await status()).toMatchObject({ state: "stopped", started: 1, answered: 1 });
});

it.each(["stop", "revoke"] as const)("a stale %s after passive expiry preserves the original outcome", async action => {
  const { grant, register, target, status, device } = await setup();
  expect(await register()).toBe(true);
  vi.setSystemTime(grant.expires);
  expect((await status())?.state).toBe("expired");
  expect(await device().mutation(api.council[action], target)).toBe(false);
  expect((await status())?.state).toBe("expired");
});

it("a second request ID cannot reuse the same approval after Stop", async () => {
  const { grant, register, target, device } = await setup();
  expect(await register()).toBe(true);
  expect(await device().mutation(api.council.stop, target)).toBe(true);
  expect(await device().run(ctx => createControl(ctx, { ...grant, requestId: nextId }))).toBe(false);
});

it("a damaged first round cannot unlock the challenge", async () => {
  const { t, first, register, status } = await setup();
  expect(await register()).toBe(true);
  await t.run(async ({ db }) => {
    const row = await db.query("councilControls").unique();
    await db.patch(row!._id, { turns: [1, 2, 3].map(() => ({ seat: first.seat, round: 1 as const, answer })) });
  });
  expect(await t.mutation(internal.council.start, { ...first, round: 2 })).toBe(false);
  expect((await status())?.state).toBe("uncertain");
});

it("a damaged active record cannot hold the project hostage past its deadline", async () => {
  const { device, t, register, grant, first, status } = await setup();
  expect(await register()).toBe(true);
  await t.run(async ({ db }) => {
    const row = await db.query("councilControls").unique();
    await db.patch(row!._id, { seats: [first.seat] });
  });
  vi.setSystemTime(grant.expires);
  expect((await status())?.state).toBe("uncertain");
  const fresh = { ...grant, requestId: nextId, expires: Date.now() + 900_000, approval: "c".repeat(64) };
  expect(await device().run(ctx => createControl(ctx, fresh))).toBe(true);
  expect(await t.mutation(internal.council.start, first)).toBe(false);
  expect(await status()).toMatchObject({ requestId: nextId, state: "active", started: 0 });
});

it("retains a stopped pre-attempt record without granting an unbound worker authority", async () => {
  const { t, first, register, status } = await setup();
  expect(await register()).toBe(true);
  await t.run(async ({ db }) => {
    const row = await db.query("councilControls").unique();
    await db.patch(row!._id, { state: "stopped", turns: [{ seat: first.seat, round: 1, answer: null }] });
  });
  expect(await t.query(internal.council.canSend, first)).toBe(false);
  expect(await t.mutation(internal.council.finish, { ...first, ...receipt })).toBe(false);
  expect((await status())?.state).toBe("stopped");
});

it("a late receipt stays with its original attempt after a new Council starts", async () => {
  const { t, first, target, grant, device, register, status } = await setup();
  expect(await register()).toBe(true);
  expect(await t.mutation(internal.council.start, first)).toEqual(permit());
  expect(await device().mutation(api.council.stop, target)).toBe(true);
  vi.setSystemTime(Date.now() + 1);
  const next = { ...grant, requestId: nextId, approval: "c".repeat(64) };
  expect(await device().run(ctx => createControl(ctx, next))).toBe(true);
  expect(await t.mutation(internal.council.finish, { ...first, ...receipt })).toBe(false);
  expect(await status()).toMatchObject({ requestId: nextId, state: "active", started: 0 });
  const old = await t.run(({ db }) => db.query("councilControls")
    .withIndex("by_request", q => q.eq("requestId", requestId)).unique());
  expect(old?.turns[0]).toMatchObject({ usageMicros: 42, answer: null });
});

it("a conflicting usage receipt cannot change spend or authorize another turn", async () => {
  const { t, first, register, status, stored } = await setup();
  expect(await register()).toBe(true);
  expect(await t.mutation(internal.council.start, first)).toEqual(permit());
  expect(await t.mutation(internal.council.finish, { ...first, ...receipt })).toBe(true);
  expect(await t.mutation(internal.council.finish, { ...first, answer, usageMicros: 43 })).toBe(false);
  expect((await stored()).usageMicros).toBe(42);
  expect((await status())?.state).toBe("uncertain");
});
