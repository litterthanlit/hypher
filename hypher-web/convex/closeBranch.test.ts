import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { handlers, proposal, repoAt, world, type World } from "../shared/ledgerWorld";
import { NO_GOAL_YET } from "../shared/ledgerV1";
import { describeVerdict } from "../shared/handoffNote";
import { UNOBSERVED_GIT_REF } from "../shared/structuredHandoff";
import { LedgerBriefView } from "../src/components/ProjectPulse";
import { buildMcpToolResult } from "../src/lib/mcpTools";
import { buildMcpContextForUser } from "./lib/mcpContext";
import { approveItem, closeBranch, getForProject, searchLedger, seedColdStart } from "./ledgerHuman";
import { latestForUser } from "./handoffCheckpoints";

const branch = "feat/finished";
const repo = repoAt(branch);
const old = proposal({
  repo, goal: "Retired launch", nextAction: "Retired follow-up", completed: ["Retired task"],
  blockers: ["Retired blocker"], constraints: ["Keep history"],
});

async function project() {
  const w = await world();
  await w.fake.seed("betaAccess", { userId: "u1", grantedAt: 1 });
  await w.fake.seed("betaAccess", { userId: "u2", grantedAt: 1 });
  await w.setMode("on");
  return w;
}

function web(w: World, fn: unknown, args = {}, user = "u1") {
  const run = (fn as { _handler: (ctx: any, args: any) => Promise<any> })._handler;
  return w.fake.run(ctx => run({ ...ctx, auth: { getUserIdentity: async () => ({ subject: user }) } }, { projectId: w.projectId, ...args }), {});
}

function close(w: World, expectedRevision: number, name = branch, user = "u1") {
  return web(w, closeBranch, { branch: name, expectedRevision }, user);
}

function read(w: World, query: object) {
  return w.fake.run(handlers.read, { userId: "u1", projectId: w.projectId, query, now: Date.now() });
}

async function hosted(w: World) {
  const data = await w.fake.run(ctx => buildMcpContextForUser(ctx as never, "u1", w.projectId), {});
  const context = { projects: data.projects, projectContexts: { [w.projectId]: data.projectContext } } as never;
  return (tool: string, branch?: string) => buildMcpToolResult(tool, { projectId: w.projectId, branch }, context);
}

describe("closing a finished branch", () => {
  it("only lets the owner close the named branch they saw, once", async () => {
    const w = await project();
    expect(await w.save(old, { base: 0 })).toMatchObject({ ok: true, revision: 1 });
    expect(await w.append({ repo, baseRevision: 1, ops: [{ type: "workstream.close" }] }, { actor: { agent: "human" } })).toMatchObject({ ok: false });
    expect(await close(w, 1, branch, "u2")).toMatchObject({ ok: false });
    expect(await close(w, 1, "unknown")).toMatchObject({ ok: false });
    expect(await close(w, 0)).toMatchObject({ ok: false });
    const before = await web(w, getForProject);
    const markup = renderToStaticMarkup(createElement(LedgerBriefView, {
      ledger: before, selectedBranch: branch, onSelectBranch() {}, busyId: null,
      onApprove() {}, onRetire() {}, onResolveDispute() {}, onCloseBranch() {},
    }));
    expect(markup).toContain("Close branch");
    expect(await close(w, 1)).toMatchObject({ ok: true, revision: 2 });
    expect(await close(w, 1)).toMatchObject({ ok: true, revision: 2 });
    expect(w.handoffs()).toHaveLength(2);
    expect(w.handoffs()[0].proposal.goal).toBe(old.goal);
    expect(w.state().workstreams[0]).toMatchObject({
      goals: [], nextActions: [], tasks: [], blockers: [],
      stale: { tasks: expect.arrayContaining([expect.objectContaining({ text: "Retired task" })]), blockers: [{ text: "Retired blocker", id: "b-1", seq: expect.any(Number) }] },
    });
    expect(await web(w, searchLedger, { query: "Retired" })).toEqual([]);
  });

  it("uses only open work for new branches, Pulse and hosted tools, while exact reads stay empty", async () => {
    const w = await project();
    await w.save(proposal(), { base: 0 });
    await w.save(old, { base: 1 });
    expect(await close(w, 2)).toMatchObject({ ok: true, revision: 3 });
    const fresh = await w.resume({ currentRepo: repoAt("fresh"), now: Date.now() });
    expect(fresh.proposal.goal).toBe(proposal().goal);
    expect(fresh.ledgerNote).not.toContain("Retired");
    expect(fresh.ledgerNote).not.toContain(branch);
    const exact = await w.resume({ currentRepo: repo });
    expect(exact.proposal.goal).toBe(NO_GOAL_YET);
    expect(exact.proposal.repo.commit).toBe(UNOBSERVED_GIT_REF);
    expect(exact.savedAt).toBeUndefined();
    const ledger = await read(w, { section: "all", branch });
    expect(ledger.branchClosed).toBe(true);
    expect(ledger.workstreams.list.map((row: any) => row.branch)).toEqual(["main"]);
    expect(ledger.note).not.toContain("Retired");
    expect((await read(w, { section: "workstreams", branch })).lastSave).toBeUndefined();
    const pulse = await web(w, getForProject);
    expect(pulse.workstreams.map((row: any) => row.branch)).toEqual(["main"]);
    expect(pulse.renderedBrief).toContain(proposal().goal);
    const call = await hosted(w);
    for (const [tool, value] of [["get_current_state", proposal().goal], ["get_next_move", proposal().nextAction]]) {
      const result = call(tool);
      expect(JSON.stringify(result)).toContain(value);
      expect(JSON.stringify(call(tool, branch))).not.toContain("Retired");
    }
    // The closed branch is still known after another branch writes past its close receipt.
    await w.append({ repo: repoAt(), baseRevision: 3, ops: [{ type: "seal", nextAction: "Another job" }] });
    const later = await hosted(w);
    expect(later("get_current_state", branch).structuredContent.currentState).toBe(NO_GOAL_YET);
    expect(later("get_next_move", branch).structuredContent.nextMove).not.toBe("Another job");
  });

  it("preserves decisions and rules without inventing a baseline or date when all branches are closed, even after replay", async () => {
    const w = await project();
    await w.save(old, { base: 0 });
    expect(await close(w, 1)).toMatchObject({ ok: true });
    for (const replay of [false, true]) {
      if (replay) w.fake.edit(w.ledgerRow()._id, { foldVersion: 0 });
      const fresh = await w.resume({ currentRepo: repoAt("unknown") });
      expect(fresh.proposal).toMatchObject({
        goal: NO_GOAL_YET, constraints: old.constraints, repo: { branch: UNOBSERVED_GIT_REF, commit: UNOBSERVED_GIT_REF },
      });
      expect(fresh.savedAt).toBeUndefined();
      expect(fresh.sourceAgent).toBeUndefined();
      expect(fresh.ledgerNote).toContain("Keep guest checkout");
      expect(fresh.ledgerNote).not.toContain("Retired");
      expect(fresh.ledgerNote).not.toContain("before the first handoff");
      expect(fresh.warning).not.toContain("before the first handoff");
      expect(describeVerdict({ kind: "no-baseline", stop: false })).not.toContain("before the first handoff");
      expect(fresh.ledgerNote).not.toContain("ask the user what to do next");
      expect((await read(w, { section: "all" })).counts.workstreams).toBe(0);
    }
  });

  it("prevents installed CLIs from carrying a goal on a branch switch", async () => {
    const w = await project();
    await w.save(proposal(), { base: 0 });
    await w.save(old, { base: 1 });
    await close(w, 2);
    // Older CLIs check only the first row's name. Missing means a new branch that inherits the previous goal.
    const lookup = await read(w, { section: "workstreams", branch, limit: 1 });
    expect(lookup.workstreams.list[0]).toMatchObject({ branch, closed: true, goals: [], nextActions: [] });
    expect(lookup.lastSave).toBeUndefined();
    expect((await read(w, { section: "workstreams" })).workstreams.total).toBe(1);
  });

  it("does not fall back to the initial web goal or reopen a finished branch on a new web goal", async () => {
    const w = await project();
    expect(await web(w, seedColdStart, { goal: "Retired seed", nextAction: "Retired plan" })).toMatchObject({ ok: true });
    await w.append({ repo, baseRevision: 1, ops: [{ type: "seal", goal: old.goal, nextAction: old.nextAction }] });
    expect(await close(w, 2)).toMatchObject({ ok: true });
    expect(w.handoffs()[0].proposal.goal).toBe("Retired seed");
    const fresh = await w.resume({ currentRepo: repoAt("new") });
    expect.soft(fresh.proposal.goal).toBe(NO_GOAL_YET);
    expect.soft(fresh.ledgerNote).not.toContain("Retired");
    expect.soft((await web(w, getForProject)).workstreams).toEqual([]);
    expect.soft(JSON.stringify((await hosted(w))("get_synthesis_input"))).not.toContain("Retired");
    expect(await web(w, seedColdStart, { goal: "Fresh goal" })).toMatchObject({ ok: true });
    expect((await w.resume({ currentRepo: repoAt("new") })).proposal).toMatchObject({
      goal: "Fresh goal", repo: { branch: UNOBSERVED_GIT_REF, commit: UNOBSERVED_GIT_REF },
    });
    expect((await w.resume({ currentRepo: repo })).proposal.goal).toBe(NO_GOAL_YET);
  });

  it("keeps late checkpoints and a later approval from reviving a job", async () => {
    const w = await project();
    await w.save(old, { base: 0 });
    await close(w, 1);
    const scope = { userId: "u1", projectId: w.projectId, branch };
    const now = Date.now();
    await w.fake.seed("handoffCheckpoints", {
      ...scope, ...repo, capturedAt: now, receivedAt: now, source: "cursor", event: "Stop",
      treeHash: "a".repeat(40), changedFiles: ["retired.ts"],
    });
    expect(await web(w, approveItem, { itemId: "d-1" })).toMatchObject({ ok: true, revision: 3 });
    const resume = await w.resume({ currentRepo: repo });
    expect(resume.checkpoint).toBeUndefined();
    expect(resume.proposal.decisions[0].status).toBe("approved");
    expect(resume.ledgerNote).not.toContain("Retired");
    expect((await web(w, getForProject)).latestCheckpoint).toBeNull();
    expect(await w.fake.run((latestForUser as any)._handler, scope)).toBeNull();
  });

  it("keeps old work out of hosted context and synthesis input after closure", async () => {
    const w = await project();
    await w.save(old, { base: 0, title: old.goal, body: old.nextAction });
    await close(w, 1);
    const call = await hosted(w);
    for (const tool of ["get_project_context", "get_current_state", "get_next_move", "prepare_handoff", "get_synthesis_input"]) {
      const result = call(tool);
      expect.soft(JSON.stringify(result), tool).not.toContain("Retired");
      if (tool === "prepare_handoff") expect.soft(result.structuredContent.repoSnapshot).toMatchObject({ commit: UNOBSERVED_GIT_REF });
    }
  });

  it("rejects late and implicit saves, honors retries and allows an explicit new goal after resume", async () => {
    const w = await project();
    await w.save(old, { base: 0, key: "first" });
    expect(await close(w, 1)).toMatchObject({ ok: true });
    expect(await w.save(old, { base: 0, key: "first" })).toMatchObject({ ok: true, revision: 1 });
    const stale = { repo, baseRevision: 1, ops: [{ type: "seal", goal: old.goal, nextAction: old.nextAction }] };
    for (const target of [repo, repoAt("unknown")]) {
      expect(await w.save({ ...old, repo: target }, { base: 1 })).toMatchObject({ ok: false, code: "stale-revision" });
      expect(await w.append({ ...stale, repo: target })).toMatchObject({ ok: false, code: "stale-revision" });
    }
    const empty = await w.resume({ currentRepo: repo });
    expect(await w.save({ ...empty.proposal, nextAction: "Try again" }, { base: 2 })).toMatchObject({ ok: false });
    expect(await w.append({ repo, baseRevision: 2, ops: [{ type: "seal", nextAction: "Try again" }] })).toMatchObject({ ok: false });
    expect(await w.append({ repo, baseRevision: 2, ops: [{ type: "seal", goal: "New work", nextAction: "New task" }] })).toMatchObject({ ok: true, revision: 3 });
    expect(await w.append(stale)).toMatchObject({ ok: false, code: "stale-revision" });
    const reopened = await w.resume({ currentRepo: repo });
    expect(reopened.proposal.goal).toBe("New work");
    expect(reopened.ledgerNote).not.toContain("Retired");
  });
});
