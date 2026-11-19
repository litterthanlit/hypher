import { describe, expect, it } from "vitest";
import { countsForUser, recordForUser } from "./handoffVerdicts";

type TestHandler = (ctx: any, args: any) => Promise<any>;
const record = (recordForUser as unknown as { _handler: TestHandler })._handler;
const counts = (countsForUser as unknown as { _handler: TestHandler })._handler;

function fakeDb() {
  const rows = new Map<string, Record<string, any>>();
  return {
    rows,
    get: async (id: string) => rows.get(id) ?? null,
    patch: async (id: string, data: Record<string, unknown>) => {
      rows.set(id, { ...rows.get(id), ...data });
    },
    query: (table: string) => {
      const filters: Record<string, unknown> = {};
      let direction = "asc";
      const query = {
        withIndex(_name: string, build: (q: { eq: (field: string, value: unknown) => unknown }) => unknown) {
          const builder = { eq(field: string, value: unknown) { filters[field] = value; return builder; } };
          build(builder);
          return query;
        },
        order(value: string) { direction = value; return query; },
        async take(limit: number) {
          const found = [...rows.values()].filter((row) => row._table === table
            && Object.entries(filters).every(([key, value]) => row[key] === value));
          if (direction === "desc") found.reverse();
          return found.slice(0, limit);
        },
      };
      return query;
    },
  };
}

function seedReceipt(db: ReturnType<typeof fakeDb>, id: string, userId: string, extra: Record<string, unknown> = {}) {
  db.rows.set(id, {
    _id: id,
    _table: "handoffDeliveries",
    userId,
    projectId: "p1",
    handoffId: "h1",
    revision: 1,
    destination: "claude-code",
    result: "prepared",
    createdAt: 1000,
    ...extra,
  });
}

describe("handoffVerdicts Convex handlers", () => {
  it("stores a verdict on the user's own receipt with reportedAt and ignores repeats", async () => {
    const db = fakeDb();
    seedReceipt(db, "d1", "u1");

    const first = await record({ db }, {
      userId: "u1",
      receiptId: "d1",
      report: { kind: "edited-since", stop: false, filesChanged: 2 },
      now: 5000,
    });
    expect(first).toEqual({ ok: true, status: 200, code: "recorded" });
    expect(db.rows.get("d1")?.verdict).toEqual({
      kind: "edited-since",
      stop: false,
      filesChanged: 2,
      reportedAt: 5000,
    });

    const second = await record({ db }, {
      userId: "u1",
      receiptId: "d1",
      report: { kind: "behind", stop: true, behind: 3 },
      now: 6000,
    });
    expect(second).toEqual({ ok: true, status: 200, code: "already-recorded" });
    expect(db.rows.get("d1")?.verdict).toEqual({
      kind: "edited-since",
      stop: false,
      filesChanged: 2,
      reportedAt: 5000,
    });
  });

  it("answers identical 404 for another user's receipt and a missing receipt without writing", async () => {
    const db = fakeDb();
    seedReceipt(db, "d1", "u2");

    const foreign = await record({ db }, {
      userId: "u1",
      receiptId: "d1",
      report: { kind: "identical", stop: false },
      now: 5000,
    });
    const missing = await record({ db }, {
      userId: "u1",
      receiptId: "d999",
      report: { kind: "identical", stop: false },
      now: 5000,
    });
    expect(foreign).toEqual({ ok: false, status: 404, code: "not-found" });
    expect(missing).toEqual(foreign);
    expect(db.rows.get("d1")?.verdict).toBeUndefined();
  });

  it("counts resumes, reported verdicts, stops, and kinds for only the requested user", async () => {
    const db = fakeDb();
    seedReceipt(db, "d1", "u1", { verdict: { kind: "identical", stop: false, reportedAt: 1 } });
    seedReceipt(db, "d2", "u1", { verdict: { kind: "behind", stop: true, behind: 1, reportedAt: 2 } });
    seedReceipt(db, "d3", "u1");
    seedReceipt(db, "d4", "u1", { verdict: { kind: "identical", stop: false, reportedAt: 3 } });
    seedReceipt(db, "d5", "u2", { verdict: { kind: "diverged", stop: true, reportedAt: 4 } });

    const summary = await counts({ db }, { userId: "u1" });
    expect(summary).toEqual({
      resumes: 4,
      reported: 3,
      stops: 1,
      byKind: { identical: 2, behind: 1 },
    });

    const capped = await counts({ db }, { userId: "u1", limit: 2 });
    expect(capped).toEqual({
      resumes: 2,
      reported: 1,
      stops: 0,
      byKind: { identical: 1 },
    });
  });
});
