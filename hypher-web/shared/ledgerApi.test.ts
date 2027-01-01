/**
 * The hosted face of the ledger as pure code (M2 slice 5): what a `record_ops` request may say, how its
 * answer reads, and how the read route pages. The same code run through the routes is in
 * src/app/api/mcp/route.ledger.test.ts.
 */
import { describe, expect, it } from "vitest";
import {
  actorFor,
  askAboutDispute,
  buildLedgerRead,
  describeResults,
  ledgerEventSummary,
  ledgerNotOnMessage,
  ledgerReadText,
  LEDGER_READ_HINT,
  readLedgerQuery,
  readRecordOpsPayload,
  readRecordOpsRequest,
  recordOpsText,
  type LedgerReadQuery,
} from "./ledgerApi";
import { outcomeRow } from "./ledgerStore";
import { constraintAdd, decisionAdd, decisionRetire, LedgerSim, seal } from "./ledgerTestKit";
import { stockReason } from "./rejectedIdeas";

const repo = { repository: "acme/app", branch: "main", commit: "abc123", dirty: false };
const query = (over: Partial<LedgerReadQuery> = {}): LedgerReadQuery => ({ section: "all", includeRetired: false, ...over });
const meta = { revision: 5, now: 10 * 60_000, branchSave: { agent: "codex", at: 6 * 60_000 }, fallbackBranch: "main" };

describe("readRecordOpsRequest", () => {
  const good = { source: " claude-code ", baseRevision: 3, repo, ops: [{ type: "seal", nextAction: "Go" }] };

  it("splits a request into the project, the writing agent, and the call", () => {
    const read = readRecordOpsRequest({ ...good, projectId: " p1 ", idempotencyKey: "k-1" });
    expect(read).toEqual({
      ok: true,
      value: { projectId: "p1", source: "claude-code", call: { baseRevision: 3, idempotencyKey: "k-1", repo, ops: good.ops } },
    });
    // The call's own checks (revision, repo, every op) are the ledger's, in the same transaction as the append.
    expect(readRecordOpsRequest({ source: "codex", baseRevision: "x", repo: 1, ops: 2 })).toMatchObject({ ok: true });
  });

  it("refuses a writer that names an origin, a status, or an approval, and says why", () => {
    for (const key of ["origin", "status", "approved", "approvedBy", "approval", "human", "standing", "verifiedCaptureRef"]) {
      const read = readRecordOpsRequest({ ...good, [key]: "human" });
      expect(read, key).toEqual({
        ok: false,
        error: `${key} is not allowed. A writer never sets origin, status, or approval; Hypher decides them. To approve a decision, cite a capture the user pinned as a decision in a decision.approve op.`,
      });
    }
  });

  it("refuses an unknown field, a missing or long source, and a non-object", () => {
    expect(readRecordOpsRequest({ ...good, extra: 1 })).toEqual({ ok: false, error: "extra is not allowed" });
    // Who wrote it is the server's to log (from `source` and the user agent), not a field to send.
    expect(readRecordOpsRequest({ ...good, actor: { agent: "someone else" } })).toEqual({ ok: false, error: "actor is not allowed" });
    expect(readRecordOpsRequest({ ...good, source: "  " })).toMatchObject({ ok: false, error: expect.stringContaining("source is required") });
    expect(readRecordOpsRequest({ ...good, source: "x".repeat(121) })).toMatchObject({ ok: false });
    expect(readRecordOpsRequest({ ...good, source: "a\nb" })).toMatchObject({ ok: false });
    expect(readRecordOpsRequest({ ...good, projectId: 4 })).toMatchObject({ ok: false });
    expect(readRecordOpsRequest([])).toMatchObject({ ok: false });
    expect(readRecordOpsRequest(null)).toMatchObject({ ok: false });
  });
});

describe("readRecordOpsPayload (the /api/agent/events shape)", () => {
  const recordOps = { baseRevision: 1, repo, ops: [] };

  it("is null for anything that is not a recordOps payload, so every other event is as it was", () => {
    expect(readRecordOpsPayload({ source: "codex", kind: "build_log", title: "t", body: "b" })).toBeNull();
    expect(readRecordOpsPayload({ source: "codex", proposal: {} })).toBeNull();
    expect(readRecordOpsPayload("text")).toBeNull();
    expect(readRecordOpsPayload(null)).toBeNull();
  });

  it("nests the call so the event's own repo string cannot collide with the call's repo", () => {
    expect(readRecordOpsPayload({ source: "codex", projectId: "p1", recordOps })).toEqual({ ok: true, request: { ...recordOps, source: "codex", projectId: "p1" } });
    // The envelope wins over a source smuggled into the call.
    expect(readRecordOpsPayload({ source: "codex", recordOps: { ...recordOps, source: "cursor" } })).toEqual({ ok: true, request: { ...recordOps, source: "codex" } });
  });

  it("refuses to mix it with another command or with event fields", () => {
    expect(readRecordOpsPayload({ source: "codex", recordOps, proposal: {} })).toEqual({ ok: false, error: "Send recordOps alone: proposal is a different command." });
    expect(readRecordOpsPayload({ source: "codex", recordOps, resume: {} })).toMatchObject({ ok: false });
    expect(readRecordOpsPayload({ source: "codex", recordOps, kind: "handoff" })).toEqual({ ok: false, error: "kind is not allowed with recordOps" });
    expect(readRecordOpsPayload({ source: "codex", recordOps: [] })).toMatchObject({ ok: false });
  });
});

describe("actorFor", () => {
  it("records the agent, and the client and version the user agent names", () => {
    expect(actorFor("codex", "hypher-cli/0.1.8")).toEqual({ agent: "codex", client: "hypher-cli", clientVersion: "0.1.8" });
    expect(actorFor("codex", "claude-code/2.1.302 (cli)")).toEqual({ agent: "codex", client: "claude-code", clientVersion: "2.1.302" });
    expect(actorFor("codex", "Mozilla/5.0 (X11)")).toEqual({ agent: "codex", client: "Mozilla", clientVersion: "5.0" });
    expect(actorFor("codex", "")).toEqual({ agent: "codex" });
    expect(actorFor("codex")).toEqual({ agent: "codex" });
    expect(actorFor("codex", "!!!")).toEqual({ agent: "codex" });
  });
});

describe("the answer to a record_ops call", () => {
  it("describes every op in order, counts them, and puts the question for the user on a dispute", () => {
    const ops = [{ type: "decision.add" }, { type: "decision.add" }, { type: "decision.retire" }, { type: "constraint.retire" }, { type: "idea.defer" }, { type: "task.upsert" }];
    const outcomes = [
      { status: "applied", id: "d-4" },
      { status: "merged", id: "d-2", note: "same text" },
      { status: "refused", reason: "d-9 does not exist" },
      { status: "disputed", subject: "c-1" },
      { status: "unsupported" },
      { status: "noop", note: "already open" },
    ];
    const disputes = new Map([["c-1", { cause: "precedence", claims: [{ kind: "retire", origin: "agent", reason: "Not needed", by: "codex" }] }]]);
    const described = describeResults(ops, outcomes, disputes);
    expect(described.counts).toEqual({ applied: 1, merged: 1, noop: 1, disputed: 1, refused: 1, unsupported: 1 });
    expect(described.results.map((result) => [result.index, result.type, result.status])).toEqual([
      [0, "decision.add", "applied"],
      [1, "decision.add", "merged"],
      [2, "decision.retire", "refused"],
      [3, "constraint.retire", "disputed"],
      [4, "idea.defer", "unsupported"],
      [5, "task.upsert", "noop"],
    ]);
    expect(described.results[0]).toEqual({ index: 0, type: "decision.add", status: "applied", id: "d-4" });
    expect(described.results[3].ask).toBe(
      "c-1 stays in force. A change from a lower standing than its own was held: a retirement (Not needed). Ask the user whether it should stand, and do not act on the change until they say."
    );
    expect(described.ask).toEqual([described.results[3].ask]);

    const text = recordOpsText({ revision: 7, replay: false, projectName: "Hypher", branch: "main", ...described });
    expect(text.split("\n")).toEqual([
      "Recorded revision 7 for Hypher (branch main): 1 applied, 1 merged, 1 noop, 1 disputed, 1 refused, 1 unsupported.",
      "- ops[0] decision.add: applied d-4",
      "- ops[1] decision.add: merged into d-2 (same text)",
      "- ops[2] decision.retire: refused. d-9 does not exist",
      `- ops[3] constraint.retire: disputed on c-1. ${described.results[3].ask}`,
      '- ops[4] idea.defer: not applied. This server does not know the op type "idea.defer"; it is kept in the log.',
      "- ops[5] task.upsert: no change (already open)",
      "Use revision 7 as baseRevision for your next record_ops call.",
    ]);
  });

  it("says a retry added nothing, and names a missing result instead of inventing one", () => {
    const described = describeResults([{ type: "decision.add" }], []);
    expect(described.results[0]).toMatchObject({ status: "refused", reason: "no result was recorded for this op" });
    const text = recordOpsText({ revision: 3, replay: true, ...describeResults([{ type: "decision.add" }], [{ status: "applied", id: "d-2" }]) });
    expect(text.split("\n")[0]).toBe("This call was already recorded as revision 3; nothing was added.");
  });

  it("asks about a contested subject differently from a held change, and flattens agent text to one line", () => {
    expect(askAboutDispute("d-1", { cause: "contested", claims: [{ kind: "retire", origin: "agent", reason: "Dropped" }, { kind: "supersede", origin: "agent", reason: "r", itemId: "d-3", text: "Use <b>Redis</b>\nnow" }] }))
      .toBe('Claims on d-1 disagree: a retirement (Dropped); d-3 "Use ‹b›Redis‹/b› now". Ask the user which one stands, and do not act on d-1 until they say.');
    expect(askAboutDispute("d-1", null)).toContain("Ask the user about d-1 before acting on it");
  });

  it("keeps the Pulse writeback short and about the ops", () => {
    const described = describeResults(
      Array.from({ length: 25 }, () => ({ type: "decision.add" })),
      Array.from({ length: 25 }, (_, n) => ({ status: "applied", id: `d-${n + 2}` }))
    );
    const summary = ledgerEventSummary({ revision: 4, branch: "main", ...described });
    expect(summary.title).toBe("Ledger update, revision 4: 25 applied");
    expect(summary.body.split("\n")).toHaveLength(1 + 20 + 1);
    expect(summary.body.split("\n")[1]).toBe("decision.add: applied d-2");
    expect(summary.body).toContain("… 5 more ops");
  });

  it("says plainly that the ledger is not on, and that nothing changed", () => {
    expect(ledgerNotOnMessage("off", "record_ops")).toBe(
      "Nothing was recorded. This project's decision ledger is not on (mode off), and record_ops applies only when the handoff note says the ledger is on. Save with post_agent_event (a proposal), or `hypher seal`, as before."
    );
    expect(ledgerNotOnMessage("shadow", "record_ops")).toContain("In shadow the ledger follows saves made the other way");
    expect(ledgerNotOnMessage("shadow", "read_ledger")).toBe(
      "This project's decision ledger is not on (mode shadow), so there is no ledger to read. Resume with prepare_handoff and save with post_agent_event, or `hypher resume` and `hypher seal`, as before."
    );
  });
});

describe("readLedgerQuery", () => {
  it("reads a tool's arguments and a query string alike", () => {
    expect(readLedgerQuery({ repository: "acme/app", branch: "main" })).toEqual({ ok: true, value: { repository: "acme/app", branch: "main", section: "all", includeRetired: false } });
    expect(readLedgerQuery({ projectId: "p1", section: "items", kind: "decision", includeRetired: "true", cursor: "s:12", limit: "50" })).toEqual({
      ok: true,
      value: { projectId: "p1", section: "items", kind: "decision", includeRetired: true, cursor: "s:12", limit: 50 },
    });
    expect(readLedgerQuery({ section: "disputes", includeRetired: false, limit: 5 })).toMatchObject({ ok: true, value: { section: "disputes", includeRetired: false, limit: 5 } });
    expect(readLedgerQuery({ section: "", repository: "" })).toEqual({ ok: true, value: { section: "all", includeRetired: false } });
  });

  it("refuses what it cannot page: a stray key, a cursor for no list or for another list, a bad limit", () => {
    expect(readLedgerQuery({ repository: "a/b", extra: 1 })).toEqual({ ok: false, error: "extra is not allowed" });
    expect(readLedgerQuery({ cursor: "s:1" })).toMatchObject({ ok: false, error: expect.stringContaining("name the section") });
    expect(readLedgerQuery({ section: "items", cursor: "o:1" })).toEqual({ ok: false, error: "cursor is not one this server gave for items" });
    expect(readLedgerQuery({ section: "workstreams", cursor: "s:1" })).toEqual({ ok: false, error: "cursor is not one this server gave for workstreams" });
    expect(readLedgerQuery({ section: "items", cursor: "s:1; drop" })).toMatchObject({ ok: false });
    expect(readLedgerQuery({ section: "nope" })).toMatchObject({ ok: false, error: expect.stringContaining("section must be one of") });
    expect(readLedgerQuery({ kind: "task" })).toMatchObject({ ok: false });
    expect(readLedgerQuery({ includeRetired: "maybe" })).toMatchObject({ ok: false });
    expect(readLedgerQuery({ limit: 0 })).toMatchObject({ ok: false });
    expect(readLedgerQuery({ limit: 2.5 })).toMatchObject({ ok: false });
    expect(readLedgerQuery({ limit: "ten" })).toMatchObject({ ok: false });
    expect(readLedgerQuery({ branch: "a\nb" })).toMatchObject({ ok: false });
    expect(readLedgerQuery("items")).toMatchObject({ ok: false });
  });
});

describe("buildLedgerRead", () => {
  function sim() {
    const s = new LedgerSim();
    s.accept([constraintAdd("Keep it small"), ...Array.from({ length: 12 }, (_, n) => decisionAdd(`Decision ${n + 1}`))], { actor: { agent: "codex" } });
    s.accept([decisionRetire("d-2", "Not needed"), seal("Fix rounding", "Ship it"), { type: "task.upsert", text: "Cart totals", status: "done" }], { actor: { agent: "codex" } });
    s.accept([seal("Try the side idea", "Spike")], { branch: "feature/side", actor: { agent: "claude-code" } });
    return s;
  }

  it("gives the overview a note and the first page of each list, counts that match, and the caller's branch first", () => {
    const read = buildLedgerRead(sim().state(), meta, query({ branch: "feature/side" }));
    expect(read.revision).toBe(5);
    expect(read.branch).toBe("feature/side");
    expect(read.counts).toEqual({ decisions: 11, constraints: 1, retired: 1, disputes: 0, workstreams: 2 });
    expect(read.note).toContain("Ledger: on for this project.");
    expect(read.note).toContain("Next: Try the side idea.");
    expect(read.items).toMatchObject({ total: 12, returned: 12, next: null });
    expect(read.workstreams!.list.map((ws) => [ws.branch, ws.current])).toEqual([["feature/side", true], ["main", false]]);
    expect(read.disputes).toEqual({ total: 0, returned: 0, next: null, list: [] });
  });

  it("pages items newest first by cursor, and a page keeps its place when items arrive", () => {
    const s = sim();
    const first = buildLedgerRead(s.state(), meta, query({ section: "items", limit: 5 }));
    expect(first.note).toBeUndefined();
    expect(first.disputes).toBeUndefined();
    expect(first.items!.list.map((item) => item.id)).toEqual(["d-12", "d-11", "d-10", "d-9", "d-8"]);
    expect(first.items!.next).toMatch(/^s:\d+$/);
    s.accept([decisionAdd("Arrived meanwhile")]);
    const second = buildLedgerRead(s.state(), meta, query({ section: "items", limit: 5, cursor: first.items!.next! }));
    expect(second.items!.list.map((item) => item.id)).toEqual(["d-7", "d-6", "d-5", "d-4", "d-3"]);
    const ids: string[] = [...first.items!.list.map((item) => item.id), ...second.items!.list.map((item) => item.id)];
    let cursor = second.items!.next;
    while (cursor) {
      const page = buildLedgerRead(s.state(), meta, query({ section: "items", limit: 5, cursor }));
      ids.push(...page.items!.list.map((item) => item.id));
      cursor = page.items!.next;
    }
    expect(ids).toEqual(["d-12", "d-11", "d-10", "d-9", "d-8", "d-7", "d-6", "d-5", "d-4", "d-3", "d-1", "c-1"]);
  });

  it("leaves retired items out unless asked, filters by kind, and clamps the limit", () => {
    const s = sim().state();
    expect(buildLedgerRead(s, meta, query({ section: "items" })).items!.list.map((item) => item.id)).not.toContain("d-2");
    const withRetired = buildLedgerRead(s, meta, query({ section: "items", includeRetired: true })).items!;
    expect(withRetired.total).toBe(13);
    expect(withRetired.list.find((item) => item.id === "d-2")).toMatchObject({ status: "retired", retiredReason: "Not needed" });
    expect(buildLedgerRead(s, meta, query({ section: "items", kind: "constraint" })).items!.list.map((item) => item.id)).toEqual(["c-1"]);
    expect(buildLedgerRead(s, meta, query({ section: "items", limit: 5000 })).items!.returned).toBe(12);
    expect(buildLedgerRead(s, meta, query({ section: "workstreams", limit: 1 })).workstreams).toMatchObject({ total: 2, returned: 1, next: "o:1" });
  });

  it("says which retired items the user turned down, with the user's reason and never Hypher's own words for one", () => {
    const s = new LedgerSim();
    s.accept([decisionAdd("Refill with setInterval"), decisionAdd("Keep a sliding log"), decisionAdd("Use Redis")]);
    s.accept([decisionRetire("d-1", "Leaks a timer per key"), decisionRetire("d-2", stockReason("The builder said no"))], { origin: "human" });
    s.accept([decisionRetire("d-3", "Not needed")]);
    const read = buildLedgerRead(s.state(), meta, query({ section: "items", includeRetired: true }));
    expect(read.items!.list.map((item) => [item.id, item.rejected])).toEqual([
      ["d-3", undefined],
      ["d-2", {}],
      ["d-1", { reason: "Leaks a timer per key" }],
    ]);
    expect(ledgerReadText(read).split("\n")).toEqual(expect.arrayContaining([
      "- d-3 [retired] Use Redis, because Because it was agreed.",
      "- d-2 [rejected or retired by the user] Keep a sliding log (no reason given)",
      "- d-1 [rejected or retired by the user] Refill with setInterval, because Leaks a timer per key",
    ]));
  });

  it("carries what a reader needs to act on an item: its origin, sources, replacements, and disputes", () => {
    const s = new LedgerSim();
    s.accept([decisionAdd("Use Postgres", "Team knows it", ["objects:1"]), decisionAdd("Use Redis")], { actor: { agent: "codex" } });
    s.accept([{ type: "decision.supersede", id: "d-1", text: "Use SQLite", reason: "Single file" }], { actor: { agent: "codex" } });
    s.accept([{ type: "decision.supersede", id: "d-1", text: "Use S3", reason: "Cheap" }], { base: 1, actor: { agent: "claude-code" } });
    const read = buildLedgerRead(s.state(), meta, query({ section: "items", includeRetired: true }));
    const byId = Object.fromEntries(read.items!.list.map((item) => [item.id, item]));
    expect(byId["d-1"]).toMatchObject({ status: "retired", sourceRefs: ["objects:1"], origin: "agent" });
    expect(byId["d-3"]).toMatchObject({ status: "disputed", supersedes: "d-1", disputedWith: ["d-4"] });
    expect(buildLedgerRead(s.state(), meta, query({ section: "disputes" })).disputes!.list.map((dispute) => dispute.subject)).toEqual(["d-1"]);
  });

  it("writes the text of the answer for a client that forwards only text", () => {
    const s = sim();
    const overview = ledgerReadText(buildLedgerRead(s.state(), meta, query()));
    expect(overview).toContain("<hypher-memory>");
    expect(overview).toContain("Structured answer: items: 12 of 12; disputes: 0 of 0; workstreams: 2 of 2.");
    const page = ledgerReadText(buildLedgerRead(s.state(), meta, query({ section: "items", limit: 2 })));
    expect(page).not.toContain("<hypher-memory>");
    expect(page).toContain("Structured answer: items: 2 of 12 (more: section items, cursor s:");
    expect(page).toContain("- d-12 [reported] Decision 12, because Because it was agreed.");
    const ws = ledgerReadText(buildLedgerRead(s.state(), meta, query({ section: "workstreams", branch: "main" })));
    expect(ws).toContain("- main (the branch asked about): goal Ship it; next Fix rounding; 1 tasks, 0 blockers");
  });

  it("names the read route in the 'N more' lines of the note", () => {
    const s = new LedgerSim();
    s.accept(Array.from({ length: 30 }, (_, n) => decisionAdd(`Decision ${n}: ${"long words ".repeat(20).trim()}`, "Because ".repeat(30).trim())));
    const note = buildLedgerRead(s.state(), meta, query()).note!;
    expect(note.length).toBeLessThanOrEqual(9_000);
    expect(note).toMatch(/\d+ more active decisions \(d-\d+, d-\d+, d-\d+, d-\d+, d-\d+, …\): read them all with the read_ledger tool/);
    expect(note).toContain(LEDGER_READ_HINT);
  });

  it("rows keep the shape the stored cache has, so a read of the cache and a read of the state agree", () => {
    const s = sim();
    const state = s.state();
    const stored = state.items.map((item) => outcomeRow({ status: "applied", id: item.id }).id);
    expect(buildLedgerRead(state, meta, query({ section: "items", includeRetired: true, limit: 100 })).items!.list.map((item) => item.id).sort()).toEqual([...stored].sort());
  });
});
