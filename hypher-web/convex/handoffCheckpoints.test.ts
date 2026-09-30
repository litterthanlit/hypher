import { describe, expect, it } from "vitest";
import { latestForUser, recordForUser } from "./handoffCheckpoints";

type Handler = (ctx: any, args: any) => Promise<any>;
const run = (fn: unknown) => (fn as { _handler: Handler })._handler;

function fakeDb() {
  const rows = new Map<string, Record<string, any>>();
  let counter = 0;
  return {
    rows,
    insert: async (table: string, data: Record<string, unknown>) => { const id = `${table}-${++counter}`; rows.set(id, { _id: id, ...data }); return id; },
    replace: async (id: string, data: Record<string, unknown>) => { rows.set(id, { _id: id, ...data }); },
    query: () => {
      const filters: Record<string, unknown> = {};
      const q = {
        withIndex(_name: string, build: (b: any) => unknown) {
          const builder = { eq(field: string, value: unknown) { filters[field] = value; return builder; } };
          build(builder);
          return q;
        },
        async first() { return [...rows.values()].find((row) => Object.entries(filters).every(([key, value]) => row[key] === value)) ?? null; },
      };
      return q;
    },
  };
}

const checkpoint = (capturedAt: number, branch = "main") => ({
  repository: "acme/checkout", branch, commit: "a".repeat(40), treeHash: "b".repeat(40), dirty: true,
  changedFiles: ["README.md"], source: "claude-code", event: "Stop", capturedAt,
});

describe("handoffCheckpoints", () => {
  it("keeps one row per project and branch, and a late older checkpoint never replaces a newer one", async () => {
    const db = fakeDb();
    const record = (at: number, branch?: string) => run(recordForUser)({ db }, { userId: "u1", projectId: "p1", checkpoint: checkpoint(at, branch), now: at });
    expect(await record(200)).toEqual({ stored: true });
    expect(await record(100)).toEqual({ stored: false });
    expect(await record(300)).toEqual({ stored: true });
    expect(await record(50, "feat/x")).toEqual({ stored: true });
    expect(db.rows.size).toBe(2);
    expect(await run(latestForUser)({ db }, { userId: "u1", projectId: "p1", branch: "main" })).toMatchObject({ capturedAt: 300 });
    expect(await run(latestForUser)({ db }, { userId: "u2", projectId: "p1", branch: "main" })).toBeNull();
  });
});
