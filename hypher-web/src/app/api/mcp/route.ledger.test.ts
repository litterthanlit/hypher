/**
 * M2 slice 5, through the real route handlers and the real Convex handlers on the strict in-memory
 * Convex (shared/ledgerRouteWorld.ts): `record_ops` on /api/mcp and on /api/agent/events, the approval
 * check, the ledger read tool and /api/cli/ledger, and the note in the Brief and in `prepare_handoff`.
 * Section F rows 1 to 7 and 9 to 11, with two agents in both orders where the design says "either order".
 *
 * Modes off and shadow are proved unchanged in convex/ledgerModeParity.test.ts (stored rows and Convex
 * answers) and src/lib/ledgerBriefParity.test.ts (the Brief and the MCP text), against recordings made
 * before this slice.
 */
import { NextRequest } from "next/server";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { parseHandoffProposal as parseHandoffProposalOfCli } from "../../../../../packages/hypher-cli/vendor/structuredHandoff.mjs";
import { activeItems, findItem, workstreamOf, type LedgerState } from "../../../../shared/ledgerFold";
import { API_KEY, OTHER_KEY, routeWorld, type RouteWorld } from "../../../../shared/ledgerRouteWorld";
import { NOTE_BUDGET } from "../../../../shared/handoffNote";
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

// Loading a route takes seconds on a busy machine. Load all three once here, so that cost does not
// land inside whichever test calls a route first and push it past its timeout.
beforeAll(async () => {
  await Promise.all([import("./route"), import("../agent/events/route"), import("../cli/ledger/route")]);
}, 60_000);

let savedOAuthSecret: string | undefined;
beforeEach(() => {
  savedOAuthSecret = process.env.HYPHER_OAUTH_CONSENT_SECRET;
  process.env.HYPHER_OAUTH_CONSENT_SECRET = "test-oauth-consent-secret-at-least-32-bytes";
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  if (savedOAuthSecret === undefined) delete process.env.HYPHER_OAUTH_CONSENT_SECRET;
  else process.env.HYPHER_OAUTH_CONSENT_SECRET = savedOAuthSecret;
});

// ---- Callers ---------------------------------------------------------------------------------

type Tool = { status: number; ok?: boolean; structured: Record<string, any>; text: string; error?: { message: string } };

async function mcp(tool: string, args: Record<string, unknown>, key: string = API_KEY): Promise<Tool> {
  const { POST } = await import("./route");
  const response = await POST(new NextRequest("https://www.hypher.app/api/mcp", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${key}`, "user-agent": "hypher-cli/0.1.8" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: tool, arguments: args } }),
  }));
  const body = await response.json() as { result?: { structuredContent?: Record<string, any>; content?: Array<{ text: string }> }; error?: { message: string } };
  return { status: response.status, structured: body.result?.structuredContent ?? {}, text: body.result?.content?.[0]?.text ?? "", error: body.error };
}

async function events(payload: unknown, key: string = API_KEY) {
  const { POST } = await import("../agent/events/route");
  const response = await POST(new Request("https://www.hypher.app/api/agent/events", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${key}`, "user-agent": "hypher-cli/0.1.8" },
    body: JSON.stringify(payload),
  }));
  return { status: response.status, body: await response.json() as Record<string, any> };
}

async function cliLedger(query: Record<string, string>, key: string = API_KEY) {
  const { GET } = await import("../cli/ledger/route");
  const url = new URL("https://www.hypher.app/api/cli/ledger");
  for (const [name, value] of Object.entries(query)) url.searchParams.set(name, value);
  const response = await GET(new NextRequest(url, { headers: { authorization: `Bearer ${key}` } }));
  return { status: response.status, body: await response.json() as Record<string, any> };
}

// ---- Worlds ----------------------------------------------------------------------------------

const decisionAdd = (text: string, reason = "Because it was agreed.") => ({ type: "decision.add", text, reason });
const constraintAdd = (text: string) => ({ type: "constraint.add", text });

/** A project that saved once in shadow, was caught up and clean, and was switched to `on`: revision 1, d-1 and c-1, branch main. */
async function onProject(first = proposal({ constraints: ["No new payment provider"] })) {
  const r = await routeWorld();
  holder.current = r;
  await r.w.setMode("shadow");
  expect(await r.w.save(first, { source: "codex", base: 0, key: "k-1" })).toMatchObject({ ok: true, revision: 1 });
  await r.w.drain();
  const switched = await r.w.setMode("on");
  if (!switched.ok) throw new Error(switched.error);
  return r;
}

type Ops = unknown[];
const record = (source: string, ops: Ops, extra: Record<string, unknown> = {}, branch = "main", key: string = API_KEY) =>
  mcp("record_ops", { source, baseRevision: 1, repo: repoAt(branch), ops, ...extra }, key);

/** The ledger as the log folds it, with IDs replaced by the words of their items, so two worlds that differ only in arrival order compare equal. */
function view(state: LedgerState) {
  const name = new Map(state.items.map((item) => [item.id, `${item.kind}:${item.text}`]));
  const named = (id: string | null | undefined) => (id ? name.get(id) ?? id : id);
  return {
    items: state.items
      .map((item) => ({
        item: name.get(item.id),
        status: item.status,
        origin: item.origin,
        supersedes: named(item.supersedes),
        supersededBy: item.supersededBy.map((id) => named(id)).sort(),
        disputedWith: item.disputedWith.map((id) => named(id)).sort(),
        approvedVia: item.approvedVia,
      }))
      .sort((a, b) => String(a.item).localeCompare(String(b.item))),
    disputes: state.disputes
      .map((dispute) => ({
        subject: named(dispute.subject),
        cause: dispute.cause,
        claims: dispute.claims.map((claim) => ({ kind: claim.kind, origin: claim.origin, reason: claim.reason, item: named(claim.itemId), text: claim.text })).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
      }))
      .sort((a, b) => String(a.subject).localeCompare(String(b.subject))),
  };
}

const items = (r: RouteWorld) => r.w.state().items;
const texts = (r: RouteWorld, kind: "decision" | "constraint") => activeItems(r.w.state(), kind).map((item) => item.text);
const statusOf = (r: RouteWorld, id: string) => findItem(r.w.state(), id)?.status;

// ---- Section F, through record_ops -----------------------------------------------------------

describe("record_ops: the answer", () => {
  it("records ops in one call and answers with the new revision, each op's outcome and the IDs it touched", async () => {
    const r = await onProject();
    const before = r.w.fake.rows("handoffs").length;
    const answer = await record("claude-code", [decisionAdd("Use Postgres"), constraintAdd("Keep the CLI offline"), { type: "seal", goal: "Ship guest checkout", nextAction: "Write the migration" }]);
    expect(answer.status).toBe(200);
    expect(answer.structured).toMatchObject({
      ok: true,
      code: "recorded",
      replay: false,
      revision: 2,
      headRevision: 2,
      matchedProjectName: "Hypher",
      branch: "main",
      counts: { applied: 3, merged: 0, noop: 0, disputed: 0, refused: 0, unsupported: 0 },
      ask: [expect.stringMatching(/^Share this link only if the user made the choice in chat or needs to decide\. Approve d-2\? https:\/\/www\.hypher\.app\/approve\/[^ ]+\/d-2 /)],
      transfersCode: false,
      checksOut: false,
    });
    expect(answer.structured.results).toEqual([
      { index: 0, type: "decision.add", status: "applied", id: "d-2" },
      { index: 1, type: "constraint.add", status: "applied", id: "c-2" },
      { index: 2, type: "seal", status: "applied" },
    ]);
    expect(answer.text).toContain("Recorded revision 2 for Hypher (branch main): 3 applied.");
    expect(answer.text).toContain("ops[0] decision.add: applied d-2");
    expect(answer.text).toContain("Use revision 2 as baseRevision for your next record_ops call.");

    // The call is a revision: a log row per op by the agent that sent it, a window row, and one writeback.
    expect(r.w.ledgerRow()).toMatchObject({ mode: "on", revision: 2 });
    const ops = r.w.fake.rows("handoffOps").filter((row) => row.revision === 2);
    expect(ops.map((row) => [row.type, row.origin, row.baseRevision, row.branch, row.actor])).toEqual([
      ["decision.add", "agent", 1, "main", { agent: "claude-code", client: "hypher-cli", clientVersion: "0.1.8" }],
      ["constraint.add", "agent", 1, "main", { agent: "claude-code", client: "hypher-cli", clientVersion: "0.1.8" }],
      ["seal", "agent", 1, "main", { agent: "claude-code", client: "hypher-cli", clientVersion: "0.1.8" }],
    ]);
    const rows = r.w.handoffs();
    expect(rows).toHaveLength(before + 1);
    expect(rows.at(-1)).toMatchObject({ revision: 2, sourceAgent: "claude-code", requestedTask: "Write the migration" });
    expect(rows.at(-1)!.proposal.decisions.map((item: { decision: string }) => item.decision)).toEqual(expect.arrayContaining(["Use Postgres", "Keep guest checkout"]));
    const event = r.w.fake.rows("agentEvents").find((row) => row.source === "claude-code");
    expect(event).toMatchObject({ kind: "handoff", status: "reviewed", branch: "main" });
    expect(event!.title).toBe("Ledger update, revision 2: 3 applied");
    expect(rows.at(-1)!.eventId).toBe(event!._id);
    expect(answer.structured.eventId).toBe(event!._id);
  });

  it("says what to ask the user when an op is disputed", async () => {
    const r = await onProject();
    // A constraint a person set: the log says `human`, and a replay folds it so (no hosted caller can write one).
    r.w.fake.edit(r.w.fake.rows("handoffOps").find((row) => row.type === "constraint.add")!._id, { origin: "human" });
    r.w.fake.edit(r.w.ledgerRow()._id, { foldVersion: 0 });
    const relax = await record("codex", [{ type: "constraint.retire", id: "c-1", reason: "Not needed" }]);
    expect(relax.structured.counts).toMatchObject({ disputed: 1, applied: 0 });
    expect(relax.structured.results[0]).toMatchObject({ type: "constraint.retire", status: "disputed", subject: "c-1" });
    expect(relax.structured.results[0].ask).toContain("c-1 stays in force");
    expect(relax.structured.results[0].ask).toContain("Ask the user");
    expect(relax.structured.ask).toHaveLength(1);
    expect(relax.text).toContain("disputed on c-1");
    expect(relax.text).toContain("Ask the user whether it should stand");
    expect(findItem(r.w.state(), "c-1")).toMatchObject({ origin: "human", status: "reported" });
  });
});

/** Two callers that both read revision `base`, run in both orders in fresh worlds. Their ledgers must come out the same. */
async function bothOrders(
  a: (r: RouteWorld) => Promise<Tool>,
  b: (r: RouteWorld) => Promise<Tool>,
  setup: (r: RouteWorld) => Promise<void> = async () => {}
) {
  const runs: Array<{ r: RouteWorld; answers: Tool[]; view: ReturnType<typeof view> }> = [];
  for (const order of [[a, b], [b, a]]) {
    const r = await onProject();
    await setup(r);
    const answers: Tool[] = [];
    for (const call of order) answers.push(await call(r));
    runs.push({ r, answers, view: view(r.w.state()) });
  }
  return runs;
}

const pin = (r: RouteWorld, over: Record<string, unknown> = {}) =>
  r.w.fake.seed("objects", { userId: "u1", kind: "note", createdAt: 1, modifiedAt: 1, projectId: r.w.projectId, pinnedAsDecision: true, captureType: "decision", ...over });

/** The questions about disputes, without the approval link a recorded decision also brings. */
const disputeAsks = (answer: Tool): string[] => answer.structured.ask.filter((question: string) => !question.startsWith("Share this link only if the user made the choice in chat or needs to decide. Approve d-"));

describe("section F through record_ops: two agents, either order", () => {
  it("row 1: different adds both land, and the ledger is the same in either order", async () => {
    const [ab, ba] = await bothOrders(
      (r) => record("codex", [decisionAdd("Use Postgres")]),
      (r) => record("claude-code", [decisionAdd("Use Redis")])
    );
    expect(ab.view).toEqual(ba.view);
    expect(texts(ab.r, "decision").sort()).toEqual(["Keep guest checkout", "Use Postgres", "Use Redis"]);
    // IDs are handed out in arrival order, so the two new ones may swap; each answer names the ID its own item got.
    for (const run of [ab, ba]) {
      const ids = run.answers.map((answer) => answer.structured.results[0].id);
      expect(new Set(ids)).toEqual(new Set(["d-2", "d-3"]));
    }
  });

  it("row 2: the same text twice is one item, and the second answer names it", async () => {
    const [ab, ba] = await bothOrders(
      (r) => record("codex", [decisionAdd("Use Postgres")]),
      (r) => record("claude-code", [decisionAdd("use postgres", "A different reason")])
    );
    // The item keeps the words of whoever arrived first, so the two orders differ in capitalization only.
    expect(JSON.parse(JSON.stringify(ab.view).toLowerCase())).toEqual(JSON.parse(JSON.stringify(ba.view).toLowerCase()));
    for (const run of [ab, ba]) {
      expect(texts(run.r, "decision").filter((text) => text.toLowerCase() === "use postgres")).toHaveLength(1);
      expect(run.answers[0].structured.results[0]).toMatchObject({ status: "applied", id: "d-2" });
      expect(run.answers[1].structured.results[0]).toMatchObject({ status: "merged", id: "d-2" });
      expect(run.answers[1].text).toContain("merged into d-2");
    }
  });

  it("row 3: the same decision superseded by two agents retires it and leaves two disputed replacements, linked", async () => {
    const [ab, ba] = await bothOrders(
      (r) => record("codex", [{ type: "decision.supersede", id: "d-1", text: "Require accounts", reason: "Codex changed the plan" }]),
      (r) => record("claude-code", [{ type: "decision.supersede", id: "d-1", text: "Allow guests and accounts", reason: "Claude changed the plan" }])
    );
    expect(ab.view).toEqual(ba.view);
    for (const run of [ab, ba]) {
      const state = run.r.w.state();
      expect(findItem(state, "d-1")?.status).toBe("retired");
      const replacements = state.items.filter((item) => item.supersedes === "d-1" || item.disputedWith.length > 0).filter((item) => item.id !== "d-1");
      expect(replacements.map((item) => item.status)).toEqual(["disputed", "disputed"]);
      expect(replacements[0].disputedWith).toEqual([replacements[1].id]);
      expect(replacements[1].disputedWith).toEqual([replacements[0].id]);
    }
  });

  it("row 3, the answers: the first writer, who stood alone, is applied; the second is told its replacement is disputed, with a question that names both claims", async () => {
    const [ab, ba] = await bothOrders(
      (r) => record("codex", [{ type: "decision.supersede", id: "d-1", text: "Require accounts", reason: "Codex changed the plan" }]),
      (r) => record("claude-code", [{ type: "decision.supersede", id: "d-1", text: "Allow guests and accounts", reason: "Claude changed the plan" }])
    );
    for (const run of [ab, ba]) {
      const [first, second] = run.answers;
      expect(first.structured.results[0]).toMatchObject({ type: "decision.supersede", status: "applied" });
      expect(disputeAsks(first)).toEqual([]);
      expect(first.structured.counts).toMatchObject({ applied: 1, disputed: 0 });
      // The second writer's replacement is in the ledger, and is disputed with the first's.
      expect(second.structured.results[0]).toMatchObject({ type: "decision.supersede", status: "disputed", subject: "d-1" });
      expect(second.structured.counts).toMatchObject({ applied: 0, disputed: 1 });
      expect(second.structured.results[0].id).toBe(findItem(run.r.w.state(), second.structured.results[0].id)?.id);
      expect(findItem(run.r.w.state(), second.structured.results[0].id)).toMatchObject({ status: "disputed", supersedes: "d-1" });
      // The question comes from the open dispute and names both claims.
      expect(disputeAsks(second)).toHaveLength(1);
      expect(second.structured.results[0].ask).toBe(second.structured.ask[0]);
      expect(second.structured.ask[0]).toContain("Claims on d-1 disagree");
      expect(second.structured.ask[0]).toContain('"Require accounts"');
      expect(second.structured.ask[0]).toContain('"Allow guests and accounts"');
      expect(second.structured.ask[0]).toContain("Ask the user which one stands");
      expect(second.text).toContain("disputed on d-1");
      expect(second.text).toContain("Claims on d-1 disagree");
    }
  });

  it("row 3, a third writer who adds to the same dispute is told too, and one who replaces something else is not", async () => {
    const r = await onProject();
    await record("codex", [{ type: "decision.supersede", id: "d-1", text: "Require accounts", reason: "One" }]);
    await record("claude-code", [{ type: "decision.supersede", id: "d-1", text: "Allow guests and accounts", reason: "Two" }]);
    const third = await record("codex", [{ type: "decision.supersede", id: "d-1", text: "Offer a trial", reason: "Three" }], { baseRevision: 1 });
    expect(third.structured.results[0]).toMatchObject({ status: "disputed", subject: "d-1" });
    expect(third.structured.ask[0]).toContain('"Offer a trial"');
    // A decision nobody else touched is replaced alone: applied, nothing to ask.
    await record("codex", [decisionAdd("Use Postgres")], { baseRevision: 1 });
    const alone = await record("codex", [{ type: "decision.supersede", id: "d-5", text: "Use MySQL", reason: "Hosting" }], { baseRevision: 5 });
    expect(alone.structured.results[0]).toMatchObject({ status: "applied" });
    expect(disputeAsks(alone)).toEqual([]);
    expect(r.w.state().disputes.map((dispute) => dispute.subject)).toEqual(["d-1"]);
  });

  it("row 4: a retire against a supersede leaves d-1 inactive and the replacement active but disputed, in either order", async () => {
    const [ab, ba] = await bothOrders(
      (r) => record("codex", [{ type: "decision.retire", id: "d-1", reason: "No longer wanted" }]),
      (r) => record("claude-code", [{ type: "decision.supersede", id: "d-1", text: "Require accounts", reason: "Changed plan" }])
    );
    expect(ab.view).toEqual(ba.view);
    const state = ab.r.w.state();
    expect(findItem(state, "d-1")?.status).toBe("retired");
    expect(findItem(state, "d-2")).toMatchObject({ status: "disputed" });
    expect(state.disputes.map((dispute) => [dispute.subject, dispute.cause])).toEqual([["d-1", "contested"]]);
  });

  it("row 4, the answers: whichever of the retire and the supersede lands second is told d-1 is in dispute, with a question that names both claims; the first is applied", async () => {
    const retire = (r: RouteWorld) => record("codex", [{ type: "decision.retire", id: "d-1", reason: "No longer wanted" }]);
    const supersede = (r: RouteWorld) => record("claude-code", [{ type: "decision.supersede", id: "d-1", text: "Require accounts", reason: "Changed plan" }]);
    const [retireFirst, supersedeFirst] = await bothOrders(retire, supersede);
    for (const [run, second] of [[retireFirst, "decision.supersede"], [supersedeFirst, "decision.retire"]] as const) {
      const [first, late] = run.answers;
      expect(first.structured.results[0].status).toBe("applied");
      expect(disputeAsks(first)).toEqual([]);
      expect(late.structured.results[0]).toMatchObject({ type: second, status: "disputed", subject: "d-1" });
      expect(late.structured.counts).toMatchObject({ applied: 0, disputed: 1 });
      expect(disputeAsks(late)).toHaveLength(1);
      const question: string = late.structured.ask[0];
      expect(question).toContain("Claims on d-1 disagree");
      expect(question).toContain("a retirement (No longer wanted)");
      expect(question).toContain('"Require accounts"');
      expect(question).toContain("Ask the user which one stands");
      expect(late.text).toContain("disputed on d-1");
    }
    // The state is the same in either order, as the row above says.
    expect(retireFirst.view).toEqual(supersedeFirst.view);
  });

  it("row 4, a replacement that is merged because its words were already recorded, but whose retirement of d-1 is contested, is told as well", async () => {
    const r = await onProject();
    await record("codex", [{ type: "decision.supersede", id: "d-1", text: "Require accounts", reason: "Codex changed the plan" }]);
    await record("claude-code", [decisionAdd("Use Postgres")], { baseRevision: 1 });
    // The words of an existing, unrelated decision as a replacement: it is merged into it, and d-1 is retired in its favour,
    // against the replacement the first writer proposed.
    const late = await record("codex", [{ type: "decision.supersede", id: "d-1", text: "use postgres", reason: "Same thing" }], { baseRevision: 1 });
    expect(late.structured.results[0]).toMatchObject({ status: "disputed", subject: "d-1", id: "d-3" });
    expect(late.structured.ask[0]).toContain("Claims on d-1 disagree");
    expect(findItem(r.w.state(), "d-1")?.status).toBe("retired");
  });

  it("row 5: an agent cannot relax a constraint a person set, by retiring it, by a v1 snapshot without it, or by rewording it", async () => {
    const r = await onProject();
    r.w.fake.edit(r.w.fake.rows("handoffOps").find((row) => row.type === "constraint.add")!._id, { origin: "human" });
    r.w.fake.edit(r.w.ledgerRow()._id, { foldVersion: 0 });

    const retire = await record("codex", [{ type: "constraint.retire", id: "c-1", reason: "Not needed" }]);
    expect(retire.structured.results[0]).toMatchObject({ status: "disputed", subject: "c-1" });

    // A v1 save through the event route whose snapshot leaves the constraint out, then one that rewords it.
    const resumed = await mcp("prepare_handoff", { destination: "claude-code", currentRepo: repoAt("main") });
    const window = resumed.structured.proposal;
    expect(window.constraints).toEqual(["No new payment provider"]);
    const omitted = await mcp("post_agent_event", {
      kind: "handoff", title: "Handoff", body: "Agent reported state", source: "claude-code",
      proposal: { ...window, constraints: [] }, expectedBaseRevision: resumed.structured.revision,
    });
    expect(omitted.structured).toMatchObject({ ok: true });
    const reread = await mcp("prepare_handoff", { destination: "claude-code", currentRepo: repoAt("main") });
    const reworded = await mcp("post_agent_event", {
      kind: "handoff", title: "Handoff", body: "Agent reported state", source: "claude-code",
      proposal: { ...reread.structured.proposal, constraints: ["Any payment provider is fine"] }, expectedBaseRevision: reread.structured.revision,
    });
    expect(reworded.structured).toMatchObject({ ok: true });

    // The person's constraint is still there, still theirs, and shown first; the reword is an extra agent constraint beside it.
    const state = r.w.state();
    expect(findItem(state, "c-1")).toMatchObject({ origin: "human", status: "reported", text: "No new payment provider" });
    expect(activeItems(state, "constraint")[0].id).toBe("c-1");
    expect(state.disputes.some((dispute) => dispute.subject === "c-1")).toBe(true);
    const brief = await mcp("get_project_context", { projectId: String(r.w.projectId) });
    const note = brief.text;
    expect(note.indexOf("c-1: No new payment provider (human-sourced")).toBeGreaterThan(-1);
    expect(note.indexOf("c-1: No new payment provider")).toBeLessThan(note.indexOf("Any payment provider is fine"));
    expect(note).toContain("Disputes (ask the user before acting on a disputed item)");
  });

  it("row 6: an approved decision holds against an agent's retire or supersede, in either order", async () => {
    const approve = async (r: RouteWorld) => {
      const capture = await pin(r, { content: "Keep guest checkout" });
      expect(await record("claude-code", [{ type: "decision.approve", id: "d-1", captureRef: capture }])).toMatchObject({ structured: { ok: true, revision: 2 } });
    };
    const [ab, ba] = await bothOrders(
      (r) => record("codex", [{ type: "decision.retire", id: "d-1", reason: "Dropped" }], { baseRevision: 2 }),
      (r) => record("claude-code", [{ type: "decision.supersede", id: "d-1", text: "Require accounts", reason: "Changed plan" }], { baseRevision: 2 }),
      approve
    );
    expect(ab.view).toEqual(ba.view);
    for (const run of [ab, ba]) {
      expect(findItem(run.r.w.state(), "d-1")).toMatchObject({ status: "approved", origin: "agent" });
      expect(findItem(run.r.w.state(), "d-1")?.approvedVia).toBeTruthy();
      expect(run.answers.map((answer) => answer.structured.results[0].status).sort()).toEqual(["disputed", "disputed"]);
    }
  });

  it("row 6: an approval against an agent's retire leaves the decision approved, in either order", async () => {
    let capture = "";
    const [ab, ba] = await bothOrders(
      async (r) => record("claude-code", [{ type: "decision.approve", id: "d-1", captureRef: capture }]),
      async (r) => record("codex", [{ type: "decision.retire", id: "d-1", reason: "Dropped" }]),
      async (r) => { capture = await pin(r, { content: "Keep guest checkout" }); }
    );
    expect(ab.view).toEqual(ba.view);
    for (const run of [ab, ba]) {
      expect(findItem(run.r.w.state(), "d-1")).toMatchObject({ status: "approved", approvedVia: capture });
      expect(activeItems(run.r.w.state(), "decision").map((item) => item.id)).toContain("d-1");
    }
  });
});

describe("section F through record_ops: the note, rebasing, retries, and branches", () => {
  /** A project with long decisions, so thirty of them do not fit one note. */
  const longReason = "Because the team weighed it against the alternatives for a long while and wrote the whole argument down here. ".repeat(2).trim();
  const longDecision = (n: number) => decisionAdd(`Decision ${n}: ${"the words of this decision are long enough to take real room in a note. ".repeat(3).trim()}`, longReason);

  async function thirty() {
    const r = await onProject();
    expect(await record("claude-code", Array.from({ length: 9 }, (_, n) => longDecision(n + 1)))).toMatchObject({ structured: { ok: true, revision: 2 } });
    expect(await record("codex", Array.from({ length: 20 }, (_, n) => longDecision(n + 10)), { baseRevision: 2 })).toMatchObject({ structured: { ok: true, revision: 3 } });
    return r;
  }

  it("row 7: takes a ninth and a thirtieth decision; the note stays in budget, says 'N more', and names the read tool", async () => {
    const r = await thirty();
    expect(activeItems(r.w.state(), "decision")).toHaveLength(30);

    const resumed = await mcp("prepare_handoff", { destination: "claude-code", currentRepo: repoAt("main") });
    expect(resumed.structured.ok).toBe(true);
    const note = resumed.text.slice(resumed.text.indexOf("<hypher-memory>"), resumed.text.indexOf("</hypher-memory>") + "</hypher-memory>".length);
    expect(note.length).toBeLessThanOrEqual(NOTE_BUDGET);
    expect(note).toContain("Ledger: on for this project.");
    const more = note.split("\n").find((line) => /^\d+ more active decisions? \(/.test(line)) ?? "";
    expect(more).toMatch(/^\d+ more active decisions \(d-\d+, d-\d+, d-\d+, d-\d+, d-\d+, …\): read them all with the read_ledger tool \(HTTP: GET \/api\/cli\/ledger\)\.$/);
    // The thirty are the shown ones plus the ones the line counts (d-1, the oldest, is among those left out).
    const shown = (note.match(/\bd-\d+: (?:Decision|Keep guest)/g) ?? []).length;
    expect(shown + Number(more.split(" ")[0])).toBe(30);
    expect(more).toContain("d-1,");
    // Reported decisions are listed newest first; the oldest decisions are the ones left out.
    expect(note.indexOf("d-30: ")).toBeLessThan(note.indexOf("d-29: "));

    // The v1 view is still a window of eight that every parser reads.
    expect(resumed.structured.proposal.decisions).toHaveLength(8);
    expect(parseHandoffProposalOfCli(resumed.structured.proposal).ok).toBe(true);

    // The same note and the whole list are one tool call away.
    const read = await mcp("read_ledger", { repository: "litterthanlit/hypher", branch: "main" });
    expect(read.structured).toMatchObject({ ok: true, ledgerOn: true, mode: "on", revision: 3, counts: { decisions: 30 } });
    expect(read.structured.note).toContain("Ledger: on for this project.");
    expect(read.structured.items.total).toBe(31);
  });

  it("row 7: an old caller re-saving the window retires nothing it was not shown", async () => {
    const r = await thirty();
    const resumed = await mcp("prepare_handoff", { destination: "claude-code", currentRepo: repoAt("main") });
    const saved = await mcp("post_agent_event", {
      kind: "handoff", title: "Handoff", body: "Agent reported state", source: "claude-code",
      proposal: { ...resumed.structured.proposal, nextAction: "Carry on" }, expectedBaseRevision: resumed.structured.revision,
    });
    expect(saved.structured).toMatchObject({ ok: true, revision: 4 });
    expect(activeItems(r.w.state(), "decision")).toHaveLength(30);
    expect(r.w.state().items.filter((item) => item.status === "retired")).toHaveLength(0);
  });

  it("row 9: a base behind the head is rebased onto the current ledger; a base above the head is refused and writes nothing", async () => {
    const r = await onProject();
    expect(await record("codex", [decisionAdd("Use Postgres")])).toMatchObject({ structured: { revision: 2 } });
    expect(await record("codex", [decisionAdd("Use Redis")], { baseRevision: 2 })).toMatchObject({ structured: { revision: 3 } });
    // Claude read revision 1 and never saw those two.
    const stale = await record("claude-code", [decisionAdd("Use SQLite"), { type: "decision.retire", id: "d-2", reason: "Redis is enough" }], { baseRevision: 1 });
    expect(stale.structured).toMatchObject({ ok: true, revision: 4 });
    expect(stale.structured.results.map((result: { status: string; id?: string }) => [result.status, result.id])).toEqual([["applied", "d-4"], ["applied", "d-2"]]);
    expect(texts(r, "decision").sort()).toEqual(["Keep guest checkout", "Use Redis", "Use SQLite"]);

    const before = r.w.fake.dump();
    const ahead = await record("claude-code", [decisionAdd("Never lands")], { baseRevision: 9 });
    expect(ahead.structured).toMatchObject({ ok: false, code: "invalid", headRevision: 4 });
    expect(ahead.text).toBe("baseRevision 9 is above the current revision 4.");
    expect(r.w.fake.dump()).toEqual(before);
  });

  it("row 10: an identical retry returns the original revision and results; the same key with another body is refused; neither writes", async () => {
    const r = await onProject();
    const first = await record("codex", [decisionAdd("Use Postgres")], { idempotencyKey: "k-ops-1" });
    expect(first.structured).toMatchObject({ ok: true, code: "recorded", revision: 2 });
    const before = r.w.fake.dump();
    const retry = await record("codex", [decisionAdd("Use Postgres")], { idempotencyKey: "k-ops-1" });
    expect(retry.structured).toMatchObject({ ok: true, code: "already-recorded", replay: true, revision: 2 });
    expect(retry.structured.results).toEqual(first.structured.results);
    expect(retry.text).toContain("already recorded as revision 2");
    expect(r.w.fake.dump()).toEqual(before);

    const reuse = await record("codex", [decisionAdd("Use SQLite")], { idempotencyKey: "k-ops-1" });
    expect(reuse.structured).toMatchObject({ ok: false, code: "key-reuse" });
    expect(reuse.text).toContain("Idempotency key already used at revision 2 with a different body");
    expect(r.w.fake.dump()).toEqual(before);

    // With no key, a call is keyed by its base and its ops, so a retry is found the same way.
    const keyless = await record("codex", [decisionAdd("Use Redis")], { baseRevision: 2 });
    expect(keyless.structured).toMatchObject({ revision: 3, replay: false });
    expect(await record("codex", [decisionAdd("Use Redis")], { baseRevision: 2 })).toMatchObject({ structured: { revision: 3, replay: true } });
    expect(texts(r, "decision")).toEqual(["Keep guest checkout", "Use Postgres", "Use Redis"]);
  });

  it("row 11: two branches each keep their own next action; two agents on one branch are both shown until a later seal settles it", async () => {
    const r = await onProject();
    await record("codex", [{ type: "seal", goal: "Ship guest checkout", nextAction: "Fix rounding on main" }], { baseRevision: 1 }, "main");
    await record("claude-code", [{ type: "seal", goal: "Spike the side idea", nextAction: "Try the side idea" }], { baseRevision: 1 }, "feature/side");
    const state = r.w.state();
    expect(workstreamOf(state, "main")?.nextActions.map((claim) => claim.text)).toEqual(["Fix rounding on main"]);
    expect(workstreamOf(state, "feature/side")?.nextActions.map((claim) => claim.text)).toEqual(["Try the side idea"]);

    // Two agents on main, both from revision 3.
    await record("codex", [{ type: "seal", nextAction: "Add the e2e test" }], { baseRevision: 3 }, "main");
    await record("claude-code", [{ type: "seal", nextAction: "Fix the cart total" }], { baseRevision: 3 }, "main");
    expect(workstreamOf(r.w.state(), "main")?.nextActions.map((claim) => claim.text)).toEqual(["Add the e2e test", "Fix the cart total"]);
    const brief = await mcp("read_ledger", { repository: "litterthanlit/hypher", branch: "main" });
    expect(brief.structured.note).toContain("2 next actions were recorded on main and none has settled it; ask the user which comes first: 1) Add the e2e test (codex) 2) Fix the cart total (claude-code).");
    // The other branch is untouched.
    expect(workstreamOf(r.w.state(), "feature/side")?.nextActions.map((claim) => claim.text)).toEqual(["Try the side idea"]);

    // A later seal that was based on the head settles it.
    await record("codex", [{ type: "seal", nextAction: "Fix the cart total, then the e2e test" }], { baseRevision: 5 }, "main");
    expect(workstreamOf(r.w.state(), "main")?.nextActions.map((claim) => claim.text)).toEqual(["Fix the cart total, then the e2e test"]);
  });
});

describe("record_ops: what it refuses, and writes nothing", () => {
  it("is refused for a project in mode off, with a plain message and nothing written", async () => {
    const r = await routeWorld();
    holder.current = r;
    expect(await r.w.save(proposal(), { source: "codex", base: 0, key: "k-1" })).toMatchObject({ ok: true });
    const before = r.w.fake.dump();
    const answer = await record("claude-code", [decisionAdd("Use Postgres")]);
    expect(answer.structured).toMatchObject({ ok: false, code: "ledger-not-on", headRevision: 0 });
    expect(answer.text).toContain("Nothing was recorded.");
    expect(answer.text).toContain("not on (mode off)");
    expect(answer.text).toContain("Save with post_agent_event");
    expect(r.w.fake.dump()).toEqual(before);

    // An explicit off row says the same.
    await r.w.setMode("off");
    const again = await record("claude-code", [decisionAdd("Use Postgres")]);
    expect(again.structured).toMatchObject({ ok: false, code: "ledger-not-on" });
  });

  it("is refused in shadow, where the ledger follows v1 saves, and writes nothing", async () => {
    const r = await routeWorld();
    holder.current = r;
    await r.w.setMode("shadow");
    expect(await r.w.save(proposal(), { source: "codex", base: 0, key: "k-1" })).toMatchObject({ ok: true });
    await r.w.drain();
    const before = r.w.fake.dump();
    const answer = await record("claude-code", [decisionAdd("Use Postgres")]);
    expect(answer.structured).toMatchObject({ ok: false, code: "ledger-not-on" });
    expect(answer.text).toContain("not on (mode shadow)");
    expect(answer.text).toContain("In shadow the ledger follows saves made the other way");
    expect(r.w.fake.dump()).toEqual(before);
    expect(r.w.fake.rows("handoffOps").every((row) => row.actor?.agent !== "claude-code")).toBe(true);
  });

  it("is refused for another user's project, whether it is named or found by its repository", async () => {
    const r = await onProject();
    const before = r.w.fake.dump();
    const named = await record("claude-code", [decisionAdd("Use Postgres")], { projectId: String(r.w.projectId) }, "main", OTHER_KEY);
    expect(named.structured).toMatchObject({ ok: false, code: "wrong-project", error: "project-not-found" });
    const found = await record("claude-code", [decisionAdd("Use Postgres")], {}, "main", OTHER_KEY);
    expect(found.structured).toMatchObject({ ok: false, code: "unmatched" });
    expect(found.text).toContain("No Hypher project is linked to litterthanlit/hypher");
    expect(r.w.fake.dump()).toEqual(before);
  });

  it("is refused, plainly, for a project id that is not an id", async () => {
    const r = await onProject();
    const before = r.w.fake.dump();
    const answer = await record("claude-code", [decisionAdd("Use Postgres")], { projectId: "not-an-id" });
    expect(answer.structured).toMatchObject({ ok: false, code: "invalid", error: "Invalid project id" });
    expect((await mcp("read_ledger", { projectId: "not-an-id" })).structured).toMatchObject({ ok: false, code: "invalid", error: "Invalid project id" });
    expect(r.w.fake.dump()).toEqual(before);
  });

  it("is refused for a repository other than the one linked to the project", async () => {
    const r = await onProject();
    const before = r.w.fake.dump();
    const answer = await record("claude-code", [decisionAdd("Use Postgres")], { projectId: String(r.w.projectId), repo: { ...repoAt("main"), repository: "someone/else" } });
    expect(answer.structured).toMatchObject({ ok: false, code: "wrong-project" });
    expect(answer.text).toBe("Handoff repository does not match the linked project.");
    expect(r.w.fake.dump()).toEqual(before);
  });

  it("refuses the whole call for one malformed op, a secret, or a FILL: placeholder, and writes nothing", async () => {
    const r = await onProject();
    const before = r.w.fake.dump();
    const malformed = await record("claude-code", [decisionAdd("Use Postgres"), { type: "decision.add", text: "No reason" }]);
    expect(malformed.structured).toMatchObject({ ok: false, code: "invalid" });
    expect(malformed.text).toContain("ops[1].reason must be a string");
    const unknownField = await record("claude-code", [{ ...decisionAdd("Use Postgres"), origin: "human" }]);
    expect(unknownField.structured).toMatchObject({ ok: false, code: "invalid" });
    expect(unknownField.text).toContain("ops[0].origin is not allowed");
    const secret = await record("claude-code", [decisionAdd("Use the token ghp_abcdefghijklmnopqrstuvwxyz0123456789")]);
    expect(secret.structured).toMatchObject({ ok: false, code: "invalid" });
    expect(secret.text).toContain("Hypher never stores secrets");
    const filled = await record("claude-code", [decisionAdd("FILL: the decision")]);
    expect(filled.structured).toMatchObject({ ok: false, code: "invalid" });
    expect(filled.text).toContain("FILL: placeholder");
    const empty = await record("claude-code", []);
    expect(empty.structured).toMatchObject({ ok: false, code: "invalid", error: "ops is required" });
    const tooMany = await record("claude-code", Array.from({ length: 51 }, (_, n) => decisionAdd(`Decision ${n}`)));
    expect(tooMany.structured).toMatchObject({ ok: false, code: "invalid" });
    expect(tooMany.text).toContain("at most 50 ops");
    expect(r.w.fake.dump()).toEqual(before);
  });

  it("refuses a request that tries to set origin, status, or approval, by name", async () => {
    const r = await onProject();
    const before = r.w.fake.dump();
    for (const key of ["origin", "status", "approved", "approvedBy", "human", "verifiedCaptureRef"]) {
      const answer = await mcp("record_ops", { source: "claude-code", baseRevision: 1, repo: repoAt("main"), ops: [decisionAdd("Use Postgres")], [key]: key === "origin" ? "human" : true });
      expect(answer.structured, key).toMatchObject({ ok: false, code: "invalid" });
      expect(answer.text, key).toContain(`${key} is not allowed. A writer never sets origin, status, or approval`);
    }
    expect((await mcp("record_ops", { baseRevision: 1, repo: repoAt("main"), ops: [decisionAdd("Use Postgres")] })).text).toContain("source is required");
    expect((await mcp("record_ops", { source: "claude-code", baseRevision: 1, repo: repoAt("main"), ops: [decisionAdd("Use Postgres")], extra: 1 })).text).toBe("extra is not allowed");
    expect(r.w.fake.dump()).toEqual(before);
  });

  it("keeps an op type the server does not know in the log, unapplied, and says so", async () => {
    const r = await onProject();
    const answer = await record("claude-code", [{ type: "idea.defer", text: "Maybe a canvas", "odd key": 1 }, decisionAdd("Use Postgres")]);
    expect(answer.structured.results).toEqual([
      { index: 0, type: "idea.defer", status: "unsupported" },
      { index: 1, type: "decision.add", status: "applied", id: "d-2" },
    ]);
    expect(answer.structured.counts).toMatchObject({ unsupported: 1, applied: 1 });
    expect(answer.text).toContain('ops[0] idea.defer: not applied. This server does not know the op type "idea.defer"; it is kept in the log.');
    const stored = r.w.fake.rows("handoffOps").find((row) => row.type === "idea.defer");
    expect(stored).toMatchObject({ origin: "agent", outcome: { status: "unsupported" } });
    expect(JSON.parse(stored!.payload)).toEqual({ type: "idea.defer", text: "Maybe a canvas", "odd key": 1 });
  });
});

describe("decision.approve: an agent can carry the op, never the authority", () => {
  it("applies only for a capture that is project-owned, active, and pinned as a decision by a person", async () => {
    const r = await onProject();
    await record("claude-code", [decisionAdd("Use Postgres"), decisionAdd("Use Redis"), decisionAdd("Use SQLite"), decisionAdd("Use S3")]);
    const pinned = await pin(r, { content: "Use Postgres" });
    const loose = await pin(r, { content: "Use Redis", pinnedAsDecision: false });
    const archived = await pin(r, { content: "Use SQLite", captureStatus: "archived" });
    const elsewhere = await pin(r, { content: "Use S3", projectId: "objects:9999" });
    const answer = await record("codex", [
      { type: "decision.approve", id: "d-2", captureRef: pinned },
      { type: "decision.approve", id: "d-3", captureRef: loose },
      { type: "decision.approve", id: "d-4", captureRef: archived },
      { type: "decision.approve", id: "d-5", captureRef: elsewhere },
    ], { baseRevision: 2 });
    expect(answer.structured.results.map((result: { status: string }) => result.status)).toEqual(["applied", "refused", "refused", "refused"]);
    for (const result of answer.structured.results.slice(1)) expect(result.reason).toMatch(/pinned|capture/i);
    expect(answer.text).toContain("ops[1] decision.approve: refused.");
    expect(findItem(r.w.state(), "d-2")).toMatchObject({ status: "approved", origin: "agent", approvedVia: pinned });
    for (const id of ["d-3", "d-4", "d-5"]) expect(findItem(r.w.state(), id)).toMatchObject({ status: "reported", approvedVia: null });
    // The log keeps the capture the server checked, on the one op that applied, and every op is an agent's.
    const stored = r.w.fake.rows("handoffOps").filter((row) => row.type === "decision.approve");
    expect(stored.map((row) => [row.origin, row.verifiedCaptureRef ?? null])).toEqual([["agent", pinned], ["agent", null], ["agent", null], ["agent", null]]);
  });

  it("refuses every other way a capture can fail the pin check, and the refusal says why", async () => {
    const r = await onProject();
    const worded = (name: string, over: Record<string, unknown> = {}) => pin(r, { content: `Decision for: ${name}`, ...over });
    const variants: Array<[string, string | Promise<string>]> = [
      ["pinned in this project", worded("pinned in this project")],
      ["stale", worded("stale", { stale: true })],
      ["kept out of packets", worded("kept out of packets", { excludeFromPackets: true })],
      ["another user's", worded("another user's", { userId: "u2" })],
      ["confirmed into this project", worded("confirmed into this project", { projectId: "objects:9999", confirmedProjectId: String(r.w.projectId) })],
      ["a project row", worded("a project row", { kind: "project" })],
      ["not an id", "not-an-id"],
      ["a capture that does not exist", "objects:999"],
    ];
    const refs = await Promise.all(variants.map(([, ref]) => ref));
    const answer = await record("codex", [
      ...variants.map(([name]) => decisionAdd(`Decision for: ${name}`)),
      ...refs.map((captureRef, index) => ({ type: "decision.approve", id: `$${index}`, captureRef })),
    ]);
    expect(answer.structured.ok).toBe(true);
    const approvals = answer.structured.results.slice(variants.length) as Array<{ status: string; reason?: string }>;
    // Only a capture of this user's, filed (or confirmed) into this project, active, and pinned counts.
    expect(variants.map(([name], index) => [name, approvals[index].status])).toEqual([
      ["pinned in this project", "applied"],
      ["stale", "refused"],
      ["kept out of packets", "refused"],
      ["another user's", "refused"],
      ["confirmed into this project", "applied"],
      ["a project row", "refused"],
      ["not an id", "refused"],
      ["a capture that does not exist", "refused"],
    ]);
    for (const refused of approvals.filter((item) => item.status === "refused")) expect(refused.reason).toContain("pinned as a decision");
    expect(r.w.state().items.filter((item) => item.status === "approved").map((item) => item.text)).toEqual(["Decision for: pinned in this project", "Decision for: confirmed into this project"]);
  });

  it("can approve an item the same call created, with $n", async () => {
    const r = await onProject();
    const pinned = await pin(r, { content: "Ship behind a flag" });
    const answer = await record("codex", [decisionAdd("Ship behind a flag"), { type: "decision.approve", id: "$0", captureRef: pinned }], { baseRevision: 1 });
    expect(answer.structured.results.map((result: { status: string }) => result.status)).toEqual(["applied", "applied"]);
    expect(findItem(r.w.state(), "d-2")).toMatchObject({ status: "approved", approvedVia: pinned });
  });

  it("is not something a writer can claim: an op with a status, an origin, or an approver is a malformed op", async () => {
    const r = await onProject();
    const before = r.w.fake.dump();
    const claimed = await record("codex", [{ ...decisionAdd("Use Postgres"), status: "approved" }]);
    expect(claimed.structured).toMatchObject({ ok: false, code: "invalid" });
    expect(claimed.text).toContain("ops[0].status is not allowed");
    const approver = await record("codex", [{ type: "decision.approve", id: "d-1", captureRef: "objects:1", approvedBy: "the user" }]);
    expect(approver.text).toContain("ops[0].approvedBy is not allowed");
    expect(r.w.fake.dump()).toEqual(before);
  });
});

describe("a v1 save and a resume beside record_ops (section F rows 8 and 13, in mode on)", () => {
  const consistent = (r: RouteWorld) => {
    expect(r.w.ledgerRow().revision).toBe(r.w.handoffs().at(-1)!.revision);
    for (const row of r.w.handoffs()) expect(parseHandoffProposalOfCli(row.proposal).ok, `revision ${row.revision}`).toBe(true);
  };
  const save = (proposalOf: unknown, base: number, source = "claude-code") =>
    mcp("post_agent_event", { kind: "handoff", title: "Handoff", body: "Agent reported state", source, proposal: proposalOf, expectedBaseRevision: base });

  it("resumes what record_ops wrote, and a v1 save on top of it works with the window row consistent", async () => {
    const r = await onProject();
    expect(await record("codex", [decisionAdd("Use Postgres"), { type: "seal", nextAction: "Write the migration" }])).toMatchObject({ structured: { revision: 2 } });
    consistent(r);

    const resumed = await mcp("prepare_handoff", { destination: "claude-code", currentRepo: repoAt("main") });
    expect(resumed.structured).toMatchObject({ ok: true, revision: 2, sourceAgent: "codex" });
    expect(resumed.structured.proposal.nextAction).toBe("Write the migration");
    expect(resumed.structured.proposal.decisions.map((item: { decision: string }) => item.decision)).toContain("Use Postgres");

    const saved = await save({ ...resumed.structured.proposal, nextAction: "Run the migration", unverified: ["Migration not run"] }, 2);
    expect(saved.structured).toMatchObject({ ok: true, revision: 3, headRevision: 3 });
    consistent(r);
    expect(texts(r, "decision")).toEqual(["Keep guest checkout", "Use Postgres"]);
    expect(workstreamOf(r.w.state(), "main")?.nextActions.map((claim) => claim.text)).toEqual(["Run the migration"]);

    // And record_ops goes on from there.
    expect(await record("codex", [decisionAdd("Use Redis")], { baseRevision: 3 })).toMatchObject({ structured: { ok: true, revision: 4 } });
    consistent(r);
    expect(r.w.fake.rows("handoffs").map((row) => row.revision).sort()).toEqual([1, 2, 3, 4]);
  });

  it("row 8: a v1 save based on an older revision merges cleanly with what record_ops wrote since, and keeps all of it", async () => {
    const r = await onProject();
    const resumed = await mcp("prepare_handoff", { destination: "claude-code", currentRepo: repoAt("main") });
    expect(resumed.structured.revision).toBe(1);
    // A second agent records a decision while the first still holds revision 1.
    expect(await record("codex", [decisionAdd("Use Postgres")])).toMatchObject({ structured: { revision: 2 } });
    const saved = await save({ ...resumed.structured.proposal, unverified: ["Tests not run", "Smoke test"] }, 1);
    expect(saved.structured).toMatchObject({ ok: true, revision: 3 });
    consistent(r);
    expect(texts(r, "decision")).toEqual(["Keep guest checkout", "Use Postgres"]);
    expect(workstreamOf(r.w.state(), "main")?.tasks.map((task) => task.text).sort()).toEqual(["Smoke test", "Tests not run"]);
  });

  it("row 8: a v1 save that touches what record_ops changed since is the same 409 as ever, and writes nothing", async () => {
    const r = await onProject();
    const resumed = await mcp("prepare_handoff", { destination: "claude-code", currentRepo: repoAt("main") });
    expect(await record("codex", [{ type: "seal", nextAction: "Fix rounding" }])).toMatchObject({ structured: { revision: 2 } });
    const before = r.w.fake.dump();
    const conflicting = await save({ ...resumed.structured.proposal, nextAction: "Add the e2e test" }, 1);
    expect(conflicting.structured).toMatchObject({ ok: false, code: "stale-revision" });
    expect(r.w.fake.dump()).toEqual(before);
  });
});

describe("the ledger read tool and /api/cli/ledger", () => {
  const longDecision = (n: number) => decisionAdd(`Decision ${n}: ${"words ".repeat(20).trim()}`, "Because it was agreed after a long talk.");

  async function many() {
    const r = await onProject();
    await record("claude-code", Array.from({ length: 29 }, (_, n) => longDecision(n + 1)).slice(0, 29), {}, "main");
    return r;
  }

  it("pages the items newest first with a cursor, and every item arrives once", async () => {
    const r = await many();
    const first = await cliLedger({ repository: "litterthanlit/hypher", branch: "main" });
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ ok: true, ledgerOn: true, mode: "on", revision: 2, branch: "main", counts: { decisions: 30, constraints: 1, retired: 0, disputes: 0, workstreams: 1 } });
    expect(first.body.note).toContain("Ledger: on for this project.");
    expect(first.body.items).toMatchObject({ total: 31, returned: 25 });
    expect(first.body.items.next).toMatch(/^s:\d+$/);
    expect(first.body.disputes).toMatchObject({ total: 0, returned: 0, next: null });
    expect(first.body.workstreams).toMatchObject({ total: 1, next: null });
    expect(first.body.workstreams.list[0]).toMatchObject({ branch: "main", current: true });

    const second = await cliLedger({ repository: "litterthanlit/hypher", section: "items", cursor: first.body.items.next });
    expect(second.body.note).toBeUndefined();
    expect(second.body.disputes).toBeUndefined();
    expect(second.body.items).toMatchObject({ total: 31, returned: 6, next: null });
    const ids = [...first.body.items.list, ...second.body.items.list].map((item: { id: string }) => item.id);
    expect(new Set(ids).size).toBe(31);
    // Newest first by position in the log; the oldest item, the first save's decision, comes last.
    const seqs = ids.map((id: string) => findItem(r.w.state(), id)!.seq);
    expect(seqs).toEqual([...seqs].sort((a, b) => b - a));
    expect(ids.at(-1)).toBe("d-1");

    // A smaller page, by the tool.
    const small = await mcp("read_ledger", { repository: "litterthanlit/hypher", section: "items", limit: 10 });
    expect(small.structured.items).toMatchObject({ returned: 10, total: 31 });
    const pages = [small.structured.items.list.length];
    let cursor = small.structured.items.next as string | null;
    while (cursor) {
      const page = await mcp("read_ledger", { repository: "litterthanlit/hypher", section: "items", limit: 10, cursor });
      pages.push(page.structured.items.list.length);
      cursor = page.structured.items.next;
    }
    expect(pages).toEqual([10, 10, 10, 1]);
    expect(small.text).toContain("items: 10 of 31 (more: section items, cursor s:");

    // A page keeps its place when a new item arrives meanwhile.
    await record("codex", [decisionAdd("Arrived meanwhile")], { baseRevision: 2 });
    const later = await cliLedger({ repository: "litterthanlit/hypher", section: "items", cursor: first.body.items.next });
    expect(later.body.items.list.map((item: { id: string }) => item.id)).toEqual(second.body.items.list.map((item: { id: string }) => item.id));
  });

  it("leaves retired items out unless asked, and filters by kind", async () => {
    const r = await onProject();
    await record("claude-code", [decisionAdd("Use Postgres"), { type: "decision.retire", id: "d-1", reason: "Replaced by the database choice" }, constraintAdd("Keep the CLI offline")]);
    const active = await cliLedger({ repository: "litterthanlit/hypher", section: "items" });
    expect(active.body.items.list.map((item: { id: string }) => item.id).sort()).toEqual(["c-1", "c-2", "d-2"]);
    const all = await cliLedger({ repository: "litterthanlit/hypher", section: "items", includeRetired: "true" });
    expect(all.body.items.list.find((item: { id: string }) => item.id === "d-1")).toMatchObject({ status: "retired", retiredReason: "Replaced by the database choice" });
    const constraints = await mcp("read_ledger", { repository: "litterthanlit/hypher", section: "items", kind: "constraint" });
    expect(constraints.structured.items.list.map((item: { id: string }) => item.id).sort()).toEqual(["c-1", "c-2"]);
    expect(findItem(r.w.state(), "d-1")?.status).toBe("retired");
  });

  it("writes the note for the branch asked about, and lists that branch's workstream first", async () => {
    await onProject();
    await record("codex", [{ type: "seal", goal: "Ship guest checkout", nextAction: "Fix rounding on main" }, { type: "task.upsert", text: "Cart totals", status: "done" }], { baseRevision: 1 }, "main");
    await record("claude-code", [{ type: "seal", goal: "Spike the side idea", nextAction: "Try the side idea" }, { type: "blocker.add", text: "CI is red" }], { baseRevision: 1 }, "feature/side");

    const onMain = await mcp("read_ledger", { repository: "litterthanlit/hypher", branch: "main" });
    expect(onMain.structured.note).toContain("Next: Fix rounding on main.");
    expect(onMain.structured.note).toContain("Completed (agent-reported, not verified): Cart totals.");
    expect(onMain.structured.workstreams.list.map((ws: { branch: string; current: boolean }) => [ws.branch, ws.current])).toEqual([["main", true], ["feature/side", false]]);

    const onSide = await mcp("read_ledger", { repository: "litterthanlit/hypher", branch: "feature/side" });
    expect(onSide.structured.note).toContain("Next: Try the side idea.");
    expect(onSide.structured.note).toContain("Blockers: CI is red.");
    expect(onSide.structured.workstreams.list.map((ws: { branch: string; current: boolean }) => [ws.branch, ws.current])).toEqual([["feature/side", true], ["main", false]]);
    expect(onSide.structured.workstreams.list[0]).toMatchObject({ goal: "Spike the side idea", blockers: [{ id: "b-1", text: "CI is red" }] });

    // A branch with no workstream is shown the most recently active one, labeled.
    const fresh = await mcp("read_ledger", { repository: "litterthanlit/hypher", branch: "feature/new" });
    expect(fresh.structured.note).toContain("Workstream: branch feature/side, the most recently active; feature/new has no workstream yet.");
    expect(fresh.structured.workstreams.list.every((ws: { current: boolean }) => !ws.current)).toBe(true);

    const second = await cliLedger({ repository: "litterthanlit/hypher", section: "workstreams", limit: "1" });
    expect(second.body.workstreams).toMatchObject({ total: 2, returned: 1, next: "o:1" });
    expect((await cliLedger({ repository: "litterthanlit/hypher", section: "workstreams", limit: "1", cursor: "o:1" })).body.workstreams).toMatchObject({ returned: 1, next: null });
  });

  it("lists open disputes with what to ask the user", async () => {
    const r = await onProject();
    r.w.fake.edit(r.w.fake.rows("handoffOps").find((row) => row.type === "constraint.add")!._id, { origin: "human" });
    r.w.fake.edit(r.w.ledgerRow()._id, { foldVersion: 0 });
    await record("codex", [{ type: "constraint.retire", id: "c-1", reason: "Not needed" }]);
    const read = await mcp("read_ledger", { repository: "litterthanlit/hypher", section: "disputes" });
    expect(read.structured.disputes).toMatchObject({ total: 1, returned: 1, next: null });
    expect(read.structured.disputes.list[0]).toMatchObject({ subject: "c-1", cause: "precedence", claims: [{ kind: "retire", reason: "Not needed", by: "codex" }] });
    expect(read.structured.disputes.list[0].ask).toContain("Ask the user whether it should stand");
    expect(read.text).toContain("- c-1: c-1 stays in force.");
  });

  it("answers plainly that the ledger is not on for a project in off or shadow, and returns no lists", async () => {
    const r = await routeWorld();
    holder.current = r;
    expect(await r.w.save(proposal(), { source: "codex", base: 0, key: "k-1" })).toMatchObject({ ok: true });
    for (const mode of ["none", "off", "shadow"] as const) {
      if (mode !== "none") await r.w.setMode(mode);
      const before = r.w.fake.dump();
      const viaTool = await mcp("read_ledger", { repository: "litterthanlit/hypher" });
      const viaHttp = await cliLedger({ repository: "litterthanlit/hypher" });
      for (const answer of [viaTool.structured, viaHttp.body]) {
        expect(answer).toMatchObject({ ok: true, ledgerOn: false, mode: mode === "none" ? "off" : mode });
        expect(answer.message).toContain("decision ledger is not on");
        expect(answer.items).toBeUndefined();
        expect(answer.note).toBeUndefined();
      }
      expect(viaTool.text).toContain("so there is no ledger to read");
      expect(r.w.fake.dump()).toEqual(before);
    }
  });

  it("refuses a bad query, an unknown project, another user's project, and a missing key", async () => {
    const r = await many();
    const before = r.w.fake.dump();
    expect((await cliLedger({ repository: "litterthanlit/hypher", cursor: "s:3" })).body).toMatchObject({ ok: false, code: "invalid" });
    expect((await cliLedger({ repository: "litterthanlit/hypher", section: "items", cursor: "o:3" })).body.error).toContain("cursor is not one this server gave for items");
    expect((await cliLedger({ repository: "litterthanlit/hypher", section: "everything" })).body.error).toContain("section must be one of");
    expect((await cliLedger({ repository: "litterthanlit/hypher", limit: "0" })).body.error).toContain("limit must be a positive whole number");
    expect((await cliLedger({ branch: "main" })).body.error).toContain("Name the project");
    expect((await cliLedger({ repository: "nobody/nothing" })).body).toMatchObject({ ok: false, code: "unmatched" });
    expect((await cliLedger({ projectId: String(r.w.projectId), repository: "someone/else" })).body).toMatchObject({ ok: false, code: "wrong-project" });
    expect((await cliLedger({ projectId: String(r.w.projectId) }, OTHER_KEY)).body).toMatchObject({ ok: false, code: "wrong-project" });
    const { GET } = await import("../cli/ledger/route");
    const anonymous = await GET(new NextRequest("https://www.hypher.app/api/cli/ledger?repository=litterthanlit/hypher"));
    expect(anonymous.status).toBe(401);
    expect(r.w.fake.dump()).toEqual(before);
  });

  it("does not answer from a window when the ledger and the saved rows are apart", async () => {
    const r = await many();
    r.w.fake.edit(r.w.ledgerRow()._id, { revision: 0 });
    const before = r.w.fake.dump();
    const read = await cliLedger({ repository: "litterthanlit/hypher" });
    expect(read.status).toBe(409);
    expect(read.body).toMatchObject({ ok: false, code: "ledger-out-of-step" });
    expect(read.body.error).toContain("cannot be read now");
    expect(read.body.error).toContain("does not answer from a window");
    expect(r.w.fake.dump()).toEqual(before);
  });
});

describe("the note in the Builder Brief and in prepare_handoff (mode on)", () => {
  it("gives get_project_context the budgeted ledger note in place of the window's packet", async () => {
    const r = await onProject();
    await record("codex", [constraintAdd("Keep the CLI offline"), decisionAdd("Use Postgres"), { type: "seal", goal: "Ship guest checkout", nextAction: "Write the migration" }]);
    const brief = await mcp("get_project_context", { projectId: String(r.w.projectId) });
    const text = brief.text;
    expect(text).toContain("# Builder Brief: Hypher");
    expect(text).toContain("Authoritative record: structured handoff revision 2");
    expect(text).toContain("<hypher-memory>");
    expect(text).toContain("Ledger: on for this project.");
    expect(text).toContain("c-2: Keep the CLI offline (agent report)");
    expect(text).toContain("d-2: Use Postgres (agent report), because Because it was agreed.");
    expect(text).toContain("Next: Write the migration.");
    // Constraints first, then decisions, then the next action last.
    expect(text.indexOf("Constraints:")).toBeLessThan(text.indexOf("Decisions:"));
    expect(text.indexOf("Decisions:")).toBeLessThan(text.indexOf("Next: Write the migration."));
    // Not the v1 packet, and not a diff between two branches' windows.
    expect(text).not.toContain("Agent-reported: Use Postgres");
    expect(text).not.toContain("Changed since revision");
    expect(text).not.toContain("Memory does not transfer code or uncommitted files.\n\nActive source check");
    expect(brief.structured.context).toBe(text);

    // prepare_handoff with only a project is the Brief too.
    const read = await mcp("prepare_handoff", { projectId: String(r.w.projectId) });
    expect(read.text).toContain("Ledger: on for this project.");
    // And the resume (with a destination) carries the same note, rendered for the caller's branch.
    const resumed = await mcp("prepare_handoff", { destination: "claude-code", currentRepo: repoAt("main") });
    expect(resumed.text).toContain("Prepared handoff revision 2 for claude-code.");
    expect(resumed.text).toContain("Ledger: on for this project.");
    expect(resumed.text).toContain("Next: Write the migration.");
    expect(resumed.text).not.toContain("Agent-reported: ");
    // The structured result is still the v1 window, which every installed CLI reads. Since slice 6 it also
    // carries the note itself as a field: a client must not learn that the ledger is on by reading prose,
    // because an installed CLI never updates itself. It is the same string the text shows.
    expect(resumed.structured.proposal.nextAction).toBe("Write the migration");
    expect(typeof resumed.structured.ledgerNote).toBe("string");
    expect(resumed.structured.ledgerNote).toContain("Ledger: on for this project.");
    expect(resumed.text).toContain(resumed.structured.ledgerNote);
  });

  it("leaves ledgerNote out of the structured answer for a project in off or shadow, and for a resume that was refused", async () => {
    for (const mode of ["off", "shadow"] as const) {
      const r = await routeWorld();
      holder.current = r;
      if (mode === "shadow") await r.w.setMode("shadow");
      expect(await r.w.save(proposal(), { source: "codex", base: 0, key: "k-1" })).toMatchObject({ ok: true, revision: 1 });
      if (mode === "shadow") await r.w.drain();
      const resumed = await mcp("prepare_handoff", { destination: "claude-code", currentRepo: repoAt("main") });
      expect(resumed.structured, `mode ${mode}`).toMatchObject({ ok: true, code: "prepared", revision: 1 });
      expect(Object.keys(resumed.structured), `mode ${mode}`).not.toContain("ledgerNote");
      expect(resumed.text, `mode ${mode}`).not.toContain("Ledger: on");
    }
    // In mode on, a resume the ledger could not serve has no note either.
    const r = await onProject();
    r.w.fake.edit(r.w.ledgerRow()._id, { revision: 0 });
    const refused = await mcp("prepare_handoff", { destination: "claude-code", currentRepo: repoAt("main") });
    expect(refused.structured).toMatchObject({ ok: false, code: "ledger-out-of-step" });
    expect(Object.keys(refused.structured)).not.toContain("ledgerNote");
  });

  it("says so, and keeps the window labeled as a window, when the ledger is on and cannot be read", async () => {
    const r = await onProject();
    await record("codex", [decisionAdd("Use Postgres")]);
    r.w.fake.edit(r.w.ledgerRow()._id, { revision: 0 });
    const brief = await mcp("get_project_context", { projectId: String(r.w.projectId) });
    expect(brief.text).toContain("The decision ledger is on for this project and could not be read just now: the ledger is at revision 0 and the saved handoffs are at revision 2, so 2 of them are not in it.");
    expect(brief.text).toContain("What follows is the last saved window: at most 8 decisions and 8 constraints. It is not the whole ledger");
    expect(brief.text).toContain("Agent-reported: Use Postgres");
    expect(brief.text).not.toContain("Ledger: on for this project.");
    // A resume is refused the same way it always was in mode on: no receipt, nothing served around the ledger.
    const resumed = await mcp("prepare_handoff", { destination: "claude-code", currentRepo: repoAt("main") });
    expect(resumed.structured).toMatchObject({ ok: false, code: "ledger-out-of-step" });
  });
});

describe("record_ops over /api/agent/events and over OAuth", () => {
  const body = (ops: Ops, over: Record<string, unknown> = {}) => ({
    source: "claude-code",
    recordOps: { baseRevision: 1, repo: repoAt("main"), ops, ...over },
  });

  it("takes the call as { source, recordOps } with the same checks and the same answer as the tool", async () => {
    const r = await onProject();
    const answer = await events(body([decisionAdd("Use Postgres"), { type: "seal", nextAction: "Write the migration" }]));
    expect(answer.status).toBe(200);
    expect(answer.body).toMatchObject({ ok: true, status: 200, code: "recorded", revision: 2, counts: { applied: 2 } });
    expect(answer.body.results[0]).toEqual({ index: 0, type: "decision.add", status: "applied", id: "d-2" });
    expect(r.w.fake.rows("handoffOps").filter((row) => row.revision === 2).every((row) => row.origin === "agent" && row.actor.agent === "claude-code" && row.actor.client === "hypher-cli")).toBe(true);
    // An identical retry is the original answer.
    expect((await events(body([decisionAdd("Use Postgres"), { type: "seal", nextAction: "Write the migration" }]))).body).toMatchObject({ code: "already-recorded", revision: 2 });
    // Other events are untouched by this: they still go to the event action.
    const event = await events({ source: "codex", kind: "build_log", title: "Ran tests", body: "All green.", projectId: String(r.w.projectId) });
    expect(event.body).toMatchObject({ ok: true, status: 200 });
    expect(r.called).toContain("agentEvents:createFromApiRequest");
    expect(r.w.fake.rows("agentEvents").some((row) => row.title === "Ran tests")).toBe(true);
  });

  it("refuses a mixed command, an unknown field, a writer-set origin, a project that is not the key's, and a missing key", async () => {
    const r = await onProject();
    const before = r.w.fake.dump();
    expect((await events({ ...body([decisionAdd("Use Postgres")]), proposal: proposal() })).body).toMatchObject({ ok: false, code: "invalid", error: "Send recordOps alone: proposal is a different command." });
    expect((await events({ ...body([decisionAdd("Use Postgres")]), title: "Hello" })).body.error).toBe("title is not allowed with recordOps");
    expect((await events(body([decisionAdd("Use Postgres")], { origin: "human" }))).body.error).toContain("origin is not allowed. A writer never sets origin, status, or approval");
    expect((await events({ source: "codex", recordOps: [] })).body.error).toContain("recordOps must be an object");
    expect((await events(body([decisionAdd("Use Postgres")]), OTHER_KEY)).body).toMatchObject({ ok: false, code: "unmatched" });
    const { POST } = await import("../agent/events/route");
    const anonymous = await POST(new Request("https://www.hypher.app/api/agent/events", { method: "POST", body: JSON.stringify(body([decisionAdd("Use Postgres")])) }));
    expect(anonymous.status).toBe(401);
    expect(r.w.fake.dump()).toEqual(before);
  });

  it("works for an OAuth caller too, on the tool and on the read tool", async () => {
    const r = await onProject();
    const token = "hya_oauth_access_token";
    const answer = await mcp("record_ops", { source: "claude-code", baseRevision: 1, repo: repoAt("main"), ops: [decisionAdd("Use Postgres")] }, token);
    expect(answer.structured).toMatchObject({ ok: true, revision: 2 });
    expect(r.called).toContain("ledgerApi:recordOpsFromOAuthRequest");
    const read = await mcp("read_ledger", { repository: "litterthanlit/hypher" }, token);
    expect(read.structured).toMatchObject({ ok: true, ledgerOn: true, revision: 2 });
    expect(r.called).toContain("ledgerApi:readFromOAuthRequest");
  });
});

describe("a resume over /api/agent/events (the resume object), in every ledger mode", () => {
  /** A project whose revision 1 was saved by codex, in the mode asked for. */
  async function savedIn(mode: "off" | "shadow" | "on") {
    if (mode === "on") return await onProject();
    const r = await routeWorld();
    holder.current = r;
    if (mode === "shadow") await r.w.setMode("shadow");
    expect(await r.w.save(proposal(), { source: "codex", base: 0, key: "k-1" })).toMatchObject({ ok: true, revision: 1 });
    if (mode === "shadow") await r.w.drain();
    return r;
  }
  /** What the route logged when the action threw, so a failure names the validator and not only the 500. */
  const logged = () => vi.mocked(console.error).mock.calls.map((call) => call.join(" ")).join("\n");

  it("answers ok with the saved revision, when it was saved, and who saved it, through the action's return validator", async () => {
    for (const mode of ["off", "shadow", "on"] as const) {
      const r = await savedIn(mode);
      const saved = r.w.handoffs().at(-1)!;
      expect(saved.generatedAt, `mode ${mode}`).toEqual(expect.any(Number));

      const resumed = await events({ source: "claude-code", resume: { destination: "claude-code", currentRepo: repoAt("main") } });
      expect(resumed.status, `mode ${mode}: ${logged()}`).toBe(200);
      expect(resumed.body, `mode ${mode}`).toMatchObject({ ok: true, status: 200, revision: 1, sourceAgent: "codex" });
      expect(resumed.body.savedAt, `mode ${mode}`).toBe(saved.generatedAt);
      expect(r.called, `mode ${mode}`).toContain("structuredHandoffs:deliverForUser");
    }
  });
});

describe("how an agent learns about the ledger", () => {
  it("lists record_ops and read_ledger, says to use them only when the ledger is on, and leaves the default save path as it was", async () => {
    await onProject();
    const { POST } = await import("./route");
    const rpc = async (method: string) => {
      const response = await POST(new NextRequest("https://www.hypher.app/api/mcp", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${API_KEY}` },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method }),
      }));
      return (await response.json()).result;
    };
    const init = await rpc("initialize");
    const instructions: string = init.instructions;
    expect(instructions).toContain("Decision ledger (only for a project whose handoff note says \"Ledger: on\"");
    expect(instructions).toContain("record_ops");
    expect(instructions).toContain("read_ledger");
    expect(instructions).toContain("If the note does not say the ledger is on, or record_ops answers that it is not, ignore these two tools and save as above.");
    // The save and resume steps agents follow today are still there, in the same words.
    expect(instructions).toContain("post_agent_event with kind handoff, source (this agent: claude-code, codex, or cursor), and proposal:");
    expect(instructions).toContain("1. prepare_handoff with currentRepo, collected with git (see prepare_handoff).");
    expect(instructions).toContain("3. acknowledge_handoff with the receiptId, revision, destination, and projectId from that result.");

    const tools = (await rpc("tools/list")).tools as Array<{ name: string; description: string; inputSchema: any }>;
    const record = tools.find((tool) => tool.name === "record_ops")!;
    const read = tools.find((tool) => tool.name === "read_ledger")!;
    expect(record.description).toMatch(/^Only when the handoff note says this project's decision ledger is on/);
    expect(record.description).toContain("You cannot set origin, status, or approval");
    expect(record.inputSchema.required).toEqual(["source", "baseRevision", "repo", "ops"]);
    expect(record.inputSchema.properties.ops.maxItems).toBe(50);
    expect(Object.keys(record.inputSchema.properties.ops.items.properties)).not.toContain("origin");
    expect(read.description).toMatch(/^Only when the handoff note says this project's decision ledger is on/);
    // post_agent_event still describes the save agents follow today.
    expect(tools.find((tool) => tool.name === "post_agent_event")!.description).toContain("For a handoff another agent can resume, send kind handoff, source, and proposal.");
  });
});

describe("the owner script for section F row 14, against the real routes", () => {
  /** `fetch` as the script calls it, answered by the real route handlers. */
  async function routes(input: URL | string, init?: RequestInit): Promise<Response> {
    const url = new URL(String(input));
    if (url.pathname === "/api/agent/events") {
      const { POST } = await import("../agent/events/route");
      return await POST(new Request(url, init));
    }
    const { GET } = await import("../cli/ledger/route");
    return await GET(new NextRequest(url, init as never));
  }
  async function script(args: string[], key = API_KEY) {
    const { main } = await import("../../../../../script/ledger-concurrency-check.mjs");
    const out: string[] = [];
    const err: string[] = [];
    const code = await main(["--repo", "litterthanlit/hypher", "--branch", "main", "--commit", "abc123", "--base-url", "https://hypher.example", ...args], {
      env: { HYPHER_API_KEY: key },
      stdout: { write: (text: string) => out.push(text) },
      stderr: { write: (text: string) => err.push(text) },
      fetchImpl: routes as typeof fetch,
    });
    return { code: code as number, out: out.join(""), err: err.join("") };
  }

  it("fires two record_ops calls together, finds both tasks in the ledger, and drops them again", async () => {
    const r = await onProject();
    const dry = await script([]);
    expect(dry.code).toBe(0);
    expect(dry.out).toContain("Ledger of Hypher is on, at revision 1; branch main.");
    expect(r.w.ledgerRow().revision).toBe(1);

    const result = await script(["--execute"]);
    expect(result.err).toBe("");
    expect(result.out).toContain("PASS: both ops landed, as revisions 2 and 3. No op was lost.");
    const upserts = r.w.fake.rows("handoffOps").filter((row) => row.type === "task.upsert" && row.actor?.agent === "ledger-concurrency-check");
    expect(upserts.map((row) => [row.baseRevision, row.actor.agent, row.origin])).toEqual([[1, "ledger-concurrency-check", "agent"], [1, "ledger-concurrency-check", "agent"]]);
    expect(upserts.map((row) => JSON.parse(row.payload).text).sort()).toEqual([
      expect.stringMatching(/^Concurrency check [0-9a-f]{8} A$/),
      expect.stringMatching(/^Concurrency check [0-9a-f]{8} B$/),
    ]);
    // Cleaned up: the workstream holds only what it held before, and the ledger is at the revision after the cleanup call.
    expect(workstreamOf(r.w.state(), "main")?.tasks.filter((task) => task.text.startsWith("Concurrency check"))).toEqual([]);
    expect(r.w.ledgerRow().revision).toBe(4);
    expect(result.out + result.err).not.toContain(API_KEY);
  });

  it("refuses a project whose ledger is not on, before it writes anything", async () => {
    const r = await routeWorld();
    holder.current = r;
    await r.w.setMode("shadow");
    expect(await r.w.save(proposal(), { source: "codex", base: 0, key: "k-1" })).toMatchObject({ ok: true });
    await r.w.drain();
    const before = r.w.fake.dump();
    for (const extra of [[], ["--execute"]]) {
      const result = await script(extra);
      expect(result.code).toBe(2);
      expect(result.err).toContain("Refusing to run: this project's decision ledger is not on (mode shadow).");
    }
    expect(r.w.fake.dump()).toEqual(before);
  });
});

describe("the test harness is as strict as Convex", () => {
  it("checks the arguments and the answers of every function against their validators", async () => {
    const r = await onProject();
    const { api } = await import("../../../../convex/_generated/api");
    await expect(r.fetchAction(api.ledgerApi.recordOpsFromApiRequest, { apiKey: API_KEY, request: {}, bogus: 1 })).rejects.toThrow("ArgumentValidationError in ledgerApi:recordOpsFromApiRequest");
    await expect(r.fetchAction(api.ledgerApi.readFromApiRequest, { apiKey: API_KEY })).rejects.toThrow("ArgumentValidationError");
    // A wrong repository is a plain refusal, not a thrown error.
    expect(await r.fetchAction(api.ledgerApi.readFromApiRequest, { apiKey: API_KEY, query: { repository: "nobody/nothing" } })).toMatchObject({ ok: false, code: "unmatched" });
  });
});

// Keeps the helper the other describes share from being reported as unused when a filter runs one block.
void items;
