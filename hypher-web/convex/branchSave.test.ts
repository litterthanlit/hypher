import { describe, expect, it } from "vitest";
import { handlers, proposal, repoAt, world, type World } from "../shared/ledgerWorld";
import type { Id } from "./_generated/dataModel";
import { executeHumanItemAction, getForProject } from "./ledgerHuman";
import { lastAgentSave } from "./lib/handoffRows";
import { ledgerBriefFor } from "./lib/ledgerBrief";

const DAY = 86_400_000;
const NOW = 30 * DAY;
const OLD = NOW - 12 * DAY;
const RECENT = NOW - 60_000;

async function started(now = OLD) {
  const w = await world();
  await w.setMode("on");
  expect(await w.save(proposal(), { base: 0, key: "first", source: "codex", now })).toMatchObject({ ok: true, revision: 1 });
  return w;
}

async function record(w: World, branch: string, agent: string, now: number, ...ops: unknown[]) {
  const baseRevision = w.ledgerRow().revision;
  const answer = await w.append({ baseRevision, repo: repoAt(branch), ops }, { actor: { agent }, now });
  expect(answer).toMatchObject({ ok: true, revision: baseRevision + 1 });
}

const read = (w: World, branch: string) =>
  w.fake.run(handlers.read, { userId: "u1", projectId: w.projectId, query: { branch }, now: NOW });
async function brief(w: World, branch: string) {
  const result = await w.fake.run((ctx) => ledgerBriefFor(ctx, "u1", w.projectId as Id<"objects">, NOW, branch), {});
  if (!result || !("note" in result)) throw new Error("Missing ledger brief");
  return result.note;
}
const header = (note: string) => note.split("\n")[1];

const approve = (w: World, itemId: string) => w.fake.run((ctx) => executeHumanItemAction(ctx, {
  userId: "u1", projectId: w.projectId as Id<"objects">, action: "approve", itemId, client: "hypher-web", now: RECENT,
}), {});

describe("what the user approved elsewhere since the last save here", () => {
  const NEW = "(approved; pinned decision; new to this branch, from side)";
  const OLD_RULE = "(approved; pinned decision),";
  const notes = async (w: World) => [(await w.resume({ now: NOW })).ledgerNote, (await read(w, "main")).note, await brief(w, "main")];

  it.each([
    ["a v1 save", (w: World, base: number, nextAction: string) => w.save(proposal({ nextAction }), { base, key: nextAction, source: "cursor", now: RECENT })],
    ["record_ops", (w: World, baseRevision: number, nextAction: string) =>
      w.append({ baseRevision, repo: repoAt(), ops: [{ type: "seal", nextAction }] }, { actor: { agent: "cursor" }, now: RECENT })],
  ])("is marked as new until the writer of %s had read it", async (_, save) => {
    const w = await started();
    await record(w, "side", "claude-code", RECENT, { type: "decision.add", text: "Store lower case", reason: "Cheaper to match" });
    for (const note of await notes(w)) expect(note).not.toContain("new to this branch");
    expect(await approve(w, "d-2")).toMatchObject({ ok: true, revision: 3 });
    for (const note of await notes(w)) expect(note).toContain(`d-2: Store lower case ${NEW}`);
    expect(await save(w, 1, "Started before the approval")).toMatchObject({ ok: true, revision: 4 });
    for (const note of await notes(w)) expect(note).toContain(`d-2: Store lower case ${NEW}`);
    expect(await save(w, 4, "Read the approval")).toMatchObject({ ok: true, revision: 5 });
    for (const note of await notes(w)) expect(note).toContain(`d-2: Store lower case ${OLD_RULE}`);
  });

  it("is still marked after v1 saves that changed nothing, which do not say what their writer had read", async () => {
    const w = await started();
    await record(w, "side", "claude-code", RECENT, { type: "decision.add", text: "Store lower case", reason: "Cheaper to match" });
    await approve(w, "d-2");
    for (const revision of [4, 5]) {
      expect(await w.save(proposal(), { base: 1, key: `unchanged-${revision}`, source: "cursor", now: RECENT })).toMatchObject({ ok: true, revision });
      expect(w.fake.rows("handoffOps").some((op) => op.revision === revision)).toBe(false);
      for (const note of await notes(w)) expect(note).toContain(`d-2: Store lower case ${NEW}`);
    }
  });

  it("is still marked when the only save with a change here is from before the ledger was on", async () => {
    const w = await world();
    await w.setMode("shadow");
    expect(await w.save(proposal(), { base: 0, key: "first", source: "codex", now: OLD })).toMatchObject({ ok: true, revision: 1 });
    await w.drain();
    expect(await w.setMode("on")).toMatchObject({ ok: true });
    await record(w, "side", "claude-code", RECENT, { type: "decision.add", text: "Store lower case", reason: "Cheaper to match" });
    await approve(w, "d-2");
    expect(await w.save(proposal(), { base: 1, key: "unchanged", source: "cursor", now: RECENT })).toMatchObject({ ok: true, revision: 4 });
    expect(w.fake.rows("handoffOps").some((op) => op.revision === 4)).toBe(false);
    for (const note of await notes(w)) expect(note).toContain(`d-2: Store lower case ${NEW}`);
  });

  it("is not marked when a later save here is from before the ledger was on, because that one had read it", async () => {
    const w = await world();
    await w.setMode("shadow");
    const ref = await w.fake.seed("objects", {
      userId: "u1", projectId: w.projectId, kind: "note", createdAt: OLD, modifiedAt: OLD, content: "Store lower case", pinnedAsDecision: true,
    });
    const withApproval = {
      decisions: [...proposal().decisions, { decision: "Store lower case", reason: "Cheaper to match", status: "approved" as const, sourceRefs: [ref] }],
      sources: [...proposal().sources, { ref, kind: "capture" as const, sourceId: ref }],
    };
    const save = (base: number, sent: Parameters<typeof proposal>[0]) =>
      w.save(proposal(sent), { base, key: `save-${base + 1}`, source: "codex", now: RECENT });
    expect(await save(0, {})).toMatchObject({ ok: true, revision: 1 });
    expect(await save(1, { ...withApproval, repo: repoAt("side") })).toMatchObject({ ok: true, revision: 2 });
    expect(await save(2, withApproval)).toMatchObject({ ok: true, revision: 3 });
    await w.drain();
    expect(await w.setMode("on")).toMatchObject({ ok: true });
    expect(await save(3, withApproval)).toMatchObject({ ok: true, revision: 4 });
    expect(w.fake.rows("handoffOps").some((op) => op.revision === 4)).toBe(false);
    for (const note of await notes(w)) expect(note).toContain(`d-2: Store lower case ${OLD_RULE}`);
  });

  it("is still marked when another branch's call used the same key as the last save here", async () => {
    const w = await world();
    await w.setMode("shadow");
    expect(await w.save(proposal(), { base: 0, key: "same", source: "cursor", now: OLD })).toMatchObject({ ok: true, revision: 1 });
    await w.drain();
    expect(await w.setMode("on")).toMatchObject({ ok: true });
    await record(w, "side", "claude-code", RECENT, { type: "decision.add", text: "Store lower case", reason: "Cheaper to match" });
    await approve(w, "d-2");
    expect(await w.append({ baseRevision: 3, idempotencyKey: "same", repo: repoAt("side"), ops: [{ type: "seal", nextAction: "Migrate" }] }, { actor: { agent: "claude-code" }, now: RECENT })).toMatchObject({ ok: true, revision: 4 });
    for (const note of await notes(w)) expect(note).toContain(`d-2: Store lower case ${NEW}`);
  });
});

describe("the last agent save of the branch shown", () => {
  it.each([
    { type: "decision.add", text: "Prefer short names", reason: "Easier to read" },
    { type: "constraint.add", text: "No new dependencies" },
    { type: "task.upsert", text: "Totals fixed", status: "done" },
  ])("dates the header and the warning by $type even after another branch saves", async (op) => {
    const w = await started();
    await record(w, "main", "cursor", RECENT, op);
    await record(w, "side", "claude-code", NOW, { type: "seal", goal: "Side work", nextAction: "Test" });
    const resumed = await w.resume({ now: NOW });
    expect.soft(resumed).toMatchObject({ sourceAgent: "cursor", savedAt: RECENT, revision: 3 });
    for (const note of [resumed.ledgerNote, (await read(w, "main")).note, await brief(w, "main")]) {
      expect.soft(header(note)).toBe("Hypher handoff · from cursor · main · revision 3 · saved 60 s ago");
      expect.soft(note).not.toContain("Old note:");
    }
  });

  it("counts even an unchanged v1 snapshot once, across many later writes and a checkpoint rebuild", async () => {
    const w = await started();
    const view = (await w.resume({ now: RECENT - 1 })).proposal;
    const request = { base: 1, key: "unchanged", source: "cursor" };
    expect(await w.save(view, { ...request, now: RECENT })).toMatchObject({ ok: true, revision: 2 });
    expect(w.fake.rows("handoffOps").some((op) => op.revision === 2)).toBe(false);
    for (let i = 0; i < 22; i++) {
      await record(w, "side", "claude-code", RECENT + i, { type: "seal", nextAction: `Do ${i}` });
    }
    expect(await w.save(view, { ...request, now: NOW })).toMatchObject({ ok: true, revision: 2 });
    w.fake.edit(w.ledgerRow()._id, { foldVersion: 0 });
    const resumed = await w.resume({ now: NOW });
    expect(resumed).toMatchObject({ sourceAgent: "cursor", savedAt: RECENT, revision: 24 });
    expect(resumed.ledgerNote).not.toContain("Old note:");
  });

  it("keeps the original age under a human approval and a check, and only hides checkpoints a real save covers", async () => {
    const w = await started();
    await w.fake.seed("handoffCheckpoints", {
      ...repoAt(), userId: "u1", projectId: w.projectId, capturedAt: RECENT - 1, receivedAt: RECENT - 1,
      source: "cursor", treeHash: "a".repeat(40), event: "Stop", changedFiles: ["app.ts"],
    });
    expect(await approve(w, "d-1")).toMatchObject({ ok: true, revision: 2 });
    expect.soft(await w.resume({ now: NOW })).toMatchObject({ savedAt: OLD, sourceAgent: "codex" });
    await record(w, "main", "observer", RECENT + 1, { type: "evidence.record", command: "npm test", exitCode: 0, tree: "a".repeat(40), capturedAt: RECENT });
    const resumed = await w.resume({ now: NOW });
    expect.soft(resumed).toMatchObject({ savedAt: OLD, sourceAgent: "codex", checkpoint: { source: "cursor" } });
    expect.soft(header(resumed.ledgerNote)).toContain("from codex · main · revision 3 · saved 12 days ago");
    expect(resumed.ledgerNote).toContain("Old note:");
    await record(w, "main", "cursor", RECENT + 2, { type: "task.upsert", text: "Checked totals", status: "done" });
    const saved = await w.resume({ now: NOW });
    expect.soft(saved.checkpoint).toBeUndefined();
    expect.soft(saved.ledgerNote).not.toContain("Old note:");
  });

  it("does not use a sibling's author when the two times are equal", async () => {
    const w = await started(RECENT);
    await record(w, "side", "cursor", RECENT, { type: "seal", nextAction: "Check" });
    expect(header((await w.resume({ now: NOW })).ledgerNote)).toContain("from codex · main");
  });

  it("does not count an internal writer with no agent identity", async () => {
    const w = await started();
    expect(await w.append({
      baseRevision: 1, repo: repoAt(), ops: [{ type: "decision.add", text: "Prefer short names", reason: "Readability" }],
    }, { now: RECENT })).toMatchObject({ ok: true, revision: 2 });
    expect(await w.resume({ now: NOW })).toMatchObject({ sourceAgent: "codex", savedAt: OLD });
  });

  it.each([false, true])("keeps the last actual save through a pinned approval and a check (legacy rows: %s)", async (legacy) => {
    const w = await started();
    await record(w, "main", "cursor", OLD + 1, { type: "task.upsert", text: "Totals", status: "done" });
    const captureRef = await w.fake.seed("objects", {
      userId: "u1", projectId: w.projectId, kind: "note", createdAt: OLD, modifiedAt: OLD,
      content: proposal().decisions[0].decision, pinnedAsDecision: true,
    });
    await record(w, "main", "reviewer", RECENT, { type: "decision.approve", id: "d-1", captureRef });
    expect(w.state().items[0].status).toBe("approved");
    await record(w, "main", "observer", RECENT + 1, { type: "evidence.record", command: "npm test", exitCode: 0, tree: "a".repeat(40), capturedAt: RECENT });
    if (legacy) for (const row of w.handoffs()) w.fake.edit(row._id, { agentSave: undefined });
    expect(await w.resume({ now: NOW })).toMatchObject({ sourceAgent: "cursor", savedAt: OLD + 1 });
  });

  it("bounds old history without inventing a date or reviving a checkpoint covered by a possible save", async () => {
    const w = await started();
    await w.fake.seed("betaAccess", { userId: "u1", grantedAt: 1 });
    const pulseHandler = (getForProject as unknown as { _handler: typeof handlers.read })._handler;
    const pulse = () => w.fake.run((ctx) => pulseHandler({
      ...ctx, auth: { getUserIdentity: async () => ({ subject: "u1" }) },
    }, { projectId: w.projectId }), {});
    for (let i = 0; i < 20; i++) {
      await record(w, "main", "observer", RECENT + i, {
        type: "evidence.record", command: "npm test", exitCode: 0, tree: "a".repeat(40), capturedAt: RECENT + i,
      });
    }
    for (const row of w.handoffs()) w.fake.edit(row._id, { agentSave: undefined });
    const checkpoint = await w.fake.seed("handoffCheckpoints", {
      ...repoAt(), userId: "u1", projectId: w.projectId, capturedAt: OLD - 1, receivedAt: OLD - 1,
      source: "cursor", treeHash: "a".repeat(40), event: "Stop", changedFiles: ["app.ts"],
    });
    await w.fake.run((ctx) => lastAgentSave(ctx, "u1", w.projectId as Id<"objects">, "main", 21), {});
    expect(w.fake.lastRun.reads.handoffOps).toBe(20);
    const old = await w.resume({ now: NOW });
    expect.soft(old.checkpoint).toBeUndefined();
    expect(old.savedAt).toBeUndefined();
    expect(old.sourceAgent).toBeUndefined();
    expect(header(old.ledgerNote)).toBe("Hypher handoff · main · revision 21");
    expect(old.ledgerNote).not.toContain("Old note:");
    expect.soft((await pulse()).latestCheckpoint.unsealed).toBe(false);

    // The checkpoint predates all 20 checks, but is newer than every possible save.
    w.fake.edit(checkpoint, { capturedAt: OLD + 1, receivedAt: OLD + 1 });
    expect((await w.resume({ now: NOW })).checkpoint).toMatchObject({ capturedAt: OLD + 1 });
    expect((await pulse()).latestCheckpoint.unsealed).toBe(true);
  });

  it("checks a new branch's own checkpoint even while showing a borrowed goal", async () => {
    const w = await started(RECENT);
    await w.fake.seed("handoffCheckpoints", {
      ...repoAt("fresh"), userId: "u1", projectId: w.projectId, capturedAt: RECENT - 1, receivedAt: RECENT - 1,
      source: "cursor", treeHash: "a".repeat(40), event: "Stop", changedFiles: ["app.ts"],
    });
    const resume = () => w.resume({ currentRepo: repoAt("fresh"), now: NOW });
    expect(await resume()).toMatchObject({ sourceAgent: "codex", savedAt: RECENT, checkpoint: { source: "cursor" } });
    await record(w, "fresh", "cursor", RECENT + 1, { type: "constraint.add", text: "No new dependencies" });
    const saved = await resume();
    expect(saved).toMatchObject({ sourceAgent: "codex", savedAt: RECENT });
    expect(saved.checkpoint).toBeUndefined();
  });

  it("finds an existing v1 save after activation without labeling a check as the writer", async () => {
    const w = await world();
    await w.setMode("shadow");
    expect(await w.save(proposal(), { base: 0, source: "cursor", now: OLD })).toMatchObject({ ok: true });
    await w.drain();
    expect(await w.setMode("on")).toMatchObject({ ok: true });
    await record(w, "main", "observer", RECENT, { type: "evidence.record", command: "npm test", exitCode: 0, tree: "a".repeat(40), capturedAt: RECENT });
    expect(await w.resume({ now: NOW })).toMatchObject({ sourceAgent: "cursor", savedAt: OLD });
  });

  it("does not invent a save from a check-only branch with no agent save", async () => {
    const w = await started();
    await record(w, "check", "observer", RECENT, { type: "evidence.record", command: "npm test", exitCode: 0, tree: "a".repeat(40), capturedAt: RECENT });
    const note = await w.resume({ currentRepo: repoAt("check"), now: NOW });
    expect(note.proposal.repo.branch).toBe("check");
    expect.soft(note.savedAt).toBeUndefined();
    expect.soft(note.sourceAgent).toBeUndefined();
    expect.soft(header(note.ledgerNote)).toBe("Hypher handoff · check · revision 2");
    expect(note.ledgerNote).not.toContain("Old note:");
  });

  it("uses the time and author of a borrowed job when a new branch has no save", async () => {
    const w = await started();
    await record(w, "main", "cursor", RECENT, { type: "task.upsert", text: "Totals fixed", status: "done" });
    await record(w, "HEAD", "claude-code", NOW, { type: "seal", nextAction: "Try a detached build" });
    const fresh = await w.resume({ currentRepo: repoAt("fresh"), now: NOW });
    expect(fresh).toMatchObject({ savedAt: RECENT, sourceAgent: "cursor", proposal: { repo: { branch: "main" } } });
    expect(fresh.ledgerNote).toContain("Workstream: branch main");
    expect(fresh.ledgerNote).not.toContain("Old note:");
  });
});
