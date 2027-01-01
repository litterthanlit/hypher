import { afterEach, describe, expect, it } from "vitest";
import { FakeConvex } from "../shared/ledgerFakeConvex";
import { setMode } from "./ledger";
import { recordOpsForUser, readForUser } from "./ledgerApi";
import { approveItem } from "./ledgerHuman";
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
    pin: (id: string, pinnedAsDecision = true) => patch(id, { pinnedAsDecision }),
    sort: (id: string) => patch(id, { captureStatus: "sorted" }),
    exclude: (id: string) => patch(id, { excludeFromPackets: true }),
    remove: (id: string) => asUser(fake, "u1", removeObj, { id }),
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
    fake.edit(noteId, { content: "Use Postgres 16 with pgvector" });
    await fake.run((ctx) => bridgeCaptureToLedger(ctx, {
      userId: "u1",
      projectId,
      capture: { id: noteId, kind: "note", content: "Use Postgres 16 with pgvector", captureType: "decision", pinnedAsDecision: true, captureStatus: "sorted" },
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
