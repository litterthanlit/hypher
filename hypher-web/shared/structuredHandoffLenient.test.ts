import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  HANDOFF_PROPOSAL_JSON_SCHEMA,
  headFromRow,
  knownFieldsV1,
  parseHandoffProposal,
  parseHandoffProposalLenient,
  readHandoffCommand,
  reattachUnknownFields,
  renderHandoffPacket,
  type HandoffEvidence,
  type HandoffProposalV1,
} from "./structuredHandoff";

/**
 * M2 slice 1: read leniently, write strictly. The fixture is a handoff "from the future" that the
 * CLI tests and the rehearsal use too: an unknown field at the top level and on a decision, a source,
 * and an evidence item, one inside `repo`, nine decisions, and a goal over the write cap.
 */
const FUTURE = JSON.parse(
  readFileSync(join(process.cwd(), "../packages/hypher-cli/test/fixtures/future-handoff.json"), "utf8")
) as Record<string, any>;

const repo = { repository: "litterthanlit/hypher", branch: "main", commit: "aaa111", dirty: true };
const TREE_A = "a".repeat(40);
const TREE_B = "b".repeat(64);

function proposal(overrides: Partial<HandoffProposalV1> = {}): HandoffProposalV1 {
  return {
    schemaVersion: 1,
    goal: "Finish explicit handoff resume",
    constraints: ["Do not transfer code", "Pulse stays three panels"],
    decisions: [{ decision: "Store the handoff in Convex", reason: "The pilot reuses the cloud app" }],
    completed: ["Proposal schema"],
    unverified: ["Live Codex to Claude switch"],
    blockers: [],
    nextAction: "Have Claude Code resume on the same tree",
    sources: [{ ref: "docs/PRODUCT.md", label: "product" }],
    repo,
    ...overrides,
  };
}

function evidence(overrides: Partial<HandoffEvidence> = {}): HandoffEvidence {
  return { command: "npm test", exitCode: 0, tree: TREE_A, capturedBy: "agent", capturedAt: 1_700_000_000_000, ...overrides };
}

describe("lenient read of a handoff", () => {
  it("equals the strict result on the known fields for anything the strict parser accepts", () => {
    const full: HandoffProposalV1 = proposal({
      constraints: ["  Do not transfer code  "],
      decisions: [
        { decision: "Keep guest checkout", reason: "User said so", status: "approved", sourceRefs: ["cap-1"], supersedes: "Accounts first" },
        { decision: "Round late", reason: "Drift" },
      ],
      sources: [{ ref: "cap-1", label: "pinned", kind: "capture", sourceId: "obj-1" }, { ref: "agent session", kind: "agent_report" }],
      repo: { repository: "litterthanlit/hypher", branch: "main", commit: "abc", dirty: true, worktreePath: "/work/hypher", dirtyFingerprint: "tree:aaaa" },
      evidence: [evidence(), evidence({ command: "npm run lint", exitCode: 255, tree: TREE_B, capturedAt: 9 })],
    });
    const inputs: unknown[] = [proposal(), full, { ...full, evidence: [] }, { ...proposal(), goal: "  padded goal  ", nextAction: " go " }];
    for (const input of inputs) {
      const strict = parseHandoffProposal(input);
      const lenient = parseHandoffProposalLenient(input);
      expect(strict.ok).toBe(true);
      if (!strict.ok || !lenient.ok) throw new Error("expected both to accept");
      expect(lenient.readOnly).toBe(false);
      expect(knownFieldsV1(lenient.value)).toEqual(strict.value);
      // Nothing unknown in the input, so nothing extra comes out either.
      expect(lenient.value).toEqual(strict.value);
    }
  });

  it("keeps every unknown field where it was found and drops the ones inside repo", () => {
    const read = parseHandoffProposalLenient(FUTURE);
    if (!read.ok) throw new Error(read.error);
    expect(read.readOnly).toBe(false);
    const value = read.value as Record<string, any>;
    expect(JSON.stringify(value.ledger)).toBe(JSON.stringify(FUTURE.ledger));
    expect(value.decisions).toHaveLength(9);
    expect(value.decisions.map((item: any) => item.ledgerId)).toEqual(FUTURE.decisions.map((item: any) => item.ledgerId));
    expect(JSON.stringify(value.decisions[1].disputes)).toBe(JSON.stringify(FUTURE.decisions[1].disputes));
    expect(value.sources.map((item: any) => item.origin)).toEqual(["agent", "agent"]);
    expect(value.evidence.map((item: any) => item.durationMs)).toEqual([4210, 960]);
    expect(value.goal.length).toBeGreaterThan(600);
    expect("remoteUrl" in value.repo).toBe(false);
    expect(value.repo).toEqual({ repository: "acme/widgets", branch: "main", commit: FUTURE.repo.commit, dirty: false });
  });

  it("is not a writer: the strict parser, the command reader, and the published schema still refuse the same handoff", () => {
    expect(parseHandoffProposal(FUTURE)).toEqual({ ok: false, error: "proposal.ledger is not allowed" });
    expect(parseHandoffProposal({ ...proposal(), ledger: {} })).toEqual({ ok: false, error: "proposal.ledger is not allowed" });
    expect(parseHandoffProposal({ ...proposal(), goall: "typo" })).toEqual({ ok: false, error: "proposal.goall is not allowed" });
    expect(parseHandoffProposal({ ...proposal(), decisions: [{ decision: "a", reason: "b", becuase: "typo" }] }))
      .toEqual({ ok: false, error: "decisions.becuase is not allowed" });
    expect(parseHandoffProposal({ ...proposal(), sources: [{ ref: "a", origin: "agent" }] })).toEqual({ ok: false, error: "sources.origin is not allowed" });
    expect(parseHandoffProposal({ ...proposal(), repo: { ...repo, remoteUrl: "x" } })).toEqual({ ok: false, error: "repo.remoteUrl is not allowed" });
    expect(parseHandoffProposal({ ...proposal(), evidence: [{ ...evidence(), durationMs: 1 }] })).toEqual({ ok: false, error: "evidence.durationMs is not allowed" });
    expect(parseHandoffProposal({ ...proposal(), schemaVersion: 2 })).toEqual({ ok: false, error: "proposal.schemaVersion must be 1" });
    const plain = FUTURE.decisions.map(({ decision, reason }: any) => ({ decision, reason }));
    expect(parseHandoffProposal({ ...proposal(), decisions: plain })).toMatchObject({ ok: false, error: expect.stringContaining("keeps at most 8 decisions") });
    expect(parseHandoffProposal({ ...proposal(), goal: FUTURE.goal })).toEqual({ ok: false, error: "goal is too long" });
    expect(readHandoffCommand({ proposal: FUTURE, expectedBaseRevision: 0 })).toEqual({ ok: false, error: "proposal.ledger is not allowed" });
    expect(HANDOFF_PROPOSAL_JSON_SCHEMA.additionalProperties).toBe(false);
    expect(HANDOFF_PROPOSAL_JSON_SCHEMA.properties.decisions.items.additionalProperties).toBe(false);
    expect(HANDOFF_PROPOSAL_JSON_SCHEMA.properties.sources.items.additionalProperties).toBe(false);
    expect(HANDOFF_PROPOSAL_JSON_SCHEMA.properties.repo.additionalProperties).toBe(false);
    expect(HANDOFF_PROPOSAL_JSON_SCHEMA.properties.evidence.items.additionalProperties).toBe(false);
    expect(HANDOFF_PROPOSAL_JSON_SCHEMA.properties.schemaVersion.const).toBe(1);
  });

  it("enforces no size caps and no write rules: a list over eight, a long line, repeats, a stored FILL:", () => {
    const many = Array.from({ length: 12 }, (_, index) => `item ${index}`);
    const read = parseHandoffProposalLenient({
      ...proposal(),
      goal: "g".repeat(5_000),
      constraints: many,
      blockers: many,
      decisions: [{ decision: "d".repeat(900), reason: "r".repeat(900) }, { decision: "D".repeat(900), reason: "again" }],
      sources: [{ ref: "same" }, { ref: "same", kind: "capture" }],
      nextAction: "FILL: next",
    });
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.value.constraints).toHaveLength(12);
    expect(read.value.goal).toHaveLength(5_000);
    expect(read.value.decisions).toHaveLength(2);
    expect(parseHandoffProposalLenient({ ...proposal(), decisions: [], sources: [] })).toMatchObject({ ok: true });
  });

  it("still checks the shape and the types of the fields it knows", () => {
    const bad: Array<[Record<string, unknown>, string]> = [
      [{ goal: 42 }, "goal must be a string"],
      [{ goal: "  " }, "goal is required"],
      [{ constraints: "none" }, "constraints must be an array"],
      [{ completed: [1] }, "completed must be a string"],
      [{ nextAction: undefined }, "nextAction must be a string"],
      [{ decisions: {} }, "decisions must be an array"],
      [{ decisions: ["x"] }, "decisions must be objects"],
      [{ decisions: [{ decision: "a" }] }, "decisions.reason must be a string"],
      [{ decisions: [{ decision: "a", reason: "b", status: "maybe" }] }, "decisions.status is invalid"],
      [{ decisions: [{ decision: "a", reason: "b", sourceRefs: "s" }] }, "decisions.sourceRefs must be an array"],
      [{ sources: "docs" }, "sources must be an array"],
      [{ sources: [{ label: "no ref" }] }, "sources.ref must be a string"],
      [{ sources: [{ ref: "a", kind: "web" }] }, "sources.kind is invalid"],
      [{ repo: "main" }, "repo must be an object"],
      [{ repo: { ...repo, dirty: "no" } }, "repo.dirty must be a boolean"],
      [{ repo: { ...repo, branch: undefined } }, "repo.branch must be a string"],
      [{ evidence: "npm test" }, "evidence must be an array"],
      [{ evidence: [{ ...evidence(), exitCode: "0" }] }, "evidence.exitCode must be a number"],
      [{ evidence: [{ ...evidence(), capturedBy: "model" }] }, "evidence.capturedBy must be agent or hook"],
      [{ evidence: [{ ...evidence(), capturedAt: "now" }] }, "evidence.capturedAt must be a number"],
    ];
    for (const [overrides, error] of bad) {
      expect(parseHandoffProposalLenient({ ...proposal(), ...overrides })).toEqual({ ok: false, error });
    }
    expect(parseHandoffProposalLenient("proposal")).toEqual({ ok: false, error: "proposal must be an object" });
    expect(parseHandoffProposalLenient(null)).toEqual({ ok: false, error: "proposal must be an object" });
    expect(parseHandoffProposalLenient([])).toEqual({ ok: false, error: "proposal must be an object" });
  });

  it("reads a hook-labeled check in both the lenient and strict parsers (M3b)", () => {
    const hooked = { ...proposal(), evidence: [{ ...evidence(), capturedBy: "hook" }] };
    expect(parseHandoffProposalLenient(hooked)).toMatchObject({ ok: true, value: { evidence: [{ capturedBy: "hook" }] } });
    expect(parseHandoffProposal(hooked)).toMatchObject({ ok: true, value: { evidence: [{ capturedBy: "hook" }] } });
  });

  it("flags a schemaVersion above 1 as read-only and refuses a missing or malformed one", () => {
    const newer = parseHandoffProposalLenient({ ...FUTURE, schemaVersion: 2 });
    expect(newer).toMatchObject({ ok: true, readOnly: true, value: { schemaVersion: 2 } });
    if (newer.ok) expect(knownFieldsV1(newer.value)).toBeNull();
    expect(parseHandoffProposalLenient({ ...proposal(), schemaVersion: 7 })).toMatchObject({ ok: true, readOnly: true });
    const error = { ok: false, error: "proposal.schemaVersion must be a whole number, 1 or higher" };
    for (const schemaVersion of [undefined, 0, -1, 1.5, "1", "2", null, Number.NaN]) {
      expect(parseHandoffProposalLenient({ ...proposal(), schemaVersion })).toEqual(error);
    }
  });

  it("keeps an unknown __proto__ key as data and never lets it reach a prototype", () => {
    const raw = JSON.parse(JSON.stringify(proposal()).replace("{", '{"__proto__":{"polluted":true},'));
    const read = parseHandoffProposalLenient(raw);
    if (!read.ok) throw new Error(read.error);
    expect(Object.getPrototypeOf(read.value)).toBe(Object.prototype);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.keys(read.value)).toContain("__proto__");
  });

  it("returns the known fields as version 1 and puts the unknown ones back unchanged, by position", () => {
    const read = parseHandoffProposalLenient({ ...FUTURE, goal: "Short goal", decisions: FUTURE.decisions.slice(0, 8) });
    if (!read.ok) throw new Error(read.error);
    const known = knownFieldsV1(read.value);
    if (!known) throw new Error("expected version 1");
    expect(JSON.stringify(known)).not.toMatch(/ledger|disputes|origin|durationMs|remoteUrl/);
    const strict = parseHandoffProposal(known);
    if (!strict.ok) throw new Error(strict.error);
    expect(reattachUnknownFields(strict.value, read.value)).toEqual(read.value);
    // A new item gets nothing invented; the top-level field comes back as it was.
    const edited = { ...strict.value, decisions: [{ decision: "New one", reason: "Because" }, ...strict.value.decisions.slice(1)] };
    const carried = reattachUnknownFields(edited, read.value) as Record<string, any>;
    expect(carried.decisions[0]).toEqual({ decision: "New one", reason: "Because", ledgerId: "d-1" });
    expect(carried.ledger).toEqual(FUTURE.ledger);
    // A carrier with fewer items than the proposal leaves the extra ones as they are.
    expect(reattachUnknownFields(strict.value, { ...read.value, decisions: [] }).decisions).toEqual(strict.value.decisions);
  });

  it("gives the packet nothing unknown, because the packet is built from the known fields", () => {
    const read = parseHandoffProposalLenient(FUTURE);
    if (!read.ok) throw new Error(read.error);
    const known = knownFieldsV1(read.value);
    if (!known) throw new Error("expected version 1");
    expect(renderHandoffPacket(known)).not.toMatch(/ledger|d-1|Stripe or PayPal|durationMs/);
  });
});

describe("the stored head, read leniently", () => {
  const row = (overrides: Record<string, unknown> = {}) => ({
    revision: 3, idempotencyKey: "k3", sourceAgent: "codex", generatedAt: 77, proposal: proposal(), ...overrides,
  });

  it("returns the head for a readable row, as the known fields", () => {
    expect(headFromRow("p1", row())).toEqual({
      kind: "head",
      head: { projectId: "p1", revision: 3, idempotencyKey: "k3", proposal: proposal(), source: "codex", savedAt: 77 },
    });
    const tolerant = headFromRow("p1", row({ proposal: FUTURE }));
    expect(tolerant.kind).toBe("head");
    if (tolerant.kind === "head") {
      expect(tolerant.head.proposal.decisions).toHaveLength(9);
      expect(JSON.stringify(tolerant.head.proposal)).not.toContain("ledger");
    }
  });

  it("says none for no row and for a row from before revisions", () => {
    expect(headFromRow("p1", null)).toEqual({ kind: "none" });
    expect(headFromRow("p1", undefined)).toEqual({ kind: "none" });
    expect(headFromRow("p1", { generatedAt: 5 })).toEqual({ kind: "none" });
    expect(headFromRow("p1", { generatedAt: 5, proposal: proposal() })).toEqual({ kind: "none" });
  });

  it("says unreadable, with the revision, for a structured row it cannot read, never none", () => {
    const unreadable = (error: string) => ({ kind: "unreadable", revision: 3, error });
    expect(headFromRow("p1", row({ proposal: { schemaVersion: 1, goal: 42 } }))).toEqual(unreadable("goal must be a string"));
    expect(headFromRow("p1", row({ proposal: "garbage" }))).toEqual(unreadable("proposal must be an object"));
    expect(headFromRow("p1", row({ proposal: { ...proposal(), schemaVersion: 2 } })))
      .toEqual(unreadable("it is format version 2, newer than this server reads"));
    expect(headFromRow("p1", row({ proposal: undefined }))).toEqual(unreadable("the stored row is incomplete"));
    expect(headFromRow("p1", row({ idempotencyKey: "" }))).toEqual(unreadable("the stored row is incomplete"));
    expect(headFromRow("p1", row({ sourceAgent: undefined }))).toEqual(unreadable("the stored row is incomplete"));
  });
});
