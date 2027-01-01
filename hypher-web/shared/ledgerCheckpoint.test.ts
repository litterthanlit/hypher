/**
 * The checkpoint (M2 slice 4a). Part one is the property that matters: continuing a fold from a
 * checkpoint gives exactly the state that folding the whole log gives, for every place the log can be
 * cut, on logs with races, disputes, supersede chains, branch switches, goal contention, and held
 * reason changes. Part two is how a checkpoint becomes rows and what the rows must survive.
 */
import { describe, expect, it } from "vitest";
import {
  checkpointFromRows,
  checkpointRows,
  checkpointSummary,
  LEDGER_CHECKPOINT_MAX_BYTES,
  LEDGER_CHECKPOINT_BRANCH_PARTS,
  LEDGER_CHECKPOINT_MAX_PARTS,
  LEDGER_CHECKPOINT_PART_BYTES,
  LEDGER_CHECKPOINT_RECORDS_PER_PART,
  type CheckpointRow,
} from "./ledgerCheckpoint";
import { foldLedger, foldLedgerFrom, LEDGER_FOLD_VERSION, stateOfCheckpoint, upgradeCheckpoint, type LedgerCheckpoint, type LedgerState } from "./ledgerFold";
import type { LedgerLogEntry } from "./ledgerOps";
import {
  constraintAdd,
  constraintRetire,
  decisionAdd,
  decisionAmend,
  decisionApprove,
  decisionRetire,
  decisionSupersede,
  LedgerSim,
  randomLedger,
  seal,
} from "./ledgerTestKit";

describe("a checkpoint of the fold before", () => {
  /** A person approved d-1, an agent proposed d-2 for it and then better words d-3, and the person approved d-3. */
  function reworded() {
    const sim = new LedgerSim();
    const approve = (id: string, ref: string) => sim.accept([decisionApprove(id, ref)], { context: () => ({ origin: "human", verifiedCaptureRef: ref }) });
    sim.accept([decisionAdd("Use Postgres")]);
    approve("d-1", "cap_1");
    sim.accept([decisionSupersede("d-1", "Use SQLite")]);
    sim.accept([decisionSupersede("d-2", "Use Turso")]);
    approve("d-3", "cap_2");
    return sim;
  }
  /** What version 2 left of that log: the first approval stands beside the second, which contradicts it. */
  function leftByVersion2(cp: LedgerCheckpoint): LedgerCheckpoint {
    const before: Record<string, object> = {
      "d-1": { ownRetired: false, ownRetiredReason: null, supersededBy: [], status: "approved" },
      "d-2": { supersedes: null, roleLost: false, lostReason: null, roleDisputed: true, disputedWith: ["d-1"] },
    };
    return { ...cp, foldVersion: 2, items: cp.items.map((item) => ({ ...item, ...before[item.id] })) };
  }

  it("is read again by the rules of now, under the same numbers", () => {
    const sim = reworded();
    const now = foldLedgerFrom(null, sim.log).checkpoint;
    const upgraded = upgradeCheckpoint(leftByVersion2(now));
    expect(upgraded).toEqual(now);
    expect(stateOfCheckpoint(upgraded).items.map((item) => [item.id, item.status])).toEqual([["d-1", "retired"], ["d-2", "retired"], ["d-3", "approved"]]);
  });

  // Settling a replacement again for every item above it took minutes here, which this test's time limit catches.
  it("is read again at once when a decision was reworded 200 times", () => {
    const log = Array.from({ length: 200 }, (_, at): LedgerLogEntry => ({
      seq: at + 1, revision: at + 1, index: 0, baseRevision: at, branch: "main", origin: "agent",
      op: at === 0 ? decisionAdd("Words 1") : decisionSupersede(`d-${at}`, `Words ${at + 1}`),
    }));
    const now = foldLedgerFrom(null, log).checkpoint;
    const upgraded = upgradeCheckpoint({ ...now, foldVersion: 2 });
    expect(upgraded).toEqual(now);
    expect(stateOfCheckpoint(upgraded).items.filter((item) => item.status !== "retired").map((item) => item.id)).toEqual(["d-200"]);
  });

  it("has no revision for an approval from before one was kept: the decision counts as old as its words, and stays so when confirmed", () => {
    const sim = new LedgerSim();
    sim.accept([decisionAdd("Use Postgres")]);
    sim.accept([decisionApprove("d-1", "cap_1")], { context: () => ({ origin: "human", verifiedCaptureRef: "cap_1" }) });
    const now = foldLedgerFrom(null, sim.log).checkpoint;
    expect(stateOfCheckpoint(now).items[0].standingSince).toBe(2);
    const older = { ...now, items: now.items.map(({ standingSince: _kept, ...item }) => item) };
    sim.accept([decisionAdd("Use Postgres")], { origin: "human" });
    expect(foldLedgerFrom(older, sim.log.slice(2)).state.items[0]).toMatchObject({ status: "approved", origin: "human", standingSince: 1 });
  });

  it("dates a decision that ended before the end was kept by what ended it", () => {
    const sim = new LedgerSim();
    sim.accept([decisionAdd("Use Postgres")], { origin: "human" });
    sim.accept([decisionRetire("d-1", "Superseded")], { origin: "human" });
    const now = foldLedgerFrom(null, sim.log).checkpoint;
    const older = { ...now, items: now.items.map(({ stoodUntil: _kept, ...item }) => item) };
    expect(older.items).not.toEqual(now.items);
    expect(stateOfCheckpoint(older)).toEqual(stateOfCheckpoint(now));
    expect(stateOfCheckpoint(older).items[0].stoodUntil).toBe(2);
  });

  it("is not read when it is older than the records this fold knows, or newer than this fold", () => {
    const cp = foldLedgerFrom(null, reworded().log).checkpoint;
    expect(upgradeCheckpoint({ ...cp, foldVersion: 1 })).toBeNull();
    expect(upgradeCheckpoint({ ...cp, foldVersion: LEDGER_FOLD_VERSION + 1 })).toBeNull();
  });
});

/** What continuing must equal: everything of the whole fold, with outcomes only for the entries folded after the cut. */
function expectSameAsWhole(log: readonly LedgerLogEntry[], cut: number, label: string) {
  const whole = foldLedgerFrom(null, log);
  const head = foldLedgerFrom(null, log.slice(0, cut));
  const tail = foldLedgerFrom(head.checkpoint, log.slice(cut));
  const { outcomes: tailOutcomes, ...tailState } = tail.state;
  const { outcomes: wholeOutcomes, ...wholeState } = whole.state;
  expect(tailState, `${label} cut at ${cut}: state`).toEqual(wholeState);
  expect(tailOutcomes, `${label} cut at ${cut}: outcomes`).toEqual(wholeOutcomes.slice(cut));
  expect(tail.checkpoint, `${label} cut at ${cut}: checkpoint`).toEqual(whole.checkpoint);
  return whole;
}

const verified = (ref: string) => ({ context: () => ({ origin: "agent" as const, verifiedCaptureRef: ref }) });

/** Logs written by hand, each one a case the fold has a rule for. */
function namedLogs(): Array<[string, LedgerSim]> {
  const logs: Array<[string, LedgerSim]> = [];
  const make = (name: string, build: (sim: LedgerSim) => void) => {
    const sim = new LedgerSim();
    build(sim);
    logs.push([name, sim]);
  };
  make("two agents supersede the same decision", (sim) => {
    sim.accept([decisionAdd("Ship under GPL")]);
    sim.accept([decisionSupersede("d-1", "Use MIT")], { base: 1 });
    sim.accept([decisionSupersede("d-1", "Use Apache-2.0")], { base: 1 });
    sim.accept([decisionApprove("d-2", "cap_1")], verified("cap_1"));
  });
  make("retire against supersede, then a chain", (sim) => {
    sim.accept([decisionAdd("Ship under GPL"), decisionAdd("Host on Vercel")]);
    sim.accept([decisionRetire("d-1", "Dropped")], { base: 1 });
    sim.accept([decisionSupersede("d-1", "Use MIT")], { base: 1 });
    sim.accept([decisionSupersede("d-3", "Use Apache-2.0")]);
    sim.accept([decisionSupersede("d-4", "Use BSD")]);
  });
  make("an agent tries to relax what a person set", (sim) => {
    sim.accept([constraintAdd("No new payment provider"), decisionAdd("Use Postgres")], { origin: "human" });
    sim.accept([constraintRetire("c-1"), decisionRetire("d-1"), decisionSupersede("d-1", "Use Redis"), decisionAmend("d-1", "Cheaper")]);
    sim.accept([decisionApprove("d-1", "cap_1")], verified("cap_1"));
    sim.accept([decisionAmend("d-1", "Agent view"), decisionRetire("d-1")], { base: 2 });
  });
  make("goal contention and the seal that settles it", (sim) => {
    sim.accept([seal("Start", "Ship guest checkout"), { type: "task.upsert", text: "Fix rounding", status: "open" }, { type: "blocker.add", text: "CI is red" }]);
    sim.accept([seal("From A", "Ship v2"), { type: "task.upsert", text: "A work", status: "open" }], { base: 1 });
    sim.accept([seal("From B", "Plan the release"), { type: "task.upsert", text: "B work", status: "open" }], { base: 1 });
    sim.accept([seal("Settled", "Ship v2")]);
  });
  make("branch switches", (sim) => {
    sim.accept([seal("Main next", "Main goal"), { type: "task.upsert", text: "Main task", status: "done" }], { branch: "main" });
    sim.accept([seal("Feature next", "Feature goal"), { type: "blocker.add", text: "Waiting" }], { branch: "feat/x" });
    sim.accept([{ type: "task.upsert", id: "t-1", text: "Hijack", status: "open" }, { type: "task.drop", id: "t-1" }], { branch: "feat/x" });
    sim.accept([seal("Main again", "Another goal")], { branch: "main" });
  });
  make("an add raced against a retire of the same text", (sim) => {
    sim.accept([decisionAdd("Use Postgres"), constraintAdd("Never upload code")]);
    sim.accept([decisionRetire("d-1"), constraintRetire("c-1")], { base: 1 });
    sim.accept([decisionAdd("use postgres"), constraintAdd("never upload code")], { base: 1, origin: "human" });
    sim.accept([decisionAdd("Use Postgres")]);
  });
  make("approvals with a call reference, held reason changes, and an op nobody knows", (sim) => {
    sim.accept([decisionAdd("Use Postgres"), decisionApprove("$0", "cap_1"), { type: "idea.defer", text: "Later" }, decisionAdd("Use Redis"), decisionApprove("$3", "cap_2")], {
      context: (op) => ({ origin: "agent", ...(op.type === "decision.approve" ? { verifiedCaptureRef: String(op.captureRef) } : {}) }),
    });
    sim.accept([decisionAmend("d-1", "Other"), decisionAmend("d-1", "Another"), decisionAmend("d-2", "Cheaper")], { origin: "human" });
    sim.accept([{ type: "evidence.record", command: "npm test", exitCode: 1, tree: "a".repeat(40), capturedAt: 5 }, seal("Fix it", "New goal")]);
  });
  return logs;
}

describe("a continued fold equals the whole fold", () => {
  it.each(namedLogs())("%s: at every place the log can be cut", (name, sim) => {
    for (let cut = 0; cut <= sim.log.length; cut += 1) expectSameAsWhole(sim.log, cut, name);
  });

  it("holds for seeded logs of many calls, at every cut, so a cut falls inside a call too", () => {
    for (let seed = 1; seed <= 24; seed += 1) {
      const sim = randomLedger(seed, 22);
      for (let cut = 0; cut <= sim.log.length; cut += 1) expectSameAsWhole(sim.log, cut, `seed ${seed}`);
    }
  }, 60_000);

  it("holds across many checkpoints in a row, each one written to rows and read back", () => {
    for (let seed = 100; seed < 112; seed += 1) {
      const sim = randomLedger(seed, 30);
      const whole = foldLedgerFrom(null, sim.log);
      let checkpoint: LedgerCheckpoint | null = null;
      let at = 0;
      let width = 1 + (seed % 7);
      while (at < sim.log.length) {
        const part = sim.log.slice(at, at + width);
        checkpoint = foldLedgerFrom(checkpoint, part).checkpoint;
        // Through the rows the server stores, and back.
        const rows = checkpointRows(checkpoint);
        expect(rows.ok).toBe(true);
        if (!rows.ok) return;
        const back = checkpointFromRows(rows.rows);
        expect(back.ok).toBe(true);
        if (!back.ok) return;
        expect(back.checkpoint).toEqual(checkpoint);
        checkpoint = back.checkpoint;
        at += part.length;
        width = 1 + ((width * 3 + seed) % 9);
      }
      expect(checkpoint).toEqual(whole.checkpoint);
      expect(stateOfCheckpoint(checkpoint).items).toEqual(whole.state.items);
      expect(stateOfCheckpoint(checkpoint).workstreams).toEqual(whole.state.workstreams);
      expect(stateOfCheckpoint(checkpoint).disputes).toEqual(whole.state.disputes);
    }
  }, 60_000);

  it("is not vacuous: the seeded logs reach races, disputes, supersede chains, branches, held goals, and held reason changes", () => {
    const seen = { disputes: 0, contested: 0, chain: 0, branches: 0, goals: 0, amends: 0, stale: 0, merged: 0, refused: 0, unsupported: 0, noop: 0, approved: 0, human: 0 };
    for (let seed = 1; seed <= 24; seed += 1) {
      const state = foldLedger(randomLedger(seed, 22).log);
      if (state.disputes.length) seen.disputes += 1;
      if (state.disputes.some((dispute) => dispute.cause === "contested")) seen.contested += 1;
      if (state.items.some((item) => item.supersedes && state.items.find((other) => other.id === item.supersedes)?.supersedes)) seen.chain += 1;
      if (state.workstreams.length > 1) seen.branches += 1;
      if (state.workstreams.some((ws) => ws.goals.length > 1)) seen.goals += 1;
      if (state.disputes.some((dispute) => dispute.claims.some((claim) => claim.kind === "amend"))) seen.amends += 1;
      if (state.workstreams.some((ws) => ws.stale.tasks.length)) seen.stale += 1;
      if (state.items.some((item) => item.status === "approved")) seen.approved += 1;
      if (state.items.some((item) => item.origin === "human")) seen.human += 1;
      const statuses = new Set(state.outcomes.map((record) => record.outcome.status));
      if (statuses.has("merged")) seen.merged += 1;
      if (statuses.has("refused")) seen.refused += 1;
      if (statuses.has("unsupported")) seen.unsupported += 1;
      if (statuses.has("noop")) seen.noop += 1;
    }
    for (const [what, count] of Object.entries(seen)) expect(count, what).toBeGreaterThan(0);
  });

  it("does not change the checkpoint it continues from, and a checkpoint is plain JSON", () => {
    const sim = randomLedger(7, 20);
    const checkpoint = foldLedgerFrom(null, sim.log.slice(0, 25)).checkpoint;
    const frozen = JSON.stringify(checkpoint);
    foldLedgerFrom(checkpoint, sim.log.slice(25));
    foldLedgerFrom(checkpoint, sim.log.slice(25));
    expect(JSON.stringify(checkpoint)).toBe(frozen);
    expect(JSON.parse(frozen)).toEqual(checkpoint);
    expect(checkpoint.foldVersion).toBe(LEDGER_FOLD_VERSION);
  });

  it("refuses a checkpoint of another fold version rather than continue from a guess", () => {
    const checkpoint = foldLedgerFrom(null, namedLogs()[0][1].log).checkpoint;
    expect(() => foldLedgerFrom({ ...checkpoint, foldVersion: LEDGER_FOLD_VERSION - 1 }, [])).toThrow(RangeError);
    expect(() => stateOfCheckpoint({ ...checkpoint, foldVersion: LEDGER_FOLD_VERSION + 1 })).toThrow(RangeError);
  });

  it("starts from nothing when there is no checkpoint, and an empty tail changes nothing", () => {
    const sim = randomLedger(3, 12);
    const whole = foldLedgerFrom(null, sim.log);
    const again = foldLedgerFrom(whole.checkpoint, []);
    expect(again.checkpoint).toEqual(whole.checkpoint);
    expect(again.state.outcomes).toEqual([]);
    const { outcomes: _a, ...restAgain } = again.state;
    const { outcomes: _b, ...restWhole } = whole.state;
    expect(restAgain).toEqual(restWhole);
    expect(foldLedgerFrom(null, []).state).toEqual(foldLedger([]));
  });
});

// ---- Rows ---------------------------------------------------------------------------------------

function ledgerOfSize(decisions: number, text = "A decision that is long enough to look like one in a real ledger."): LedgerLogEntry[] {
  const sim = new LedgerSim();
  for (let at = 0; at < decisions; at += 1) sim.accept([decisionAdd(`${text} ${at}`, "Because it was agreed.", ["capture-1", "capture-2"])]);
  return sim.log;
}

describe("a checkpoint as rows", () => {
  it("is a meta row and parts that each hold one block of 50 records, and is the same rows for the same checkpoint", () => {
    const sim = randomLedger(5, 40);
    const checkpoint = foldLedgerFrom(null, sim.log).checkpoint;
    const rows = checkpointRows(checkpoint);
    if (!rows.ok) throw new Error(rows.error);
    expect(rows.rows[rows.rows.length - 1].key).toBe("meta");
    expect(rows.rows.map((row) => row.key).filter((key) => key !== "meta")).toEqual(
      [...rows.rows.map((row) => row.key).filter((key) => key !== "meta")].sort()
    );
    const again = checkpointRows(foldLedgerFrom(null, sim.log).checkpoint);
    expect(again).toEqual(rows);
    // Every part is JSON a person could read back.
    for (const row of rows.rows) expect(() => JSON.parse(row.payload)).not.toThrow();
    expect(checkpointSummary(rows.rows[rows.rows.length - 1].payload)).toEqual({
      foldVersion: LEDGER_FOLD_VERSION, opSeq: checkpoint.opSeq, parts: rows.rows.length - 1, bytes: rows.bytes,
    });
  });

  it("puts a record in the same part every time, so a change to one item rewrites that part and `meta`", () => {
    const log = ledgerOfSize(LEDGER_CHECKPOINT_RECORDS_PER_PART * 2 + 10);
    const before = checkpointRows(foldLedgerFrom(null, log).checkpoint);
    if (!before.ok) throw new Error(before.error);
    expect(before.rows.map((row) => row.key)).toEqual(["d:0", "d:1", "d:2", "meta"]);
    const sim = new LedgerSim();
    sim.log = [...log];
    sim.head = 1;
    // Retiring d-60 changes its record, which lives in d:1, and nothing else but `meta`.
    sim.accept([decisionRetire("d-60")], { base: 0 });
    const after = checkpointRows(foldLedgerFrom(null, sim.log).checkpoint);
    if (!after.ok) throw new Error(after.error);
    const changed = after.rows.filter((row) => before.rows.find((old) => old.key === row.key)?.payload !== row.payload).map((row) => row.key);
    expect(changed).toEqual(["d:1", "meta"]);
  });

  it("reads back to the checkpoint it came from, from rows in any order", () => {
    const checkpoint = foldLedgerFrom(null, randomLedger(11, 40).log).checkpoint;
    const rows = checkpointRows(checkpoint);
    if (!rows.ok) throw new Error(rows.error);
    const shuffled = [...rows.rows].reverse();
    const back = checkpointFromRows(shuffled);
    expect(back).toEqual({ ok: true, checkpoint });
  });

  it("holds what the cache rows leave out: the claims on an item, and tasks that were dropped", () => {
    const sim = new LedgerSim();
    sim.accept([decisionAdd("Ship under GPL"), { type: "task.upsert", text: "Fix rounding", status: "open" }]);
    sim.accept([decisionSupersede("d-1", "Use MIT"), { type: "task.drop", id: "t-1" }]);
    const { checkpoint, state } = foldLedgerFrom(null, sim.log);
    expect(checkpoint.items[0].claims).toHaveLength(1);
    expect(checkpoint.tasks).toMatchObject([{ id: "t-1", state: "dropped" }]);
    expect(state.workstreams[0].tasks).toEqual([]);
  });

  it("is refused by name, before any write, when a part or the whole is too big", () => {
    const text = (n: number) => "x".repeat(n);
    // One part over its size: 50 items of 280-character text and reason, with eight 280-character sources each.
    const sim = new LedgerSim();
    for (let at = 0; at < LEDGER_CHECKPOINT_RECORDS_PER_PART; at += 1) {
      sim.accept([decisionAdd(`${at}:${text(270)}`, text(280), Array.from({ length: 8 }, (_, ref) => `${ref}:${text(270)}`))]);
    }
    const big = checkpointRows(foldLedgerFrom(null, sim.log).checkpoint);
    // 50 records of about 3.5 KB are 180 KB: inside a part. The bound is for a record that cannot fit.
    expect(big.ok).toBe(true);
    const checkpoint = foldLedgerFrom(null, sim.log).checkpoint;
    const swollen: LedgerCheckpoint = { ...checkpoint, items: checkpoint.items.map((item, at) => (at === 0 ? { ...item, text: text(LEDGER_CHECKPOINT_PART_BYTES) } : item)) };
    const partTooBig = checkpointRows(swollen);
    expect(partTooBig).toMatchObject({ ok: false });
    if (!partTooBig.ok) expect(partTooBig.error).toContain(`checkpoint part d:0 is`);

    // Many parts, each inside its size, past the total.
    const many: LedgerCheckpoint = {
      ...checkpoint,
      items: [],
      workstreams: Array.from({ length: 12 }, (_, at) => ({
        branch: `feat/${at}`, goals: [], goalLog: [], goalTexts: [], nextActions: [], evidence: [], staleEvidence: [{ command: text(550_000), exitCode: 0, tree: "a".repeat(40), capturedBy: "agent" as const, capturedAt: at, seq: at, revision: 1 }],
        repo: null, lastSeq: 1, lastRevision: 1, lastSealAt: null,
      })),
    };
    const overall = checkpointRows(many);
    expect(overall).toMatchObject({ ok: false });
    if (!overall.ok) expect(overall.error).toContain(`over the ${LEDGER_CHECKPOINT_MAX_BYTES}`);
    expect(LEDGER_CHECKPOINT_PART_BYTES).toBeLessThan(1024 * 1024);
    expect(LEDGER_CHECKPOINT_MAX_BYTES).toBeLessThan(16 * 1024 * 1024 / 2);
  });

  it("counts bytes, not characters, so text that is wider than ASCII cannot slip past a document", () => {
    const wide = "界".repeat(250_000); // 250,000 characters, 750,000 bytes
    const checkpoint = foldLedgerFrom(null, ledgerOfSize(1)).checkpoint;
    const swollen: LedgerCheckpoint = { ...checkpoint, items: checkpoint.items.map((item) => ({ ...item, text: wide })) };
    expect(JSON.stringify(swollen.items).length).toBeLessThan(LEDGER_CHECKPOINT_PART_BYTES);
    expect(checkpointRows(swollen)).toMatchObject({ ok: false });
  });

  it("refuses more parts than it keeps", () => {
    const checkpoint = foldLedgerFrom(null, ledgerOfSize(1)).checkpoint;
    // One task in each block of IDs, so each takes a part of its own.
    const tasks = Array.from({ length: LEDGER_CHECKPOINT_MAX_PARTS + 1 }, (_, at) => ({
      id: `t-${at * LEDGER_CHECKPOINT_RECORDS_PER_PART + 1}`, text: "Task", status: "open" as const, seq: 1, branch: "main", state: "active" as const, revision: 1,
    }));
    const result = checkpointRows({ ...checkpoint, items: [], tasks });
    expect(result).toMatchObject({ ok: false });
    if (!result.ok) expect(result.error).toContain(`over the ${LEDGER_CHECKPOINT_MAX_PARTS}`);
  });

  it("never runs out of parts because a project has many branches, and reads back what it wrote", () => {
    const checkpoint = foldLedgerFrom(null, ledgerOfSize(1)).checkpoint;
    for (const count of [LEDGER_CHECKPOINT_BRANCH_PARTS, LEDGER_CHECKPOINT_BRANCH_PARTS + 1, 2_000]) {
      const workstreams = Array.from({ length: count }, (_, at) => ({
        branch: `feat/${String(at).padStart(5, "0")}`, goals: [], goalLog: [], goalTexts: [], nextActions: [], evidence: [], staleEvidence: [], repo: null, lastSeq: 1, lastRevision: 1, lastSealAt: null,
      }));
      const written = checkpointRows({ ...checkpoint, workstreams });
      if (!written.ok) throw new Error(written.error);
      expect(written.rows.filter((row) => row.key.startsWith("w:")).length).toBeLessThanOrEqual(LEDGER_CHECKPOINT_BRANCH_PARTS);
      expect(checkpointFromRows(written.rows)).toEqual({ ok: true, checkpoint: { ...checkpoint, workstreams } });
    }
  });
});

describe("rows that are not a whole checkpoint are not used", () => {
  const good = () => {
    const rows = checkpointRows(foldLedgerFrom(null, randomLedger(2, 30).log).checkpoint);
    if (!rows.ok) throw new Error(rows.error);
    return rows.rows;
  };
  const bad = (rows: CheckpointRow[]) => {
    const result = checkpointFromRows(rows);
    expect(result.ok).toBe(false);
    return result.ok ? "" : result.error;
  };
  const withMeta = (rows: CheckpointRow[], change: (meta: Record<string, unknown>) => void) =>
    rows.map((row) => {
      if (row.key !== "meta") return row;
      const meta = JSON.parse(row.payload);
      change(meta);
      return { key: "meta", payload: JSON.stringify(meta) };
    });

  it("without meta, with a part missing, with a part that was not promised", () => {
    const rows = good();
    expect(bad(rows.filter((row) => row.key !== "meta"))).toContain("no checkpoint");
    expect(bad(rows.filter((row) => row.key !== "d:0"))).toContain("parts");
    expect(bad([...rows, { key: "d:9", payload: "[]" }])).toContain("parts");
  });

  it("with a part that was edited, damaged, or is not a part this code knows", () => {
    const rows = good();
    const at = rows.findIndex((row) => row.key === "d:0");
    expect(bad(rows.map((row, index) => (index === at ? { key: row.key, payload: `${row.payload} ` } : row)))).toContain("not the size");
    expect(bad(rows.map((row, index) => (index === at ? { key: row.key, payload: "x".repeat(row.payload.length) } : row)))).toContain("not readable");
    const promised = withMeta(rows, (meta) => {
      meta.parts = (meta.parts as Array<{ key: string; bytes: number }>).map((part) => (part.key === "d:0" ? { key: "q:0", bytes: part.bytes } : part));
    }).map((row) => (row.key === "d:0" ? { key: "q:0", payload: row.payload } : row));
    expect(bad(promised)).toContain("not a part this code knows");
  });

  it("with a record that is not shaped like one, or is in twice", () => {
    const rows = good();
    const at = rows.findIndex((row) => row.key === "d:0");
    const records = JSON.parse(rows[at].payload) as Array<Record<string, unknown>>;
    const edited = (change: (list: Array<Record<string, unknown>>) => unknown[]) => {
      const payload = JSON.stringify(change(structuredClone(records)));
      const meta = withMeta(rows, (m) => {
        m.parts = (m.parts as Array<{ key: string; bytes: number }>).map((part) => (part.key === "d:0" ? { key: "d:0", bytes: new TextEncoder().encode(payload).length } : part));
      });
      return meta.map((row, index) => (index === at ? { key: "d:0", payload } : row));
    };
    expect(bad(edited((list) => list.map((record) => ({ ...record, claims: "none" }))))).toContain("no claims list");
    expect(bad(edited((list) => [...list, list[0]]))).toContain("in the checkpoint twice");
    expect(bad(edited(() => ["nope"]))).toContain("not an object");
  });

  it("with a layout or meta this code does not read", () => {
    const rows = good();
    expect(bad(withMeta(rows, (meta) => { meta.format = 99; }))).toContain("layout");
    expect(bad(withMeta(rows, (meta) => { delete meta.counters; }))).toContain("meta row");
    expect(bad(withMeta(rows, (meta) => { meta.counters = { d: 1 }; }))).toContain("counters");
    expect(bad(withMeta(rows, (meta) => { meta.callRefs = []; }))).toContain("meta row");
    expect(bad([{ key: "meta", payload: "{not json" }])).toContain("layout");
  });
});

describe("the state a checkpoint stands for", () => {
  it("is the whole fold's state, without outcomes, for any cut", () => {
    const sim = randomLedger(9, 25);
    const whole = foldLedger(sim.log);
    const state: LedgerState = stateOfCheckpoint(foldLedgerFrom(null, sim.log).checkpoint);
    expect(state.outcomes).toEqual([]);
    expect({ ...state, outcomes: whole.outcomes }).toEqual(whole);
    expect(stateOfCheckpoint(null)).toEqual(foldLedger([]));
  });
});
