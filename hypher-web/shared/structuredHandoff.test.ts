import { describe, expect, it } from "vitest";
import {
  commitStructuredHandoff,
  compareRepoSnapshot,
  defaultIdempotencyKey,
  HANDOFF_PROPOSAL_JSON_SCHEMA,
  parseEvidence,
  parseHandoffProposal,
  parseRepoSnapshot,
  planHandoffDelivery,
  readHandoffCommand,
  renderHandoffPacket,
  validateDecisionTransition,
  type HandoffEvidence,
  type HandoffProposalV1,
  type StructuredHandoffHead,
} from "./structuredHandoff";

const repo = { repository: "litterthanlit/hypher", branch: "main", commit: "aaa111", dirty: true };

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

type Ledger = {
  projectId: string;
  head: StructuredHandoffHead | null;
  keys: Record<string, number>;
  history: StructuredHandoffHead[];
  receipts: Array<{ result: string; revision: number; destination: string }>;
};

function emptyLedger(projectId = "project-hypher"): Ledger {
  return { projectId, head: null, keys: {}, history: [], receipts: [] };
}

function save(ledger: Ledger, key: string, base: number, next: HandoffProposalV1, savedAt = 10) {
  const result = commitStructuredHandoff({
    projectId: ledger.projectId,
    headRevision: ledger.head?.revision ?? 0,
    existingKeyRevision: ledger.keys[key] ?? null,
    expectedBaseRevision: base,
    idempotencyKey: key,
    proposal: next,
    source: "codex",
    savedAt,
  });
  if (result.ok) {
    ledger.head = result.head;
    ledger.keys[key] = result.head.revision;
    ledger.history.push(result.head);
  }
  return result;
}

function deliver(
  ledger: Ledger,
  destinationProjectId: string,
  result: "prepared" | "failed",
  currentRepo = repo,
  destination = "claude-code"
) {
  const planned = planHandoffDelivery({
    handoffProjectId: ledger.projectId,
    head: ledger.head,
    destinationProjectId,
    destination,
    currentRepo,
    result,
    reason: result === "failed" ? "destination could not load the note" : undefined,
    createdAt: 20,
  });
  if (planned.receipt) {
    ledger.receipts.push({
      result: planned.receipt.result,
      revision: planned.receipt.revision,
      destination: planned.receipt.destination,
    });
  }
  return planned;
}

describe("structured handoff writes", () => {
  it("rejects a duplicate idempotency key without moving the head", () => {
    const ledger = emptyLedger();
    expect(save(ledger, "codex-1", 0, proposal()).ok).toBe(true);
    const head = ledger.head;
    const duplicate = save(ledger, "codex-1", 1, proposal({ goal: "A different goal" }));

    expect(duplicate).toMatchObject({
      ok: false,
      status: 409,
      code: "duplicate",
      revision: 1,
      headRevision: 1,
    });
    expect(ledger.head).toBe(head);
    expect(ledger.head?.proposal.goal).toBe("Finish explicit handoff resume");
    expect(ledger.history).toHaveLength(1);
  });

  it("rejects a stale base revision and leaves the current handoff in place", () => {
    const ledger = emptyLedger();
    save(ledger, "codex-1", 0, proposal());
    const stale = save(
      ledger,
      "codex-2",
      0,
      proposal({ nextAction: "Overwrite the newer note" })
    );

    expect(stale).toMatchObject({
      ok: false,
      status: 409,
      code: "stale-revision",
      headRevision: 1,
    });
    expect(ledger.head?.revision).toBe(1);
    expect(ledger.head?.proposal.nextAction).toBe("Have Claude Code resume on the same tree");
  });

  it("keeps a changed decision on the new revision and leaves the previous snapshot intact", () => {
    const ledger = emptyLedger();
    const first = proposal();
    save(ledger, "codex-1", 0, first);
    const changed = proposal({
      decisions: [{
        decision: "Skip local SQLite for this proof",
        reason: "The round trip uses the existing Convex app",
      }],
      unverified: ["Return trip back to Codex"],
      nextAction: "Resume in Codex with the changed decision",
    });
    const second = save(ledger, "claude-2", 1, changed, 30);

    expect(second.ok).toBe(true);
    expect(ledger.head?.revision).toBe(2);
    expect(ledger.head?.proposal.decisions[0]?.decision).toBe("Skip local SQLite for this proof");
    expect(ledger.history[0]?.proposal.decisions[0]?.decision).toBe("Store the handoff in Convex");
    expect(first.decisions[0]?.decision).toBe("Store the handoff in Convex");
  });
});

describe("structured handoff delivery", () => {
  it("rejects a delivery aimed at a different project and writes no receipt", () => {
    const ledger = emptyLedger();
    save(ledger, "codex-1", 0, proposal());
    const result = deliver(ledger, "other-project", "prepared");

    expect(result).toMatchObject({
      ok: false,
      status: 400,
      code: "wrong-project",
    });
    expect(result.receipt).toBeUndefined();
    expect(ledger.receipts).toEqual([]);
    expect(ledger.head?.revision).toBe(1);
  });

  it("records a failed delivery and preserves the last valid handoff", () => {
    const ledger = emptyLedger();
    save(ledger, "codex-1", 0, proposal());
    const before = ledger.head?.proposal;
    const result = deliver(ledger, ledger.projectId, "failed");

    expect(result).toMatchObject({
      ok: false,
      status: 409,
      code: "failed-delivery",
      preservedRevision: 1,
      transfersCode: false,
      checksOut: false,
    });
    expect(ledger.receipts).toEqual([
      { result: "failed", revision: 1, destination: "claude-code" },
    ]);
    expect(ledger.head?.proposal).toBe(before);
    expect(ledger.head?.revision).toBe(1);
  });

  it("simulates Codex save, Claude resume, changed decision, and Codex resume", () => {
    const ledger = emptyLedger();
    const saved = save(ledger, "codex-save", 0, proposal());
    expect(saved.ok).toBe(true);

    const claudeResume = deliver(
      ledger,
      ledger.projectId,
      "prepared",
      { repository: "litterthanlit/hypher", branch: "main", commit: "aaa111", dirty: false },
      "claude-code"
    );
    expect(claudeResume.ok).toBe(true);
    if (!claudeResume.ok) return;
    expect(claudeResume.transfersCode).toBe(false);
    expect(claudeResume.checksOut).toBe(false);
    expect(claudeResume.repoSnapshot).toEqual(repo);
    expect(claudeResume.repoMatch).toBe(false);
    expect(claudeResume.warning).toMatch(/dirty is false/);
    expect(claudeResume.warning).not.toMatch(/checkout|git pull|sync files/i);
    expect(claudeResume.proposal.decisions[0]?.decision).toBe("Store the handoff in Convex");

    const changed = proposal({
      decisions: [{
        decision: "Resume stays explicit",
        reason: "Automatic checkpoints are not proven on these CLIs",
      }],
      completed: ["Proposal schema", "Claude loaded revision 1"],
      nextAction: "Return the changed decision to Codex",
      repo: { repository: "litterthanlit/hypher", branch: "main", commit: "bbb222", dirty: false },
    });
    expect(save(ledger, "claude-save", 1, changed, 40).ok).toBe(true);

    const codexResume = deliver(
      ledger,
      ledger.projectId,
      "prepared",
      { repository: "litterthanlit/hypher", branch: "main", commit: "bbb222", dirty: false },
      "codex"
    );
    expect(codexResume.ok).toBe(true);
    if (!codexResume.ok) return;
    expect(codexResume.revision).toBe(2);
    expect(codexResume.repoMatch).toBe(true);
    expect(codexResume.warning).toMatch(/did not verify file contents/);
    expect(codexResume.proposal.decisions[0]?.decision).toBe("Resume stays explicit");
    expect(codexResume.proposal.sources[0]?.ref).toBe("docs/PRODUCT.md");
    expect(ledger.receipts.map((item) => item.destination)).toEqual(["claude-code", "codex"]);
  });
});

describe("handoff proposal validation", () => {
  it("labels unverified agent claims and refuses invented source links", () => {
    const reported = proposal({
      decisions: [{ decision: "Ship now", reason: "Agent says approval happened" }],
      sources: [{ ref: "made-up-source" }],
    });
    expect(renderHandoffPacket(reported)).toContain("Agent-reported: Ship now");
    expect(renderHandoffPacket(reported)).toContain("Agent-reported: made-up-source");
    expect(parseHandoffProposal(proposal({
      decisions: [{ decision: "Ship now", reason: "Approved", sourceRefs: ["missing"] }],
    })).ok).toBe(false);
  });

  it("requires sourced approval to supersede an approved decision", () => {
    const previous = proposal({ decisions: [{ decision: "Keep guest checkout", reason: "User chose it", status: "approved", sourceRefs: ["capture-1"] }] });
    const unsourced = proposal({ decisions: [{ decision: "Require accounts", reason: "Agent suggestion" }] });
    expect(validateDecisionTransition(previous, unsourced, new Map())).toMatch(/cannot disappear/);
    const changed = proposal({ decisions: [{ decision: "Require accounts", reason: "User changed it", status: "approved", sourceRefs: ["capture-2"], supersedes: "Keep guest checkout" }] });
    expect(validateDecisionTransition(previous, changed, new Map([["capture-2", changed.decisions[0]!.decision]]))).toBeNull();
    expect(validateDecisionTransition(previous, changed, new Map())).toMatch(/requires a linked/);
  });

  it("keeps an earlier agent-reported decision visible until sourced supersession", () => {
    const previous = proposal({ decisions: [{ decision: "Use a queue", reason: "Agent report" }] });
    const replacement = proposal({ decisions: [{ decision: "Use direct calls", reason: "Agent report" }] });
    expect(validateDecisionTransition(previous, replacement, new Map())).toMatch(/cannot disappear/);
    expect(validateDecisionTransition(previous, proposal({ decisions: [...previous.decisions, ...replacement.decisions] }), new Map())).toBeNull();
    const reportedChange = proposal({ decisions: [{ decision: "Use direct calls", reason: "New agent report", status: "reported", sourceRefs: ["session"], supersedes: "Use a queue" }],
      sources: [{ ref: "session", kind: "agent_report" }] });
    expect(validateDecisionTransition(previous, reportedChange, new Map())).toBeNull();
    expect(renderHandoffPacket(reportedChange)).toContain("Agent-reported: Use direct calls");
    expect(validateDecisionTransition(previous, proposal({ ...reportedChange, decisions: [{ ...reportedChange.decisions[0]!, sourceRefs: [] }] }), new Map()))
      .toMatch(/requires a linked source/);
  });

  it("lets a later save carry a replacement forward, but not bring the replaced decision back", () => {
    const first = proposal({ decisions: [{ decision: "Use a queue", reason: "Agent report" }] });
    const second = proposal({ decisions: [{ decision: "Use direct calls", reason: "Simpler", sourceRefs: ["session"], supersedes: "Use a queue" }],
      sources: [{ ref: "session", kind: "agent_report" }] });
    expect(validateDecisionTransition(first, second, new Map())).toBeNull();
    const third = proposal({ decisions: [...second.decisions, { decision: "Retry twice", reason: "Flaky network", sourceRefs: ["session"] }],
      sources: second.sources });
    expect(validateDecisionTransition(second, third, new Map())).toBeNull();
    const revived = proposal({ decisions: [...second.decisions, { decision: "Use a queue", reason: "Back again" }], sources: second.sources });
    expect(validateDecisionTransition(second, revived, new Map())).toMatch(/Invalid decision supersession/);
    const reTargeted = proposal({ decisions: [{ ...second.decisions[0]!, supersedes: "Something else" }], sources: second.sources });
    expect(validateDecisionTransition(second, reTargeted, new Map())).toMatch(/Invalid decision supersession/);
  });

  it("rejects duplicate decisions and downgrading an approved decision", () => {
    expect(parseHandoffProposal(proposal({ decisions: [
      { decision: "Keep guest checkout", reason: "First" },
      { decision: "keep guest checkout", reason: "Second" },
    ] }))).toMatchObject({ ok: false, error: "decisions.decision must be unique" });
    const previous = proposal({ decisions: [{ decision: "Keep guest checkout", reason: "User choice", status: "approved", sourceRefs: ["capture-1"] }] });
    expect(validateDecisionTransition(previous, proposal({ decisions: [{ decision: "Keep guest checkout", reason: "Agent report" }] }), new Map()))
      .toMatch(/cannot be downgraded/);
  });

  it("does not call two dirty trees equal without a content fingerprint", () => {
    const result = compareRepoSnapshot(repo, { ...repo });
    expect(result.match).toBe(false);
    expect(result.warning).toMatch(/dirty file contents/);
    expect(compareRepoSnapshot({ ...repo, dirtyFingerprint: "x" }, { ...repo, dirtyFingerprint: "y" }).match).toBe(false);
  });

  it("rejects an unknown schema version and a proposal that tries to carry files", () => {
    expect(parseHandoffProposal({ ...proposal(), schemaVersion: 2 }).ok).toBe(false);
    expect(parseHandoffProposal({ ...proposal(), files: ["src/app.ts"] })).toMatchObject({
      ok: false,
      error: "proposal.files is not allowed",
    });
  });

  it("warns on a working-tree mismatch without telling the agent to sync code", () => {
    const warning = compareRepoSnapshot(repo, { repository: "litterthanlit/hypher", branch: "feature", commit: "ccc333", dirty: false });
    expect(warning.match).toBe(false);
    expect(warning.warning).toMatch(/does not establish/);
    expect(warning.warning).not.toMatch(/checkout/);
  });

  it("reads a save command and refuses a combined save plus resume", () => {
    const parsed = readHandoffCommand({
      proposal: proposal(),
      expectedBaseRevision: 0,
      idempotencyKey: "codex-1",
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok || !parsed.command || parsed.command.type !== "save") {
      throw new Error("expected a save command");
    }
    expect(parsed.command.proposal.goal).toBe("Finish explicit handoff resume");
    expect(readHandoffCommand({ kind: "handoff", title: "x", body: "y" })).toEqual({
      ok: true,
      command: null,
    });
    expect(readHandoffCommand({
      proposal: proposal(),
      expectedBaseRevision: 0,
      idempotencyKey: "codex-1",
      resume: { destination: "claude-code", currentRepo: repo },
    }).ok).toBe(false);
  });

  it("parses a separate HTTP acknowledgment and rejects mixed commands", () => {
    expect(readHandoffCommand({ projectId: "p1", acknowledge: { receiptId: "r1", revision: 2, destination: "claude-code" } }))
      .toMatchObject({ ok: true, command: { type: "acknowledge", receiptId: "r1", revision: 2 } });
    expect(readHandoffCommand({ projectId: "p1", acknowledge: { receiptId: "r1", revision: 0, destination: "claude-code" } }).ok).toBe(false);
    expect(readHandoffCommand({ projectId: "p1", acknowledge: { receiptId: "r1", revision: 2, destination: "claude-code" },
      resume: { destination: "codex", currentRepo: repo } }).ok).toBe(false);
  });

  it("rejects template FILL: placeholders in every text field", () => {
    const cases: Array<[Partial<HandoffProposalV1>, string]> = [
      [{ goal: "FILL: current goal" }, "goal still contains a FILL: placeholder"],
      [{ constraints: ["Keep it small", "  FILL: constraint"] }, "constraints still contains a FILL: placeholder"],
      [{ decisions: [{ decision: "FILL: decision", reason: "Because" }] }, "decisions.decision still contains a FILL: placeholder"],
      [{ decisions: [{ decision: "Ship it", reason: "FILL: reason" }] }, "decisions.reason still contains a FILL: placeholder"],
      [{ completed: ["FILL: done"] }, "completed still contains a FILL: placeholder"],
      [{ unverified: ["FILL: unverified"] }, "unverified still contains a FILL: placeholder"],
      [{ blockers: ["FILL: blocker"] }, "blockers still contains a FILL: placeholder"],
      [{ nextAction: "FILL: next action" }, "nextAction still contains a FILL: placeholder"],
      [{ sources: [{ ref: "FILL: source" }] }, "sources.ref still contains a FILL: placeholder"],
      [{ sources: [{ ref: "docs/PRODUCT.md", label: "FILL: label" }] }, "sources.label still contains a FILL: placeholder"],
      [{ repo: { ...repo, repository: "FILL: owner/repo" } }, "repo.repository still contains a FILL: placeholder"],
    ];
    for (const [overrides, error] of cases) {
      expect(parseHandoffProposal(proposal(overrides))).toEqual({ ok: false, error });
    }
    expect(parseHandoffProposal(proposal({ goal: "Replace FILL: markers in the template" })).ok).toBe(true);
    expect(parseHandoffProposal(proposal({ goal: "FILL: stored before the guard" }), { allowPlaceholders: true }).ok).toBe(true);
  });
});

const TREE_A = "a".repeat(40);
const TREE_B = "b".repeat(64);

function evidence(overrides: Partial<HandoffEvidence> = {}): HandoffEvidence {
  return { command: "npm test", exitCode: 0, tree: TREE_A, capturedBy: "agent", capturedAt: 1_700_000_000_000, ...overrides };
}

describe("the repository in a repo snapshot", () => {
  const read = (repository: string) => {
    const parsed = parseRepoSnapshot({ repository, branch: "main", commit: "abc123", dirty: false });
    return parsed.ok ? parsed.value.repository : parsed.error;
  };

  it("loses a login or a query, wherever the address puts it", () => {
    for (const [sent, kept] of [
      ["https://someone:pass-word@github.com/acme/checkout.git", "https://github.com/acme/checkout.git"],
      ["https://git@example.com:pass-word@github.com/acme/checkout", "https://github.com/acme/checkout"],
      ["pass-word@github.com/acme/checkout", "github.com/acme/checkout"],
      ["https://github.com/acme/checkout?access_token=pass-word", "https://github.com/acme/checkout"],
      ["origin https://someone:pass-word@github.com/acme/checkout (fetch)", "origin https://github.com/acme/checkout (fetch)"],
      ["ssh://someone:pass-word@git.example.test:22/acme/checkout", "ssh://git.example.test:22/acme/checkout"],
    ]) expect(read(sent)).toBe(kept);
  });

  it("is otherwise kept as sent", () => {
    for (const same of ["acme/checkout", "checkout", "https://github.com/acme/checkout.git", "git@github.com:acme/checkout.git", "ssh://git@github.com/acme/checkout", "git@github-work:acme/checkout"]) {
      expect(read(same)).toBe(same);
    }
  });
});

describe("handoff evidence", () => {
  it("is optional: a proposal without it stays valid and parses without the key", () => {
    const parsed = parseHandoffProposal(proposal());
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect("evidence" in parsed.value).toBe(false);
    expect(HANDOFF_PROPOSAL_JSON_SCHEMA.required).not.toContain("evidence");
    expect(HANDOFF_PROPOSAL_JSON_SCHEMA.properties.evidence.maxItems).toBe(8);
  });

  it("parses a full entry unchanged, in order, with 40 or 64 character trees", () => {
    const items = [evidence(), evidence({ command: "npm run lint -- --fix", exitCode: 1, tree: TREE_B, capturedAt: 2 })];
    const parsed = parseHandoffProposal(proposal({ evidence: items }));
    expect(parsed).toEqual({ ok: true, value: expect.objectContaining({ evidence: items }) });
    expect(parseHandoffProposal(proposal({ evidence: [] }))).toMatchObject({ ok: true, value: { evidence: [] } });
    const edge = [evidence({ exitCode: 255, command: "x".repeat(300) })];
    expect(parseHandoffProposal(proposal({ evidence: edge }))).toMatchObject({ ok: true });
  });

  it("rejects every field outside its range with a one-line error", () => {
    const cases: Array<[unknown, string]> = [
      [[{ ...evidence(), output: "ok" }], "evidence.output is not allowed"],
      [[evidence({ command: "   " })], "evidence.command is required"],
      [[evidence({ command: "x".repeat(301) })], "evidence.command is too long"],
      [[evidence({ command: "npm test\nrm -rf /" })], "evidence.command must be one line"],
      [[evidence({ exitCode: 256 })], "evidence.exitCode must be a whole number from 0 to 255"],
      [[evidence({ exitCode: -1 })], "evidence.exitCode must be a whole number from 0 to 255"],
      [[evidence({ exitCode: 1.5 })], "evidence.exitCode must be a whole number from 0 to 255"],
      [[{ ...evidence(), exitCode: "0" }], "evidence.exitCode must be a whole number from 0 to 255"],
      [[evidence({ tree: "A".repeat(40) })], "evidence.tree must be a 40 or 64 character lowercase hex hash"],
      [[evidence({ tree: "a".repeat(39) })], "evidence.tree must be a 40 or 64 character lowercase hex hash"],
      [[evidence({ tree: "a".repeat(41) })], "evidence.tree must be a 40 or 64 character lowercase hex hash"],
      [[{ ...evidence(), capturedBy: "model" }], "evidence.capturedBy must be agent or hook"],
      [[{ ...evidence(), capturedBy: undefined }], "evidence.capturedBy must be agent or hook"],
      [[evidence({ capturedAt: 0 })], "evidence.capturedAt must be a positive whole number of milliseconds"],
      [[evidence({ capturedAt: 1.5 })], "evidence.capturedAt must be a positive whole number of milliseconds"],
      [Array.from({ length: 9 }, (_, index) => evidence({ command: `check ${index}` })), "evidence has too many items"],
      ["npm test=0", "evidence must be an array"],
      [["npm test"], "evidence must be objects"],
    ];
    for (const [value, error] of cases) {
      expect(parseHandoffProposal({ ...proposal(), evidence: value })).toEqual({ ok: false, error });
    }
  });

  it("accepts capturedBy agent and hook in M3b while keeping the published MCP JSON schema agent-only", () => {
    const hooked = { ...evidence(), capturedBy: "hook" as const };
    expect(parseEvidence([evidence()])).toEqual({ ok: true, value: [evidence()] });
    expect(parseEvidence([hooked])).toEqual({ ok: true, value: [hooked] });
    expect(parseEvidence([evidence(), hooked])).toEqual({ ok: true, value: [evidence(), hooked] });
    expect(parseHandoffProposal({ ...proposal(), evidence: [hooked] })).toMatchObject({ ok: true, value: { evidence: [hooked] } });
    expect(parseHandoffProposal({ ...proposal(), evidence: [hooked] }, { allowPlaceholders: true }))
      .toMatchObject({ ok: true, value: { evidence: [hooked] } });
    // The published JSON schema still advertises only "agent" so direct tool-calling models are not offered "hook".
    expect(HANDOFF_PROPOSAL_JSON_SCHEMA.properties.evidence.items.properties.capturedBy.enum).toEqual(["agent"]);
  });

  it("refuses a secret in a command and a FILL: placeholder, but re-reads a stored placeholder", () => {
    const token = `ghp_${"Zk4".repeat(12)}`;
    expect(parseHandoffProposal(proposal({ evidence: [evidence({ command: `curl -H "Authorization: ${token}" api` })] })))
      .toMatchObject({ ok: false, error: expect.stringContaining("evidence[0].command looks like") });
    const filled = proposal({ evidence: [evidence({ command: "FILL: command" })] });
    expect(parseHandoffProposal(filled)).toEqual({ ok: false, error: "evidence.command still contains a FILL: placeholder" });
    expect(parseHandoffProposal(filled, { allowPlaceholders: true }).ok).toBe(true);
  });

  it("round-trips through a save command, a stored head, and a delivery unchanged", () => {
    const withEvidence = proposal({ evidence: [evidence(), evidence({ command: "npm run lint", exitCode: 2, capturedAt: 5 })] });
    const read = readHandoffCommand({ proposal: withEvidence, expectedBaseRevision: 0, idempotencyKey: "k1" });
    if (!read.ok || read.command?.type !== "save") throw new Error("expected a save command");
    expect(read.command.proposal.evidence).toEqual(withEvidence.evidence);
    expect(read.command.eventDefaults.body).toContain("Evidence (agent reports against the tree at the save; Hypher did not run them): npm test exited 0; npm run lint exited 2");

    const ledger = emptyLedger();
    const saved = save(ledger, "k1", 0, read.command.proposal);
    expect(saved.ok).toBe(true);
    const prepared = deliver(ledger, "project-hypher", "prepared");
    if (!prepared.ok) throw new Error("expected a prepared delivery");
    expect(prepared.proposal.evidence).toEqual(withEvidence.evidence);
    expect(parseHandoffProposal(JSON.parse(JSON.stringify(prepared.proposal)), { allowPlaceholders: true }))
      .toMatchObject({ ok: true, value: { evidence: withEvidence.evidence } });
  });

  it("changes the default idempotency key with the evidence, so a retry dedupes and a new check does not", () => {
    const a = proposal({ evidence: [evidence()] });
    const same = proposal({ evidence: [evidence()] });
    const other = proposal({ evidence: [evidence({ exitCode: 1 })] });
    expect(defaultIdempotencyKey(3, { proposal: a })).toBe(defaultIdempotencyKey(3, { proposal: same }));
    expect(defaultIdempotencyKey(3, { proposal: a })).not.toBe(defaultIdempotencyKey(3, { proposal: other }));
    expect(defaultIdempotencyKey(3, { proposal: a })).not.toBe(defaultIdempotencyKey(3, { proposal: proposal() }));
  });

  it("leaves the packet for a handoff without evidence as it was", () => {
    expect(renderHandoffPacket(proposal())).not.toContain("Evidence");
  });
});
