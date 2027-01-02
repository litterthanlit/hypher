/**
 * M2 slice 6, through the real route handlers and the real Convex handlers on the strict in-memory Convex
 * (shared/ledgerRouteWorld.ts): what the CLI's `seal` sends in a project whose ledger is on is accepted
 * by `/api/mcp` as it is, lands where the design says, and is answered in the words the agent reads.
 * The pure mapping is tested in shared/ledgerSeal.test.ts; this holds it to the real server.
 *
 * The rehearsal's `parallel` check (script/baton/checks.mjs) plays the same two sessions through the real
 * CLI, in two git worktrees, against a stub made from the same pure code.
 */
import { NextRequest } from "next/server";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { findItem, workstreamOf } from "../../../../shared/ledgerFold";
import { API_KEY, routeWorld, type RouteWorld } from "../../../../shared/ledgerRouteWorld";
import { composeLedgerNote } from "../../../../shared/ledgerNoteLocal";
import {
  checkLedgerCall,
  describeLedgerSave,
  isUnknownToolError,
  LEDGER_NOT_ON_CODE,
  planLedgerSeal,
  type DecisionItem,
  type LedgerSealInput,
} from "../../../../shared/ledgerSeal";
import { proposal, repoAt } from "../../../../shared/ledgerWorld";

const holder = vi.hoisted(() => ({ current: null as null | RouteWorld }));

vi.mock("@clerk/nextjs/server", () => ({
  auth: vi.fn(async () => ({ userId: null, getToken: async () => null })),
}));
vi.mock("convex/nextjs", () => ({
  fetchAction: (ref: unknown, args: unknown, options?: unknown) => holder.current!.fetchAction(ref, args, options as never),
  fetchQuery: (ref: unknown, args: unknown) => holder.current!.fetchQuery(ref, args),
  fetchMutation: (ref: unknown) => holder.current!.fetchMutation(ref),
}));
vi.mock("../../../../convex/lib/rateLimit", () => ({ ratelimitConvex: vi.fn(async () => true) }));

beforeAll(async () => {
  await Promise.all([import("./route"), import("../cli/ledger/route")]);
}, 60_000);

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

type Tool = { status: number; structured: Record<string, any>; text: string; error?: { message: string } };

async function mcp(tool: string, args: Record<string, unknown>): Promise<Tool> {
  const { POST } = await import("./route");
  const response = await POST(new NextRequest("https://www.hypher.app/api/mcp", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${API_KEY}`, "user-agent": "hypher-cli/0.2.0" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: tool, arguments: args } }),
  }));
  const body = await response.json() as { result?: { structuredContent?: Record<string, any>; content?: Array<{ text: string }> }; error?: { message: string } };
  return { status: response.status, structured: body.result?.structuredContent ?? {}, text: body.result?.content?.[0]?.text ?? "", error: body.error };
}

async function cliLedger(query: Record<string, string>) {
  const { GET } = await import("../cli/ledger/route");
  const url = new URL("https://www.hypher.app/api/cli/ledger");
  for (const [name, value] of Object.entries(query)) url.searchParams.set(name, value);
  const response = await GET(new NextRequest(url, { headers: { authorization: `Bearer ${API_KEY}` } }));
  return { status: response.status, body: await response.json() as Record<string, any> };
}

const SESSION = (agent: string, branch: string) => `${agent} session on ${branch}, 2026-10-20 09:30 UTC`;
const TREE = "b".repeat(40);
const NOW = Date.parse("2026-10-20T09:30:10Z");

/** A project that saved once the v1 way (two decisions, a constraint, a goal) and was switched to `on`. */
async function onProject() {
  const r = await routeWorld();
  holder.current = r;
  await r.w.setMode("shadow");
  const first = proposal({
    constraints: ["No new payment provider"],
    decisions: [
      { decision: "Accounts required in v1", reason: "Simpler fraud checks", sourceRefs: ["codex-session"] },
      { decision: "Keep guest checkout", reason: "User said so", sourceRefs: ["codex-session"] },
    ],
  });
  expect(await r.w.save(first, { source: "codex", base: 0, key: "k-1" })).toMatchObject({ ok: true, revision: 1 });
  await r.w.drain();
  const switched = await r.w.setMode("on");
  if (!switched.ok) throw new Error(switched.error);
  return r;
}

/** What the CLI does for a seal, up to the request: plan, check, send; then the words the agent reads. */
async function cliSeal(seal: Partial<LedgerSealInput> & { nextAction: string }, over: { agent?: string; branch?: string; base: number; labeled?: boolean; now?: number; decisions?: DecisionItem[] }) {
  const agent = over.agent ?? "claude-code";
  const branch = over.branch ?? "main";
  const prior = { goal: "Ship guest checkout", constraints: ["No new payment provider"], decisions: [{ decision: "Accounts required in v1", reason: "Simpler fraud checks", sourceRefs: [] }, { decision: "Keep guest checkout", reason: "User said so", sourceRefs: [] }] };
  const planned = planLedgerSeal({ seal, prior, labeled: over.labeled ?? false, sessionRef: SESSION(agent, branch), tree: TREE, now: over.now ?? NOW, decisions: over.decisions });
  if (!planned.ok) throw new Error(JSON.stringify(planned));
  const checked = checkLedgerCall({ source: agent, projectId: "p1", baseRevision: over.base, repo: repoAt(branch), ops: planned.ops, labels: planned.labels });
  if (!checked.ok) throw new Error(checked.error);
  const { projectId: _projectId, ...args } = checked.args;
  const answer = await mcp("record_ops", args);
  expect(answer.status).toBe(200);
  // The questions are in the answer itself: the CLI reads nothing after a save.
  const text = answer.structured.ok === true
    ? describeLedgerSave({ answer: answer.structured as never, labels: planned.labels, base: over.base, projectName: "Hypher", branch })
    : String(answer.structured.error);
  return { answer, text, planned, args };
}

describe("a seal in a project whose ledger is on", () => {
  it("is accepted as it is, lands on the branch's workstream and in the ledger, and is answered in plain words", async () => {
    const r = await onProject();
    const { answer, text } = await cliSeal({
      nextAction: "Wire the tax table",
      goal: "Ship guest checkout",
      decisions: [{ decision: "Tax is computed on the server", why: "Rates change by region" }],
      constraints: ["Keep the CLI offline"],
      open: ["Write the tax tests"],
      unverified: ["Rounding on discounted carts"],
      completed: ["Cart totals"],
      blockers: ["Tax table missing"],
      evidence: [{ command: "npm test", exitCode: 1 }],
    }, { base: 1 });
    expect(answer.structured).toMatchObject({ ok: true, code: "recorded", revision: 2, counts: { applied: 8 } });
    // The condition travels with the link, even to older CLIs that add their own prompt.
    expect(text.split("\n")).toEqual([
      'Saved ledger revision 2 for "Hypher" (branch main): 8 applied. Memory did not transfer code.',
      expect.stringMatching(/^Share this link only if the user made the choice in chat or needs to decide\. Approve d-3\? https:\/\/www\.hypher\.app\/approve\/[^ ]+\/d-3 shows the exact words with one button\./),
    ]);

    const state = r.w.state();
    expect(findItem(state, "d-3")).toMatchObject({ text: "Tax is computed on the server", status: "reported", origin: "agent", sourceRefs: [SESSION("claude-code", "main")] });
    expect(findItem(state, "c-2")).toMatchObject({ text: "Keep the CLI offline" });
    const ws = workstreamOf(state, "main")!;
    expect(ws).toMatchObject({ goal: "Ship guest checkout", nextActions: [{ text: "Wire the tax table" }] });
    expect(ws.tasks.map((task) => `${task.text}:${task.status}`).sort()).toEqual(["Cart totals:done", "Rounding on discounted carts:unverified", "Tests not run:unverified", "Write the tax tests:open"]); // "Tests not run" is from the v1 seed: a list left out removes nothing
    expect(ws.blockers.map((blocker) => blocker.text)).toEqual(["Tax table missing"]);
    expect(ws.evidence).toMatchObject([{ command: "npm test", exitCode: 1, tree: TREE, capturedBy: "agent" }]);
    // Every op is an agent's: the CLI cannot say otherwise.
    expect(r.w.fake.rows("handoffOps").filter((row) => row.revision === 2).every((row) => row.origin === "agent" && row.actor.agent === "claude-code" && row.actor.clientVersion === "0.2.0")).toBe(true);
  });

  it("replays an identical save within the minute, and says nothing was added", async () => {
    await onProject();
    const seal = { nextAction: "Wire the tax table", decisions: [{ decision: "Tax is computed on the server", why: "Rates change" }], completed: ["Cart totals"], evidence: [{ command: "npm test", exitCode: 0 }] };
    const first = await cliSeal(seal, { base: 1 });
    const again = await cliSeal(seal, { base: 1, now: NOW + 20_000 });
    expect(first.answer.structured).toMatchObject({ code: "recorded", revision: 2 });
    expect(again.answer.structured).toMatchObject({ code: "already-recorded", revision: 2, replay: true });
    expect(again.text).toContain("This save was already recorded; nothing was added.");
    // A minute later the check carries a new time, so it is a new call.
    const later = await cliSeal(seal, { base: 1, now: NOW + 70_000 });
    expect(later.answer.structured).toMatchObject({ code: "recorded", revision: 3 });
  });

  it("replaces a decision by its ID and by its words (the ID read once from the route), and a new decision beside it", async () => {
    const r = await onProject();
    const byId = await cliSeal({ nextAction: "Go on", decisions: [{ decision: "Guest checkout only", why: "Accounts block the pilot", replaces: "d-1" }] }, { base: 1 });
    expect(byId.answer.structured.counts).toMatchObject({ applied: 2 });
    expect(findItem(r.w.state(), "d-1")).toMatchObject({ status: "retired" });

    const listed = await cliLedger({ section: "items", kind: "decision", limit: "100", projectId: String(r.w.projectId), branch: "main" });
    expect(listed.body).toMatchObject({ ok: true, ledgerOn: true });
    const items = (listed.body.items.list as Array<{ id: string; text: string }>).map(({ id, text }) => ({ id, text }));
    // The retired one is not offered; the active ones are, newest first.
    expect(items.map((item) => item.id)).toEqual(["d-3", "d-2"]);
    const byWords = await cliSeal({ nextAction: "Go on", decisions: [{ decision: "Guests keep a cart for a day", why: "Pilot feedback", replaces: "keep guest checkout" }] }, { base: 2, decisions: items });
    expect(byWords.answer.structured.counts).toMatchObject({ applied: 2 });
    expect(findItem(r.w.state(), "d-2")).toMatchObject({ status: "retired", supersededBy: ["d-4"] });
  });

  it("tells the second session its decision merged, its replacement is disputed, and what to ask (from the answer, with no read after the save), and keeps each branch's next action", async () => {
    const r = await onProject();
    // Both sessions read revision 1 and work on their own branch.
    const a = await cliSeal({
      nextAction: "A: wire the tax table",
      decisions: [{ decision: "Tax is computed on the server", why: "Rates change" }, { decision: "Round at the cart total", why: "No drift" }, { decision: "Guest checkout only", why: "Accounts block the pilot (A)", replaces: "d-1" }],
    }, { agent: "claude-code", branch: "feat/a", base: 1, labeled: true });
    expect(a.answer.structured).toMatchObject({ revision: 2, counts: { applied: 4 } });
    expect(a.text.split("\n").slice(1)).toEqual([expect.stringContaining("Share this link only if the user made the choice in chat or needs to decide. Approve d-3, d-4, d-5?")]);

    const b = await cliSeal({
      nextAction: "B: write the receipt email",
      decisions: [{ decision: "Tax is computed on the server", why: "Same, from B" }, { decision: "Accounts later", why: "Accounts block the pilot (B)", replaces: "d-1" }],
    }, { agent: "codex", branch: "feat/b", base: 1, labeled: true, now: NOW + 5_000 });
    // The server tells the second writer that its replacement is disputed, and what to ask: the answer carries it.
    expect(b.answer.structured).toMatchObject({ revision: 3, counts: { applied: 1, merged: 1, disputed: 1 } });
    expect(b.answer.structured.ask).toEqual([expect.stringContaining("Claims on d-1 disagree"), expect.stringContaining("Approve d-3, d-6?")]);
    const lines = b.text.split("\n");
    expect(lines[0]).toBe('Saved ledger revision 3 for "Hypher" (branch feat/b): 1 applied, 1 merged, 1 disputed. Memory did not transfer code.');
    expect(lines).toContain('- decision "Tax is computed on the server": merged into d-3');
    expect(lines).toContain('- decision "Accounts later": disputed on d-1; your proposal is d-6');
    expect(lines).toContain('Ask the user: Claims on d-1 disagree: d-6 "Accounts later"; d-5 "Guest checkout only". Ask the user which one stands, and do not act on d-1 until they say.');
    expect(lines[lines.length - 1]).toBe("Other changes landed since this session read the ledger (revision 1; it is now 3). Run `hypher resume` to read them before you save again.");
    // The first writer, whose replacement was alone when it landed, has nothing to ask.
    expect(a.text).not.toContain("disagree");

    const state = r.w.state();
    expect(findItem(state, "d-1")).toMatchObject({ status: "retired" });
    expect(findItem(state, "d-5")).toMatchObject({ text: "Guest checkout only", status: "disputed" });
    expect(findItem(state, "d-6")).toMatchObject({ text: "Accounts later", status: "disputed" });
    expect(state.items.filter((item) => item.text === "Tax is computed on the server")).toHaveLength(1);
    expect(workstreamOf(state, "feat/a")).toMatchObject({ goal: "Ship guest checkout", nextActions: [{ text: "A: wire the tax table" }] });
    expect(workstreamOf(state, "feat/b")).toMatchObject({ goal: "Ship guest checkout", nextActions: [{ text: "B: write the receipt email" }] });
  });

  it("answers a raw op that does not apply with its reason, and an op type it does not know as not applied", async () => {
    const r = await onProject();
    const { answer, text } = await cliSeal({
      nextAction: "Go on",
      ops: [{ type: "decision.retire", id: "d-77", reason: "Gone" }, { type: "idea.defer", text: "A canvas, later" }, { type: "decision.retire", id: "d-2", reason: "Out of scope" }],
    }, { base: 1 });
    expect(answer.structured).toMatchObject({ ok: true, counts: { applied: 2, refused: 1, unsupported: 1 } });
    const lines = text.split("\n");
    expect(lines[0]).toBe('Saved ledger revision 2 for "Hypher" (branch main): 2 applied, 1 refused, 1 unsupported. Memory did not transfer code.');
    expect(lines).toContain("- ops[0] decision.retire: refused. d-77 is not a known decision");
    expect(lines).toContain('- ops[1] idea.defer: not applied. This Hypher does not know the op type "idea.defer"; it is kept in the log.');
    expect(findItem(r.w.state(), "d-2")).toMatchObject({ status: "retired", retiredReason: "Out of scope" });
  });
});

describe("what the CLI keys its fallback on", () => {
  it("is the code a project whose ledger is not on answers record_ops with, and writes nothing", async () => {
    const r = await routeWorld();
    holder.current = r;
    await r.w.setMode("shadow");
    expect(await r.w.save(proposal(), { source: "codex", base: 0, key: "k-1" })).toMatchObject({ ok: true, revision: 1 });
    const before = r.w.fake.dump();
    const answer = await mcp("record_ops", { source: "claude-code", baseRevision: 1, repo: repoAt("main"), ops: [{ type: "seal", nextAction: "Go on" }] });
    expect(answer.structured).toMatchObject({ ok: false, code: "ledger-not-on" });
    expect(answer.structured.code).toBe(LEDGER_NOT_ON_CODE);
    expect(r.w.fake.dump()).toEqual(before);
  });

  it("is the message an older server gives for a tool it does not have", async () => {
    await onProject();
    // A write tool the server does not have is "unknown-tool" with code -32000, which the CLI's check recognizes.
    const answer = await mcp("record_everything", { x: 1 });
    expect(answer.error?.message).toMatch(/unknown/i);
    expect(isUnknownToolError("unknown-tool", -32000)).toBe(true);
  });
});

describe("the first save in a project that starts on the ledger", () => {
  beforeEach(() => vi.stubEnv("HYPHER_NEW_PROJECT_LEDGER_MODE", "on"));
  afterEach(() => vi.unstubAllEnvs());

  async function newProject() {
    const r = await routeWorld();
    holder.current = r;
    const resumed = await mcp("prepare_handoff", { destination: "claude-code", currentRepo: repoAt("main") });
    expect(resumed.structured).toMatchObject({ ok: true, code: "prepared", revision: 0, ledgerNote: expect.stringContaining("no handoff saved yet") });
    expect(resumed.structured.receiptId).toBeUndefined();
    return { r, resumed };
  }

  it("takes what the CLI sends, open work included, and then a replacement by the number the answer gave", async () => {
    const { r, resumed } = await newProject();
    const first = await cliSeal({ nextAction: "Write the tests", goal: "Hold a seat", decisions: [{ decision: "Hold 15 minutes", why: "Long enough to pay" }], open: ["Tests"] }, { base: resumed.structured.revision, decisions: [] });
    expect(first.answer.structured).toMatchObject({ ok: true, code: "recorded", revision: 1, results: expect.arrayContaining([expect.objectContaining({ type: "decision.add", status: "applied", id: "d-1" })]) });
    const second = await cliSeal({ nextAction: "Write the tests", decisions: [{ decision: "Hold 10 minutes", why: "People asked", replaces: "d-1" }] }, { base: 1, decisions: [{ id: "d-1", text: "Hold 15 minutes" }] });
    expect(second.answer.structured).toMatchObject({ ok: true, revision: 2, results: expect.arrayContaining([expect.objectContaining({ type: "decision.supersede", status: "applied", id: "d-2" })]) });
    expect(workstreamOf(r.w.state(), "main")).toMatchObject({ tasks: [{ text: "Tests", status: "open" }] });
  });

  it("is the same through the hosted seal, and read_ledger shows the same note before it", async () => {
    const { resumed } = await newProject();
    const read = await mcp("read_ledger", { projectId: resumed.structured.projectId, branch: "main" });
    expect(read.structured).toMatchObject({ ok: true, ledgerOn: true, revision: 0, note: resumed.structured.ledgerNote });
    const sealed = await mcp("seal", { source: "codex", repo: repoAt("main"), goal: "Hold a seat", nextAction: "Write the tests", open: ["Tests"] });
    expect(sealed.structured).toMatchObject({ ok: true, revision: 1 });
    const next = await mcp("prepare_handoff", { destination: "claude-code", currentRepo: repoAt("main") });
    expect(next.structured.ledgerNote).toMatch(/Goal: Hold a seat\n[^]*Open: Tests\.\n[^]*Next: Write the tests\./);
  });
});

describe("the note the CLI shows, from the real server note", () => {
  it("is the real prepare_handoff note with the CLI's changes, from the field the structured answer carries", async () => {
    await onProject();
    await cliSeal({ nextAction: "Wire the tax table", decisions: [{ decision: "Tax is computed on the server", why: "Rates change" }] }, { base: 1 });
    const resumed = await mcp("prepare_handoff", { destination: "claude-code", currentRepo: repoAt("main") });
    const field = resumed.structured.ledgerNote as string;
    expect(typeof field).toBe("string");
    const composed = composeLedgerNote({ serverNote: field, verdict: { kind: "identical", stop: false }, now: Date.now(), acknowledge: "call the `acknowledge` tool" });
    expect(composed).toContain("Tree: matches the handoff exactly.");
    expect(composed).not.toContain("Tree: not checked here");
    expect(composed).not.toContain("Send small changes with the record_ops tool");
    expect(composed).toContain("Once you have read this, call the `acknowledge` tool. Save with the `seal` tool or `hypher seal`, not `record_ops`.");
    expect(composed).toContain("d-3: Tax is computed on the server");
    expect(composed.split("\n").at(-2)).toBe("Next: Wire the tax table.");
  });
});
