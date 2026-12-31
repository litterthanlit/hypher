import type { MutationCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { internal } from "../_generated/api";
import {
  applyReceiptToMemory,
  asProjectMemoryTargetTool,
  compileHeuristicMemory,
  mergeAcceptedNextActions,
  type SilentMemorySnapshot,
} from "../../shared/projectMemoryGenerate";

const _internal = internal as any;

/** A generated summary can quote a finished job anywhere, including after an unrelated dump.
 * In the closing transaction invalidate that derived text and keep work still attested by
 * an open branch. Decisions, constraints, original captures, events and the ledger stay intact. */
export async function retireDerivedWork(ctx: MutationCtx, finished: Doc<"workstreams">) {
  const { userId, projectId, branch } = finished;
  const memory = await ctx.db.query("projectMemories")
    .withIndex("by_user_project", q => q.eq("userId", userId).eq("projectId", projectId)).unique();
  if (!memory) return;
  const open = await ctx.db.query("workstreams")
    .withIndex("by_user_project_closed_lastRevision", q =>
      q.eq("userId", userId).eq("projectId", projectId).eq("closed", undefined)).collect();
  const goals = new Set(open.flatMap(ws => (ws.goals ?? []).map(goal => goal.text)));
  const next = new Set(open.flatMap(ws => ws.nextActions.map(action => action.text)));
  const tasks = new Set(open.flatMap(ws => ws.tasks.map(task => task.text)));
  const blockers = new Set(open.flatMap(ws => ws.blockers.map(blocker => blocker.text)));
  const seed = memory.coldStartSeed;
  const activeSeed = {
    ...(seed?.goal && goals.has(seed.goal) ? { goal: seed.goal } : {}),
    ...(seed?.nextAction && next.has(seed.nextAction) ? { nextAction: seed.nextAction } : {}),
  };
  const retired = new Set([...(finished.goals ?? []), ...finished.nextActions, ...finished.tasks, ...finished.blockers].map(row => row.text));
  if (seed?.goal && !activeSeed.goal) retired.add(seed.goal);
  if (seed?.nextAction && !activeSeed.nextAction) retired.add(seed.nextAction);
  // Keep the accepted entries as history. Both receipts and handoff-derived suggestions
  // have source IDs, pointing to different tables. Shared decisions and rules still stand.
  const accepted = [];
  for (const item of memory.acceptedCrystallizedSuggestions ?? []) {
    if ((!item.status || item.status === "active") && ["handoff_note", "current_task", "open_action"].includes(item.kind)) {
      const id = item.sourceId && (ctx.db.normalizeId("agentEvents", item.sourceId) ?? ctx.db.normalizeId("handoffs", item.sourceId));
      const row = id ? await ctx.db.get(id) : null;
      const sourceBranch = row && row.userId === userId && row.projectId === projectId
        ? ("kind" in row ? row.branch : row.proposal?.repo.branch) : undefined;
      if (sourceBranch === branch || (!sourceBranch && retired.has(item.text))) {
        retired.add(item.text);
        accepted.push({ ...item, status: "stale" as const });
        continue;
      }
    }
    accepted.push(item);
  }
  // Manual edits and accepted actions may have no other copy. Keep independent owner text,
  // including when it predates the close. Invalidate auto-generated prose instead of dating it anew.
  const manual = memory.model === "manual" || memory.model.endsWith("+manual");
  const keepManual = (text: string) => manual && !retired.has(text.replace(/[.!?]$/, "")) && !retired.has(text)
    && !(seed?.goal && !activeSeed.goal && text.startsWith(`Goal: ${seed.goal}`));
  await ctx.db.patch(memory._id, {
    coldStartSeed: Object.keys(activeSeed).length ? activeSeed : undefined,
    currentGoal: memory.currentGoal && (goals.has(memory.currentGoal) || keepManual(memory.currentGoal)) ? memory.currentGoal : activeSeed.goal,
    activeTasks: memory.activeTasks?.filter(text => tasks.has(text) || next.has(text) || keepManual(text)),
    blockers: memory.blockers?.filter(text => blockers.has(text) || keepManual(text)),
    nextActions: memory.nextActions.filter(action => next.has(action.title) || (action.status === "accepted" && !retired.has(action.title))),
    acceptedCrystallizedSuggestions: accepted,
    summary: keepManual(memory.summary) ? memory.summary : "",
    currentDirection: keepManual(memory.currentDirection) ? memory.currentDirection : "",
    recentChanges: memory.recentChanges.filter(keepManual),
    handoffNotes: memory.handoffNotes?.filter(keepManual),
    openQuestions: memory.openQuestions.filter(keepManual),
    staleAssumptions: memory.staleAssumptions?.filter(keepManual),
  });
}

type StoredCrystallized = {
  kind: "decision" | "constraint" | "do_not_do" | "current_task" | "open_action" | "acceptance_criterion" | "agent_warning" | "handoff_note";
  text: string;
  sourceType: "capture" | "handoff" | "returned_agent_output" | "user_note";
  sourceId?: string;
  suggestionId?: string;
  createdAt: number;
  status?: "active" | "stale" | "excluded";
  updatedAt?: number;
};

function storedCrystallized(items: SilentMemorySnapshot["acceptedCrystallizedSuggestions"]): StoredCrystallized[] {
  const kinds = new Set([
    "decision", "constraint", "do_not_do", "current_task", "open_action",
    "acceptance_criterion", "agent_warning", "handoff_note",
  ]);
  const sources = new Set(["capture", "handoff", "returned_agent_output", "user_note"]);
  const result: StoredCrystallized[] = [];
  for (const item of items) {
    if (!kinds.has(item.kind) || !sources.has(item.sourceType) || !item.text.trim()) continue;
    const status = item.status === "stale" || item.status === "excluded" || item.status === "active"
      ? item.status
      : "active";
    result.push({
      kind: item.kind as StoredCrystallized["kind"],
      text: item.text,
      sourceType: item.sourceType as StoredCrystallized["sourceType"],
      ...(item.sourceId !== undefined ? { sourceId: item.sourceId } : {}),
      ...(item.suggestionId !== undefined ? { suggestionId: item.suggestionId } : {}),
      createdAt: item.createdAt,
      status,
      ...(item.updatedAt !== undefined ? { updatedAt: item.updatedAt } : {}),
    });
  }
  return result;
}

export function snapshotFromDoc(doc: {
  summary?: string;
  currentGoal?: string;
  currentDirection?: string;
  recentChanges?: string[];
  importantDecisions?: string[];
  constraints?: string[];
  openQuestions?: string[];
  activeTasks?: string[];
  blockers?: string[];
  staleAssumptions?: string[];
  handoffNotes?: string[];
  nextActions?: SilentMemorySnapshot["nextActions"];
  acceptedCrystallizedSuggestions?: SilentMemorySnapshot["acceptedCrystallizedSuggestions"];
} | null): SilentMemorySnapshot | null {
  if (!doc) return null;
  return {
    summary: doc.summary ?? "",
    currentGoal: doc.currentGoal,
    currentDirection: doc.currentDirection ?? "",
    recentChanges: doc.recentChanges ?? [],
    importantDecisions: doc.importantDecisions ?? [],
    constraints: doc.constraints ?? [],
    openQuestions: doc.openQuestions ?? [],
    activeTasks: doc.activeTasks ?? [],
    blockers: doc.blockers ?? [],
    staleAssumptions: doc.staleAssumptions ?? [],
    handoffNotes: doc.handoffNotes ?? [],
    nextActions: (doc.nextActions ?? []).map((action) => ({
      id: action.id,
      title: action.title,
      rationale: action.rationale,
      status: action.status,
      requiredContext: action.requiredContext,
      suggestedTargetTool: action.suggestedTargetTool,
      confidence: action.confidence,
      sourceCaptureIds: action.sourceCaptureIds,
      createdAt: action.createdAt,
      updatedAt: action.updatedAt,
    })),
    acceptedCrystallizedSuggestions: doc.acceptedCrystallizedSuggestions ?? [],
  };
}

function storedNextActions(
  projectId: string,
  existing: SilentMemorySnapshot | null,
  generated: SilentMemorySnapshot["nextActions"],
  now: number
) {
  const merged = mergeAcceptedNextActions(existing?.nextActions, generated, now);
  return merged.map((action, index) => {
    const suggestedTargetTool = asProjectMemoryTargetTool(action.suggestedTargetTool);
    return {
      id: action.id ?? `${projectId}:action:${index}:${now}`,
      title: action.title,
      rationale: action.rationale,
      ...(action.requiredContext !== undefined ? { requiredContext: action.requiredContext } : {}),
      ...(suggestedTargetTool !== undefined ? { suggestedTargetTool } : {}),
      ...(action.confidence !== undefined ? { confidence: action.confidence } : {}),
      ...(action.sourceCaptureIds !== undefined ? { sourceCaptureIds: action.sourceCaptureIds } : {}),
      status: action.status ?? "suggested",
      createdAt: action.createdAt ?? now,
      updatedAt: action.updatedAt ?? now,
    };
  });
}

export async function persistSilentMemory(
  ctx: MutationCtx,
  args: {
    userId: string;
    projectId: Id<"objects">;
    now: number;
    model: string;
    snapshot: SilentMemorySnapshot;
  }
) {
  const existingDoc = await ctx.db
    .query("projectMemories")
    .withIndex("by_user_project", (q) => q.eq("userId", args.userId).eq("projectId", args.projectId))
    .unique();
  const existing = snapshotFromDoc(existingDoc);
  const nextActions = storedNextActions(String(args.projectId), existing, args.snapshot.nextActions, args.now);
  const data = {
    projectId: args.projectId,
    summary: args.snapshot.summary,
    ...(args.snapshot.currentGoal !== undefined ? { currentGoal: args.snapshot.currentGoal } : {}),
    currentDirection: args.snapshot.currentDirection,
    recentChanges: args.snapshot.recentChanges,
    importantDecisions: args.snapshot.importantDecisions,
    constraints: args.snapshot.constraints,
    openQuestions: args.snapshot.openQuestions,
    activeTasks: args.snapshot.activeTasks,
    blockers: args.snapshot.blockers,
    staleAssumptions: args.snapshot.staleAssumptions,
    handoffNotes: args.snapshot.handoffNotes,
    acceptedCrystallizedSuggestions: storedCrystallized(args.snapshot.acceptedCrystallizedSuggestions),
    nextActions,
    generatedAt: args.now,
    sourceUpdatedAt: args.now,
    lastUpdatedAt: args.now,
    model: args.model,
  };

  if (existingDoc) {
    await ctx.db.patch(existingDoc._id, data);
    return;
  }
  await ctx.db.insert("projectMemories", { ...data, userId: args.userId });
}

export async function scheduleProjectMemorySynthesis(
  ctx: { scheduler: { runAfter: (...args: any[]) => Promise<unknown> } },
  args: {
    userId: string;
    projectId: Id<"objects">;
    reason: "dump" | "writeback" | "manual";
  }
): Promise<void> {
  await ctx.scheduler.runAfter(0, _internal.projectMemoryActions.synthesize, args);
}

export async function ingestDumpIntoMemory(
  ctx: MutationCtx,
  args: {
    userId: string;
    projectId: Id<"objects">;
    content: string;
    now: number;
  }
): Promise<boolean> {
  const content = args.content.trim();
  if (!content) return false;
  const project = await ctx.db.get(args.projectId);
  if (!project || project.userId !== args.userId || project.kind !== "project") return false;
  const existingDoc = await ctx.db
    .query("projectMemories")
    .withIndex("by_user_project", (q) => q.eq("userId", args.userId).eq("projectId", args.projectId))
    .unique();
  const snapshot = compileHeuristicMemory({
    projectName: project.name ?? "Project",
    projectDescription: project.description,
    projectBlockers: project.blockers,
    items: [{ content }],
    existing: snapshotFromDoc(existingDoc),
    now: args.now,
  });
  await persistSilentMemory(ctx, {
    userId: args.userId,
    projectId: args.projectId,
    now: args.now,
    model: "generate+dump",
    snapshot,
  });
  await scheduleProjectMemorySynthesis(ctx, {
    userId: args.userId,
    projectId: args.projectId,
    reason: "dump",
  });
  return true;
}

export async function applyReceiptForEvent(
  ctx: MutationCtx,
  args: {
    userId: string;
    projectId: Id<"objects">;
    eventId: string;
    kind: string;
    source: string;
    title: string;
    body: string;
    suggestedActions?: string[];
    now: number;
  }
): Promise<boolean> {
  const project = await ctx.db.get(args.projectId);
  if (!project || project.userId !== args.userId || project.kind !== "project") {
    return false;
  }
  // The event and receipt can arrive in separate transactions, with a branch close between them.
  const id = ctx.db.normalizeId("agentEvents", args.eventId);
  const event = id && await ctx.db.get(id);
  if (!event || event.userId !== args.userId || event.projectId !== args.projectId) return false;
  const branch = event.branch;
  if (branch) {
    const ws = await ctx.db.query("workstreams")
      .withIndex("by_user_project_branch", q =>
        q.eq("userId", args.userId).eq("projectId", args.projectId).eq("branch", branch)).unique();
    if (ws?.closed || (ws?.lastClose && event.createdAt <= ws.lastClose.at)) return false;
  }
  const existingDoc = await ctx.db
    .query("projectMemories")
    .withIndex("by_user_project", (q) => q.eq("userId", args.userId).eq("projectId", args.projectId))
    .unique();
  const applied = applyReceiptToMemory({
    existing: snapshotFromDoc(existingDoc),
    event: {
      id: args.eventId,
      kind: args.kind,
      source: args.source,
      title: args.title,
      body: args.body,
      suggestedActions: args.suggestedActions,
    },
    now: args.now,
  });
  if (!applied.applied) return false;
  await persistSilentMemory(ctx, {
    userId: args.userId,
    projectId: args.projectId,
    now: args.now,
    model: "generate+receipt",
    snapshot: applied.memory,
  });
  await scheduleProjectMemorySynthesis(ctx, {
    userId: args.userId,
    projectId: args.projectId,
    reason: "writeback",
  });
  return true;
}
