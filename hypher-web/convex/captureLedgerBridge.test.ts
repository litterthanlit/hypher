import { afterEach, describe, expect, it } from "vitest";
import { FakeConvex } from "../shared/ledgerFakeConvex";
import { setMode } from "./ledger";
import { recordOpsForUser, readForUser } from "./ledgerApi";
import { deliverForUser } from "./structuredHandoffs";
import { bridgeCaptureToLedger, extractLedgerOpsForCapture } from "./lib/captureLedgerBridge";

type Handler = (ctx: any, args: any) => Promise<any>;
const handlerOf = (fn: unknown) => (fn as { _handler: Handler })._handler;
const setLedgerMode = handlerOf(setMode);
const recordOps = handlerOf(recordOpsForUser);
const readLedger = handlerOf(readForUser);
const deliver = handlerOf(deliverForUser);

const REPO = { repository: "litterthanlit/hypher", branch: "main", commit: "abc1234", dirty: false };

afterEach(() => {
  delete process.env.HYPHER_NEW_PROJECT_LEDGER_MODE;
});

describe("extractLedgerOpsForCapture", () => {
  it("extracts constraint, decision (+ approval when pinned), and blocker ops", () => {
    expect(extractLedgerOpsForCapture({
      id: "cap-1",
      kind: "note",
      content: "Never widen OAuth scopes",
      tags: ["Constraint"],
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
  });

  it("skips archived, excluded, plain thoughts, and secret-shaped text", () => {
    const fakeSecret = ["ghp", "_", "A".repeat(36)].join("");
    expect(extractLedgerOpsForCapture({
      id: "cap-secret",
      kind: "note",
      content: `constraint: token is ${fakeSecret}`,
      tags: ["constraint"],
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
      content: "Do not widen OAuth scopes",
      tags: ["constraint"],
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
      capture: { id: constraintId, kind: "note", content: "Do not widen OAuth scopes", tags: ["constraint"], captureStatus: "sorted" },
      now: 25,
    }), {});
    expect(first).toEqual({ bridged: true, revision: 1 });

    // Re-bridging the same capture is idempotent and does not bump revision.
    const replay = await fake.run((ctx) => bridgeCaptureToLedger(ctx, {
      userId: "u1",
      projectId,
      capture: { id: constraintId, kind: "note", content: "Do not widen OAuth scopes", tags: ["constraint"], captureStatus: "sorted" },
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
      capture: { id: "c1", kind: "note", content: "No canvas", tags: ["constraint"] },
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
      capture: { id: "c2", kind: "note", content: "No canvas", tags: ["constraint"] },
      now: 10,
    }), {});
    expect(rOn).toEqual({ bridged: true, revision: 1 });
    expect(fakeOn.rows("projectLedger")[0]?.mode).toBe("on");
  });
});
