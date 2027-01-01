/**
 * A project that has saved nothing yet, while new projects start on the decision ledger: its first resume,
 * read, and save work like every later one, and nothing the person wrote on the web first is lost. Through the
 * real handlers on the in-memory Convex. The setting unset, and a project set to off or shadow, stay as they were.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { lastSaveOf } from "../shared/ledgerSync";
import { proposal, repoAt, world, type World } from "../shared/ledgerWorld";
import { create as createBrief } from "./handoffs";
import { readForUser, recordOpsForUser } from "./ledgerApi";
import { retireItem, seedColdStart } from "./ledgerHuman";
import { patchCaptureMetadata, put as putObject } from "./objects";

type Handler = (ctx: any, args: any) => Promise<any>;
const handlerOf = (fn: unknown) => (fn as { _handler: Handler })._handler;
const recordOps = handlerOf(recordOpsForUser);
const readLedger = handlerOf(readForUser);
const put = handlerOf(putObject);
const patchCapture = handlerOf(patchCaptureMetadata);
const retire = handlerOf(retireItem);
const seed = handlerOf(seedColdStart);

beforeEach(() => {
  vi.stubEnv("HYPHER_NEW_PROJECT_LEDGER_MODE", "on");
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const asOwner = (w: World, fn: Handler, args: unknown) =>
  w.fake.run((ctx) => fn({ ...ctx, auth: { getUserIdentity: async () => ({ subject: "u1" }) } }, args), {});
const note = (w: World, content: string, at = 10) =>
  asOwner(w, put, { kind: "note", projectId: String(w.projectId), content, createdAt: at, modifiedAt: at });
const record = (w: World, ops: unknown[], over: { base?: number; key?: string; branch?: string; source?: string; now?: number } = {}) =>
  w.fake.run(recordOps, {
    userId: "u1",
    projectId: w.projectId,
    source: over.source ?? "claude-code",
    call: { baseRevision: over.base ?? 0, ...(over.key ? { idempotencyKey: over.key } : {}), repo: repoAt(over.branch ?? "main"), ops },
    now: over.now ?? 2_000,
  });
const read = (w: World, query: Record<string, unknown> = {}) =>
  w.fake.run(readLedger, { userId: "u1", projectId: w.projectId, query: { projectId: String(w.projectId), branch: "main", ...query }, now: 2_500 });
const stored = (w: World) => Object.fromEntries(
  ["projectLedger", "handoffs", "handoffOps", "ledgerItems", "workstreams", "ledgerCheckpoints", "handoffDeliveries", "agentEvents"].map((table) => [table, w.fake.rows(table).length]),
);
const nothing = Object.fromEntries(Object.keys(stored({ fake: { rows: () => [] } } as never)).map((table) => [table, 0]));
const TODO_LATER = "TODO: add a receipt page";
const seal = (over: Record<string, unknown> = {}) => ({ type: "seal", goal: "Hold a seat while paying", nextAction: "Write the tests", ...over });

describe("a project nothing was saved in, which starts on the ledger", () => {
  it("is served as a ledger project at revision 0, and reading it writes nothing", async () => {
    const w = await world();
    const first = await w.resume();
    expect(first).toMatchObject({ ok: true, status: 200, code: "prepared", revision: 0, matchedProjectName: "Hypher" });
    expect(first).not.toHaveProperty("receiptId");
    expect(first).not.toHaveProperty("savedAt");
    expect(first.ledgerNote).toContain("no handoff saved yet");
    expect(first.ledgerNote).toContain("Ledger: on for this project.");
    expect(JSON.stringify(first), "the person gave the agent a task, so it does not ask for one").not.toMatch(/ask the user what to do next/i);
    const seen = await read(w);
    expect(seen).toMatchObject({ ok: true, ledgerOn: true, mode: "on", revision: 0, items: { total: 0 }, workstreams: { total: 0 } });
    expect(seen.note).toBe(first.ledgerNote);
    expect(stored(w)).toEqual(nothing);
  });

  it("takes open work and no decision in its first save, as in every later one", async () => {
    const w = await world();
    const saved = await record(w, [seal(), { type: "task.upsert", text: "Tests", status: "open" }]);
    expect(saved).toMatchObject({ ok: true, code: "recorded", revision: 1, headRevision: 1, counts: { applied: 2, refused: 0 } });
    expect(w.ledgerRow()).toMatchObject({ mode: "on", revision: 1 });
    expect(w.handoffs()).toHaveLength(1);
    const next = await w.resume({ destination: "codex" });
    expect(next).toMatchObject({ ok: true, revision: 1 });
    expect(next.ledgerNote).toContain("Goal: Hold a seat while paying");
    expect(next.ledgerNote).toContain("Open: Tests.");
    expect(next.ledgerNote).toContain("Next: Write the tests.");
    const later = await record(w, [{ type: "task.upsert", text: "Tests", status: "done" }], { base: 1, now: 3_000 });
    expect(later).toMatchObject({ ok: true, revision: 2 });
  });

  it("writes nothing at all when the first call is refused", async () => {
    const w = await world();
    await note(w, "TODO: the empty state is still broken on the seats page.");
    for (const [ops, over] of [
      [[{ type: "decision.add", text: "Hold 15 minutes" }], {}],
      [[seal()], { base: 3 }],
      [[{ type: "workstream.close", reason: "Done" }], {}],
    ] as const) {
      const refused = await record(w, [...ops], over);
      expect(refused.ok).toBe(false);
      expect(stored(w)).toEqual(nothing);
    }
    expect(await record(w, [seal()])).toMatchObject({ ok: true, revision: 1 });
  });

  it("answers an identical retry of the first call with the first answer, and refuses its key for other words", async () => {
    const w = await world();
    await note(w, "TODO: the empty state is still broken on the seats page.");
    const ops = [seal(), { type: "decision.add", text: "Hold 15 minutes", reason: "Long enough to pay" }];
    const first = await record(w, ops, { key: "k-1" });
    expect(first).toMatchObject({ ok: true, code: "recorded", revision: 1, awaitingApproval: ["d-1"] });
    const before = stored(w);
    const retry = await record(w, ops, { key: "k-1", now: 2_100 });
    expect(retry).toMatchObject({ ok: true, code: "already-recorded", replay: true, revision: 1 });
    expect(retry.results).toEqual(first.results);
    expect(retry.awaitingApproval).toEqual(first.awaitingApproval);
    expect(await record(w, [seal({ goal: "Something else" })], { key: "k-1", now: 2_200 })).toMatchObject({ ok: false, code: "key-reuse" });
    expect(stored(w)).toEqual(before);
  });

  it("lands two first saves made at the same time, each with its own next action", async () => {
    const w = await world();
    await note(w, "TODO: the empty state is still broken on the seats page.");
    const written: string[] = (await w.resume()).proposal.unverified;
    expect(written.join(" ")).toContain("empty state is still broken");
    const a = await record(w, [seal()], { source: "claude-code" });
    const b = await record(w, [seal({ goal: "Email the receipt", nextAction: "Pick a template" })], { branch: "feat/receipt", source: "codex", now: 2_001 });
    expect([a.revision, b.revision]).toEqual([1, 2]);
    expect((await w.resume()).ledgerNote).toContain("Next: Write the tests.");
    expect((await w.resume({ currentRepo: repoAt("feat/receipt") })).ledgerNote).toContain("Next: Pick a template.");
    const tasks = Object.fromEntries(w.fake.rows("workstreams").map((row) => [row.branch, row.tasks.map((task: { text: string }) => task.text)]));
    expect(tasks.main.slice().sort(), "the person's note is stored once, with the first save").toEqual(written.slice().sort());
    expect(tasks["feat/receipt"]).toEqual([]);
  });

  it("works the same in a project the owner turned on before its first save", async () => {
    vi.stubEnv("HYPHER_NEW_PROJECT_LEDGER_MODE", "");
    const w = await world();
    await w.setMode("on");
    expect(await w.resume()).toMatchObject({ ok: true, revision: 0, ledgerNote: expect.stringContaining("Ledger: on for this project.") });
    expect(await record(w, [seal(), { type: "task.upsert", text: "Tests", status: "open" }])).toMatchObject({ ok: true, revision: 1 });
    expect(w.fake.rows("projectLedger")).toHaveLength(1);
  });

  it("works the same beside a brief the person copied before saves had revisions", async () => {
    const w = await world();
    await asOwner(w, handlerOf(createBrief), {
      projectId: w.projectId, generatedAt: 5, targetTool: "Cursor", packetContent: "Brief", sourceCaptures: [], requestedTask: "Look around", status: "used",
    });
    expect(await w.resume()).toMatchObject({ ok: true, revision: 0, ledgerNote: expect.stringContaining("Ledger: on for this project.") });
    expect(await record(w, [seal(), { type: "task.upsert", text: "Tests", status: "open" }])).toMatchObject({ ok: true, revision: 1 });
  });

  it("still takes a first save from a CLI too old for the ledger", async () => {
    const w = await world();
    const shown = await w.resume();
    const first = await w.save({ ...shown.proposal, ...proposal(), decisions: proposal().decisions }, { source: "codex", base: shown.revision });
    expect(first).toMatchObject({ ok: true, revision: 1 });
    expect((await w.resume()).ledgerNote).toContain("Ship guest checkout");
  });
});

describe("what the person wrote on the web before any save", () => {
  const TODO = "TODO: the empty state is still broken on the seats page.";

  it("is shown at revision 0 and is still there after the first save, which stands for the agent's own work only", async () => {
    const w = await world();
    await note(w, "Students can hold a class seat while they pay.");
    await note(w, TODO, 11);
    const before = await w.resume();
    expect(before).toMatchObject({ ok: true, revision: 0, sourceAgent: "human" });
    expect(before.ledgerNote).toContain("the empty state is still broken on the seats page");
    expect(before.proposal.unverified.join(" ")).toContain("empty state is still broken");
    expect(stored(w)).toEqual(nothing);

    const saved = await record(w, [seal()]);
    expect(saved, "the writer is told about its own change only").toMatchObject({ ok: true, revision: 1, results: [{ index: 0, type: "seal", status: "applied" }] });
    expect(saved.results).toHaveLength(1);
    const after = (await w.resume({ destination: "codex" })).ledgerNote;
    expect(after).toContain("Goal: Hold a seat while paying");
    expect(after).toContain("Next: Write the tests.");
    expect(after).toContain("the empty state is still broken on the seats page");
  });

  it("is stored once, without the line Hypher puts where it found no task", async () => {
    const w = await world();
    await note(w, "Students can hold a class seat while they pay.");
    await note(w, TODO, 11);
    expect(w.fake.rows("projectMemories")[0].activeTasks, "the memory holds all three").toEqual(expect.arrayContaining([
      "Review the latest context for Hypher.", TODO, "the empty state is still broken on the seats page",
    ]));
    expect(await record(w, [seal()])).toMatchObject({ ok: true, revision: 1 });
    expect((await w.resume()).proposal.unverified).toEqual(["the empty state is still broken on the seats page"]);
  });

  it("keeps the person's goal and next step when the first save gives none", async () => {
    const w = await world();
    await note(w, "Next: wire up the seat timer");
    const before = await w.resume();
    expect(before.ledgerNote).toContain("wire up the seat timer");
    expect(await record(w, [{ type: "decision.add", text: "Hold 15 minutes", reason: "Long enough to pay" }])).toMatchObject({ ok: true, revision: 1 });
    const after = await w.resume();
    expect(after.proposal.goal).toBe(before.proposal.goal);
    expect(after.proposal.nextAction).toBe(before.proposal.nextAction);
    const forOthers = (await w.resume({ destination: "codex" })).ledgerNote;
    expect(forOthers).toContain("Same branch: claude-code saved");
    expect(forOthers, "the person is not another agent at work").not.toMatch(/human saved/);
    expect(lastSaveOf(w.fake.rows("handoffOps").sort((a, b) => b.seq - a.seq) as never, "main"), "a decision on its own is not a save of the branch").toBeUndefined();
  });

  it("counts as seen by everyone who started before the first save", async () => {
    const w = await world();
    await note(w, "Next: wire up the seat timer");
    const shown = await w.resume();
    expect(shown.proposal.goal).toBe("wire up the seat timer");
    await record(w, [{ type: "decision.add", text: "Hold 15 minutes", reason: "Long enough to pay" }], { source: "claude-code" });
    expect(await record(w, [seal()], { source: "codex", now: 2_100 })).toMatchObject({ ok: true, revision: 2 });
    const after = await w.resume();
    expect(after.ledgerNote, "a goal the writer read and replaced is not a second goal to settle").toContain("Goal: Hold a seat while paying");
    expect(after.ledgerNote).toContain("Next: Write the tests.");
  });

  it("is not opened again when the first save finished it", async () => {
    const w = await world();
    await note(w, TODO);
    const written: string[] = (await w.resume()).proposal.unverified;
    expect(written).not.toHaveLength(0);
    expect(await record(w, [seal(), ...written.map((text) => ({ type: "task.upsert", text, status: "done" }))])).toMatchObject({ ok: true, revision: 1 });
    const after = (await w.resume()).proposal;
    expect(after.completed.slice().sort()).toEqual(written.slice().sort());
    expect(after.unverified).toEqual([]);
  });

  it("has the numbers it was shown with, so the first save can replace or retire it", async () => {
    vi.stubEnv("HYPHER_NEW_PROJECT_LEDGER_MODE", "");
    const w = await world();
    await note(w, "Don't add a second payment provider.");
    await note(w, "We decided to hold seats for 15 minutes.", 11);
    // Written before new projects started on the ledger, so the ledger has neither.
    vi.stubEnv("HYPHER_NEW_PROJECT_LEDGER_MODE", "on");
    const shown = (await w.resume()).ledgerNote;
    const id = /(d-\d+): We decided to hold seats for 15 minutes/.exec(shown)?.[1];
    expect(id).toBe("d-1");
    expect(shown).toMatch(/c-1: Don't add a second payment provider/);
    expect((await read(w, { section: "items" })).items.list.map((item: { id: string }) => item.id).sort()).toEqual(["c-1", "d-1"]);
    const saved = await record(w, [
      { type: "decision.supersede", id, text: "Hold seats for 10 minutes", reason: "The person asked for less" },
      { type: "decision.add", text: "Email the receipt", reason: "People ask for it" },
      seal(),
    ]);
    expect(saved).toMatchObject({ ok: true, revision: 1, results: [{ status: "applied", id: "d-2" }, { status: "applied", id: "d-3" }, { status: "applied" }] });
    const after = (await w.resume()).ledgerNote;
    expect(after).toContain("d-2: Hold seats for 10 minutes");
    expect(after).toContain("Replaces d-1.");
    expect(after).toMatch(/c-1: Don't add a second payment provider/);
  });

  it("is folded from the log again to the same ledger when its checkpoint is damaged", async () => {
    const w = await world();
    await note(w, "Next: wire up the seat timer");
    await note(w, TODO, 11);
    await record(w, [{ type: "decision.add", text: "Hold 15 minutes", reason: "Long enough to pay" }]);
    await record(w, [seal(), { type: "task.upsert", text: "Tests", status: "open" }], { base: 1, now: 3_000 });
    const resume = () => w.resume({ now: 5_000 });
    const [items, before] = [w.fake.rows("ledgerItems"), (await resume()).ledgerNote];
    for (const part of w.fake.rows("ledgerCheckpoints")) w.fake.edit(part._id, { payload: "damaged" });
    expect((await resume()).ledgerNote).toBe(before);
    expect(await record(w, [{ type: "task.upsert", text: "Tests", status: "done" }], { base: 2, now: 4_000 })).toMatchObject({ ok: true, revision: 3 });
    expect(await w.status()).toMatchObject({ behindBy: 0, checkpoint: { present: true, current: true } });
    expect(w.fake.rows("ledgerItems")).toEqual(items);
  });

  it("is not thrown away by a rebuild, because no saved handoff can give it back", async () => {
    const w = await world();
    await note(w, TODO);
    await record(w, [seal()], { key: "v1-1" });
    await w.setMode("off");
    const before = w.fake.dump();
    expect(await w.rebuild()).toMatchObject({ ok: false, error: expect.stringContaining("Not rebuilt, and nothing changed.") });
    expect(w.fake.dump()).toEqual(before);
  });

  it("is never stored as the person's approval, or as a rule of theirs, because an agent can write project memory", async () => {
    vi.stubEnv("HYPHER_NEW_PROJECT_LEDGER_MODE", "");
    const w = await world();
    await note(w, "We decided to hold seats for 15 minutes. Don't add a second payment provider.");
    vi.stubEnv("HYPHER_NEW_PROJECT_LEDGER_MODE", "on");
    await record(w, [seal()]);
    expect(w.fake.rows("ledgerItems").map((row) => [row.kind, row.origin, row.status]).sort()).toEqual([["constraint", "agent", "reported"], ["decision", "agent", "reported"]]);
  });

  it("keeps a decision the person pinned approved", async () => {
    vi.stubEnv("HYPHER_NEW_PROJECT_LEDGER_MODE", "");
    const w = await world();
    const captureId = await note(w, "Hold seats for 15 minutes");
    await asOwner(w, patchCapture, { id: captureId, pinnedAsDecision: true, timestamp: 20 });
    vi.stubEnv("HYPHER_NEW_PROJECT_LEDGER_MODE", "on");
    expect((await w.resume()).ledgerNote).toContain("d-1: Hold seats for 15 minutes (approved; pinned decision)");
    await record(w, [seal()]);
    expect((await w.resume()).ledgerNote).toContain("d-1: Hold seats for 15 minutes (approved; pinned decision)");
  });
});

describe("what the person wrote on the web when a rule of theirs began the ledger", () => {
  const NOTES = [
    "Students can hold a class seat while they pay.",
    "TODO: the empty state is still broken on the seats page.",
    "Don't add a second payment provider.",
    "We decided to hold seats for 15 minutes.",
    "Next: wire up the seat timer",
  ];
  /** The parts of a note that say what the project holds. */
  const shown = (note: string) => note.split("\n").filter((line) => /^(Constraints|Goal|Decisions|Unverified|Next):/.test(line));

  it("shows the first agent all of it, whichever note came first", async () => {
    vi.stubEnv("HYPHER_NEW_PROJECT_LEDGER_MODE", "");
    const plain = await world();
    for (const [n, text] of NOTES.entries()) await note(plain, text, 10 + n);
    const expected = (await plain.resume()).proposal;
    vi.stubEnv("HYPHER_NEW_PROJECT_LEDGER_MODE", "on");
    for (const turn of [0, 1, 2, 3, 4]) {
      const w = await world();
      for (const n of NOTES.keys()) await note(w, NOTES[(n + turn) % NOTES.length], 10 + (n + turn) % NOTES.length);
      const first = await w.resume();
      expect(first).toMatchObject({ ok: true, revision: 1 });
      expect(first.ledgerNote).toContain("c-1: Don't add a second payment provider. (human-sourced)");
      expect(first.proposal.unverified.slice().sort(), `turn ${turn}`).toEqual(expected.unverified.slice().sort());
      expect(first.proposal.decisions.map((item: { decision: string }) => item.decision)).toEqual(expected.decisions.map((item: { decision: string }) => item.decision));
      expect(first.ledgerNote).toContain("the empty state is still broken on the seats page");
      expect(first.ledgerNote).not.toContain("ask the user what to do next");
      expect((await read(w)).note).toContain("the empty state is still broken on the seats page");
      expect(w.handoffs(), "reading writes no revision").toHaveLength(1);
    }
  });

  it("stores it once with the first agent's save, and no longer adds it after that", async () => {
    const w = await world();
    for (const [n, text] of NOTES.entries()) await note(w, text, 10 + n);
    const before = await w.resume();
    expect(await record(w, [seal(), { type: "task.upsert", text: "Tests", status: "open" }], { base: before.revision })).toMatchObject({ ok: true, revision: 2, results: [{ status: "applied" }, { status: "applied" }] });
    const after = await w.resume({ destination: "codex" });
    expect(shown(after.ledgerNote).join("\n")).toMatch(/c-1: Don't add a second payment provider[^]*Goal: Hold a seat while paying[^]*d-1: We decided to hold seats for 15 minutes[^]*the empty state is still broken on the seats page[^]*Next: Write the tests\./);
    expect(w.handoffs().map((row) => [row.revision, row.sourceAgent, row.agentSave])).toEqual([[1, "human", false], [2, "claude-code", true]]);
    await note(w, "TODO: add a receipt page", 50);
    expect((await w.resume()).ledgerNote, "from here on a plain note is for the builder's own memory, as before").not.toContain("receipt page");
  });

  it("carries a blocker, a goal, and a next step they wrote on no branch to the branch the first agent works on", async () => {
    const w = await world();
    expect(await asOwner(w, seed, { projectId: w.projectId, goal: "Ship class seats", nextAction: "Draw the timer", constraint: "Keep it on one page" })).toMatchObject({ ok: true });
    await note(w, "Blocker: waiting on the Stripe keys", 20);
    const first = await w.resume();
    const parts = (text: string) => text.split("\n").filter((line) => /^(Constraints|Goal|Blockers|Next):/.test(line));
    expect(parts(first.ledgerNote)).toEqual([
      "Constraints: c-1: Keep it on one page (human-sourced).", "Goal: Ship class seats", "Blockers: waiting on the Stripe keys.", "Next: Draw the timer.",
    ]);
    expect(await record(w, [{ type: "decision.add", text: "Hold 15 minutes", reason: "Long enough to pay" }], { base: first.revision, branch: "feat/seats" })).toMatchObject({ ok: true });
    const after = await w.resume({ currentRepo: repoAt("feat/seats"), destination: "codex" });
    expect(after.repoSnapshot.branch).toBe("feat/seats");
    expect(parts(after.ledgerNote)).toEqual(parts(first.ledgerNote));
  });

  it("keeps up with the person until an agent saves", async () => {
    const w = await world();
    await note(w, "Don't add a second payment provider.");
    const todo = await note(w, TODO_LATER, 11);
    expect((await w.resume()).ledgerNote).toContain("add a receipt page");
    await asOwner(w, patchCapture, { id: todo, excludeFromPackets: true, timestamp: 20 });
    expect((await w.resume()).ledgerNote).not.toContain("add a receipt page");
  });

  it("never brings back a rule the person retired in the ledger", async () => {
    const w = await world();
    await note(w, "Don't add a second payment provider.");
    await note(w, TODO_LATER, 11);
    expect(await asOwner(w, retire, { projectId: w.projectId, itemId: "c-1", reason: "We have two now" })).toMatchObject({ ok: true });
    const first = await w.resume();
    expect(first.ledgerNote).toContain("add a receipt page");
    expect(first.ledgerNote).not.toContain("second payment provider");
    expect(await record(w, [seal()], { base: first.revision })).toMatchObject({ ok: true });
    expect((await w.resume()).ledgerNote).not.toContain("second payment provider");
  });

  it("does not ask the person to settle anything when they add a rule while the first agent works", async () => {
    const w = await world();
    await note(w, "Next: wire up the seat timer");
    const started = await w.resume();
    expect(started.revision).toBe(0);
    await note(w, "Don't add a second payment provider.", 20);
    expect(await record(w, [{ type: "seal", nextAction: "Write the tests" }], { base: started.revision })).toMatchObject({ ok: true, revision: 2 });
    const after = (await w.resume()).ledgerNote;
    expect(after).toMatch(/c-1: Don't add a second payment provider\. \(human-sourced\b/);
    expect(after).toContain("Goal: wire up the seat timer");
    expect(after).toContain("Next: Write the tests.");
    expect(after).not.toMatch(/none has settled|not settled/);
  });
});

describe("more than a v1 handoff can list", () => {
  it("keeps every decision the person pinned before the ledger began approved, past the eight a handoff holds", async () => {
    vi.stubEnv("HYPHER_NEW_PROJECT_LEDGER_MODE", "");
    const w = await world();
    const rules = Array.from({ length: 11 }, (_, n) => `Seat rule number ${n + 1}`);
    for (const [n, text] of rules.entries()) await asOwner(w, patchCapture, { id: await note(w, text, 10 + n), pinnedAsDecision: true, timestamp: 50 });
    vi.stubEnv("HYPHER_NEW_PROJECT_LEDGER_MODE", "on");
    const approved = (shown: string) => rules.filter((text) => new RegExp(`d-\\d+: ${text} \\(approved; pinned decision\\)`).test(shown));
    expect(approved((await w.resume()).ledgerNote)).toEqual(rules);
    expect(await record(w, [seal()])).toMatchObject({ ok: true, revision: 1 });
    expect(approved((await w.resume()).ledgerNote)).toEqual(rules);
  });
});

describe("a project that does not start on the ledger stays as it was before its first save", () => {
  it.each([
    ["the setting is unset", async () => { vi.stubEnv("HYPHER_NEW_PROJECT_LEDGER_MODE", ""); return await world(); }],
    ["the owner set it to off", async () => { const w = await world(); await w.setMode("off"); return w; }],
    ["the owner set it to shadow", async () => { const w = await world(); await w.setMode("shadow"); return w; }],
  ])("when %s", async (_name, start) => {
    const w = await start();
    const rows = stored(w);
    expect(await w.resume()).toEqual({ ok: false, status: 400, code: "no-handoff", error: "No structured handoff is stored for this project." });
    expect(await read(w)).toMatchObject({ ok: true, ledgerOn: false, code: "ledger-not-on" });
    expect(await record(w, [seal()])).toMatchObject({ ok: false, code: "ledger-not-on" });
    expect(stored(w)).toEqual(rows);
    await note(w, "TODO: the empty state is still broken on the seats page.");
    const cold = await w.resume();
    expect(cold).toMatchObject({ ok: true, revision: 0, sourceAgent: "human" });
    expect(cold).not.toHaveProperty("ledgerNote");
  });

  it("when a failed delivery is reported", async () => {
    const w = await world();
    expect(await w.resume({ result: "failed", reason: "network" })).toMatchObject({ ok: false, code: "no-handoff" });
    expect(stored(w)).toEqual(nothing);
  });

  it("when a handoff was saved before new projects started there", async () => {
    vi.stubEnv("HYPHER_NEW_PROJECT_LEDGER_MODE", "");
    const w = await world();
    await w.save(proposal(), { base: 0, key: "k-1" });
    vi.stubEnv("HYPHER_NEW_PROJECT_LEDGER_MODE", "on");
    expect(await w.resume()).not.toHaveProperty("ledgerNote");
    expect(await read(w)).toMatchObject({ ledgerOn: false });
    expect(await record(w, [seal()], { base: 1 })).toMatchObject({ ok: false, code: "ledger-not-on" });
  });
});
