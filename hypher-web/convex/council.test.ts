import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import schema from "./schema";

const requestId = "aaaabbbb-cccc-4ddd-8eee-ffff00001111";
const nextId = "aaaabbbb-cccc-4ddd-8eee-ffff00002222";
const approval = "a".repeat(64);
const seats = ["1".repeat(64), "2".repeat(64), "3".repeat(64)];
const answer = "b".repeat(64);
const owner = { subject: "owner" };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(1_800_000_000_000);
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
  const first = { ...target, approval, seat: seats[0], round: 1 as const };
  const second = { ...first, seat: seats[1] };
  const status = () => device().query(api.council.status, { projectId });
  const register = () => device().mutation(internal.council.register, grant);
  return { t, device, target, grant, first, second, status, register, otherId, accessId };
}

it("two workers race for one turn, then a restarted worker finds the lost attempt already spent", async () => {
  const { t, first, second, register, status } = await setup();
  expect(await register()).toBe(true);
  // Stateless workers share only the emulated database. Convex-test serializes top-level mutations.
  const worker = () => ({ start: () => t.mutation(internal.council.start, first) });
  const results = await Promise.all([worker().start(), worker().start()]);
  expect(results.sort()).toEqual([false, true]);
  expect(await worker().start()).toBe(false);
  expect(await t.mutation(internal.council.start, second)).toBe(false);
  expect(await status()).toMatchObject({ started: 1, answered: 0 });
  expect(await t.mutation(internal.council.uncertain, first)).toBe(true);
  expect(await worker().start()).toBe(false);
  expect(await t.mutation(internal.council.start, second)).toBe(false);
  expect(await status()).toMatchObject({ state: "uncertain", started: 1, answered: 0 });
});

it.each(["stop", "revoke"] as const)("a second device can %s while a turn is in flight", async action => {
  const { t, register, first, second, device, target, status } = await setup();
  expect(await register()).toBe(true);
  expect(await t.mutation(internal.council.start, first)).toBe(true);
  expect(await device().mutation(api.council[action], target)).toBe(true);
  expect(await register()).toBe(false);
  expect(await t.mutation(internal.council.start, first)).toBe(false);
  expect(await t.mutation(internal.council.start, second)).toBe(false);
  expect(await status()).toMatchObject({ state: action === "stop" ? "stopped" : "revoked", started: 1 });
});

it("a stale Stop cannot cancel a later request, and the original request cannot be resurrected", async () => {
  const { register, grant, device, target, first, t, status } = await setup();
  const next = { ...grant, requestId: nextId, approval: "c".repeat(64) };
  expect(await register()).toBe(true);
  expect(await device().mutation(internal.council.register, next)).toBe(false);
  expect(await device().mutation(api.council.stop, target)).toBe(true);
  vi.setSystemTime(Date.now() + 1);
  expect(await device().mutation(internal.council.register, next)).toBe(true);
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
    { seat: answer }, { round: 2 as const }]) {
    expect(await t.mutation(internal.council.start, { ...first, ...mismatch })).toBe(false);
  }
  expect(await status()).toMatchObject({ started: 0 });
});

it("duplicate answers count once and conflicting answers stop further work", async () => {
  const { t, first, second, register, status } = await setup();
  expect(await register()).toBe(true);
  expect(await t.mutation(internal.council.start, first)).toBe(true);
  for (let i = 0; i < 2; i++) expect(await t.mutation(internal.council.finish, { ...first, answer })).toBe(true);
  expect(await status()).toMatchObject({ state: "active", started: 1, answered: 1 });
  expect(await t.mutation(internal.council.finish, { ...first, answer: "c".repeat(64) })).toBe(false);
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
    expect(await device().mutation(internal.council.register, { ...grant, ...change })).toBe(false);
  }
  const other = t.withIdentity({ subject: "other" });
  expect(await other.mutation(internal.council.register, grant)).toBe(false);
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
  const { t, register, grant, first, second, accessId } = await setup();
  expect(await register()).toBe(true);
  expect(await t.mutation(internal.council.start, first)).toBe(true);
  if (lost === "expiry") vi.setSystemTime(grant.expires);
  else await t.run(({ db }) => db.delete(lost === "access" ? accessId : first.projectId));
  expect(await t.mutation(internal.council.finish, { ...first, answer })).toBe(false);
  expect(await t.mutation(internal.council.start, second)).toBe(false);
});

it("Stop survives loss of beta access and blocks a fresh, otherwise eligible turn", async () => {
  const { t, register, first, second, device, target, status, accessId } = await setup();
  expect(await register()).toBe(true);
  expect(await t.mutation(internal.council.start, first)).toBe(true);
  expect(await t.mutation(internal.council.finish, { ...first, answer })).toBe(true);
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
  expect(await device().mutation(internal.council.register, { ...grant, requestId: nextId })).toBe(false);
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
  expect(await device().mutation(internal.council.register, fresh)).toBe(true);
  expect(await t.mutation(internal.council.start, first)).toBe(false);
  expect(await status()).toMatchObject({ requestId: nextId, state: "active", started: 0 });
});
