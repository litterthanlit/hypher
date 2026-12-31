/**
 * Section F row 13, slice 4b: modes `off` and `shadow` are as they were. One sequence of v1 calls (the
 * saves, retries, refusals, stale and blind saves, resumes, receipts, and acknowledgements the existing
 * tests cover one by one) runs in a project with no ledger row, one set to `off`, and one set to
 * `shadow`. Every answer and every row of the v1 tables is compared with
 * `shared/fixtures/v1-modes.golden.json`, which was recorded from the code of slice 4a, before slice 4b
 * changed anything. A change to what a save, a resume, or an acknowledgement answers or writes in these
 * modes shows up here as a difference from that file.
 *
 * To record the file again (only after deciding on purpose that those answers should change):
 * `UPDATE_GOLDEN=1 npx vitest run convex/ledgerModeParity.test.ts` from hypher-web.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { canonicalJson, sha256Hex, type HandoffProposalV1 } from "../shared/structuredHandoff";
import { proposal, repoAt, world, type World } from "../shared/ledgerWorld";

const GOLDEN = join(process.cwd(), "shared/fixtures/v1-modes.golden.json");
const TREE = "a".repeat(40);
const V1_TABLES = ["handoffs", "agentEvents", "handoffDeliveries"] as const;
const LEDGER_TABLES = ["projectLedger", "handoffOps", "ledgerItems", "workstreams", "ledgerDisputes", "ledgerCheckpoints", "ledgerShadowChecks"] as const;

type Answer = [label: string, answer: unknown];

/** The calls, in an order that touches every v1 path. Returns each answer with what it was. */
async function sequence(w: World): Promise<Answer[]> {
  const pinned = await w.fake.seed("objects", { userId: "u1", kind: "note", createdAt: 1, modifiedAt: 1, projectId: w.projectId, content: "Ship behind a flag", pinnedAsDecision: true });
  const loose = await w.fake.seed("objects", { userId: "u1", kind: "note", createdAt: 1, modifiedAt: 1, projectId: w.projectId });
  const out: Answer[] = [];
  const step = async (label: string, run: Promise<unknown>) => {
    const answer = await run;
    out.push([label, answer]);
    return answer as Record<string, any>;
  };

  await step("resume with nothing saved", w.resume({ destination: "codex", now: 2000 }));

  const first = proposal({
    constraints: ["No new payment provider"],
    evidence: [{ command: "npm test", exitCode: 1, tree: TREE, capturedBy: "agent", capturedAt: 90 }],
  });
  await step("save 1", w.save(first, { base: 0, key: "k-1", now: 2001 }));
  await step("save 1 again: an identical retry", w.save(first, { base: 0, key: "k-1", now: 2002 }));
  await step("save 1's key with another body", w.save({ ...first, goal: "A different goal" }, { base: 0, key: "k-1", now: 2003 }));
  const read = await step("resume, claude-code", w.resume({ destination: "claude-code", now: 2004 }));
  await step("acknowledge the wrong revision", w.acknowledge(read.receiptId, 9));
  await step("acknowledge", w.acknowledge(read.receiptId, 1));
  await step("acknowledge again", w.acknowledge(read.receiptId, 1));

  const second = proposal({
    constraints: ["No new payment provider", "Keep the CLI offline"],
    decisions: [
      { decision: "Require accounts", reason: "Claude changed the plan", status: "reported", sourceRefs: ["claude-session"], supersedes: "Keep guest checkout" },
      { decision: "Ship behind a flag", reason: "The owner approved it", status: "approved", sourceRefs: ["owner-note"] },
    ],
    completed: ["Cart totals"],
    unverified: ["Account flow remains unimplemented"],
    nextAction: "Build the account flow",
    sources: [{ ref: "claude-session", kind: "agent_report" }, { ref: "owner-note", kind: "capture", sourceId: pinned }],
  });
  await step("save 2: a supersession and an approval", w.save(second, { source: "claude-code", base: 1, key: "k-2", now: 2005 }));
  await step("a stale save by codex", w.save({ ...second, nextAction: "Codex move" }, { base: 1, key: "k-3", now: 2006 }));
  await step("a blind save by an agent that never resumed", w.save(proposal({ nextAction: "Blind save" }), { source: "cursor", now: 2007 }));
  await step("a zero-argument save on an old receipt", w.save({ ...second, nextAction: "Claude move" }, { source: "claude-code", now: 2008 }));
  const reread = await step("resume, claude-code again", w.resume({ destination: "claude-code", now: 2009 }));
  await step("acknowledge the second read", w.acknowledge(reread.receiptId, 2));
  await step("a zero-argument save", w.save({ ...second, nextAction: "Open the PR" }, { source: "claude-code", now: 2010 }));
  await step("a zero-argument save, retried", w.save({ ...second, nextAction: "Open the PR" }, { source: "claude-code", now: 2011 }));

  const dropping = { ...second, decisions: [second.decisions[0]] };
  await step("a decision that disappears", w.save(dropping, { base: 3, key: "k-4", now: 2012 }));
  const unpinned = proposal({
    ...second,
    decisions: [...second.decisions, { decision: "Use the new gateway", reason: "Approved", status: "approved", sourceRefs: ["loose"] }],
    sources: [...second.sources, { ref: "loose", kind: "capture", sourceId: loose }],
  });
  await step("an approval without a pinned capture", w.save(unpinned, { base: 3, key: "k-5", now: 2013 }));
  await step("a capture source from nowhere", w.save({ ...second, sources: [...second.sources, { ref: "ghost", kind: "capture", sourceId: "objects:999" }] }, { base: 3, key: "k-6", now: 2014 }));
  await step("a wrong repository", w.save(proposal({ ...second, repo: { ...repoAt(), repository: "someone/else" } }), { base: 3, key: "k-7", now: 2015 }));

  await step("a failed delivery report", w.resume({ destination: "claude-code", result: "failed", reason: "Could not read it", now: 2016 }));
  await step("a resume from another branch", w.resume({ destination: "codex", currentRepo: repoAt("feature/x", "def456"), now: 2017 }));
  await step("a resume with a different commit", w.resume({ destination: "codex", currentRepo: { ...repoAt(), commit: "zzz999", dirty: true }, now: 2018 }));

  const onBranch = proposal({
    ...second,
    goal: "Ship the account flow",
    nextAction: "Review the flag",
    repo: repoAt("feature/x", "def456"),
    evidence: [{ command: "npm run lint", exitCode: 0, tree: TREE, capturedBy: "agent", capturedAt: 120 }],
  });
  await step("a save from another branch", w.save(onBranch, { base: 3, key: "k-8", now: 2019 }));
  await step("a second save from that branch", w.save({ ...onBranch, nextAction: "Merge it" }, { source: "claude-code", base: 4, key: "k-9", now: 2020 }));
  await step("resume, codex", w.resume({ destination: "codex", currentRepo: repoAt("feature/x", "def456"), now: 2021 }));
  return out;
}

/** Ids by the order they first appear, and no creation times: two worlds that wrote the same documents compare equal. */
function normalize(value: unknown): unknown {
  const seen = new Map<string, string>();
  const perTable = new Map<string, number>();
  const rename = (id: string) => {
    let name = seen.get(id);
    if (!name) {
      const table = id.slice(0, id.indexOf(":"));
      const next = (perTable.get(table) ?? 0) + 1;
      perTable.set(table, next);
      name = `${table}#${next}`;
      seen.set(id, name);
    }
    return name;
  };
  const walk = (item: unknown): unknown => {
    // Ids also sit inside text (a request fingerprint holds the capture's id).
    // A default idempotency key hashes the request, so it carries those ids with it.
    if (typeof item === "string") return item.replace(/auto-[0-9a-f]{48}/g, "auto-#").replace(/\b[a-zA-Z]+:\d+\b/g, rename);
    if (Array.isArray(item)) return item.map(walk);
    if (item && typeof item === "object") {
      return Object.fromEntries(Object.entries(item as Record<string, unknown>).filter(([key]) => key !== "_creationTime").map(([key, entry]) => [key, walk(entry)]));
    }
    return item;
  };
  return walk(value);
}

async function record(setup: "none" | "off" | "shadow") {
  const w = await world();
  if (setup !== "none") await w.setMode(setup);
  const answers = await sequence(w);
  const ran = await w.drain();
  const dump = w.fake.dump();
  const ledger = Object.fromEntries(
    LEDGER_TABLES.map((table) => [table, { rows: (dump[table] ?? []).length, hash: sha256Hex(canonicalJson(normalize(dump[table] ?? []))).slice(0, 16) }])
  );
  return {
    answers,
    v1: Object.fromEntries(V1_TABLES.map((table) => [table, dump[table] ?? []])),
    scheduled: ran.map((item) => item.name),
    checks: w.checks().map((check) => [check.revision, check.result]),
    ledgerRevision: w.ledgerRow()?.revision ?? null,
    ledger,
  };
}

// The follow-up reads the clock when it runs, so the recording needs a fixed one.
beforeEach(() => {
  vi.useFakeTimers({ now: 5_000_000, toFake: ["Date"] });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("modes off and shadow are as they were (section F row 13)", () => {
  it("a project with no ledger row, one set to off, and one set to shadow answer and store the same v1 rows", async () => {
    const none = await record("none");
    const off = await record("off");
    const shadow = await record("shadow");
    expect(none.answers.length).toBeGreaterThan(25);
    expect(normalize(off.answers)).toEqual(normalize(none.answers));
    expect(normalize(shadow.answers)).toEqual(normalize(none.answers));
    expect(normalize(off.v1)).toEqual(normalize(none.v1));
    expect(normalize(shadow.v1)).toEqual(normalize(none.v1));
    // Off writes no ledger row, schedules nothing, and shadow follows every accepted save.
    expect(none.scheduled).toEqual([]);
    expect(off.scheduled).toEqual([]);
    expect(shadow.scheduled.length).toBeGreaterThan(0);
    const accepted = none.answers.filter(([, answer]) => (answer as { code?: string }).code === "saved").length;
    expect(shadow.ledgerRevision).toBe(accepted);
    expect(shadow.checks.map(([, result]) => result)).toEqual(Array(accepted).fill("clean"));
    for (const table of ["handoffOps", "ledgerItems", "workstreams", "ledgerCheckpoints", "ledgerShadowChecks"] as const) {
      expect(none.ledger[table].rows).toBe(0);
      expect(off.ledger[table].rows).toBe(0);
    }
  });

  it("answers and stores exactly what the recording of slice 4a does, in a project with no row and in shadow", async () => {
    const recorded = { none: await record("none"), shadow: await record("shadow") };
    if (process.env.UPDATE_GOLDEN) {
      writeFileSync(GOLDEN, `${JSON.stringify(recorded, null, 1)}\n`);
      return;
    }
    const golden = JSON.parse(readFileSync(GOLDEN, "utf8"));
    expect(recorded.none).toEqual(golden.none);
    expect(recorded.shadow).toEqual(golden.shadow);
  });
});
