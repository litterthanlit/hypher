import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { approve, deny, getForApproval, poll, revokeSelf, start } from "./cliDevice";
import { list as listKeys, touch, validateApiKey } from "./apiKeys";

type Handler = (ctx: any, args: any) => Promise<any>;
const run = (fn: unknown) => (fn as { _handler: Handler })._handler;
const SECRET = "test-device-secret";
const now = 1_800_000_000_000;

function fakeDb() {
  const rows = new Map<string, Record<string, any>>();
  let counter = 0;
  rows.set("p1", { _id: "p1", userId: "u1", kind: "project", name: "Checkout", githubRepo: "acme/checkout" });
  rows.set("p2", { _id: "p2", userId: "u1", kind: "project", name: "Side project" });
  rows.set("p9", { _id: "p9", userId: "u2", kind: "project", name: "Theirs" });
  const tableOf = (id: string) => id.replace(/-\d+$/, "");
  const inTable = (table: string) => [...rows.values()].filter((row) => (table === "objects" ? row._id.startsWith("p") : tableOf(row._id) === table));
  return {
    rows,
    get: async (id: string) => rows.get(id) ?? null,
    insert: async (table: string, data: Record<string, unknown>) => {
      const id = `${table}-${++counter}`;
      rows.set(id, { _id: id, ...data });
      return id;
    },
    patch: async (id: string, data: Record<string, unknown>) => { rows.set(id, { ...rows.get(id), ...data }); },
    query: (table: string) => {
      const filters: Record<string, unknown> = {};
      const q = {
        withIndex(_name: string, build: (b: any) => unknown) {
          const builder = { eq(field: string, value: unknown) { filters[field] = value; return builder; } };
          build(builder);
          return q;
        },
        async first() { return (await q.collect())[0] ?? null; },
        async collect() { return inTable(table).filter((row) => Object.entries(filters).every(([key, value]) => row[key] === value)); },
      };
      return q;
    },
  };
}

function ctxFor(db: ReturnType<typeof fakeDb>, userId: string | null = "u1") {
  return { db, auth: { getUserIdentity: async () => (userId ? { subject: userId } : null) } };
}

async function started(db: ReturnType<typeof fakeDb>, extra: Record<string, unknown> = {}) {
  return await run(start)(ctxFor(db, null), {
    serverSecret: SECRET, userCode: "KQ7-M2P", deviceCodeHash: "hash-1", purpose: "connect", machineName: "studio-mbp",
    requestIp: "203.0.113.7", now, ...extra,
  });
}

beforeEach(() => { process.env.HYPHER_CLI_DEVICE_SECRET = SECRET; });
afterEach(() => { delete process.env.HYPHER_CLI_DEVICE_SECRET; });

describe("cliDevice", () => {
  it("issues a named key exactly once, and it shows in Settings → API keys with its last use", async () => {
    const db = fakeDb();
    expect(await started(db, { repository: "acme/checkout" })).toMatchObject({ ok: true, interval: 5 });
    expect(await run(poll)(ctxFor(db, null), { serverSecret: SECRET, deviceCodeHash: "hash-1", now: now + 5_000 }))
      .toEqual({ ok: false, error: "authorization_pending" });
    const view = await run(getForApproval)(ctxFor(db), { userCode: "kq7-m2p", now: now + 6_000 });
    expect(view).toMatchObject({ found: true, machineName: "studio-mbp", requestIp: "203.0.113.7", needsProject: false,
      linkedProject: { id: "p1", name: "Checkout" } });
    expect(await run(approve)(ctxFor(db), { userCode: "KQ7-M2P", now: now + 7_000 })).toEqual({ ok: true });
    const issued = await run(poll)(ctxFor(db, null), { serverSecret: SECRET, deviceCodeHash: "hash-1", now: now + 12_000 });
    expect(issued).toMatchObject({ ok: true, status: "approved", keyName: "Hypher CLI · studio-mbp",
      link: { repository: "acme/checkout", projectId: "p1", projectName: "Checkout" } });
    expect(issued.apiKey).toMatch(/^hyp_[0-9a-f]{64}$/);

    // Replay: the same device code never answers again.
    expect(await run(poll)(ctxFor(db, null), { serverSecret: SECRET, deviceCodeHash: "hash-1", now: now + 20_000 }))
      .toEqual({ ok: false, error: "invalid_grant" });

    const valid = await validateApiKey({ db } as any, issued.apiKey);
    expect(valid?.userId).toBe("u1");
    await run(touch)({ db }, { keyId: valid!.keyId });
    const keys = await run(listKeys)(ctxFor(db), {});
    expect(keys).toHaveLength(1);
    expect(keys[0]).toMatchObject({ name: "Hypher CLI · studio-mbp" });
    expect(typeof keys[0].lastUsed).toBe("number");

    expect(await run(revokeSelf)(ctxFor(db, null), { serverSecret: SECRET, apiKey: issued.apiKey, now: now + 30_000 })).toEqual({ ok: true });
    expect(await validateApiKey({ db } as any, issued.apiKey)).toBeNull();
  });

  it("expires after 10 minutes", async () => {
    const db = fakeDb();
    await started(db);
    expect(await run(approve)(ctxFor(db), { userCode: "KQ7-M2P", now: now + 10 * 60_000 }))
      .toMatchObject({ ok: false, error: expect.stringContaining("expired") });
    expect(await run(poll)(ctxFor(db, null), { serverSecret: SECRET, deviceCodeHash: "hash-1", now: now + 10 * 60_000 }))
      .toEqual({ ok: false, error: "expired_token" });
  });

  it("refuses the wrong user and a project that is not theirs; binds a picked project", async () => {
    const db = fakeDb();
    await started(db, { repository: "acme/new-repo" });
    expect(await run(approve)(ctxFor(db), { userCode: "KQ7-M2P", projectId: "p9", now })).toMatchObject({ ok: false });
    expect(await run(approve)(ctxFor(db), { userCode: "KQ7-M2P", now })).toMatchObject({ ok: false, error: expect.stringContaining("Pick the project") });
    expect(await run(approve)(ctxFor(db), { userCode: "KQ7-M2P", projectId: "p2", now })).toEqual({ ok: true });
    expect(db.rows.get("p2")?.githubRepo).toBe("acme/new-repo");
    expect(await run(approve)(ctxFor(db), { userCode: "KQ7-M2P", projectId: "p2", now })).toMatchObject({ ok: false, error: expect.stringContaining("already used") });
  });

  it("creates a named project for an unlinked repository only when the builder asks, and binds it", async () => {
    const db = fakeDb();
    await started(db, { repository: "acme/shop" });
    expect(await run(approve)(ctxFor(db), { userCode: "KQ7-M2P", newProjectName: "   ", now }))
      .toEqual({ ok: false, error: "Name the new project." });
    expect([...db.rows.values()].filter((row) => row.kind === "project")).toHaveLength(3);

    expect(await run(approve)(ctxFor(db), { userCode: "KQ7-M2P", newProjectName: "  Guest  checkout ", now })).toEqual({ ok: true });
    const created = [...db.rows.values()].find((row) => row.kind === "project" && row.name === "Guest checkout");
    expect(created).toMatchObject({ userId: "u1", githubRepo: "acme/shop", status: "active", description: "", createdAt: now });
    const issued = await run(poll)(ctxFor(db, null), { serverSecret: SECRET, deviceCodeHash: "hash-1", now: now + 6_000 });
    expect(issued).toMatchObject({ ok: true, link: { repository: "acme/shop", projectId: created!._id, projectName: "Guest checkout" } });
  });

  it("never creates a second project for a repository that is already linked", async () => {
    const db = fakeDb();
    await started(db, { repository: "acme/checkout" });
    expect(await run(approve)(ctxFor(db), { userCode: "KQ7-M2P", newProjectName: "Duplicate", now })).toEqual({ ok: true });
    expect([...db.rows.values()].some((row) => row.name === "Duplicate")).toBe(false);
    const issued = await run(poll)(ctxFor(db, null), { serverSecret: SECRET, deviceCodeHash: "hash-1", now: now + 6_000 });
    expect(issued).toMatchObject({ link: { projectId: "p1", projectName: "Checkout" } });
  });

  it("ignores a new project name on a connect request with no repository", async () => {
    const db = fakeDb();
    await started(db);
    expect(await run(approve)(ctxFor(db), { userCode: "KQ7-M2P", newProjectName: "Stray", now })).toEqual({ ok: true });
    expect([...db.rows.values()].some((row) => row.name === "Stray")).toBe(false);
  });

  it("refuses a link request without a valid key", async () => {
    const db = fakeDb();
    const other = await run(start)(ctxFor(db, null), { serverSecret: SECRET, userCode: "AAA-BBB", deviceCodeHash: "h2", purpose: "link",
      machineName: "m", repository: "acme/checkout", apiKey: "hyp_not_a_real_key_000000", now });
    expect(other).toEqual({ ok: false, error: "unauthorized" });
  });

  it("cancels, and rejects calls without the server secret", async () => {
    const db = fakeDb();
    await started(db);
    expect(await run(deny)(ctxFor(db), { userCode: "KQ7-M2P", now })).toEqual({ ok: true });
    expect(await run(poll)(ctxFor(db, null), { serverSecret: SECRET, deviceCodeHash: "hash-1", now: now + 6_000 }))
      .toEqual({ ok: false, error: "access_denied" });
    await expect(run(poll)(ctxFor(db, null), { serverSecret: "wrong", deviceCodeHash: "hash-1", now })).rejects.toThrow(/Unauthorized/);
  });

  it("resolves a reused userCode to the newer grant after an earlier one expired", async () => {
    const db = fakeDb();
    await started(db, { userCode: "KQ7-M2P", deviceCodeHash: "hash-old", machineName: "old-mac", now });
    const later = now + 11 * 60_000;
    expect(await started(db, { userCode: "KQ7-M2P", deviceCodeHash: "hash-new", machineName: "new-mac", now: later }))
      .toMatchObject({ ok: true });

    const view = await run(getForApproval)(ctxFor(db), { userCode: "KQ7-M2P", now: later + 5_000 });
    expect(view).toMatchObject({ found: true, machineName: "new-mac", expired: false, status: "pending" });
    expect(await run(approve)(ctxFor(db), { userCode: "KQ7-M2P", now: later + 6_000 })).toEqual({ ok: true });
  });

  it("redacts machineName, requestIp, and repository when another account views a link grant", async () => {
    const db = fakeDb();
    await started(db, { repository: "acme/checkout" });
    expect(await run(approve)(ctxFor(db, "u1"), { userCode: "KQ7-M2P", now: now + 1_000 })).toEqual({ ok: true });
    const issued = await run(poll)(ctxFor(db, null), { serverSecret: SECRET, deviceCodeHash: "hash-1", now: now + 6_000 });
    expect(await run(start)(ctxFor(db, null), {
      serverSecret: SECRET,
      userCode: "KQM-73P",
      deviceCodeHash: "hash-link",
      purpose: "link",
      machineName: "u1-private-laptop",
      repository: "acme/secret-repo",
      apiKey: issued.apiKey,
      requestIp: "198.51.100.9",
      now: now + 10_000,
    })).toMatchObject({ ok: true });

    const otherView = await run(getForApproval)(ctxFor(db, "u2"), { userCode: "KQM-73P", now: now + 11_000 });
    expect(otherView).toMatchObject({
      found: true,
      otherAccount: true,
      machineName: "",
      requestIp: null,
      repository: null,
    });
  });
});
