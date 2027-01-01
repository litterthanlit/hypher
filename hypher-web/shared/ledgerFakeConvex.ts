/**
 * An in-memory Convex for the ledger tests only. Not imported by any Convex or app code, so it is never
 * bundled. The repo's Convex tests each write a small fake `db` and call a function's `_handler`; this
 * is the same idea made faithful enough to prove things that matter here:
 *
 * - every inserted or replaced document is checked against the real table validator in
 *   `convex/schema.ts`, so a row the deployed schema would refuse is refused here;
 * - `withIndex` takes only the real indexes, with equality on a prefix of their fields and at most one
 *   range on the next, so a query that is not indexed by user and project fails here;
 * - a handler that throws rolls back all its writes and its scheduled functions, as a mutation does;
 * - documents scanned, documents written, calls, and bytes are counted per run and checked against the
 *   limits Convex documents for one query or mutation.
 *
 * `undefined` is refused inside a document: Convex treats it as absent, and a mapping that depends on
 * that is a mapping that could drift.
 */
import { getFunctionName } from "convex/server";
import schema from "../convex/schema";

export type FakeRow = Record<string, any> & { _id: string; _creationTime: number };

/** docs.convex.dev/production/state/limits, read October 13, 2026. */
export const CONVEX_LIMITS = {
  documentsScanned: 32_000,
  documentsWritten: 16_000,
  dbCalls: 4_096,
  bytesRead: 16 * 1024 * 1024,
  bytesWritten: 16 * 1024 * 1024,
  documentBytes: 1024 * 1024,
};

/** `reads` counts documents read per table, so a test can say which table a call scanned and how much. */
export type RunStats = { scanned: number; written: number; calls: number; bytesRead: number; bytesWritten: number; reads: Record<string, number> };
const zero = (): RunStats => ({ scanned: 0, written: 0, calls: 0, bytesRead: 0, bytesWritten: 0, reads: {} });

type ValidatorJson = { type: string; [key: string]: any };

/** Why `value` does not satisfy a validator's JSON (`fn.exportArgs()`, `fn.exportReturns()`), or null when it does. */
export function validatorProblem(json: ValidatorJson, value: unknown, path: string): string | null {
  return matches(json, value, path);
}

function matches(json: ValidatorJson, value: unknown, path: string): string | null {
  if (value === undefined) return `${path} is undefined`;
  switch (json.type) {
    case "any":
      return null;
    case "null":
      return value === null ? null : `${path} must be null`;
    case "number":
      return typeof value === "number" ? null : `${path} must be a number`;
    case "bigint":
      return typeof value === "bigint" ? null : `${path} must be a bigint`;
    case "boolean":
      return typeof value === "boolean" ? null : `${path} must be a boolean`;
    case "string":
      return typeof value === "string" ? null : `${path} must be a string`;
    case "literal":
      return value === json.value ? null : `${path} must be ${JSON.stringify(json.value)}`;
    case "id":
      return typeof value === "string" && value.startsWith(`${json.tableName}:`) ? null : `${path} must be an id of ${json.tableName}`;
    case "array": {
      if (!Array.isArray(value)) return `${path} must be an array`;
      if (value.length > 8192) return `${path} has more than 8192 elements`;
      for (let at = 0; at < value.length; at += 1) {
        const problem = matches(json.value, value[at], `${path}[${at}]`);
        if (problem) return problem;
      }
      return null;
    }
    case "object": {
      if (!value || typeof value !== "object" || Array.isArray(value)) return `${path} must be an object`;
      const record = value as Record<string, unknown>;
      for (const key of Object.keys(record)) {
        if (!(key in json.value)) return `${path}.${key} is not in the validator`;
      }
      for (const [key, field] of Object.entries<{ fieldType: ValidatorJson; optional: boolean }>(json.value)) {
        if (!(key in record)) {
          if (!field.optional) return `${path}.${key} is required`;
          continue;
        }
        const problem = matches(field.fieldType, record[key], `${path}.${key}`);
        if (problem) return problem;
      }
      return null;
    }
    case "record": {
      if (!value || typeof value !== "object" || Array.isArray(value)) return `${path} must be an object`;
      for (const [key, item] of Object.entries(value)) {
        const problem = matches(json.values.fieldType, item, `${path}.${key}`);
        if (problem) return problem;
      }
      return null;
    }
    case "union": {
      const problems = json.value.map((member: ValidatorJson) => matches(member, value, path));
      return problems.some((problem: string | null) => problem === null) ? null : `${path} matches no member of the union`;
    }
    default:
      return `${path}: the fake does not know validator type ${json.type}`;
  }
}

function rank(value: unknown): number {
  if (value === undefined) return 0;
  if (value === null) return 1;
  if (typeof value === "number") return 3;
  if (typeof value === "boolean") return 4;
  return 5;
}

/** Convex index fields may be paths through a nested object, e.g. proposal.repo.branch. */
function indexValue(row: FakeRow, field: string): unknown {
  if (!field.includes(".")) return row[field];
  return field.split(".").reduce((value, part) => value?.[part], row);
}

function compareValues(a: unknown, b: unknown): number {
  const ra = rank(a);
  const rb = rank(b);
  if (ra !== rb) return ra - rb;
  if (a === b) return 0;
  return (a as any) < (b as any) ? -1 : 1;
}

type TableDef = { validator: { json: ValidatorJson }; " indexes"(): Array<{ indexDescriptor: string; fields: string[] }> };

function tableDef(table: string): TableDef {
  const def = (schema as unknown as { tables: Record<string, TableDef> }).tables[table];
  if (!def) throw new Error(`The schema has no table ${table}`);
  return def;
}

class Range {
  eqs: Array<[string, unknown]> = [];
  lower: { value: unknown; inclusive: boolean } | null = null;
  upper: { value: unknown; inclusive: boolean } | null = null;
  rangeField: string | null = null;
  constructor(private name: string, private fields: string[]) {}
  private expect(field: string, ranged: boolean): void {
    if (this.upper || this.lower) {
      if (!ranged || field !== this.rangeField) throw new Error(`index ${this.name}: nothing but the other bound of ${this.rangeField} may follow a range`);
      return;
    }
    const next = this.fields[this.eqs.length];
    if (field !== next) throw new Error(`index ${this.name}: expected a condition on ${next}, got ${field}; the fields are ${this.fields.join(", ")}`);
  }
  eq(field: string, value: unknown) {
    this.expect(field, false);
    this.eqs.push([field, value]);
    return this;
  }
  gt(field: string, value: unknown) { this.expect(field, true); this.rangeField = field; this.lower = { value, inclusive: false }; return this; }
  gte(field: string, value: unknown) { this.expect(field, true); this.rangeField = field; this.lower = { value, inclusive: true }; return this; }
  lt(field: string, value: unknown) { this.expect(field, true); this.rangeField = field; this.upper = { value, inclusive: false }; return this; }
  lte(field: string, value: unknown) { this.expect(field, true); this.rangeField = field; this.upper = { value, inclusive: true }; return this; }
  accepts(row: FakeRow): boolean {
    for (const [field, value] of this.eqs) if (compareValues(indexValue(row, field), value) !== 0) return false;
    if (this.rangeField) {
      const value = indexValue(row, this.rangeField);
      if (this.lower) {
        const order = compareValues(value, this.lower.value);
        if (order < 0 || (order === 0 && !this.lower.inclusive)) return false;
      }
      if (this.upper) {
        const order = compareValues(value, this.upper.value);
        if (order > 0 || (order === 0 && !this.upper.inclusive)) return false;
      }
    }
    return true;
  }
}

export class FakeConvex {
  private tables = new Map<string, Map<string, FakeRow>>();
  private counter = 0;
  scheduled: Array<{ name: string; args: any; delayMs: number }> = [];
  stats: RunStats = zero();
  /** Stats of the last finished run. */
  lastRun: RunStats = zero();
  private pending: FakeConvex["scheduled"] = [];
  private inRun = false;

  readonly db = {
    normalizeId: (table: string, id: string) =>
      id.startsWith(table + ":") && /^\d+$/.test(id.slice(table.length + 1)) ? id : null,
    get: async (id: string): Promise<FakeRow | null> => {
      this.count(1);
      const at = id.indexOf(":");
      if (at < 1 || !/^\d+$/.test(id.slice(at + 1))) throw new Error(`Invalid argument \`id\` for \`db.get\`: Unable to decode ID "${id}"`);
      const row = this.tables.get(id.slice(0, at))?.get(id);
      if (row) this.read(row);
      return row ? structuredClone(row) : null;
    },
    query: (table: string) => {
      tableDef(table);
      this.count(1);
      return this.queryBuilder(table);
    },
    insert: async (table: string, doc: Record<string, unknown>): Promise<string> => {
      const problem = matches(tableDef(table).validator.json, doc, table);
      if (problem) throw new Error(`Document does not match the schema: ${problem}`);
      this.counter += 1;
      const id = `${table}:${this.counter}`;
      const row = { ...structuredClone(doc), _id: id, _creationTime: 1_000_000 + this.counter } as FakeRow;
      this.write(row);
      this.table(table).set(id, row);
      return id;
    },
    patch: async (id: string, partial: Record<string, unknown>): Promise<void> => {
      const row = this.require(id);
      const next: Record<string, unknown> = { ...row };
      for (const [key, value] of Object.entries(partial)) {
        if (value === undefined) delete next[key];
        else next[key] = structuredClone(value);
      }
      this.store(row, next);
    },
    replace: async (id: string, doc: Record<string, unknown>): Promise<void> => {
      const row = this.require(id);
      this.store(row, { ...structuredClone(doc), _id: row._id, _creationTime: row._creationTime });
    },
    delete: async (id: string): Promise<void> => {
      const row = this.require(id);
      this.stats.written += 1;
      this.limit();
      this.table(row._id.slice(0, row._id.indexOf(":"))).delete(id);
    },
  };

  readonly scheduler = {
    runAfter: async (delayMs: number, ref: unknown, args: unknown): Promise<void> => {
      this.pending.push({ name: getFunctionName(ref as any), args: structuredClone(args), delayMs });
    },
  };

  /** The `ctx` a handler is called with. */
  get ctx() {
    return { db: this.db, scheduler: this.scheduler } as any;
  }

  private table(name: string): Map<string, FakeRow> {
    let rows = this.tables.get(name);
    if (!rows) {
      rows = new Map();
      this.tables.set(name, rows);
    }
    return rows;
  }

  private count(calls: number): void {
    this.stats.calls += calls;
    this.limit();
  }

  private read(row: FakeRow): void {
    this.stats.scanned += 1;
    const table = row._id.slice(0, row._id.indexOf(":"));
    this.stats.reads[table] = (this.stats.reads[table] ?? 0) + 1;
    this.stats.bytesRead += JSON.stringify(row).length;
    this.limit();
  }

  private write(row: FakeRow): void {
    const bytes = JSON.stringify(row).length;
    if (bytes > CONVEX_LIMITS.documentBytes) throw new Error(`Document is ${bytes} bytes, over the 1 MiB limit`);
    this.stats.written += 1;
    this.stats.bytesWritten += bytes;
    this.limit();
  }

  private limit(): void {
    const s = this.stats;
    if (s.scanned > CONVEX_LIMITS.documentsScanned) throw new Error(`Convex limit: ${s.scanned} documents scanned (max ${CONVEX_LIMITS.documentsScanned})`);
    if (s.written > CONVEX_LIMITS.documentsWritten) throw new Error(`Convex limit: ${s.written} documents written (max ${CONVEX_LIMITS.documentsWritten})`);
    if (s.calls > CONVEX_LIMITS.dbCalls) throw new Error(`Convex limit: ${s.calls} db calls (max ${CONVEX_LIMITS.dbCalls})`);
    if (s.bytesRead > CONVEX_LIMITS.bytesRead) throw new Error(`Convex limit: ${s.bytesRead} bytes read (max ${CONVEX_LIMITS.bytesRead})`);
    if (s.bytesWritten > CONVEX_LIMITS.bytesWritten) throw new Error(`Convex limit: ${s.bytesWritten} bytes written (max ${CONVEX_LIMITS.bytesWritten})`);
  }

  private require(id: string): FakeRow {
    const row = this.tables.get(id.slice(0, id.indexOf(":")))?.get(id);
    if (!row) throw new Error(`Document ${id} does not exist`);
    return row;
  }

  private store(row: FakeRow, next: Record<string, unknown>): void {
    const table = row._id.slice(0, row._id.indexOf(":"));
    const { _id, _creationTime, ...fields } = next;
    const problem = matches(tableDef(table).validator.json, fields, table);
    if (problem) throw new Error(`Document does not match the schema: ${problem}`);
    this.write(next as FakeRow);
    this.table(table).set(row._id, next as FakeRow);
  }

  private queryBuilder(table: string) {
    let range: Range | null = null;
    let indexFields: string[] = [];
    let direction: "asc" | "desc" = "asc";
    const matching = (): FakeRow[] => {
      const rows = [...this.table(table).values()].filter((row) => !range || range.accepts(row));
      rows.sort((a, b) => {
        for (const field of indexFields) {
          const order = compareValues(indexValue(a, field), indexValue(b, field));
          if (order) return order;
        }
        return a._creationTime - b._creationTime;
      });
      if (direction === "desc") rows.reverse();
      return rows;
    };
    const out = (rows: FakeRow[]) => rows.map((row) => { this.read(row); return structuredClone(row); });
    const builder = {
      withIndex: (name: string, build?: (q: Range) => unknown) => {
        const found = tableDef(table)[" indexes"]().find((item) => item.indexDescriptor === name);
        if (!found) throw new Error(`Table ${table} has no index ${name}`);
        indexFields = found.fields;
        range = new Range(name, found.fields);
        build?.(range);
        return builder;
      },
      order: (value: "asc" | "desc") => { direction = value; return builder; },
      first: async () => out(matching().slice(0, 1))[0] ?? null,
      unique: async () => {
        const rows = matching();
        if (rows.length > 1) throw new Error("unique() found more than one document");
        return out(rows)[0] ?? null;
      },
      take: async (n: number) => out(matching().slice(0, n)),
      collect: async () => out(matching()),
      async *[Symbol.asyncIterator]() {
        for (const row of matching()) yield out([row])[0];
      },
    };
    return builder;
  }

  /** Put a document in a table without counting it against a run. Returns its id. */
  async seed(table: string, doc: Record<string, unknown>): Promise<string> {
    const before = this.stats;
    this.stats = zero();
    try {
      return await this.db.insert(table, doc);
    } finally {
      this.stats = before;
    }
  }

  /** Put a document in a table without checking it against the schema (a legacy or damaged row). */
  seedRaw(table: string, doc: Record<string, unknown>): string {
    this.counter += 1;
    const id = `${table}:${this.counter}`;
    this.table(table).set(id, { ...structuredClone(doc), _id: id, _creationTime: 1_000_000 + this.counter } as FakeRow);
    return id;
  }

  rows(table: string): FakeRow[] {
    return [...this.table(table).values()].map((row) => structuredClone(row));
  }

  /** Overwrite fields of a stored document directly (the test playing another actor). */
  edit(id: string, fields: Record<string, unknown>): void {
    const row = this.require(id);
    for (const [key, value] of Object.entries(fields)) {
      if (value === undefined) delete row[key];
      else row[key] = structuredClone(value);
    }
  }

  /** All documents of every table, for "nothing changed" comparisons. */
  dump(): Record<string, FakeRow[]> {
    return Object.fromEntries(
      [...this.tables.entries()].filter(([, rows]) => rows.size > 0).map(([name, rows]) => [name, [...rows.values()].map((row) => structuredClone(row))])
    );
  }

  /**
   * Run a mutation handler as Convex does: its writes and scheduled functions take effect only if it
   * returns; if it throws they are all discarded and the error goes on.
   */
  async run<T>(handler: (ctx: any, args: any) => Promise<T>, args: unknown): Promise<T> {
    if (this.inRun) throw new Error("The fake runs one mutation at a time");
    const saved = new Map([...this.tables.entries()].map(([name, rows]) => [name, new Map([...rows.entries()].map(([id, row]) => [id, structuredClone(row)]))]));
    const counter = this.counter;
    this.pending = [];
    this.stats = zero();
    this.inRun = true;
    try {
      const result = await handler(this.ctx, args);
      this.scheduled.push(...this.pending);
      this.lastRun = this.stats;
      return result;
    } catch (error) {
      this.tables = saved;
      this.counter = counter;
      this.lastRun = this.stats;
      throw error;
    } finally {
      this.inRun = false;
      this.pending = [];
    }
  }

  /** Run every scheduled function, oldest first, and those they schedule, as Convex would after the mutations commit. */
  async drain(handlers: Record<string, (ctx: any, args: any) => Promise<unknown>>, limit = 50): Promise<Array<{ name: string; result: unknown }>> {
    const done: Array<{ name: string; result: unknown }> = [];
    while (this.scheduled.length) {
      if (done.length >= limit) throw new Error("scheduled functions keep scheduling each other");
      const next = this.scheduled.shift() as FakeConvex["scheduled"][number];
      const handler = handlers[next.name];
      if (!handler) throw new Error(`No handler registered for ${next.name}`);
      done.push({ name: next.name, result: await this.run(handler, next.args) });
    }
    return done;
  }
}
