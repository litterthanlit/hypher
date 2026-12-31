/**
 * M2 slice 4b, through the real handlers on the in-memory Convex (shared/ledgerFakeConvex.ts): a project
 * whose ledger mode is `on` saves through the ledger, resumes from it, and refuses what the ledger cannot
 * take. Section F rows 7, 8, 10, 11, and 13 (the part that changes meaning in mode `on`), the mode's
 * guards, and the unit-level shape of the M2 proof: two v1 writers on two branches.
 *
 * Modes `off` and `shadow` are proved unchanged in ledgerModeParity.test.ts, against a recording made
 * before this slice.
 *
 * `Cli` plays an installed CLI: it resumes, keeps the view it was served, and for every seal sends that
 * view with its changes, based on the revision it holds, and keeps what it sent (it does not read again
 * after a save).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseHandoffProposal as parseHandoffProposalOf016 } from "../../packages/hypher-cli/test/fixtures/cli-0.1.6/structuredHandoff.mjs";
import { parseHandoffProposal as parseHandoffProposalOfCli, parseHandoffProposalLenient as parseLenientOfCli } from "../../packages/hypher-cli/vendor/structuredHandoff.mjs";
import { activeItems, findItem, foldLedger, workstreamOf } from "../shared/ledgerFold";
import { LEDGER_MAX_LOG_ENTRIES, opRow } from "../shared/ledgerStore";
import { NO_GOAL_YET, V1_WINDOW_MAX } from "../shared/ledgerV1";
import { parseHandoffProposal, parseHandoffProposalLenient, type HandoffProposalV1 } from "../shared/structuredHandoff";
import { handlers, proposal, repo, repoAt, world, type World } from "../shared/ledgerWorld";

const decisionAdd = (text: string, reason = "Because it was agreed.") => ({ type: "decision.add", text, reason });
const call = (ops: unknown[], extra: Record<string, unknown> = {}) => ({ baseRevision: 0, repo, ops, ...extra });

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

/** A project that saved once in shadow, was caught up and clean, and was then switched to `on`. */
async function onProject(first: HandoffProposalV1 = proposal({ constraints: ["No new payment provider"] })) {
  const w = await world();
  await w.setMode("shadow");
  expect(await w.save(first, { source: "codex", base: 0, key: "k-1" })).toMatchObject({ ok: true, revision: 1 });
  await w.drain();
  const switched = await w.setMode("on");
  if (!switched.ok) throw new Error(switched.error);
  return w;
}

let keys = 0;

class Cli {
  base: number | null = null;
  view: HandoffProposalV1 | null = null;
  receipt: string | null = null;
  lastKey = "";
  constructor(readonly w: World, readonly source: string, readonly branch: string, readonly commit = "abc123") {}
  get repo() {
    return repoAt(this.branch, this.commit);
  }
  async resume() {
    const answer = await this.w.resume({ destination: this.source, currentRepo: this.repo });
    if (!answer.ok) throw new Error(`resume refused: ${answer.error}`);
    this.base = answer.revision;
    this.view = answer.proposal;
    this.receipt = answer.receiptId;
    return answer;
  }
  /** What the CLI sends for a seal: its view with the changes, on its own branch, based on the revision it holds. */
  async seal(edit: (view: HandoffProposalV1) => Partial<HandoffProposalV1>) {
    if (!this.view || this.base === null) throw new Error("resume first");
    const next: HandoffProposalV1 = { ...this.view, ...edit(structuredClone(this.view)), repo: this.repo };
    this.lastKey = `seal-${(keys += 1)}`;
    const answer = await this.w.save(next, { source: this.source, base: this.base, key: this.lastKey });
    if (answer.ok) {
      this.base = answer.revision;
      this.view = next;
    }
    return answer;
  }
}

/**
 * Anything an installed CLI reads: the strict parser (0.1.7, as vendored in the CLI), the lenient reader
 * (0.1.8, the same file), the web's own copies of both, and the 0.1.6 parser when nothing newer than it is in it.
 */
function expectReadable(stored: unknown) {
  for (const parse of [parseHandoffProposal, parseHandoffProposalLenient, parseHandoffProposalOfCli, parseLenientOfCli]) {
    const read = parse(stored) as { ok: boolean; error?: string };
    expect(read.ok, read.error ?? "").toBe(true);
  }
  const hasEvidence = Boolean((stored as HandoffProposalV1).evidence?.length);
  const old = parseHandoffProposalOf016(stored) as { ok: boolean; error?: string };
  // 0.1.6 refuses a field it does not know (the recorded limit, for any saved evidence), and reads everything else.
  if (hasEvidence) expect(old.ok).toBe(false);
  else expect(old.ok, old.error ?? "").toBe(true);
}

const newest = (w: World) => w.handoffs().at(-1) as Record<string, any>;
const decisionTexts = (w: World) => activeItems(w.state(), "decision").map((item) => item.text);
const constraintTexts = (w: World) => activeItems(w.state(), "constraint").map((item) => item.text);

/** The most branches a checkpoint may hold in this file's tests; past it, storing is refused by name. */
const bound = vi.hoisted(() => ({ branches: Infinity }));
vi.mock("../shared/ledgerCheckpoint", async (original) => {
  const real = await original<typeof import("../shared/ledgerCheckpoint")>();
  return {
    ...real,
    checkpointRows: (cp: Parameters<typeof real.checkpointRows>[0]) =>
      cp.workstreams.length > bound.branches ? { ok: false as const, error: "the checkpoint is over the bound" } : real.checkpointRows(cp),
  };
});
afterEach(() => { bound.branches = Infinity; });

describe("the read route says at which files a branch was last saved", () => {
  const lastSave = async (w: World, branch = "main") => {
    const read = await w.fake.run(handlers.read, { userId: "u1", projectId: w.projectId, query: { section: "workstreams", limit: 1, branch }, now: 9_000 });
    expect(read.ok).toBe(true);
    return read.lastSave?.commit;
  };
  const head = (w: World) => w.ledgerRow().revision;
  const record = async (w: World, commit: string, ops: unknown[]) => {
    expect(await w.append({ baseRevision: head(w), repo: repoAt("main", commit), ops })).toMatchObject({ ok: true });
  };
  const check = { type: "evidence.record", command: "npm test", exitCode: 0, tree: "e".repeat(40), capturedAt: 600 };

  it("counts a seal, and a v1 save that kept the goal and the next action, but not a check recorded alone", async () => {
    const w = await onProject();
    await record(w, "checked1", [check]);
    expect(await lastSave(w), "a check after the save").toBe("abc123");
    await record(w, "sealed1", [{ type: "seal", nextAction: "Ship it" }, { ...check, capturedAt: 601 }]);
    expect(await lastSave(w)).toBe("sealed1");
    await record(w, "checked2", [{ ...check, capturedAt: 602 }]);
    expect(await lastSave(w)).toBe("sealed1");

    const cli = new Cli(w, "claude-code", "main", "kept001");
    await cli.resume();
    expect(await cli.seal((view) => ({ decisions: [...view.decisions, { decision: "Use Postgres", reason: "The team knows it", sourceRefs: ["claude-session"] }], sources: [...view.sources, { ref: "claude-session", kind: "agent_report" }] }))).toMatchObject({ ok: true });
    expect(w.fake.rows("handoffOps").filter((row) => row.revision === head(w)).map((row) => row.type), "no seal op").toEqual(["decision.add"]);
    expect(await lastSave(w)).toBe("kept001");
    expect(await lastSave(w, "feature")).toBeUndefined();
  });
});

describe("mode on: a v1 save goes through the ledger", () => {
  it("diffs the snapshot into ops, folds them in the same transaction, and stores the writer's window", async () => {
    const w = await onProject();
    const before = w.fake.scheduled.length;
    const claude = new Cli(w, "claude-code", "main");
    await claude.resume();
    const saved = await claude.seal((view) => ({
      goal: "Ship guest checkout and accounts",
      nextAction: "Build the account flow",
      constraints: [...view.constraints, "Keep the CLI offline"],
      decisions: [...view.decisions, { decision: "Require accounts", reason: "Claude changed the plan", sourceRefs: ["claude-session"] }],
      unverified: [...view.unverified, "Account flow remains unimplemented"],
      sources: [...view.sources, { ref: "claude-session", kind: "agent_report" }],
    }));
    expect(saved).toMatchObject({ ok: true, status: 200, code: "saved", revision: 2, headRevision: 2 });

    // The ledger took it in this transaction: ops at revision 2, based on 1, the ledger row at 2, nothing scheduled.
    const ops = w.fake.rows("handoffOps").filter((row) => row.revision === 2);
    expect(ops.map((row) => [row.type, row.baseRevision, row.branch, row.origin, row.actor.agent])).toEqual([
      ["decision.add", 1, "main", "agent", "claude-code"],
      ["constraint.add", 1, "main", "agent", "claude-code"],
      ["seal", 1, "main", "agent", "claude-code"],
      // A new goal moves the old lists out of the note, so the lists the snapshot holds are said again after it.
      ["task.upsert", 1, "main", "agent", "claude-code"],
      ["task.upsert", 1, "main", "agent", "claude-code"],
    ]);
    expect(w.ledgerRow()).toMatchObject({ mode: "on", revision: 2 });
    expect(w.fake.scheduled).toHaveLength(before);
    expect(decisionTexts(w)).toEqual(["Keep guest checkout", "Require accounts"]);
    expect(workstreamOf(w.state(), "main")).toMatchObject({ goal: "Ship guest checkout and accounts", nextActions: [{ text: "Build the account flow" }] });

    // The row v1 readers read is the window, and it keeps what the writer sent.
    const row = newest(w);
    expect(row).toMatchObject({ revision: 2, sourceAgent: "claude-code", requestedTask: "Build the account flow" });
    expect(row.proposal).toMatchObject({
      goal: "Ship guest checkout and accounts",
      constraints: ["Keep the CLI offline", "No new payment provider"],
      decisions: expect.arrayContaining([expect.objectContaining({ decision: "Require accounts" })]),
      repo: claude.repo,
    });
    expect(row.submitted).toEqual(claude.view);
    expect(row.packetContent).toContain("Next action: Build the account flow");
    expectReadable(row.proposal);
    expectReadable(row.submitted);
    // One event, as for any v1 save.
    expect(w.fake.rows("agentEvents").filter((event) => event.source === "claude-code")).toHaveLength(1);
  });

  it("resumes the caller's branch from the ledger, and a receipt acknowledges as it always did", async () => {
    const w = await onProject();
    const claude = new Cli(w, "claude-code", "main");
    await claude.resume();
    await claude.seal(() => ({ nextAction: "Ship it", unverified: ["Tests not run", "Smoke test"] }));

    const codex = new Cli(w, "codex", "main", "abc123");
    const answer = await codex.resume();
    expect(answer).toMatchObject({ ok: true, code: "prepared", revision: 2, sourceAgent: "claude-code", repoMatch: true });
    expect(answer.proposal).toMatchObject({ nextAction: "Ship it", unverified: ["Smoke test", "Tests not run"], repo: { branch: "main" } });
    expectReadable(answer.proposal);
    expect(w.fake.rows("handoffDeliveries").at(-1)).toMatchObject({ result: "prepared", revision: 2, destination: "codex" });
    expect(await w.acknowledge(answer.receiptId, 2, "codex")).toMatchObject({ ok: true, code: "acknowledged", revision: 2 });
    expect(await w.acknowledge(answer.receiptId, 1, "codex")).toMatchObject({ ok: false, code: "invalid" });
    expect(await w.acknowledge(answer.receiptId, 2, "codex")).toMatchObject({ ok: true, code: "already-acknowledged" });
  });

  it("serves a branch with no workstream the most recently active one, labeled with its branch", async () => {
    const w = await onProject();
    const main = new Cli(w, "codex", "main");
    await main.resume();
    await main.seal(() => ({ goal: "Ship guest checkout", nextAction: "Finish checkout on main", unverified: ["Tests not run"] }));
    const side = new Cli(w, "claude-code", "feat/side", "def456");
    await side.resume();
    await side.seal(() => ({ goal: "Spike the side idea", nextAction: "Try the side idea", unverified: ["Side idea not built"] }));

    // A third branch has no workstream: it is shown the most recently active one, labeled.
    const fresh = await w.resume({ destination: "codex", currentRepo: repoAt("feat/new", "fff000") });
    expect(fresh).toMatchObject({ ok: true, repoMatch: false });
    expect(fresh.proposal).toMatchObject({ goal: "Spike the side idea", nextAction: "Try the side idea", repo: { branch: "feat/side" } });
    expect(fresh.warning).toContain("branch is feat/new; handoff recorded feat/side");
    expect(fresh.proposal.constraints).toEqual(["No new payment provider"]);

    // A branch with its own workstream gets its own, even when another was written later.
    const back = await w.resume({ destination: "codex", currentRepo: repoAt("main", "abc123") });
    expect(back.proposal).toMatchObject({ goal: "Ship guest checkout", nextAction: "Finish checkout on main", repo: { branch: "main" } });
    expect(back.repoMatch).toBe(true);

    // Saving from the labeled view starts the new branch's workstream with what it carried over.
    const fresher = new Cli(w, "codex", "feat/new", "fff000");
    await fresher.resume();
    expect(await fresher.seal(() => ({ nextAction: "Start on the new branch" }))).toMatchObject({ ok: true, revision: 4 });
    const state = w.state();
    expect(workstreamOf(state, "feat/new")).toMatchObject({ goal: "Spike the side idea", nextActions: [{ text: "Start on the new branch" }] });
    expect(workstreamOf(state, "feat/side")?.nextActions.map((claim) => claim.text)).toEqual(["Try the side idea"]);
  });

  it("returns the original revision for an identical retry and refuses a key reused for another body, writing nothing (row 10)", async () => {
    const w = await onProject();
    const claude = new Cli(w, "claude-code", "main");
    await claude.resume();
    const first = await claude.seal(() => ({ nextAction: "Ship it" }));
    expect(first).toMatchObject({ ok: true, revision: 2 });
    const before = w.fake.dump();
    const retry = await w.save(claude.view as HandoffProposalV1, { source: "claude-code", base: 1, key: claude.lastKey });
    expect(retry).toMatchObject({ ok: true, code: "already-saved", revision: 2, handoffId: first.handoffId, eventId: first.eventId });
    expect(w.fake.dump()).toEqual(before);

    const changed = await w.save({ ...(claude.view as HandoffProposalV1), nextAction: "Something else" }, { source: "claude-code", base: 1, key: claude.lastKey });
    expect(changed).toMatchObject({ ok: false, status: 409, code: "duplicate", revision: 2 });
    expect(w.fake.dump()).toEqual(before);

    // Without a key the retry is found by the request itself, as for any v1 save.
    const keyless = await w.save({ ...(claude.view as HandoffProposalV1), nextAction: "Keyless" }, { source: "claude-code", base: 2 });
    expect(keyless).toMatchObject({ ok: true, code: "saved", revision: 3 });
    const again = await w.save({ ...(claude.view as HandoffProposalV1), nextAction: "Keyless" }, { source: "claude-code", base: 2 });
    expect(again).toMatchObject({ ok: true, code: "already-saved", revision: 3 });
    expect(w.fake.rows("handoffs")).toHaveLength(3);
  });

  it("keeps the v1 rules a save always had: a decision cannot disappear, an approval needs a pinned capture, and a wrong repository is refused", async () => {
    const w = await onProject();
    const claude = new Cli(w, "claude-code", "main");
    await claude.resume();
    const loose = await w.fake.seed("objects", { userId: "u1", kind: "note", createdAt: 1, modifiedAt: 1, projectId: w.projectId });
    const before = w.fake.dump();
    const drop = await claude.seal(() => ({ decisions: [{ decision: "A different decision", reason: "r" }] }));
    expect(drop).toMatchObject({ ok: false, status: 400, code: "invalid", error: "Decision cannot disappear without sourced supersession: Keep guest checkout" });
    const unpinned = await claude.seal((view) => ({
      decisions: [...view.decisions, { decision: "Use the gateway", reason: "Approved", status: "approved", sourceRefs: ["loose"] }],
      sources: [...view.sources, { ref: "loose", kind: "capture", sourceId: loose }],
    }));
    expect(unpinned).toMatchObject({ ok: false, code: "invalid", error: expect.stringContaining("Approved decision requires") });
    const elsewhere = await w.save({ ...(claude.view as HandoffProposalV1), repo: { ...repo, repository: "someone/else" } }, { source: "claude-code", base: 1, key: "other" });
    expect(elsewhere).toMatchObject({ ok: false, code: "wrong-project" });
    expect(w.fake.dump()).toEqual(before);
  });

  it("approves a decision through the capture a person pinned, and keeps it approved in the window", async () => {
    const w = await onProject();
    const pinned = await w.fake.seed("objects", { userId: "u1", kind: "note", createdAt: 1, modifiedAt: 1, projectId: w.projectId, content: "Ship behind a flag", pinnedAsDecision: true });
    const claude = new Cli(w, "claude-code", "main");
    await claude.resume();
    const saved = await claude.seal((view) => ({
      decisions: [...view.decisions, { decision: "Ship behind a flag", reason: "The owner approved it", status: "approved", sourceRefs: ["owner-note"] }],
      sources: [...view.sources, { ref: "owner-note", kind: "capture", sourceId: pinned }],
    }));
    expect(saved).toMatchObject({ ok: true, revision: 2 });
    expect(findItem(w.state(), "d-2")).toMatchObject({ status: "approved", approvedVia: pinned, origin: "agent" });
    expect(newest(w).proposal.decisions.find((item: { decision: string }) => item.decision === "Ship behind a flag")).toMatchObject({ status: "approved", sourceRefs: [pinned] });
    expectReadable(newest(w).proposal);
    // A re-save of the window keeps the approval.
    const codex = new Cli(w, "codex", "main");
    await codex.resume();
    expect(await codex.seal(() => ({ nextAction: "Review" }))).toMatchObject({ ok: true, revision: 3 });
    expect(findItem(w.state(), "d-2")).toMatchObject({ status: "approved" });
  });
});

describe("mode on: a stale v1 save (section F row 8)", () => {
  it("succeeds when it merges cleanly and keeps every change a v2 writer made meanwhile", async () => {
    const w = await onProject();
    const claude = new Cli(w, "claude-code", "main");
    await claude.resume();
    // A v2 writer works after the caller was shown revision 1. appendCall writes the row for its revision.
    const v2 = await w.append(call([
      decisionAdd("Use S3 for uploads"),
      { type: "constraint.add", text: "Keep the CLI offline" },
      { type: "task.upsert", text: "Write docs", status: "open" },
      { type: "blocker.add", text: "Waiting on design" },
    ], { baseRevision: 1 }), { actor: { agent: "v2-writer" } });
    expect(v2).toMatchObject({ ok: true, revision: 2 });
    expect(newest(w)).toMatchObject({ revision: 2, sourceAgent: "v2-writer" });

    const stale = await claude.seal((view) => ({
      unverified: [...view.unverified, "Add the e2e test"],
      constraints: [...view.constraints, "Never log tokens"],
    }));
    expect(stale).toMatchObject({ ok: true, code: "saved", revision: 3 });
    expect(decisionTexts(w)).toEqual(["Keep guest checkout", "Use S3 for uploads"]);
    expect(constraintTexts(w)).toEqual(["No new payment provider", "Keep the CLI offline", "Never log tokens"]);
    expect(workstreamOf(w.state(), "main")?.tasks.map((task) => task.text)).toEqual(["Tests not run", "Write docs", "Add the e2e test"]);
    expect(workstreamOf(w.state(), "main")?.blockers.map((blocker) => blocker.text)).toEqual(["Waiting on design"]);
    // The row it wrote shows all of it: its own change and every v2 change.
    expect(newest(w).proposal).toMatchObject({
      constraints: expect.arrayContaining(["Never log tokens", "Keep the CLI offline", "No new payment provider"]),
      unverified: expect.arrayContaining(["Add the e2e test", "Write docs", "Tests not run"]),
      blockers: ["Waiting on design"],
    });
    expect(newest(w).proposal.decisions.map((item: { decision: string }) => item.decision).sort()).toEqual(["Keep guest checkout", "Use S3 for uploads"]);
    expect(w.ledgerRow().revision).toBe(3);
  });

  it("gets the same 409 as today when it touches what the v2 writer changed, and writes nothing", async () => {
    const w = await onProject();
    const claude = new Cli(w, "claude-code", "main");
    await claude.resume();
    await w.append(call([{ type: "seal", nextAction: "Review the PR" }], { baseRevision: 1 }));
    const before = w.fake.dump();
    const conflict = await claude.seal(() => ({ nextAction: "Something else" }));
    expect(conflict).toMatchObject({ ok: false, status: 409, code: "stale-revision", headRevision: 2 });
    expect(conflict.error).toContain("Stale handoff revision. Expected base 1, current revision is 2. This save changes what newer revisions changed: the next action was changed since you saw it.");
    expect(w.fake.dump()).toEqual(before);

    // The same words as a stale save in mode off, up to the part that names what was touched.
    const off = await world();
    await off.save(proposal(), { base: 0, key: "k-1" });
    await off.save(proposal({ nextAction: "Review the PR" }), { base: 1, key: "k-2" });
    const refused = await off.save(proposal({ nextAction: "Something else" }), { base: 1, key: "k-3" });
    expect(refused).toMatchObject({ ok: false, status: 409, code: "stale-revision", headRevision: 2 });
    expect(conflict.error.startsWith(refused.error)).toBe(true);
  });

  it("is a conflict when a decision it replaces was retired meanwhile, and the same 409 as before", async () => {
    const w = await onProject();
    const claude = new Cli(w, "claude-code", "main");
    await claude.resume();
    await w.append(call([{ type: "decision.retire", id: "d-1", reason: "Dropped" }, decisionAdd("Require accounts")], { baseRevision: 1 }));
    const before = w.fake.dump();
    const conflict = await claude.seal(() => ({
      decisions: [{ decision: "Use SQLite", reason: "Smaller", sourceRefs: ["claude-session"], supersedes: "Keep guest checkout" }],
      sources: [{ ref: "claude-session", kind: "agent_report" }],
    }));
    expect(conflict).toMatchObject({ ok: false, status: 409, code: "stale-revision" });
    expect(conflict.error).toContain("d-1 was retired or replaced since you saw it");
    expect(w.fake.dump()).toEqual(before);
  });

  it("refuses a base above the head, and revision 0 once a handoff exists, as it always did", async () => {
    const w = await onProject();
    const before = w.fake.dump();
    for (const base of [0, 5]) {
      const answer = await w.save(proposal({ nextAction: "Anything" }), { base, key: `k-${base}` });
      expect(answer).toMatchObject({ ok: false, status: 409, code: "stale-revision", headRevision: 1 });
      expect(answer.error).toBe(`Stale handoff revision. Expected base ${base}, current revision is 1.`);
    }
    expect(w.fake.dump()).toEqual(before);
  });

  it("refuses a stale save on another branch's row when its own branch was written since, instead of guessing what it saw", async () => {
    const w = await onProject();
    const side = new Cli(w, "claude-code", "feat/side", "def456");
    await side.resume();
    // Row 2 is main's; row 3 is written on feat/side by someone else; side then saves from the base of row 1.
    const main = new Cli(w, "codex", "main");
    await main.resume();
    await main.seal(() => ({ nextAction: "Main move" }));
    const other = new Cli(w, "cursor", "feat/side", "def456");
    await other.resume();
    await other.seal(() => ({ goal: "A goal for the side branch", nextAction: "Side move" }));
    const before = w.fake.dump();
    const stale = await side.seal(() => ({ nextAction: "Side move, mine" }));
    expect(stale).toMatchObject({ ok: false, status: 409, code: "stale-revision", headRevision: 3 });
    expect(stale.error).toContain("feat/side was written after revision 1");
    expect(w.fake.dump()).toEqual(before);
  });
});

describe("mode on: a save based on another branch's row", () => {
  it("is not a conflict with its own branch's lines, fresh or stale", async () => {
    const w = await onProject();
    const x = new Cli(w, "claude-code", "feat/x", "x00001");
    const y = new Cli(w, "codex", "feat/y", "y00001");
    await x.resume();
    await y.resume();
    await x.seal(() => ({ goal: "Build X", nextAction: "X: one", unverified: ["X task"] }));
    await y.seal(() => ({ goal: "Build Y", nextAction: "Y: one", unverified: ["Y task"] }));
    await x.seal(() => ({ nextAction: "X: two" }));
    // Row 4 is x's. y reads it (its own workstream, not x's) and changes its own next action and tasks.
    const reader = new Cli(w, "codex", "feat/y", "y00001");
    await reader.resume();
    expect(reader.base).toBe(4);
    expect(reader.view).toMatchObject({ goal: "Build Y", nextAction: "Y: one", unverified: ["Y task"] });
    // x saves again before y does: y's base (row 4) is now older than the head, and it is still not a conflict.
    await x.seal(() => ({ nextAction: "X: three" }));
    const saved = await reader.seal((view) => ({ nextAction: "Y: two", unverified: [...view.unverified, "Another Y task"] }));
    expect(saved).toMatchObject({ ok: true, revision: 6 });
    const state = w.state();
    expect(workstreamOf(state, "feat/y")).toMatchObject({ nextActions: [{ text: "Y: two" }] });
    expect(workstreamOf(state, "feat/y")?.tasks.map((task) => task.text)).toEqual(["Y task", "Another Y task"]);
    expect(workstreamOf(state, "feat/x")).toMatchObject({ nextActions: [{ text: "X: three" }] });
    expect(workstreamOf(state, "feat/x")?.tasks.map((task) => task.text)).toEqual(["X task"]);
  });

  it("does not take another branch's lines as its own: they are not carried unless the snapshot says them", async () => {
    const w = await onProject();
    const x = new Cli(w, "claude-code", "feat/x", "x00001");
    await x.resume();
    await x.seal(() => ({ goal: "Build X", nextAction: "X: one", unverified: ["X task"], blockers: ["X is blocked"] }));
    // A branch with no workstream is shown x's, and carries it over by saving it.
    const fresh = new Cli(w, "codex", "feat/new", "n00001");
    await fresh.resume();
    expect(fresh.view).toMatchObject({ goal: "Build X", unverified: ["X task"], blockers: ["X is blocked"] });
    await fresh.seal(() => ({ unverified: [], blockers: [], nextAction: "New: one" }));
    const state = w.state();
    expect(workstreamOf(state, "feat/new")?.tasks).toEqual([]);
    expect(workstreamOf(state, "feat/x")?.tasks.map((task) => task.text)).toEqual(["X task"]);
    expect(workstreamOf(state, "feat/x")?.blockers.map((blocker) => blocker.text)).toEqual(["X is blocked"]);
  });
});

describe("mode on: evidence, a save that changes nothing, a failed delivery, and a ledger with no workstream", () => {
  it("records a reported check, stores it in the window, and serves it back; a 0.1.6 reader cannot read evidence, as before", async () => {
    const w = await onProject();
    const claude = new Cli(w, "claude-code", "main");
    await claude.resume();
    const evidence = [{ command: "npm test", exitCode: 1, tree: "a".repeat(40), capturedBy: "agent" as const, capturedAt: 90 }];
    expect(await claude.seal(() => ({ evidence }))).toMatchObject({ ok: true, revision: 2 });
    expect(workstreamOf(w.state(), "main")?.evidence).toMatchObject([{ command: "npm test", exitCode: 1, tree: "a".repeat(40), capturedBy: "agent" }]);
    expect(newest(w).proposal.evidence).toEqual(evidence);
    expectReadable(newest(w).proposal);
    const served = await w.resume({ destination: "codex" });
    expect(served.proposal.evidence).toEqual(evidence);
  });

  it("takes a revision, writes a row, and appends no op for a save that changes nothing", async () => {
    const w = await onProject();
    const claude = new Cli(w, "claude-code", "main");
    await claude.resume();
    const ops = w.fake.rows("handoffOps").length;
    const checkpoint = w.fake.rows("ledgerCheckpoints");
    expect(await claude.seal(() => ({}))).toMatchObject({ ok: true, code: "saved", revision: 2 });
    expect(w.fake.rows("handoffOps")).toHaveLength(ops);
    expect(w.fake.rows("ledgerCheckpoints")).toEqual(checkpoint);
    expect(w.ledgerRow()).toMatchObject({ revision: 2, opSeq: ops });
    expect(newest(w)).toMatchObject({ revision: 2 });
    expect(w.fake.lastRun.written).toBe(4);
  });

  it("keeps one row per revision, with the ledger at the newest one, however the calls are mixed", async () => {
    const w = await onProject();
    const x = new Cli(w, "claude-code", "feat/x", "x00001");
    await x.resume();
    await x.seal(() => ({ nextAction: "One" }));
    await w.append(call([decisionAdd("Use S3")], { baseRevision: 2 }));
    await x.seal(() => ({ nextAction: "Two" }));
    await w.resume({ destination: "codex" });
    await w.save(proposal(), { base: 0, key: "stale-0" });
    expect(w.handoffs().map((row) => row.revision)).toEqual([1, 2, 3, 4]);
    expect(w.ledgerRow().revision).toBe(4);
    expect((await w.status()).behindBy).toBe(0);
  });

  it("answers a failed-delivery report with the preserved row, without reading the ledger", async () => {
    const w = await onProject();
    w.fake.edit(w.ledgerRow()._id, { revision: 0 });
    const failed = await w.resume({ destination: "claude-code", result: "failed", reason: "Could not read it" });
    expect(failed).toMatchObject({ ok: false, status: 409, code: "failed-delivery", preservedRevision: 1, error: "Could not read it" });
    expect(w.fake.rows("handoffDeliveries").at(-1)).toMatchObject({ result: "failed", revision: 1 });
  });

  it("serves a project that has decisions and no workstream yet with the repository of the newest row", async () => {
    const w = await world();
    expect(await w.setMode("on")).toMatchObject({ ok: true });
    expect(await w.append(call([decisionAdd("Use Postgres")]))).toMatchObject({ ok: true, revision: 1 });
    const served = await w.resume({ destination: "claude-code", currentRepo: repoAt("feat/new", "n00001") });
    expect(served).toMatchObject({ ok: true, revision: 1, repoMatch: false });
    expect(served.proposal).toMatchObject({ goal: NO_GOAL_YET, repo: { branch: "main" } });
    expect(served.proposal.decisions).toMatchObject([{ decision: "Use Postgres" }]);
    expectReadable(served.proposal);
  });
});

describe("mode on: a writer that saves twice from what it sent", () => {
  it("builds on a decision only the window held when it names it, and is not refused for one it never saw", async () => {
    const w = await onProject();
    const a = new Cli(w, "claude-code", "main");
    const b = new Cli(w, "claude-code", "main");
    await a.resume();
    // A v2 writer adds a decision after `a` was shown revision 1; `a` saves a different one from that base.
    await w.append(call([decisionAdd("Use S3 for uploads")], { baseRevision: 1 }));
    expect(await a.seal((view) => ({ decisions: [...view.decisions, { decision: "Use Redis", reason: "Fast", sourceRefs: ["s"] }], sources: [...view.sources, { ref: "s", kind: "agent_report" as const }] }))).toMatchObject({ ok: true, revision: 3 });
    // Row 3 is a's, and its window holds S3, which `a` never saw. a's next save does not drop it, and is not refused.
    expect(newest(w).proposal.decisions.map((item: { decision: string }) => item.decision).sort()).toEqual(["Keep guest checkout", "Use Redis", "Use S3 for uploads"]);
    expect(await a.seal(() => ({ nextAction: "a: next" }))).toMatchObject({ ok: true, revision: 4 });
    expect(decisionTexts(w)).toEqual(["Keep guest checkout", "Use S3 for uploads", "Use Redis"]);

    // Another session of the same tool on the same branch read the window at revision 4, and replaces S3.
    await b.resume();
    expect((b.view as HandoffProposalV1).decisions.map((item) => item.decision)).toContain("Use S3 for uploads");
    const replaced = await b.seal((view) => ({
      decisions: [...view.decisions.filter((item) => item.decision !== "Use S3 for uploads"), { decision: "Use R2 for uploads", reason: "Cheaper", sourceRefs: ["s2"], supersedes: "Use S3 for uploads" }],
      sources: [...view.sources, { ref: "s2", kind: "agent_report" as const }],
    }));
    expect(replaced).toMatchObject({ ok: true, revision: 5 });
    expect(decisionTexts(w)).toEqual(["Keep guest checkout", "Use Redis", "Use R2 for uploads"]);
    expect(findItem(w.state(), "d-2")).toMatchObject({ status: "retired" });
  });
});

describe("mode on: the window stays a window (section F row 7)", () => {
  async function thirty() {
    const w = await onProject(proposal({ decisions: [{ decision: "Decision 0", reason: "r" }], constraints: ["Constraint 0"] }));
    const adds = Array.from({ length: 29 }, (_, index) => decisionAdd(`Decision ${index + 1}`));
    const constraints = Array.from({ length: 10 }, (_, index) => ({ type: "constraint.add", text: `Constraint ${index + 1}` }));
    expect(await w.append(call([...adds.slice(0, 20), ...constraints], { baseRevision: 1 }))).toMatchObject({ ok: true, revision: 2 });
    expect(await w.append(call(adds.slice(20), { baseRevision: 2 }))).toMatchObject({ ok: true, revision: 3 });
    return w;
  }

  it("takes a ninth and a thirtieth decision and writes a window of eight that every parser reads", async () => {
    const w = await onProject(proposal({ decisions: Array.from({ length: 8 }, (_, index) => ({ decision: `Decision ${index}`, reason: "r" })) }));
    expect(await w.append(call([decisionAdd("The ninth")], { baseRevision: 1 }))).toMatchObject({ ok: true, revision: 2 });
    expect(activeItems(w.state(), "decision")).toHaveLength(9);
    expect(newest(w).proposal.decisions).toHaveLength(V1_WINDOW_MAX);
    expect(newest(w).proposal.decisions.map((item: { decision: string }) => item.decision)).toContain("The ninth");
    expectReadable(newest(w).proposal);

    const big = await thirty();
    expect(activeItems(big.state(), "decision")).toHaveLength(30);
    expect(activeItems(big.state(), "constraint")).toHaveLength(11);
    const row = newest(big);
    expect(row.proposal.decisions).toHaveLength(V1_WINDOW_MAX);
    expect(row.proposal.constraints).toHaveLength(V1_WINDOW_MAX);
    expectReadable(row.proposal);
    // The resume serves the same window, and it parses too.
    const served = await big.resume({ destination: "claude-code" });
    expect(served.proposal.decisions).toHaveLength(V1_WINDOW_MAX);
    expectReadable(served.proposal);
  });

  it("retires nothing an old caller was not shown when it saves the window again", async () => {
    const w = await thirty();
    const claude = new Cli(w, "claude-code", "main");
    await claude.resume();
    const shown = (claude.view as HandoffProposalV1).decisions.map((item) => item.decision);
    expect(shown).toHaveLength(V1_WINDOW_MAX);
    const kept = activeItems(w.state(), "decision").length;

    // Saving the window unchanged, and with a new next action, retires and replaces nothing.
    expect(await claude.seal(() => ({ nextAction: "Carry on" }))).toMatchObject({ ok: true, revision: 4 });
    expect(activeItems(w.state(), "decision")).toHaveLength(kept);
    expect(w.state().items.filter((item) => item.status === "retired")).toEqual([]);
    expect(newest(w).proposal.decisions.map((item: { decision: string }) => item.decision).sort()).toEqual([...shown].sort());

    // Replacing one shown decision retires exactly that one.
    const target = shown[0];
    expect(await claude.seal((view) => ({
      decisions: [
        ...view.decisions.filter((item) => item.decision !== target),
        { decision: "Replacement", reason: "Better", sourceRefs: ["claude-session"], supersedes: target },
      ],
      sources: [...view.sources, { ref: "claude-session", kind: "agent_report" }],
    }))).toMatchObject({ ok: true, revision: 5 });
    expect(w.state().items.filter((item) => item.status === "retired").map((item) => item.text)).toEqual([target]);
    expect(activeItems(w.state(), "decision")).toHaveLength(kept);
    expectReadable(newest(w).proposal);
  });

  it("is refused, as it always was, when an old caller drops a decision to make room", async () => {
    const w = await thirty();
    const claude = new Cli(w, "claude-code", "main");
    await claude.resume();
    const before = w.fake.dump();
    const dropped = await claude.seal((view) => ({ decisions: view.decisions.slice(1) }));
    expect(dropped).toMatchObject({ ok: false, status: 400, code: "invalid", error: expect.stringContaining("Decision cannot disappear without sourced supersession") });
    expect(w.fake.dump()).toEqual(before);
  });
});

describe("mode on: a constraint left out of a snapshot is kept", () => {
  it("keeps an agent's constraint, and files a dispute instead of dropping a human-sourced one", async () => {
    const w = await onProject();
    expect(await w.append(call([{ type: "constraint.add", text: "Never log tokens" }], { baseRevision: 1 }))).toMatchObject({ ok: true, revision: 2 });
    // A constraint a person set: the log says `human`, and a replay folds it so.
    const agent = w.fake.rows("handoffOps").find((row) => row.type === "constraint.add" && JSON.parse(row.payload).text === "Never log tokens");
    w.fake.edit(agent!._id, { origin: "human" });
    w.fake.edit(w.ledgerRow()._id, { foldVersion: 0 });
    expect(await w.append(call([{ type: "constraint.add", text: "Keep the CLI offline" }], { baseRevision: 2 }))).toMatchObject({ ok: true, revision: 3 });
    expect(findItem(w.state(), "c-2")).toMatchObject({ origin: "human", status: "reported" });

    const claude = new Cli(w, "claude-code", "main");
    await claude.resume();
    expect((claude.view as HandoffProposalV1).constraints).toEqual(expect.arrayContaining(["Never log tokens", "Keep the CLI offline", "No new payment provider"]));
    const saved = await claude.seal(() => ({ constraints: [] }));
    expect(saved).toMatchObject({ ok: true, revision: 4 });
    const state = w.state();
    // All three are still active. The person's is shown first, and the omission is a dispute, not a retirement.
    expect(activeItems(state, "constraint").map((item) => item.text)).toEqual(["No new payment provider", "Never log tokens", "Keep the CLI offline"]);
    expect(state.disputes.map((dispute) => [dispute.subject, dispute.cause])).toEqual([["c-2", "precedence"]]);
    expect(newest(w).proposal.constraints).toEqual(["Never log tokens", "Keep the CLI offline", "No new payment provider"]);
    expectReadable(newest(w).proposal);
  });
});

describe("mode on: a save the ledger cannot take writes nothing", () => {
  /** A log of `count` ops as the stored rows would hold them, without a checkpoint, so the next call has to replay it. */
  async function replayOf(w: World, count: number) {
    for (let at = 1; at <= count; at += 1) {
      const row = opRow(
        { seq: at, revision: 1, baseRevision: 0, index: at - 1, op: { type: "decision.add", text: `Decision ${at}: ${"d".repeat(60)}`, reason: "Because it was agreed." }, origin: "agent", branch: "main", repo, at: 1 },
        { idempotencyKey: "seed", contentHash: "seed" }
      );
      await w.fake.seed("handoffOps", { userId: "u1", projectId: w.projectId, ...row });
    }
  }

  /** A CLI that resumed while the ledger was whole, then the ledger is damaged, then it seals. */
  async function refused(w: World, code: string, damage: () => void | Promise<void>) {
    const claude = new Cli(w, "claude-code", "main");
    await claude.resume();
    await damage();
    const before = w.fake.dump();
    const answer = await claude.seal(() => ({ nextAction: "Anything" }));
    expect(answer).toMatchObject({ ok: false, code });
    expect(answer.status).toBeGreaterThanOrEqual(409);
    expect(answer.error).toContain("Nothing was saved.");
    expect(answer.error).toContain("This project saves through its decision ledger");
    expect(answer.error).toContain("does not write a save around the ledger");
    // The wire does not mention a field a CLI would retry without.
    expect(answer.error).not.toMatch(/evidence/i);
    expect(w.fake.dump()).toEqual(before);
    return answer;
  }

  it("refuses a damaged log that has to be replayed, with no v1 row, no event, and no ledger row written", async () => {
    const w = await onProject();
    const answer = await refused(w, "corrupt-log", () => {
      w.fake.edit(w.ledgerRow()._id, { foldVersion: 0 });
      w.fake.edit(w.fake.rows("handoffOps")[0]._id, { payload: "{not json" });
    });
    expect(answer.error).toContain("log row 1 holds a payload that is not JSON");
    expect(w.fake.rows("handoffs")).toHaveLength(1);
  });

  it("refuses a log too long to replay when its checkpoint cannot be used, and says nothing was trimmed", async () => {
    const w = await onProject();
    const answer = await refused(w, "ledger-full", async () => {
      await replayOf(w, LEDGER_MAX_LOG_ENTRIES);
      // The checkpoint is out of step with the log, so the call has to replay all of it.
      w.fake.edit(w.ledgerRow()._id, { opSeq: 1 });
    });
    expect(answer.error).toContain("Nothing was trimmed");
  }, 60_000);

  it("refuses when the ledger and the saved rows are at different revisions", async () => {
    const behind = await onProject();
    const lagging = await refused(behind, "ledger-out-of-step", () => behind.fake.edit(behind.ledgerRow()._id, { revision: 0 }));
    expect(lagging.error).toContain("the ledger is at revision 0 and the saved handoffs are at revision 1");
    const ahead = await onProject();
    const leading = await refused(ahead, "ledger-out-of-step", () => ahead.fake.edit(ahead.ledgerRow()._id, { revision: 4 }));
    expect(leading.error).toContain("the ledger is at revision 4 and the newest saved handoff is revision 1");
  });

  it("refuses a state too big to checkpoint by name, writes nothing, and still takes a save on a branch it has", async () => {
    const w = await world();
    expect(await w.setMode("on")).toMatchObject({ ok: true });
    // Stands in for a state past the bound, which would take thousands of calls to reach.
    bound.branches = 3;
    for (let at = 0; at < bound.branches; at += 1) {
      const filled = await w.append({ baseRevision: at, repo: repoAt(`feat/${at}`), ops: [{ type: "seal", nextAction: `Next ${at}` }] });
      if (!filled.ok) throw new Error(`call ${at} refused: ${filled.error}`);
    }
    const crowded = new Cli(w, "claude-code", "feat/one-too-many");
    await crowded.resume();
    const before = w.fake.dump();
    const refused = await crowded.seal(() => ({ nextAction: "Too many" }));
    expect(refused).toMatchObject({ ok: false, status: 409, code: "too-large" });
    expect(refused.error).toContain("Nothing was saved.");
    expect(w.fake.dump()).toEqual(before);
    const known = new Cli(w, "claude-code", "feat/0");
    await known.resume();
    expect(await known.seal(() => ({ nextAction: "Again" }))).toMatchObject({ ok: true });
  }, 120_000);

  it("leaves nothing behind when a write fails after planning: no v1 row, no event, no ledger row, no half a save", async () => {
    // The save's writes, one at a time: the log, the cache, the checkpoint, and the ledger row's own patch.
    const failures: Array<[string, string]> = [["insert", "handoffOps"], ["insert", "ledgerItems"], ["replace", "ledgerCheckpoints"], ["patch", "projectLedger"], ["insert", "agentEvents"]];
    for (const [method, table] of failures) {
      const w = await onProject();
      const claude = new Cli(w, "claude-code", "main");
      await claude.resume();
      const before = w.fake.dump();
      const db = w.fake.db as unknown as Record<string, (...args: any[]) => Promise<unknown>>;
      const real = db[method];
      db[method] = async (...args: any[]) => {
        if (String(args[0]).startsWith(`${table}:`) || args[0] === table) throw new Error(`disk full in ${table}`);
        return real(...args);
      };
      try {
        await expect(claude.seal((view) => ({
          decisions: [...view.decisions, { decision: "Another", reason: "r", sourceRefs: ["s"] }],
          sources: [...view.sources, { ref: "s", kind: "agent_report" as const }],
        }))).rejects.toThrow(/disk full/);
      } finally {
        db[method] = real;
      }
      expect(w.fake.dump(), `${method} ${table}`).toEqual(before);
    }
  });

  it("refuses a save over a stored head it cannot read, as in every mode, and writes nothing", async () => {
    const w = await onProject();
    const claude = new Cli(w, "claude-code", "main");
    await claude.resume();
    w.fake.edit(w.handoffs()[0]._id, { proposal: { schemaVersion: 1, goal: 42 } });
    const before = w.fake.dump();
    expect(await claude.seal(() => ({ nextAction: "Anything" }))).toMatchObject({ ok: false, status: 409, code: "unreadable-head", headRevision: 1 });
    expect(await w.resume({ destination: "codex" })).toMatchObject({ ok: false, status: 409, code: "unreadable-head" });
    expect(w.fake.dump()).toEqual(before);
  });

  it("refuses the resume too, with no receipt, instead of serving the stored row", async () => {
    const w = await onProject();
    w.fake.edit(w.ledgerRow()._id, { revision: 0 });
    const before = w.fake.dump();
    const answer = await w.resume({ destination: "claude-code" });
    expect(answer).toMatchObject({ ok: false, status: 409, code: "ledger-out-of-step", headRevision: 1 });
    expect(answer.error).toContain("No receipt was recorded.");
    expect(answer.proposal).toBeUndefined();
    expect(w.fake.dump()).toEqual(before);
  });

  it("mends a checkpoint it can replay: the save succeeds and the next call continues from the new checkpoint", async () => {
    const w = await onProject();
    const claude = new Cli(w, "claude-code", "main");
    await claude.resume();
    w.fake.edit(w.ledgerRow()._id, { foldVersion: 0 });
    for (const part of w.fake.rows("ledgerCheckpoints")) w.fake.edit(part._id, { payload: "damaged" });
    expect(await claude.seal(() => ({ nextAction: "After the replay" }))).toMatchObject({ ok: true, revision: 2 });
    const status = await w.status();
    expect(status.checkpoint).toMatchObject({ present: true, current: true });
    expect(workstreamOf(w.state(), "main")?.nextActions.map((claim) => claim.text)).toEqual(["After the replay"]);
  });
});

describe("mode on: two v1 writers on two branches (the unit shape of the M2 proof)", () => {
  it("neither overwrites the other's next action, shared decisions merge, and a second seal of each still works", async () => {
    const w = await onProject();
    const x = new Cli(w, "claude-code", "feat/x", "x00001");
    const y = new Cli(w, "claude-code", "feat/y", "y00001");
    // Both sessions start from revision 1.
    await x.resume();
    await y.resume();
    expect(x.base).toBe(1);
    expect(y.base).toBe(1);

    const x1 = await x.seal((view) => ({
      goal: "Build X",
      nextAction: "X: write the parser",
      decisions: [...view.decisions, { decision: "Parse with a hand-written reader", reason: "X needs no dependency", sourceRefs: ["x-session"] }],
      sources: [...view.sources, { ref: "x-session", kind: "agent_report" }],
      unverified: ["X parser not written"],
    }));
    expect(x1).toMatchObject({ ok: true, revision: 2 });
    // Y saves from the same base, after X: a stale save that merges cleanly.
    const y1 = await y.seal((view) => ({
      goal: "Build Y",
      nextAction: "Y: wire the cache",
      decisions: [...view.decisions, { decision: "Cache in memory first", reason: "Y can measure it", sourceRefs: ["y-session"] }],
      sources: [...view.sources, { ref: "y-session", kind: "agent_report" }],
      unverified: ["Y cache not wired"],
    }));
    expect(y1).toMatchObject({ ok: true, revision: 3 });

    let state = w.state();
    expect(workstreamOf(state, "feat/x")).toMatchObject({ goal: "Build X", nextActions: [{ text: "X: write the parser" }] });
    expect(workstreamOf(state, "feat/y")).toMatchObject({ goal: "Build Y", nextActions: [{ text: "Y: wire the cache" }] });
    expect(decisionTexts(w)).toEqual(["Keep guest checkout", "Parse with a hand-written reader", "Cache in memory first"]);
    // Y's row shows Y's branch and every shared decision, X's next action is nowhere in it.
    expect(newest(w).proposal).toMatchObject({ goal: "Build Y", nextAction: "Y: wire the cache", unverified: ["Y cache not wired"] });
    expect(newest(w).proposal.decisions).toHaveLength(3);
    expect(JSON.stringify(newest(w).proposal)).not.toContain("X: write the parser");

    // Each writer's second seal, from what it sent, works: it is not refused for a decision it never saw.
    expect(await x.seal(() => ({ nextAction: "X: write the tests", unverified: ["X parser not written", "X tests not written"] }))).toMatchObject({ ok: true, revision: 4 });
    expect(await y.seal(() => ({ nextAction: "Y: measure the cache" }))).toMatchObject({ ok: true, revision: 5 });
    state = w.state();
    expect(workstreamOf(state, "feat/x")?.nextActions.map((claim) => claim.text)).toEqual(["X: write the tests"]);
    expect(workstreamOf(state, "feat/y")?.nextActions.map((claim) => claim.text)).toEqual(["Y: measure the cache"]);
    expect(workstreamOf(state, "feat/x")?.tasks.map((task) => task.text)).toEqual(["X parser not written", "X tests not written"]);
    expect(state.disputes).toEqual([]);
    expect(decisionTexts(w)).toEqual(["Keep guest checkout", "Parse with a hand-written reader", "Cache in memory first"]);

    // A fresh resume on either branch shows that branch's own next action and all shared decisions.
    const xs = await w.resume({ destination: "codex", currentRepo: repoAt("feat/x", "x00001") });
    expect(xs.proposal).toMatchObject({ goal: "Build X", nextAction: "X: write the tests" });
    expect(xs.proposal.decisions.map((item: { decision: string }) => item.decision).sort()).toEqual(["Cache in memory first", "Keep guest checkout", "Parse with a hand-written reader"]);
    const ys = await w.resume({ destination: "codex", currentRepo: repoAt("feat/y", "y00001") });
    expect(ys.proposal).toMatchObject({ goal: "Build Y", nextAction: "Y: measure the cache" });
    for (const stored of w.handoffs()) expectReadable(stored.proposal);
  });

  it("gives the second of two sessions on one branch the 409 a v1 caller gets today, and no one's next action is lost", async () => {
    const w = await onProject();
    const a = new Cli(w, "claude-code", "feat/x", "x00001");
    const b = new Cli(w, "codex", "feat/x", "x00001");
    await a.resume();
    await b.resume();
    expect(await a.seal(() => ({ goal: "Build X", nextAction: "A: first" }))).toMatchObject({ ok: true, revision: 2 });
    const before = w.fake.dump();
    const conflict = await b.seal(() => ({ goal: "Build X, differently", nextAction: "B: second" }));
    expect(conflict).toMatchObject({ ok: false, status: 409, code: "stale-revision" });
    expect(w.fake.dump()).toEqual(before);
    expect(workstreamOf(w.state(), "feat/x")?.nextActions.map((claim) => claim.text)).toEqual(["A: first"]);
    // After reading again, B saves.
    await b.resume();
    expect(await b.seal(() => ({ nextAction: "B: second" }))).toMatchObject({ ok: true, revision: 3 });
  });

  it("merges two writers who add the same decision, and who add different tasks to one branch", async () => {
    const w = await onProject();
    const a = new Cli(w, "claude-code", "main");
    const b = new Cli(w, "codex", "main");
    await a.resume();
    await b.resume();
    const same = (view: HandoffProposalV1) => ({
      decisions: [...view.decisions, { decision: "Use Postgres", reason: "Team knows it", sourceRefs: ["s"] }],
      sources: [...view.sources, { ref: "s", kind: "agent_report" as const }],
    });
    expect(await a.seal((view) => ({ ...same(view), unverified: [...view.unverified, "Task from A"] }))).toMatchObject({ ok: true, revision: 2 });
    expect(await b.seal((view) => ({ ...same(view), unverified: [...view.unverified, "Task from B"] }))).toMatchObject({ ok: true, revision: 3 });
    expect(decisionTexts(w).filter((text) => text === "Use Postgres")).toHaveLength(1);
    expect(workstreamOf(w.state(), "main")?.tasks.map((task) => task.text).sort()).toEqual(["Task from A", "Task from B", "Tests not run"]);
  });
});

describe("mode on: v2 writes keep a row for every revision", () => {
  it("writes the window row in the same transaction as the call, and a retry writes none", async () => {
    const w = await onProject();
    const first = await w.append(call([decisionAdd("Use Redis")], { baseRevision: 1, idempotencyKey: "v2-1" }), { actor: { agent: "v2-writer" } });
    expect(first).toMatchObject({ ok: true, revision: 2 });
    expect(newest(w)).toMatchObject({ revision: 2, idempotencyKey: "v2-1", sourceAgent: "v2-writer", schemaVersion: 1 });
    expect(newest(w).submitted).toBeUndefined();
    expectReadable(newest(w).proposal);
    const before = w.fake.dump();
    expect(await w.append(call([decisionAdd("Use Redis")], { baseRevision: 1, idempotencyKey: "v2-1" }))).toMatchObject({ ok: true, replay: true, revision: 2 });
    expect(w.fake.dump()).toEqual(before);
    // The next v1 save sees the revision and may be based on it.
    const claude = new Cli(w, "claude-code", "main");
    await claude.resume();
    expect(claude.base).toBe(2);
    expect(await claude.seal(() => ({ nextAction: "Go" }))).toMatchObject({ ok: true, revision: 3 });
  });

  it("refuses a v2 call, writing nothing, when the ledger and the saved rows are apart", async () => {
    const w = await onProject();
    w.fake.edit(w.ledgerRow()._id, { revision: 0 });
    const before = w.fake.dump();
    const answer = await w.append(call([decisionAdd("Use Redis")], { baseRevision: 0 }));
    expect(answer).toMatchObject({ ok: false, status: 409, code: "ledger-out-of-step" });
    expect(w.fake.dump()).toEqual(before);
  });

  it("writes no row for a call in shadow or off, as before", async () => {
    const w = await world();
    await w.setMode("shadow");
    await w.append(call([decisionAdd("Use Redis")]));
    expect(w.fake.rows("handoffs")).toEqual([]);
  });
});

describe("mode on: the other ledger functions leave a project alone", () => {
  it("skips a follow-up scheduled before the switch, and refuses a backfill: the saved rows are windows, not snapshots", async () => {
    const w = await onProject();
    const claude = new Cli(w, "claude-code", "main");
    await claude.resume();
    await claude.seal(() => ({ nextAction: "Go" }));
    const before = w.fake.dump();
    const skipped = await w.fake.run(handlers.followUp, { userId: "u1", projectId: w.projectId, revision: 2, now: 777 });
    expect(skipped).toEqual({ ok: true, skipped: "on" });
    const refused = await w.backfill();
    expect(refused).toMatchObject({ ok: false, code: "mode-on", folded: 0, fromRevision: 2, toRevision: 2 });
    expect(refused.message).toContain("Set the mode to shadow first");
    expect(w.fake.dump()).toEqual(before);
  });
});

describe("switching a project to on", () => {
  /** Saves made in off mode (no ledger) so the ledger is behind. */
  async function behind() {
    const w = await world();
    await w.save(proposal(), { base: 0, key: "k-1" });
    await w.save(proposal({ nextAction: "Second" }), { base: 1, key: "k-2" });
    return w;
  }

  it("is refused while the ledger is behind, naming how far, and changes nothing", async () => {
    const w = await behind();
    const before = w.fake.dump();
    const refused = await w.setMode("on");
    expect(refused).toMatchObject({ ok: false, mode: "off", previous: "off" });
    expect(refused.reasons).toEqual(expect.arrayContaining([expect.stringContaining("The ledger is behind: it is at revision 0 and the saved handoffs are at revision 2")]));
    expect(refused.error).toContain("Not switched to on, and nothing changed.");
    expect(w.fake.dump()).toEqual(before);
    // Catching up is what makes it allowed: shadow, a backfill, and the clean checks.
    await w.setMode("shadow");
    await w.backfill();
    expect(await w.setMode("on")).toMatchObject({ ok: true, mode: "on", previous: "shadow", note: expect.stringContaining("Saves for this project now go through the ledger") });
  });

  it("is refused when the ledger is ahead of the saved rows", async () => {
    const w = await world();
    await w.setMode("shadow");
    await w.append(call([decisionAdd("Use Postgres")]));
    const refused = await w.setMode("on");
    expect(refused).toMatchObject({ ok: false });
    expect(refused.reasons).toEqual([expect.stringContaining("The ledger is ahead of the saved handoffs: it is at revision 1 and the newest saved handoff is revision 0")]);
    expect(w.ledgerRow().mode).toBe("shadow");
  });

  it("is refused when a shadow check failed or differs, naming the revisions, and allowed again once they are clean", async () => {
    const w = await world();
    await w.setMode("shadow");
    for (let at = 1; at <= 3; at += 1) {
      await w.save(proposal({ nextAction: `Move ${at}` }), { base: at - 1, key: `k-${at}` });
      await w.drain();
    }
    expect(w.checks().map((check) => check.result)).toEqual(["clean", "clean", "clean"]);
    const [, second, third] = w.fake.rows("ledgerShadowChecks").sort((a, b) => a.revision - b.revision);
    w.fake.edit(second._id, { result: "differs", diffCount: 1, diffs: ["goal: ledger x, saved y"] });
    w.fake.edit(third._id, { result: "failed", error: "boom" });
    const refused = await w.setMode("on");
    expect(refused.ok).toBe(false);
    expect(refused.reasons).toEqual([
      expect.stringContaining("could not fold revision 3"),
      expect.stringContaining("differ at revision 2"),
    ]);
    expect(w.ledgerRow().mode).toBe("shadow");
    w.fake.edit(second._id, { result: "clean", diffCount: 0, diffs: [] });
    w.fake.edit(third._id, { result: "clean", error: undefined });
    expect(await w.setMode("on")).toMatchObject({ ok: true, mode: "on" });
  });

  it("is refused when the ledger cannot take a call now", async () => {
    const w = await world();
    await w.setMode("shadow");
    await w.save(proposal(), { base: 0, key: "k-1" });
    await w.drain();
    w.fake.edit(w.ledgerRow()._id, { foldVersion: 0 });
    w.fake.edit(w.fake.rows("handoffOps")[0]._id, { payload: "{not json" });
    const refused = await w.setMode("on");
    expect(refused.ok).toBe(false);
    expect(refused.reasons).toEqual([expect.stringContaining("The ledger cannot take a call now: log row 1 holds a payload that is not JSON.")]);
  });

  it("reports every reason at once", async () => {
    const w = await behind();
    await w.setMode("shadow");
    const refused = await w.setMode("on");
    expect(refused.reasons).toEqual(expect.arrayContaining([expect.stringContaining("The ledger is behind"), expect.stringContaining("No shadow comparison")]));
  });

  it("allows a project with no saves, and setting on again", async () => {
    const w = await world();
    expect(await w.setMode("on")).toMatchObject({ ok: true, mode: "on", previous: "off" });
    expect(await w.setMode("on")).toEqual({ ok: true, mode: "on", previous: "on" });
    const first = await w.save(proposal(), { base: 0, key: "k-1" });
    expect(first).toMatchObject({ ok: true, revision: 1 });
    expect(w.ledgerRow()).toMatchObject({ mode: "on", revision: 1 });
    expect(newest(w).submitted).toEqual(proposal());
  });

  it("always allows shadow and off, even when the ledger is broken, and says what a v1 reader sees", async () => {
    const w = await onProject();
    const claude = new Cli(w, "claude-code", "main");
    await claude.resume();
    await claude.seal(() => ({ nextAction: "Go" }));
    w.fake.edit(w.ledgerRow()._id, { revision: 0, foldVersion: 0 });
    w.fake.edit(w.fake.rows("handoffOps")[0]._id, { payload: "{not json" });
    const shadow = await w.setMode("shadow");
    expect(shadow).toMatchObject({ ok: true, mode: "shadow", previous: "on", note: expect.stringContaining("Rows saved while the mode was on hold the ledger's window") });
    expect(await w.setMode("off")).toEqual({ ok: true, mode: "off", previous: "shadow" });
    expect(await w.setMode("on")).toMatchObject({ ok: false });
    expect(await w.setMode("off")).toEqual({ ok: true, mode: "off", previous: "off" });
  });
});

describe("switching back from on: what a v1 reader sees", () => {
  /** A project in `on` with 12 decisions and 10 constraints in the ledger and saves from two branches. */
  async function busy() {
    const w = await onProject();
    const adds = Array.from({ length: 11 }, (_, index) => decisionAdd(`Decision ${index + 1}`));
    const constraints = Array.from({ length: 10 }, (_, index) => ({ type: "constraint.add", text: `Constraint ${index + 1}` }));
    expect(await w.append(call([...adds, ...constraints], { baseRevision: 1 }))).toMatchObject({ ok: true, revision: 2 });
    const x = new Cli(w, "claude-code", "feat/x", "x00001");
    await x.resume();
    expect(await x.seal(() => ({ goal: "Build X", nextAction: "X: next", unverified: ["X task"] }))).toMatchObject({ ok: true, revision: 3 });
    const y = new Cli(w, "codex", "feat/y", "y00001");
    await y.resume();
    expect(await y.seal(() => ({ goal: "Build Y", nextAction: "Y: next", unverified: ["Y task"] }))).toMatchObject({ ok: true, revision: 4 });
    return w;
  }

  it("is the last writer's window: eight and eight at most, that branch only, readable by every parser, and the rest still in the ledger", async () => {
    const w = await busy();
    const switched = await w.setMode("off");
    expect(switched.note).toContain("at most 8 decisions and 8 constraints");
    const asV1 = await w.resume({ destination: "cursor", currentRepo: repoAt("feat/y", "y00001") });
    expect(asV1).toMatchObject({ ok: true, revision: 4 });
    // In off the resume is the stored row: the window of the last writer, branch y.
    expect(asV1.proposal).toMatchObject({ goal: "Build Y", nextAction: "Y: next", unverified: ["Y task"], repo: { branch: "feat/y" } });
    expect(asV1.proposal.decisions).toHaveLength(V1_WINDOW_MAX);
    expect(asV1.proposal.constraints).toHaveLength(V1_WINDOW_MAX);
    expectReadable(asV1.proposal);
    expect(JSON.stringify(asV1.proposal)).not.toContain("X: next");
    // Nothing was lost: the ledger still holds all of it, including the other branch.
    expect(activeItems(w.state(), "decision")).toHaveLength(12);
    expect(activeItems(w.state(), "constraint")).toHaveLength(11);
    expect(workstreamOf(w.state(), "feat/x")?.nextActions.map((claim) => claim.text)).toEqual(["X: next"]);
  });

  it("lets plain v1 saves go on in off, against that window, touching nothing in the ledger", async () => {
    const w = await busy();
    await w.setMode("off");
    const ledgerBefore = w.fake.dump().handoffOps;
    const cursor = new Cli(w, "cursor", "feat/y", "y00001");
    await cursor.resume();
    const saved = await cursor.seal(() => ({ nextAction: "Y: after the switch" }));
    expect(saved).toMatchObject({ ok: true, code: "saved", revision: 5 });
    expect(w.fake.dump().handoffOps).toEqual(ledgerBefore);
    // An off save is the writer's snapshot as sent, as always; there is no `submitted` and no ledger fold.
    expect(newest(w).proposal).toMatchObject({ nextAction: "Y: after the switch" });
    expect(newest(w).submitted).toBeUndefined();
    expect(w.ledgerRow()).toMatchObject({ mode: "off", revision: 4 });
  });

  it("goes back to on from off only after a backfill has folded the saves made in off", async () => {
    const w = await busy();
    await w.setMode("off");
    const cursor = new Cli(w, "cursor", "feat/y", "y00001");
    await cursor.resume();
    expect(await cursor.seal(() => ({ nextAction: "Y: made in off" }))).toMatchObject({ ok: true, revision: 5 });
    const refused = await w.setMode("on");
    expect(refused).toMatchObject({ ok: false });
    expect(refused.reasons).toEqual(expect.arrayContaining([expect.stringContaining("The ledger is behind: it is at revision 4 and the saved handoffs are at revision 5")]));
    expect(await w.backfill()).toMatchObject({ ok: true, folded: 1, toRevision: 5, clean: 1 });
    expect(await w.setMode("on")).toMatchObject({ ok: true, mode: "on", previous: "off" });
    expect(workstreamOf(w.state(), "feat/y")?.nextActions.map((claim) => claim.text)).toEqual(["Y: made in off"]);
    expect(workstreamOf(w.state(), "feat/x")?.nextActions.map((claim) => claim.text)).toEqual(["X: next"]);
  });

  it("goes back to shadow cleanly: a reader there sees the last row, the next save is folded against it, and the ledger keeps what it had", async () => {
    const w = await busy();
    await w.setMode("shadow");
    const x = new Cli(w, "claude-code", "feat/x", "x00001");
    await x.resume();
    // One head again: x is shown the last writer's window, which is y's branch.
    expect(x.view).toMatchObject({ goal: "Build Y", nextAction: "Y: next" });
    const saved = await x.seal(() => ({ nextAction: "X: after the switch" }));
    expect(saved).toMatchObject({ ok: true, revision: 5 });
    const ran = await w.drain();
    expect(ran.map((item) => item.result)).toEqual([expect.objectContaining({ ok: true, folded: 1, fromRevision: 4, toRevision: 5 })]);
    expect(w.checks().at(-1)).toMatchObject({ revision: 5 });
    expect(workstreamOf(w.state(), "feat/x")?.nextActions.map((claim) => claim.text)).toEqual(["X: after the switch"]);
    expect(workstreamOf(w.state(), "feat/y")?.nextActions.map((claim) => claim.text)).toEqual(["Y: next"]);
    expect(activeItems(w.state(), "decision")).toHaveLength(12);
    expect(activeItems(w.state(), "constraint")).toHaveLength(11);
  });
});

describe("a record of the whole rows, for tests that list what changed meaning", () => {
  it("the ledger of a project in on equals the fold of its log, after saves from two branches and a v2 writer", async () => {
    const w = await onProject();
    const x = new Cli(w, "claude-code", "feat/x", "x00001");
    const y = new Cli(w, "codex", "feat/y", "y00001");
    await x.resume();
    await y.resume();
    await x.seal(() => ({ nextAction: "X", unverified: ["X task"] }));
    await w.append(call([decisionAdd("Use S3"), { type: "task.upsert", text: "Docs", status: "open" }], { baseRevision: 2, repo: repoAt("feat/x", "x00001") }));
    await y.seal(() => ({ nextAction: "Y", blockers: ["Y blocked"] }));
    const folded = foldLedger(w.fake.rows("handoffOps").sort((a, b) => a.seq - b.seq).map((row) => ({
      seq: row.seq, revision: row.revision, baseRevision: row.baseRevision, index: row.index, op: JSON.parse(row.payload),
      origin: row.origin, branch: row.branch, ...(row.repo ? { repo: row.repo } : {}), ...(row.actor ? { actor: row.actor } : {}), ...(row.at !== undefined ? { at: row.at } : {}),
    })));
    const stored = w.fake.rows("ledgerItems").map((row) => [row.displayId, row.status]).sort();
    expect(stored).toEqual(folded.items.map((item) => [item.id, item.status]).sort());
    expect(w.fake.rows("workstreams").map((row) => row.branch).sort()).toEqual(folded.workstreams.map((ws) => ws.branch).sort());
    expect(w.ledgerRow()).toMatchObject({ revision: 4, opSeq: folded.opSeq });
  });
});
