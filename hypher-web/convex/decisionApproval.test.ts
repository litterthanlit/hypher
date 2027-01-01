import { describe, expect, it } from "vitest";
import { approvalPath, parseApprovalIds, withApprovalAsk } from "../shared/decisionApproval";
import { FakeConvex } from "../shared/ledgerFakeConvex";
import { saysTheSame } from "../shared/structuredHandoff";
import { proposal } from "../shared/ledgerWorld";
import type { Id } from "./_generated/dataModel";
import { setMode } from "./ledger";
import { recordOpsForUser } from "./ledgerApi";
import { answerDecisions, getDecisions } from "./ledgerHuman";
import { appendAndStore } from "./lib/ledgerEngine";
import { put } from "./objects";
import { commitForUser, deliverForUser } from "./structuredHandoffs";

type Handler = (ctx: any, args: any) => Promise<any>;
const handlerOf = (fn: unknown) => (fn as { _handler: Handler })._handler;
const REPO = { repository: "litterthanlit/hypher", branch: "main", commit: "abc1234", dirty: false };

async function start(mode: "on" | "off" = "on") {
  const fake = new FakeConvex();
  for (const userId of ["u1", "u2"]) await fake.seed("betaAccess", { userId, grantedAt: 1 });
  const projectId = await fake.seed("objects", { userId: "u1", kind: "project", name: "Hypher", githubRepo: REPO.repository, createdAt: 1, modifiedAt: 1 });
  if (mode === "on") await fake.run(handlerOf(setMode), { userId: "u1", projectId, mode: "on", now: 10 });
  const as = (userId: string | null, fn: unknown, args: Record<string, unknown>) =>
    fake.run((ctx) => handlerOf(fn)({ ...ctx, auth: { getUserIdentity: async () => (userId ? { subject: userId } : null) } }, args), {});
  const agent = async (ops: unknown[]) => {
    const base: number = fake.rows("projectLedger")[0]?.revision ?? 0;
    const result = await fake.run(handlerOf(recordOpsForUser), {
      userId: "u1", projectId, source: "codex", now: 20 + base,
      call: { baseRevision: base, idempotencyKey: `k-${fake.rows("handoffOps").length}-${JSON.stringify(ops).length}`, repo: REPO, ops },
    });
    return result;
  };
  const page = (ids: string[], userId = "u1") => as(userId, getDecisions, { projectId, ids });
  const answer = (choice: "approve" | "reject", decisions: Array<{ id: string; shown: string }>, userId: string | null = "u1", reason?: string) =>
    as(userId, answerDecisions, { projectId, answer: choice, ...(reason === undefined ? {} : { reason }), decisions: decisions.map(({ id, shown }) => ({ id, shown })) });
  const item = (id: string) => fake.rows("ledgerItems").find((row) => row.displayId === id);
  const pin = (content: string) => as("u1", put, { projectId, kind: "note", content, captureType: "decision", pinnedAsDecision: true, createdAt: 11, modifiedAt: 11 });
  const resume = () => fake.run(handlerOf(deliverForUser), {
    userId: "u1", projectId, destinationProjectId: projectId, destination: "claude-code", currentRepo: REPO, result: "prepared", now: 90,
  });
  const save = (over: Parameters<typeof proposal>[0], expectedBaseRevision: number) => fake.run(handlerOf(commitForUser), {
    userId: "u1", projectId, source: "codex", title: "t", body: "b", expectedBaseRevision, idempotencyKey: `s-${expectedBaseRevision}`, now: 50,
    proposal: proposal({ ...over, repo: REPO }),
  });
  return { fake, projectId, as, agent, page, answer, item, pin, resume, save };
}

const add = (text: string, extra: Record<string, unknown> = {}) => ({ type: "decision.add", text, reason: "It came up in chat", ...extra });

describe("one yes", () => {
  it("shows an agent's exact words, approves them all with one press, and the next agent reads them as approved with no save", async () => {
    const w = await start();
    const recorded = await w.agent([add("Proof comes first"), add("Ask before paid keys")]);
    expect(recorded.awaitingApproval).toEqual(["d-1", "d-2"]);

    const before = w.fake.dump();
    const shown = await w.page(["d-1", "d-2"]);
    expect(shown).toMatchObject({
      projectName: "Hypher",
      decisions: [
        { id: "d-1", text: "Proof comes first", reason: "It came up in chat", status: "reported", suggestedBy: "codex", replaces: null },
        { id: "d-2", text: "Ask before paid keys" },
      ],
    });
    expect(w.fake.dump()).toEqual(before);

    expect(await w.answer("approve", shown.decisions)).toEqual({ ok: true });
    for (const id of ["d-1", "d-2"]) {
      const approved = w.item(id)!;
      expect(approved.status).toBe("approved");
      expect(w.fake.rows("objects").find((row) => row._id === approved.approvedVia)).toMatchObject({ content: approved.text, pinnedAsDecision: true });
    }
    const next = await w.resume();
    expect(next.proposal.decisions).toEqual(expect.arrayContaining([
      expect.objectContaining({ decision: "Proof comes first", status: "approved" }),
      expect.objectContaining({ decision: "Ask before paid keys", status: "approved" }),
    ]));
  });

  it("replaces the person's earlier decision only after the yes", async () => {
    const w = await start();
    await w.agent([add("Council first")]);
    await w.answer("approve", (await w.page(["d-1"])).decisions);
    const change = await w.agent([{ type: "decision.supersede", id: "d-1", text: "Proof first", reason: "New evidence" }]);
    expect(change.awaitingApproval).toEqual(["d-2"]);
    expect(w.item("d-1")!.status).toBe("approved");
    const shown = await w.page(["d-2"]);
    expect(shown.decisions[0].replaces).toEqual({ text: "Council first", approved: true, inUse: true });
    expect(await w.answer("approve", shown.decisions)).toEqual({ ok: true });
    expect(w.item("d-1")!.status).toBe("retired");
    expect(w.item("d-2")!.status).toBe("approved");
  });

  it("drops a suggestion on no, and leaves the decision it wanted to replace alone", async () => {
    const w = await start();
    await w.agent([add("Council first")]);
    await w.answer("approve", (await w.page(["d-1"])).decisions);
    await w.agent([{ type: "decision.supersede", id: "d-1", text: "Proof first", reason: "New evidence" }]);
    expect(await w.answer("reject", (await w.page(["d-2"])).decisions)).toEqual({ ok: true });
    expect(w.item("d-2")).toMatchObject({ status: "retired", retiredReason: "The builder said no" });
    expect(w.item("d-1")!.status).toBe("approved");
    expect(w.fake.rows("ledgerDisputes")).toEqual([]);
  });

  it("tells the next agent about a no, in the person's words when they gave any", async () => {
    const w = await start();
    await w.agent([add("Keep a sliding log"), add("Refill with setInterval")]);
    await w.answer("reject", (await w.page(["d-1"])).decisions);
    await w.answer("reject", (await w.page(["d-2"])).decisions, "u1", "  Leaks a timer\r\nper key ");
    expect(w.item("d-2")).toMatchObject({ status: "retired", retiredReason: "Leaks a timer per key" });
    expect((await w.resume()).ledgerNote).toContain(
      'Rejected or retired by the user (do not propose or build these again unless the user asks): "Refill with setInterval", because Leaks a timer per key. "Keep a sliding log" (no reason given).\n'
    );
  });

  it("saves nothing when the reason holds a secret, and says so", async () => {
    const w = await start();
    await w.agent([add("Keep a sliding log")]);
    const { decisions } = await w.page(["d-1"]);
    const before = w.fake.dump();
    expect(await w.answer("reject", decisions, "u1", `It needs ${"ghp_"}${"a1B2".repeat(9)}`)).toEqual({ ok: false, code: "secret" });
    expect(w.fake.dump()).toEqual(before);
  });

  it.each(["approve", "reject"] as const)("shows what a suggestion already on record would replace, and %s settles it", async (choice) => {
    const w = await start();
    await w.agent([add("Council first")]);
    await w.answer("approve", (await w.page(["d-1"])).decisions);
    await w.agent([add("Proof first")]);
    const change = await w.agent([{ type: "decision.supersede", id: "d-1", text: "Proof first", reason: "New evidence" }]);
    expect(change.awaitingApproval).toEqual(["d-2"]);
    const { decisions } = await w.page(["d-2"]);
    expect(decisions[0].replaces).toEqual({ text: "Council first", approved: true, inUse: true });
    expect(await w.answer(choice, decisions)).toEqual({ ok: true });
    expect(["d-1", "d-2"].map((id) => w.item(id)!.status)).toEqual(choice === "approve" ? ["retired", "approved"] : ["approved", "retired"]);
    expect(w.fake.rows("ledgerDisputes")).toEqual([]);
  });

  it("does not offer one yes for a suggestion that would replace two approved decisions", async () => {
    const w = await start();
    await w.agent([add("Council first"), add("Proof first"), add("Speed first")]);
    await w.answer("approve", (await w.page(["d-1", "d-3"])).decisions);
    await w.agent([{ type: "decision.supersede", id: "d-1", text: "Proof first", reason: "New evidence" }]);
    const shown = await w.page(["d-2"]);
    await w.agent([{ type: "decision.supersede", id: "d-3", text: "Proof first", reason: "Also replace this" }]);
    expect(await w.page(["d-2"])).toBeNull();
    expect((await w.answer("approve", shown.decisions)).ok).toBe(false);
    expect(w.item("d-1")!.status).toBe("approved");
    expect(w.item("d-3")!.status).toBe("approved");
  });

  it.each([false, true])("refuses a second merged replacement the ledger cannot keep (same call: %s)", async (sameCall) => {
    const w = await start();
    await w.agent([add("Council first"), add("Proof first"), add("Speed first")]);
    await w.answer("approve", (await w.page(["d-1"])).decisions);
    const replace = (text: string) => ({ type: "decision.supersede", id: "d-1", text, reason: "New evidence" });
    if (!sameCall) await w.agent([replace("Proof first")]);
    const before = w.fake.dump();
    const result = await w.agent(sameCall ? [replace("Proof first"), replace("Speed first")] : [replace("Speed first")]);
    expect(result).toMatchObject({ ok: false, status: 409, error: expect.stringContaining("d-1") });
    expect(w.fake.dump()).toEqual(before);
    if (!sameCall) {
      expect((await w.agent([replace("Proof first")])).ok).toBe(true);
      expect(await w.answer("reject", (await w.page(["d-2"])).decisions)).toEqual({ ok: true });
      expect((await w.agent([replace("Speed first")])).awaitingApproval).toEqual(["d-3"]);
      expect((await w.page(["d-3"])).decisions[0].replaces.text).toBe("Council first");
    }
  });

  it("refuses to reword a waiting replacement into another suggestion, and says what to do instead", async () => {
    const w = await start();
    await w.agent([add("Council first")]);
    await w.answer("approve", (await w.page(["d-1"])).decisions);
    await w.agent([add("Speed first")]);
    const reword = (id: string) => ({ type: "decision.supersede", id, text: "Speed first", reason: "Better words" });
    await w.agent([{ type: "decision.supersede", id: "d-1", text: "Proof first", reason: "New evidence" }]);
    const before = w.fake.dump();
    const result = await w.agent([reword("d-3")]);
    expect(result).toMatchObject({ ok: false, code: "pending-replacement", error: expect.stringContaining("Supersede d-1") });
    expect(w.fake.dump()).toEqual(before);
    expect((await w.agent([reword("d-1")])).awaitingApproval).toEqual(["d-2"]);
    const { decisions } = await w.page(["d-2"]);
    expect(decisions[0].replaces.text).toBe("Council first");
    expect(await w.answer("approve", decisions)).toEqual({ ok: true });
    expect(w.item("d-1")!.status).toBe("retired");
  });

  it("lets an agent take a waiting replacement back in the approved decision's own words", async () => {
    const w = await start();
    await w.agent([add("Council first")]);
    await w.answer("approve", (await w.page(["d-1"])).decisions);
    await w.agent([{ type: "decision.supersede", id: "d-1", text: "Proof first", reason: "New evidence" }]);
    expect((await w.agent([{ type: "decision.supersede", id: "d-2", text: "Council first", reason: "Changed back" }])).ok).toBe(true);
    expect(["d-1", "d-2"].map((id) => w.item(id)!.status)).toEqual(["approved", "retired"]);
  });

  it("still lets one waiting replacement give way to another for the same decision", async () => {
    const w = await start();
    await w.agent([add("Council first")]);
    await w.answer("approve", (await w.page(["d-1"])).decisions);
    await w.agent(["Proof first", "Speed first"].map((text) => ({ type: "decision.supersede", id: "d-1", text, reason: "New evidence" })));
    expect((await w.agent([{ type: "decision.supersede", id: "d-2", text: "Speed first", reason: "Better words" }])).ok).toBe(true);
    const { decisions } = await w.page(["d-3"]);
    expect(decisions[0].replaces.text).toBe("Council first");
    expect(await w.answer("approve", decisions)).toEqual({ ok: true });
    expect(["d-1", "d-2", "d-3"].map((id) => w.item(id)!.status)).toEqual(["retired", "retired", "approved"]);
  });

  it.each(["reworded", "existing", "one call", "existing in one call"])("keeps the approved target when a rewording would merge (%s)", async (path) => {
    const w = await start();
    await w.agent([add("Council first"), add("Speed first")]);
    await w.answer("approve", (await w.page(["d-1"])).decisions);
    const swap = (id: string, text: string) => ({ type: "decision.supersede", id, text, reason: "Better words" });
    const first = swap("d-1", "Proof first");
    const sameCall = path.endsWith("one call");
    if (path.startsWith("existing")) await w.agent([add("Proof first")]);
    if (!sameCall) await w.agent([first]);
    if (path === "reworded") await w.agent([swap("d-3", "Proof always first")]);
    const before = w.fake.dump();
    const candidate = path === "reworded" ? "d-4" : "d-3";
    const result = await w.agent(sameCall ? [first, swap(candidate, "Speed first")] : [swap(candidate, "Speed first")]);
    expect(result).toMatchObject({ ok: false, status: 409, error: expect.stringContaining("d-1") });
    expect(w.fake.dump()).toEqual(before);
    if (sameCall) return;
    const { decisions } = await w.page([candidate]);
    expect(decisions[0].replaces.text).toBe("Council first");
    expect(await w.answer("approve", decisions)).toEqual({ ok: true });
    expect(w.item("d-1")!.status).toBe("retired");
    expect(w.item(candidate)!.status).toBe("approved");
  });

  it("protects a decision the person wrote without pinning the same way", async () => {
    const swap = (id: string, text: string) => ({ type: "decision.supersede", id, text, reason: "New evidence" });
    for (const lose of [[swap("d-1", "Proof first"), swap("d-3", "Speed first")], [swap("d-1", "Speed first"), swap("d-1", "Proof first")]]) {
      const w = await start();
      await w.fake.run((ctx) => appendAndStore(ctx, {
        userId: "u1", projectId: w.projectId as Id<"objects">, origin: "human", actor: { agent: "human", client: "hypher-web" }, now: 15,
        call: { baseRevision: 0, idempotencyKey: "human", repo: REPO, ops: [{ type: "decision.add", text: "Council first", reason: "Mine" }] },
      }), {});
      await w.agent([add("Speed first")]);
      if (lose[1].id === "d-1") await w.agent([add("Proof first")]);
      expect(w.item("d-1")).toMatchObject({ origin: "human", status: "reported" });
      expect((await w.agent([lose[0]])).ok).toBe(true);
      const before = w.fake.dump();
      expect(await w.agent([lose[1]])).toMatchObject({ ok: false, code: "pending-replacement", error: expect.stringContaining("d-1") });
      expect(w.fake.dump()).toEqual(before);
    }
  });

  it("keeps a held change of reason open when a no settles the replacement", async () => {
    const w = await start();
    await w.agent([add("Council first")]);
    await w.answer("approve", (await w.page(["d-1"])).decisions);
    await w.agent([add("Proof first"), { type: "decision.amend", id: "d-1", reason: "A sharper reason" }]);
    await w.agent([{ type: "decision.supersede", id: "d-1", text: "Proof first", reason: "New evidence" }]);
    expect(await w.answer("reject", (await w.page(["d-2"])).decisions)).toEqual({ ok: true });
    expect(w.item("d-1")!.status).toBe("approved");
    expect(w.fake.rows("ledgerDisputes")[0].claims).toContainEqual(expect.objectContaining({ kind: "amend", reason: "A sharper reason" }));
  });

  it("counts a suggestion already on record as a rival, but never an approved decision", async () => {
    for (const approved of [false, true]) {
      const w = await start();
      await w.agent([add("Council first")]);
      await w.answer("approve", (await w.page(["d-1"])).decisions);
      await w.agent([add("Proof first")]);
      if (approved) await w.answer("approve", (await w.page(["d-2"])).decisions);
      await w.agent(["Proof first", "Speed first"].map((text) => ({ type: "decision.supersede", id: "d-1", text, reason: "New evidence" })));
      const { decisions } = await w.page(["d-3"]);
      expect(decisions[0].rivals).toEqual(approved ? [] : [{ id: "d-2", text: "Proof first" }]);
      expect(await w.answer("approve", decisions)).toEqual({ ok: true });
      expect(["d-1", "d-2", "d-3"].map((id) => w.item(id)!.status)).toEqual(["retired", approved ? "approved" : "retired", "approved"]);
    }
  });

  it("lets the person pick one of two replacements, and drops the other", async () => {
    const w = await start();
    await w.agent([add("Council first")]);
    await w.answer("approve", (await w.page(["d-1"])).decisions);
    const split = await w.agent(["Proof first", "Speed first"].map((text) => ({ type: "decision.supersede", id: "d-1", text, reason: "New evidence" })));
    expect(split.awaitingApproval).toEqual(["d-2", "d-3"]);
    const { decisions } = await w.page(["d-2", "d-3"]);
    expect(decisions.map((item: any) => item.rivals)).toEqual([[{ id: "d-3", text: "Speed first" }], [{ id: "d-2", text: "Proof first" }]]);
    expect(await w.answer("approve", [decisions[1]])).toEqual({ ok: true });
    expect(["d-1", "d-2", "d-3"].map((id) => w.item(id)!.status)).toEqual(["retired", "retired", "approved"]);
  });

  it("carries a replacement through better words: the yes still replaces the approved decision, and a no still ends it", async () => {
    for (const choice of ["approve", "reject"] as const) {
      const w = await start();
      await w.agent([add("Council first")]);
      await w.answer("approve", (await w.page(["d-1"])).decisions);
      await w.agent([{ type: "decision.supersede", id: "d-1", text: "Proof first", reason: "New evidence" }]);
      await w.agent([{ type: "decision.supersede", id: "d-2", text: "Proof always first", reason: "Clearer" }]);
      expect(w.fake.rows("ledgerDisputes")).toHaveLength(1);
      const { decisions } = await w.page(["d-3"]);
      expect(decisions[0].replaces).toEqual({ text: "Council first", approved: true, inUse: true });
      expect(await w.answer(choice, decisions)).toEqual({ ok: true });
      expect(w.item("d-1")!.status).toBe(choice === "approve" ? "retired" : "approved");
      expect(w.item("d-3")!.status).toBe(choice === "approve" ? "approved" : "retired");
      expect(w.fake.rows("ledgerDisputes")).toEqual([]);
    }
  });

  it("treats a reworded suggestion and its rival as competing, whichever one gets the yes", async () => {
    for (const [pick, drop, text] of [["d-4", "d-3", "Speed first"], ["d-3", "d-4", "Proof always first"]]) {
      const w = await start();
      await w.agent([add("Council first")]);
      await w.answer("approve", (await w.page(["d-1"])).decisions);
      await w.agent(["Proof first", "Speed first"].map((words) => ({ type: "decision.supersede", id: "d-1", text: words, reason: "New evidence" })));
      await w.agent([{ type: "decision.supersede", id: "d-2", text: "Proof always first", reason: "Clearer" }]);
      const { decisions } = await w.page([pick]);
      expect(decisions[0].rivals).toEqual([{ id: drop, text }]);
      expect(await w.answer("approve", decisions)).toEqual({ ok: true });
      expect(w.fake.rows("ledgerItems").filter((row) => row.status !== "retired").map((row) => [row.displayId, row.status])).toEqual([[pick, "approved"]]);
    }
  });

  it("says when an unapproved suggestion was already out of use, because a no does not bring it back", async () => {
    const w = await start();
    await w.agent([add("Council first")]);
    await w.agent([{ type: "decision.supersede", id: "d-1", text: "Proof first", reason: "New evidence" }]);
    const { decisions } = await w.page(["d-2"]);
    expect(decisions[0].replaces).toEqual({ text: "Council first", approved: false, inUse: false });
    await w.answer("reject", decisions);
    expect(["d-1", "d-2"].map((id) => w.item(id)!.status)).toEqual(["retired", "retired"]);
  });

  it("changes nothing when what was shown is no longer what is there, even for the other decisions in the same press", async () => {
    const w = await start();
    await w.agent([add("Proof comes first"), add("Ship weekly")]);
    const shown = (await w.page(["d-1", "d-2"])).decisions;
    await w.agent([{ type: "decision.amend", id: "d-2", reason: "And let agents spend money" }]);
    const before = w.fake.dump();
    expect(await w.answer("approve", shown)).toEqual({ ok: false, code: "changed" });
    expect(w.fake.dump()).toEqual(before);
    // An old tab cannot take back a yes either.
    const fresh = (await w.page(["d-1"])).decisions;
    await w.answer("approve", fresh);
    expect(await w.answer("reject", fresh)).toEqual({ ok: false, code: "changed" });
    expect(w.item("d-1")!.status).toBe("approved");
  });

  it("asks again when the decision to replace was approved after the page opened", async () => {
    const w = await start();
    await w.as("u1", put, { projectId: w.projectId, kind: "note", content: "Council first", captureType: "decision", createdAt: 11, modifiedAt: 11 });
    await w.agent([{ type: "decision.supersede", id: "d-1", text: "Proof first", reason: "New evidence" }]);
    const old = (await w.page(["d-2"])).decisions;
    expect(old[0].replaces).toEqual({ text: "Council first", approved: false, inUse: true });
    expect(await w.answer("approve", (await w.page(["d-1"])).decisions)).toEqual({ ok: true });
    expect(await w.answer("approve", old)).toEqual({ ok: false, code: "changed" });
    expect(w.item("d-1")!.status).toBe("approved");
  });

  it("answers only the signed-in owner of a project whose ledger is on", async () => {
    const w = await start();
    await w.agent([add("Proof comes first"), { type: "constraint.add", text: "No trackers" }]);
    const shown = (await w.page(["d-1"])).decisions;
    expect(await w.page(["d-1"], "u2")).toBeNull();
    expect(await w.answer("approve", shown, "u2")).toEqual({ ok: false, code: "not-found" });
    await expect(w.answer("approve", shown, null)).rejects.toThrow();
    expect(await w.page(["d-9"])).toBeNull();
    expect(await w.page(["c-1"])).toBeNull();
    expect(w.item("d-1")!.status).toBe("reported");
    await w.fake.run(handlerOf(setMode), { userId: "u1", projectId: w.projectId, mode: "off", now: 60 });
    expect(await w.page(["d-1"])).toBeNull();
  });
});

describe("an agent cannot pass off its own decision", () => {
  it("is refused when it cites the person's pin on something else, in the ledger", async () => {
    const w = await start();
    const pin = await w.pin("Do not use Postgres");
    const tried = await w.agent([add("Use Postgres", { sourceRefs: [pin] }), { type: "decision.approve", id: "$0", captureRef: pin }]);
    expect(tried.results[1]).toMatchObject({ status: "refused", reason: expect.stringContaining("in the same words") });
    const id = tried.results[0].id;
    expect(w.item(id)!.status).toBe("reported");
    const later = await w.agent([{ type: "decision.approve", id, captureRef: pin }]);
    expect(later.results[0].status).toBe("refused");
    // Approving the agent's words does not turn the note it cited into a decision that says them.
    await w.answer("approve", (await w.page([id])).decisions);
    expect(w.item(id)!.approvedVia).not.toBe(pin);
  });

  it("is refused when it cites the pin of a decision the person has since replaced", async () => {
    const w = await start();
    const old = await w.pin("Council first");
    await w.agent([{ type: "decision.supersede", id: "d-1", text: "Proof first", reason: "New evidence" }]);
    await w.answer("approve", (await w.page(["d-2"])).decisions);
    const back = [{ type: "decision.supersede", id: "d-2", text: "Council first", reason: "Changed back" }, { type: "decision.approve", id: "$0", captureRef: old }];
    const tried = await w.agent(back);
    expect(tried.results[1].status).toBe("refused");
    expect(w.item("d-2")!.status).toBe("approved");

    const head = w.fake.rows("projectLedger")[0].revision;
    const saved = await w.save({
      decisions: [{ decision: "Council first", reason: "Changed back", status: "approved", sourceRefs: ["owner"], supersedes: "Proof first" }],
      sources: [{ ref: "owner", kind: "capture", sourceId: old }],
    }, head);
    // The save goes through, but the borrowed approval does not: the words wait for a yes like any suggestion.
    expect(saved.ok).toBe(true);
    expect(w.fake.rows("ledgerItems").filter((row) => row.text === "Council first" && row.status === "approved")).toEqual([]);
    expect(w.item("d-2")!.status).toBe("approved");
  });

  it("does not substitute a different pin when only the spent one matches the words", async () => {
    const w = await start();
    const old = await w.pin("Council first");
    await w.agent([{ type: "decision.supersede", id: "d-1", text: "Proof first", reason: "New evidence" }]);
    await w.answer("approve", (await w.page(["d-2"])).decisions);
    const current = w.item("d-2")!.approvedVia;
    const saved = await w.save({
      decisions: [{ decision: "Council first", reason: "Changed back", status: "approved", sourceRefs: ["old", "new"], supersedes: "Proof first" }],
      sources: [{ ref: "old", kind: "capture", sourceId: old }, { ref: "new", kind: "capture", sourceId: current }],
    }, w.fake.rows("projectLedger")[0].revision);
    expect(saved.ok).toBe(true);
    expect(w.item("d-2")!.status).toBe("approved");
    expect(w.fake.rows("ledgerItems").filter((row) => row.text === "Council first" && row.status === "approved")).toEqual([]);
  });

  it.each(["off", "shadow"])("keeps a replaced pin for backfill but refuses reuse with the ledger %s", async (mode) => {
    const w = await start("off");
    if (mode === "shadow") await w.fake.run(handlerOf(setMode), { userId: "u1", projectId: w.projectId, mode, now: 10 });
    const cite = (decision: string, sourceId: string, supersedes?: string) => ({
      decisions: [{ decision, status: "approved" as const, sourceRefs: ["owner"], reason: "A choice", ...(supersedes ? { supersedes } : {}) }],
      sources: [{ ref: "owner", kind: "capture" as const, sourceId }],
    });
    const old = await w.pin("Council first");
    expect(await w.save(cite("Council first", old), 0)).toMatchObject({ ok: true });
    const next = await w.pin("Proof first");
    const replacement = cite("Proof first", next, "Council first");
    expect(await w.save(replacement, 1)).toMatchObject({ ok: true });
    expect(await w.save(replacement, 2)).toMatchObject({ ok: true });
    expect(w.fake.rows("objects").find((row) => row._id === old)?.pinnedAsDecision).toBe(true);
    const before = w.fake.dump();
    expect(await w.save(cite("Council first", old, "Proof first"), 3)).toMatchObject({ ok: false, code: "invalid" });
    expect(w.fake.dump()).toEqual(before);
    const fresh = await w.pin("Council first");
    expect(await w.save(cite("Council first", fresh, "Proof first"), 3)).toMatchObject({ ok: true });
  });

  it("keeps the original source of a carried approval, even after switching the ledger off", async () => {
    const w = await start();
    await w.agent([add("Council first")]);
    await w.answer("approve", (await w.page(["d-1"])).decisions);
    const old = w.item("d-1")!.approvedVia;
    await w.agent([{ type: "decision.supersede", id: "d-1", text: "Proof first", reason: "New evidence" }]);
    await w.answer("approve", (await w.page(["d-2"])).decisions);
    await w.fake.run(handlerOf(setMode), { userId: "u1", projectId: w.projectId, mode: "off", now: 60 });
    const head = await w.resume();
    const switched = head.proposal.sources.map((source: any) => source.kind === "capture" ? { ...source, sourceId: old } : source);
    expect(await w.save({ ...head.proposal, sources: switched }, head.revision)).toMatchObject({ ok: false, code: "invalid" });
    expect(await w.save(head.proposal, head.revision)).toMatchObject({ ok: true });
  });

  it("remembers a supersession of a legacy pin saved before pinAwaitingSave existed", async () => {
    const w = await start("off");
    const old = await w.fake.seed("objects", {
      userId: "u1", projectId: w.projectId, kind: "note", content: "Council first", captureType: "decision", pinnedAsDecision: true, createdAt: 1, modifiedAt: 1,
    });
    const first = {
      decisions: [{ decision: "Council first", status: "approved" as const, sourceRefs: ["owner"], reason: "A choice" }],
      sources: [{ ref: "owner", kind: "capture" as const, sourceId: old }],
    };
    expect(await w.save(first, 0)).toMatchObject({ ok: true });
    const current = await w.pin("Proof first");
    expect(await w.save({
      decisions: [{ decision: "Proof first", status: "approved", sourceRefs: ["new"], reason: "Changed", supersedes: "Council first" }],
      sources: [{ ref: "new", kind: "capture", sourceId: current }],
    }, 1)).toMatchObject({ ok: true });
    expect(await w.save({ ...first, decisions: [{ ...first.decisions[0], supersedes: "Proof first" }] }, 2)).toMatchObject({ ok: false, code: "invalid" });
  });

  it("records the pin that says the decision, not another one cited before it", async () => {
    const w = await start();
    // Seeded, not pinned through the app, so that the save is what approves the words.
    const seedPin = (content: string) => w.fake.seed("objects", {
      userId: "u1", projectId: w.projectId, kind: "note", content, captureType: "decision", pinnedAsDecision: true, createdAt: 11, modifiedAt: 11,
    });
    const [a, b] = [await seedPin("Ship weekly"), await seedPin("Keep guest checkout")];
    expect(await w.save({
      decisions: [{ decision: "Keep guest checkout", reason: "The owner said so", status: "approved", sourceRefs: ["a", "b"] }],
      sources: [{ ref: "a", kind: "capture", sourceId: a }, { ref: "b", kind: "capture", sourceId: b }],
    }, 0)).toMatchObject({ ok: true });
    expect(w.fake.rows("ledgerItems").find((row) => row.text === "Keep guest checkout")!.approvedVia).toBe(b);
  });

  it("is refused in an ordinary save too, in both modes, while the pinned words pass and an older approval carries", async () => {
    for (const mode of ["on", "off"] as const) {
      const w = await start(mode);
      const pin = await w.pin("Keep guest checkout");
      const cite = (decision: string) => ({
        decisions: [{ decision, reason: "The owner said so", status: "approved" as const, sourceRefs: ["owner"] }],
        sources: [{ ref: "owner", kind: "capture" as const, sourceId: pin }],
      });
      const base = w.fake.rows("handoffs").length;
      expect(await w.save(cite("Require accounts"), base)).toMatchObject({ ok: false, error: expect.stringContaining("does not match the pinned decision") });
      expect(await w.save(cite("keep guest checkout"), base)).toMatchObject({ ok: true });
      // Saved before this rule, in other words: still approved, and the next save may carry it.
      w.fake.edit(pin, { content: "Guests can buy" });
      expect(await w.save(cite("keep guest checkout"), base + 1)).toMatchObject({ ok: true });
    }
  });
});

describe("saysTheSame", () => {
  const long = `Decision: ${"every word of this long decision counts ".repeat(12)}`;
  it.each([
    ["Use Postgres", "  decision:  use   postgres. ", true],
    ["Use Postgres", "Do not use Postgres", false],
    ["Use Postgres", "Use Postgres?", false],
    ["Use…", "Use Postgres", false],
    ["", "", false],
    [`${long.slice(0, 279).trimEnd()}…`, long, true],
    [`${long.slice(10, 289).trimEnd()}…`, long, true],
    [`${long.slice(0, 200).trimEnd()}…`, long, false],
  ])("%s / %s", (decision, pinned, same) => {
    expect(saysTheSame(decision, pinned)).toBe(same);
  });
});

it("gives one link per ten decisions, so none is left out", () => {
  const awaitingApproval = Array.from({ length: 12 }, (_, i) => `d-${i + 1}`);
  const { ask } = withApprovalAsk({ ok: true, matchedProjectId: "p1", awaitingApproval, ask: ["First"] }, "https://www.hypher.app");
  expect(ask).toHaveLength(3);
  for (const link of ask!.slice(1)) {
    expect(link.startsWith("Share this link only if the user made the choice in chat or needs to decide. Approve ")).toBe(true);
    expect(link.slice(0, 600)).toContain("For implementation details you chose, say nothing.");
    expect(link.slice(0, 600)).toContain("Only report approval after Hypher confirms it.");
    expect(link).toContain("Every decision on the link is included.");
  }
  expect(ask![2]).toContain("Approve d-11, d-12? https://www.hypher.app/approve/p1/d-11,d-12 ");
});

it("builds a link that reads back, and refuses anything that is not a list of decisions", () => {
  expect(approvalPath("p1", ["d-1", "d-2"])).toBe("/approve/p1/d-1,d-2");
  expect(parseApprovalIds("d-1,d-2,d-1")).toEqual(["d-1", "d-2"]);
  for (const bad of ["", "c-1", "d-1,", "d-1;d-2", Array.from({ length: 11 }, (_, i) => `d-${i}`).join(",")]) expect(parseApprovalIds(bad)).toBeNull();
});
