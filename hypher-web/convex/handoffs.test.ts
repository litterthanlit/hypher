import { describe, expect, it } from "vitest";
import { listForProject } from "./handoffs";

type Handler = (ctx: any, args: any) => Promise<any>;
const run = (fn: unknown) => (fn as { _handler: Handler })._handler;

/** Just enough of Convex's query builder for listForProject: eq filters, index order, take, first. */
function fakeDb(rows: Record<string, any>[]) {
  return {
    get: async (id: string) => rows.find((row) => row._id === id) ?? null,
    query: (table: string) => {
      const filters: Record<string, unknown> = {};
      let index = "";
      let direction: "asc" | "desc" = "asc";
      const sorted = () => {
        const key = index === "by_user_project_revision" ? "revision" : "_creationTime";
        const matching = rows
          .filter((row) => row._table === table)
          .filter((row) => Object.entries(filters).every(([field, value]) => row[field] === value))
          // Convex sorts a missing value first, like -Infinity.
          .sort((a, b) => (a[key] ?? -Infinity) - (b[key] ?? -Infinity));
        return direction === "desc" ? matching.reverse() : matching;
      };
      const q = {
        withIndex(name: string, build: (b: any) => unknown) {
          index = name;
          const builder = { eq(field: string, value: unknown) { filters[field] = value; return builder; } };
          build(builder);
          return q;
        },
        order(value: "asc" | "desc") { direction = value; return q; },
        async take(n: number) { return sorted().slice(0, n); },
        async first() { return sorted()[0] ?? null; },
        async collect() { return sorted(); },
      };
      return q;
    },
  };
}

describe("handoffs.listForProject", () => {
  it("returns the latest structured revision and the one before it, however many brief copies came since", async () => {
    const rows: Record<string, any>[] = [
      { _table: "objects", _id: "p1", userId: "u1", kind: "project", name: "Shop" },
      { _table: "handoffs", _id: "s1", _creationTime: 10, userId: "u1", projectId: "p1", generatedAt: 10, revision: 1, proposal: {} },
      { _table: "handoffs", _id: "s2", _creationTime: 20, userId: "u1", projectId: "p1", generatedAt: 20, revision: 2, proposal: {} },
      ...Array.from({ length: 8 }, (_, i) => ({
        _table: "handoffs", _id: `copy${i}`, _creationTime: 30 + i, userId: "u1", projectId: "p1", generatedAt: 30 + i,
      })),
    ];
    const ctx = { db: fakeDb(rows), auth: { getUserIdentity: async () => ({ subject: "u1" }) } };
    const result = await run(listForProject)(ctx, { projectId: "p1", limit: 6 });
    const ids = result.map((row: { id: string }) => row.id);
    expect(ids).toHaveLength(8);
    expect(ids).toContain("s2");
    expect(ids).toContain("s1");
  });

  it("does not send a mode on row's copy of what the writer sent to the page", async () => {
    const rows: Record<string, any>[] = [
      { _table: "objects", _id: "p1", userId: "u1", kind: "project", name: "Shop" },
      { _table: "handoffs", _id: "s1", _creationTime: 10, userId: "u1", projectId: "p1", generatedAt: 10, revision: 1, proposal: { goal: "window" }, submitted: { goal: "as sent" } },
    ];
    const ctx = { db: fakeDb(rows), auth: { getUserIdentity: async () => ({ subject: "u1" }) } };
    const [row] = await run(listForProject)(ctx, { projectId: "p1" });
    expect(row).toMatchObject({ id: "s1", proposal: { goal: "window" } });
    expect("submitted" in row).toBe(false);
  });
});
