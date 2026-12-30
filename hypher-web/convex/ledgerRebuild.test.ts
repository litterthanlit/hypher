import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { activeItems } from "../shared/ledgerFold";
import { proposal, repo, repoAt, world, type World } from "../shared/ledgerWorld";
import type { HandoffProposalV1 } from "../shared/structuredHandoff";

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
    expect(refused.reasons).toEqual([expect.stringContaining("1 pinned decision is in no saved handoff")]);
    const view = shown(await w.resume());
    expect(view.decisions.map((item) => item.decision)).toContain("Approval takes one yes");
    expect(await w.save(view, { base: 5, key: "s-5" })).toMatchObject({ ok: true, revision: 6 });
    await w.drain();
    expect(await w.setMode("on")).toMatchObject({ ok: true });
    expect(activeItems(w.state(), "decision").filter((item) => item.status === "approved").map((item) => item.approvedVia).sort()).toEqual([capture, late].sort());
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
