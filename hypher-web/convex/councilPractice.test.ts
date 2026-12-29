import { createControl } from "./council";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import schema from "./schema";

beforeEach(() => {
  vi.useFakeTimers({ now: 1_800_000_000_000 });
  vi.stubEnv("BETA_ADMIN_USER_IDS", "owner, other");
  vi.stubEnv("BETA_INVITE_GATE_ENABLED", "false");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

async function setup() {
  const t = convexTest(schema, {
    "./_generated/api.js": () => import("./_generated/api"),
    "./council.ts": () => import("./council"),
  });
  const create = () => t.run(({ db }) => db.insert("objects", {
    kind: "project", userId: "owner", createdAt: Date.now(), modifiedAt: Date.now(),
  }));
  const projectId = await create();
  vi.stubEnv("COUNCIL_REHEARSAL_PROJECT_ID", projectId);
  const owner = () => t.withIdentity({ subject: "owner" });
  const args = { projectId, consent: "council-stop-v1" as const };
  const available = () => owner().query(api.council.practiceAvailable, { projectId });
  const begin = () => owner().mutation(api.council.beginPractice, args);
  const status = () => owner().query(api.council.status, { projectId });
  const advance = async (ms: number) => {
    vi.advanceTimersByTime(ms);
    await t.finishInProgressScheduledFunctions();
  };
  return { t, owner, args, available, begin, status, advance, create };
}

it("requires a signed-in admin who owns the exact enabled project and consents to this script", async () => {
  const { t, owner, args, available, begin, status, create } = await setup();
  const project = { projectId: args.projectId };
  expect(await available()).toBe(true);
  await expect(t.mutation(api.council.beginPractice, args)).rejects.toThrow("Unauthorized");
  const other = t.withIdentity({ subject: "other" });
  expect(await other.query(api.council.practiceAvailable, project)).toBe(false);
  expect(await other.mutation(api.council.beginPractice, args)).toBe(false);
  for (const change of [{ consent: "council-stop-v0" }, { rehearsal: { phase: "blocked" } }]) {
    const invalid = { ...args, ...change } as typeof args;
    await expect(owner().mutation(api.council.beginPractice, invalid)).rejects.toThrow("Validator error");
  }
  for (const id of ["", await create()]) {
    vi.stubEnv("COUNCIL_REHEARSAL_PROJECT_ID", id);
    expect(await available()).toBe(false);
    expect(await begin()).toBe(false);
  }
  vi.stubEnv("COUNCIL_REHEARSAL_PROJECT_ID", args.projectId);
  vi.stubEnv("BETA_ADMIN_USER_IDS", "other");
  expect(await available()).toBe(false);
  expect(await begin()).toBe(false);
  expect(await status()).toBeNull();
});

it("leaves an existing discussion alone, even after Stop", async () => {
  const { owner, args, available, begin, status } = await setup();
  const target = { projectId: args.projectId, requestId: "aaaabbbb-cccc-4ddd-8eee-ffff00001111" };
  expect(await owner().run(ctx => createControl(ctx, {
    ...target, approval: "a".repeat(64), seats: ["1", "2", "3"].map(s => s.repeat(64)), expires: Date.now() + 900_000,
  }))).toBe(true);
  expect(await owner().mutation(api.council.stop, target)).toBe(true);
  expect(await available()).toBe(false);
  expect(await begin()).toBe(false);
  expect((await status())?.rehearsal).toBeUndefined();
});

async function waiting() {
  const test = await setup();
  const { begin, status, advance, args } = test;
  expect(await begin()).toBe(true);
  expect(await status()).toMatchObject({ started: 0, rehearsal: { phase: "racing" } });
  const jobs = await test.t.run(({ db }) => db.system.query("_scheduled_functions").collect());
  expect(jobs.filter(j => j.scheduledTime === Date.now()).map(j => j.args[0].step).sort()).toEqual(["a", "b"]);
  await advance(0);
  expect(await status()).toMatchObject({ started: 1, answered: 0, rehearsal: { phase: "restart" } });
  await advance(5_000);
  const row = await status();
  expect(row).toMatchObject({ state: "active", started: 1, answered: 1, rehearsal: { phase: "waiting" } });
  expect(row!.rehearsal!.checkAt).toBeGreaterThan(Date.now());
  return { ...test, target: { projectId: args.projectId, requestId: row!.requestId }, expires: row!.expires };
}

it("waits for the scheduled check before crediting Stop from a second client", async () => {
  const { owner, target, status, advance, available, begin } = await waiting();
  expect(await owner().mutation(api.council.stop, target)).toBe(true);
  expect((await status())?.rehearsal?.phase).toBe("waiting");
  await advance(120_000);
  expect(await status()).toMatchObject({ state: "stopped", started: 1, answered: 1, rehearsal: { phase: "blocked" } });
  expect(await available()).toBe(false);
  expect(await begin()).toBe(false);
});

it("spends the second scripted turn when the Stop window is missed", async () => {
  const { status, advance } = await waiting();
  await advance(120_000);
  expect(await status()).toMatchObject({ state: "stopped", started: 2, answered: 2, rehearsal: { phase: "missed" } });
});

it("ordinary adapters and replayed jobs cannot advance a waiting run or rewrite the proof", async () => {
  const { t, status, advance, target } = await waiting();
  const row = (await t.run(({ db }) => db.query("councilControls").unique()))!;
  const turn = {
    ...target, approval: row.approval, round: 1 as const, attemptId: "11111111-2222-4333-8444-555555555555",
  };
  expect(await t.mutation(internal.council.start, { ...turn, seat: row.seats[1] })).toBe(false);
  expect(await t.mutation(internal.council.finish, {
    ...turn, seat: row.seats[0], answer: "f".repeat(64), usageMicros: 0,
  })).toBe(false);
  const replay = async () => {
    const before = await status();
    for (const step of ["a", "b", "restart", "check"] as const) {
      await t.mutation(internal.council.practiceStep, { id: row._id, step });
      expect(await status()).toEqual(before);
    }
  };
  await replay();
  await advance(120_000);
  expect((await status())?.rehearsal?.phase).toBe("missed");
  await replay();
});

it("a substituted receipt cannot prove Stop blocked an eligible turn", async () => {
  const { owner, target, status, advance, t } = await waiting();
  expect(await owner().mutation(api.council.stop, target)).toBe(true);
  await t.run(async ({ db }) => {
    const row = (await db.query("councilControls").unique())!;
    await db.patch(row._id, { turns: [{ ...row.turns[0], answer: "0123".repeat(16) }] });
  });
  await advance(120_000);
  expect(await status()).toMatchObject({ started: 1, rehearsal: { phase: "inconclusive" } });
});

it("allows only one start and does not credit a Stop before the race", async () => {
  const { begin, owner, status, args, advance } = await setup();
  expect((await Promise.all([begin(), begin()])).sort()).toEqual([false, true]);
  const target = { projectId: args.projectId, requestId: (await status())!.requestId };
  expect(await owner().mutation(api.council.stop, target)).toBe(true);
  await advance(120_000);
  expect(await status()).toMatchObject({ state: "stopped", started: 0, rehearsal: { phase: "inconclusive" } });
});

it.each(["disable", "admin loss", "revoke", "expiry"])("never credits %s as a successful Stop", async loss => {
  const { target, owner, status, advance, expires } = await waiting();
  if (loss === "disable") vi.stubEnv("COUNCIL_REHEARSAL_PROJECT_ID", "");
  if (loss === "admin loss") vi.stubEnv("BETA_ADMIN_USER_IDS", "");
  if (loss === "revoke") expect(await owner().mutation(api.council.revoke, target)).toBe(true);
  if (loss === "expiry") vi.setSystemTime(expires);
  await advance(120_000);
  expect(await status()).toMatchObject({ started: 1, answered: 1, rehearsal: { phase: "inconclusive" } });
});

it("a change of owner cannot restart the same project's one-off rehearsal", async () => {
  const { t, args, begin } = await setup();
  expect(await begin()).toBe(true);
  await t.run(({ db }) => db.patch(args.projectId, { userId: "other" }));
  const next = t.withIdentity({ subject: "other" });
  expect(await next.query(api.council.practiceAvailable, { projectId: args.projectId })).toBe(false);
  expect(await next.mutation(api.council.beginPractice, args)).toBe(false);
});

it("denies a repeated contender and cannot credit a restart without the second contender", async () => {
  const { t, begin, status } = await setup();
  expect(await begin()).toBe(true);
  const id = (await t.run(({ db }) => db.query("councilControls").unique()))!._id;
  for (const step of ["b", "b", "restart"] as const) {
    await t.mutation(internal.council.practiceStep, { id, step });
    expect(await status()).toMatchObject({ started: 1, answered: 0, rehearsal: { phase: "racing" } });
  }
});

it("stops showing a pending check after expiry even if the scheduled job never returns", async () => {
  const { target, owner, status, expires, advance } = await waiting();
  await owner().mutation(api.council.stop, target);
  vi.setSystemTime(expires);
  expect(await status()).toMatchObject({ state: "stopped", rehearsal: { phase: "inconclusive" } });
  // Now actually run the delayed check. It cannot turn the expired wait into proof.
  await advance(120_000);
  expect(await status()).toMatchObject({ state: "stopped", started: 1, rehearsal: { phase: "inconclusive" } });
});

it("a Stop after the window but before a delayed job is inconclusive", async () => {
  const { target, owner, status, advance } = await waiting();
  vi.setSystemTime((await status())!.rehearsal!.checkAt + 1);
  await owner().mutation(api.council.stop, target);
  await advance(120_000);
  expect(await status()).toMatchObject({ state: "stopped", started: 1, rehearsal: { phase: "inconclusive" } });
});
