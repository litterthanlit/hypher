/**
 * What `seal` means in a project whose decision ledger is on (M2 slice 6): the CLI's `seal` input (a goal,
 * a next action, decisions with why, constraints, completed, unverified, open, blockers, checks, and raw
 * ops) turned into one `record_ops` call, and the server's answer turned into the words the agent reads.
 * Pure TypeScript with no database, network, Node, Convex, or Next.js, vendored into the CLI
 * (`script/sync-hypher-shared.mjs`) so the hosted tests and the installed copy run the same code.
 *
 * Installed CLIs never update themselves, so what this sends is permanent: it sends only ops the
 * ledger already defines (`ledgerOps.ts`), never an origin, a status, or an approval of its own, and the
 * call is checked locally by `parseLedgerCall` (secrets, `FILL:`, lengths, 50 ops, 25,000 bytes) before
 * anything leaves the machine.
 *
 * The order of the ops follows `planV1Save` in `ledgerV1.ts`: decisions and constraints first, then the
 * `seal` (a new goal moves the branch's old tasks, blockers, and checks out of the note), then the tasks,
 * blockers, and checks this save says stand under it, then any raw ops the agent sent.
 *
 * Lists are additive. A ledger holds more than one save's worth, so leaving a line out of `completed`,
 * `unverified`, `open`, or `blockers` removes nothing. A task is closed by listing it under `completed`,
 * a decision is replaced by naming its ID, a constraint leaves through `retireConstraints`, and anything else is a raw op (`ops`), for example
 * `decision.retire`, `blocker.resolve`, or `task.drop`.
 */
import { noteText, saveQuestionLine } from "./handoffNote";
import { labelBranchRules } from "./branchRule";
import { evidenceFromSeal, namelessDecision, namelessRetirement, whyRetire, type SealInput } from "./handoffSeal";
import { LEDGER_MAX_TEXT, parseLedgerCall, type LedgerRawOp } from "./ledgerOps";
import type { HandoffEvidence, HandoffProposalRead, RepoSnapshot } from "./structuredHandoff";

/** A body larger than this does not fit `/api/mcp` (`MAX_BODY_BYTES` in the route). */
export const LEDGER_CALL_MAX_BYTES = 25_000;

/** The code of the answer a server gives for a project whose ledger is not on (`ledgerNotOnMessage` in ledgerApi.ts). */
export const LEDGER_NOT_ON_CODE = "ledger-not-on";

export type LedgerSealInput = SealInput & {
  /** Tasks that are open: started or planned, not done and not waiting to be checked. */
  open?: string[];
  /** Raw ledger ops (retire, approve, drop, resolve, and any type a later server adds), checked by `parseLedgerCall`. */
  ops?: unknown[];
};

/** An active decision, or constraint, as the read route lists it. */
export type DecisionItem = { id: string; text: string };

export type LedgerSealPlan =
  | { ok: true; ops: LedgerRawOp[]; labels: string[] }
  | { ok: false; needsDecisions: true }
  | { ok: false; needsConstraints: true }
  | { ok: false; error: string };

/** Text as the note shows it, in any case: the note writes ‹ and › for < and >, and an agent copies them back. */
const lower = (value: string) => value.toLowerCase().replace(/</g, "‹").replace(/>/g, "›");
const COPIED = /[‹›]/;

/** True when `text` is what the ledger holds as `stored`: in the same words or, with ‹ or ›, copied from the note. */
function names(text: string, stored: string): boolean {
  const a = text.trim();
  const b = stored.trim();
  return a.toLowerCase() === b.toLowerCase() || (COPIED.test(a) && lower(a) === lower(b));
}

function clean(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function cleanList(values: unknown): string[] {
  return Array.isArray(values) ? values.map(clean).filter(Boolean) : [];
}

/** The first words of a text, for the line that says what became of it. */
function short(text: string, max = 60): string {
  const flat = noteText(text, 400);
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

const DISPLAY_ID = /^d-[1-9]\d{0,8}$/i;
const WINDOW_NUMBER = /^D\d+$/i;
const CONSTRAINT_ID = /^c-[1-9]\d{0,8}$/i;
const CONSTRAINT_WINDOW_NUMBER = /^C\d+$/i;

/** The numbering of the old note (D1, D2…), which a project with a ledger no longer has. */
export function windowNumberHint(ref: string): string {
  return `${ref} is a number from the old note, and decisions in this project have IDs like d-3. Use the ID shown in the note ("d-3: …"), or part of the old decision's words.`;
}

/**
 * The active decision a text names: the exact text, or a unique case-insensitive part of it (three
 * characters or more). Two that the note shows alike need the ID. `items` is newest first, as the read route lists them. When the list was cut at
 * its page size, a partial match cannot be known to be unique. Ask for the ID instead.
 */
export function resolveDecisionText(
  items: DecisionItem[],
  reference: string,
  complete = true,
  noun: "decision" | "constraint" = "decision"
): { ok: true; id: string } | { ok: false; error: string } {
  const ref = reference.trim();
  const wanted = lower(ref);
  const exact = items.filter((item) => names(ref, item.text));
  if (exact.length === 1 || (exact.length && !COPIED.test(ref))) return { ok: true, id: exact[0].id };
  const partial = wanted.length >= 3 ? items.filter((item) => lower(item.text).includes(wanted)) : [];
  if (partial.length === 1 && complete) return { ok: true, id: partial[0].id };
  const list = (rows: DecisionItem[]) => rows.slice(0, 8).map((item) => `${item.id} "${short(item.text, 50)}"`).join(", ") + (rows.length > 8 ? `, and ${rows.length - 8} more` : "");
  if (partial.length > 1) return { ok: false, error: `"${short(ref, 50)}" matches ${partial.length} ${noun}s (${list(partial)}); use the ${noun}'s ID, for example ${partial[0].id}.` };
  const cut = complete ? "" : ` Only the newest ${noun}s were checked; use the ${noun}'s ID (\`hypher resume --full\` lists them).`;
  if (partial.length === 1) return { ok: false, error: `"${short(ref, 50)}" might also match an older ${noun}.${cut}` };
  return { ok: false, error: `No active ${noun} matches "${short(ref, 50)}".${items.length ? ` ${noun === "decision" ? "Decisions" : "Constraints"}: ${list(items)}.` : ` There are no ${noun}s to ${noun === "decision" ? "replace" : "retire"}.`}${cut}` };
}

function fail(error: string): { ok: false; error: string } {
  return { ok: false, error };
}

/**
 * The ops for one seal. Nothing is sent from here. When a decision is replaced by its words, the active
 * decisions are needed to find its ID: the first call answers `needsDecisions`, the caller reads them
 * once and calls again with `decisions`.
 *
 * @param input.prior the window this session resumed from (null when none was kept)
 * @param input.labeled true when the resume was for a branch with no workstream yet: it was shown the most
 *   recently active one, so its goal is carried onto the new branch when the seal gives none
 * @param input.sessionRef the label of this session; it is the source of every decision
 * @param input.now the time of the save; checks are stamped with it rounded down to the minute, so an
 *   identical retry within the minute is the same call
 */
export function planLedgerSeal(input: {
  seal: LedgerSealInput;
  prior: Pick<HandoffProposalRead, "goal" | "decisions" | "constraints"> | null;
  labeled: boolean;
  sessionRef: string;
  tree?: string | null;
  now: number;
  decisions?: DecisionItem[] | null;
  decisionsComplete?: boolean;
  /** Resolve words to IDs, or check a retirement against rules explicitly kept in this save. */
  constraintItems?: DecisionItem[] | null;
  constraintsComplete?: boolean;
  /** The branch of the save, which a branch rule is labeled with. */
  branch?: string;
  /** Hook-captured checks from the local evidence buffer (never from agent input). */
  hookEvidence?: HandoffEvidence[];
}): LedgerSealPlan {
  const { seal, prior } = input;
  const nextAction = clean(seal.nextAction);
  if (!nextAction) return fail("The next action is required: nextAction (in a shell, --next \"…\").");
  const extra = seal.ops === undefined || seal.ops === null ? [] : seal.ops;
  if (!Array.isArray(extra)) return fail("ops must be a list of ledger ops, each an object with a type, for example { \"type\": \"decision.retire\", \"id\": \"d-3\", \"reason\": \"…\" }.");
  for (let index = 0; index < extra.length; index += 1) {
    const op = extra[index] as { type?: unknown } | null;
    if (!op || typeof op !== "object" || Array.isArray(op) || typeof op.type !== "string") {
      return fail(`ops[${index}] must be an object with a type, for example { "type": "decision.retire", "id": "d-3", "reason": "…" }.`);
    }
  }

  // First pass: everything that can be refused without reading the ledger.
  let needsLookup = false;
  for (const raw of seal.decisions ?? []) {
    const text = clean(raw?.decision);
    if (!text) {
      if (clean(raw?.why) || clean(raw?.replaces)) return fail(namelessDecision(clean(raw.why) || clean(raw.replaces)));
      continue;
    }
    if (!clean(raw.why)) return fail(`Say why for "${text}" (--why "…" right after --decision).`);
    const ref = clean(raw.replaces);
    if (!ref || DISPLAY_ID.test(ref)) continue;
    if (WINDOW_NUMBER.test(ref)) return fail(windowNumberHint(ref));
    needsLookup = true;
  }
  if (needsLookup && !input.decisions) return { ok: false, needsDecisions: true };

  const retire = (seal.retireConstraints ?? []).flatMap((raw) => {
    const constraint = clean(raw?.constraint);
    return constraint || clean(raw?.why) ? [{ constraint, why: clean(raw.why) }] : [];
  });
  for (const { constraint, why } of retire) {
    if (!constraint) return fail(namelessRetirement(why));
    if (!why) return fail(whyRetire(constraint));
    if (CONSTRAINT_WINDOW_NUMBER.test(constraint)) {
      return fail(`${constraint} is a number from the old note, and constraints in this project have IDs like c-3. Use the ID shown in the note ("c-3: …"), or part of the constraint's words.`);
    }
  }
  const branchRules = labelBranchRules(cleanList(seal.branchRules), input.branch);
  if (!branchRules.ok) return branchRules;
  const stated = [...cleanList(seal.constraints), ...branchRules.constraints];
  // An ID alone does not say which words it stands for, and a save may not retire a rule it also states.
  const needsWords = retire.length > 0 && (stated.length > 0 || retire.some(({ constraint }) => !CONSTRAINT_ID.test(constraint)));
  if (needsWords && !input.constraintItems) return { ok: false, needsConstraints: true };

  const ops: LedgerRawOp[] = [];
  const labels: string[] = [];
  const push = (op: LedgerRawOp, label: string) => {
    ops.push(op);
    labels.push(label);
  };

  // Decisions. A restatement of one the window already holds changes nothing, as in v1. The session's label is the
  // source of each, cut to the length a source may have (v1 cuts it the same way).
  const sessionRef = clean(input.sessionRef).slice(0, LEDGER_MAX_TEXT);
  const known = (prior?.decisions ?? []).map((item) => item.decision);
  const replaced = new Set<string>();
  for (const raw of seal.decisions ?? []) {
    const text = clean(raw?.decision);
    if (!text) continue;
    const reason = clean(raw.why);
    const ref = clean(raw.replaces);
    const label = `decision "${short(text)}"`;
    if (ref) {
      let id: string;
      if (DISPLAY_ID.test(ref)) {
        id = lower(ref);
      } else {
        const found = resolveDecisionText(input.decisions ?? [], ref, input.decisionsComplete ?? true);
        if (!found.ok) return found;
        id = found.id;
      }
      if (replaced.has(id)) return fail(`${id} is replaced twice.`);
      replaced.add(id);
      push({ type: "decision.supersede", id, text, reason, sourceRefs: [sessionRef] }, label);
    } else {
      if (known.some((stored) => names(text, stored))) continue;
      known.push(text);
      push({ type: "decision.add", text, reason, sourceRefs: [sessionRef] }, label);
    }
  }

  // The ledger keeps a person's constraint and files the retirement as a question; an agent's goes.
  const retired = new Set<string>();
  for (const { constraint, why } of retire) {
    let id = lower(constraint);
    if (!CONSTRAINT_ID.test(constraint)) {
      const found = resolveDecisionText(input.constraintItems ?? [], constraint, input.constraintsComplete ?? true, "constraint");
      if (!found.ok) return found;
      id = found.id;
    }
    if (retired.has(id)) return fail(`${id} is retired twice.`);
    retired.add(id);
    const words = input.constraintItems?.find((item) => lower(item.id) === id)?.text.trim();
    if (stated.length && !words) return fail(`Cannot check ${id} against the rules in this save. Check the ID or retire it separately.`);
    if (words && stated.some((text) => names(text, words))) return fail(`Cannot retire and keep "${words}" in the same save.`);
    push({ type: "constraint.retire", id, reason: why }, `retirement of ${id}`);
  }

  // One the window already holds is not sent again.
  const constraints = [...(prior?.constraints ?? [])];
  for (const text of stated) {
    if (constraints.some((stored) => names(text, stored))) continue;
    constraints.push(text);
    push({ type: "constraint.add", text }, `constraint "${short(text)}"`);
  }

  // The seal. On a branch with no workstream the goal of the one the note showed is carried, so the new
  // workstream has a goal; a goal the agent gives always wins, and without either none is sent.
  const given = clean(seal.goal);
  const goal = given || (input.labeled ? clean(prior?.goal) : "");
  push({ type: "seal", ...(goal ? { goal } : {}), nextAction }, given ? "goal and next action" : "next action");

  // Tasks. The fold matches an active task by its words on this branch and sets its status, so a line
  // under `completed` closes one that was open or unverified. A line in two lists takes the later one.
  const tasks = new Map<string, { text: string; status: "open" | "unverified" | "done" }>();
  for (const text of cleanList(seal.open)) tasks.set(lower(text), { text, status: "open" });
  for (const text of cleanList(seal.unverified)) tasks.set(lower(text), { text, status: "unverified" });
  for (const text of cleanList(seal.completed)) tasks.set(lower(text), { text, status: "done" });
  for (const task of tasks.values()) push({ type: "task.upsert", text: task.text, status: task.status }, `task "${short(task.text)}" (${task.status})`);

  const blockers = new Set<string>();
  for (const text of cleanList(seal.blockers)) {
    if (blockers.has(lower(text))) continue;
    blockers.add(lower(text));
    push({ type: "blocker.add", text }, `blocker "${short(text)}"`);
  }

  // Checks, bound to the tree at the save and stamped to the minute. Hook-captured checks take precedence over duplicate agent reports.
  const stamped = Math.floor(input.now / 60_000) * 60_000;
  const reported = evidenceFromSeal(seal.evidence, input.tree, stamped);
  if (!reported.ok) return fail(reported.error);
  const hooked = (input.hookEvidence ?? []).filter((item) => item.capturedBy === "hook");
  const seenEvidence = new Set<string>();
  // The hook's record is worth more than an agent's report of the same check, but only about the same files.
  // A hook result from before the last edits must not hide the check that was run after them.
  const rerun = new Set(reported.items.map((item) => item.command));
  for (const item of hooked) {
    if (seenEvidence.has(item.command)) continue;
    if (rerun.has(item.command) && input.tree && item.tree !== input.tree) continue;
    seenEvidence.add(item.command);
    push(
      { type: "evidence.record", command: item.command, exitCode: item.exitCode, tree: item.tree, capturedAt: item.capturedAt, capturedBy: "hook" },
      `check "${short(item.command)}" (exit ${item.exitCode})`,
    );
  }
  for (const item of reported.items) {
    if (seenEvidence.has(item.command)) continue;
    seenEvidence.add(item.command);
    push({ type: "evidence.record", command: item.command, exitCode: item.exitCode, tree: item.tree, capturedAt: item.capturedAt }, `check "${short(item.command)}" (exit ${item.exitCode})`);
  }

  // Raw ops last, as the agent wrote them.
  extra.forEach((op, index) => push(op as LedgerRawOp, `ops[${index}] ${noteText((op as { type: string }).type, 40)}`));
  return { ok: true, ops, labels };
}

/** The words for an error `parseLedgerCall` gave about `ops[n]`, said about the item it came from. */
export function explainCallError(error: string, labels: readonly string[]): string {
  const limit = /^A call carries at most (\d+) ops; this one has (\d+)\.$/.exec(error);
  if (limit) {
    return `Refused: this save would send ${limit[2]} ops, and one call carries at most ${limit[1]}. Nothing was sent. Save in two parts, the most important first.`;
  }
  const at = /^ops\[(\d+)\]\.?(.*)$/.exec(error);
  const rest = (at ? at[2] || "is not valid" : error).replace(/\.$/, "");
  const subject = at ? labels[Number(at[1])] ?? `ops[${at[1]}]` : "";
  return `Refused: ${subject ? `${subject}: ` : ""}${rest}. Nothing was sent. Fix it and seal again.`;
}

/**
 * Check the call as the server will: `parseLedgerCall` (secrets, `FILL:`, lengths, at most 50 ops) and the
 * size of the whole request. A refusal is in plain words and nothing is sent.
 */
export function checkLedgerCall(input: {
  source: string;
  projectId: string;
  baseRevision: number;
  idempotencyKey?: string;
  repo: RepoSnapshot;
  ops: LedgerRawOp[];
  labels: readonly string[];
}): { ok: true; ops: LedgerRawOp[]; args: Record<string, unknown> } | { ok: false; error: string } {
  const parsed = parseLedgerCall({
    baseRevision: input.baseRevision,
    ...(input.idempotencyKey !== undefined ? { idempotencyKey: input.idempotencyKey } : {}),
    repo: input.repo,
    ops: input.ops,
  });
  if (!parsed.ok) return fail(explainCallError(parsed.error, input.labels));
  const args = {
    source: input.source,
    projectId: input.projectId,
    baseRevision: input.baseRevision,
    ...(parsed.value.idempotencyKey !== undefined ? { idempotencyKey: parsed.value.idempotencyKey } : {}),
    repo: parsed.value.repo,
    ops: parsed.value.ops,
  };
  // The whole JSON-RPC request counts, not only the arguments.
  const body = JSON.stringify({ jsonrpc: "2.0", id: 1_000_000, method: "tools/call", params: { name: "record_ops", arguments: args } });
  const bytes = new TextEncoder().encode(body).length;
  if (bytes > LEDGER_CALL_MAX_BYTES) {
    return fail(`Refused: this save is ${bytes.toLocaleString("en-US")} bytes, and one call may carry at most ${LEDGER_CALL_MAX_BYTES.toLocaleString("en-US")}. Nothing was sent. Save in two parts, the most important first.`);
  }
  return { ok: true, ops: parsed.value.ops, args };
}

/** True for the answer a server gives when it has no such tool: an older Hypher, with no ledger. */
export function isUnknownToolError(message: string, code?: number): boolean {
  return code === -32601 || /\bunknown[-\s]tool\b|\btool not found\b|\bmethod not found\b/i.test(message);
}

// ---- What the agent is told ------------------------------------------------------------------

type ResultLike = { index: number; type?: string; status: string; id?: string; subject?: string; note?: string; reason?: string; ask?: string };

export type RecordOpsAnswer = {
  revision: number;
  replay?: boolean;
  branch?: string;
  matchedProjectName?: string;
  counts?: Record<string, number>;
  results?: ResultLike[];
  ask?: string[];
};

const KNOWN_STATUSES = ["applied", "merged", "noop", "disputed", "refused", "unsupported"];

function oneLine(text: unknown, max = 240): string {
  return noteText(text ?? "", max);
}

function resultLine(result: ResultLike, label: string): string {
  const note = result.note ? ` (${oneLine(result.note)})` : "";
  switch (result.status) {
    case "merged":
      return `${label}: merged into ${result.id ?? "an existing item"}${note}`;
    case "noop":
      return `${label}: no change${note}`;
    case "disputed":
      return `${label}: disputed${result.subject ? ` on ${oneLine(result.subject, 40)}` : ""}${result.id ? `; your proposal is ${oneLine(result.id, 40)}` : ""}`;
    case "refused":
      return `${label}: refused${result.reason ? `. ${oneLine(result.reason)}` : ""}`;
    case "unsupported":
      return `${label}: not applied. This Hypher does not know the op type "${oneLine(result.type ?? "", 60)}"; it is kept in the log.`;
    default: {
      // A status this copy does not know: said as it came, with whatever the server attached.
      const parts = [result.id, result.subject].filter(Boolean).map((item) => oneLine(item, 40));
      return `${label}: ${oneLine(result.status, 40)}${parts.length ? ` ${parts.join(" ")}` : ""}${result.reason ? `. ${oneLine(result.reason)}` : ""}${note}`;
    }
  }
}

/**
 * The answer to a saved `record_ops` call. It starts with the revision and the counts, then has one line
 * for each op that was not simply applied, then each question for the user, then a line when other
 * writers landed changes between the revision this session read and this save.
 */
export function describeLedgerSave(input: {
  answer: RecordOpsAnswer;
  labels: readonly string[];
  /** The revision this session read, which the save was based on. */
  base: number;
  projectName: string;
  branch: string;
  /** Lines of the CLI's own to add after the summary (for example, that the checks were not recorded). */
  extraLines?: readonly string[];
}): string {
  const { answer } = input;
  const results = answer.results ?? [];
  const counts: Record<string, number> = answer.counts && typeof answer.counts === "object"
    ? { ...answer.counts }
    : results.reduce<Record<string, number>>((all, item) => ({ ...all, [item.status]: (all[item.status] ?? 0) + 1 }), {});
  const order = [...KNOWN_STATUSES, ...Object.keys(counts).filter((status) => !KNOWN_STATUSES.includes(status))];
  const summary = order.filter((status) => (counts[status] ?? 0) > 0).map((status) => `${counts[status]} ${oneLine(status, 40)}`).join(", ") || "no ops";
  const where = `for "${oneLine(input.projectName, 80)}" (branch ${oneLine(answer.branch ?? input.branch, 120)})`;
  const lines = [
    `Saved ledger revision ${answer.revision} ${where}: ${summary}. Memory did not transfer code.${answer.replay ? " This save was already recorded; nothing was added." : ""}`,
    ...(input.extraLines ?? []),
  ];
  for (const result of results) {
    if (result.status === "applied") continue;
    lines.push(`- ${resultLine(result, input.labels[result.index] ?? `ops[${result.index}] ${oneLine(result.type ?? "?", 40)}`)}`);
  }
  for (const question of answer.ask ?? []) lines.push(saveQuestionLine(oneLine(question, 600)));
  if (answer.revision > input.base + 1 && !answer.replay) {
    lines.push(`Other changes landed since this session read the ledger (revision ${input.base}; it is now ${answer.revision}). Run \`hypher resume\` to read them before you save again.`);
  }
  return lines.join("\n");
}
