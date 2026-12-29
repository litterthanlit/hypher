// A control record, never a queue. Only the owner can inspect or stop a request.
// Only the opt-in fixed rehearsal has a public start. It cannot reach an agent.
import { internal } from "./_generated/api";
import {
  approvalFor, briefShape, consentVersion, endpointShape, endpoints, grantFor, makePreview, previewShape,
  seatFor, type Endpoint,
} from "./lib/councilConsent";
import { consent, progress, script } from "./lib/councilPractice";
import { convexToJson, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, internalQuery, mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { isAdminUserId, hasBetaAccess, requireBetaAccess, requireUserId } from "./lib/auth";

const target = { projectId: v.id("objects"), requestId: v.string() };
const turn = {
  ...target, approval: v.string(), seat: v.string(), round: v.union(v.literal(1), v.literal(2)),
};
const attempt = { ...turn, attemptId: v.string(), endpoint: v.optional(endpointShape) };
const sendWindow = 5_000;
const replyWindow = 120_000;
const uuid = (s: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(s);
const validUsage = (value: number) => Number.isSafeInteger(value) && value >= 0;
type Control = Doc<"councilControls">;
type Target = Pick<Control, "projectId" | "requestId">;
type Turn = Target & { endpoint?: Endpoint } & Pick<Control, "approval"> & Pick<Control["turns"][number], "seat" | "round">;
const digest = (s: string) => /^[0-9a-f]{64}$/.test(s);
const validSeats = (seats: string[]) =>
  seats.length === 3 && new Set(seats).size === 3 && seats.every(digest);

async function latest(ctx: QueryCtx, userId: string, projectId: Id<"objects">) {
  const project = await ctx.db.get(projectId);
  if (project?.kind !== "project" || project.userId !== userId) return null;
  return ctx.db.query("councilControls")
    .withIndex("by_user_project", q => q.eq("userId", userId).eq("projectId", projectId))
    .order("desc").first();
}

// Even a structurally valid row must represent a possible sequence. Only its
// last entry can be awaiting a reply. Neither round can repeat a participant.
function consistent(row: Control) {
  if (!validSeats(row.seats) || !digest(row.approval) || row.turns.length > 6) return false;
  if (row.previewVersion !== undefined) {
    const version = row.previewVersion;
    if (row.rehearsal || !digest(version)) return false;
    // Historical approvals bind the seats that were actually reviewed. Only
    // an active request must also match the currently supported roster.
    if (approvalFor(row.userId, { ...row, version }, row.seats) !== row.approval) return false;
    if (row.state === "active") {
      const current = endpoints(row.requestId);
      if (current.length !== row.seats.length ||
          current.some((endpoint, i) => seatFor(version, endpoint) !== row.seats[i])) return false;
    }
  }
  const seen = new Set<string>();
  for (const [i, t] of row.turns.entries()) {
    if (t.round !== (i < 3 ? 1 : 2) || !row.seats.includes(t.seat)) return false;
    if (row.previewVersion && ((t.observed !== undefined && !digest(t.observed)) ||
        (t.answer !== null && (t.answer !== t.observed || t.usageMicros !== 0)))) return false;
    const key = t.round + t.seat;
    if (seen.has(key) || (t.answer === null ? i !== row.turns.length - 1 : !digest(t.answer))) return false;
    seen.add(key);
    // Retain historical outcomes, but never let a pre-attempt worker run.
    if (!row.rehearsal && row.state === "active") {
      if (!t.attemptId || !uuid(t.attemptId) || seen.has(t.attemptId) ||
          t.issuedAt === undefined || !Number.isSafeInteger(t.issuedAt) ||
          t.issuedAt > row.updated || t.issuedAt + replyWindow > row.expires ||
          (t.usageMicros !== undefined && !validUsage(t.usageMicros)) ||
          (t.answer !== null && t.usageMicros === undefined)) return false;
      seen.add(t.attemptId);
    }
  }
  return (row.state === "complete") === (row.turns.length === 6 && row.turns[5].answer !== null);
}

function state(row: Control, now: number): Control["state"] {
  if (!consistent(row)) return "uncertain";
  if (row.state !== "active") return row.state;
  if (!Number.isSafeInteger(row.updated) || now < row.updated || !Number.isSafeInteger(row.expires) ||
      row.expires > row.updated + 900_000) return "uncertain";
  if (now >= row.expires) return "expired";
  const last = row.turns.at(-1);
  if (last?.answer === null && last.issuedAt !== undefined && now >= last.issuedAt + replyWindow)
    return "uncertain";
  return "active";
}

async function pending(ctx: QueryCtx, userId: string, projectId: Id<"objects">) {
  return ctx.db.query("councilPreviews")
    .withIndex("by_user_project", q => q.eq("userId", userId).eq("projectId", projectId)).unique();
}

async function canDiscuss(ctx: QueryCtx, userId: string, projectId: Id<"objects">) {
  if (process.env.COUNCIL_REHEARSAL_PROJECT_ID === projectId) return false;
  const project = await ctx.db.get(projectId);
  if (project?.kind !== "project" || project.userId !== userId) return false;
  const last = await latest(ctx, userId, projectId);
  return !last || (!last.rehearsal && state(last, Date.now()) !== "active");
}

// No public start. The private adapter must carry the authenticated owner's
// session for both calls. A preview grants nothing and cannot start a turn.
export const preview = internalMutation({
  args: { projectId: target.projectId, brief: briefShape },
  returns: v.union(v.null(), previewShape),
  handler: async (ctx, { projectId, brief }) => {
    const userId = await requireBetaAccess(ctx);
    if (!await canDiscuss(ctx, userId, projectId)) return null;
    const requestId = crypto.randomUUID();
    const expires = Date.now() + 900_000;
    const card = makePreview(userId, projectId, requestId, expires, brief);
    if (!card) return null;
    const prior = await pending(ctx, userId, projectId);
    if (prior) await ctx.db.delete(prior._id);
    await ctx.db.insert("councilPreviews", { userId, projectId, requestId, expires, version: card.version });
    return card;
  },
});

export const approve = internalMutation({
  args: { ...previewShape.fields, consent: v.literal(consentVersion) },
  returns: v.union(v.null(), v.object({
    ...target, approval: v.string(), seats: v.array(v.string()), expires: v.number(),
  })),
  handler: async (ctx, { consent: _consent, ...reviewed }) => {
    const { projectId, requestId, brief, version } = reviewed;
    const userId = await requireBetaAccess(ctx);
    const row = await pending(ctx, userId, projectId);
    if (!row || row.requestId !== requestId) return null;
    // A changed submission consumes only this preview, never a newer one.
    // The control insert and consumption share the same transaction.
    await ctx.db.delete(row._id);
    const remaining = row.expires - Date.now();
    if (remaining < replyWindow || remaining > 900_000 || version !== row.version ||
        !await canDiscuss(ctx, userId, projectId)) return null;
    const card = makePreview(userId, projectId, requestId, row.expires, brief);
    // Check exactly what was presented, including disclosures and costs.
    // Convex serialization sorts object keys but preserves array order.
    if (!card || card.version !== version ||
        JSON.stringify(convexToJson(card)) !== JSON.stringify(convexToJson(reviewed))) return null;
    const grant = grantFor(userId, card);
    return await createControl(ctx, { ...grant, previewVersion: version }) ? grant : null;
  },
});

// A plain helper, not a registered Convex function. Only approve calls it in
// the application. Low-level recovery tests can still seed synthetic controls.
export async function createControl(ctx: MutationCtx,
  args: Pick<Control, "projectId" | "requestId" | "approval" | "seats" | "expires" | "previewVersion">) {
  const userId = await requireBetaAccess(ctx);
  const now = Date.now();
  const { projectId, requestId, approval, seats, expires } = args;
  if (!uuid(requestId) ||
      !digest(approval) || !validSeats(seats) || !Number.isSafeInteger(expires) ||
      expires < now + replyWindow || expires > now + 900_000) return false;
  const project = await ctx.db.get(projectId);
  if (project?.kind !== "project" || project.userId !== userId) return false;
  if (await ctx.db.query("councilControls").withIndex("by_request", q => q.eq("requestId", requestId)).first())
    return false;
  if (await ctx.db.query("councilControls").withIndex("by_approval", q => q.eq("approval", approval)).first())
    return false;
  const previous = await latest(ctx, userId, projectId);
  if (previous?.state === "active") {
    const prior = state(previous, now);
    if (prior === "active") return false;
    // Retire damaged records too. They grant no work and must not prevent
    // the owner from approving a new, distinct discussion.
    await ctx.db.patch(previous._id, { state: prior });
  }
  await ctx.db.insert("councilControls", { ...args, userId, state: "active", updated: now, turns: [] });
  return true;
}

export const status = query({
  args: { projectId: v.id("objects") },
  returns: v.union(v.null(), v.object({
    rehearsal: v.optional(v.object(progress)),
    requestId: v.string(), started: v.number(), answered: v.number(), expires: v.number(),
    state: v.union(v.literal("active"), v.literal("stopped"), v.literal("revoked"),
      v.literal("expired"), v.literal("uncertain"), v.literal("complete")),
  })),
  handler: async (ctx, { projectId }) => {
    const row = await latest(ctx, await requireUserId(ctx), projectId);
    if (!row) return null;
    const now = Date.now();
    const phase = row.rehearsal?.phase;
    const overdue = phase && ["racing", "restart", "waiting"].includes(phase) && now >= row.expires;
    return {
      ...(row.rehearsal && { rehearsal: {
        phase: overdue ? "inconclusive" as const : row.rehearsal.phase, checkAt: row.rehearsal.checkAt,
      } }),
      requestId: row.requestId, state: state(row, now), expires: row.expires,
      started: row.turns.length, answered: row.turns.filter(t => t.answer !== null).length,
    };
  },
});

// An owner can still stop after losing beta access. Never stop a different
// request just because the user had an old project screen open.
async function close(ctx: MutationCtx, userId: string, args: Target, next: "stopped" | "revoked") {
  const row = await latest(ctx, userId, args.projectId);
  if (!row || row.requestId !== args.requestId) {
    // A withdrawal racing approval must win on either side of registration.
    const draft = await pending(ctx, userId, args.projectId);
    if (!draft || draft.requestId !== args.requestId) return false;
    await ctx.db.delete(draft._id);
    return true;
  }
  if (row.state !== "active") return false;
  const now = Date.now();
  const effective = state(row, now);
  await ctx.db.patch(row._id, { state: effective === "active" ? next : effective, updated: now });
  return effective === "active";
}

export const stop = mutation({
  args: target, returns: v.boolean(),
  handler: async (ctx, args) => close(ctx, await requireUserId(ctx), args, "stopped"),
});

export const revoke = mutation({
  args: target, returns: v.boolean(),
  handler: async (ctx, args) => close(ctx, await requireUserId(ctx), args, "revoked"),
});

async function bound(ctx: QueryCtx, args: Turn, practice = false) {
  const row = await ctx.db.query("councilControls")
    .withIndex("by_request", q => q.eq("requestId", args.requestId)).unique();
  if (!row || !!row.rehearsal !== practice || row.projectId !== args.projectId ||
      row.approval !== args.approval || !row.seats.includes(args.seat)) return null;
  if (row.previewVersion !== undefined) {
    if (!args.endpoint || seatFor(row.previewVersion, args.endpoint) !== args.seat) return null;
  } else if (args.endpoint) return null;
  return row;
}

async function effectiveState(ctx: QueryCtx, row: Control) {
  const result = state(row, Date.now());
  if (result !== "active") return result;
  const latestRow = await latest(ctx, row.userId, row.projectId);
  return latestRow?._id === row._id && await hasBetaAccess(ctx, row.userId) ? "active" : "revoked";
}

async function current(ctx: MutationCtx, args: Turn, practice = false) {
  const row = await bound(ctx, args, practice);
  if (row?.state !== "active") return null;
  const next = await effectiveState(ctx, row);
  if (next === "active") return row;
  await ctx.db.patch(row._id, { state: next });
  return null;
}

function matches(args: Turn) {
  return (t: Control["turns"][number]) => t.seat === args.seat && t.round === args.round;
}

// A committed start is spent even if the worker never receives its permit.
// The two short deadlines govern sending and answering, never reassignment.
export const start = internalMutation({
  args: attempt,
  returns: v.union(v.literal(false), v.object({
    attemptId: v.string(), issuedAt: v.number(), sendUntil: v.number(), replyUntil: v.number(),
  })),
  handler: async (ctx, args) => {
    const { attemptId } = args;
    const issuedAt = Date.now();
    const replyUntil = issuedAt + replyWindow;
    if (!uuid(attemptId) || !await spend(ctx, args, false, { attemptId, issuedAt })) return false;
    return { attemptId, issuedAt, sendUntil: issuedAt + sendWindow, replyUntil };
  },
});

async function spend(ctx: MutationCtx, args: Turn, practice: boolean,
  worker?: { attemptId: string; issuedAt: number }) {
  const row = await current(ctx, args, practice);
  if (!row || row.turns.length >= 6 || row.turns.some(t => t.answer === null) ||
      row.turns.some(matches(args)) || args.round !== (row.turns.length < 3 ? 1 : 2)) return false;
  if (worker) {
    const deadline = worker.issuedAt + replyWindow;
    if (row.turns.some(t => t.attemptId === worker.attemptId)) return false;
    if (deadline > row.expires) {
      // No eligible turn can finish within the remaining grant.
      await ctx.db.patch(row._id, { state: "uncertain" });
      return false;
    }
    await ctx.scheduler.runAt(deadline, internal.council.timeout, { id: row._id, index: row.turns.length });
  } else if (!practice) return false;
  const entry = { seat: args.seat, round: args.round, answer: null, ...worker };
  await ctx.db.patch(row._id, { turns: [...row.turns, entry], updated: Date.now() });
  return true;
}

// One wake-up per discussion turn so subscriptions update even if a worker dies.
// All reads and writes also enforce the deadline if this callback runs late.
export const timeout = internalMutation({
  args: { id: v.id("councilControls"), index: v.number() }, returns: v.null(),
  handler: async (ctx, { id, index }) => {
    const row = await ctx.db.get(id);
    if (!row || row.rehearsal || row.state !== "active" || row.turns[index]?.answer !== null) return null;
    const next = state(row, Date.now());
    if (next !== "active") await ctx.db.patch(id, { state: next });
    return null;
  },
});

// An advisory recheck for the original worker, never a new grant. A pause
// after this check can still race Stop. The worker must check its own clock.
export const canSend = internalQuery({
  args: attempt, returns: v.boolean(),
  handler: async (ctx, args) => {
    const row = await bound(ctx, args);
    const entry = row?.turns.find(matches(args));
    return !!row && entry?.attemptId === args.attemptId && entry.answer === null && entry.observed === undefined &&
      entry.issuedAt !== undefined && Date.now() < entry.issuedAt + sendWindow &&
      await effectiveState(ctx, row) === "active";
  },
});

// A separate signed-in owner observation is required in addition to the worker
// receipt. Both sides are simulated locally. This never verifies a provider.
export const observeSimulation = internalMutation({
  args: { ...target, round: turn.round, endpoint: endpointShape, answer: v.string() },
  returns: v.boolean(),
  handler: async (ctx, { projectId, requestId, round, endpoint, answer }) => {
    const row = await latest(ctx, await requireBetaAccess(ctx), projectId);
    if (!row?.previewVersion || row.requestId !== requestId || !digest(answer) ||
        await effectiveState(ctx, row) !== "active") return false;
    const entry = row.turns.at(-1);
    if (!entry || entry.round !== round || entry.seat !== seatFor(row.previewVersion, endpoint) ||
        entry.answer !== null) return false;
    if (entry.observed !== undefined && entry.observed !== answer) {
      await ctx.db.patch(row._id, { state: "uncertain", updated: Date.now() });
      return false;
    }
    entry.observed = answer;
    await ctx.db.patch(row._id, { turns: row.turns, updated: Date.now() });
    return true;
  },
});

// An owner-facing view for the eventual interface. Counts cannot establish
// a provider response or recover a recommendation without the local controller.
export const evidence = internalQuery({
  args: target,
  returns: v.union(v.null(), v.object({
    authorized: v.number(), simulatedReplies: v.number(), matchedReceipts: v.number(),
    mayStillSend: v.boolean(), providerDelivery: v.literal("unverified"),
    providerReplies: v.literal("unverified"), recommendation: v.null(),
  })),
  handler: async (ctx, { projectId, requestId }) => {
    const row = await latest(ctx, await requireBetaAccess(ctx), projectId);
    if (!row?.previewVersion || row.requestId !== requestId || !consistent(row)) return null;
    return {
      authorized: row.turns.length,
      simulatedReplies: row.turns.filter(t => t.observed !== undefined).length,
      matchedReceipts: row.turns.filter(t => t.answer !== null && t.answer === t.observed).length,
      // Stop cannot recall an outstanding permit after the final check.
      mayStillSend: row.turns.some(t => t.observed === undefined),
      providerDelivery: "unverified" as const, providerReplies: "unverified" as const,
      recommendation: null,
    };
  },
});

export const finish = internalMutation({
  args: { ...attempt, answer: v.string(), usageMicros: v.number() }, returns: v.boolean(),
  handler: (ctx, args) => recordAnswer(ctx, args, false),
});

async function recordAnswer(ctx: MutationCtx,
  args: Turn & { answer: string; attemptId?: string; usageMicros?: number }, practice: boolean) {
  const row = await bound(ctx, args, practice);
  const entry = row?.turns.find(matches(args));
  if (!row || !entry || entry.attemptId !== args.attemptId) return false;
  const next = await effectiveState(ctx, row);
  if (!practice) {
    // Only the winning attempt can record usage. It can arrive after Stop,
    // a timeout, or even a newer Council. Never overwrite an earlier amount.
    if (!args.attemptId || !uuid(args.attemptId)) return false;
    if (args.usageMicros === undefined || !validUsage(args.usageMicros) ||
        (entry.usageMicros !== undefined && entry.usageMicros !== args.usageMicros)) {
      if (row.state === "active") await ctx.db.patch(row._id, { state: next === "active" ? "uncertain" : next });
      return false;
    }
    entry.usageMicros = args.usageMicros;
  }
  if (next !== "active") {
    await ctx.db.patch(row._id, { turns: row.turns, state: row.state === "active" ? next : row.state });
    return false;
  }
  // A leaked winning claim alone must never release the next prompt. Late
  // usage above is retained independently, without accepting a late answer.
  if (!digest(args.answer) || (entry.answer !== null && entry.answer !== args.answer) ||
      (row.previewVersion && (entry.observed !== args.answer || args.usageMicros !== 0))) {
    await ctx.db.patch(row._id, { turns: row.turns, state: "uncertain", updated: Date.now() });
    return false;
  }
  if (entry.answer === null) {
    entry.answer = args.answer;
    await ctx.db.patch(row._id, {
      turns: row.turns, updated: Date.now(), state: row.turns.length === 6 ? "complete" : "active",
    });
  }
  return true;
}

export const uncertain = internalMutation({
  args: attempt, returns: v.boolean(),
  handler: async (ctx, args) => {
    const row = await current(ctx, args);
    // Either start or finish can commit before the worker loses its reply.
    // Close the active discussion even when this receipt is already stored.
    if (!row || row.turns.find(matches(args))?.attemptId !== args.attemptId) return false;
    await ctx.db.patch(row._id, { state: "uncertain", updated: Date.now() });
    return true;
  },
});

// A single existing project must be explicitly selected on the server. It
// must belong to this admin and have no prior Council, including stopped ones.
function enabled(projectId: Id<"objects">, userId: string) {
  return process.env.COUNCIL_REHEARSAL_PROJECT_ID === projectId && isAdminUserId(userId);
}

async function available(ctx: QueryCtx, userId: string, projectId: Id<"objects">) {
  if (!enabled(projectId, userId)) return false;
  const project = await ctx.db.get(projectId);
  if (project?.kind !== "project" || project.userId !== userId) return false;
  const prior = await ctx.db.query("councilControls")
    .withIndex("by_project", q => q.eq("projectId", projectId)).first();
  return prior === null;
}

export const practiceAvailable = query({
  args: { projectId: v.id("objects") }, returns: v.boolean(),
  handler: async (ctx, { projectId }) => available(ctx, await requireUserId(ctx), projectId),
});

export const beginPractice = mutation({
  args: { projectId: v.id("objects"), consent: v.literal(consent) },
  returns: v.boolean(),
  handler: async (ctx, args): Promise<boolean> => {
    const userId = await requireUserId(ctx);
    const { projectId } = args;
    if (!(await available(ctx, userId, projectId))) return false;
    const updated = Date.now();
    const expires = updated + 900_000;
    const { requestId, approval, seats } = script(projectId, userId, expires);
    const id = await ctx.db.insert("councilControls", {
      projectId, userId, requestId, approval, seats, updated, expires, state: "active", turns: [],
      rehearsal: { phase: "racing", checkAt: 0 },
    });
    for (const step of ["a", "b"] as const) {
      await ctx.scheduler.runAfter(0, internal.council.practiceStep, { id, step });
    }
    return true;
  },
});

// Each invocation is a separate transaction. None has a transport or a
// provider credential. A job carries only a record ID and a fixed step.
export const practiceStep = internalMutation({
  args: { id: v.id("councilControls"), step: v.union(
    v.literal("a"), v.literal("b"), v.literal("restart"), v.literal("check"),
  ) },
  returns: v.null(),
  handler: async (ctx, { id, step }): Promise<null> => {
    const row = await ctx.db.get(id);
    if (!row?.rehearsal) return null;
    const { rehearsal, projectId, userId, expires, turns } = row;
    const { phase, winner, checkAt } = rehearsal;
    const now = Date.now();
    const race = step === "a" || step === "b";
    if (race && (phase !== "racing" || step === winner)) return null;
    if (step === "restart" && phase !== "restart") return null;
    if (step === "check" && (phase !== "waiting" || now < checkAt)) return null;

    const effective = state(row, now);
    const inconclusive = async () => {
      await ctx.db.patch(id, {
        state: effective === "active" ? "uncertain" : effective,
        rehearsal: { ...rehearsal, phase: "inconclusive" },
      });
      return null;
    };
    const { requestId, approval, seats, receipts } = script(projectId, userId, expires);
    if (!enabled(projectId, userId) || (await latest(ctx, userId, projectId))?._id !== id ||
        row.requestId !== requestId || approval !== row.approval || !consistent(row) ||
        seats.some((seat, i) => row.seats[i] !== seat) || now >= expires ||
        !(effective === "active" || (step === "check" && effective === "stopped"))) return inconclusive();

    const first = { projectId, requestId, approval, seat: seats[0], round: 1 as const };
    if (race && !winner) {
      if (turns.length || !await spend(ctx, first, true)) return inconclusive();
      await ctx.db.patch(id, { rehearsal: { ...rehearsal, winner: step } });
      return null;
    }

    // Only the other contender can schedule the restart. Both must see the
    // same spent turn. A repeated callback cannot stand in for its peer.
    if (!winner || turns.length !== 1 || turns[0].seat !== first.seat) return inconclusive();
    if (step !== "check") {
      if (turns[0].answer !== null || await spend(ctx, first, true)) return inconclusive();
      if (race) {
        await ctx.db.patch(id, { rehearsal: { ...rehearsal, phase: "restart" } });
        await ctx.scheduler.runAfter(1000, internal.council.practiceStep, { id, step: "restart" });
        return null;
      }
      // Simulated restart. The known receipt represents the original turn.
      // No new turn was issued and no lost model answer is reconstructed.
      const due = now + 120_000;
      if (due >= expires || !await recordAnswer(ctx, { ...first, answer: receipts[0] }, true))
        return inconclusive();
      // With the receipt recorded, only the duplicate-turn rule should
      // refuse this seat. The one-outstanding-turn rule no longer applies.
      if (await spend(ctx, first, true)) return inconclusive();
      await ctx.db.patch(id, { rehearsal: { phase: "waiting", checkAt: due, winner } });
      await ctx.scheduler.runAt(due, internal.council.practiceStep, { id, step: "check" });
      return null;
    }

    // An otherwise eligible second turn must actually be denied. A tap,
    // a missing receipt, a revoked grant or an expired window proves nothing.
    if (turns[0].answer !== receipts[0] || checkAt <= 0 || row.updated > checkAt) return inconclusive();
    const second = { ...first, seat: seats[1] };
    const started = await spend(ctx, second, true);
    if (effective === "stopped" && !started) {
      await ctx.db.patch(id, { rehearsal: { ...rehearsal, phase: "blocked" } });
    } else if (started && effective === "active" &&
               await recordAnswer(ctx, { ...second, answer: receipts[1] }, true)) {
      await ctx.db.patch(id, { state: "stopped", rehearsal: { ...rehearsal, phase: "missed" } });
    } else return inconclusive();
    return null;
  },
});
