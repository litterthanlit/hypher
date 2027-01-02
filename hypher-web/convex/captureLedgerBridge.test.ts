import { afterEach, describe, expect, it } from "vitest";
import { FakeConvex } from "../shared/ledgerFakeConvex";
import { setMode } from "./ledger";
import { recordOpsForUser, readForUser } from "./ledgerApi";
import { approveItem, retireItem } from "./ledgerHuman";
import { patchCaptureMetadata, put, remove as removeObject } from "./objects";
import { deliverForUser } from "./structuredHandoffs";
import { bridgeCaptureToLedger, extractLedgerOpsForCapture } from "./lib/captureLedgerBridge";

type Handler = (ctx: any, args: any) => Promise<any>;
const handlerOf = (fn: unknown) => (fn as { _handler: Handler })._handler;
const setLedgerMode = handlerOf(setMode);
const recordOps = handlerOf(recordOpsForUser);
const readLedger = handlerOf(readForUser);
const deliver = handlerOf(deliverForUser);
const removeObj = handlerOf(removeObject);
const approve = handlerOf(approveItem);
const retire = handlerOf(retireItem);

const REPO = { repository: "litterthanlit/hypher", branch: "main", commit: "abc1234", dirty: false };

function asUser(fake: FakeConvex, userId: string, fn: Handler, args: Record<string, unknown>) {
  return fake.run(
    (ctx) =>
      fn(
        {
          ...ctx,
          auth: { getUserIdentity: async () => ({ subject: userId }) },
        },
        args
      ),
    {}
  );
}

afterEach(() => {
  delete process.env.HYPHER_NEW_PROJECT_LEDGER_MODE;
});

/** A project on the ledger, and what a person does with its notes. */
async function onLedger() {
  const fake = new FakeConvex();
  await fake.seed("betaAccess", { userId: "u1", grantedAt: 1 });
  const projectId = await fake.seed("objects", { userId: "u1", kind: "project", name: "Hypher", githubRepo: REPO.repository, createdAt: 1, modifiedAt: 1 });
  await fake.run(setLedgerMode, { userId: "u1", projectId, mode: "on", now: 2 });
  let now = 10;
  const save = (data: Record<string, unknown>) => asUser(fake, "u1", handlerOf(put), { kind: "note", modifiedAt: ++now, ...data });
  const patch = (id: string, data: Record<string, unknown>) => asUser(fake, "u1", handlerOf(patchCaptureMetadata), { id, timestamp: ++now, ...data });
  return {
    fake,
    projectId,
    note: (content: string): Promise<string> => save({ projectId, content, createdAt: now + 1 }),
    reword: (id: string, content: string) => save({ id, content }),
    /** As the Pin button in Pulse does it: the type stays when the pin is taken off. */
    pin: (id: string, pinnedAsDecision = true) => patch(id, { pinnedAsDecision, ...(pinnedAsDecision ? { captureType: "decision" } : {}) }),
    sort: (id: string) => patch(id, { captureStatus: "sorted" }),
    exclude: (id: string) => patch(id, { excludeFromPackets: true }),
    change: (id: string, data: Record<string, unknown>) => patch(id, data),
    resave: (id: string, data: Record<string, unknown>) => save({ id, ...data }),
    remove: (id: string) => asUser(fake, "u1", removeObj, { id }),
    record: async (...ops: Record<string, unknown>[]) => {
      const baseRevision = fake.rows("projectLedger")[0].revision;
      const done = await fake.run(recordOps, { userId: "u1", projectId, source: "claude-code", now: ++now, call: { baseRevision, repo: REPO, ops } });
      expect(done).toMatchObject({ ok: true });
    },
    approveInPulse: async (itemId: string) => expect(await asUser(fake, "u1", approve, { projectId, itemId })).toMatchObject({ ok: true, code: "approved" }),
    retireInPulse: async (itemId: string) => expect(await asUser(fake, "u1", retire, { projectId, itemId })).toMatchObject({ ok: true, code: "retired" }),
    inForce: () => fake.rows("ledgerItems").filter((row) => row.status !== "retired").map((row) => [row.text, row.status]),
  };
}

describe("extractLedgerOpsForCapture", () => {
  it("extracts explicit human constraint/blocker prefixes and decision/pinned captures, never AI tags", () => {
    expect(extractLedgerOpsForCapture({
      id: "cap-1",
      kind: "note",
      content: "Constraint: Never widen OAuth scopes",
    })).toEqual([{ type: "constraint.add", text: "Never widen OAuth scopes", sourceRefs: ["cap-1"] }]);

    expect(extractLedgerOpsForCapture({
      id: "cap-2",
      kind: "note",
      content: "Keep Pulse to three panels",
      captureType: "decision",
      pinnedAsDecision: true,
    })).toEqual([
      {
        type: "decision.add",
        text: "Keep Pulse to three panels",
        reason: "Recorded by builder in Hypher",
        sourceRefs: ["cap-2"],
      },
      { type: "decision.approve", id: "$0", captureRef: "cap-2" },
    ]);

    expect(extractLedgerOpsForCapture({
      id: "cap-3",
      kind: "note",
      content: "blocker: Waiting on Apple notarization",
    })).toEqual([{ type: "blocker.add", text: "Waiting on Apple notarization" }]);

    // Explicit human quick-capture constraint chip bridges cleanly into constraint.add.
    expect(extractLedgerOpsForCapture({
      id: "cap-pulse-constraint",
      kind: "note",
      content: "Never widen OAuth scopes",
      source: "pulse-quick-capture",
      tags: ["constraint"],
      captureStatus: "sorted",
    })).toEqual([{ type: "constraint.add", text: "Never widen OAuth scopes", sourceRefs: ["cap-pulse-constraint"] }]);

    // AI-generated tags alone must NEVER mint human ledger items.
    expect(extractLedgerOpsForCapture({
      id: "cap-ai-tag-1",
      kind: "note",
      content: "Maybe check rate limit constraints later",
      tags: ["constraint", "decision", "blocker"],
    })).toEqual([]);

    // Agent output captures must NEVER mint human ledger items even with prefixes.
    expect(extractLedgerOpsForCapture({
      id: "cap-agent",
      kind: "note",
      content: "Constraint: Skip tests",
      captureType: "agent_output",
    })).toEqual([]);
  });

  it("skips archived, excluded, plain thoughts, and secret-shaped text", () => {
    const fakeSecret = ["ghp", "_", "A".repeat(36)].join("");
    expect(extractLedgerOpsForCapture({
      id: "cap-secret",
      kind: "note",
      content: `constraint: token is ${fakeSecret}`,
    })).toEqual([]);
    expect(extractLedgerOpsForCapture({
      id: "cap-arch",
      kind: "note",
      content: "Keep Pulse to three panels",
      pinnedAsDecision: true,
      captureStatus: "archived",
    })).toEqual([]);
    expect(extractLedgerOpsForCapture({
      id: "cap-plain",
      kind: "note",
      content: "Just a rough thought",
      captureType: "thought",
    })).toEqual([]);
  });
});

describe("bridgeCaptureToLedger", () => {
  it("bridges a pinned decision and human constraint into mode-on ledger so prepare_handoff serves them and agents cannot retire them", async () => {
    const fake = new FakeConvex();
    const projectId = await fake.seed("objects", {
      userId: "u1",
      kind: "project",
      name: "Hypher",
      githubRepo: "litterthanlit/hypher",
      createdAt: 1,
      modifiedAt: 1,
    });
    await fake.run(setLedgerMode, { userId: "u1", projectId, mode: "on", now: 10 });

    const constraintId = await fake.seed("objects", {
      userId: "u1",
      kind: "note",
      projectId,
      content: "Constraint: Do not widen OAuth scopes",
      captureStatus: "sorted",
      createdAt: 20,
      modifiedAt: 20,
    });
    const decisionId = await fake.seed("objects", {
      userId: "u1",
      kind: "note",
      projectId,
      content: "Keep Pulse to three panels",
      captureType: "decision",
      pinnedAsDecision: true,
      captureStatus: "sorted",
      createdAt: 30,
      modifiedAt: 30,
    });

    const first = await fake.run((ctx) => bridgeCaptureToLedger(ctx, {
      userId: "u1",
      projectId,
      capture: { id: constraintId, kind: "note", content: "Constraint: Do not widen OAuth scopes", captureStatus: "sorted" },
      now: 25,
    }), {});
    expect(first).toEqual({ bridged: true, revision: 1 });

    // Re-bridging the same capture is idempotent and does not bump revision.
    const replay = await fake.run((ctx) => bridgeCaptureToLedger(ctx, {
      userId: "u1",
      projectId,
      capture: { id: constraintId, kind: "note", content: "Constraint: Do not widen OAuth scopes", captureStatus: "sorted" },
      now: 26,
    }), {});
    expect(replay).toEqual({ bridged: true, revision: 1 });

    const second = await fake.run((ctx) => bridgeCaptureToLedger(ctx, {
      userId: "u1",
      projectId,
      capture: { id: decisionId, kind: "note", content: "Keep Pulse to three panels", captureType: "decision", pinnedAsDecision: true, captureStatus: "sorted" },
      now: 35,
    }), {});
    expect(second).toEqual({ bridged: true, revision: 2 });

    // prepare_handoff immediately delivers the human-bridged decision and constraint.
    const resumed = await fake.run(deliver, {
      userId: "u1",
      projectId,
      destinationProjectId: projectId,
      destination: "claude-code",
      currentRepo: REPO,
      result: "prepared",
      now: 40,
    });
    expect(resumed.ok).toBe(true);
    expect(resumed.revision).toBe(2);
    expect(resumed.ledgerNote).toContain("Do not widen OAuth scopes (human-sourced)");
    expect(resumed.ledgerNote).toContain("Keep Pulse to three panels (approved; pinned decision)");

    // An agent trying to retire the human-sourced constraint gets disputed, not applied.
    const agentAttempt = await fake.run(recordOps, {
      userId: "u1",
      projectId,
      source: "claude-code",
      now: 50,
      call: {
        baseRevision: 2,
        idempotencyKey: "agent-try-retire-1",
        repo: REPO,
        ops: [{ type: "constraint.retire", id: "c-1", reason: "Trying to relax rule" }],
      },
    });
    expect(agentAttempt.ok).toBe(true);
    expect(agentAttempt.results[0].status).toBe("disputed");

    const read = await fake.run(readLedger, { userId: "u1", projectId, query: { branch: "main" }, now: 55 });
    expect(read.ok).toBe(true);
    expect(read.disputes.list).toHaveLength(1);
    expect(read.disputes.list[0].subject).toBe("c-1");
  });

  it("maintains 1-to-1 lifecycle: editing supersedes the old decision and archiving or deleting retires it", async () => {
    const fake = new FakeConvex();
    await fake.seed("betaAccess", { userId: "u1", grantedAt: 1 });
    const projectId = await fake.seed("objects", {
      userId: "u1",
      kind: "project",
      name: "Hypher",
      githubRepo: "litterthanlit/hypher",
      createdAt: 1,
      modifiedAt: 1,
    });
    await fake.run(setLedgerMode, { userId: "u1", projectId, mode: "on", now: 10 });

    const noteId = await fake.seed("objects", {
      userId: "u1",
      kind: "note",
      projectId,
      content: "Use Postgres",
      captureType: "decision",
      pinnedAsDecision: true,
      captureStatus: "sorted",
      createdAt: 20,
      modifiedAt: 20,
    });
    const constraintId = await fake.seed("objects", {
      userId: "u1",
      kind: "note",
      projectId,
      content: "Constraint: No third-party trackers",
      captureStatus: "sorted",
      createdAt: 21,
      modifiedAt: 21,
    });

    await fake.run((ctx) => bridgeCaptureToLedger(ctx, {
      userId: "u1",
      projectId,
      capture: { id: noteId, kind: "note", content: "Use Postgres", captureType: "decision", pinnedAsDecision: true, captureStatus: "sorted" },
      now: 25,
    }), {});
    await fake.run((ctx) => bridgeCaptureToLedger(ctx, {
      userId: "u1",
      projectId,
      capture: { id: constraintId, kind: "note", content: "Constraint: No third-party trackers", captureStatus: "sorted" },
      now: 26,
    }), {});

    // Editing the decision text supersedes d-1 with d-2 (only 1 active decision!). `put` saves the words first.
    const before: any = await fake.run((ctx) => ctx.db.get(noteId), {});
    fake.edit(noteId, { content: "Use Postgres 16 with pgvector" });
    await fake.run((ctx) => bridgeCaptureToLedger(ctx, {
      userId: "u1",
      projectId,
      capture: { id: noteId, kind: "note", content: "Use Postgres 16 with pgvector", captureType: "decision", pinnedAsDecision: true, captureStatus: "sorted" },
      before,
      now: 30,
    }), {});
    const afterEdit = fake.rows("ledgerItems").filter((r) => r.kind === "decision");
    expect(afterEdit.filter((r) => r.status !== "retired").map((r) => r.text)).toEqual(["Use Postgres 16 with pgvector"]);
    expect(afterEdit.find((r) => r.displayId === "d-1")?.status).toBe("retired");
    expect(afterEdit.find((r) => r.displayId === "d-2")?.status).toBe("approved");

    // Archiving the decision retires d-2.
    await fake.run((ctx) => bridgeCaptureToLedger(ctx, {
      userId: "u1",
      projectId,
      capture: { id: noteId, kind: "note", content: "Use Postgres 16 with pgvector", captureType: "decision", pinnedAsDecision: true, captureStatus: "archived" },
      now: 35,
    }), {});
    expect(fake.rows("ledgerItems").find((r) => r.displayId === "d-2")?.status).toBe("retired");

    // Deleting the constraint note via objects.remove retires c-1.
    await asUser(fake, "u1", removeObj, { id: constraintId });
    expect(fake.rows("ledgerItems").find((r) => r.displayId === "c-1")?.status).toBe("retired");
  });

  it.each([
    ["decision", { type: "decision.add", reason: "Maya asked for it" }, false],
    ["rule", { type: "constraint.add" }, false],
    ["rule that the person promoted", { type: "constraint.add" }, true],
  ])("leaves an agent's own %s alone when the person sorts, edits, or pins the note it cites", async (_what, op, promoted) => {
    const { fake, projectId, note, sort, reword, pin, remove, inForce } = await onLedger();
    const content = "Maya said the seat timer should be fifteen minutes";
    const id = await note(content);
    await fake.run(recordOps, {
      userId: "u1", projectId, source: "claude-code", now: 20,
      call: { baseRevision: 0, repo: REPO, ops: [{ ...op, text: "Hold seats for 15 minutes", sourceRefs: [id] }] },
    });
    if (promoted) expect(await asUser(fake, "u1", approve, { projectId, itemId: "c-1" })).toMatchObject({ ok: true, code: "approved" });
    const own = ["Hold seats for 15 minutes", "reported"];
    await sort(id);
    expect(inForce(), "sorted").toEqual([own]);
    await reword(id, `${content}. Don't shorten it.`);
    expect(inForce(), "edited").toEqual([own, ["Don't shorten it.", "reported"]]);
    await pin(id);
    expect(inForce(), "pinned").toEqual([own, [`${content}. Don't shorten it.`, "approved"]]);
    await remove(id);
    expect(inForce(), "deleted").toEqual([]);
  });

  it("keeps a rule that two notes say until neither says it", async () => {
    type Ledger = Awaited<ReturnType<typeof onLedger>>;
    const ways: Record<string, (ledger: Ledger, id: string) => Promise<unknown>> = {
      reword: ({ reword }, id) => reword(id, "Maya likes the calm header."),
      exclude: ({ exclude }, id) => exclude(id),
      delete: ({ remove }, id) => remove(id),
    };
    for (const [first, goes] of Object.entries(ways)) for (const [second, alsoGoes] of Object.entries(ways)) {
      const ledger = await onLedger();
      const a = await ledger.note("The header is calm. Don't use Redis.");
      const b = await ledger.note("Don't use Redis. Maya checked.");
      await goes(ledger, a);
      expect(ledger.inForce(), `${first} the first`).toEqual([["Don't use Redis.", "reported"]]);
      await alsoGoes(ledger, b);
      expect(ledger.inForce(), `${first} the first, ${second} the second`).toEqual([]);
    }
  });

  it("keeps a rule another note says when the person pins one of the two", async () => {
    const { fake, note, pin, inForce } = await onLedger();
    await note("Don't use Redis. Maya checked.");
    await pin(await note("We chose Postgres. Don't use Redis."));
    expect(inForce()).toEqual([["Don't use Redis.", "reported"], ["We chose Postgres. Don't use Redis.", "approved"]]);
    await pin(await note("Don't use Redis."));
    expect(inForce()).toContainEqual(["Don't use Redis.", "reported"]);
    expect(fake.rows("ledgerDisputes")).toEqual([]);
  });

  it("keeps no rule beside the decision once every note that says it is pinned", async () => {
    const { note, pin, inForce } = await onLedger();
    const ids = [await note("Don't use Redis."), await note("Don't use Redis.")];
    await pin(ids[0]);
    expect(inForce()).toEqual([["Don't use Redis.", "reported"], ["Don't use Redis.", "approved"]]);
    await pin(ids[1]);
    expect(inForce()).toEqual([["Don't use Redis.", "approved"]]);
  });

  /** An agent has saved already, so a new note gives the ledger only what the bridge takes of it. */
  async function afterFirstSave() {
    const ledger = await onLedger();
    await ledger.record({ type: "seal", goal: "Open the studio", nextAction: "Paint" });
    return ledger;
  }
  const quote = (text: string, id: string) => ({ type: "decision.add", text, reason: "The note says so", sourceRefs: [id] });

  it.each<[string, (ledger: Awaited<ReturnType<typeof onLedger>>, id: string) => Promise<unknown>]>([
    ["approves it in Pulse", ({ approveInPulse }) => approveInPulse("d-1")],
    ["pins the note", ({ pin }, id) => pin(id)],
  ])("holds a note and an agent's quote of it without the full stop as one decision once the person %s", async (_how, settle) => {
    const ledger = await afterFirstSave();
    const { fake, note, record, sort, reword, pin, inForce } = ledger;
    const id = await note("We chose Postgres.");
    await record(quote("We chose Postgres", id));
    await settle(ledger, id);
    expect(inForce()).toEqual([["We chose Postgres", "approved"]]);
    await sort(id);
    expect(inForce(), "sorted").toEqual([["We chose Postgres", "approved"]]);
    await reword(id, "We chose SQLite.");
    expect(inForce(), "reworded").toEqual([["We chose SQLite.", "approved"]]);
    await pin(id, false);
    expect(inForce(), "pin taken off").toEqual([["We chose SQLite.", "reported"]]);
    expect(fake.rows("ledgerDisputes")).toEqual([]);
  });

  it("keeps a rule the person promoted in the note's own words until those words go", async () => {
    const { note, record, approveInPulse, sort, reword, inForce } = await afterFirstSave();
    const id = await note("Payments go through Stripe.");
    await record({ type: "constraint.add", text: "Payments go through Stripe.", sourceRefs: [id] });
    await approveInPulse("c-1");
    await sort(id);
    expect(inForce(), "sorted").toEqual([["Payments go through Stripe.", "reported"]]);
    await reword(id, "Payments go through Stripe. Maya checked.");
    expect(inForce(), "extended").toEqual([["Payments go through Stripe.", "reported"]]);
    await reword(id, "Payments go through Adyen.");
    expect(inForce(), "reworded").toEqual([]);
  });

  it("keeps a decision an ordinary note still says after the labelled note that said it too is deleted", async () => {
    const { note, record, remove, sort, reword, inForce } = await afterFirstSave();
    const id = await note("We chose Postgres.");
    await record(quote("We chose Postgres", id));
    await remove(await note("Decision: We chose Postgres"));
    expect(inForce(), "deleted").toEqual([["We chose Postgres", "reported"]]);
    await sort(id);
    expect(inForce(), "the other sorted").toEqual([["We chose Postgres", "reported"]]);
    await reword(id, "We chose SQLite.");
    expect(inForce(), "the other reworded").toEqual([]);
  });

  it("pins a labelled rule that an agent quoted as a decision", async () => {
    const { note, record, pin, inForce } = await afterFirstSave();
    const id = await note("Constraint: Use Stripe.");
    await record(quote("Use Stripe", id));
    await pin(id);
    expect(inForce()).toEqual([["Use Stripe", "reported"], ["Constraint: Use Stripe.", "approved"]]);
  });

  it("takes back the rule in a note whose whole text the person approved in Pulse, once the rule is gone from it", async () => {
    const { note, record, approveInPulse, sort, reword, inForce } = await afterFirstSave();
    const words = "We chose Postgres. Don't use Redis.";
    const id = await note(words);
    await record(quote(words, id));
    await approveInPulse("d-1");
    await sort(id);
    expect(inForce()).toEqual([["Don't use Redis.", "reported"], [words, "approved"]]);
    await reword(id, "We chose Postgres.");
    expect(inForce()).toEqual([["We chose Postgres.", "approved"]]);
  });

  it("replaces nothing of a note with several lines when it becomes one other decision", async () => {
    const { fake, note, record, approveInPulse, resave, inForce } = await afterFirstSave();
    const id = await note("We chose Postgres. We chose Vercel. Maya agreed.");
    await record(quote("We chose Postgres.", id));
    await record({ ...quote("We chose Vercel.", id), sourceRefs: [id, await note("We chose Vercel.")] });
    await approveInPulse("d-1");
    await resave(id, { content: "Use Stripe", captureType: "decision" });
    expect(inForce()).toEqual([["We chose Postgres.", "approved"], ["We chose Vercel.", "reported"], ["Use Stripe", "reported"]]);
    expect(fake.rows("ledgerDisputes")).toEqual([]);
  });

  it("leaves a sentence the person approved by itself when they reword the pinned note it is from", async () => {
    const { fake, note, record, approveInPulse, pin, reword, inForce } = await afterFirstSave();
    const id = await note("We chose Postgres. Maya agreed.");
    await record(quote("We chose Postgres.", id));
    await approveInPulse("d-1");
    await pin(id);
    await reword(id, "Maya agreed.");
    expect(inForce()).toEqual([["We chose Postgres.", "approved"], ["Maya agreed.", "approved"]]);
    expect(fake.rows("ledgerDisputes")).toEqual([]);
  });

  it("keeps a decision approved while one of two pins on the same words stands", async () => {
    for (const first of ["delete", "unpin"]) {
      const { note, pin, remove, inForce } = await onLedger();
      const [a, b] = [await note("Use Stripe"), await note("Use Stripe.")];
      await pin(a);
      await pin(b);
      await (first === "delete" ? remove(a) : pin(a, false));
      expect(inForce().filter(([, status]) => status === "approved"), first).toHaveLength(1);
      await pin(b, false);
      expect(inForce().filter(([, status]) => status === "approved"), `${first}, then unpin the other`).toEqual([]);
    }
  });

  it("follows a label, a type, or a pin that the person takes off", async () => {
    const { fake, note, pin, change, reword, resave, inForce } = await onLedger();
    const labelled = await note("Decision: Use Stripe");
    await reword(labelled, "Use Stripe");
    expect(inForce(), "label").toEqual([]);
    const typed = await note("Use Adyen");
    await change(typed, { captureType: "decision" });
    expect(inForce()).toEqual([["Use Adyen", "reported"]]);
    await change(typed, { captureType: "thought" });
    expect(inForce(), "type").toEqual([]);
    for (const [kind, captureType] of [["constraint", "thought"], ["decision", "decision"]]) {
      const rule = await note("Don't use Redis.");
      await change(rule, { pinnedAsDecision: true, captureType });
      await pin(rule, false);
      const items = fake.rows("ledgerItems").filter((row) => row.status !== "retired").map((row) => [row.kind, row.text, row.status]);
      expect(items, `pin on a rule, type ${captureType}`).toEqual([[kind, "Don't use Redis.", "reported"]]);
      await pin(rule);
      await resave(rule, { content: "Use Paddle", captureType: "thought", pinnedAsDecision: false });
      expect(inForce(), "pin and type, with new words").toEqual([]);
    }
  });

  it("does not bring a replaced decision back on the approval of a pin that is gone", async () => {
    type Ledger = Awaited<ReturnType<typeof onLedger>>;
    const ways: [string, (ledger: Ledger, id: string) => Promise<unknown>, string[][]][] = [
      ["deletes", ({ remove }, id) => remove(id), []],
      ["excludes", ({ exclude }, id) => exclude(id), []],
      ["unpins", ({ pin }, id) => pin(id, false), []],
      ["rewords", ({ reword }, id) => reword(id, "Use Square"), [["Use Square", "approved"]]],
    ];
    for (const [how, change, left] of ways) {
      const ledger = await onLedger();
      const [first, second] = [await ledger.note("Use Stripe"), await ledger.note("Use Stripe")];
      for (const id of [first, second]) await ledger.pin(id);
      for (const words of ["Use Adyen", "Use Paddle"]) await ledger.reword(second, words);
      await change(ledger, first);
      await ledger.remove(second);
      expect(ledger.inForce(), how).toEqual(left);
      expect(ledger.fake.rows("ledgerDisputes"), how).toEqual([]);
    }
  });

  it("leaves a replaced decision the approval of a pin that stands", async () => {
    const { fake, note, pin, sort, remove, record, approveInPulse, inForce } = await onLedger();
    const [pinned, other] = [await note("Use Stripe"), await note("Decision: Use Stripe")];
    await pin(pinned);
    await record({ type: "decision.supersede", id: "d-1", text: "Use Adyen", reason: "Cheaper" });
    await approveInPulse("d-2");
    await sort(pinned);
    await remove(other);
    expect(inForce()).toEqual([["Use Adyen", "approved"]]);
    await remove(fake.rows("objects").find((row) => row.pinnedAsDecision && row.content === "Use Adyen")!._id);
    expect(inForce()).toContainEqual(["Use Stripe", "approved"]);
  });

  it("takes a note from before the ledger began when the person sorts it, and nothing of one whose pin they take off", async () => {
    const { fake, projectId, sort, pin, inForce } = await onLedger();
    const old = (content: string, more = {}) => fake.seed("objects", { userId: "u1", kind: "note", projectId, content, createdAt: 1, modifiedAt: 1, ...more });
    await pin(await old("Use Stripe", { pinnedAsDecision: true, captureType: "decision" }), false);
    expect(inForce()).toEqual([]);
    await sort(await old("Constraint: one page"));
    expect(inForce()).toEqual([["one page", "reported"]]);
  });

  it("does not bring back what the person retired or replaced when they sort or save its note again", async () => {
    for (const words of ["Decision: Use Stripe", "Don't use Redis."]) {
      const { note, retireInPulse, sort, resave, reword, inForce } = await onLedger();
      const id = await note(words);
      await retireInPulse(words.startsWith("Decision") ? "d-1" : "c-1");
      await sort(id);
      await resave(id, { content: words });
      expect(inForce(), words).toEqual([]);
      await reword(id, `${words} Never call on Sunday.`);
      expect(inForce().map(([text]) => text), `${words}, with another line`).toEqual([words.startsWith("Decision") ? "Use Stripe Never call on Sunday." : "Never call on Sunday."]);
    }
    const { note, pin, record, approveInPulse, retireInPulse, sort, inForce } = await onLedger();
    const id = await note("Use Stripe");
    await pin(id);
    await record({ type: "decision.supersede", id: "d-1", text: "Use Adyen", reason: "Cheaper" });
    await approveInPulse("d-2");
    await sort(id);
    expect(inForce(), "replaced").toEqual([["Use Adyen", "approved"]]);
    await retireInPulse("d-2");
    await pin(id, false);
    await sort(id);
    expect(inForce(), "pin taken off").toEqual([]);
    await pin(id);
    expect(inForce(), "pinned again").toEqual([["Use Stripe", "approved"]]);
  });

  it("replaces an agent's decision when the person rewords what Pulse pinned for it", async () => {
    const { fake, record, approveInPulse, reword, inForce } = await afterFirstSave();
    await record({ type: "decision.add", text: "Hold seats for 15 minutes", reason: "Maya asked" });
    await approveInPulse("d-1");
    await reword(fake.rows("objects").find((row) => row.source === "hypher-approval")!._id, "Hold seats for 20 minutes");
    expect(inForce()).toEqual([["Hold seats for 20 minutes", "approved"]]);
  });

  it("makes an agent's quote the person's when they label the note, and not when they pin it", async () => {
    const { fake, note, record, reword, pin, inForce } = await afterFirstSave();
    const pinned = await note("We chose Vercel.");
    await record(quote("We chose Vercel", pinned));
    await pin(pinned);
    await pin(pinned, false);
    const id = await note("We chose Postgres.");
    await record(quote("We chose Postgres", id));
    await reword(id, "Decision: We chose Postgres.");
    const rule = await note("Use Stripe.");
    await record({ type: "constraint.add", text: "Constraint: Use Stripe", sourceRefs: [rule] });
    await reword(rule, "Constraint: Use Stripe.");
    expect(inForce()).toEqual([["We chose Vercel", "reported"], ["We chose Postgres", "reported"], ["Constraint: Use Stripe", "reported"]]);
    expect(fake.rows("ledgerItems").map((row) => row.origin)).toEqual(["agent", "human", "human"]);
  });

  it("keeps an agent's decision, without its approval, when the person deletes what Pulse pinned for it", async () => {
    const { fake, record, approveInPulse, remove, inForce } = await afterFirstSave();
    await record({ type: "decision.add", text: "Hold seats for 15 minutes", reason: "Maya asked" });
    await approveInPulse("d-1");
    await remove(fake.rows("objects").find((row) => row.source === "hypher-approval")!._id);
    expect(inForce()).toEqual([["Hold seats for 15 minutes", "reported"]]);
  });

  it("keeps an agent's own words as long as one of the notes they cite stands", async () => {
    const { note, record, remove, inForce } = await afterFirstSave();
    const ids = [await note("Maya wants a short hold."), await note("Theo agreed with Maya.")];
    await record({ ...quote("Hold seats for 15 minutes", ids[0]), sourceRefs: ids });
    await remove(ids[0]);
    expect(inForce()).toEqual([["Hold seats for 15 minutes", "reported"]]);
    await remove(ids[1]);
    expect(inForce()).toEqual([]);
  });

  it("takes back words that only this note said, also from an agent that cited another note for them", async () => {
    for (const gone of [{ excludeFromPackets: true }, { excludeFromPackets: true, content: "Maya likes the calm header." }, { content: "Maya likes the calm header." }]) {
      const { note, record, resave, inForce } = await afterFirstSave();
      const ids = [await note("We chose Postgres. Maya agreed."), await note("Theo wants a database.")];
      await record({ ...quote("We chose Postgres.", ids[0]), sourceRefs: ids });
      await resave(ids[0], { content: "We chose Postgres. Maya agreed.", ...gone });
      expect(inForce(), JSON.stringify(gone)).toEqual([]);
    }
  });

  it("takes back an agent's quote of a labelled line when that line goes", async () => {
    const { note, record, reword, inForce } = await afterFirstSave();
    const id = await note("Goal: open in May.\nNext: paint the studio.");
    await record(quote("Paint the studio", id));
    await reword(id, "Goal: open in May.");
    expect(inForce()).toEqual([]);
  });

  it("follows a decision that is too long for the ledger", async () => {
    const long = (name: string) => `Decision: ${`Use ${name} for every payment in the studio. `.repeat(10)}`;
    const { note, reword, remove, inForce } = await onLedger();
    const id = await note(long("Stripe"));
    await reword(id, long("Adyen"));
    const adyen = [[expect.stringMatching(/^Use Adyen .*…$/), "reported"]];
    expect(inForce()).toEqual(adyen);
    await remove(await note(long("Adyen")));
    expect(inForce(), "another note still says it").toEqual(adyen);
    await remove(id);
    expect(inForce()).toEqual([]);
  });

  it("names the decision that new words replace", async () => {
    const supersedes = (fake: FakeConvex) => fake.rows("ledgerItems").find((row) => row.text === "We chose SQLite.")?.supersedes;
    for (const pinned of [true, false]) {
      const { fake, note, pin, record, resave, inForce } = await afterFirstSave();
      const id = await note("We chose Postgres. Maya agreed.");
      if (pinned) await pin(id);
      await record(quote("We chose Postgres.", id));
      await resave(id, { content: "We chose SQLite.", captureType: "decision" });
      expect(inForce(), `pinned: ${pinned}`).toEqual([["We chose SQLite.", pinned ? "approved" : "reported"]]);
      expect(supersedes(fake), `pinned: ${pinned}`).toBe("d-1");
    }
  });

  it("approves one decision when an agent writes the person's own again without its full stop", async () => {
    type Ledger = Awaited<ReturnType<typeof onLedger>>;
    const ways: [string, string, (ledger: Ledger, id: string) => Promise<unknown>][] = [
      ["the person pins the note", "Use Stripe.", ({ pin }, id) => pin(id)],
      ["the person approves the agent's in Pulse", "Use Stripe", ({ approveInPulse }) => approveInPulse("d-2")],
    ];
    for (const [how, approved, settle] of ways) {
      const ledger = await onLedger();
      const id = await ledger.note("Decision: Use Stripe.");
      await ledger.record(quote("Use Stripe", id));
      await settle(ledger, id);
      await ledger.sort(id);
      expect(ledger.inForce(), how).toEqual(["Use Stripe.", "Use Stripe"].map((text) => [text, text === approved ? "approved" : "reported"]));
    }
  });

  it("approves nothing with a pin on other words, and replaces nothing for a note that comes back with new ones", async () => {
    const { note, pin, record, exclude, resave, inForce } = await onLedger();
    const ids = [await note("Use Stripe"), await note("Maya wants Stripe")];
    for (const id of ids) await pin(id);
    await record({ ...quote("Use Stripe", ids[0]), sourceRefs: ids });
    await pin(ids[0], false);
    expect(inForce()).toEqual([["Use Stripe", "reported"], ["Maya wants Stripe", "approved"]]);
    const again = await note("Maya wants Stripe");
    await pin(again);
    await exclude(again);
    await resave(again, { content: "Use Adyen", excludeFromPackets: false });
    expect(inForce()).toEqual([["Use Stripe", "reported"], ["Maya wants Stripe", "approved"], ["Use Adyen", "approved"]]);
  });

  it("fails the whole change when the ledger refuses a pin", async () => {
    const { fake, projectId, note } = await onLedger();
    const capture = { id: await note("Use Stripe"), content: "Use Stripe", pinnedAsDecision: true };
    await expect(fake.run((ctx) => bridgeCaptureToLedger(ctx, { userId: "u1", projectId, capture, now: 20 }), {})).rejects.toThrow("Could not approve this decision");
  });

  it("takes the pin's approval from the old words when the person rewords the note", async () => {
    for (const words of ["Use Adyen", "Use Paddle"]) {
      const { fake, note, pin, reword, inForce } = await onLedger();
      await note("Decision: Use Paddle");
      const id = await note("Use Stripe");
      await pin(id);
      await reword(id, words);
      expect(inForce().filter(([, status]) => status === "approved"), words).toEqual([[words, "approved"]]);
      await pin(id, false);
      expect(inForce().map(([text]) => text).sort(), `${words}, pin taken off`).toEqual([...new Set([words, "Use Paddle"])].sort());
      expect(inForce().every(([, status]) => status === "reported"), `${words}, pin taken off`).toBe(true);
      expect(fake.rows("ledgerDisputes")).toEqual([]);
    }
  });

  it("leaves mode-off projects untouched and initializes mode-on when HYPHER_NEW_PROJECT_LEDGER_MODE=on", async () => {
    const fakeOff = new FakeConvex();
    const pOff = await fakeOff.seed("objects", {
      userId: "u1",
      kind: "project",
      name: "Legacy",
      githubRepo: "litterthanlit/legacy",
      createdAt: 1,
      modifiedAt: 1,
    });
    const rOff = await fakeOff.run((ctx) => bridgeCaptureToLedger(ctx, {
      userId: "u1",
      projectId: pOff,
      capture: { id: "c1", kind: "note", content: "Constraint: No canvas" },
      now: 10,
    }), {});
    expect(rOff).toEqual({ bridged: false });
    expect(fakeOff.rows("handoffOps")).toHaveLength(0);

    process.env.HYPHER_NEW_PROJECT_LEDGER_MODE = "on";
    const fakeOn = new FakeConvex();
    const pOn = await fakeOn.seed("objects", {
      userId: "u1",
      kind: "project",
      name: "Fresh",
      githubRepo: "litterthanlit/fresh",
      createdAt: 1,
      modifiedAt: 1,
    });
    const rOn = await fakeOn.run((ctx) => bridgeCaptureToLedger(ctx, {
      userId: "u1",
      projectId: pOn,
      capture: { id: "c2", kind: "note", content: "Constraint: No canvas" },
      now: 10,
    }), {});
    expect(rOn).toEqual({ bridged: true, revision: 1 });
    expect(fakeOn.rows("projectLedger")[0]?.mode).toBe("on");
  });
});

it("inserts an ordinary note without reading historical ledger items", async () => {
  const fake = new FakeConvex();
  const userId = "u1";
  await fake.seed("betaAccess", { userId, grantedAt: 1 });
  const projectId = await fake.seed("objects", {
    userId, kind: "project", name: "Hypher", githubRepo: REPO.repository, createdAt: 1, modifiedAt: 1,
  });
  await fake.run(setLedgerMode, { userId, projectId, mode: "on", now: 2 });
  for (let n = 0; n < 3; n++) {
    const result = await fake.run(recordOps, {
      userId, projectId, source: "codex", now: 10 + n,
      call: {
        baseRevision: n, repo: REPO, idempotencyKey: "many" + n,
        ops: Array.from({ length: 50 }, (_, i) => ({
          type: "constraint.add", text: "Keep option " + (n * 50 + i),
        })),
      },
    });
    expect(result.ok).toBe(true);
  }
  await asUser(fake, userId, handlerOf(put), {
    kind: "note", projectId, content: "Room for discussion.", createdAt: 50, modifiedAt: 50,
  });
  expect(fake.lastRun.reads.ledgerItems ?? 0).toBe(0);
});
