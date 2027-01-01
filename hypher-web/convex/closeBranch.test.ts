import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { handlers, proposal, repoAt, world, type World } from "../shared/ledgerWorld";
import { NO_GOAL_YET } from "../shared/ledgerV1";
import { describeVerdict } from "../shared/handoffNote";
import { UNOBSERVED_GIT_REF } from "../shared/structuredHandoff";
import { compileHeuristicMemory, snapshotForGeneratedUpsert } from "../shared/projectMemoryGenerate";
import { LedgerBriefView } from "../src/components/ProjectPulse";
import { buildMcpToolResult } from "../src/lib/mcpTools";
import { buildMcpContextForUser } from "./lib/mcpContext";
import { approveItem, closeBranch, getForProject, searchLedger, seedColdStart } from "./ledgerHuman";
import { latestForUser } from "./handoffCheckpoints";
import { put } from "./objects";
import { applyReceipt, generationInputForUser, updateManual, upsertGeneratedForUser } from "./projectMemories";
import { persistAgentCompiledMemoryForUser } from "./projectMemoryMcp";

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

function internal(w: World, fn: unknown, args = {}) {
  const run = (fn as { _handler: (ctx: any, args: any) => Promise<any> })._handler;
  return w.fake.run(run, { userId: "u1", projectId: w.projectId, ...args });
}

function note(w: World, content: string) {
  const now = Date.now() + 1000;
  return web(w, put, { kind: "note", content, createdAt: now, modifiedAt: now });
}

async function seeded() {
  const w = await project();
  await web(w, seedColdStart, { goal: "Retired seed", nextAction: "Retired plan", constraint: "Keep it local" });
  expect(await w.save(old, { base: 1, title: old.goal, body: old.nextAction })).toMatchObject({ ok: true, revision: 2 });
  return w;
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

  it("keeps closed work out of both synthesis paths after an unrelated capture", async () => {
    const w = await seeded();
    expect(await close(w, 2)).toMatchObject({ ok: true });
    await note(w, "Unrelated design note");
    for (const input of [(await hosted(w))("get_synthesis_input"), await internal(w, generationInputForUser)]) {
      const body = JSON.stringify(input);
      expect.soft(body).not.toContain("Retired");
      expect.soft(body).toContain("Unrelated design note");
      expect.soft(body).toContain("Keep it local");
    }
    expect(w.fake.rows("agentEvents").some(event => event.title === old.goal)).toBe(true);
    expect(w.handoffs()[0].proposal.goal).toBe("Retired seed");
  });

  it("rejects a late receipt and generation started before the close but accepts a new receipt", async () => {
    const w = await seeded();
    const before = await internal(w, generationInputForUser);
    const event = before.events.find((event: any) => event.title === old.goal);
    expect(event).toBeDefined();
    await close(w, 2);
    const now = Date.now() + 1000;
    const receipt = { eventId: event.id, title: event.title, body: event.body, source: event.source, kind: event.kind, now };
    expect.soft(await internal(w, applyReceipt, receipt)).toEqual({ applied: false });
    const snapshot = snapshotForGeneratedUpsert(w.projectId, before.memory, now);
    expect.soft(await internal(w, upsertGeneratedForUser, { snapshot, generatedAt: now, model: "heuristic" })).toBe(false);
    const title = "Fresh update";
    await w.save(proposal(), { base: 3, title, now });
    const fresh = w.fake.rows("agentEvents").find(event => event.title === title)!;
    expect(await internal(w, applyReceipt, { ...receipt, eventId: fresh._id, title, body: fresh.body })).toEqual({ applied: true });
    const after = await internal(w, generationInputForUser);
    expect(JSON.stringify(after)).not.toContain("Retired");
    expect(JSON.stringify(after.memory)).toContain(title);
    expect(await internal(w, upsertGeneratedForUser, {
      snapshot: snapshotForGeneratedUpsert(w.projectId, after.memory, now), generatedAt: now,
      model: "heuristic", lastCloseRevision: after.lastCloseRevision,
    })).toBe(true);
  });

  it("keeps an independent seed and continuing work when another branch closes", async () => {
    const w = await project();
    await web(w, seedColdStart, { goal: "Independent goal", nextAction: "Independent plan" });
    await w.save(proposal(), { base: 1, title: "Continuing work" });
    await w.save(old, { base: 2, title: old.goal });
    await close(w, 3);
    for (const input of [(await hosted(w))("get_synthesis_input"), await internal(w, generationInputForUser)]) {
      const body = JSON.stringify(input);
      expect.soft(body).toContain("Independent goal");
      expect.soft(body).toContain("Continuing work");
      expect.soft(body).not.toContain("Retired");
    }
  });

  it("removes derived copies of old receipts but keeps new work on the same branch", async () => {
    const w = await seeded();
    const saved = w.fake.rows("agentEvents").find(event => event.title === old.goal)!;
    const receipt = {
      eventId: saved._id, title: saved.title, body: saved.body, kind: saved.kind, source: saved.source, now: saved.createdAt,
    };
    expect(await internal(w, applyReceipt, receipt)).toEqual({ applied: true });
    await close(w, 2);
    const now = Date.now() + 1000;
    expect(await w.save(proposal({ repo }), { base: 3, title: "Continuing work", now })).toMatchObject({ ok: true });
    expect.soft(await internal(w, applyReceipt, { ...receipt, now })).toEqual({ applied: false });
    for (const input of [(await hosted(w))("get_synthesis_input"), await internal(w, generationInputForUser)]) {
      const body = JSON.stringify(input);
      expect.soft(body).toContain("Continuing work");
      expect.soft(body).not.toContain("Retired");
    }
  });

  it("does not accept an agent compilation read before the close but submitted afterwards", async () => {
    const w = await seeded();
    const before = (await hosted(w))("get_synthesis_input").structuredContent;
    await close(w, 2);
    await note(w, "The project is a checkout service.");
    const after = (await hosted(w))("get_synthesis_input").structuredContent;
    const write = (compiled: object) => persistAgentCompiledMemoryForUser({
      runQuery: async (_fn, args) => args.projectId ? internal(w, generationInputForUser) : [{ id: w.projectId }],
      runMutation: async (_fn, args) => internal(w, upsertGeneratedForUser, args),
    }, { userId: "u1", projectId: w.projectId, compiledJson: JSON.stringify(compiled) });
    const stale = {
      summary: "Retired launch in progress.", currentGoal: old.goal, currentDirection: old.nextAction,
      recentChanges: [], openQuestions: [], blockers: old.blockers,
      nextActions: [{ title: old.nextAction, rationale: "Finishes the retired work." }],
    };
    expect(before.lastCloseRevision).toBeUndefined();
    expect.soft(await write(stale)).toMatchObject({ ok: false, status: 409 });
    expect.soft(JSON.stringify((await hosted(w))("get_synthesis_input"))).not.toContain("Retired");
    expect.soft(after.lastCloseRevision).toBe(3);
    expect.soft(after.prompt).toContain('"lastCloseRevision": 3');
    expect(await write({
      lastCloseRevision: after.lastCloseRevision, summary: "A checkout service.", currentDirection: "Support guest checkout.",
      recentChanges: [], openQuestions: [], nextActions: [{ title: "Check totals", rationale: "Verify rounding." }],
    })).toMatchObject({ ok: true });
    expect(JSON.stringify(await internal(w, generationInputForUser))).toContain("A checkout service.");
  });

  it("keeps approved and manual sources, retiring only work from the finished job", async () => {
    const w = await project();
    expect(await w.save(proposal(), { base: 0, title: "Continuing work" })).toMatchObject({ ok: true });
    expect(await w.save(old, { base: 1, title: old.goal })).toMatchObject({ ok: true });
    expect(await web(w, seedColdStart, { decision: "Use local data", constraint: "Keep it local" })).toMatchObject({ ok: true });
    const [active, retired] = w.fake.rows("agentEvents");
    await internal(w, applyReceipt, {
      eventId: retired._id, title: retired.title, body: retired.body, kind: retired.kind, source: retired.source, now: retired.createdAt,
    });
    const memory = w.fake.rows("projectMemories")[0];
    const action = { ...memory.nextActions[0], id: "owner-next", title: "Owner action", status: "accepted" };
    w.fake.edit(memory._id, { nextActions: [...memory.nextActions, action] });
    const source = { sourceType: "handoff", createdAt: 1002, sourceId: retired._id };
    await web(w, updateManual, {
      updatedAt: 1003, summary: "Independent checkout identity", currentGoal: "Owner project goal",
      openQuestions: ["Owner question"], activeTasks: ["Owner task"], blockers: ["Owner blocker"],
      acceptedCrystallizedSuggestions: [
        ...memory.acceptedCrystallizedSuggestions,
        { ...source, kind: "current_task", text: "Retired focus" },
        { ...source, kind: "open_action", sourceType: "returned_agent_output", sourceId: w.handoffs()[1]._id, text: "Retired action" },
        { ...source, kind: "current_task", sourceId: active._id, text: "Other active task" },
        { ...source, kind: "decision", text: "Keep shared decision" },
        { ...source, kind: "constraint", text: "Keep shared rule" },
      ],
    });
    await close(w, 3);
    for (const input of [(await hosted(w))("get_synthesis_input"), await internal(w, generationInputForUser)]) {
      const body = JSON.stringify(input);
      expect.soft(body).not.toContain("Retired");
      for (const kept of ["Independent checkout identity", "Owner project goal", "Owner question", "Owner task",
        "Owner blocker", "Owner action", "Other active task", "Keep shared decision", "Keep shared rule", "Use local data"]) {
        expect.soft(body).toContain(kept);
      }
    }
    expect(w.fake.rows("projectMemories")[0].acceptedCrystallizedSuggestions).toHaveLength(6);
    expect(w.fake.rows("objects").some(row => row.pinnedAsDecision && row.content === "Use local data")).toBe(true);
    expect((await w.resume({ currentRepo: repoAt() })).proposal.decisions).toContainEqual(
      expect.objectContaining({ decision: "Use local data", status: "approved" }),
    );
    await note(w, "Unrelated design note");
    const rebuilt = (await hosted(w))("get_synthesis_input");
    expect(JSON.stringify(rebuilt)).not.toContain("Retired");
    expect(JSON.stringify(rebuilt)).toContain("Other active task");
  });

  it.each(["capture", "receipt"])("keeps owner edits through a later %s and a branch close", async kind => {
    const w = await seeded();
    const owner = {
      summary: "Independent checkout identity.", currentGoal: "Build the shared cart.",
      activeTasks: ["Write the shared help text."], blockers: ["Waiting for a package."],
      openQuestions: ["Does the owner need the export?"],
    };
    await web(w, updateManual, { updatedAt: Date.now(), ...owner });
    if (kind === "capture") {
      await note(w, "Unrelated design note");
    } else {
      const event = w.fake.rows("agentEvents").find(event => event.title === old.goal)!;
      expect(await internal(w, applyReceipt, {
        eventId: event._id, title: event.title, body: event.body, kind: event.kind, source: event.source,
        suggestedActions: event.suggestedActions, now: Date.now(),
      })).toEqual({ applied: true });
    }
    const expected = {
      ...(kind === "capture" ? { summary: owner.summary } : {}),
      currentGoal: owner.currentGoal, activeTasks: expect.arrayContaining(owner.activeTasks),
      blockers: owner.blockers, openQuestions: owner.openQuestions,
    };
    const before = w.fake.rows("projectMemories")[0];
    expect(before.model).toBe(kind === "capture" ? "generate+dump" : "generate+receipt");
    expect(before).toMatchObject(expected);
    expect(await close(w, 2)).toMatchObject({ ok: true });
    expect(w.fake.rows("projectMemories")[0]).toMatchObject(expected);
    for (const input of [(await hosted(w))("get_synthesis_input"), await internal(w, generationInputForUser)]) {
      expect.soft(JSON.stringify(input)).not.toContain("Retired");
      expect.soft(JSON.stringify(input)).toContain(owner.currentGoal);
    }
  });

  it.each(["blocker", "next action"])("shows the owner's new %s after the last branch closes", async kind => {
    const w = await seeded();
    await close(w, 2);
    const text = "Waiting on a reply";
    if (kind === "blocker") await note(w, "Blocker: " + text);
    else await web(w, seedColdStart, { nextAction: text });
    const fresh = await w.resume({ currentRepo: repoAt("new") });
    expect.soft(fresh.ledgerNote).toContain(text);
    expect.soft(fresh.ledgerNote).not.toContain("Retired");
    expect.soft((await web(w, getForProject)).workstreams.map((ws: any) => ws.branch)).toEqual([UNOBSERVED_GIT_REF]);
    expect((await w.resume({ currentRepo: repo })).proposal.goal).toBe(NO_GOAL_YET);
  });

  it("retires generated receipt fields alongside preserved owner text", async () => {
    const w = await project();
    await w.save(old, { base: 0, title: "Retired receipt", body: "Current goal: Retired focus. Direction: Retired delivery." });
    const [event] = w.fake.rows("agentEvents");
    await internal(w, applyReceipt, {
      eventId: event._id, title: event.title, body: event.body, kind: event.kind, source: event.source,
      suggestedActions: event.suggestedActions, now: Date.now(),
    });
    await web(w, updateManual, { updatedAt: Date.now(), openQuestions: ["Preserve this question?"] });
    expect(await close(w, 1)).toMatchObject({ ok: true });
    const after = JSON.stringify(await internal(w, generationInputForUser));
    expect(after).toContain("Preserve this question?");
    expect(after).not.toContain("Retired");
  });

  it.each(["goal", "nextAction"])("retires a clipped seed %s without deleting independent user entries", async field => {
    const w = await project();
    await web(w, seedColdStart, { [field]: "Retired seed ".repeat(30) });
    await w.save(old, { base: 1 });
    await note(w, "Unrelated design note");
    await web(w, updateManual, { updatedAt: Date.now(), openQuestions: ["Preserve this question?"] });
    expect(await close(w, 2)).toMatchObject({ ok: true });
    const after = JSON.stringify(await internal(w, generationInputForUser));
    expect(after).toContain("Preserve this question?");
    expect(after).not.toContain("Retired");
  });

  it("does not mistake an owner summary that starts with the seed for a generated copy", async () => {
    const w = await seeded();
    const summary = "Goal: Retired seedling research continues across projects.";
    await web(w, updateManual, { updatedAt: Date.now(), summary });
    await close(w, 2);
    expect(w.fake.rows("projectMemories")[0].summary).toBe(summary);
  });

  it("keeps the same goal and action supported by an open branch and its initial seed", async () => {
    const w = await project();
    const { goal, nextAction } = proposal();
    await web(w, seedColdStart, { goal, nextAction });
    await w.save(proposal(), { base: 1 });
    await w.save(proposal({ repo }), { base: 2 });
    await web(w, updateManual, {
      updatedAt: Date.now(), summary: goal, activeTasks: [nextAction],
      acceptedCrystallizedSuggestions: [{ kind: "open_action", sourceType: "capture", text: nextAction, createdAt: 1 }],
    });
    expect(await close(w, 3)).toMatchObject({ ok: true });
    const memory = w.fake.rows("projectMemories")[0];
    expect(memory).toMatchObject({ coldStartSeed: { goal, nextAction }, currentGoal: goal, summary: goal, activeTasks: [nextAction] });
    expect((await internal(w, generationInputForUser)).memory.acceptedCrystallizedSuggestions).toHaveLength(1);
  });

  it.each([true, undefined])("removes scheduled receipt copies with agentSave %s", async marker => {
    const w = await project();
    await w.save(old, { base: 0, title: "Retired receipt", body: "Current goal: Retired focus. Direction: Retired delivery." });
    w.fake.edit(w.handoffs()[0]._id, { agentSave: marker });
    const input = await internal(w, generationInputForUser);
    const now = Date.now();
    const generated = compileHeuristicMemory({ projectName: input.project.name, items: [], events: input.events, now });
    await internal(w, upsertGeneratedForUser, {
      snapshot: snapshotForGeneratedUpsert(w.projectId, generated, now), generatedAt: now, model: "heuristic",
    });
    expect(await close(w, 1)).toMatchObject({ ok: true });
    expect(JSON.stringify(await internal(w, generationInputForUser))).not.toContain("Retired");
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
