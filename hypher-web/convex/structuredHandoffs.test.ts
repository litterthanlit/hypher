import { describe, expect, it } from "vitest";
import { acknowledgeForUser, commitForUser, deliverForUser } from "./structuredHandoffs";
import { readForUser } from "./ledgerApi";
import { latestRepoForProject } from "./lib/captureLedgerBridge";
import { buildMcpContextForUser } from "./lib/mcpContext";
import { world } from "../shared/ledgerWorld";
import { buildMcpToolResult } from "../src/lib/mcpTools";
import { parseHandoffProposal, parseRepoSnapshot, type HandoffProposalV1 } from "../shared/structuredHandoff";
import { handoffProposalValidator, structuredHandoffWireValidator } from "./lib/structuredHandoffValidators";

type TestHandler = (ctx: any, args: any) => Promise<any>;
const commit = (commitForUser as unknown as { _handler: TestHandler })._handler;
const deliver = (deliverForUser as unknown as { _handler: TestHandler })._handler;
const acknowledge = (acknowledgeForUser as unknown as { _handler: TestHandler })._handler;

function fakeDb() {
  const rows = new Map<string, Record<string, any>>();
  const counts: Record<string, number> = {};
  rows.set("p1", { _id: "p1", userId: "u1", kind: "project", name: "Hypher", githubRepo: "litterthanlit/hypher" });
  return {
    rows,
    get: async (id: string) => rows.get(id) ?? null,
    insert: async (table: string, data: Record<string, unknown>) => {
      counts[table] = (counts[table] ?? 0) + 1;
      const id = `${table}-${counts[table]}`;
      rows.set(id, { _id: id, ...data });
      return id;
    },
    patch: async (id: string, data: Record<string, unknown>) => {
      rows.set(id, { ...rows.get(id), ...data });
    },
    query: (table: string) => {
      const filters: Record<string, unknown> = {};
      let index = "";
      let direction = "asc";
      const query = {
        withIndex(name: string, build: (q: { eq: (field: string, value: unknown) => unknown }) => unknown) {
          index = name;
          const builder = { eq(field: string, value: unknown) { filters[field] = value; return builder; } };
          build(builder);
          return query;
        },
        order(value: string) { direction = value; return query; },
        async collect() {
          return [...rows.values()].filter((row) => row._id.startsWith(`${table}-`)
            && Object.entries(filters).every(([key, value]) => row[key] === value));
        },
        async first() {
          const found = [...rows.values()].filter((row) => row._id.startsWith(`${table}-`)
            && Object.entries(filters).every(([key, value]) => row[key] === value));
          if (index.includes("revision")) found.sort((a, b) => (a.revision ?? -1) - (b.revision ?? -1));
          if (direction === "desc") found.reverse();
          return found[0] ?? null;
        },
      };
      return query;
    },
  };
}

const repo = { repository: "litterthanlit/hypher", branch: "main", commit: "abc123", dirty: false };
function proposal(overrides: Partial<HandoffProposalV1> = {}): HandoffProposalV1 {
  return {
    schemaVersion: 1,
    goal: "Continue the checkout work",
    constraints: [],
    decisions: [{ decision: "Keep guest checkout", reason: "User said so" }],
    completed: [],
    unverified: ["Tests not run"],
    blockers: [],
    nextAction: "Finish checkout",
    sources: [{ ref: "agent session", kind: "agent_report" }],
    repo,
    ...overrides,
  };
}

function saveArgs(next = proposal()) {
  return { userId: "u1", projectId: "p1", expectedBaseRevision: 0, idempotencyKey: "session-1",
    proposal: next, source: "codex", title: "Checkout handoff", body: "Agent reported checkout state",
    repo: "litterthanlit/hypher", now: 100 };
}

describe("Convex structured handoff mutation handlers", () => {
  it("returns the original result for an identical retry and rejects key reuse with different content", async () => {
    const db = fakeDb();
    const first = await commit({ db } as any, saveArgs() as any);
    expect(first).toMatchObject({ ok: true, code: "saved", revision: 1 });
    const retry = await commit({ db } as any, saveArgs() as any);
    expect(retry).toMatchObject({ ok: true, code: "already-saved", revision: 1, eventId: first.eventId });
    expect([...db.rows.values()].filter((row) => row._id.startsWith("handoffs-"))).toHaveLength(1);
    expect([...db.rows.values()].filter((row) => row._id.startsWith("agentEvents-"))).toHaveLength(1);
    const changed = await commit({ db } as any, saveArgs(proposal({ goal: "Different" })) as any);
    expect(changed).toMatchObject({ ok: false, code: "duplicate" });
  });

  it("rejects wrong repositories and foreign or unapproved source claims", async () => {
    const db = fakeDb();
    expect(await commit({ db } as any, saveArgs(proposal({ repo: { ...repo, repository: "someone/else" } })) as any))
      .toMatchObject({ ok: false, code: "wrong-project" });
    db.rows.set("other-note", { _id: "other-note", userId: "u1", kind: "note", projectId: "p2",
      pinnedAsDecision: true, captureType: "decision" });
    const linked = proposal({
      sources: [{ ref: "source-1", kind: "capture", sourceId: "other-note" }],
      decisions: [{ decision: "Ship", reason: "Approved", status: "approved", sourceRefs: ["source-1"] }],
    });
    expect(await commit({ db } as any, saveArgs(linked) as any))
      .toMatchObject({ ok: false, code: "invalid", error: expect.stringContaining("unavailable") });
    db.rows.set("other-note", { ...db.rows.get("other-note"), projectId: "p1", pinnedAsDecision: false });
    expect(await commit({ db } as any, saveArgs(linked) as any))
      .toMatchObject({ ok: false, code: "invalid", error: expect.stringContaining("Approved decision requires") });
  });

  it("stores owner/repo, never the address it was given, with separate notes off and on", async () => {
    const address = "https://someone:not-a-known-shape@github.com/litterthanlit/hypher.git";
    for (const mode of ["off", "on"] as const) {
      const w = await world();
      if (mode === "on") expect(await w.setMode("on")).toMatchObject({ ok: true });
      expect(await w.save(proposal(), { base: 0, key: "k-1", repo: address }), mode).toMatchObject({ ok: true, code: "saved" });
      expect(w.fake.rows("agentEvents"), mode).toMatchObject([{ repo: "litterthanlit/hypher" }]);
      // The saved handoff also keeps the request it came from, to recognize a retry.
      expect(JSON.stringify(w.handoffs()), mode).not.toContain("not-a-known-shape");
      expect(await w.save(proposal(), { base: 0, key: "k-1" }), mode).toMatchObject({ ok: true, code: "already-saved" });
    }
  });

  it("stores no login from the repository in a proposal or a ledger call", async () => {
    const address = "https://someone:not-a-known-shape@github.com/litterthanlit/hypher";
    const w = await world();
    expect(await w.setMode("on")).toMatchObject({ ok: true });
    const parsed = parseHandoffProposal(proposal({ repo: { ...repo, repository: address } }));
    if (!parsed.ok) throw new Error(parsed.error);
    expect(await w.save(parsed.value, { base: 0 })).toMatchObject({ ok: true, code: "saved" });
    expect(await w.append({ baseRevision: 1, repo: { ...repo, repository: address }, ops: [{ type: "decision.add", text: "Ship it", reason: "Agreed" }] })).toMatchObject({ ok: true });
    for (const table of ["handoffs", "agentEvents", "handoffOps", "projectLedger"]) {
      expect(w.fake.rows(table).length, table).toBeGreaterThan(0);
      expect(JSON.stringify(w.fake.rows(table)), table).not.toContain("not-a-known-shape");
    }
  });

  it("resumes a handoff saved with a login in its address, without a false warning or another copy", async () => {
    const address = "https://someone:not-a-known-shape@github.com/litterthanlit/hypher";
    for (const mode of ["off", "shadow", "on"] as const) {
      const w = await world();
      if (mode !== "off") expect(await w.setMode(mode)).toMatchObject({ ok: true });
      expect(await w.save(proposal(), { base: 0 }), mode).toMatchObject({ ok: true, code: "saved" });
      await w.drain();
      // What the server stored before it dropped logins.
      const snapshot = /(\\*"repository\\*":\\*")litterthanlit\/hypher/g;
      for (const [table, rows] of Object.entries(w.fake.dump())) {
        if (table === "objects") continue;
        for (const row of rows) await w.fake.db.patch(row._id, JSON.parse(JSON.stringify(row).replace(snapshot, `$1${address}`)));
      }
      expect(JSON.stringify(w.handoffs()), mode).toContain("not-a-known-shape");
      const data = await w.fake.run((ctx) => buildMcpContextForUser(ctx as never, "u1", w.projectId), {});
      const context = { projects: data.projects, projectContexts: { [w.projectId]: data.projectContext } } as never;
      const prepared = buildMcpToolResult("prepare_handoff", { projectId: w.projectId, currentRepo: { ...repo, repository: address } }, context);
      expect(prepared.structuredContent, mode).toMatchObject({ repoMatch: true });
      const project = { githubRepo: "litterthanlit/hypher" };
      const shown = [data, prepared, await w.fake.run((ctx) => latestRepoForProject(ctx as never, "u1", w.projectId as never, project), {})];
      if (mode === "on") {
        const read = await w.fake.run((readForUser as unknown as { _handler: TestHandler })._handler, { userId: "u1", projectId: w.projectId, query: {}, now: 2_000 });
        expect(read).toMatchObject({ ok: true });
        shown.push(read);
      }
      expect(JSON.stringify(shown), mode).not.toContain("not-a-known-shape");
      const current = parseRepoSnapshot({ ...repo, repository: address });
      if (!current.ok) throw new Error(current.error);
      const resumed = await w.resume({ currentRepo: current.value });
      expect(resumed, mode).toMatchObject({ ok: true, repoMatch: true });
      expect(JSON.stringify(resumed), mode).not.toContain("not-a-known-shape");
      expect(JSON.stringify(w.fake.rows("handoffDeliveries")), mode).not.toContain("not-a-known-shape");
      expect(await w.save(proposal({ nextAction: "Ship checkout" }), { base: 1 }), mode).toMatchObject({ ok: true, code: "saved", revision: 2 });
      expect(JSON.stringify(w.handoffs().at(-1)), mode).not.toContain("not-a-known-shape");
      await w.drain();
      expect(w.checks().filter((check) => check.result !== "clean"), mode).toEqual([]);
    }
  });

  it("refuses a save whose own title or body holds a secret, and stores nothing", async () => {
    const secret = `hya_${"a1b2c3d4".repeat(4)}`;
    for (const extra of [{ title: `Deploy with ${secret}` }, { body: `The token is ${secret}` }]) {
      const db = fakeDb();
      const result = await commit({ db } as any, { ...saveArgs(proposal()), ...extra } as any);
      expect(result).toMatchObject({ ok: false, status: 400, code: "invalid" });
      expect(result.error).toMatch(/looks like a Hypher token/);
      expect(result.error).not.toContain(secret);
      expect([...db.rows.keys()].some((id) => id.startsWith("handoffs-") || id.startsWith("agentEvents-"))).toBe(false);
    }
  });

  it("records preparation and only acknowledges the matching revision and destination", async () => {
    const db = fakeDb();
    await commit({ db } as any, saveArgs() as any);
    const prepared = await deliver({ db } as any, { userId: "u1", projectId: "p1",
      destinationProjectId: "p1", destination: "claude-code", currentRepo: repo, result: "prepared", now: 101 } as any);
    expect(prepared).toMatchObject({ ok: true, code: "prepared", revision: 1 });
    expect(db.rows.get(prepared.receiptId!)).toMatchObject({ result: "prepared" });
    expect(await acknowledge({ db } as any, { userId: "u1", projectId: "p1",
      receiptId: prepared.receiptId, revision: 2, destination: "claude-code", now: 102 } as any))
      .toMatchObject({ ok: false });
    expect(await acknowledge({ db } as any, { userId: "u1", projectId: "p1",
      receiptId: prepared.receiptId, revision: 1, destination: "claude-code", now: 102 } as any))
      .toMatchObject({ ok: true, code: "acknowledged" });
    expect(db.rows.get(prepared.receiptId!)).toMatchObject({ result: "acknowledged", acknowledgedAt: 102 });
  });

  it("carries an explicitly superseded reported decision to the return agent", async () => {
    const db = fakeDb();
    expect(await commit({ db } as any, saveArgs() as any)).toMatchObject({ ok: true, revision: 1 });
    const changed = proposal({
      decisions: [{ decision: "Require accounts", reason: "Claude changed the plan", status: "reported",
        sourceRefs: ["claude-session"], supersedes: "Keep guest checkout" }],
      sources: [{ ref: "claude-session", kind: "agent_report" }],
      unverified: ["Account flow remains unimplemented"],
    });
    expect(await commit({ db } as any, { ...saveArgs(changed), expectedBaseRevision: 1,
      idempotencyKey: "session-2", source: "claude-code", now: 102 } as any))
      .toMatchObject({ ok: true, revision: 2 });
    const resumed = await deliver({ db } as any, { userId: "u1", projectId: "p1",
      destinationProjectId: "p1", destination: "codex", currentRepo: repo, result: "prepared", now: 103 } as any);
    expect(resumed).toMatchObject({ ok: true, revision: 2,
      proposal: { decisions: [{ decision: "Require accounts", status: "reported", supersedes: "Keep guest checkout" }],
        unverified: ["Account flow remains unimplemented"] } });
  });
});

describe("handoff evidence in storage", () => {
  const evidence = [
    { command: "npm test", exitCode: 1, tree: "a".repeat(40), capturedBy: "agent" as const, capturedAt: 90 },
    { command: "npm run lint", exitCode: 0, tree: "a".repeat(64), capturedBy: "agent" as const, capturedAt: 91 },
  ];

  it("stores evidence with the handoff and returns it unchanged on resume, and a retry dedupes", async () => {
    const db = fakeDb();
    const args = saveArgs(proposal({ evidence }));
    const first = await commit({ db } as any, args as any);
    expect(first).toMatchObject({ ok: true, code: "saved", revision: 1 });
    expect(await commit({ db } as any, args as any)).toMatchObject({ ok: true, code: "already-saved", revision: 1 });
    expect(db.rows.get(first.handoffId)).toMatchObject({ proposal: { evidence } });
    const resumed = await deliver({ db } as any, { userId: "u1", projectId: "p1", destinationProjectId: "p1",
      destination: "claude-code", currentRepo: repo, result: "prepared", now: 101 } as any);
    expect(resumed.proposal.evidence).toEqual(evidence);
    // The same key with different evidence is a changed body, not a retry.
    const changed = proposal({ evidence: [{ ...evidence[0], exitCode: 0 }] });
    expect(await commit({ db } as any, saveArgs(changed) as any)).toMatchObject({ ok: false, code: "duplicate" });
  });

  it("declares evidence in the Convex validator that guards storage and every wire result", () => {
    // Convex rejects a field its validator does not list, so a missing entry here would refuse every save with evidence.
    const field = (handoffProposalValidator as any).fields.evidence;
    expect(field.isOptional).toBe("optional");
    expect(field.kind).toBe("array");
    expect(Object.keys(field.element.fields).sort()).toEqual(["capturedAt", "capturedBy", "command", "exitCode", "tree"]);
    expect(Object.keys(field.element.fields).every((key) => field.element.fields[key].isOptional === "required")).toBe(true);
    expect(field.element.fields.capturedBy.kind).toBe("union");
    expect(field.element.fields.capturedBy.members.map((member: any) => member.value).sort()).toEqual(["agent", "hook"]);
    expect((structuredHandoffWireValidator as any).fields.proposal.fields.evidence.isOptional).toBe("optional");
  });

  it("refuses a legacy non-allowlisted hook on new saves while allowing explicit agent reports", async () => {
    const db = fakeDb();
    const item = { ...evidence[0], command: "custom-check", capturedBy: "hook" as const };
    await db.insert("handoffCheckpoints", { userId: "u1", projectId: "p1", branch: repo.branch, evidence: [item] });
    const args = { ...saveArgs(proposal({ evidence: [item] })), allowHookEvidence: true };
    expect(await commit({ db }, args)).toMatchObject({ ok: false, code: "invalid" });
    const report = proposal({ evidence: [{ ...item, capturedBy: "agent" }] });
    expect(await commit({ db }, saveArgs(report))).toMatchObject({ ok: true, revision: 1 });
  });

  it("downgrades unverified capturedBy hook to agent and preserves hook only when backed by a stored hook checkpoint", async () => {
    const db = fakeDb();
    const bad = proposal({ evidence: [{ ...evidence[0], capturedBy: "model" as any }] });
    expect(await commit({ db } as any, saveArgs(bad) as any))
      .toMatchObject({ ok: false, code: "invalid", error: "evidence.capturedBy must be agent or hook" });
    expect([...db.rows.keys()].filter((id) => id.startsWith("handoffs-"))).toEqual([]);

    // Hosted MCP / unverified caller claiming capturedBy "hook" without a matching checkpoint is downgraded to "agent".
    const spoofed = proposal({ evidence: [{ ...evidence[0], capturedBy: "hook" as const }] });
    expect(await commit({ db } as any, saveArgs(spoofed) as any)).toMatchObject({ ok: true, revision: 1 });
    const resumed1 = await deliver({ db } as any, { userId: "u1", projectId: "p1", destinationProjectId: "p1",
      destination: "codex", currentRepo: repo, result: "prepared", now: 101 } as any);
    expect(resumed1.proposal.evidence).toEqual([{ ...evidence[0], capturedBy: "agent" }]);

    // Once the CLI hook path recorded the exact (command, exitCode, tree) on handoffCheckpoints, allowHookEvidence preserves "hook".
    const cpId = await db.insert("handoffCheckpoints", {
      userId: "u1",
      projectId: "p1",
      repository: repo.repository,
      branch: repo.branch,
      commit: repo.commit,
      treeHash: evidence[0].tree,
      dirty: true,
      changedFiles: [],
      source: "claude-code",
      event: "PostToolUseFailure",
      capturedAt: 95,
      receivedAt: 96,
      evidence: [{ ...evidence[0], capturedBy: "hook" }],
    });
    const hooked = proposal({ evidence: [{ ...evidence[0], capturedBy: "hook" as const }] });
    expect(await commit({ db } as any, { ...saveArgs(hooked), expectedBaseRevision: 1, idempotencyKey: "k-hook-verified", allowHookEvidence: true } as any))
      .toMatchObject({ ok: true, revision: 2 });
    const resumed2 = await deliver({ db } as any, { userId: "u1", projectId: "p1", destinationProjectId: "p1",
      destination: "codex", currentRepo: repo, result: "prepared", now: 102 } as any);
    expect(resumed2.proposal.evidence).toEqual([{ ...evidence[0], capturedBy: "hook" }]);

    // All 8 hook checks on a checkpoint (including checks 4–8) stay verified as "hook".
    const eightChecks = Array.from({ length: 8 }, (_, index) => ({
      command: `npm run check-${index + 1}`,
      exitCode: index === 7 ? 1 : 0,
      tree: evidence[0].tree,
      capturedBy: "hook" as const,
      capturedAt: 90 + index,
    }));
    await db.patch(cpId, {
      event: "Stop",
      capturedAt: 99,
      receivedAt: 100,
      evidence: eightChecks,
    });
    const hookedEight = proposal({ evidence: eightChecks });
    expect(await commit({ db } as any, { ...saveArgs(hookedEight), expectedBaseRevision: 2, idempotencyKey: "k-hook-eight", allowHookEvidence: true } as any))
      .toMatchObject({ ok: true, revision: 3 });
    const resumed3 = await deliver({ db } as any, { userId: "u1", projectId: "p1", destinationProjectId: "p1",
      destination: "codex", currentRepo: repo, result: "prepared", now: 103 } as any);
    expect(resumed3.proposal.evidence).toEqual(eightChecks);
  });

  it("refuses an invalid entry and still stores a handoff saved before evidence existed", async () => {
    const db = fakeDb();
    const bad = proposal({ evidence: [{ ...evidence[0], tree: "not-a-tree" }] });
    expect(await commit({ db } as any, saveArgs(bad) as any))
      .toMatchObject({ ok: false, code: "invalid", error: expect.stringContaining("evidence.tree") });
    expect(await commit({ db } as any, saveArgs() as any)).toMatchObject({ ok: true, revision: 1 });
    const resumed = await deliver({ db } as any, { userId: "u1", projectId: "p1", destinationProjectId: "p1",
      destination: "codex", currentRepo: repo, result: "prepared", now: 101 } as any);
    expect("evidence" in resumed.proposal).toBe(false);
  });
});

describe("zero-argument structured saves", () => {
  function zeroArgs(next = proposal(), source = "claude-code") {
    const { expectedBaseRevision: _base, idempotencyKey: _key, ...rest } = saveArgs(next);
    return { ...rest, source };
  }

  it("bases a save on the revision this agent was handed, and a retry dedupes", async () => {
    const db = fakeDb();
    expect(await commit({ db } as any, zeroArgs(proposal(), "codex") as any)).toMatchObject({ ok: true, revision: 1 });
    await deliver({ db } as any, { userId: "u1", projectId: "p1", destinationProjectId: "p1", destination: "claude-code",
      currentRepo: repo, result: "prepared", now: 101 } as any);
    const next = proposal({ nextAction: "Ship it" });
    const saved = await commit({ db } as any, zeroArgs(next) as any);
    expect(saved).toMatchObject({ ok: true, code: "saved", revision: 2 });
    expect(await commit({ db } as any, zeroArgs(next) as any)).toMatchObject({ ok: true, code: "already-saved", revision: 2 });
  });

  it("rejects a save based on an older handoff than the newest, instead of overwriting it", async () => {
    const db = fakeDb();
    await commit({ db } as any, zeroArgs(proposal(), "codex") as any);
    await deliver({ db } as any, { userId: "u1", projectId: "p1", destinationProjectId: "p1", destination: "claude-code",
      currentRepo: repo, result: "prepared", now: 101 } as any);
    // Codex saves again after Claude Code resumed revision 1.
    await deliver({ db } as any, { userId: "u1", projectId: "p1", destinationProjectId: "p1", destination: "codex",
      currentRepo: repo, result: "prepared", now: 102 } as any);
    expect(await commit({ db } as any, zeroArgs(proposal({ nextAction: "Codex move" }), "codex") as any)).toMatchObject({ ok: true, revision: 2 });
    expect(await commit({ db } as any, zeroArgs(proposal({ nextAction: "Claude move" })) as any))
      .toMatchObject({ ok: false, code: "stale-revision" });
  });

  it("asks an agent that never resumed to resume first once a handoff exists", async () => {
    const db = fakeDb();
    await commit({ db } as any, zeroArgs(proposal(), "codex") as any);
    expect(await commit({ db } as any, zeroArgs(proposal({ nextAction: "Blind save" }), "cursor") as any))
      .toMatchObject({ ok: false, code: "stale-revision", error: expect.stringContaining("Resume first") });
  });

  it("bases a named save on a resume made without a name", async () => {
    const db = fakeDb();
    await commit({ db } as any, zeroArgs(proposal(), "codex") as any);
    // An MCP agent resumed with currentRepo alone: the receipt is for "agent".
    await deliver({ db } as any, { userId: "u1", projectId: "p1", destinationProjectId: "p1", destination: "agent",
      currentRepo: repo, result: "prepared", now: 101 } as any);
    expect(await commit({ db } as any, zeroArgs(proposal({ nextAction: "Named save" }), "claude-code") as any))
      .toMatchObject({ ok: true, code: "saved", revision: 2 });
  });

  it("still rejects a named save when the unnamed resume is older than the newest handoff", async () => {
    const db = fakeDb();
    await commit({ db } as any, zeroArgs(proposal(), "codex") as any);
    await deliver({ db } as any, { userId: "u1", projectId: "p1", destinationProjectId: "p1", destination: "agent",
      currentRepo: repo, result: "prepared", now: 101 } as any);
    await deliver({ db } as any, { userId: "u1", projectId: "p1", destinationProjectId: "p1", destination: "codex",
      currentRepo: repo, result: "prepared", now: 102 } as any);
    expect(await commit({ db } as any, zeroArgs(proposal({ nextAction: "Codex move" }), "codex") as any)).toMatchObject({ ok: true, revision: 2 });
    expect(await commit({ db } as any, zeroArgs(proposal({ nextAction: "Late save" }), "claude-code") as any))
      .toMatchObject({ ok: false, code: "stale-revision" });
  });

  it("prefers the agent's own receipt over a newer unnamed one", async () => {
    const db = fakeDb();
    await commit({ db } as any, zeroArgs(proposal(), "codex") as any);
    await deliver({ db } as any, { userId: "u1", projectId: "p1", destinationProjectId: "p1", destination: "claude-code",
      currentRepo: repo, result: "prepared", now: 101 } as any);
    await deliver({ db } as any, { userId: "u1", projectId: "p1", destinationProjectId: "p1", destination: "codex",
      currentRepo: repo, result: "prepared", now: 102 } as any);
    expect(await commit({ db } as any, zeroArgs(proposal({ nextAction: "Codex move" }), "codex") as any)).toMatchObject({ ok: true, revision: 2 });
    // Someone else resumed revision 2 without a name. Claude Code only ever read revision 1.
    await deliver({ db } as any, { userId: "u1", projectId: "p1", destinationProjectId: "p1", destination: "agent",
      currentRepo: repo, result: "prepared", now: 104 } as any);
    expect(await commit({ db } as any, zeroArgs(proposal({ nextAction: "Claude move" }), "claude-code") as any))
      .toMatchObject({ ok: false, code: "stale-revision" });
  });

  it("does not mistake a change back to earlier content for a duplicate", async () => {
    const db = fakeDb();
    const a = proposal({ nextAction: "A" });
    await commit({ db } as any, zeroArgs(a, "codex") as any);
    await deliver({ db } as any, { userId: "u1", projectId: "p1", destinationProjectId: "p1", destination: "codex",
      currentRepo: repo, result: "prepared", now: 101 } as any);
    expect(await commit({ db } as any, zeroArgs(proposal({ nextAction: "B" }), "codex") as any)).toMatchObject({ revision: 2 });
    await deliver({ db } as any, { userId: "u1", projectId: "p1", destinationProjectId: "p1", destination: "codex",
      currentRepo: repo, result: "prepared", now: 103 } as any);
    expect(await commit({ db } as any, zeroArgs(a, "codex") as any)).toMatchObject({ ok: true, code: "saved", revision: 3 });
  });

  it("returns when and by whom the handoff was saved on resume", async () => {
    const db = fakeDb();
    await commit({ db } as any, zeroArgs(proposal(), "codex") as any);
    expect(await deliver({ db } as any, { userId: "u1", projectId: "p1", destinationProjectId: "p1", destination: "claude-code",
      currentRepo: repo, result: "prepared", now: 101 } as any)).toMatchObject({ savedAt: 100, sourceAgent: "codex" });
  });
});

describe("a stored head this code cannot read", () => {
  const resumeArgs = { userId: "u1", projectId: "p1", destinationProjectId: "p1", destination: "claude-code",
    currentRepo: repo, result: "prepared", now: 101 };

  /** A structured revision as the table would hold it, with whatever proposal the test wants. */
  function withStoredHead(db: ReturnType<typeof fakeDb>, stored: unknown, extra: Record<string, unknown> = {}) {
    db.rows.set("handoffs-9", { _id: "handoffs-9", userId: "u1", projectId: "p1", generatedAt: 50, revision: 3,
      idempotencyKey: "stored-3", sourceAgent: "codex", proposal: stored, ...extra });
  }

  function writes(db: ReturnType<typeof fakeDb>) {
    return [...db.rows.keys()].filter((id) => /^(handoffs|agentEvents|handoffDeliveries)-/.test(id)).sort();
  }

  it("answers 'unreadable head' on resume, not 'no handoff', and records no receipt", async () => {
    const db = fakeDb();
    withStoredHead(db, { schemaVersion: 1, goal: 42 });
    const answer = await deliver({ db } as any, resumeArgs as any);
    expect(answer).toMatchObject({ ok: false, status: 409, code: "unreadable-head", headRevision: 3 });
    expect(answer.error).toContain("Unreadable head: the stored handoff (revision 3) cannot be read");
    expect(answer.error).not.toContain("No structured handoff");
    expect(answer.receiptId).toBeUndefined();
    expect(writes(db)).toEqual(["handoffs-9"]);
  });

  it("refuses to save over it, and writes nothing: no revision 1 on top of revision 3", async () => {
    const db = fakeDb();
    withStoredHead(db, "garbage");
    const answer = await commit({ db } as any, { ...saveArgs(), expectedBaseRevision: 0, idempotencyKey: "fresh" } as any);
    expect(answer).toMatchObject({ ok: false, status: 409, code: "unreadable-head", headRevision: 3 });
    expect(answer.error).toContain("Nothing was saved");
    expect(writes(db)).toEqual(["handoffs-9"]);
    // A row that claims to be a revision but lost its proposal is the same: unreadable, never "no handoff".
    const lost = fakeDb();
    withStoredHead(lost, undefined);
    expect(await commit({ db: lost } as any, saveArgs() as any)).toMatchObject({ ok: false, code: "unreadable-head" });
    expect(await deliver({ db: lost } as any, resumeArgs as any)).toMatchObject({ ok: false, code: "unreadable-head" });
    expect(writes(lost)).toEqual(["handoffs-9"]);
  });

  it("reads a head the strict parser would refuse for its size, and a plain 'no handoff' stays that", async () => {
    const db = fakeDb();
    const long = proposal({
      goal: "g".repeat(700),
      decisions: Array.from({ length: 9 }, (_, index) => ({ decision: `Decision ${index + 1}`, reason: "Because" })),
    });
    withStoredHead(db, long);
    const answer = await deliver({ db } as any, resumeArgs as any);
    expect(answer).toMatchObject({ ok: true, code: "prepared", revision: 3, sourceAgent: "codex" });
    expect(answer.proposal.decisions).toHaveLength(9);
    // A row from before revisions is not a structured revision: nothing stored, as before.
    const legacy = fakeDb();
    legacy.rows.set("handoffs-1", { _id: "handoffs-1", userId: "u1", projectId: "p1", generatedAt: 5, packetContent: "old" });
    expect(await deliver({ db: legacy } as any, resumeArgs as any)).toMatchObject({ ok: false, code: "no-handoff" });
    expect(await deliver({ db: fakeDb() } as any, resumeArgs as any)).toMatchObject({ ok: false, code: "no-handoff" });
    expect(await commit({ db: legacy } as any, saveArgs() as any)).toMatchObject({ ok: true, code: "saved", revision: 1 });
  });
});
