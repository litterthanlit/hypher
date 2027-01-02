/**
 * A project that has saved nothing yet, while new projects start on the decision ledger: its first resume,
 * read, and save work like every later one, and nothing the person wrote on the web first is lost. Through the
 * real handlers on the in-memory Convex. The setting unset, and a project set to off or shadow, stay as they were.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { lastSaveOf } from "../shared/ledgerSync";
import { proposal, repoAt, world, type World } from "../shared/ledgerWorld";
import type { HandoffProposalV1 } from "../shared/structuredHandoff";
import { create as createBrief } from "./handoffs";
import { readForUser, recordOpsForUser } from "./ledgerApi";
import { getDecisions, getForProject, retireItem, seedColdStart } from "./ledgerHuman";
import { buildMcpContextForUser } from "./lib/mcpContext";
import { applyGithubSyncToProject, assignToProject, patchCaptureMetadata, put as putObject, remove as removeObject } from "./objects";

type Handler = (ctx: any, args: any) => Promise<any>;
const handlerOf = (fn: unknown) => (fn as { _handler: Handler })._handler;
const recordOps = handlerOf(recordOpsForUser);
const readLedger = handlerOf(readForUser);
const put = handlerOf(putObject);
const patchCapture = handlerOf(patchCaptureMetadata);
const remove = handlerOf(removeObject);
const assign = handlerOf(assignToProject);
const retire = handlerOf(retireItem);
const syncGithub = handlerOf(applyGithubSyncToProject);
const seed = handlerOf(seedColdStart);
const getPulse = handlerOf(getForProject);
const approvalPage = handlerOf(getDecisions);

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
/** What the note holds of the project, without Hypher's own lines. */
const linesOf = (note: string) => note.split("\n").filter((line) => /^(Constraints|Goal|Decisions|Unverified|Blockers|Next):/.test(line));
const times = (note: string, words: string) => linesOf(note).join("\n").split(words).length - 1;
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
      // The person's notes are stored under this key, so a call with it would count as nobody's save.
      [[seal()], { key: "web-notes" }],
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

  it("does not tell the first agent to ask for a task when the person wrote only a rule or a decision", async () => {
    for (const text of ["Don't add a second payment provider.", "Decision: Use Stripe for payments."]) {
      const w = await world();
      await note(w, text);
      const first = await w.resume();
      expect(first.ledgerNote).toMatch(/\nNext: work as usual\b/);
      expect(first.proposal.nextAction).toMatch(/^work as usual\b/);
      expect((await read(w)).note).toMatch(/\nNext: work as usual\b/);
      await record(w, [seal()], { base: first.revision });
      expect((await w.resume()).ledgerNote).toContain("Next: Write the tests.");
    }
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
    const forOthers = (await w.resume({ destination: "codex", currentRepo: { ...repoAt("main"), commit: "def456" } })).ledgerNote;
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
    const page = await asOwner(w, approvalPage, { projectId: String(w.projectId), ids: ["d-1"] });
    expect(page.decisions, "the approval page names no agent who suggested it").toMatchObject([{ text: "We decided to hold seats for 15 minutes.", suggestedBy: null }]);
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

  it("shows the first agent all of it, whichever note came first", async () => {
    vi.stubEnv("HYPHER_NEW_PROJECT_LEDGER_MODE", "");
    const plain = await world();
    for (const [n, text] of NOTES.entries()) await note(plain, text, 10 + n);
    vi.stubEnv("HYPHER_NEW_PROJECT_LEDGER_MODE", "on");
    const expected = (await plain.resume()).proposal;
    for (const turn of [0, 1, 2, 3, 4]) {
      const w = await world();
      for (const n of NOTES.keys()) await note(w, NOTES[(n + turn) % NOTES.length], 10 + (n + turn) % NOTES.length);
      const first = await w.resume();
      expect(first).toMatchObject({ ok: true, revision: 1 });
      expect(first.ledgerNote).toContain("c-1: Don't add a second payment provider. (human-sourced)");
      expect(first.proposal.unverified, `turn ${turn}`).toEqual(expected.unverified);
      expect(first.proposal.decisions.map((item: { decision: string }) => item.decision)).toEqual(expected.decisions.map((item: { decision: string }) => item.decision));
      expect(first.ledgerNote).toContain("the empty state is still broken on the seats page");
      expect(first.ledgerNote).not.toContain("ask the user what to do next");
      expect((await read(w)).note).toContain("the empty state is still broken on the seats page");
      expect(w.handoffs(), "reading writes no revision").toHaveLength(1);
    }
  });

  it("takes no question of theirs for a decision or a task", async () => {
    const asks = `Should we ${"weigh the cost of each provider and ".repeat(8)}say we decided?`;
    const decided = ["We chose Postgres.", "When a payment fails, we decided to retry once."];
    const tasks = ["Why we need to email the student: the hold expired.", "do we send a receipt?"];
    for (const mode of ["", "on"]) {
      vi.stubEnv("HYPHER_NEW_PROJECT_LEDGER_MODE", mode);
      const w = await world();
      await note(w, `${asks} Should we choose Stripe or Adyen? Do we need to verify emails? ${decided[0]}`);
      await note(w, `${decided[1]} ${tasks[0]}\nTODO: ${tasks[1]}`, 11);
      vi.stubEnv("HYPHER_NEW_PROJECT_LEDGER_MODE", "on");
      const { proposal } = await w.resume();
      expect(proposal.decisions.map((item: { decision: string }) => item.decision).sort(), `mode "${mode}"`).toEqual([...decided].sort());
      expect([...proposal.unverified].sort()).toEqual([...tasks].sort());
      await record(w, [seal()]);
      expect(w.fake.rows("ledgerItems").map((row) => row.text).sort()).toEqual([...decided].sort());
      expect(w.fake.rows("workstreams").flatMap((row) => row.tasks.map((task: { text: string }) => task.text)).sort()).toEqual([...tasks].sort());
    }
  });

  it("leaves out a line the ledger refuses, wherever they wrote it, and shows and stores the rest", async () => {
    const refused = "FILL: the store address";
    for (const label of ["", "TODO: ", "Next: ", "Decision: ", "Constraint: ", "Blocker: ", "pin", "form"]) {
      // The app refuses this pin itself once new projects start on the ledger.
      for (const mode of label === "pin" ? [""] : ["", "on"]) {
        const where = `${label || "no label"}, mode "${mode}"`;
        vi.stubEnv("HYPHER_NEW_PROJECT_LEDGER_MODE", mode);
        const w = await world();
        if (label === "form") {
          await asOwner(w, seed, { projectId: w.projectId, goal: refused, nextAction: refused, constraint: "", decision: "" });
        } else {
          const id = await note(w, label === "pin" ? refused : `${label}${refused}`, 11);
          if (label === "pin") await asOwner(w, patchCapture, { id, pinnedAsDecision: true, timestamp: 12 });
        }
        await note(w, `${NOTES[1]} ${NOTES[2]}`);
        vi.stubEnv("HYPHER_NEW_PROJECT_LEDGER_MODE", "on");
        const first = await w.resume();
        // The ledger takes a task of theirs with its label on.
        const task = /TODO|Next/.test(label) ? [`${label}${refused}`] : [];
        expect(first, where).toMatchObject({ ok: true, proposal: { constraints: [NOTES[2]], unverified: [...task, "the empty state is still broken on the seats page"] } });
        expect(times(first.ledgerNote, refused), where).toBe(task.length);
        expect(await record(w, [seal()], { base: first.revision }), where).toMatchObject({ ok: true });
        expect(w.fake.rows("ledgerItems").map((row) => row.text), where).toEqual([NOTES[2]]);
      }
    }
  });

  it("stores it once with the first agent's save, and no longer adds it after that", async () => {
    const w = await world();
    for (const [n, text] of NOTES.entries()) await note(w, text, 10 + n);
    const before = await w.resume();
    expect(await record(w, [seal(), { type: "task.upsert", text: "Tests", status: "open" }], { base: before.revision })).toMatchObject({ ok: true, revision: 2, results: [{ status: "applied" }, { status: "applied" }] });
    const after = await w.resume({ destination: "codex" });
    expect(linesOf(after.ledgerNote).join("\n")).toMatch(/c-1: Don't add a second payment provider[^]*Goal: Hold a seat while paying[^]*d-1: We decided to hold seats for 15 minutes[^]*the empty state is still broken on the seats page[^]*Next: Write the tests\./);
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

  it.each([
    ["names a goal", { goal: "Hold a seat while paying" }, "Goal: Hold a seat while paying"],
    ["names none", {}, "Goal: none recorded."],
  ])("keeps their blocker through a first save that %s", async (_name, goal, line) => {
    const w = await world();
    await note(w, "Blocker: waiting on the Stripe keys");
    await note(w, "Never store card numbers.", 11);
    const first = await w.resume();
    expect(first.ledgerNote).toContain("Blockers: waiting on the Stripe keys.");
    expect(await record(w, [{ type: "seal", nextAction: "Write the tests", ...goal }], { base: first.revision })).toMatchObject({ ok: true });
    const { ledgerNote } = await w.resume();
    expect(ledgerNote.split("\n")).toEqual(expect.arrayContaining([line, "Blockers: waiting on the Stripe keys.", "Next: Write the tests."]));
  });

  it("keeps up with the person until an agent saves", async () => {
    const w = await world();
    await note(w, "Don't add a second payment provider.");
    const todo = await note(w, TODO_LATER, 11);
    expect((await w.resume()).ledgerNote).toContain("add a receipt page");
    await asOwner(w, patchCapture, { id: todo, excludeFromPackets: true, timestamp: 20 });
    expect((await w.resume()).ledgerNote).not.toContain("add a receipt page");
  });

  it("carries only the blockers of notes that still stand into the first save, in the words they have now", async () => {
    const w = await world();
    const keys = await note(w, "Blocker: waiting on the Stripe keys");
    const review = await note(w, "Blocker: waiting on the review", 11);
    await asOwner(w, put, { id: keys, kind: "note", projectId: String(w.projectId), content: "Blocker: waiting on the Adyen keys", createdAt: 10, modifiedAt: 20 });
    await asOwner(w, patchCapture, { id: review, excludeFromPackets: true, timestamp: 30 });
    expect(await record(w, [seal()], { base: (await w.resume()).revision })).toMatchObject({ ok: true });
    expect((await w.resume()).ledgerNote).toContain("Blockers: waiting on the Adyen keys.\n");
  });

  it.each([
    ["a rule of theirs began the ledger", "Never store card numbers."],
    ["their notes are not in the ledger", "Students book a class seat and pay for it."],
  ])("keeps a blocker typed on the project and no line from GitHub sync, when %s", async (_case, text) => {
    const w = await world();
    w.fake.edit(w.projectId, { blockers: "Waiting on the Stripe keys." });
    const sync = (...syncBlockers: string[]) => w.fake.run(syncGithub, { projectId: w.projectId, userId: "u1", githubLastSync: 5, syncBlockers });
    await sync('PR #12 "Hold seats! And refund them" has failing CI (test)', 'Issue #3 "Seats flicker" [bug]');
    await note(w, text);
    const shown = (ledgerNote: string) => {
      expect(linesOf(ledgerNote)).toContain("Blockers: Waiting on the Stripe keys.");
      expect(ledgerNote).not.toMatch(/GitHub|#12|refund|flicker/);
    };
    shown((await w.resume()).ledgerNote);
    await sync('PR #14 "Group seats" has had no activity for 9 days');
    shown((await w.resume()).ledgerNote);
    expect(await record(w, [seal()], { base: (await w.resume()).revision })).toMatchObject({ ok: true });
    shown((await w.resume()).ledgerNote);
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

  const LONG = `We compared four providers and wrote down ${"what each of them costs, ".repeat(12)}and that was that.`;
  it.each([
    ["a labelled decision", "Decision: Use Stripe for payments. Finance knows about it.", "d-1", "Stripe", false],
    ["a labelled rule", "Constraint: Don't add PayPal. It failed the review.", "c-1", "PayPal", false],
    ["a pinned note", "We decided to use Stripe for payments. Finance knows about it.", "d-1", "Stripe", true],
    ["a note the ledger had to cut", `Decision: Use Stripe for payments. ${LONG}`, "d-1", "Stripe", false],
  ])("shows %s once, and no part of it once the person retired it", async (_name, content, id, words, pinned) => {
    const w = await world();
    const captureId = await note(w, content);
    if (pinned) await asOwner(w, patchCapture, { id: captureId, pinnedAsDecision: true, timestamp: 11 });
    await note(w, TODO_LATER, 12);
    const first = (await w.resume()).ledgerNote;
    expect(times(first, words)).toBe(1);
    expect(first).toContain("add a receipt page");
    expect(await asOwner(w, retire, { projectId: w.projectId, itemId: id, reason: "We changed our mind" })).toMatchObject({ ok: true });
    const after = await w.resume();
    expect(times(after.ledgerNote, words)).toBe(0);
    expect(after.ledgerNote).toContain("add a receipt page");
    expect(await record(w, [seal()], { base: after.revision })).toMatchObject({ ok: true });
    expect(times((await w.resume()).ledgerNote, words)).toBe(0);
    expect(w.fake.rows("ledgerItems").filter((row) => row.text.includes(words)).map((row) => [row.displayId, row.status])).toEqual([[id, "retired"]]);
  });

  it.each([
    ["delete", (w: World, id: string) => asOwner(w, remove, { id })],
    ["move", async (w: World, id: string) =>
      asOwner(w, assign, { id, projectId: await w.fake.seed("objects", { userId: "u1", kind: "project", name: "Other", createdAt: 1, modifiedAt: 1 }), timestamp: 60 })],
    ["exclude", (w: World, id: string) => asOwner(w, patchCapture, { id, excludeFromPackets: true, timestamp: 60 })],
    ["archive", (w: World, id: string) => asOwner(w, patchCapture, { id, captureStatus: "archived", timestamp: 60 })],
    ["mark as stale", (w: World, id: string) => asOwner(w, patchCapture, { id, stale: true, timestamp: 60 })],
    ["take the label off", (w: World, id: string) => asOwner(w, put, { id, kind: "note", content: "We chose Postgres.", modifiedAt: 60 })],
    ["turn into a rule", (w: World, id: string) => asOwner(w, put, { id, kind: "note", content: "Constraint: one page", modifiedAt: 60 })],
  ])("still shows a decision of theirs when they %s only one of the two notes that say it", async (_what, leave) => {
    const w = await world();
    await note(w, "We chose Postgres. Maya agreed.", 10);
    const labelled = await note(w, "Decision: We chose Postgres.", 20);
    await leave(w, labelled);
    expect(times((await w.resume()).ledgerNote, "We chose Postgres")).toBe(1);
    expect(await record(w, [seal()], { base: w.ledgerRow().revision })).toMatchObject({ ok: true });
    expect(times((await w.resume()).ledgerNote, "We chose Postgres")).toBe(1);
  });

  it("still shows a decision of theirs when they take the label off the only note that says it", async () => {
    const w = await world();
    const id = await note(w, "Decision: We chose Postgres.");
    await asOwner(w, put, { id, kind: "note", content: "We chose Postgres.", modifiedAt: 60 });
    expect((await w.resume()).ledgerNote).toMatch(/Decisions: d-2: We chose Postgres\. \(agent report\)/);
  });

  it("does not show words they retired, whatever they do to the note afterwards", async () => {
    const w = await world();
    await note(w, "We chose Postgres. Maya agreed.", 10);
    const labelled = await note(w, "Decision: We chose Postgres.", 20);
    await asOwner(w, retire, { projectId: w.projectId, itemId: "d-1", reason: "No longer" });
    await asOwner(w, put, { id: labelled, kind: "note", content: "We chose Postgres.", modifiedAt: 60 });
    await asOwner(w, remove, { id: labelled });
    expect((await w.resume()).ledgerNote).not.toContain("We chose Postgres");
  });

  it("keeps the rest of a note when the ledger took only its rule, also once that is retired", async () => {
    const w = await world();
    await note(w, "Don't add a second payment provider. We decided to hold seats for 15 minutes. TODO: add a receipt page");
    for (const rule of [1, 0]) {
      const { ledgerNote } = await w.resume();
      expect(times(ledgerNote, "second payment provider")).toBe(rule);
      expect(times(ledgerNote, "We decided to hold seats for 15 minutes")).toBe(1);
      expect(ledgerNote).toContain("add a receipt page");
      if (rule) await asOwner(w, retire, { projectId: w.projectId, itemId: "c-1", reason: "We have two now" });
    }
  });

  it.each([
    ["all of a note", ["Don't add a second payment provider.", TODO_LATER]],
    ["part of one", [`Don't add a second payment provider. ${TODO_LATER}`]],
  ])("shows what the ledger holds in the person's words only, not in a model's as well, when it holds %s", async (_name, notes) => {
    const w = await world();
    for (const [n, text] of notes.entries()) await note(w, text, 10 + n);
    const memory = w.fake.rows("projectMemories")[0];
    w.fake.edit(memory._id, { constraints: ["One payment provider only"], importantDecisions: ["The team settled on one payment provider"], currentGoal: "Ship checkout with one payment provider" });
    const { ledgerNote } = await w.resume();
    expect(times(ledgerNote, "payment provider")).toBe(1);
    expect(ledgerNote).toContain("c-1: Don't add a second payment provider. (human-sourced)");
    expect(ledgerNote).toContain("add a receipt page");
  });

  it("takes the labelled notes from before the ledger began as it takes the ones after", async () => {
    vi.stubEnv("HYPHER_NEW_PROJECT_LEDGER_MODE", "");
    const w = await world();
    await note(w, "Constraint: one page. It is for phones.");
    await note(w, "Blocker: waiting on the Stripe keys", 11);
    await note(w, "Decision: Stripe for payments. Finance knows.", 12);
    const expected = [
      "Constraints: c-1: one page. It is for phones.", "Goal: none recorded.", "Decisions: d-1: Stripe for payments. Finance knows.",
      "Unverified: none.", "Blockers: waiting on the Stripe keys.", "Next: work as usual",
    ];
    vi.stubEnv("HYPHER_NEW_PROJECT_LEDGER_MODE", "on");
    for (const later of [null, "Never store card numbers."]) {
      if (later) await note(w, later, 13);
      const found = linesOf((await w.resume()).ledgerNote);
      expect(found).toEqual(expected.map((line) => expect.stringContaining(later ? line.replace("c-1", `c-1: ${later} (human-sourced). c-2`) : line)));
    }
  });

  it("shows every task they labelled, in however many notes", async () => {
    const w = await world();
    const tasks = ["wire up the seat timer", "add a receipt page", "email the receipt", "write the schema"];
    await note(w, "Don't add a second payment provider.");
    for (const [n, text] of tasks.entries()) await note(w, `${n % 2 ? "TODO" : "Next"}: ${text}`, 11 + n);
    expect((await w.resume()).proposal.unverified.slice().sort()).toEqual(tasks.slice().sort());
  });

  it("shows a blocker of two sentences once, and not as the goal", async () => {
    const w = await world();
    await note(w, "Blocker: waiting on the Stripe keys. They said Friday.");
    const { ledgerNote } = await w.resume();
    expect(ledgerNote).toContain("Blockers: waiting on the Stripe keys. They said Friday.");
    expect(times(ledgerNote, "They said Friday")).toBe(1);
  });

  it("reaches a hosted agent's project context and the brief in Pulse too", async () => {
    const w = await world();
    for (const [n, text] of NOTES.entries()) await note(w, text, 10 + n);
    const resumed = linesOf((await w.resume()).ledgerNote);
    const { projectContext } = await w.fake.run((ctx) => buildMcpContextForUser(ctx as never, "u1", w.projectId), {});
    const [latest] = projectContext!.handoffs as Array<{ ledgerNote?: string }>;
    expect(linesOf(latest.ledgerNote ?? "")).toEqual(resumed);
    expect(linesOf((await asOwner(w, getPulse, { projectId: w.projectId })).renderedBrief)).toEqual(resumed);
  });

  it.each([
    ["which read them and says only its own", (shown: HandoffProposalV1) => ({ ...shown, goal: "Ship guest checkout", decisions: proposal().decisions, constraints: [], unverified: [], nextAction: "Write the tests" })],
    ["which carries them as it was shown them", (shown: HandoffProposalV1) => ({ ...shown, goal: "Ship guest checkout", nextAction: "Write the tests" })],
  ])("keeps them in a first save made the old way, %s", async (_name, built) => {
    for (const notes of [NOTES, NOTES.filter((text) => !text.startsWith("Don't"))]) {
      const w = await world();
      for (const [n, text] of notes.entries()) await note(w, text, 10 + n);
      const before = await w.resume();
      const first = await w.save({ ...built(before.proposal), repo: repoAt("main") }, { source: "codex", base: before.revision });
      expect(first).toMatchObject({ ok: true, revision: before.revision + 1 });
      const after = (await w.resume()).ledgerNote;
      expect(after).toContain("Goal: Ship guest checkout");
      expect(after).toContain("Next: Write the tests.");
      expect(times(after, "We decided to hold seats for 15 minutes")).toBe(1);
      expect(times(after, "the empty state is still broken on the seats page")).toBe(1);
      expect(times(after, "Don't add a second payment provider")).toBe(notes === NOTES ? 1 : 0);
      expect(after).not.toMatch(/Disputes/);
    }
  });

  it("lets a first save made the old way finish one of their tasks", async () => {
    const w = await world();
    for (const [n, text] of NOTES.entries()) await note(w, text, 10 + n);
    const { proposal: before, revision } = await w.resume();
    const done = "the empty state is still broken on the seats page";
    expect(before.unverified).toContain(done);
    expect(await w.save({ ...before, repo: repoAt("main"), completed: [done], unverified: [] }, { source: "codex", base: revision })).toMatchObject({ ok: true });
    const after = (await w.resume()).proposal;
    expect([after.completed, after.unverified]).toEqual([[done], before.unverified.filter((text: string) => text !== done)]);
  });

  it("lets a first save made the old way replace a decision it was shown, and holds it to the rules of a later one", async () => {
    for (const notes of [NOTES, NOTES.filter((text) => !text.startsWith("Don't"))]) {
      const w = await world();
      for (const [n, text] of notes.entries()) await note(w, text, 10 + n);
      const { revision } = await w.resume();
      const better = { decision: "Hold seats for 10 minutes", reason: "15 left the room half empty", supersedes: "We decided to hold seats for 15 minutes." };
      const save = (decision: object) => w.save(proposal({ decisions: [decision] as never, repo: repoAt("main") }), { source: "codex", base: revision });
      expect(await save({ ...better, supersedes: "We decided nothing of the kind." })).toMatchObject({ ok: false, code: "invalid", error: expect.stringContaining("Invalid decision supersession") });
      expect(await save(better)).toMatchObject({ ok: false, code: "invalid", error: expect.stringContaining("requires a linked source") });
      expect(await save({ ...better, sourceRefs: [proposal().sources[0].ref] })).toMatchObject({ ok: true, revision: revision + 1 });
      const after = (await w.resume()).ledgerNote;
      expect(after).toMatch(/d-2: Hold seats for 10 minutes \(agent report\), because 15 left the room half empty\. Replaces d-1\./);
      expect(after).not.toMatch(/hold seats for 15 minutes|Disputes/);
    }
  });

  it("does not let a first save made the old way replace what the person pinned", async () => {
    vi.stubEnv("HYPHER_NEW_PROJECT_LEDGER_MODE", "");
    const w = await world();
    await asOwner(w, patchCapture, { id: await note(w, "Hold seats for 15 minutes"), pinnedAsDecision: true, timestamp: 50 });
    vi.stubEnv("HYPHER_NEW_PROJECT_LEDGER_MODE", "on");
    const decision = { decision: "Hold seats for 10 minutes", reason: "15 left the room half empty", supersedes: "Hold seats for 15 minutes", sourceRefs: [proposal().sources[0].ref] };
    expect(await w.save(proposal({ decisions: [decision], repo: repoAt("main") }), { base: 0 })).toMatchObject({ ok: false, code: "invalid", error: expect.stringContaining("requires an approved, sourced decision") });
    expect(w.handoffs()).toEqual([]);
  });

  it("does not let a first save made the old way take the approval from a decision it carries", async () => {
    const w = await world();
    await note(w, "TODO: the empty state is still broken on the seats page.");
    await asOwner(w, patchCapture, { id: await note(w, "Hold seats for 15 minutes", 20), pinnedAsDecision: true, timestamp: 50 });
    const { proposal: shown, revision } = await w.resume();
    const decisions = shown.decisions.map((item: object) => ({ ...item, status: "reported" }));
    expect(await w.save({ ...shown, decisions, repo: repoAt("main") }, { base: revision })).toMatchObject({ ok: false, code: "invalid", error: expect.stringContaining("cannot be downgraded") });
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

describe("whatever the person wrote, pinned, withdrew, retired, or set in the form, in any order", () => {
  /** Each note the person may write, and what an agent must be told of it. */
  const NOTE_SAYS: [string, string[]][] = [
    ["Students can hold a class seat while they pay.", []],
    ["TODO: the empty state is broken.", ["the empty state is broken"]],
    ["Next: wire up the seat timer", ["wire up the seat timer"]],
    ["Next: FILL: the store address", ["fill: the store address"]],
    ["Don't add a second payment provider.", ["don't add a second payment provider"]],
    ["Students pay online. Don't add a second payment provider.", ["don't add a second payment provider"]],
    ["Never store card numbers.", ["never store card numbers"]],
    ["Constraint: one page. It is for phones.", ["one page"]],
    ["We decided to hold seats for 15 minutes.", ["we decided to hold seats for 15 minutes"]],
    ["Decision: We decided to hold seats for 15 minutes.", ["we decided to hold seats for 15 minutes"]],
    ["Decision: email a receipt", ["email a receipt"]],
    ["Blocker: waiting on the Stripe keys", ["waiting on the stripe keys"]],
    ["We chose Postgres. Don't use Redis. TODO: write the schema", ["we chose postgres", "don't use redis", "write the schema"]],
    ["Decision: We chose Postgres.", ["we chose postgres"]],
    ["When a hold expires, we need to email the student.", ["when a hold expires, we need to email the student"]],
  ];
  const says = new Map(NOTE_SAYS);
  const bare = (text: string) => text.toLowerCase().replace(/^(decision|constraint|blocker|todo|next):\s*/, "").replace(/\.$/, "");
  const memory = (ledgerNote: string) => linesOf(ledgerNote).join("\n").toLowerCase();

  it("shows what the ledger holds once, what was retired never, every task, and loses none of it to the first save", async () => {
    for (let turn = 1; turn <= 150; turn += 1) {
      let at = turn * 7919;
      const upTo = (max: number) => { at = (at * 1664525 + 1013904223) % 2 ** 32; return Math.floor((at / 2 ** 32) * max); };
      const w = await world();
      const ids: string[] = [];
      const steps: string[] = [];
      const some = NOTE_SAYS.filter(() => !upTo(3));
      const act = async (now: number) => {
        const live = w.fake.rows("ledgerItems").filter((row) => row.status !== "retired");
        const choice = upTo(10);
        const id = ids[upTo(ids.length)];
        const said = w.fake.rows("objects").find((row) => row._id === id)?.content;
        if (some.length && (choice < 5 || !id)) {
          const [text] = some[upTo(some.length)];
          ids.push(await note(w, text, now));
          steps.push(text);
        } else if (choice === 5 && id) {
          await asOwner(w, patchCapture, { id, pinnedAsDecision: true, timestamp: now });
          steps.push(`pin ${said}`);
        } else if (choice < 8 && id) {
          const change = [{ excludeFromPackets: true }, { stale: true }, { captureStatus: "archived" }][upTo(4)];
          if (change) await asOwner(w, patchCapture, { id, ...change, timestamp: now });
          else await asOwner(w, remove, { id: ids.splice(ids.indexOf(id), 1)[0] });
          steps.push(`${change ? JSON.stringify(change) : "delete"} ${said}`);
        } else if (choice === 8 && live.length) {
          const item = live[upTo(live.length)];
          await asOwner(w, retire, { projectId: w.projectId, itemId: item.displayId, reason: "No longer" });
          steps.push(`retire ${item.text}`);
        } else await asOwner(w, seed, { projectId: w.projectId, goal: "Ship class seats", nextAction: "Draw the timer", constraint: "", decision: "" });
      };
      // Some notes are older than the setting, so older than the ledger.
      vi.stubEnv("HYPHER_NEW_PROJECT_LEDGER_MODE", upTo(3) ? "on" : "");
      for (let n = 1 + upTo(8); n > 0; n -= 1) await act(100 - n);
      vi.stubEnv("HYPHER_NEW_PROJECT_LEDGER_MODE", "on");
      for (let n = upTo(3); n > 0; n -= 1) await act(200 - n);

      const first = await w.resume();
      const story = `turn ${turn}\n${steps.join("\n")}\n${first.ledgerNote}`;
      const text = memory(first.ledgerNote);
      const items = w.fake.rows("ledgerItems");
      const standing = w.fake.rows("objects").filter((row) => row.kind === "note" && !row.excludeFromPackets && !row.stale && row.captureStatus !== "archived");
      const inForce = [
        ...items.filter((row) => row.status !== "retired").map((row) => bare(row.text)),
        ...w.fake.rows("workstreams").flatMap((row) => row.blockers.map((item: { text: string }) => bare(item.text))),
      ];
      const others = [...inForce, ...standing.filter((row) => row.pinnedAsDecision && !items.some((item) => item.text === row.content)).map((row) => bare(row.content))];
      const refused = (words: string) => items.some((item) => item.retiredReason === "No longer" && item.text.toLowerCase().includes(words));
      for (const item of items) {
        const most = others.filter((words) => words.includes(bare(item.text))).length;
        const seen = text.split(bare(item.text)).length - 1;
        const said = standing.some((row) => row.content.toLowerCase().includes(bare(item.text)));
        if (item.status === "retired" && !most && (!said || refused(bare(item.text)))) expect(seen, `retired: ${item.text}\n${story}`).toBe(0);
        if (item.status !== "retired") expect(seen >= 1 && seen <= most, `${seen} times: ${item.text}\n${story}`).toBe(true);
      }
      for (const words of standing.flatMap((row) => says.get(row.content) ?? [])) {
        if (!refused(words)) expect(text, `said in a note: ${words}\n${story}`).toContain(words);
      }

      const goal = upTo(2) ? { goal: "Hold a seat while paying" } : {};
      expect(await record(w, [{ type: "seal", nextAction: "Write the tests", ...goal }], { base: first.revision }), story).toMatchObject({ ok: true });
      const after = (await w.resume()).ledgerNote;
      const blockers = first.proposal.blockers.filter((text: string) => !refused(bare(text)) && standing.some((row) => bare(row.content) === bare(text)));
      for (const words of [...first.proposal.constraints, ...first.proposal.unverified, ...blockers, ...first.proposal.decisions.map((item: { decision: string }) => item.decision)]) {
        if (!/^No decision/.test(words)) expect(memory(after), `after the first save: ${words}\n${story}\n${after}`).toContain(bare(words));
      }
      expect(after, story).not.toContain("Disputes");
    }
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

  it.each([[100, 1], [0, 51], [120, 60]])("stores %i plain decisions and %i pinned ones", async (plain, pinned) => {
    vi.stubEnv("HYPHER_NEW_PROJECT_LEDGER_MODE", "");
    const w = await world();
    await note(w, Array.from({ length: plain }, (_, n) => `We decided to use part ${n + 1}.`).join("\n") || "The seats page is calm.", 10);
    for (let n = 1; n <= pinned; n++) await asOwner(w, patchCapture, { id: await note(w, `Seat rule number ${n}`, 10 + n), pinnedAsDecision: true, timestamp: 100 + n });
    vi.stubEnv("HYPHER_NEW_PROJECT_LEDGER_MODE", "on");
    expect(await w.resume()).toMatchObject({ ok: true, revision: 0 });
    expect(await record(w, [seal()])).toMatchObject({ ok: true, revision: 1 });
    const stored = w.fake.rows("ledgerItems");
    expect(stored).toHaveLength(plain + pinned);
    expect(stored.filter((row) => row.status === "approved").map((row) => row.text).sort()).toEqual(Array.from({ length: pinned }, (_, n) => `Seat rule number ${n + 1}`).sort());
  });

  it("takes a v1 save that carries all it was shown, when a decision the ledger holds was not among the eight", async () => {
    vi.stubEnv("HYPHER_NEW_PROJECT_LEDGER_MODE", "");
    const w = await world();
    await note(w, Array.from({ length: 10 }, (_, n) => `We decided to use part ${n + 1}.`).join("\n"), 10);
    vi.stubEnv("HYPHER_NEW_PROJECT_LEDGER_MODE", "on");
    await note(w, "Decision: Open on Monday", 20);
    const { proposal: shown, revision } = await w.resume();
    expect(shown.decisions).toHaveLength(8);
    expect(JSON.stringify(shown)).not.toContain("Open on Monday");
    expect(await w.save({ ...shown, repo: repoAt("main") }, { base: revision })).toMatchObject({ ok: true, revision: 2 });
    const standing = w.fake.rows("ledgerItems").filter((row) => row.status !== "retired");
    expect(standing).toHaveLength(11);
    expect(standing.find((row) => row.text === "Open on Monday")).toMatchObject({ origin: "human" });
  });

  it("asks the database no more often for sixty pins than for one", async () => {
    const calls = async (pinned: number) => {
      vi.stubEnv("HYPHER_NEW_PROJECT_LEDGER_MODE", "");
      const w = await world();
      for (let n = 1; n <= pinned; n++) await asOwner(w, patchCapture, { id: await note(w, `Seat rule number ${n}`, 10 + n), pinnedAsDecision: true, timestamp: 100 + n });
      vi.stubEnv("HYPHER_NEW_PROJECT_LEDGER_MODE", "on");
      await w.resume();
      const resumed = w.fake.lastRun.calls;
      expect(await record(w, [seal()])).toMatchObject({ ok: true, revision: 1 });
      const saved = w.fake.lastRun.calls;
      expect(w.fake.rows("ledgerItems").filter((row) => row.status === "approved")).toHaveLength(pinned);
      return { resumed, saved };
    };
    expect(await calls(60), "a call may ask 4,096 times, and a project can have more pins than that leaves room for").toEqual(await calls(1));
  });

  const many = <T>(n: number, of: (n: number) => T) => Array.from({ length: n }, (_, i) => of(i));
  const plain = (n: number) => `Students saw seat ${n} on the page and liked it.`;
  it.each([
    ["hundreds of rules the ledger holds", 784, (size: number) => ({
      rules: many(12 * size, (n) => many(8, (i) => `Don't touch row ${n * 8 + i}.`).join("\n")),
      old: [...many(150 * size, (n) => ({ content: `TODO: paint seat ${n}` })), ...many(100 * size, (n) => ({ content: `Seat rule number ${n}`, pinnedAsDecision: true }))],
    })],
    ["a thousand short notes", 1, (size: number) => ({ rules: ["Don't use Redis."], old: many(250 * size, (n) => ({ content: plain(n) })) })],
    ["one long note", 1, (size: number) => ({ rules: ["Don't use Redis."], old: [{ content: many(625 * size, plain).join(" ") }] })],
  ])("takes no more than its share of time beside %s", async (_, total, notes) => {
    const cost = async (size: number) => {
      const w = await world();
      const { rules, old } = notes(size);
      for (const [n, row] of old.entries()) await w.fake.seed("objects", { userId: "u1", kind: "note", projectId: String(w.projectId), createdAt: 100 + n, modifiedAt: 100 + n, ...row });
      for (const [n, text] of rules.entries()) await note(w, text, 10 + n);
      const runs: number[] = [];
      for (let run = 0; run < 3; run++) {
        const before = process.cpuUsage();
        expect(await w.resume()).toMatchObject({ ok: true, revision: rules.length });
        const { user, system } = process.cpuUsage(before);
        runs.push(user + system);
      }
      return { w, least: Math.min(...runs) };
    };
    const [small, large] = [await cost(1), await cost(4)];
    expect(large.least / small.least, "four times as much takes about four times as long. Each line compared with each other one took eleven times or more").toBeLessThan(8);
    expect(await read(large.w, { section: "items", limit: 1 })).toMatchObject({ items: { total } });
  }, 60_000);

  it("reads no more saves for sixty notes the person wrote before the first agent came than for thirty", async () => {
    const saves = async (rules: number) => {
      const w = await world();
      for (let n = 1; n <= rules; n++) await note(w, `Don't touch row ${n}.`, 10 + n);
      expect(await record(w, [seal()], { base: rules })).toMatchObject({ ok: true });
      await w.resume();
      return w.fake.lastRun.reads.handoffs;
    };
    expect(await saves(60)).toBe(await saves(30));
  });

  it("shows each pinned note as one decision, also one of two sentences, a rule, or a task", async () => {
    vi.stubEnv("HYPHER_NEW_PROJECT_LEDGER_MODE", "");
    const w = await world();
    const pins = ["We chose Postgres.", "We chose Postgres. We will host it in Frankfurt.", "Don't use Redis.", "We need to verify every payment.", "Decision: We sell online only."];
    for (const [n, text] of pins.entries()) await asOwner(w, patchCapture, { id: await note(w, text, 10 + n), pinnedAsDecision: true, timestamp: 50 + n });
    vi.stubEnv("HYPHER_NEW_PROJECT_LEDGER_MODE", "on");
    const items = async () => (await w.resume()).ledgerNote.match(/[cdt]-\d+: .+?\)/g);
    const each = pins.map((text, n) => `d-${n + 1}: ${text.replace("Decision: ", "")} (approved; pinned decision)`).reverse();
    expect(await items()).toEqual(each);
    expect(await record(w, [seal()])).toMatchObject({ ok: true, revision: 1 });
    expect(await items()).toEqual(each);
  });
});

describe("what the person does with a note once the first save has stored what it says", () => {
  const PLAIN = "We decided to hold seats for 15 minutes. Don't add a second payment provider. We chose Postgres.";
  /** The notes are older than the setting, so the first save stores all they say. */
  const saved = async (...texts: (string | { pin: string })[]) => {
    vi.stubEnv("HYPHER_NEW_PROJECT_LEDGER_MODE", "");
    const w = await world();
    const ids: string[] = [];
    for (const [n, text] of texts.entries()) {
      ids.push(await note(w, typeof text === "string" ? text : text.pin, 10 + n));
      if (typeof text !== "string") await change(w, ids[n], { pinnedAsDecision: true });
    }
    vi.stubEnv("HYPHER_NEW_PROJECT_LEDGER_MODE", "on");
    expect(await record(w, [seal()])).toMatchObject({ ok: true, revision: 1 });
    return { w, ids };
  };
  const inForce = (w: World) => w.fake.rows("ledgerItems").filter((row) => row.projectId === w.projectId && row.status !== "retired").map((row) => row.text).sort();
  const edit = (w: World, id: string, content: string) => asOwner(w, put, { id, kind: "note", content, modifiedAt: 3_000 });
  const change = (w: World, id: string, patch: Record<string, unknown>) => asOwner(w, patchCapture, { id, ...patch, timestamp: 3_000 });

  it.each([
    ["exclude", (w: World, id: string) => change(w, id, { excludeFromPackets: true })],
    ["archive", (w: World, id: string) => change(w, id, { captureStatus: "archived" })],
    ["mark as stale", (w: World, id: string) => change(w, id, { stale: true })],
    ["delete", (w: World, id: string) => asOwner(w, remove, { id })],
    ["move", async (w: World, id: string) =>
      asOwner(w, assign, { id, projectId: await w.fake.seed("objects", { userId: "u1", kind: "project", name: "Other", createdAt: 1, modifiedAt: 1 }), timestamp: 3_000 })],
  ])("shows agents nothing of a note they %s, unless another note says it", async (_what, leave) => {
    const { w, ids } = await saved(PLAIN, "We chose Postgres.");
    await leave(w, ids[0]);
    expect(inForce(w)).toEqual(["We chose Postgres."]);
    expect(linesOf((await w.resume()).ledgerNote).join()).not.toMatch(/15 minutes|second payment provider/);
  });

  it("shows only the new words of a note they reword", async () => {
    const { w, ids } = await saved("Decision: Use Stripe", "Constraint: one page", PLAIN);
    await edit(w, ids[0], "Decision: Use Adyen");
    await edit(w, ids[1], "Constraint: two pages");
    await edit(w, ids[2], PLAIN.replace("We chose Postgres.", "Postgres or SQLite, to be seen."));
    expect(inForce(w)).toEqual(["Don't add a second payment provider.", "Use Adyen", "We decided to hold seats for 15 minutes.", "two pages"]);
    const item = (text: string) => w.fake.rows("ledgerItems").find((row) => row.text === text);
    expect(item("Use Adyen")?.supersedes).toBe(item("Use Stripe")?.displayId);
  });

  it("keeps all of it, without a new revision, when they only sort, tag, or save the note again", async () => {
    const texts = ["Decision: Use Stripe", "Constraint: one page", PLAIN, Array.from({ length: 10 }, (_, n) => `Don't paint row ${n}.`).join(" "), "Use Vercel"];
    const { w, ids } = await saved(...texts.slice(0, 4), { pin: texts[4] });
    const before = inForce(w);
    expect(before).toHaveLength(16);
    for (const [n, id] of ids.entries()) {
      await change(w, id, { captureStatus: "sorted" });
      await edit(w, id, texts[n]);
    }
    expect(inForce(w)).toEqual(before);
    expect((await w.resume()).revision).toBe(1);
  });

  it("keeps a rule from the start form in Pulse when they sort its note, until they reword it", async () => {
    const w = await world();
    await asOwner(w, seed, { projectId: w.projectId, goal: "Ship class seats", nextAction: "Draw the timer", constraint: "One page" });
    expect(await record(w, [seal()], { base: 1 })).toMatchObject({ ok: true });
    const [id] = w.fake.rows("objects").filter((row) => row.content === "One page").map((row) => row._id);
    await change(w, id, { captureStatus: "sorted" });
    expect(inForce(w)).toEqual(["One page"]);
    await edit(w, id, "Two pages");
    expect(inForce(w)).toEqual(["Two pages"]);
  });

  it("keeps a decision another note says when they pin one of the two and delete it later", async () => {
    const { w, ids } = await saved("We chose Postgres. Maya agreed.", "We chose Postgres.");
    await change(w, ids[0], { pinnedAsDecision: true });
    expect(inForce(w)).toEqual(["We chose Postgres.", "We chose Postgres. Maya agreed."]);
    await asOwner(w, remove, { id: ids[0] });
    expect(inForce(w)).toEqual(["We chose Postgres."]);
  });

  it.each([
    ["a sentence of an ordinary note", PLAIN, "reported"],
    ["a second pinned note", { pin: "We chose Postgres." }, "approved"],
  ])("keeps a decision they pinned before the first save when they delete that note and %s still says it", async (_what, other, status) => {
    const { w } = await saved(other, { pin: "We chose Postgres." });
    const pinned = () => w.fake.rows("ledgerItems").find((row) => row.text === "We chose Postgres.");
    await asOwner(w, remove, { id: pinned()?.approvedVia });
    expect(pinned()).toMatchObject({ kind: "decision", status });
  });

  it("approves only the new words of a pinned note they reword, also when a rule of theirs has the old ones", async () => {
    const { w, ids } = await saved("Constraint: Use Stripe", "Decision: Use Stripe");
    await change(w, ids[1], { pinnedAsDecision: true });
    await edit(w, ids[1], "Decision: Use Adyen");
    const items = w.fake.rows("ledgerItems").filter((row) => row.status !== "retired").map((row) => [row.kind, row.text, row.status]);
    expect(items.sort()).toEqual([["constraint", "Use Stripe", "reported"], ["decision", "Use Adyen", "approved"]]);
  });

  it("takes back a note of more lines than an agent can send in one call, or pins it", async () => {
    const rules = Array.from({ length: 120 }, (_, n) => `Don't paint row ${n}.`).join("\n");
    for (const leave of [(w: World, id: string) => asOwner(w, remove, { id }), (w: World, id: string) => change(w, id, { pinnedAsDecision: true })]) {
      const { w, ids } = await saved(rules, "We chose Postgres.");
      expect(inForce(w)).toHaveLength(121);
      expect(await record(w, Array.from({ length: 51 }, (_, n) => ({ type: "blocker.add", text: `Row ${n} is wet.` })))).toMatchObject({ ok: false });
      await leave(w, ids[0]);
      expect(inForce(w).filter((text) => !/^Don't paint row 0\. Don't paint row 1\./.test(text))).toEqual(["We chose Postgres."]);
    }
  });

  it("holds words that two notes end differently once", async () => {
    for (const [notes, status] of [
      [["We chose Postgres.", "We chose Postgres"], "reported"],
      [["We chose Postgres.", { pin: "We chose Postgres" }], "approved"],
      [[{ pin: "We chose Postgres." }, { pin: "We chose Postgres" }], "approved"],
    ] as const) {
      const { w } = await saved(...notes);
      expect(w.fake.rows("ledgerItems"), JSON.stringify(notes)).toMatchObject([{ kind: "decision", status }]);
    }
  });

  it("holds a note they pin as the one decision it is then", async () => {
    const { w, ids } = await saved(PLAIN);
    await change(w, ids[0], { pinnedAsDecision: true });
    expect(w.fake.rows("ledgerItems").filter((row) => row.status !== "retired")).toMatchObject([{ kind: "decision", text: PLAIN, status: "approved" }]);
  });
});

describe("more notes of one kind than a v1 handoff can list", () => {
  const TEN = Array.from({ length: 10 }, (_, n) => n + 1);
  const words = (text: string) => text.replace(/^\w+: /, "");
  /** Every task, rule, blocker, and decision the ledger answers a reader with. Ten fit on one page. */
  const everything = async (w: World) => JSON.stringify([await read(w, { section: "items" }), await read(w, { section: "workstreams" })]);

  it.each([
    ["a task", "Unverified", (n: number) => `TODO: paint seat number ${n}`],
    ["a rule", "Constraints", (n: number) => `Constraint: keep row number ${n} free`],
    ["a blocker", "Blockers", (n: number) => `Blocker: waiting on key number ${n}`],
    ["a decision", "Decisions", (n: number) => `Decision: sell zone number ${n} first`],
    ["a task without a label", "Unverified", (n: number) => `We need to paint seat number ${n}.`],
    ["a decision without a label", "Decisions", (n: number) => `We decided to sell zone number ${n} first.`],
  ])("loses none when each is %s, and shows the newest first", async (_kind, list, text) => {
    for (const mode of ["", "on"]) {
      vi.stubEnv("HYPHER_NEW_PROJECT_LEDGER_MODE", mode);
      const w = await world();
      for (const n of TEN) await note(w, text(n), 10 + n);
      vi.stubEnv("HYPHER_NEW_PROJECT_LEDGER_MODE", "on");
      const check = async (when: string) => {
        const shown = linesOf((await w.resume()).ledgerNote).find((line) => line.startsWith(list))!;
        const at = TEN.map((n) => shown.search(new RegExp(`number ${n}\\b`))).filter((index) => index >= 0);
        expect(at.length, `${when}\n${shown}`).toBeGreaterThanOrEqual(8);
        expect(at, `${when}: the newest comes first\n${shown}`).toEqual([...at].sort((a, b) => b - a));
        expect(shown.includes(words(text(1))) || /\(2 more: read them all with/.test(shown), `${when}\n${shown}`).toBe(true);
        const all = await everything(w);
        for (const n of TEN) expect(all, `${when}, with the setting ${mode || "unset"} while they wrote`).toContain(words(text(n)));
      };
      await check("before the first save");
      expect(await record(w, [seal()], { base: (await w.resume()).revision })).toMatchObject({ ok: true });
      await check("after it");
    }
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
