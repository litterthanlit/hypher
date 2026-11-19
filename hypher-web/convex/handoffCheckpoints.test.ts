import { describe, expect, it } from "vitest";
import { latestForUser, recordForUser } from "./handoffCheckpoints";
import { parseCheckpoint } from "../shared/handoffCheckpoint";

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

const checkpoint = (capturedAt: number, branch = "main", event = "Stop") => ({
  repository: "acme/checkout", branch, commit: "a".repeat(40), treeHash: "b".repeat(40), dirty: true,
  changedFiles: ["README.md"], source: "claude-code", event, capturedAt,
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

  it("stores a PostToolUse checkpoint that parseCheckpoint accepted", async () => {
    const db = fakeDb();
    const now = Date.now();
    const parsed = parseCheckpoint(checkpoint(now - 1_000, "main", "PostToolUse"), now);
    if (!parsed.ok) throw new Error(parsed.error);
    expect(await run(recordForUser)({ db }, { userId: "u1", projectId: "p1", checkpoint: parsed.value, now })).toEqual({ stored: true });
    expect(await run(latestForUser)({ db }, { userId: "u1", projectId: "p1", branch: "main" })).toMatchObject({ event: "PostToolUse", capturedAt: now - 1_000 });
  });

  it("stores a PostToolUseFailure checkpoint with hook-captured evidence", async () => {
    const db = fakeDb();
    const now = Date.now();
    const parsed = parseCheckpoint({
      ...checkpoint(now - 1_000, "main", "PostToolUseFailure"),
      evidence: [{ command: "npm test", exitCode: 1, tree: "b".repeat(40), capturedBy: "hook", capturedAt: now - 1_000 }],
    }, now);
    if (!parsed.ok) throw new Error(parsed.error);
    expect(await run(recordForUser)({ db }, { userId: "u1", projectId: "p1", checkpoint: parsed.value, now })).toEqual({ stored: true });
    expect(await run(latestForUser)({ db }, { userId: "u1", projectId: "p1", branch: "main" })).toMatchObject({
      event: "PostToolUseFailure",
      evidence: [{ command: "npm test", exitCode: 1, capturedBy: "hook" }],
    });
  });

  it("stores a SubagentStop checkpoint with openTasks", async () => {
    const db = fakeDb();
    const now = Date.now();
    const parsed = parseCheckpoint({
      ...checkpoint(now - 1_000, "main", "SubagentStop"),
      openTasks: ["Finish cart rounding", "Verify checkout totals"],
    }, now);
    if (!parsed.ok) throw new Error(parsed.error);
    expect(await run(recordForUser)({ db }, { userId: "u1", projectId: "p1", checkpoint: parsed.value, now })).toEqual({ stored: true });
    expect(await run(latestForUser)({ db }, { userId: "u1", projectId: "p1", branch: "main" })).toMatchObject({
      event: "SubagentStop",
      openTasks: ["Finish cart rounding", "Verify checkout totals"],
    });
  });

  it("refuses an unknown event before anything reaches the table", () => {
    const now = Date.now();
    for (const event of ["Notification", "SubagentStart"]) {
      expect(parseCheckpoint(checkpoint(now - 1_000, "main", event), now)).toMatchObject({ ok: false, error: "event is invalid" });
    }
  });

  it("a late PostToolUse retry never replaces a newer checkpoint", async () => {
    const db = fakeDb();
    // Each checkpoint goes through the parser first, as it does on the server.
    const base = Date.now() - 10_000;
    const record = (offset: number, event: string) => {
      const parsed = parseCheckpoint(checkpoint(base + offset, "main", event), Date.now());
      if (!parsed.ok) throw new Error(parsed.error);
      return run(recordForUser)({ db }, { userId: "u1", projectId: "p1", checkpoint: parsed.value, now: base + offset });
    };
    expect(await record(300, "Stop")).toEqual({ stored: true });
    expect(await record(200, "PostToolUse")).toEqual({ stored: false });
    expect(await run(latestForUser)({ db }, { userId: "u1", projectId: "p1", branch: "main" })).toMatchObject({ event: "Stop", capturedAt: base + 300 });
    expect(await record(400, "PostToolUse")).toEqual({ stored: true });
    expect(await record(350, "PostToolUse")).toEqual({ stored: false });
    expect(await run(latestForUser)({ db }, { userId: "u1", projectId: "p1", branch: "main" })).toMatchObject({ event: "PostToolUse", capturedAt: base + 400 });
    expect(db.rows.size).toBe(1);
  });
});
