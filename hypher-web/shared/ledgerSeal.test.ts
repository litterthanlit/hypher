/**
 * What `seal` means in a project whose ledger is on (M2 slice 6), as pure code: the ops it makes, in
 * the order the v1 diff makes them, checked by the ledger's own `parseLedgerCall` and folded by the
 * ledger's own fold. The route-level proof (the same ops through the real `/api/mcp` and Convex handlers)
 * is `src/app/api/mcp/route.ledgerSeal.test.ts`.
 */
import { describe, expect, it } from "vitest";
import { activeItems, workstreamOf } from "./ledgerFold";
import { parseLedgerCall } from "./ledgerOps";
import {
  checkLedgerCall,
  describeLedgerSave,
  explainCallError,
  isUnknownToolError,
  LEDGER_CALL_MAX_BYTES,
  planLedgerSeal,
  resolveDecisionText,
  windowNumberHint,
  type LedgerSealInput,
} from "./ledgerSeal";
import { decisionAdd, LedgerSim, repoOn } from "./ledgerTestKit";

const SESSION = "codex session on main, 2026-10-20 09:30 UTC";
const NOW = Date.parse("2026-10-20T09:30:42.500Z");
const TREE = "a".repeat(40);
const prior = {
  goal: "Ship guest checkout",
  constraints: ["No new payment provider"],
  decisions: [{ decision: "Guest checkout only", reason: "Accounts block the pilot", sourceRefs: ["codex session 1"] }],
};

type Plan = ReturnType<typeof planLedgerSeal>;
const plan = (seal: Partial<LedgerSealInput>, over: Partial<Parameters<typeof planLedgerSeal>[0]> = {}): Plan =>
  planLedgerSeal({ seal: { nextAction: "Fix rounding", ...seal }, prior, labeled: false, sessionRef: SESSION, tree: TREE, now: NOW, ...over });
const opsOf = (result: Plan) => {
  if (!result.ok || !("ops" in result)) throw new Error(`expected ops, got ${JSON.stringify(result)}`);
  return result.ops;
};
const errorOf = (result: Plan) => {
  if (result.ok || !("error" in result)) throw new Error(`expected an error, got ${JSON.stringify(result)}`);
  return result.error;
};

describe("the ops of a seal, in the order of the v1 diff", () => {
  it("puts decisions and constraints first, then the seal, then tasks, blockers, and checks, then raw ops", () => {
    const result = plan({
      goal: "Polish the receipt",
      decisions: [{ decision: "Receipts are emailed", why: "Fewer support requests" }],
      constraints: ["Keep the CLI offline"],
      open: ["Write the receipt copy"],
      unverified: ["Email layout"],
      completed: ["Cart totals"],
      blockers: ["Tax table missing"],
      evidence: [{ command: "npm test", exitCode: 0 }],
      ops: [{ type: "decision.retire", id: "d-1", reason: "Out of scope" }],
    });
    expect(opsOf(result)).toEqual([
      { type: "decision.add", text: "Receipts are emailed", reason: "Fewer support requests", sourceRefs: [SESSION] },
      { type: "constraint.add", text: "Keep the CLI offline" },
      { type: "seal", goal: "Polish the receipt", nextAction: "Fix rounding" },
      { type: "task.upsert", text: "Write the receipt copy", status: "open" },
      { type: "task.upsert", text: "Email layout", status: "unverified" },
      { type: "task.upsert", text: "Cart totals", status: "done" },
      { type: "blocker.add", text: "Tax table missing" },
      { type: "evidence.record", command: "npm test", exitCode: 0, tree: TREE, capturedAt: Date.parse("2026-10-20T09:30:00Z") },
      { type: "decision.retire", id: "d-1", reason: "Out of scope" },
    ]);
    expect(result.ok && result.labels).toEqual([
      'decision "Receipts are emailed"',
      'constraint "Keep the CLI offline"',
      "goal and next action",
      'task "Write the receipt copy" (open)',
      'task "Email layout" (unverified)',
      'task "Cart totals" (done)',
      'blocker "Tax table missing"',
      'check "npm test" (exit 0)',
      "ops[0] decision.retire",
    ]);
  });

  it("makes ops the ledger's own parser accepts, as one call", () => {
    const result = plan({ decisions: [{ decision: "Receipts are emailed", why: "Fewer requests" }], completed: ["Cart totals"], evidence: [{ command: "npm test", exitCode: 1 }], blockers: ["CI is red"] });
    const parsed = parseLedgerCall({ baseRevision: 3, repo: repoOn(), ops: opsOf(result) });
    expect(parsed.ok).toBe(true);
  });

  it("sends only a next action when that is all the seal has", () => {
    expect(opsOf(plan({}))).toEqual([{ type: "seal", nextAction: "Fix rounding" }]);
  });

  it("stamps checks to the minute, so an identical retry within the minute is the same call", () => {
    const a = opsOf(plan({ evidence: [{ command: "npm test", exitCode: 0 }] }, { now: NOW }));
    const b = opsOf(plan({ evidence: [{ command: "npm test", exitCode: 0 }] }, { now: NOW + 9_000 }));
    expect(a).toEqual(b);
    const later = opsOf(plan({ evidence: [{ command: "npm test", exitCode: 0 }] }, { now: NOW + 60_000 }));
    expect(later).not.toEqual(a);
  });

  it("needs a next action, and says so in the words of the v1 seal", () => {
    expect(errorOf(plan({ nextAction: "  " }))).toBe("The next action is required: nextAction (in a shell, --next \"…\").");
  });

  it("needs a tree to record checks against", () => {
    expect(errorOf(plan({ evidence: [{ command: "npm test", exitCode: 0 }] }, { tree: null }))).toMatch(/could not read the working tree/);
    expect(opsOf(plan({}, { tree: null }))).toHaveLength(1);
  });

  it("says why for a decision, and skips an empty one", () => {
    expect(errorOf(plan({ decisions: [{ decision: "Receipts are emailed", why: "" }] }))).toBe('Say why for "Receipts are emailed" (--why "…" right after --decision).');
    expect(opsOf(plan({ decisions: [{ decision: "  ", why: "" }] }))).toHaveLength(1);
  });

  it("refuses a reason that has no words to go with, because the save would say the decision was kept", () => {
    expect(errorOf(plan({ decisions: [{ decision: "  ", why: "Fewer moving parts" }] }))).toContain('its reason is "Fewer moving parts"');
    expect(errorOf(plan({ retireConstraints: [{ constraint: "", why: "No longer true" }] }))).toContain('its reason is "No longer true"');
  });
});

describe("the goal", () => {
  it("is sent only when given", () => {
    expect(opsOf(plan({ goal: "A new goal" }))[0]).toEqual({ type: "seal", goal: "A new goal", nextAction: "Fix rounding" });
    expect(opsOf(plan({}))[0]).toEqual({ type: "seal", nextAction: "Fix rounding" });
  });

  it("is carried from the window on a branch that was shown another's workstream, and an explicit goal wins", () => {
    expect(opsOf(plan({}, { labeled: true }))[0]).toEqual({ type: "seal", goal: "Ship guest checkout", nextAction: "Fix rounding" });
    expect(opsOf(plan({ goal: "Mine" }, { labeled: true }))[0]).toEqual({ type: "seal", goal: "Mine", nextAction: "Fix rounding" });
    expect(opsOf(plan({}, { labeled: true, prior: null }))[0]).toEqual({ type: "seal", nextAction: "Fix rounding" });
  });
});

describe("decisions", () => {
  it("adds a new decision with the session as its source, and skips one the window already holds", () => {
    const ops = opsOf(plan({ decisions: [{ decision: "guest checkout ONLY", why: "again" }, { decision: "Fresh one", why: "Because" }, { decision: "Fresh one", why: "twice" }] }));
    expect(ops.filter((op) => op.type === "decision.add")).toEqual([{ type: "decision.add", text: "Fresh one", reason: "Because", sourceRefs: [SESSION] }]);
  });

  it("cuts a long session label to the length a source may have, as v1 does, so a long branch name cannot refuse a save", () => {
    const ops = opsOf(plan({ decisions: [{ decision: "A new one", why: "Because" }] }, { sessionRef: `codex session on ${"b".repeat(400)}` }));
    const refs = (ops[0] as unknown as { sourceRefs: string[] }).sourceRefs;
    expect(refs[0]).toHaveLength(280);
    expect(parseLedgerCall({ baseRevision: 1, repo: repoOn(), ops }).ok).toBe(true);
  });

  it("replaces a decision by its ID, in either case", () => {
    expect(opsOf(plan({ decisions: [{ decision: "Accounts later", why: "Pilot first", replaces: "D-3" }] }))[0])
      .toEqual({ type: "decision.supersede", id: "d-3", text: "Accounts later", reason: "Pilot first", sourceRefs: [SESSION] });
    expect(opsOf(plan({ decisions: [{ decision: "Accounts later", why: "Pilot first", replaces: "d-12" }] }))[0]).toMatchObject({ id: "d-12" });
  });

  it("refuses the numbering of the old note, with a hint, before anything is read", () => {
    const result = plan({ decisions: [{ decision: "Accounts later", why: "Pilot first", replaces: "D1" }] });
    expect(errorOf(result)).toBe(windowNumberHint("D1"));
    expect(errorOf(result)).toMatch(/IDs like d-3/);
  });

  it("asks for the active decisions only when a decision is replaced by its words, and then finds it", () => {
    const seal = { decisions: [{ decision: "Accounts later", why: "Pilot first", replaces: "guest checkout" }] };
    expect(plan(seal)).toEqual({ ok: false, needsDecisions: true });
    // By ID it never asks.
    expect(plan({ decisions: [{ decision: "Accounts later", why: "Pilot first", replaces: "d-1" }] }).ok).toBe(true);
    const items = [{ id: "d-4", text: "Receipts are emailed" }, { id: "d-1", text: "Guest checkout only" }];
    expect(opsOf(plan(seal, { decisions: items }))[0]).toMatchObject({ type: "decision.supersede", id: "d-1", text: "Accounts later" });
  });

  it("checks what it can without reading the ledger first", () => {
    const seal = { decisions: [{ decision: "Accounts later", why: "", replaces: "guest checkout" }] };
    expect(errorOf(plan(seal))).toMatch(/^Say why for/);
  });

  it("names the candidates when a reference matches several decisions or none, and says when the list was cut", () => {
    const items = [{ id: "d-2", text: "Use Postgres" }, { id: "d-3", text: "Use Postgres replicas" }, { id: "d-1", text: "Guest checkout only" }];
    expect(resolveDecisionText(items, "use postgres")).toEqual({ ok: true, id: "d-2" });
    const many = resolveDecisionText(items, "use");
    expect(many).toMatchObject({ ok: false });
    expect(many.ok === false && many.error).toBe('"use" matches 2 decisions (d-2 "Use Postgres", d-3 "Use Postgres replicas"); use the decision\'s ID, for example d-2.');
    const none = resolveDecisionText(items, "payments");
    expect(none.ok === false && none.error).toContain('No active decision matches "payments". Decisions: d-2 "Use Postgres"');
    const cut = resolveDecisionText(items, "payments", false);
    expect(cut.ok === false && cut.error).toContain("Only the newest decisions were checked");
    expect(resolveDecisionText([], "payments").ok).toBe(false);
    expect(resolveDecisionText(items, "us")).toMatchObject({ ok: false });
  });

  it("tells < > from the ‹ › the note shows for them, and asks for the ID when the note shows two alike", () => {
    const items = [{ id: "d-2", text: "Render ‹tag› literally" }, { id: "d-1", text: "Render <tag> literally" }];
    expect(resolveDecisionText(items, "render <tag> literally")).toEqual({ ok: true, id: "d-1" });
    expect(resolveDecisionText([items[1]], "Render ‹tag› literally")).toEqual({ ok: true, id: "d-1" });
    const alike = resolveDecisionText(items, "Render ‹tag› literally");
    expect(alike.ok === false && alike.error).toContain("matches 2 decisions (d-2");
  });

  it("does not take a decision or a rule in < > for one on record in ‹ ›", () => {
    const prior = { goal: "Ship", decisions: [{ decision: "Render ‹tag› literally", reason: "Quoted", sourceRefs: [] }], constraints: ["Never print ‹b›"] };
    const sent = (tag: string, rule: string) =>
      opsOf(plan({ decisions: [{ decision: `Render ${tag} literally`, why: "HTML" }], constraints: [`Never print ${rule}`] }, { prior })).map((op) => op.type);
    expect(sent("<tag>", "<b>")).toEqual(["decision.add", "constraint.add", "seal"]);
    expect(sent("‹tag›", "‹b›")).toEqual(["seal"]);
  });

  it("refuses to replace one decision twice in a seal", () => {
    const result = plan({ decisions: [{ decision: "A", why: "x", replaces: "d-1" }, { decision: "B", why: "y", replaces: "d-1" }] });
    expect(errorOf(result)).toBe("d-1 is replaced twice.");
  });
});

describe("constraints, tasks, and blockers", () => {
  it("sends a constraint once, and not one the window already holds", () => {
    const ops = opsOf(plan({ constraints: ["no new PAYMENT provider", "Keep it small", "keep it small"] }));
    expect(ops.filter((op) => op.type === "constraint.add")).toEqual([{ type: "constraint.add", text: "Keep it small" }]);
  });

  it("gives a line in two lists the later list: completed over unverified over open", () => {
    const ops = opsOf(plan({ open: ["Cart totals", "Tax"], unverified: ["cart totals"], completed: ["CART TOTALS"] }));
    expect(ops.filter((op) => op.type === "task.upsert")).toEqual([
      { type: "task.upsert", text: "CART TOTALS", status: "done" },
      { type: "task.upsert", text: "Tax", status: "open" },
    ]);
  });
});

describe("what the ledger does with them", () => {
  /** Run a seal's ops through the real parser, plan, and fold, as a caller that read revision `base`. */
  function save(sim: LedgerSim, seal: Partial<LedgerSealInput>, over: Partial<Parameters<typeof planLedgerSeal>[0]> = {}) {
    const planned = plan(seal, over);
    return sim.accept(opsOf(planned), { base: sim.head });
  }

  it("closes a task that was open when it is listed under completed, and does not count it twice", () => {
    const sim = new LedgerSim();
    save(sim, { open: ["Wire the flag"] }, { prior: null });
    expect(workstreamOf(sim.state(), "main")?.tasks).toMatchObject([{ text: "Wire the flag", status: "open" }]);
    const outcomes = save(sim, { completed: ["wire the flag"] }, { prior: null });
    expect(outcomes.map((item) => item.status)).toEqual(["applied", "merged"]);
    expect(workstreamOf(sim.state(), "main")?.tasks).toMatchObject([{ text: "Wire the flag", status: "done" }]);
  });

  it("adds to the lists and removes nothing that is left out", () => {
    const sim = new LedgerSim();
    save(sim, { completed: ["Cart totals"], unverified: ["Tax"], blockers: ["CI is red"] }, { prior: null });
    save(sim, { completed: ["Receipt email"] }, { prior: null });
    const ws = workstreamOf(sim.state(), "main")!;
    expect(ws.tasks.map((task) => task.text).sort()).toEqual(["Cart totals", "Receipt email", "Tax"]);
    expect(ws.blockers.map((blocker) => blocker.text)).toEqual(["CI is red"]);
  });

  it("makes the tasks of the same save survive a new goal, and moves the old ones out of the note", () => {
    const sim = new LedgerSim();
    save(sim, { goal: "Ship guest checkout", completed: ["Cart totals"], blockers: ["CI is red"] }, { prior: null });
    save(sim, { goal: "Polish the receipt", completed: ["Receipt layout"], blockers: ["Fonts missing"] }, { prior: null });
    const ws = workstreamOf(sim.state(), "main")!;
    expect(ws.goal).toBe("Polish the receipt");
    expect(ws.tasks.map((task) => task.text)).toEqual(["Receipt layout"]);
    expect(ws.blockers.map((blocker) => blocker.text)).toEqual(["Fonts missing"]);
    expect(ws.stale.tasks.map((task) => task.text)).toEqual(["Cart totals"]);
  });

  it("gives a branch its own next action and carries the goal of the workstream it was shown", () => {
    const sim = new LedgerSim();
    sim.accept([decisionAdd("Guest checkout only"), { type: "seal", goal: "Ship guest checkout", nextAction: "Fix rounding" }], { branch: "main" });
    const planned = plan({ nextAction: "Wire the tax table" }, { labeled: true });
    sim.accept(opsOf(planned), { base: sim.head, branch: "feat/tax" });
    const state = sim.state();
    expect(workstreamOf(state, "feat/tax")).toMatchObject({ goal: "Ship guest checkout", nextActions: [{ text: "Wire the tax table" }] });
    expect(workstreamOf(state, "main")).toMatchObject({ goal: "Ship guest checkout", nextActions: [{ text: "Fix rounding" }] });
  });

  it("replaces a decision by its ID: the old one is retired and the new one is active", () => {
    const sim = new LedgerSim();
    sim.accept([decisionAdd("Accounts required")]);
    save(sim, { decisions: [{ decision: "Guest checkout only", why: "Accounts block the pilot", replaces: "d-1" }] }, { prior: null });
    expect(activeItems(sim.state(), "decision").map((item) => item.text)).toEqual(["Guest checkout only"]);
  });

  it("lets a raw op say what the lists cannot: retire a decision, drop a task, resolve a blocker", () => {
    const sim = new LedgerSim();
    sim.accept([decisionAdd("Accounts required")]);
    save(sim, { open: ["Wire the flag"], blockers: ["CI is red"] }, { prior: null });
    save(sim, { ops: [{ type: "decision.retire", id: "d-1", reason: "Out of scope" }, { type: "task.drop", id: "t-1" }, { type: "blocker.resolve", id: "b-1" }] }, { prior: null });
    const state = sim.state();
    expect(activeItems(state, "decision")).toHaveLength(0);
    expect(workstreamOf(state, "main")?.tasks).toHaveLength(0);
    expect(workstreamOf(state, "main")?.blockers).toHaveLength(0);
  });

  it("keeps an op type this ledger does not know in the log and applies the rest of the call", () => {
    const sim = new LedgerSim();
    const outcomes = save(sim, { ops: [{ type: "idea.defer", text: "A canvas, later" }] }, { prior: null });
    expect(outcomes.map((item) => item.status)).toEqual(["applied", "unsupported"]);
  });
});

describe("raw ops", () => {
  it("are nothing when absent, null, or empty", () => {
    for (const ops of [undefined, null, []] as const) expect(opsOf(plan({ ops: ops as unknown as unknown[] }))).toEqual([{ type: "seal", nextAction: "Fix rounding" }]);
  });

  it("must be a list of objects with a type", () => {
    expect(errorOf(plan({ ops: "decision.retire" as unknown as unknown[] }))).toMatch(/^ops must be a list/);
    expect(errorOf(plan({ ops: [42] }))).toMatch(/^ops\[0\] must be an object with a type/);
    expect(errorOf(plan({ ops: [{ id: "d-1" }] }))).toMatch(/^ops\[0\] must be an object with a type/);
  });
});

describe("the check before anything is sent", () => {
  const base = { source: "codex", projectId: "p1", baseRevision: 4, repo: repoOn() };
  const check = (seal: Partial<LedgerSealInput>) => {
    const planned = plan(seal);
    return checkLedgerCall({ ...base, ops: opsOf(planned), labels: planned.ok && "labels" in planned ? planned.labels : [] });
  };

  it("passes a good call and builds the arguments of record_ops with no key and no origin", () => {
    const checked = check({ decisions: [{ decision: "Receipts are emailed", why: "Fewer requests" }] });
    expect(checked.ok).toBe(true);
    if (!checked.ok) return;
    expect(Object.keys(checked.args).sort()).toEqual(["baseRevision", "ops", "projectId", "repo", "source"]);
    expect(checked.args).toMatchObject({ source: "codex", projectId: "p1", baseRevision: 4 });
  });

  it("refuses a secret, naming the item, and sends nothing", () => {
    const checked = check({ decisions: [{ decision: "Use the key AKIAABCDEFGHIJKLMNOP", why: "Because" }] });
    expect(checked).toEqual({ ok: false, error: 'Refused: decision "Use the key AKIAABCDEFGHIJKLMNOP": text looks like an AWS access key. Remove it; Hypher never stores secrets. Nothing was sent. Fix it and seal again.' });
  });

  it("refuses a FILL: placeholder, a text that is too long, and a bad status in a raw op", () => {
    expect(check({ constraints: ["FILL: the rule"] })).toEqual({ ok: false, error: 'Refused: constraint "FILL: the rule": text still contains a FILL: placeholder. Nothing was sent. Fix it and seal again.' });
    const long = check({ constraints: ["x".repeat(281)] });
    expect(long.ok === false && long.error).toMatch(/^Refused: constraint "x+…": text is too long\. Nothing was sent\./);
    const raw = check({ ops: [{ type: "task.upsert", text: "x", status: "finished" }] });
    expect(raw.ok === false && raw.error).toBe("Refused: ops[0] task.upsert: status must be open, unverified, or done. Nothing was sent. Fix it and seal again.");
  });

  it("refuses more than 50 ops and says to save in two parts", () => {
    const many = check({ completed: Array.from({ length: 50 }, (_, index) => `Task ${index}`) });
    expect(many.ok === false && many.error).toBe("Refused: this save would send 51 ops, and one call carries at most 50. Nothing was sent. Save in two parts, the most important first.");
  });

  it("refuses a request that would not fit the route, counted in bytes of the whole request", () => {
    const fat = check({ completed: Array.from({ length: 49 }, (_, index) => `${"é".repeat(270)} ${index}`) });
    expect(fat.ok).toBe(false);
    expect(fat.ok === false && fat.error).toMatch(new RegExp(`^Refused: this save is [\\d,]+ bytes, and one call may carry at most ${LEDGER_CALL_MAX_BYTES.toLocaleString("en-US")}\\. Nothing was sent\\.`));
  });

  it("says the same thing about an error with no op in it", () => {
    expect(explainCallError("baseRevision must be a non-negative integer", [])).toBe("Refused: baseRevision must be a non-negative integer. Nothing was sent. Fix it and seal again.");
  });
});

describe("what the agent is told", () => {
  const labels = ['decision "Use Y"', 'decision "Shared"', "next action", 'task "Cart totals" (done)', "ops[0] decision.retire"];
  const answer = {
    revision: 7,
    branch: "feat/b",
    counts: { applied: 2, merged: 1, disputed: 1, refused: 1 },
    results: [
      { index: 0, type: "decision.supersede", status: "disputed", subject: "d-1", id: "d-9" },
      { index: 1, type: "decision.add", status: "merged", id: "d-4" },
      { index: 2, type: "seal", status: "applied" },
      { index: 3, type: "task.upsert", status: "applied", id: "t-3" },
      { index: 4, type: "decision.retire", status: "refused", reason: "d-77 is not a known decision" },
    ],
    ask: ["Claims on d-1 disagree: d-8 \"X\"; d-9 \"Use Y\". Ask the user which one stands, and do not act on d-1 until they say."],
  };

  it("starts with the revision and the counts, then a line for each op that was not simply applied, then the questions", () => {
    const text = describeLedgerSave({ answer, labels, base: 6, projectName: "Checkout", branch: "feat/b" });
    expect(text.split("\n")).toEqual([
      'Saved ledger revision 7 for "Checkout" (branch feat/b): 2 applied, 1 merged, 1 disputed, 1 refused. Memory did not transfer code.',
      '- decision "Use Y": disputed on d-1; your proposal is d-9',
      '- decision "Shared": merged into d-4',
      "- ops[0] decision.retire: refused. d-77 is not a known decision",
      'Ask the user: Claims on d-1 disagree: d-8 "X"; d-9 "Use Y". Ask the user which one stands, and do not act on d-1 until they say.',
    ]);
  });

  it("says when other changes landed between the revision it read and this one", () => {
    const text = describeLedgerSave({ answer: { ...answer, revision: 9, ask: [] }, labels, base: 6, projectName: "Checkout", branch: "feat/b" });
    expect(text.split("\n").pop()).toBe("Other changes landed since this session read the ledger (revision 6; it is now 9). Run `hypher resume` to read them before you save again.");
    const adjacent = describeLedgerSave({ answer: { ...answer, revision: 7 }, labels, base: 6, projectName: "Checkout", branch: "feat/b" });
    expect(adjacent).not.toContain("Other changes landed");
  });

  it("prints a status it does not know as it came, and an op type the server does not know", () => {
    const text = describeLedgerSave({
      answer: { revision: 3, counts: { applied: 1, deferred: 2, unsupported: 1 }, results: [
        { index: 0, type: "seal", status: "applied" },
        { index: 1, type: "decision.add", status: "deferred", id: "d-5", reason: "later" },
        { index: 2, type: "idea.defer", status: "unsupported" },
      ] },
      labels: ["next action", 'decision "A"', "ops[0] idea.defer"],
      base: 2,
      projectName: "Checkout",
      branch: "main",
    });
    expect(text.split("\n")).toEqual([
      'Saved ledger revision 3 for "Checkout" (branch main): 1 applied, 1 unsupported, 2 deferred. Memory did not transfer code.',
      '- decision "A": deferred d-5. later',
      '- ops[0] idea.defer: not applied. This Hypher does not know the op type "idea.defer"; it is kept in the log.',
    ]);
  });

  it("flattens other agents' words in a line to one line, and says an identical retry added nothing", () => {
    const text = describeLedgerSave({
      answer: { revision: 4, replay: true, counts: { merged: 1 }, results: [{ index: 0, type: "decision.add", status: "merged", id: "d-2", note: "line one\nline two <b>" }] },
      labels: ['decision "A"'],
      base: 1,
      projectName: "Checkout",
      branch: "main",
      extraLines: ["The checks were not recorded: Hypher could not read the working tree hash."],
    });
    expect(text.split("\n")).toEqual([
      'Saved ledger revision 4 for "Checkout" (branch main): 1 merged. Memory did not transfer code. This save was already recorded; nothing was added.',
      "The checks were not recorded: Hypher could not read the working tree hash.",
      '- decision "A": merged into d-2 (line one line two ‹b›)',
    ]);
  });

  it("recognizes a server that has no such tool", () => {
    expect(isUnknownToolError("unknown-tool")).toBe(true);
    expect(isUnknownToolError("Unknown tool: record_ops")).toBe(true);
    expect(isUnknownToolError("Method not found", -32601)).toBe(true);
    expect(isUnknownToolError("baseRevision is above the current revision")).toBe(false);
    expect(isUnknownToolError("tool-call-failed")).toBe(false);
  });
});
