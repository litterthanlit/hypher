/**
 * The hosted face of the decision ledger (M2 slice 5): what a writer sends to `record_ops`, what it is
 * told back, what the read route returns, and the words around them. Pure TypeScript with no database,
 * network, Node, Convex, or Next.js, so the Convex functions, the routes, the MCP tools, and the tests
 * share one meaning.
 *
 * A writer sends ops and nothing else. It cannot name an origin, a status, or an approval: the server
 * decides those (`agentContext` in ledgerStore.ts), and `readRecordOpsRequest` refuses a request that
 * tries, by name, before anything reaches the ledger.
 */
import { noteText, renderNoHandoffNote } from "./handoffNote";
import type { LedgerDispute, LedgerItem, LedgerState, LedgerWorkstream } from "./ledgerFold";
import { isClosed, latestWorkstream, workstreamOf } from "./ledgerFold";
import { renderLedgerNote, type BranchSave } from "./ledgerNote";
import type { OutcomeRow } from "./ledgerStore";
import { rejectedIdeas, type RejectedIdea } from "./rejectedIdeas";
import { snapshotWithoutLogin } from "./structuredHandoff";

/** What the "N more" lines of the note say to do, so an agent that sees a shortened list knows where the rest is. */
export const LEDGER_READ_HINT = "read them all with the read_ledger tool (HTTP: GET /api/cli/ledger)";
/** The one line of the note that tells a reader this project's ledger is on, and which tools use it. */
export const LEDGER_TOOLS_LINE =
  "Ledger: on for this project. Decisions and constraints have IDs (d-7, c-3). Send small changes with the record_ops tool, based on this revision; read every item with the read_ledger tool.";

export type RecordOpsRequest = {
  projectId?: string;
  /** The writing agent, as the other agent writes name it: claude-code, codex, cursor. */
  source: string;
  /** What `parseLedgerCall` checks: `baseRevision`, `idempotencyKey`, `repo`, `ops`. */
  call: { baseRevision: unknown; idempotencyKey?: unknown; repo: unknown; ops: unknown };
};

const REQUEST_KEYS = ["projectId", "source", "baseRevision", "idempotencyKey", "repo", "ops"];
/** Names a writer might try. They get a specific answer, because the reason matters more than the key. */
const AUTHORITY_KEYS = ["origin", "status", "approved", "approvedBy", "approval", "human", "standing", "verifiedCaptureRef"];
const MAX_SOURCE = 120;

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/**
 * The shape of a `record_ops` request, apart from the ops themselves (those are checked by
 * `parseLedgerCall`, inside the same transaction that appends them): an optional project, the writing
 * agent, and the call. Anything else is refused, and a writer's attempt to set origin, status, or
 * approval is refused with the reason.
 */
export function readRecordOpsRequest(input: unknown): { ok: true; value: RecordOpsRequest } | { ok: false; error: string } {
  if (!isObject(input)) return { ok: false, error: "record_ops needs an object with source, baseRevision, repo, and ops." };
  for (const key of Object.keys(input)) {
    if (AUTHORITY_KEYS.includes(key)) {
      return { ok: false, error: `${key} is not allowed. A writer never sets origin, status, or approval; Hypher decides them. To approve a decision, cite a capture the user pinned as a decision in a decision.approve op.` };
    }
    if (!REQUEST_KEYS.includes(key)) return { ok: false, error: `${key} is not allowed` };
  }
  const source = typeof input.source === "string" ? input.source.trim() : "";
  if (!source) return { ok: false, error: "source is required: name this agent (claude-code, codex, or cursor)." };
  if (source.length > MAX_SOURCE || /[\r\n]/.test(source)) return { ok: false, error: "source must be one short line" };
  let projectId: string | undefined;
  if (input.projectId !== undefined) {
    if (typeof input.projectId !== "string" || !input.projectId.trim()) return { ok: false, error: "projectId must be a string" };
    projectId = input.projectId.trim();
  }
  return {
    ok: true,
    value: {
      ...(projectId ? { projectId } : {}),
      source,
      call: {
        baseRevision: input.baseRevision,
        ...(input.idempotencyKey !== undefined ? { idempotencyKey: input.idempotencyKey } : {}),
        repo: input.repo,
        ops: input.ops,
      },
    },
  };
}

/**
 * Who wrote an op, for the log: the agent the writer named, and the client and its version from the
 * `user-agent` header (`hypher-cli/0.1.8`), so the day the v1 view can stop is a measurement. Both are
 * the caller's own words about itself and decide nothing.
 */
export function actorFor(source: string, userAgent?: string): { agent: string; client?: string; clientVersion?: string } {
  const match = userAgent ? /^([A-Za-z][\w.-]{0,39})\/([\w.+-]{1,40})/.exec(userAgent.trim()) : null;
  return { agent: source, ...(match ? { client: match[1], clientVersion: match[2] } : {}) };
}

/** The plain answer when a project's ledger is not on. Nothing was written, and the save path stays what it was. */
export function ledgerNotOnMessage(mode: string, what: "record_ops" | "read_ledger"): string {
  const shadow = mode === "shadow" ? " In shadow the ledger follows saves made the other way, so a second writer would break it." : "";
  return what === "record_ops"
    ? `Nothing was recorded. This project's decision ledger is not on (mode ${mode}), and record_ops applies only when the handoff note says the ledger is on.${shadow} Save with post_agent_event (a proposal), or \`hypher seal\`, as before.`
    : `This project's decision ledger is not on (mode ${mode}), so there is no ledger to read. Resume with prepare_handoff and save with post_agent_event, or \`hypher resume\` and \`hypher seal\`, as before.`;
}

const PAYLOAD_KEYS = ["source", "projectId", "recordOps"];
const OTHER_COMMANDS = ["proposal", "expectedBaseRevision", "idempotencyKey", "resume", "acknowledge"];

/**
 * `POST /api/agent/events` carries `record_ops` as `{ source, projectId?, recordOps: { baseRevision,
 * idempotencyKey?, repo, ops } }`: `repo` inside `recordOps` is the writer's working-tree metadata, which
 * is why the call is nested (an event's own `repo` is a string). Null when the payload is not one; an
 * error when it mixes `recordOps` with another command or with fields an event has.
 */
export function readRecordOpsPayload(payload: unknown): null | { ok: true; request: Record<string, unknown> } | { ok: false; error: string } {
  if (!isObject(payload) || !("recordOps" in payload)) return null;
  for (const key of Object.keys(payload)) {
    if (OTHER_COMMANDS.includes(key)) return { ok: false, error: `Send recordOps alone: ${key} is a different command.` };
    if (!PAYLOAD_KEYS.includes(key)) return { ok: false, error: `${key} is not allowed with recordOps` };
  }
  if (!isObject(payload.recordOps)) return { ok: false, error: "recordOps must be an object with baseRevision, repo, and ops." };
  return {
    ok: true,
    request: {
      ...payload.recordOps,
      ...(payload.source !== undefined ? { source: payload.source } : {}),
      ...(payload.projectId !== undefined ? { projectId: payload.projectId } : {}),
    },
  };
}

// ---- What a writer is told -------------------------------------------------------------------

export const OP_STATUSES = ["applied", "merged", "noop", "disputed", "refused", "unsupported"] as const;
export type OpResultStatus = (typeof OP_STATUSES)[number];

export type OpResult = {
  index: number;
  type: string;
  status: OpResultStatus;
  /** The item the op created, merged into, or touched. */
  id?: string;
  /** For a dispute, the item or next action in dispute. */
  subject?: string;
  note?: string;
  reason?: string;
  /** For a dispute, what to ask the user. */
  ask?: string;
};

export type DisputeView = {
  id: string;
  subject: string;
  cause: string;
  claims: Array<{ kind: string; origin: string; reason: string; itemId?: string; text?: string; by?: string }>;
  ask: string;
};

type DisputeLike = { cause: string; claims: Array<{ kind: string; origin: string; reason: string; itemId?: string | null; text?: string | null; by?: string }> };

function claimWords(claim: DisputeLike["claims"][number]): string {
  const reason = claim.reason ? ` (${noteText(claim.reason, 100)})` : "";
  if (claim.kind === "retire") return `a retirement${reason}`;
  if (claim.kind === "amend") return `a new reason "${noteText(claim.reason, 100)}"`;
  return `${claim.itemId ?? "a replacement"}${claim.text ? ` "${noteText(claim.text, 100)}"` : ""}`;
}

/** What to ask the user about one dispute. Hypher's wording, with agent text flattened to one line. */
export function askAboutDispute(subject: string, dispute?: DisputeLike | null): string {
  if (!dispute) {
    return `Ask the user about ${subject} before acting on it. This change was not applied, and no question about it is open now: ${subject} may have been replaced or retired already. Read the current decisions first, and change the one that stands.`;
  }
  const claims = dispute.claims.map(claimWords).join("; ");
  if (dispute.cause === "contested") {
    return `Claims on ${subject} disagree: ${claims}. Ask the user which one stands, and do not act on ${subject} until they say.`;
  }
  return `${subject} stays in force. A change from a lower standing than its own was held: ${claims}. Ask the user whether it should stand, and do not act on the change until they say.`;
}

export type RecordOpsCounts = Record<OpResultStatus, number>;

/**
 * Each op with what became of it, in the order sent. `disputes` are the open disputes by subject, read
 * after the call, so the question to ask the user names the competing claims.
 */
export function describeResults(
  ops: ReadonlyArray<{ type?: unknown }>,
  outcomes: ReadonlyArray<OutcomeRow>,
  disputes: ReadonlyMap<string, DisputeLike> = new Map()
): { results: OpResult[]; counts: RecordOpsCounts; ask: string[] } {
  const counts = Object.fromEntries(OP_STATUSES.map((status) => [status, 0])) as RecordOpsCounts;
  const ask: string[] = [];
  const results = ops.map((op, index): OpResult => {
    const outcome = outcomes[index];
    const type = typeof op.type === "string" ? op.type : "";
    const status = outcome && (OP_STATUSES as readonly string[]).includes(outcome.status) ? (outcome.status as OpResultStatus) : "refused";
    counts[status] += 1;
    const base: OpResult = {
      index,
      type,
      status,
      ...(outcome?.id ? { id: outcome.id } : {}),
      ...(outcome?.subject ? { subject: outcome.subject } : {}),
      ...(outcome?.note ? { note: outcome.note } : {}),
      ...(outcome?.reason ? { reason: outcome.reason } : {}),
    };
    if (!outcome) return { ...base, reason: "no result was recorded for this op" };
    if (status === "disputed") {
      const question = askAboutDispute(outcome.subject ?? "", disputes.get(outcome.subject ?? ""));
      if (!ask.includes(question)) ask.push(question);
      return { ...base, ask: question };
    }
    return base;
  });
  return { results, counts, ask };
}

function resultLine(result: OpResult): string {
  const at = `ops[${result.index}] ${noteText(result.type, 60) || "?"}`;
  const note = result.note ? ` (${noteText(result.note, 160)})` : "";
  switch (result.status) {
    case "applied":
      return `${at}: applied${result.id ? ` ${result.id}` : ""}${note}`;
    case "merged":
      return `${at}: merged into ${result.id ?? "an existing item"}${note}`;
    case "noop":
      return `${at}: no change${note}`;
    case "disputed":
      return `${at}: disputed${result.subject ? ` on ${result.subject}` : ""}${result.id ? `; your proposal is ${result.id}` : ""}. ${result.ask ?? ""}`.trim();
    case "refused":
      return `${at}: refused. ${noteText(result.reason ?? "", 240)}`.trim();
    default:
      return `${at}: not applied. This server does not know the op type "${noteText(result.type, 60)}"; it is kept in the log.`;
  }
}

const RESULT_LINES_SHOWN = 30;

/** The words of a `record_ops` answer: the new revision first, then one line per op, then what to ask the user. */
export function recordOpsText(answer: {
  revision: number;
  replay: boolean;
  projectName?: string;
  branch?: string;
  results: OpResult[];
  counts: RecordOpsCounts;
  ask: string[];
}): string {
  const parts = OP_STATUSES.filter((status) => answer.counts[status] > 0).map((status) => `${answer.counts[status]} ${status}`);
  const where = `${answer.projectName ? ` for ${noteText(answer.projectName, 80)}` : ""}${answer.branch ? ` (branch ${noteText(answer.branch, 120)})` : ""}`;
  const lines = [
    answer.replay
      ? `This call was already recorded as revision ${answer.revision}${where}; nothing was added.`
      : `Recorded revision ${answer.revision}${where}: ${parts.join(", ") || "no ops"}.`,
    ...answer.results.slice(0, RESULT_LINES_SHOWN).map((result) => `- ${resultLine(result)}`),
    ...(answer.results.length > RESULT_LINES_SHOWN ? [`- … ${answer.results.length - RESULT_LINES_SHOWN} more results in the structured answer`] : []),
    ...answer.ask.filter((question) => !answer.results.some((result) => result.ask === question)).map((question) => `- ${question}`),
    `Use revision ${answer.revision} as baseRevision for your next record_ops call.`,
  ];
  return lines.join("\n");
}

/** The Pulse writeback row for an accepted call: a title and a body, both short and about the ops, not their words. */
export function ledgerEventSummary(input: {
  revision: number;
  branch: string;
  counts: RecordOpsCounts;
  results: OpResult[];
}): { title: string; body: string } {
  const parts = OP_STATUSES.filter((status) => input.counts[status] > 0).map((status) => `${input.counts[status]} ${status}`);
  const title = `Ledger update, revision ${input.revision}: ${parts.join(", ") || "no ops"}`.slice(0, 200);
  const lines = input.results.slice(0, 20).map((result) => `${result.type || "?"}: ${result.status}${result.id ? ` ${result.id}` : result.subject ? ` ${result.subject}` : ""}`);
  const more = input.results.length > 20 ? [`… ${input.results.length - 20} more ops`] : [];
  return {
    title,
    body: [`Recorded through record_ops on branch ${noteText(input.branch, 120)}. Ledger revision ${input.revision}.`, ...lines, ...more].join("\n").slice(0, 4_000),
  };
}

// ---- The read route --------------------------------------------------------------------------

export const READ_SECTIONS = ["all", "items", "disputes", "workstreams"] as const;
export type ReadSection = (typeof READ_SECTIONS)[number];

export const LEDGER_READ_DEFAULT_LIMITS = { items: 25, disputes: 25, workstreams: 10 } as const;
export const LEDGER_READ_MAX_LIMITS = { items: 100, disputes: 100, workstreams: 25 } as const;

export type LedgerReadQuery = {
  projectId?: string;
  repository?: string;
  /** The reader's branch: its workstream is shown first and the note is written for it. */
  branch?: string;
  section: ReadSection;
  kind?: "decision" | "constraint";
  includeRetired: boolean;
  cursor?: string;
  limit?: number;
};

const READ_KEYS = ["projectId", "repository", "branch", "section", "kind", "includeRetired", "cursor", "limit"];

function optionalText(value: unknown, field: string, max: number): { ok: true; value?: string } | { ok: false; error: string } {
  if (value === undefined || value === null || value === "") return { ok: true };
  if (typeof value !== "string" || value.length > max || /[\r\n]/.test(value)) return { ok: false, error: `${field} must be one short line` };
  return { ok: true, value: value.trim() };
}

/** The arguments of `read_ledger` and the query string of `GET /api/cli/ledger` (strings are read as numbers and booleans). */
export function readLedgerQuery(input: unknown): { ok: true; value: LedgerReadQuery } | { ok: false; error: string } {
  if (!isObject(input)) return { ok: false, error: "read_ledger needs an object" };
  for (const key of Object.keys(input)) if (!READ_KEYS.includes(key)) return { ok: false, error: `${key} is not allowed` };
  const text: Record<string, string | undefined> = {};
  for (const [field, max] of [["projectId", 200], ["repository", 200], ["branch", 200], ["cursor", 40]] as const) {
    const read = optionalText(input[field], field, max);
    if (!read.ok) return read;
    text[field] = read.value;
  }
  const section = input.section === undefined || input.section === "" ? "all" : input.section;
  if (typeof section !== "string" || !(READ_SECTIONS as readonly string[]).includes(section)) {
    return { ok: false, error: `section must be one of ${READ_SECTIONS.join(", ")}` };
  }
  const kind = input.kind === undefined || input.kind === "" ? undefined : input.kind;
  if (kind !== undefined && kind !== "decision" && kind !== "constraint") return { ok: false, error: "kind must be decision or constraint" };
  const retired = input.includeRetired;
  if (retired !== undefined && retired !== true && retired !== false && retired !== "true" && retired !== "false" && retired !== "1" && retired !== "0") {
    return { ok: false, error: "includeRetired must be true or false" };
  }
  let limit: number | undefined;
  if (input.limit !== undefined && input.limit !== "") {
    const parsed = typeof input.limit === "string" && /^\d{1,4}$/.test(input.limit) ? Number(input.limit) : input.limit;
    if (typeof parsed !== "number" || !Number.isInteger(parsed) || parsed < 1) return { ok: false, error: "limit must be a positive whole number" };
    limit = parsed;
  }
  if (text.cursor !== undefined) {
    if (section === "all") return { ok: false, error: "A cursor continues one list: name the section (items, disputes, or workstreams) it came from." };
    if (!(section === "items" ? /^s:\d{1,12}$/ : /^o:\d{1,6}$/).test(text.cursor)) return { ok: false, error: `cursor is not one this server gave for ${section}` };
  }
  return {
    ok: true,
    value: {
      ...(text.projectId ? { projectId: text.projectId } : {}),
      ...(text.repository ? { repository: text.repository } : {}),
      ...(text.branch ? { branch: text.branch } : {}),
      section: section as ReadSection,
      ...(kind ? { kind } : {}),
      includeRetired: retired === true || retired === "true" || retired === "1",
      ...(text.cursor ? { cursor: text.cursor } : {}),
      ...(limit !== undefined ? { limit } : {}),
    },
  };
}

export type LedgerItemView = {
  id: string;
  kind: string;
  text: string;
  reason?: string;
  status: string;
  origin: string;
  sourceRefs: string[];
  supersedes?: string;
  supersededBy: string[];
  retiredReason?: string;
  /** The user turned this suggestion down and has not stood behind the same words since. No reason when they gave none. */
  rejected?: { reason?: string };
  approvedVia?: string;
  disputedWith: string[];
  branch: string;
  revision: number;
};

export type WorkstreamView = {
  branch: string;
  closed?: true;
  /** True for the branch the reader named. */
  current: boolean;
  goal?: string;
  goals: Array<{ text: string; by?: string }>;
  nextActions: Array<{ text: string; by?: string }>;
  tasks: Array<{ id: string; text: string; status: string }>;
  blockers: Array<{ id: string; text: string }>;
  evidence: Array<{ command: string; exitCode: number; tree: string; capturedBy: string; capturedAt: number }>;
  repo?: { repository?: string; branch: string; commit: string; dirty: boolean };
  lastRevision: number;
};

export type Page<T> = { total: number; returned: number; next: string | null; list: T[] };

function itemView(item: LedgerItem, rejected?: RejectedIdea): LedgerItemView {
  return {
    id: item.id,
    kind: item.kind,
    text: item.text,
    ...(item.reason ? { reason: item.reason } : {}),
    status: item.status,
    origin: item.origin,
    sourceRefs: [...item.sourceRefs],
    ...(item.supersedes ? { supersedes: item.supersedes } : {}),
    supersededBy: [...item.supersededBy],
    ...(item.retiredReason ? { retiredReason: item.retiredReason } : {}),
    ...(rejected ? { rejected: rejected.reason ? { reason: rejected.reason } : {} } : {}),
    ...(item.approvedVia ? { approvedVia: item.approvedVia } : {}),
    disputedWith: [...item.disputedWith],
    branch: item.branch,
    revision: item.revision,
  };
}

function disputeView(dispute: LedgerDispute): DisputeView {
  return {
    id: dispute.id,
    subject: dispute.subject,
    cause: dispute.cause,
    claims: dispute.claims.map((claim) => ({
      kind: claim.kind,
      origin: claim.origin,
      reason: claim.reason,
      ...(claim.itemId ? { itemId: claim.itemId } : {}),
      ...(claim.text ? { text: claim.text } : {}),
      ...(claim.by ? { by: claim.by } : {}),
    })),
    ask: askAboutDispute(dispute.subject, dispute),
  };
}

function workstreamView(ws: LedgerWorkstream, current: boolean): WorkstreamView {
  if (isClosed(ws)) return {
    branch: ws.branch, current, closed: true, goals: [], nextActions: [], tasks: [], blockers: [], evidence: [], lastRevision: ws.lastRevision,
  };
  return {
    branch: ws.branch,
    current,
    ...(ws.goal ? { goal: ws.goal } : {}),
    goals: ws.goals.map((claim) => ({ text: claim.text, ...(claim.by ? { by: claim.by } : {}) })),
    nextActions: ws.nextActions.map((claim) => ({ text: claim.text, ...(claim.by ? { by: claim.by } : {}) })),
    tasks: ws.tasks.map((task) => ({ id: task.id, text: task.text, status: task.status })),
    blockers: ws.blockers.map((blocker) => ({ id: blocker.id, text: blocker.text })),
    evidence: ws.evidence.map((item) => ({ command: item.command, exitCode: item.exitCode, tree: item.tree, capturedBy: item.capturedBy, capturedAt: item.capturedAt })),
    ...(ws.repo ? { repo: snapshotWithoutLogin(ws.repo) } : {}),
    lastRevision: ws.lastRevision,
  };
}

function limitFor(query: LedgerReadQuery, list: keyof typeof LEDGER_READ_DEFAULT_LIMITS): number {
  // An explicit limit applies to the one list a `section` names; the overview uses each list's default.
  const asked = query.section === list ? query.limit : undefined;
  return Math.min(asked ?? LEDGER_READ_DEFAULT_LIMITS[list], LEDGER_READ_MAX_LIMITS[list]);
}

function offsetOf(query: LedgerReadQuery, list: ReadSection): number {
  return query.section === list && query.cursor ? Number(query.cursor.slice(2)) : 0;
}

export type LedgerRead = {
  /** Do not carry another branch's goal into a branch the owner has closed. */
  branchClosed?: true;
  revision: number;
  branch: string;
  counts: { decisions: number; constraints: number; retired: number; disputes: number; workstreams: number };
  /** The budgeted note for the reader's branch. Only in the overview, and only on its first page. */
  note?: string;
  items?: Page<LedgerItemView>;
  disputes?: Page<DisputeView>;
  workstreams?: Page<WorkstreamView>;
};

/**
 * The ledger as the read route returns it. The overview (`section: all`) has the note and the first page
 * of each list; `items`, `disputes`, and `workstreams` return one list, with a cursor to continue it.
 *
 * Items are newest first by position in the log, so a cursor (`s:<seq>`: the items before that one) keeps
 * its place when new items arrive. Disputes and workstreams are short, so their cursor is an offset
 * (`o:<n>`). Retired items are left out unless asked for; nothing is ever left out of the lists to
 * make room, only paged.
 */
export function buildLedgerRead(
  state: LedgerState,
  meta: { revision: number; now: number; branchSave?: BranchSave | null; fallbackBranch: string; repository?: string },
  query: LedgerReadQuery
): LedgerRead {
  const latest = latestWorkstream(state);
  const branch = query.branch ?? latest?.branch ?? meta.fallbackBranch;
  // An installed CLI switching branches asks for this exact list. A missing row means a new
  // branch that inherits the previous goal, so return a closed marker there and nowhere else.
  const workstreams = state.workstreams.filter(ws => !isClosed(ws) || (query.section === "workstreams" && ws.branch === query.branch));
  const active = state.items.filter((item) => item.status !== "retired");
  const counts = {
    decisions: active.filter((item) => item.kind === "decision").length,
    constraints: active.filter((item) => item.kind === "constraint").length,
    retired: state.items.length - active.length,
    disputes: state.disputes.length,
    workstreams: workstreams.length,
  };
  const out: LedgerRead = { revision: meta.revision, branch, counts };
  if (query.branch && isClosed(workstreamOf(state, query.branch))) out.branchClosed = true;
  const all = query.section === "all";
  if (all && !query.cursor) {
    out.note = state.opSeq === 0 ? renderNoHandoffNote({ repository: meta.repository, now: meta.now, lines: [LEDGER_TOOLS_LINE] }) : renderLedgerNote({
      state,
      branch,
      revision: meta.revision,
      now: meta.now,
      branchSave: meta.branchSave,
      readHint: LEDGER_READ_HINT,
      ledgerTools: LEDGER_TOOLS_LINE,
    });
  }
  if (all || query.section === "items") {
    const limit = limitFor(query, "items");
    const before = query.section === "items" && query.cursor ? Number(query.cursor.slice(2)) : Infinity;
    const matching = state.items
      .filter((item) => (query.includeRetired || item.status !== "retired") && (!query.kind || item.kind === query.kind))
      .sort((a, b) => b.seq - a.seq);
    const rest = matching.filter((item) => item.seq < before);
    const list = rest.slice(0, limit);
    const rejected = new Map(rejectedIdeas(state).map((idea) => [idea.id, idea]));
    out.items = {
      total: matching.length,
      returned: list.length,
      next: rest.length > list.length ? `s:${list[list.length - 1].seq}` : null,
      list: list.map((item) => itemView(item, rejected.get(item.id))),
    };
  }
  if (all || query.section === "disputes") {
    const limit = limitFor(query, "disputes");
    const from = offsetOf(query, "disputes");
    const ordered = [...state.disputes].sort((a, b) => a.id.localeCompare(b.id, "en", { numeric: true }));
    const list = ordered.slice(from, from + limit);
    out.disputes = { total: ordered.length, returned: list.length, next: from + list.length < ordered.length ? `o:${from + list.length}` : null, list: list.map(disputeView) };
  }
  if (all || query.section === "workstreams") {
    const limit = limitFor(query, "workstreams");
    const from = offsetOf(query, "workstreams");
    // The reader's branch first, then the most recently active.
    const ordered = workstreams.sort((a, b) => Number(b.branch === branch) - Number(a.branch === branch) || b.lastSeq - a.lastSeq);
    const list = ordered.slice(from, from + limit);
    out.workstreams = {
      total: ordered.length,
      returned: list.length,
      next: from + list.length < ordered.length ? `o:${from + list.length}` : null,
      list: list.map((ws) => workstreamView(ws, ws.branch === branch)),
    };
  }
  return out;
}

/** The words of a `read_ledger` answer: the note when there is one, then what else the answer holds and how to continue. */
export function ledgerReadText(read: LedgerRead): string {
  const lists: string[] = [];
  for (const [name, page] of [["items", read.items], ["disputes", read.disputes], ["workstreams", read.workstreams]] as const) {
    if (!page) continue;
    lists.push(`${name}: ${page.returned} of ${page.total}${page.next ? ` (more: section ${name}, cursor ${page.next})` : ""}`);
  }
  // The overview's note already says the important parts; a page of one list is listed so a client that forwards only text sees it.
  const lines = read.note
    ? []
    : [
        ...(read.items?.list ?? []).map((item) => {
          const standing = item.rejected ? "rejected or retired by the user" : `${item.status}${item.origin === "human" ? ", human-sourced" : ""}`;
          const reason = item.rejected ? item.rejected.reason : item.reason;
          return `- ${item.id} [${standing}] ${noteText(item.text, 280)}${reason ? `, because ${noteText(reason, 280)}` : item.rejected ? " (no reason given)" : ""}`;
        }),
        ...(read.disputes?.list ?? []).map((dispute) => `- ${dispute.subject}: ${dispute.ask}`),
        ...(read.workstreams?.list ?? []).map((ws) => {
          if (ws.closed) return `- ${noteText(ws.branch, 120)} (closed)`;
          const next = ws.nextActions.map((claim) => noteText(claim.text, 160)).join(" | ") || "none recorded";
          return `- ${noteText(ws.branch, 120)}${ws.current ? " (the branch asked about)" : ""}: goal ${noteText(ws.goal ?? ws.goals.map((claim) => claim.text).join(" | ") ?? "", 200) || "none recorded"}; next ${next}; ${ws.tasks.length} tasks, ${ws.blockers.length} blockers`;
        }),
      ];
  return [
    read.note ?? `Ledger revision ${read.revision}, branch ${noteText(read.branch, 120)}.`,
    "",
    `Structured answer: ${lists.join("; ") || "no lists"}.`,
    ...lines,
  ].join("\n");
}
