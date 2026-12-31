import { afterEach, describe, expect, it } from "vitest";
import { FakeConvex } from "../shared/ledgerFakeConvex";
import { setMode } from "./ledger";
import { recordOpsForUser, readForUser } from "./ledgerApi";
import { put, remove as removeObject } from "./objects";
import { deliverForUser } from "./structuredHandoffs";
import { bridgeCaptureToLedger, extractLedgerOpsForCapture } from "./lib/captureLedgerBridge";

type Handler = (ctx: any, args: any) => Promise<any>;
const handlerOf = (fn: unknown) => (fn as { _handler: Handler })._handler;
const setLedgerMode = handlerOf(setMode);
const recordOps = handlerOf(recordOpsForUser);
const readLedger = handlerOf(readForUser);
const deliver = handlerOf(deliverForUser);
const removeObj = handlerOf(removeObject);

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
