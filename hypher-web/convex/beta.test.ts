import bcrypt from "bcryptjs";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import * as beta from "./beta";
import { ratelimitConvex } from "./lib/rateLimit";
import schema from "./schema";

vi.mock("./lib/rateLimit", () => ({ ratelimitConvex: vi.fn() }));

const now = 1_800_000_000_000;
const code = "HYP-ABCD-EFGH-JKLM-NPQR";
const prefix = "HYPABCDEFG";
const remainder = "HJKLMNPQR";
const oldHash = bcrypt.hashSync(remainder, 10);

beforeEach(() => {
  vi.mocked(ratelimitConvex).mockReset().mockResolvedValue(true);
  vi.useFakeTimers({ toFake: ["Date"], now });
  vi.stubEnv("BETA_ADMIN_USER_IDS", "admin");
  vi.stubEnv("BETA_INVITE_GATE_ENABLED", "true");
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

function setup() {
  const t = convexTest(schema, {
    "./_generated/api.js": () => import("./_generated/api"),
    "./beta.ts": () => import("./beta"),
    "./betaInvites.ts": () => import("./betaInvites"),
  });
  const admin = t.withIdentity({ subject: "admin" });
  const user = t.withIdentity({ subject: "user" });
  const request = () => t.run(({ db }) => db.insert("betaRequests", {
    name: "Test", email: "test@example.com", emailNorm: "test@example.com",
    role: "Builder", work: "Test", pain: "Test", howFound: "Test",
    status: "pending", createdAt: now, updatedAt: now,
  }));
  const oldInvite = (remainderBcrypt = oldHash) => t.run(({ db }) => db.insert("betaInvites", {
    prefix, remainderBcrypt, label: "Existing",
    maxRedemptions: 1, redemptionCount: 0, createdBy: "admin", createdAt: now - 1,
  }));
  return { t, admin, user, request, oldInvite };
}

const application = {
  name: " Test ", email: " Test@Example.COM ", role: "Builder", work: "Test", pain: "Test", howFound: "Test",
};

it("limits public requests in an action and saves one normalized request per active email", async () => {
  const { t } = setup();
  expect(beta.submitRequest.isAction).toBe(true);
  expect(beta.saveRequest.isInternal).toBe(true);
  const first = await t.action(api.beta.submitRequest, application);
  expect(first).toMatchObject({ ok: true, duplicate: false, status: "pending" });
  const second = await t.action(api.beta.submitRequest, { ...application, email: "test@example.com" });
  expect(second).toEqual({ ...first, duplicate: true });
  expect(ratelimitConvex).toHaveBeenCalledTimes(2);
  expect(ratelimitConvex).toHaveBeenCalledWith("test@example.com", "beta-request", { requests: 3, window: "1h" });
  const rows = await t.run(({ db }) => db.query("betaRequests").collect());
  expect(rows).toMatchObject([{ name: "Test", email: "Test@Example.COM", emailNorm: "test@example.com" }]);
});

it("rejects invalid applications before the limiter and denied applications before the write", async () => {
  const { t } = setup();
  expect(await t.action(api.beta.submitRequest, { ...application, website: "bot" }))
    .toEqual({ ok: false, error: "bot-field" });
  expect(ratelimitConvex).not.toHaveBeenCalled();
  vi.mocked(ratelimitConvex).mockResolvedValueOnce(false);
  expect(await t.action(api.beta.submitRequest, application)).toEqual({ ok: false, error: "rate-limited" });
  expect(await t.run(({ db }) => db.query("betaRequests").collect())).toEqual([]);
});

it("returns a retryable error without redeeming or submitting if the configured limiter fails", async () => {
  const { t, user, oldInvite } = setup();
  await oldInvite();
  const compare = vi.spyOn(bcrypt, "compare");
  vi.mocked(ratelimitConvex).mockRejectedValue(new Error("private provider details"));
  const unavailable = { ok: false, error: "temporarily-unavailable" };
  expect(await user.action(api.betaInvites.redeemInviteCode, { code })).toEqual(unavailable);
  expect(await t.action(api.beta.submitRequest, application)).toEqual(unavailable);
  expect(compare).not.toHaveBeenCalled();
  expect(await t.run(({ db }) => db.query("betaRequests").collect())).toEqual([]);
  expect(await user.query(api.beta.getGateState)).toMatchObject({ hasAccess: false });
});

it("creates a cost-10 invite without synchronous bcrypt in the mutation", async () => {
  const { t, admin, user } = setup();
  const hash = vi.spyOn(bcrypt, "hashSync");
  const created = await admin.action(api.betaInvites.createInvite, { label: "Test", maxRedemptions: 2 });
  expect(hash).not.toHaveBeenCalled();
  expect(created.code).toMatch(/^HYP(-[A-HJ-NP-Z2-9]{4}){4}$/);
  const invite = await t.run(({ db }) => db.get(created.inviteId));
  const compact = created.code.replaceAll("-", "");
  expect(invite?.prefix).toBe(compact.slice(0, 10));
  expect(bcrypt.getRounds(invite!.remainderBcrypt)).toBe(10);
  expect(await bcrypt.compare(compact.slice(10), invite!.remainderBcrypt)).toBe(true);
  expect(invite).not.toHaveProperty("code");
  expect(invite).not.toHaveProperty("remainder");
  expect((await admin.query(api.beta.listInvites))[0]).not.toHaveProperty("remainderBcrypt");
  const redeem = (subject: string) => t.withIdentity({ subject }).action(api.betaInvites.redeemInviteCode, { code: created.code });
  expect(await redeem("user")).toEqual({ ok: true, alreadyHadAccess: false });
  expect(await user.action(api.betaInvites.redeemInviteCode, { code: "" })).toEqual({ ok: true, alreadyHadAccess: true });
  expect(await redeem("second")).toEqual({ ok: true, alreadyHadAccess: false });
  expect(await redeem("third")).toEqual({ ok: false, error: "exhausted" });
  expect(await t.run(({ db }) => db.get(created.inviteId))).toMatchObject({ redemptionCount: 2 });
});

it("approves a request without synchronous bcrypt and links its one-use invite", async () => {
  const { t, admin, user, request } = setup();
  const requestId = await request();
  const hash = vi.spyOn(bcrypt, "hashSync");
  const approved = await admin.action(api.betaInvites.approveRequest, { requestId });
  expect(hash).not.toHaveBeenCalled();
  expect(await t.run(({ db }) => db.get(requestId))).toMatchObject({
    status: "approved", inviteId: approved.inviteId, invitePrefix: approved.prefix, reviewedBy: "admin",
  });
  expect(await t.run(({ db }) => db.get(approved.inviteId))).toMatchObject({
    maxRedemptions: 1, expiresAt: now + 30 * 86_400_000,
  });
  expect(await user.action(api.betaInvites.redeemInviteCode, { code: approved.code })).toMatchObject({ ok: true });
  await expect(admin.action(api.betaInvites.approveRequest, { requestId })).rejects.toThrow("already approved");
  expect(await admin.query(api.beta.listInvites)).toHaveLength(1);
});

it("redeems an existing code without synchronous bcrypt, preserving paste normalization", async () => {
  const { t, user, oldInvite } = setup();
  const inviteId = await oldInvite();
  const compare = vi.spyOn(bcrypt, "compareSync");
  const result = await user.action(api.betaInvites.redeemInviteCode, { code: " hyp-abcd efgh-jklm-npqr " });
  expect(result).toEqual({ ok: true, alreadyHadAccess: false });
  expect(compare).not.toHaveBeenCalled();
  expect(await t.run(({ db }) => db.get(inviteId))).toMatchObject({ redemptionCount: 1 });
  expect(await user.query(api.beta.getGateState)).toMatchObject({ hasAccess: true });
});

it("keeps candidate hashes and writes internal, authenticating before bcrypt", async () => {
  const { t, user, request } = setup();
  for (const fn of [beta.inviteCandidates, beta.createInvite, beta.approveRequest, beta.redeemInviteCode]) {
    expect(fn.isInternal).toBe(true);
  }
  const hash = vi.spyOn(bcrypt, "hash");
  const compare = vi.spyOn(bcrypt, "compare");
  await expect(t.action(api.betaInvites.redeemInviteCode, { code })).rejects.toThrow("Unauthorized");
  await expect(user.action(api.betaInvites.createInvite, { label: "Test", maxRedemptions: 1 })).rejects.toThrow("Admin");
  await expect(user.action(api.betaInvites.approveRequest, { requestId: await request() })).rejects.toThrow("Admin");
  expect(hash).not.toHaveBeenCalled();
  expect(compare).not.toHaveBeenCalled();
  expect(ratelimitConvex).not.toHaveBeenCalled();
});

it("limits guesses by signed-in user before comparing, even with a different prefix", async () => {
  const { user, oldInvite } = setup();
  await oldInvite();
  const compare = vi.spyOn(bcrypt, "compare");
  vi.mocked(ratelimitConvex).mockResolvedValue(false);
  for (const input of [code, code.replace("ABCD", "BBBB")]) {
    expect(await user.action(api.betaInvites.redeemInviteCode, { code: input }))
      .toEqual({ ok: false, error: "rate-limited" });
  }
  expect(vi.mocked(ratelimitConvex).mock.calls).toEqual([
    ["user", "beta-redeem", { requests: 5, window: "1m" }],
    ["user", "beta-redeem", { requests: 5, window: "1m" }],
  ]);
  expect(compare).not.toHaveBeenCalled();
  expect(await user.query(api.beta.getGateState)).toMatchObject({ hasAccess: false });
});

it("matches the right invite when two codes share a prefix and rejects a wrong suffix", async () => {
  const { t, user, oldInvite } = setup();
  const first = await oldInvite(bcrypt.hashSync("HAAAAAAAA", 4));
  const second = await oldInvite();
  expect(await user.action(api.betaInvites.redeemInviteCode, { code: code.slice(0, -1) + "S" }))
    .toEqual({ ok: false, error: "invalid-code" });
  expect(await user.action(api.betaInvites.redeemInviteCode, { code })).toMatchObject({ ok: true });
  expect(await t.run(({ db }) => db.get(first))).toMatchObject({ redemptionCount: 0 });
  expect(await t.run(({ db }) => db.get(second))).toMatchObject({ redemptionCount: 1 });
});

it.each([
  ["revoked", { revokedAt: now }],
  ["expired", { expiresAt: now }],
  ["exhausted", { redemptionCount: 1 }],
  ["invalid-code", { remainderBcrypt: "changed" }],
  ["invalid-code", { prefix: "different" }],
] as const)("checks for %s again at commit time (%j)", async (error, change) => {
  const { t, user, oldInvite } = setup();
  const inviteId = await oldInvite();
  const candidates = await user.query(internal.beta.inviteCandidates, { prefix });
  // Change the row in the gap between the action's read and its final write.
  await t.run(({ db }) => db.patch(inviteId, change));
  expect(await user.mutation(internal.beta.redeemInviteCode, { ...candidates![0]!, prefix }))
    .toEqual({ ok: false, error });
  expect(await user.query(api.beta.getGateState)).toMatchObject({ hasAccess: false });
});

it("spends the last use only once when two people have already matched the same code", async () => {
  const { t, user, oldInvite } = setup();
  const inviteId = await oldInvite();
  const matched = { inviteId, prefix, remainderBcrypt: oldHash };
  const other = t.withIdentity({ subject: "other" });
  const redeem = () => user.mutation(internal.beta.redeemInviteCode, matched);
  expect(await redeem()).toEqual({ ok: true, alreadyHadAccess: false });
  expect(await redeem()).toEqual({ ok: true, alreadyHadAccess: true });
  expect(await other.mutation(internal.beta.redeemInviteCode, matched)).toEqual({ ok: false, error: "exhausted" });
  expect(await t.run(({ db }) => db.query("betaAccess").collect())).toHaveLength(1);
  expect(await t.run(({ db }) => db.get(inviteId))).toMatchObject({ redemptionCount: 1 });
});
