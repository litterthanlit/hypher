import bcrypt from "bcryptjs";
import { getFunctionName } from "convex/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeConvex } from "../shared/ledgerFakeConvex";
import { match } from "./apiKeyBcrypt";
import { bcryptCandidates, generateApiKey, insertApiKey, storeKeyHash, touch, validate, validateApiKey } from "./apiKeys";
import { validateAfterRehash } from "./lib/apiKeyRehash";
import { ratelimitConvex } from "./lib/rateLimit";
import { recheckKey } from "./mcpApiKey";

vi.mock("./lib/rateLimit", () => ({ ratelimitConvex: vi.fn() }));

const handlerOf = (fn: unknown) => (fn as { _handler: (ctx: any, args: any) => Promise<any> })._handler;
const FUNCTIONS: Record<string, unknown> = {
  "apiKeys:touch": touch,
  "apiKeys:validate": validate,
  "apiKeys:bcryptCandidates": bcryptCandidates,
  "apiKeys:storeKeyHash": storeKeyHash,
};

let fake: FakeConvex;
let bcryptRuns: number;
let ctx: any;

beforeEach(() => {
  vi.restoreAllMocks();
  vi.mocked(ratelimitConvex).mockReset().mockResolvedValue(true);
  fake = new FakeConvex();
  bcryptRuns = 0;
  const inDatabase = async (ref: any, args: any) => await fake.run(handlerOf(FUNCTIONS[getFunctionName(ref)]), args);
  ctx = {
    runQuery: inDatabase,
    runMutation: inDatabase,
    runAction: async (_ref: any, args: any) => { bcryptRuns += 1; return await handlerOf(match)({}, args); },
  };
});

const check = async (key: string) => await fake.run(async (db) => await validateApiKey(db as any, key), {});

async function oldKey(extra: Record<string, unknown> = {}) {
  const key = generateApiKey();
  const keyId = await fake.run(async (db) => await db.db.insert("apiKeys", {
    userId: "u1", name: "mac", prefix: key.slice(0, 8), remainderBcrypt: bcrypt.hashSync(key.slice(8), 4), createdAt: 1, ...extra,
  }), {});
  return { key, keyId };
}

describe("API key checks fit inside a Convex query", () => {
  it("makes and checks a new key without bcrypt, and stores neither the key nor a bcrypt hash", async () => {
    const hash = vi.spyOn(bcrypt, "hashSync");
    const compare = vi.spyOn(bcrypt, "compareSync");
    const { plainKey, keyId } = await fake.run(async (db) => await insertApiKey(db as any, "u1", "mac"), {});
    expect(await check(plainKey)).toEqual({ userId: "u1", keyId, rateLimitKey: plainKey.slice(0, 8) });
    expect(await check(`${plainKey.slice(0, -1)}${plainKey.endsWith("0") ? "1" : "0"}`)).toBeNull();
    expect(hash).not.toHaveBeenCalled();
    expect(compare).not.toHaveBeenCalled();
    const row = await fake.run(async (db) => await db.db.get(keyId as string), {});
    expect(JSON.stringify(row)).not.toContain(plainKey.slice(8));
    expect(row).not.toHaveProperty("remainderBcrypt");
  });

  it("accepts an older bcrypt key after one rehash, then needs no more", async () => {
    const { key, keyId } = await oldKey();
    expect(await check(key)).toBeNull();
    expect(await validateAfterRehash(ctx, key)).toMatchObject({ userId: "u1", keyId });
    expect(await check(key)).toMatchObject({ userId: "u1", keyId });
    expect(bcryptRuns).toBe(1);
  });

  it("accepts an older key that another request rehashed after this one's first check", async () => {
    const { key, keyId } = await oldKey();
    expect(await check(key)).toBeNull();
    await validateAfterRehash(ctx, key);
    expect(await validateAfterRehash(ctx, key)).toMatchObject({ userId: "u1", keyId });
    expect(bcryptRuns).toBe(1);
  });

  it("rehashes nothing for a wrong key with the same prefix, a revoked key, or an unknown prefix", async () => {
    const { key, keyId } = await oldKey();
    expect(await validateAfterRehash(ctx, `${key.slice(0, 8)}${"0".repeat(60)}`)).toBeNull();
    expect(await fake.run(async (db) => await db.db.get(keyId as string), {})).not.toHaveProperty("keyHash");
    expect(bcryptRuns).toBe(1);

    const revoked = await oldKey({ revokedAt: 2 });
    expect(await validateAfterRehash(ctx, revoked.key)).toBeNull();
    expect(await validateAfterRehash(ctx, "hyp_zzzz-not-a-key")).toBeNull();
    expect(bcryptRuns).toBe(1);
  });

  it("refuses a revoked key that already has its hash", async () => {
    const { plainKey, keyId } = await fake.run(async (db) => await insertApiKey(db as any, "u1", "mac"), {});
    await fake.run(async (db) => await db.db.patch(keyId as string, { revokedAt: 2 }), {});
    expect(await check(plainKey)).toBeNull();
  });

  it("tells a key it could not look up apart from an unknown one", async () => {
    const { key } = await oldKey();
    const recheck = async (value: string) => await handlerOf(recheckKey)(ctx, { key: value });
    vi.mocked(ratelimitConvex).mockResolvedValueOnce(false);
    expect(await recheck(key)).toBe("rate-limited");
    expect(await check(key)).toBeNull();
    expect(await recheck(key)).toBe("ok");
    expect(await check(key)).not.toBeNull();
    expect(await recheck(generateApiKey())).toBe("unknown");
  });
});
