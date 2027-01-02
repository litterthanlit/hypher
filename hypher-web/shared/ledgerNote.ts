/**
 * The note for the decision ledger (M2 slice 2): constraints, open disputes, decisions the user approved or
 * wrote, ideas they turned down, then decisions agents reported, the latest first, until the note budget is
 * used; what does not fit is counted in one "N more" line. Any other retired item appears only as "Replaces
 * d-7". What the user decided without the last writer on the reader's branch knowing is marked. Pure
 * TypeScript with no database, network, or Node. The hosted server renders it (slice 5) for a project whose
 * ledger mode is `on`.
 *
 * Agent-written text goes through the existing note's `noteText`, inside the same frame, so no value can
 * close the frame or pass as a user or system message.
 */
import { hiddenRulesNote, rulesForBranch } from "./branchRule";
import {
  describeCheckpoint,
  describeEvidence,
  describeOldNote,
  describeVerdict,
  EMPTY_EVIDENCE_LINE,
  formatAge,
  NOTE_BUDGET,
  NOTE_CHAR_LIMIT,
  NOTE_FIRST_REPLY,
  NOTE_FRAME_CLOSE,
  NOTE_FRAME_OPEN,
  NOTE_PREAMBLE,
  NOTHING_SAVED_NEXT,
  noteText,
  type NoteCheckpoint,
  type NoteVerdict,
} from "./handoffNote";
import {
  activeItems,
  isClosed,
  isUnseen,
  latestWorkstream,
  workstreamOf,
  type DisputeClaim,
  type LedgerDispute,
  type LedgerItem,
  type LedgerState,
} from "./ledgerFold";
import { NO_ACTIVE_WORK } from "./ledgerV1";
import { describeOtherWork, MAX_BRANCHES, type OtherWork } from "./otherWork";
import { rejectedIdeas, type RejectedIdea } from "./rejectedIdeas";
import { wordsKey } from "./structuredHandoff";

/** The v1 note's budget, so the two notes cannot drift apart. */
export const LEDGER_NOTE_BUDGET = NOTE_BUDGET;

/** A capped history lookup can bound the last possible save without knowing its date or author. */
export type BranchSave =
  | {
      at: number;
      agent?: string;
      /** The save's revision and the one its writer had read, which say what the user decided without that writer knowing. */
      call?: { revision: number; baseRevision: number };
      /** The files and checks the save speaks for. `tree` is the hash of all files, known only when some were uncommitted. */
      covers?: { commit: string; tree?: string; checks: Array<{ command: string; exitCode: number; tree: string }> };
      possibleAt?: never;
    }
  | { possibleAt: number; at?: never; agent?: never; call?: never; covers?: never };

export type LedgerNoteInput = {
  state: LedgerState;
  /** The reader's branch. With no workstream there, the most recently active one is shown, labeled. */
  branch: string;
  revision: number;
  now: number;
  /** The server supplies the save of the job shown. Null means no known save on that branch. */
  branchSave?: BranchSave | null;
  /** Explicit metadata for older direct callers. Never infer the save from a goal change. */
  from?: string;
  savedAt?: number;
  /** The local truth check. Absent on the server, which cannot see the working tree. */
  verdict?: NoteVerdict | null;
  currentTree?: string | null;
  checkpoint?: NoteCheckpoint | null;
  /** How to acknowledge, for example "call the `acknowledge` tool". */
  acknowledge?: string | null;
  /** How to read everything that did not fit: the server names its read route (`LEDGER_READ_HINT` in ledgerApi.ts). */
  readHint?: string | null;
  /**
   * One line of Hypher's own that tells a reader this project's ledger is on and which tools use it. The
   * hosted server sets it, so an agent learns from the note itself that `record_ops` applies here; a note
   * rendered without it (the CLI's, today) is as it was.
   */
  ledgerTools?: string | null;
  /** Other agents seen in this project, for a reader who is about to start (`findOtherWork`). */
  otherWork?: OtherWork;
  /** How many of `otherWork.branches` to list. */
  otherBranches?: number;
  /** True when the served note came from web captures/cold start before any Git checkout was observed. */
  unanchored?: boolean;
};

type Piece = { id: string; text: string };

/** What the user decided that an agent may not know. */
type News = {
  /** What they turned down. */
  ideas: RejectedIdea[];
  /** The last save of the reader's own branch, when that is the job shown and its revisions are known. What came after it is marked. */
  save?: BranchSave["call"];
};

/** The groups of pieces a note is filled with, in the order they are taken. */
const GROUPS = ["constraints", "disputes", "decided", "rejected", "reported"] as const;
type Take = Record<(typeof GROUPS)[number], number>;
const NONE: Take = { constraints: 0, disputes: 0, decided: 0, rejected: 0, reported: 0 };

const MORE_IDS_SHOWN = 5;
/** Enough for what an agent is likely to propose again. A user who retires many old reports does not fill every note. */
const REJECTED_SHOWN = 10;

function standingLabel(item: LedgerItem): string {
  return item.status === "approved" ? "approved; pinned decision" : item.origin === "human" ? "human-sourced" : "agent report";
}

/** Marks what the user decided without this branch's last writer knowing, because the code here may not follow it yet. */
function newsFor(branch: string, save: NonNullable<BranchSave["call"]>, item: LedgerItem): string {
  const since = item.standingSince;
  if (since === null) return "";
  // An agent's item has the branch it was recorded on. One the user wrote on the web has whichever branch saved last.
  const source = item.origin === "agent" || since > item.revision ? item.branch : null;
  if (source === branch) return since > save.revision ? "; approved since this branch's last save" : "";
  return isUnseen(save, since) ? `; new to this branch${source === null ? "" : `, from ${noteText(source, 120)}`}` : "";
}

function who(claim: DisputeClaim): string {
  return claim.by ? noteText(claim.by, 40) : claim.origin === "human" ? "a human-sourced op" : "an agent";
}

function describeClaim(claim: DisputeClaim, max: number, contested: boolean): string {
  const reason = claim.reason ? ` (${noteText(claim.reason, max)})` : "";
  if (claim.kind === "amend") return `${who(claim)} proposed to change its reason to "${noteText(claim.reason, max)}"`;
  if (claim.kind === "retire") return contested ? `${who(claim)} retired it${reason}` : `${who(claim)} proposed to retire it${reason}`;
  const text = `${claim.itemId ?? "a replacement"} "${noteText(claim.text ?? "", max)}"`;
  return contested ? `${text} (${who(claim)})` : `${who(claim)} proposed ${text} to replace it`;
}

function describeDispute(dispute: LedgerDispute, state: LedgerState, max: number): string {
  const subject = state.items.find((item) => item.id === dispute.subject);
  const claims = dispute.claims.map((claim) => describeClaim(claim, max, dispute.cause === "contested"));
  return dispute.cause === "contested"
    ? `${dispute.subject} is retired, but the claims on it disagree: ${claims.join("; ")}. Ask the user which stands.`
    : `${dispute.subject}${subject ? ` (${standingLabel(subject)})` : ""} stays in force: ${claims.join("; ")}.`;
}

function pieces(state: LedgerState, max: number, reader: string, job: string | undefined, { ideas, save }: News) {
  const disputed = new Set(state.disputes.map((dispute) => dispute.subject));
  const turnedDown = new Set(ideas.map((idea) => wordsKey(idea.text)));
  const flag = (item: LedgerItem) =>
    `${turnedDown.has(wordsKey(item.text)) ? "; the user rejected or retired this before" : ""}${disputed.has(item.id) ? "; disputed, see Disputes" : ""}`;
  const label = (item: LedgerItem) => `${standingLabel(item)}${save ? newsFor(reader, save, item) : ""}${flag(item)}`;
  // What the user stands behind comes first, the latest on top, so what a branch has not seen is the last to be cut.
  const latest = (a: LedgerItem, b: LedgerItem) => (b.standingSince ?? 0) - (a.standingSince ?? 0) || b.seq - a.seq;
  const rules = rulesForBranch(activeItems(state, "constraint"), (item) => item.text, reader, job);
  const constraints: Piece[] = rules.shown
    .sort(latest)
    .map((item) => ({ id: item.id, text: `${item.id}: ${noteText(item.text, max)} (${label(item)}).` }));
  const disputes: Piece[] = state.disputes.map((dispute) => ({ id: dispute.id, text: describeDispute(dispute, state, max) }));
  const because = (text: string) => {
    const reason = noteText(text, max);
    return `, because ${reason}${/[.!?…]$/.test(reason) ? "" : "."}`;
  };
  const decision = (item: LedgerItem): Piece => ({
    id: item.id,
    text: `${item.id}: ${noteText(item.text, max)} (${label(item)})${because(item.reason ?? "")}${item.supersedes ? ` Replaces ${item.supersedes}.` : ""}`,
  });
  // A decision in a dispute is described there, not twice.
  const live = activeItems(state, "decision").filter((item) => item.status !== "disputed").sort(latest);
  const approved = live.filter((item) => item.status === "approved");
  const written = live.filter((item) => item.status !== "approved" && item.standingSince !== null);
  const reported = live.filter((item) => item.standingSince === null);
  // No ID: a replacement for a decision the user retired is retired with it, so an agent records a new idea as its own.
  const rejected = ideas.map((idea): Piece => {
    const notes = [...(save && isUnseen(save, idea.revision) ? ["new to this branch"] : []), ...(idea.reason ? [] : ["no reason given"])];
    return { id: idea.id, text: `"${noteText(idea.text, max)}"${notes.length ? ` (${notes.join("; ")})` : ""}${idea.reason ? because(idea.reason) : "."}` };
  });
  return {
    constraints, hiddenRules: rules.hidden, disputes,
    decided: [...approved, ...written].map(decision),
    reported: reported.map(decision),
    rejected: rejected.slice(0, REJECTED_SHOWN),
    olderRejected: Math.max(0, rejected.length - REJECTED_SHOWN),
  };
}

function moreLine(left: Piece[], noun: string, hint: string): string {
  const ids = left
    .map((piece) => piece.id)
    .sort((a, b) => Number(a.replace(/\D/g, "")) - Number(b.replace(/\D/g, "")));
  const shown = ids.slice(0, MORE_IDS_SHOWN).join(", ");
  return `${left.length} more ${noun}${left.length === 1 ? "" : "s"} (${shown}${ids.length > MORE_IDS_SHOWN ? ", …" : ""})${hint ? `: ${hint}` : ""}.`;
}

function joinItems(items: string[], empty: string, max: number): string {
  const cleaned = items.map((item) => noteText(item, max)).filter(Boolean);
  return cleaned.length ? cleaned.map((item) => (/[.!?…]$/.test(item) ? item : `${item}.`)).join(" ") : empty;
}

function frame(lines: string[]): string {
  return [NOTE_FRAME_OPEN, ...lines, NOTE_FRAME_CLOSE].join("\n");
}

function build(input: LedgerNoteInput, [max, listLimit]: Limits, withNews: boolean) {
  const { state } = input;
  const hint = input.readHint ? noteText(input.readHint, 160) : "";
  const exact = workstreamOf(state, input.branch);
  const ws = exact ?? latestWorkstream(state);
  const limit = <T,>(items: T[]) => items.slice(0, listLimit);
  const more = (items: unknown[]) => (items.length > listLimit ? ` (${items.length - listLimit} more${hint ? `: ${hint}` : ""})` : "");
  const tasks = [...(ws?.tasks ?? [])].sort((a, b) => b.seq - a.seq);
  const done = tasks.filter((task) => task.status === "done").map((task) => task.text);
  const unverified = tasks.filter((task) => task.status === "unverified").map((task) => task.text);
  const open = tasks.filter((task) => task.status === "open").map((task) => task.text);
  const blockers = [...(ws?.blockers ?? [])].sort((a, b) => b.seq - a.seq).map((blocker) => blocker.text);
  const evidence = ws?.evidence ?? [];
  const claims = ws?.nextActions ?? [];
  const goals = ws?.goals ?? [];
  const branchLabel = noteText(ws?.branch ?? input.branch, 200);
  const claimCap = Math.max(listLimit, 4);
  const goalText =
    goals.length === 0
      ? "none recorded."
      : goals.length === 1
        ? noteText(goals[0].text, max)
        : `${goals.length} goals were recorded on ${branchLabel} and none has settled it; ask the user which applies: ${goals
            .slice(0, claimCap)
            .map((goal, index) => `${index + 1}) ${noteText(goal.text, max)}${goal.by ? ` (${noteText(goal.by, 40)})` : ""}`)
            .join(" ")}${goals.length > claimCap ? ` (${goals.length - claimCap} more${hint ? `: ${hint}` : ""})` : ""}.`;
  const nextText =
    isClosed(ws) || (!ws && state.workstreams.length > 0) ? NO_ACTIVE_WORK : claims.length === 0
      // No agent has saved here, so none could leave one, and the user gave this one its task.
      ? input.branchSave === null ? NOTHING_SAVED_NEXT : "none recorded; ask the user what to do next."
      : claims.length === 1
        ? `${noteText(claims[0].text, max)}${/[.!?…]$/.test(noteText(claims[0].text, max)) ? "" : "."}`
        : `${claims.length} next actions on ${branchLabel}. Ask only about conflicts or priorities the user must decide. ${claims
            .slice(0, claimCap)
            .map((claim, index) => `${index + 1}) ${noteText(claim.text, max)}${claim.by ? ` (${noteText(claim.by, 40)})` : ""}`)
            .join(" ")}${claims.length > claimCap ? ` (${claims.length - claimCap} more${hint ? `: ${hint}` : ""})` : ""}.`;
  const unanchored = input.unanchored === true;
  const savedAt = input.branchSave === undefined ? input.savedAt : input.branchSave?.at;
  const from = input.branchSave === undefined ? input.from : input.branchSave?.agent;
  const header = [
    "Hypher handoff",
    from ? `from ${noteText(from, 40)}` : null,
    unanchored ? "no Git baseline yet" : noteText(input.branch, 200),
    `revision ${input.revision}`,
    savedAt ? `saved ${formatAge(input.now - savedAt)} ago` : null,
    input.checkpoint ? `checkpoint ${formatAge(input.now - input.checkpoint.capturedAt)} ago` : null,
  ].filter(Boolean).join(" · ");
  const news: News = withNews ? { ideas: rejectedIdeas(state), save: exact && input.branchSave?.call } : { ideas: [] };
  const all = pieces(state, max, input.branch, ws?.branch, news);
  const old = unanchored ? null : describeOldNote(savedAt, input.now);
  const others = input.otherWork ? describeOtherWork(input.otherWork, { now: input.now, max, listLimit, shownJob: exact ? undefined : ws?.branch, branches: input.otherBranches }) : [];

  const work = [
    `Completed (agent-reported, not verified): ${joinItems(limit(done), "none.", max)}${more(done)}`,
    `Unverified: ${joinItems(limit(unverified), "none.", max)}${more(unverified)}`,
    ...(open.length ? [`Open: ${joinItems(limit(open), "none.", max)}${more(open)}`] : []),
    `Blockers: ${joinItems(limit(blockers), "none.", max)}${more(blockers)}`,
    evidence.length
      ? `Evidence: ${limit(evidence).map((item) => describeEvidence({ ...item, capturedBy: item.capturedBy ?? "agent" }, input.now, input.currentTree, max)).join(" ")}${more(evidence)}`
      : EMPTY_EVIDENCE_LINE,
    ...(input.checkpoint ? [describeCheckpoint(input.checkpoint, input.now)] : []),
    `Next: ${nextText}${input.acknowledge ? ` Then acknowledge this handoff: ${input.acknowledge}.` : ""}`,
  ];

  /** The note with the first `take` pieces of each group, and a line for what is left. */
  const assemble = (take: Take): { lines: string[]; left: number } => {
    const taken = (group: keyof Take) => all[group].slice(0, take[group]).map((piece) => piece.text);
    const left = {
      constraints: all.constraints.slice(take.constraints),
      disputes: all.disputes.slice(take.disputes),
      decisions: [...all.decided.slice(take.decided), ...all.reported.slice(take.reported)],
      rejected: all.rejected.slice(take.rejected),
    };
    const moreRejected = left.rejected.length + all.olderRejected;
    const lines = [
      header,
      NOTE_FIRST_REPLY,
      NOTE_PREAMBLE,
      input.verdict
        ? describeVerdict(input.verdict)
        : unanchored
          ? describeVerdict({ kind: "no-baseline", stop: false })
          : "Tree: not checked here. Compare the repository, branch, commit, and uncommitted files yourself before continuing.",
      ...(input.ledgerTools ? [noteText(input.ledgerTools, 320)] : []),
      ...(!exact && ws && !unanchored
        ? [`Workstream: branch ${branchLabel}, the most recently active; ${noteText(input.branch, 200)} has no workstream yet.`]
        : []),
      ...(old ? [old] : []),
      ...others,
      `Constraints: ${taken("constraints").join(" ") || "none recorded."}${hiddenRulesNote(all.hiddenRules)}`,
      ...(left.constraints.length ? [moreLine(left.constraints, "active constraint", hint)] : []),
      ...(all.disputes.length
        ? [`Disputes (ask the user before acting on a disputed item): ${taken("disputes").join(" ")}`.trim()]
        : []),
      ...(left.disputes.length ? [moreLine(left.disputes, "open dispute", hint)] : []),
      `Goal: ${goalText}`,
      `Decisions: ${[...taken("decided"), ...taken("reported")].join(" ") || "none recorded."}`,
      ...(left.decisions.length ? [moreLine(left.decisions, "active decision", hint)] : []),
      ...(take.rejected ? [`Rejected or retired by the user (do not propose or build these again unless the user asks): ${taken("rejected").join(" ")}`] : []),
      ...(moreRejected ? [`${moreRejected} more rejected or retired by the user${hint ? `: ${hint}; set includeRetired` : ""}.`] : []),
      ...work,
    ];
    return { lines, left: left.constraints.length + left.disputes.length + left.decisions.length };
  };
  return { all, assemble };
}

/**
 * The ledger note for one reader, under the same 9,000-character budget as the v1 note. Pieces are
 * taken in priority order (constraints with the user's first, open disputes, decisions the user approved and
 * then those they wrote, ideas they turned down, then decisions agents reported; the latest of each first) and
 * the first one that does not fit ends the list; each group with pieces left over gets one line that counts
 * them and names where to read the rest.
 *
 * What other agents are doing gets only the room that is left: it is listed as far as it takes no rule,
 * dispute, or decision out of the note and shortens none. One line is not optional, an agent that may be
 * working on this branch right now.
 */
export function renderLedgerNote(input: LedgerNoteInput): string {
  const { otherWork, ...rest } = input;
  if (!otherWork) return fitLedgerNote(rest).text;
  const { active, handedOff, branches } = otherWork;
  const memory = fitLedgerNote({ ...rest, otherWork: { active, handedOff: [], branches: [] } });
  for (const otherBranches of [MAX_BRANCHES, 3, 1, 0]) {
    const fitted = fitLedgerNote({ ...rest, otherWork: { active, handedOff, branches: otherBranches ? branches : [] }, otherBranches });
    if (fitted.shown === memory.shown) return fitted.text;
  }
  return memory.text;
}

type Limits = readonly [max: number, listLimit: number];
/** How long a text may be, and how many tasks, blockers, and checks are listed, from roomy to tight. */
const LIMITS: readonly Limits[] = [[600, 8], [200, 8], [120, 4], [80, 2]];

/** `shown` says how much memory made it in: the text limits, and how many pieces of each group. */
type Fitted = { text: string; shown: string; take: Take; starved: boolean };

/** The note at these limits, with the pieces that fit. Null when the rest of the note alone is too long. */
function fill(input: LedgerNoteInput, limits: Limits, withNews: boolean): Fitted | null {
  const { all, assemble } = build(input, limits, withNews);
  const take = { ...NONE };
  const shellLength = frame(assemble(take).lines).length;
  if (shellLength > LEDGER_NOTE_BUDGET) return null;
  // Take pieces one at a time in priority order; the first that does not fit ends the selection.
  for (const group of GROUPS.flatMap((name) => all[name].map(() => name))) {
    take[group] += 1;
    if (frame(assemble(take).lines).length > LEDGER_NOTE_BUDGET) {
      take[group] -= 1;
      break;
    }
  }
  const { lines, left } = assemble(take);
  const counts = GROUPS.map((group) => take[group]);
  return {
    text: frame(lines),
    shown: [limits[0], ...counts].join(),
    take,
    // Only step down to tighter tiers when the workstream shell itself is starving ledger items
    // (eating over half the budget while items are cut, or squeezing out every ledger item).
    // When the shell is lean, keep full-text decisions and let the "N more" line point to --full.
    starved: left > 0 && (counts.every((count) => count === 0) || shellLength > Math.floor(LEDGER_NOTE_BUDGET / 2)),
  };
}

function isBetterFit(candidate: Take, best: Take): boolean {
  const group = GROUPS.find((name) => candidate[name] !== best[name]);
  return group !== undefined && candidate[group] > best[group];
}

function fitLedgerNote(input: LedgerNoteInput): Pick<Fitted, "text" | "shown"> {
  let best: { at: number; take: Take } | null = null;
  // News has no say in the limits: one more idea would otherwise cut every rule and task short.
  for (const [at, limits] of LIMITS.entries()) {
    const fitted = fill(input, limits, false);
    if (!fitted) continue;
    if (!best || !fitted.starved || isBetterFit(fitted.take, best.take)) best = { at, take: fitted.take };
    if (!fitted.starved) break;
  }
  // They get tighter only when not even the line that counts the ideas would fit.
  for (const limits of LIMITS.slice(best?.at ?? LIMITS.length)) {
    const fitted = fill(input, limits, true);
    if (fitted) return fitted;
  }
  const { assemble } = build(input, [60, 1], true);
  const cut = frame(assemble(NONE).lines).slice(0, NOTE_CHAR_LIMIT - NOTE_FRAME_CLOSE.length - 1);
  return { text: `${cut}\n${NOTE_FRAME_CLOSE}`, shown: `cut at ${cut.length}` };
}
