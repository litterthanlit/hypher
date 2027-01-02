import { describe, expect, it } from "vitest";
import {
  callRefIndex,
  LEDGER_MAX_OPS_PER_CALL,
  LEDGER_OP_TYPES,
  ledgerCallContentHash,
  ledgerCallKey,
  parseLedgerCall,
  parseLedgerOp,
} from "./ledgerOps";
import { parseHandoffProposal, type HandoffProposalV1 } from "./structuredHandoff";
import { repoOn } from "./ledgerTestKit";

const TREE = "a".repeat(40);

const validOps: Record<string, unknown> = {
  "decision.add": { type: "decision.add", text: "Use MIT", reason: "Simplest", sourceRefs: ["cap_1"] },
  "decision.supersede": { type: "decision.supersede", id: "d-7", text: "Use Apache-2.0", reason: "Patent grant" },
  "decision.retire": { type: "decision.retire", id: "d-7", reason: "Out of scope" },
  "decision.amend": { type: "decision.amend", id: "d-7", reason: "A clearer reason" },
  "decision.unapprove": { type: "decision.unapprove", id: "d-7" },
  "decision.approve": { type: "decision.approve", id: "d-7", captureRef: "cap_1" },
  "constraint.add": { type: "constraint.add", text: "No new payment provider" },
  "constraint.retire": { type: "constraint.retire", id: "c-3", reason: "Done" },
  "task.upsert": { type: "task.upsert", id: "t-2", text: "Fix rounding", status: "unverified" },
  "task.drop": { type: "task.drop", id: "t-2" },
  "blocker.add": { type: "blocker.add", text: "CI is red" },
  "blocker.resolve": { type: "blocker.resolve", id: "b-1" },
  "evidence.record": { type: "evidence.record", command: "npm test", exitCode: 0, tree: TREE, capturedAt: 1_700_000_000_000 },
  "dispute.dismiss": { type: "dispute.dismiss", id: "c-3", reason: "Standing rule stays" },
  "workstream.close": { type: "workstream.close" },
  seal: { type: "seal", goal: "Ship guest checkout", nextAction: "Fix rounding in totals.ts" },
};

function call(ops: unknown[], extra: Record<string, unknown> = {}) {
  return parseLedgerCall({ baseRevision: 0, repo: repoOn(), ops, ...extra });
}

describe("ledger op validation", () => {
  it("accepts every op type in section E, and nothing is left untested", () => {
    expect(Object.keys(validOps).sort()).toEqual([...LEDGER_OP_TYPES].sort());
    for (const [type, op] of Object.entries(validOps)) {
      const parsed = parseLedgerOp(op);
      expect(parsed.ok, type).toBe(true);
      if (parsed.ok) expect(parsed.value.kind).toBe("known");
    }
  });

  it("rebuilds a known op from its named fields and trims text", () => {
    const parsed = parseLedgerOp({ type: "decision.add", text: "  Use MIT  ", reason: " Simple ", sourceRefs: ["a", "a", " b "] });
    expect(parsed).toEqual({ ok: true, value: { kind: "known", op: { type: "decision.add", text: "Use MIT", reason: "Simple", sourceRefs: ["a", "b"] } } });
  });

  it("keeps an unknown type as unsupported, as it was sent", () => {
    const op = { type: "idea.defer", text: "Maybe later", extra: { nested: true } };
    expect(parseLedgerOp(op)).toEqual({ ok: true, value: { kind: "unsupported", op } });
    // The type is a string checked here, so a name close to a known one is still just unknown.
    expect(parseLedgerOp({ type: "Decision.add", text: "x" })).toMatchObject({ ok: true, value: { kind: "unsupported" } });
  });

  it("refuses a malformed known op by name", () => {
    const cases: Array<[unknown, string]> = [
      [{ type: "decision.add", text: "Use MIT" }, "op.reason must be a string"],
      [{ type: "decision.add", text: "Use MIT", reason: "x", status: "approved" }, "op.status is not allowed"],
      [{ type: "decision.add", text: "Use MIT", reason: "x", sourceRefs: [] }, "op.sourceRefs is required"],
      [{ type: "decision.add", text: " ", reason: "x" }, "op.text is required"],
      [{ type: "decision.retire", id: "c-1", reason: "x" }, "op.id must look like d-7"],
      [{ type: "decision.retire", id: "d-0", reason: "x" }, "op.id must look like d-7"],
      [{ type: "decision.supersede", id: "$0", text: "x", reason: "y" }, "op.id must look like d-7"],
      [{ type: "constraint.retire", id: "d-1", reason: "x" }, "op.id must look like c-7"],
      [{ type: "task.upsert", text: "x", status: "finished" }, "op.status must be open, unverified, or done"],
      [{ type: "blocker.resolve", id: "t-1" }, "op.id must look like b-7"],
      [{ type: "seal", goal: "g" }, "op.nextAction must be a string"],
      [{ type: "evidence.record", command: "npm test\nrm -rf", exitCode: 0, tree: TREE, capturedAt: 1 }, "op.command must be one line"],
      [{ type: "evidence.record", command: "npm test", exitCode: 256, tree: TREE, capturedAt: 1 }, "op.exitCode must be a whole number from 0 to 255"],
      [{ type: "evidence.record", command: "npm test", exitCode: 0, tree: "tree:abc", capturedAt: 1 }, "op.tree must be a 40 or 64 character lowercase hex hash"],
      [{ type: "evidence.record", command: "npm test", exitCode: 0, tree: TREE, capturedAt: 0 }, "op.capturedAt must be a positive whole number of milliseconds"],
      ["decision.add", "op must be an object"],
      [{ text: "no type" }, "op.type is required"],
    ];
    for (const [op, error] of cases) expect(parseLedgerOp(op), JSON.stringify(op)).toEqual({ ok: false, error });
  });

  it("accepts a call-local reference only for decision.approve", () => {
    expect(parseLedgerOp({ type: "decision.approve", id: "$0", captureRef: "cap_1" }).ok).toBe(true);
    expect(parseLedgerOp({ type: "decision.approve", id: "$3999", captureRef: "cap_1" }).ok, "the last step a log can hold").toBe(true);
    expect(parseLedgerOp({ type: "decision.approve", id: "$10000", captureRef: "cap_1" }).ok).toBe(false);
    expect(callRefIndex("$3")).toBe(3);
    expect(callRefIndex("d-3")).toBeNull();
  });

  it("accepts hook-captured and agent-labeled evidence in M3b and refuses unknown labels", () => {
    const base = { type: "evidence.record", command: "npm test", exitCode: 0, tree: TREE, capturedAt: 1 };
    expect(parseLedgerOp({ ...base, capturedBy: "model" })).toEqual({ ok: false, error: "op.capturedBy must be agent or hook" });
    const hooked = parseLedgerOp({ ...base, capturedBy: "hook" });
    expect(hooked).toEqual({ ok: true, value: { kind: "known", op: { ...base, capturedBy: "hook" } } });
    const agent = parseLedgerOp({ ...base, capturedBy: "agent" });
    expect(agent).toMatchObject({ ok: true, value: { kind: "known", op: { type: "evidence.record" } } });
    expect(JSON.stringify(agent)).not.toContain("capturedBy");
  });

  it("limits text to 280 characters, exactly as the v1 parser does", () => {
    const text = (length: number) => "x".repeat(length);
    expect(parseLedgerOp({ type: "decision.add", text: text(280), reason: text(280) }).ok).toBe(true);
    expect(parseLedgerOp({ type: "decision.add", text: text(281), reason: "r" })).toEqual({ ok: false, error: "op.text is too long" });
    expect(parseLedgerOp({ type: "decision.add", text: "t", reason: text(281) })).toEqual({ ok: false, error: "op.reason is too long" });
    expect(parseLedgerOp({ type: "seal", nextAction: text(281) })).toEqual({ ok: false, error: "op.nextAction is too long" });
    expect(parseLedgerOp({ type: "seal", goal: text(600), nextAction: "n" }).ok).toBe(true);
    expect(parseLedgerOp({ type: "seal", goal: text(601), nextAction: "n" }).ok).toBe(false);
    // The same boundary on the v1 side, so the limits cannot drift apart unnoticed.
    const v1 = (decision: string): HandoffProposalV1 => ({
      schemaVersion: 1, goal: "g", constraints: [], decisions: [{ decision, reason: "r" }], completed: [], unverified: [], blockers: [],
      nextAction: "n", sources: [{ ref: "s" }], repo: repoOn(),
    });
    expect(parseHandoffProposal(v1(text(280))).ok).toBe(true);
    expect(parseHandoffProposal(v1(text(281))).ok).toBe(false);
  });

  it("applies the secret scan and the FILL: guard to every op, including unsupported ones", () => {
    expect(parseLedgerOp({ type: "decision.add", text: "Use key ghp_abcdefghijklmnopqrstuvwxyz0123", reason: "x" })).toMatchObject({
      ok: false,
      error: expect.stringContaining("looks like a GitHub token"),
    });
    expect(parseLedgerOp({ type: "decision.add", text: "FILL: decision", reason: "x" })).toEqual({
      ok: false,
      error: "op.text still contains a FILL: placeholder",
    });
    expect(parseLedgerOp({ type: "idea.defer", nested: { note: "sk-live-abcdefghijklmnopqrstuvwxyz" } }).ok).toBe(false);
    expect(parseLedgerOp({ type: "idea.defer", nested: { note: "FILL: later" } }).ok).toBe(false);
  });

  it("bounds an unsupported op", () => {
    expect(parseLedgerOp({ type: "idea.defer", blob: "x".repeat(5_000) })).toEqual({ ok: false, error: "op is too large" });
    expect(parseLedgerOp({ type: "x".repeat(81) }).ok).toBe(false);
  });
});

describe("ledger call validation", () => {
  it("accepts a call and returns its ops rebuilt", () => {
    const parsed = call([validOps["decision.add"], { type: "idea.defer", text: "later" }], { idempotencyKey: "key-1" });
    expect(parsed).toMatchObject({ ok: true, value: { baseRevision: 0, idempotencyKey: "key-1", repo: { branch: "main" } } });
    if (parsed.ok) expect(parsed.value.ops).toHaveLength(2);
  });

  it("refuses the whole call when one known op is malformed", () => {
    const parsed = call([validOps["decision.add"], { type: "decision.add", text: "no reason" }, validOps.seal]);
    expect(parsed).toEqual({ ok: false, error: "ops[1].reason must be a string" });
  });

  it("refuses an empty call, too many ops, and extra or missing call fields", () => {
    expect(call([])).toEqual({ ok: false, error: "ops is required" });
    expect(call(Array.from({ length: LEDGER_MAX_OPS_PER_CALL + 1 }, () => validOps["blocker.add"])).ok).toBe(false);
    expect(call(Array.from({ length: LEDGER_MAX_OPS_PER_CALL }, () => validOps["blocker.add"])).ok).toBe(true);
    expect(call([validOps.seal], { projectId: "p" })).toEqual({ ok: false, error: "call.projectId is not allowed" });
    expect(parseLedgerCall({ repo: repoOn(), ops: [validOps.seal] })).toEqual({ ok: false, error: "baseRevision must be a non-negative integer" });
    expect(parseLedgerCall({ baseRevision: -1, repo: repoOn(), ops: [validOps.seal] }).ok).toBe(false);
    expect(parseLedgerCall({ baseRevision: 1.5, repo: repoOn(), ops: [validOps.seal] }).ok).toBe(false);
    expect(parseLedgerCall({ baseRevision: 0, repo: { branch: "main" }, ops: [validOps.seal] }).ok).toBe(false);
    expect(parseLedgerCall({ baseRevision: 0, repo: repoOn(), ops: validOps.seal }).ok).toBe(false);
    expect(parseLedgerCall("nope")).toEqual({ ok: false, error: "call must be an object" });
  });
});

describe("ledger content hash", () => {
  const callOf = (overrides: Record<string, unknown> = {}) => ({ baseRevision: 3, repo: repoOn("feat/x"), ops: [validOps["decision.add"]], ...overrides });

  it("is stable across key order and changes with the body", () => {
    const a = ledgerCallContentHash(callOf());
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(ledgerCallContentHash(callOf({ ops: [{ sourceRefs: ["cap_1"], reason: "Simplest", text: "Use MIT", type: "decision.add" }] }))).toBe(a);
    expect(ledgerCallContentHash(callOf({ baseRevision: 4 }))).not.toBe(a);
    expect(ledgerCallContentHash(callOf({ repo: repoOn("other") }))).not.toBe(a);
    expect(ledgerCallContentHash(callOf({ ops: [validOps["decision.retire"]] }))).not.toBe(a);
    // Facts about the repo that move between retries are not part of the body.
    expect(ledgerCallContentHash(callOf({ repo: { ...repoOn("feat/x"), commit: "def456", dirty: true } }))).toBe(a);
  });

  it("derives a default key from the base revision and the ops, and keeps a named one", () => {
    expect(ledgerCallKey(callOf())).toMatch(/^auto-[0-9a-f]{48}$/);
    expect(ledgerCallKey(callOf())).toBe(ledgerCallKey(callOf()));
    expect(ledgerCallKey(callOf({ baseRevision: 4 }))).not.toBe(ledgerCallKey(callOf()));
    expect(ledgerCallKey(callOf({ idempotencyKey: "mine" }))).toBe("mine");
  });
});
