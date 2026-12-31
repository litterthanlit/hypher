/**
 * How a fold checkpoint is stored (M2 slice 4a): the rows it becomes and the check that a set of rows
 * is a whole, readable checkpoint. Pure TypeScript with no database, network, Node, Convex, or
 * Next.js, so the mapping is tested without a database and the Convex code only moves rows.
 *
 * Why a table of its own. The cache rows (items, workstreams, disputes) hold what a reader sees, not
 * what the fold needs to continue: the claims on each item, held reason changes, dropped tasks and
 * resolved blockers (whose IDs stay refused), and the `$n` references of the call in progress. The
 * checkpoint holds all of it as plain JSON.
 *
 * Shape. A checkpoint is one `meta` row plus parts:
 *
 * - `d:0`, `d:1`, ...  decisions, 50 per part by ID number (`d-1` to `d-50` is `d:0`);
 * - `c:n`, `t:n`, `b:n`  constraints, tasks, blockers, the same way;
 * - `w:<branch>`  one workstream, or `w:#n`, the workstreams that share a part once there are many.
 *
 * A record always lands in the same part, so a call that touches three items rewrites three parts,
 * not the checkpoint. `meta` is rewritten every time (its `opSeq` moves) and lists every part with its
 * size, so a missing, extra, or edited part is found on read and the caller replays from the log
 * instead of continuing from a guess.
 *
 * Size. A part is at most 600,000 bytes (UTF-8) and the parts together at most 6,000,000, inside
 * Convex's 1 MiB per document and 16 MiB read per transaction. A decision with a usual reason and two
 * sources is about 750 bytes (measured), so the bound is about 8,000 items; with every field at its
 * 280-character limit it is about 4 KB, so about 1,500. Tasks (about 150 bytes) and blockers count too,
 * dropped and stale ones as well, and a workstream by its size. A state past the bound is refused by
 * name before any write, never trimmed.
 */
import type { LedgerCheckpoint } from "./ledgerFold";
import { canonicalJson } from "./structuredHandoff";

/** The layout of the rows below. Another value is read as "cannot use this checkpoint". */
export const LEDGER_CHECKPOINT_FORMAT = 1;
/** Records of one kind in one part. */
export const LEDGER_CHECKPOINT_RECORDS_PER_PART = 50;
/** UTF-8 bytes of one part's text. Limit of a Convex document: 1 MiB. */
export const LEDGER_CHECKPOINT_PART_BYTES = 600_000;
/** UTF-8 bytes of all parts together. A transaction may read 16 MiB; this leaves room for the log tail and the cache. */
export const LEDGER_CHECKPOINT_MAX_BYTES = 6_000_000;
/** Parts, not counting `meta`. Eight thousand records is far past the byte bound, so this is a guard against runaway rows. */
export const LEDGER_CHECKPOINT_MAX_PARTS = 400;

/** Branches with a part each. With more, they share this many parts. */
export const LEDGER_CHECKPOINT_BRANCH_PARTS = 100;

export const CHECKPOINT_META_KEY = "meta";

export type CheckpointRow = { key: string; payload: string };

type Meta = {
  format: number;
  foldVersion: number;
  opSeq: number;
  revision: number;
  counters: LedgerCheckpoint["counters"];
  callRefs: LedgerCheckpoint["callRefs"];
  parts: Array<{ key: string; bytes: number }>;
};

const encoder = new TextEncoder();

function byteLength(text: string): number {
  return encoder.encode(text).length;
}

function idNumber(id: string): number {
  return Number(id.slice(id.indexOf("-") + 1));
}

/** The part a numbered record lives in: its kind and the block of 50 its number falls in. */
function listKey(kind: "d" | "c" | "t" | "b", id: string): string {
  return `${kind}:${Math.floor((idNumber(id) - 1) / LEDGER_CHECKPOINT_RECORDS_PER_PART)}`;
}

/** The shared part a branch lives in: a fixed function of its name, so a save rewrites one part, not all. */
function branchBucket(branch: string): number {
  let hash = 2_166_136_261;
  for (let at = 0; at < branch.length; at += 1) hash = Math.imul(hash ^ branch.charCodeAt(at), 16_777_619) >>> 0;
  return hash % LEDGER_CHECKPOINT_BRANCH_PARTS;
}

/** Plain `JSON.stringify` order would do, but a canonical text means two equal checkpoints are equal rows. */
function text(value: unknown): string {
  return canonicalJson(value);
}

/**
 * The rows that stand for a checkpoint, or why it cannot be stored. Sorted by key, `meta` last.
 * `bytes` is the size of the parts, which is what the bound counts.
 */
export function checkpointRows(
  cp: LedgerCheckpoint
): { ok: true; rows: CheckpointRow[]; bytes: number } | { ok: false; error: string } {
  const lists = new Map<string, unknown[]>();
  const put = (key: string, record: unknown) => {
    const list = lists.get(key);
    if (list) list.push(record);
    else lists.set(key, [record]);
  };
  for (const item of cp.items) put(listKey(item.kind === "decision" ? "d" : "c", item.id), item);
  for (const task of cp.tasks) put(listKey("t", task.id), task);
  for (const blocker of cp.blockers) put(listKey("b", blocker.id), blocker);
  const rows: CheckpointRow[] = [];
  for (const [key, records] of lists) rows.push({ key, payload: text(records) });
  // One part per branch while there are few, so a save rewrites little. Past that, branches share parts:
  // a project that opens many branches must not run out of parts, because then nothing could be saved.
  const shared = cp.workstreams.length > LEDGER_CHECKPOINT_BRANCH_PARTS;
  const branches = new Map<string, unknown[]>();
  for (const ws of cp.workstreams) {
    const key = shared ? `w:#${branchBucket(ws.branch)}` : `w:${ws.branch}`;
    const list = branches.get(key);
    if (list) list.push(ws);
    else branches.set(key, [ws]);
  }
  for (const [key, records] of branches) rows.push({ key, payload: text(records) });
  rows.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  if (rows.length > LEDGER_CHECKPOINT_MAX_PARTS) {
    return { ok: false, error: `the checkpoint would take ${rows.length} parts, over the ${LEDGER_CHECKPOINT_MAX_PARTS} this ledger keeps` };
  }
  const parts: Meta["parts"] = [];
  let bytes = 0;
  for (const row of rows) {
    const size = byteLength(row.payload);
    if (size > LEDGER_CHECKPOINT_PART_BYTES) {
      return { ok: false, error: `checkpoint part ${row.key} is ${size} bytes, over the ${LEDGER_CHECKPOINT_PART_BYTES} this ledger keeps in one document` };
    }
    bytes += size;
    parts.push({ key: row.key, bytes: size });
  }
  if (bytes > LEDGER_CHECKPOINT_MAX_BYTES) {
    return { ok: false, error: `the checkpoint is ${bytes} bytes, over the ${LEDGER_CHECKPOINT_MAX_BYTES} this ledger keeps` };
  }
  const meta: Meta = {
    format: LEDGER_CHECKPOINT_FORMAT,
    foldVersion: cp.foldVersion,
    opSeq: cp.opSeq,
    revision: cp.revision,
    counters: cp.counters,
    callRefs: cp.callRefs,
    parts,
  };
  rows.push({ key: CHECKPOINT_META_KEY, payload: text(meta) });
  return { ok: true, rows, bytes };
}

/** What `meta` says about a checkpoint, for a person reading `status`: null when it cannot be read. */
export function checkpointSummary(metaPayload: string): { foldVersion: number; opSeq: number; parts: number; bytes: number } | null {
  const meta = parse(metaPayload);
  if (!isObject(meta) || meta.format !== LEDGER_CHECKPOINT_FORMAT || !Array.isArray(meta.parts)) return null;
  if (typeof meta.foldVersion !== "number" || typeof meta.opSeq !== "number") return null;
  let bytes = 0;
  for (const part of meta.parts as unknown[]) if (isObject(part) && typeof part.bytes === "number") bytes += part.bytes;
  return { foldVersion: meta.foldVersion, opSeq: meta.opSeq, parts: meta.parts.length, bytes };
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function parse(payload: string): unknown {
  try {
    return JSON.parse(payload);
  } catch {
    return undefined;
  }
}

const ARRAYS: Record<string, readonly string[]> = {
  item: ["sourceRefs", "claims", "amends", "supersededBy", "disputedWith"],
  workstream: ["goals", "goalLog", "goalTexts", "nextActions", "evidence", "staleEvidence"],
};

/** The fields the fold dereferences, so a part that is not shaped like one is found here and not inside the fold. */
function recordProblem(kind: "item" | "task" | "blocker" | "workstream", record: unknown): string | null {
  if (!isObject(record)) return `a ${kind} record is not an object`;
  const idKey = kind === "workstream" ? "branch" : "id";
  if (typeof record[idKey] !== "string") return `a ${kind} record has no ${idKey}`;
  for (const field of ARRAYS[kind] ?? []) {
    if (!Array.isArray(record[field])) return `${kind} ${String(record[idKey])} has no ${field} list`;
  }
  if (kind === "item" && (typeof record.seq !== "number" || typeof record.text !== "string" || (record.kind !== "decision" && record.kind !== "constraint"))) {
    return `item ${String(record.id)} is not shaped like an item`;
  }
  if ((kind === "task" || kind === "blocker") && (typeof record.seq !== "number" || typeof record.branch !== "string" || typeof record.state !== "string")) {
    return `${kind} ${String(record.id)} is not shaped like a ${kind}`;
  }
  return null;
}

/**
 * The checkpoint the stored rows stand for, or why they do not. Everything that could be wrong is
 * checked before the fold sees it: the layout, the part list and sizes `meta` promises, duplicates, and
 * the shape of each record. The caller also checks `opSeq` and the fold version against the ledger row.
 */
export function checkpointFromRows(rows: ReadonlyArray<CheckpointRow>): { ok: true; checkpoint: LedgerCheckpoint } | { ok: false; error: string } {
  const no = (error: string): { ok: false; error: string } => ({ ok: false, error });
  const metaRow = rows.find((row) => row.key === CHECKPOINT_META_KEY);
  if (!metaRow) return no("there is no checkpoint");
  const meta = parse(metaRow.payload);
  if (!isObject(meta) || meta.format !== LEDGER_CHECKPOINT_FORMAT) return no("the checkpoint has a layout this code does not read");
  if (typeof meta.foldVersion !== "number" || typeof meta.opSeq !== "number" || typeof meta.revision !== "number" || !isObject(meta.counters) || !isObject(meta.callRefs) || !Array.isArray(meta.parts)) {
    return no("the checkpoint's meta row is not readable");
  }
  const counters = meta.counters as Record<string, unknown>;
  if (!["d", "c", "t", "b"].every((key) => typeof counters[key] === "number")) return no("the checkpoint's counters are not readable");
  const callRefs = meta.callRefs as Record<string, unknown>;
  if (typeof callRefs.revision !== "number" || !Array.isArray(callRefs.refs)) return no("the checkpoint's call references are not readable");

  const promised = new Map<string, number>();
  for (const part of meta.parts as unknown[]) {
    if (!isObject(part) || typeof part.key !== "string" || typeof part.bytes !== "number") return no("the checkpoint's part list is not readable");
    promised.set(part.key, part.bytes);
  }
  const stored = rows.filter((row) => row.key !== CHECKPOINT_META_KEY);
  if (stored.length !== promised.size) return no(`the checkpoint lists ${promised.size} parts and ${stored.length} are stored`);

  const checkpoint: LedgerCheckpoint = {
    foldVersion: meta.foldVersion,
    opSeq: meta.opSeq,
    revision: meta.revision,
    counters: { d: counters.d as number, c: counters.c as number, t: counters.t as number, b: counters.b as number },
    items: [],
    tasks: [],
    blockers: [],
    workstreams: [],
    callRefs: { revision: callRefs.revision, refs: callRefs.refs as Array<[number, string]> },
  };
  for (const row of stored) {
    if (promised.get(row.key) !== byteLength(row.payload)) return no(`checkpoint part ${row.key} is not the size the checkpoint promised`);
    const records = parse(row.payload);
    if (!Array.isArray(records)) return no(`checkpoint part ${row.key} is not readable`);
    const kind = row.key.slice(0, row.key.indexOf(":"));
    for (const record of records) {
      if (kind === "d" || kind === "c") {
        const problem = recordProblem("item", record);
        if (problem) return no(problem);
        checkpoint.items.push(record as LedgerCheckpoint["items"][number]);
      } else if (kind === "t") {
        const problem = recordProblem("task", record);
        if (problem) return no(problem);
        checkpoint.tasks.push(record as LedgerCheckpoint["tasks"][number]);
      } else if (kind === "b") {
        const problem = recordProblem("blocker", record);
        if (problem) return no(problem);
        checkpoint.blockers.push(record as LedgerCheckpoint["blockers"][number]);
      } else if (kind === "w") {
        const problem = recordProblem("workstream", record);
        if (problem) return no(problem);
        checkpoint.workstreams.push(record as LedgerCheckpoint["workstreams"][number]);
      } else {
        return no(`checkpoint part ${row.key} is not a part this code knows`);
      }
    }
  }
  // The fold's own order: items by when they were created, tasks and blockers by their number, workstreams by branch.
  checkpoint.items.sort((a, b) => a.seq - b.seq);
  checkpoint.tasks.sort((a, b) => idNumber(a.id) - idNumber(b.id));
  checkpoint.blockers.sort((a, b) => idNumber(a.id) - idNumber(b.id));
  checkpoint.workstreams.sort((a, b) => (a.branch < b.branch ? -1 : a.branch > b.branch ? 1 : 0));
  const duplicate = firstDuplicate([
    ...checkpoint.items.map((item) => item.id),
    ...checkpoint.tasks.map((task) => task.id),
    ...checkpoint.blockers.map((blocker) => blocker.id),
    ...checkpoint.workstreams.map((ws) => `w:${ws.branch}`),
  ]);
  if (duplicate) return no(`${duplicate} is in the checkpoint twice`);
  return { ok: true, checkpoint };
}

function firstDuplicate(ids: string[]): string | null {
  const seen = new Set<string>();
  for (const id of ids) {
    if (seen.has(id)) return id;
    seen.add(id);
  }
  return null;
}
