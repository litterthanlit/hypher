import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { activeItems } from "../shared/ledgerFold";
import { proposal, repo, repoAt, world, type World } from "../shared/ledgerWorld";
import * as ledgerSync from "../shared/ledgerSync";
import type { HandoffProposalV1 } from "../shared/structuredHandoff";

vi.mock("../shared/ledgerSync", async (original) => ({ ...(await original<typeof import("../shared/ledgerSync")>()) }));

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

const LEDGER_TABLES = ["projectLedger", "handoffOps", "ledgerItems", "workstreams", "ledgerDisputes", "ledgerCheckpoints", "ledgerShadowChecks"];
const ledgerRows = (w: World) => structuredClone(Object.fromEntries(LEDGER_TABLES.map((table) => [table, w.fake.rows(table)])));
const without = (rows: Record<string, unknown>[]) => rows.map(({ _id, _creationTime, checkedAt, ...rest }) => rest);
const shown = (answer: { ok: boolean; proposal?: HandoffProposalV1 }) => {
  if (!answer.ok || !answer.proposal) throw new Error("resume refused");
  return answer.proposal;
};

const pin = (w: World, content: string, extra: Record<string, unknown> = {}) => w.fake.seed("objects", {
  userId: "u1", kind: "note", createdAt: 2, modifiedAt: 2, content, projectId: w.projectId, pinnedAsDecision: true, ...extra,
});

/** Five saves made with the ledger off: a source added later, rules dropped by a full save, and another branch's job on top. */
async function savedWhileOff() {
  const w = await world();
  const capture = await pin(w, "Proof first");
  const report = { ref: "chat", kind: "agent_report" as const };
  const decision = { decision: "One small cleanup PR", reason: "User said so", sourceRefs: ["chat"] };
  const approved = { decision: "Proof first", reason: "Pinned by builder", status: "approved" as const, sourceRefs: ["pin"] };
  const sources = [report, { ref: "pin", kind: "capture" as const, sourceId: capture }];
  const saves: HandoffProposalV1[] = [
    proposal({ goal: "Clean up", constraints: ["Cleanup only", "Keep it private"], decisions: [decision], sources: [report] }),
    proposal({ goal: "Clean up", constraints: ["Cleanup only", "Keep it private"], decisions: [{ ...decision, sourceRefs: ["chat", "review"] }], sources: [report, { ref: "review", kind: "agent_report" }] }),
    proposal({ goal: "Build Hypher", constraints: ["Keep it private"], decisions: [decision], sources: [report] }),
    proposal({ goal: "Build Hypher", nextAction: "Prepare the comparison", constraints: ["Keep it private"], decisions: [decision, approved], sources }),
    proposal({ goal: "Fix invite codes", nextAction: "Review the invite PR", constraints: ["Keep it private", "No production access"], decisions: [decision, approved], sources, repo: repoAt("codex/invite") }),
  ];
  for (const [at, save] of saves.entries()) expect(await w.save(save, { base: at, key: `s-${at}` })).toMatchObject({ ok: true, revision: at + 1 });
  return { w, capture };
}

describe("turning the ledger on for a project that saved with it off", () => {
  it("gives each branch its own goal, brings back no dropped rule, and keeps what was approved", async () => {
    const { w } = await savedWhileOff();
    expect(await w.backfill()).toMatchObject({ ok: true, folded: 5, clean: 5, differs: 0 });
    expect(await w.setMode("on")).toMatchObject({ ok: true });
    const main = shown(await w.resume({ currentRepo: repo }));
    const other = shown(await w.resume({ currentRepo: repoAt("codex/invite") }));
    expect(main).toMatchObject({ goal: "Build Hypher", nextAction: "Prepare the comparison" });
    expect(other).toMatchObject({ goal: "Fix invite codes", nextAction: "Review the invite PR" });
    for (const view of [main, other]) {
      expect([...view.constraints].sort()).toEqual(["Keep it private", "No production access"]);
      expect(view.decisions.find((item) => item.decision === "Proof first")).toMatchObject({ status: "approved" });
    }
  });

  it("refuses while a decision a person pinned is in no save, and goes on once a save carries it", async () => {
    const { w, capture } = await savedWhileOff();
    const late = await pin(w, "Approval takes one yes", { pinAwaitingSave: true });
    await pin(w, "An archived idea", { pinAwaitingSave: true, captureStatus: "archived" });
    await w.setMode("shadow");
    await w.backfill();
    const refused = await w.setMode("on");
    expect(refused).toMatchObject({ ok: false, mode: "shadow" });
    expect(refused.reasons).toEqual([expect.stringContaining(`agents would stop seeing them as approved: ${late}.`)]);
    const view = shown(await w.resume());
    expect(view.decisions.map((item) => item.decision)).toContain("Approval takes one yes");
    expect(await w.save(view, { base: 5, key: "s-5" })).toMatchObject({ ok: true, revision: 6 });
    await w.drain();
    expect(await w.setMode("on")).toMatchObject({ ok: true });
    expect(activeItems(w.state(), "decision").filter((item) => item.status === "approved").map((item) => item.approvedVia).sort()).toEqual([capture, late].sort());
  });
});

describe("what the switch refuses", () => {
  it("counts a pin as held only by the approval it gave, not by a decision that cites it or once did", async () => {
    const w = await world();
    const cited = await pin(w, "Use Postgres", { pinnedAsDecision: false });
    const sources = [{ ref: "note", kind: "capture" as const, sourceId: cited }];
    expect(await w.save(proposal({ decisions: [{ decision: "Use Postgres", reason: "Agent read it", sourceRefs: ["note"] }], sources }), { base: 0, key: "c-0" })).toMatchObject({ ok: true });
    await w.backfill();
    const patch = (fields: Record<string, unknown>) => w.fake.run((ctx: any) => ctx.db.patch(cited, fields), {});
    await patch({ pinnedAsDecision: true, pinAwaitingSave: true });
    expect((await w.setMode("on")).reasons).toEqual([expect.stringContaining(cited)]);

    // A save states it as approved, a later one replaces it, and the person pins it again.
    const approved = { decision: "Use Postgres", reason: "Agent read it", status: "approved" as const, sourceRefs: ["note"] };
    expect(await w.save(proposal({ decisions: [approved], sources }), { base: 1, key: "c-1" })).toMatchObject({ ok: true });
    const newer = { ref: "newer", kind: "capture" as const, sourceId: await pin(w, "Use SQLite") };
    expect(await w.save(proposal({ decisions: [{ decision: "Use SQLite", reason: "Changed", status: "approved", supersedes: "Use Postgres", sourceRefs: ["newer"] }], sources: [newer] }), { base: 2, key: "c-2" })).toMatchObject({ ok: true });
    await w.backfill();
    expect(await w.setMode("on")).toMatchObject({ ok: true });
    await w.setMode("off");
    await patch({ pinAwaitingSave: true });
    expect((await w.setMode("on")).reasons).toEqual([expect.stringContaining(cited)]);
  });

  it("does not wait for a pin that no agent is shown", async () => {
    const { w } = await savedWhileOff();
    await pin(w, "   ", { pinAwaitingSave: true });
    await pin(w, `Use the key ghp_${"a1B2".repeat(9)}`, { pinAwaitingSave: true });
    await w.backfill();
    expect(await w.setMode("on")).toMatchObject({ ok: true });
  });

  it("names a dropped rule that an older fold kept, though every check is clean, and a rebuild clears it", async () => {
    const w = await world();
    await w.save(proposal({ constraints: ["Cleanup only", "Keep it private"] }), { base: 0, key: "r-0" });
    await w.save(proposal({ constraints: ["Keep it private"] }), { base: 1, key: "r-1" });
    await w.save(proposal({ constraints: ["Keep it private"], nextAction: "Ship it" }), { base: 2, key: "r-2" });
    const step = ledgerSync.stepV1Save;
    vi.spyOn(ledgerSync, "stepV1Row").mockImplementation((input) => step(input) as ReturnType<typeof ledgerSync.stepV1Row>);
    await w.backfill();
    vi.mocked(ledgerSync.stepV1Row).mockRestore();
    expect(await w.status()).toMatchObject({ clean: 3, differs: 0, failed: 0 });
    expect((await w.setMode("on")).reasons).toEqual([expect.stringMatching(/bring back constraints.*c-1\..*rebuildProject/)]);
    expect(await w.rebuild()).toMatchObject({ ok: true, clean: 3 });
    expect(await w.setMode("on")).toMatchObject({ ok: true });
  });

  it("lets a project go back to on when its ledger holds more constraints than a save shows", async () => {
    const w = await world();
    await w.save(proposal({ constraints: Array.from({ length: 8 }, (_, at) => `Rule ${at}`) }), { base: 0, key: "m-0" });
    await w.backfill();
    expect(await w.setMode("on")).toMatchObject({ ok: true });
    expect(await w.append({ baseRevision: 1, repo, ops: [{ type: "constraint.add", text: "Rule 8" }] })).toMatchObject({ ok: true });
    await w.setMode("off");
    expect(await w.setMode("on")).toMatchObject({ ok: true });
  });

  it("does not treat a history too large to check as proof a dropped rule belongs in the ledger", async () => {
    const w = await world();
    await w.save(proposal({ constraints: ["Cleanup only"] }), { base: 0, key: "s-0" });
    await w.save(proposal({ constraints: [] }), { base: 1, key: "s-1" });
    const step = ledgerSync.stepV1Save;
    vi.spyOn(ledgerSync, "stepV1Row").mockImplementation((input) => step(input) as ReturnType<typeof ledgerSync.stepV1Row>);
    await w.backfill();
    vi.mocked(ledgerSync.stepV1Row).mockRestore();
    // Keep the old fold, then carry the same snapshot beyond the rebuild limit.
    const { _id, _creationTime, ...row } = w.handoffs()[1];
    await w.fake.run(async (ctx: any) => {
      for (let revision = 3; revision <= 501; revision++) {
        await ctx.db.insert("handoffs", { ...row, revision, idempotencyKey: `s-${revision}` });
      }
    }, {});
    await w.backfill();
    await w.drain();
    expect(await w.status()).toMatchObject({ revision: 501, differs: 0, failed: 0 });
    expect(await w.setMode("on")).toMatchObject({ ok: false, error: expect.stringContaining("more than 500 saved handoffs") });
  });
});

describe("rebuildProject", () => {
  it("replaces a ledger that older code folded wrong with the one the saved handoffs give", async () => {
    const { w } = await savedWhileOff();
    await w.backfill();
    const right = ledgerRows(w);
    const handoffs = structuredClone(w.handoffs());
    // What the older fold left behind: a difference that the guard keeps finding.
    for (const row of w.fake.rows("ledgerShadowChecks").filter((check) => check.revision === 2)) {
      await w.fake.run((ctx: any) => ctx.db.patch(row._id, { result: "differs", diffCount: 1, diffs: ["sources differ"] }), {});
    }
    expect(await w.setMode("on")).toMatchObject({ ok: false });
    expect(await w.backfill()).toMatchObject({ code: "up-to-date" });
    expect(await w.rebuild()).toMatchObject({ ok: true, folded: 5, clean: 5, fromRevision: 0, toRevision: 5 });
    const rebuilt = ledgerRows(w);
    for (const table of LEDGER_TABLES.filter((name) => name !== "projectLedger")) expect(without(rebuilt[table] as any)).toEqual(without(right[table] as any));
    expect(w.handoffs()).toEqual(handoffs);
    expect(await w.setMode("on")).toMatchObject({ ok: true });
  });

  it.each([
    ["is in shadow", async (w: World) => { await w.setMode("shadow"); }, "Set the mode to off first"],
    ["is on", async (w: World) => { await w.setMode("on"); }, "Set the mode to off first"],
    ["holds a call an agent sent the ledger", async (w: World) => {
      await w.setMode("on");
      expect(await w.append({ baseRevision: 5, repo, ops: [{ type: "constraint.add", text: "Only in the ledger" }] })).toMatchObject({ ok: true });
      await w.setMode("off");
    }, "no saved handoff can give back"],
    ["has a handoff saved in mode on", async (w: World) => {
      await w.setMode("on");
      expect(await w.save(shown(await w.resume()), { base: 5, key: "on-1" })).toMatchObject({ ok: true, revision: 6 });
      await w.setMode("off");
    }, "written in mode on"],
    ["has lost a saved revision", async (w: World) => {
      await w.fake.run((ctx: any) => ctx.db.delete(w.handoffs()[1]._id), {});
    }, "revision 2"],
    ["has an unreadable saved snapshot", async (w: World) => {
      await w.fake.run((ctx: any) => ctx.db.patch(w.handoffs()[1]._id, { proposal: undefined }), {});
    }, "revision 2"],
    ["has a ledger call saved with a v1-shaped key", async (w: World) => {
      await w.setMode("on");
      expect(await w.append({ baseRevision: 5, idempotencyKey: "v1-6", repo, ops: [{ type: "constraint.add", text: "Ledger only" }] })).toMatchObject({ ok: true });
      await w.setMode("off");
    }, "no saved handoff can give back"],
  ])("refuses, and changes nothing, when the project %s", async (_name, arrange, why) => {
    const { w } = await savedWhileOff();
    await w.backfill();
    await arrange(w);
    const before = ledgerRows(w);
    const answer = await w.rebuild();
    expect(answer).toMatchObject({ ok: false });
    expect(answer.error).toContain(why);
    expect(ledgerRows(w)).toEqual(before);
  });
});
