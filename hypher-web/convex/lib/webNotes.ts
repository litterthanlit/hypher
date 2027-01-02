/**
 * What the person wrote on the web before an agent saved, for a project whose saves go to the decision ledger.
 * `loadStart` in ledgerEngine.ts folds it in on every read, and the first agent's save stores it. A project that is
 * not on the ledger gets `loadColdStartMemoryProposal` in structuredHandoffs.ts instead.
 */
import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { LEDGER_MAX_GOAL, LEDGER_MAX_TEXT, parseLedgerOp, type LedgerOp } from "../../shared/ledgerOps";
import { ledgerModeOf } from "../../shared/ledgerStore";
import { NO_GOAL_YET, NO_NEXT_ACTION_YET } from "../../shared/ledgerV1";
import {
  compileHeuristicMemory,
  expandConstraintLines,
  extractCurrentTask,
  isSkeletonSummary,
  looksLikeConstraint,
  looksLikeProductDecision,
  looksLikeTask,
  noSummaryFound,
  noTaskFound,
  splitSentences,
} from "../../shared/projectMemoryGenerate";
import { wentWithItsNote } from "../../shared/rejectedIdeas";
import { saysTheSame, UNOBSERVED_GIT_REF, wordsKey, type HandoffDecision } from "../../shared/structuredHandoff";
import { API_CAPTURE_SOURCE, capturePinnedAsDecision, captureStandsInProject, mayBeAgentWritten } from "./captureChecks";
import { clipText, extractLedgerOpsForCapture, itemKey, saidIn } from "./captureLedgerBridge";
import { newProjectsStartOnLedger } from "./ledgerDefaults";
import type { LedgerStart, WebNotes } from "./ledgerEngine";

type Reader = Pick<QueryCtx, "db">;
type Note = Doc<"objects">;

const wordsOf = (note: Note) => note.content ?? note.name ?? "";
const textsOf = (ops: LedgerOp[]) => ops.flatMap((op) => ("text" in op && op.text) || []);

/** Texts by their words. Every line of every note is looked up in what the ledger holds, and there can be thousands of each. */
const byWords = (texts: string[]): ReadonlySet<string> => new Set(texts.map(wordsKey).filter(Boolean));
/** `saysTheSame`, for a text that is among `texts`: as it is, or after the cut a long one gets. */
const isAmong = (texts: ReadonlySet<string>, words: string) =>
  [words, clipText(words), clipText(words.trim().replace(/^decision:\s*/i, ""))].some((text) => texts.has(wordsKey(text)));

/**
 * What the first agent in a project finds, when its save goes to the decision ledger: new projects start on it, or
 * it is on already. Null once an agent has saved, and for every other project. A rule or a pin of the person's can
 * begin the ledger, and holds only itself, so the rest of what they wrote still comes from their web notes, all of it.
 */
export async function ledgerStartFor(
  ctx: Reader,
  userId: string,
  project: Doc<"objects">,
  ledger: Doc<"projectLedger"> | null
): Promise<LedgerStart | null> {
  if (ledger ? ledgerModeOf(ledger) !== "on" : !newProjectsStartOnLedger()) return null;
  // Newest first. Each edit the person made before the first agent came is a row too, and this runs on every read.
  const saved = ctx.db.query("handoffs").withIndex("by_user_project_revision", (q) => q.eq("userId", userId).eq("projectId", project._id).gt("revision", 0)).order("desc");
  for await (const row of saved) if (row.sourceAgent !== "human") return null;
  const items = ledger && await ctx.db.query("ledgerItems").withIndex("by_user_project", (q) => q.eq("userId", userId).eq("projectId", project._id)).collect();
  const held = byWords((items ?? []).filter((item) => !wentWithItsNote(item)).map((item) => item.text));
  return { notes: await loadWebNotes(ctx, userId, project, held) };
}

/**
 * A note without what the ledger holds of it, in force or retired by the person; null when that is all of it. Shown
 * again, those words would stand beside the person's own item, and stay when they retire it. The bridge takes a labelled
 * or pinned note whole, and only the rules of any other.
 */
function withoutHeld(note: Note, held: ReadonlySet<string>): Note | null {
  const raw = wordsOf(note);
  const isHeld = (words: string) => isAmong(held, words);
  if (isHeld(raw) || isHeld(raw.replace(/^(constraint|decision|blocker):\s*/i, ""))) return null;
  // A pin approves the whole note, word for word.
  if (note.pinnedAsDecision) return note;
  const lines = splitSentences(raw);
  const left = lines.filter((line) => !expandConstraintLines([line]).every(isHeld));
  if (left.length === lines.length) return note;
  return left.length ? { ...note, content: left.join("\n") } : null;
}

/** A text as the ledger keeps it, or "" for one it refuses, like a secret: one of those would refuse all the others with it. */
function ledgerText(text = "", max = LEDGER_MAX_TEXT): string {
  const clean = clipText(text.replace(/[\u0000-\u001f\u007f]+/g, " "), max);
  return parseLedgerOp({ type: "seal", goal: clean, nextAction: NO_NEXT_ACTION_YET }).ok ? clean : "";
}

/** Each text once. */
function unique(texts: string[]): string[] {
  const seen = new Set<string>();
  return texts.map((text) => ledgerText(text)).filter((text) => {
    const key = wordsKey(text);
    return key && !seen.has(key) && seen.add(key);
  });
}

/** Null when the person wrote nothing. `held` is the words of every rule and decision in the ledger, also of those the person retired. */
async function loadWebNotes(ctx: Reader, userId: string, project: Doc<"objects">, held: ReadonlySet<string>): Promise<WebNotes | null> {
  const stored = await ctx.db
    .query("projectMemories")
    .withIndex("by_user_project", (q) => q.eq("userId", userId).eq("projectId", project._id))
    .first();
  if (!stored) return null;
  const projectId = String(project._id);
  const objects = await ctx.db.query("objects").withIndex("by_projectId", (q) => q.eq("projectId", projectId)).collect();
  const notes = objects.filter((doc) => doc.userId === userId && doc.kind !== "project");
  const standing = notes
    .filter((doc) =>
      captureStandsInProject(doc, userId, projectId)
      && (!mayBeAgentWritten(doc) || (doc.source === API_CAPTURE_SOURCE && doc.pinnedAsDecision === true))
    )
    .sort((a, b) => (b.modifiedAt ?? b.createdAt ?? 0) - (a.modifiedAt ?? a.createdAt ?? 0));

  // A note from before the ledger began gives what the bridge takes from one written since: a pinned or labelled note
  // as a whole, and the rules of any other. `plain` is what it leaves.
  const pins: Note[] = [];
  const taken: LedgerOp[] = [];
  const plain = standing.flatMap((note) => {
    const left = withoutHeld(note, held);
    if (!left) return [];
    if (left.pinnedAsDecision) {
      pins.push(left);
      return [];
    }
    const ops = extractLedgerOpsForCapture({ ...left, id: String(left._id) });
    taken.push(...ops);
    return withoutHeld(left, byWords(textsOf(ops))) ?? [];
  });
  const lines = plain.flatMap((note) => splitSentences(wordsOf(note)));
  // A question can have the words of a decision or a task, and settles neither.
  const asks = (line: string) => line.endsWith("?");

  // GitHub sync reports behind this mark, anew each time, and a model may have put a report in its own words. The
  // ledger would keep it once it is no longer true, so a project with reports gives only the blockers typed there.
  const [typed, reports] = (project.blockers ?? "").split("[GitHub]");
  const typedBlockers = splitSentences(typed);

  // No field of the memory says which note it is from. Once the ledger holds or hides any of them, build it again
  // from the others: even its summary and next step may quote one.
  const seed = stored.coldStartSeed;
  const rebuild = stored.rebuildColdStart || held.size > 0 || taken.length > 0 || plain.length !== notes.length;
  if (rebuild && ![plain, pins, taken, typedBlockers].some((list) => list.length) && !seed?.goal && !seed?.nextAction) return null;
  const name = project.name ?? "Project";
  const savedAt = stored.lastUpdatedAt ?? stored.generatedAt ?? Date.now();
  const memory = !rebuild ? stored : compileHeuristicMemory({
    projectName: name,
    projectDescription: project.description,
    items: plain.map((note) => ({ content: wordsOf(note) })),
    now: savedAt,
  });
  const madeUp = [noTaskFound(name), noSummaryFound(name)];

  /** Every line of the notes, then what the memory adds to them. It keeps a few lines of each kind and cuts long ones. */
  const withMemory = (written: string[], remembered: string[] = [], label?: RegExp) => unique([
    ...written,
    ...remembered.filter((text) =>
      !madeUp.includes(text)
      && ![...written, ...lines.filter(asks)].some((line) => line.toLowerCase().startsWith(text.replace(/\.+$/, "").toLowerCase()))),
  ].map((text) => (label ? text.trim().replace(label, "") : text)));
  const takenAs = (type: LedgerOp["type"]) => textsOf(taken.filter((op) => op.type === type));
  const constraints = withMemory([
    ...takenAs("constraint.add"),
    ...expandConstraintLines(lines.filter(looksLikeConstraint)),
  ], memory.constraints, /^constraint:\s*/i);
  const blockers = withMemory([...takenAs("blocker.add"), ...typedBlockers], reports === undefined ? memory.blockers : []);
  // The memory can hold a task with its label and without. The label stays on words the ledger refuses alone.
  const labelled = (line: string) => {
    const task = extractCurrentTask([line]);
    return task && (ledgerText(task) ? task : line);
  };
  const unverified = withMemory(
    lines.flatMap((line) => labelled(line) ?? (looksLikeTask(line) && !asks(line) ? line : [])),
    memory.activeTasks?.map((text) => labelled(text) ?? text),
  );
  const approved = new Map<string, HandoffDecision>();
  for (const note of pins) {
    const [decision] = unique([wordsOf(note).trim().replace(/^decision:\s*/i, "")]);
    if (!decision || approved.has(wordsKey(decision))) continue;
    // A pin approves only its own words.
    const pinned = capturePinnedAsDecision(note, userId, projectId) && saysTheSame(decision, wordsOf(note));
    approved.set(wordsKey(decision), {
      decision, reason: "Recorded by builder in Hypher", ...(pinned ? { status: "approved" as const } : {}), sourceRefs: [String(note._id)],
    });
  }
  const reported = withMemory([...takenAs("decision.add"), ...lines.filter((line) => looksLikeProductDecision(line) && !asks(line))], memory.importantDecisions, /^decision:\s*/i)
    .filter((text) => !approved.has(wordsKey(text)));

  const real = (text: string | undefined, max: number) => {
    const clean = ledgerText(text, max);
    return madeUp.includes(clean) ? "" : clean;
  };
  const summary = isSkeletonSummary(memory.summary) ? "" : memory.summary;
  const goal = real(seed?.goal || memory.currentGoal || memory.currentDirection || summary, LEDGER_MAX_GOAL);
  const suggested = memory.nextActions?.find((action) => action.status !== "dismissed" && action.title?.trim());
  const nextAction = real(seed?.nextAction ?? suggested?.title, LEDGER_MAX_TEXT);
  if (![constraints, blockers, unverified, reported].some((list) => list.length) && !approved.size && !goal && !nextAction) return null;

  const saidBy = new Map<string, string[]>();
  for (const note of standing) for (const key of saidIn(note)) saidBy.set(key, [...(saidBy.get(key) ?? []), String(note._id)]);
  return {
    savedAt,
    sourcesOf: (kind, text) => saidBy.get(itemKey({ kind, text })) ?? [],
    proposal: {
      schemaVersion: 1,
      goal: goal || NO_GOAL_YET,
      nextAction: nextAction || NO_NEXT_ACTION_YET,
      // Oldest first: the ledger numbers them in this order, and a note shows the newest number first.
      constraints: constraints.reverse(),
      unverified: unverified.reverse(),
      blockers: blockers.reverse(),
      completed: [],
      decisions: [
        ...reported.map((decision) => ({ decision, reason: "Captured in Hypher project memory", status: "reported" as const })).reverse(),
        ...[...approved.values()].reverse(),
      ],
      sources: [...approved.values()].flatMap((item) => item.sourceRefs ?? []).map((ref) => ({ ref, kind: "capture" as const, sourceId: ref })),
      repo: {
        ...(project.githubRepo ? { repository: project.githubRepo } : {}),
        branch: UNOBSERVED_GIT_REF,
        commit: UNOBSERVED_GIT_REF,
        dirty: false,
      },
    },
  };
}
