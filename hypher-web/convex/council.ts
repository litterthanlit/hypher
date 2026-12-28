// A control record, never a queue. Only the owner can inspect or stop a request.
// No public function creates a grant, starts a turn or supplies an answer.
import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { hasBetaAccess, requireBetaAccess, requireUserId } from "./lib/auth";

const target = { projectId: v.id("objects"), requestId: v.string() };
const turn = {
  ...target, approval: v.string(), seat: v.string(), round: v.union(v.literal(1), v.literal(2)),
};
type Control = Doc<"councilControls">;
type Target = Pick<Control, "projectId" | "requestId">;
type Turn = Target & Pick<Control, "approval"> & Pick<Control["turns"][number], "seat" | "round">;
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
  const seen = new Set<string>();
  for (const [i, t] of row.turns.entries()) {
    if (t.round !== (i < 3 ? 1 : 2) || !row.seats.includes(t.seat)) return false;
    const key = t.round + t.seat;
    if (seen.has(key) || (t.answer === null ? i !== row.turns.length - 1 : !digest(t.answer))) return false;
    seen.add(key);
  }
  return (row.state === "complete") === (row.turns.length === 6 && row.turns[5].answer !== null);
}

function state(row: Control, now: number): Control["state"] {
  if (!consistent(row)) return "uncertain";
  if (row.state !== "active") return row.state;
  if (!Number.isSafeInteger(row.updated) || now < row.updated || !Number.isSafeInteger(row.expires) ||
      row.expires > row.updated + 900_000) return "uncertain";
  if (now >= row.expires) return "expired";
  return "active";
}

// Trusted adapter only. It must bind the exact approved preview, including its
// expiry, project and three sessions. No such live adapter is connected.
export const register = internalMutation({
  args: { ...target, approval: v.string(), seats: v.array(v.string()), expires: v.number() },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    const userId = await requireBetaAccess(ctx);
    const now = Date.now();
    const { projectId, requestId, approval, seats, expires } = args;
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(requestId) ||
        !digest(approval) || !validSeats(seats) || !Number.isSafeInteger(expires) ||
        expires <= now || expires > now + 900_000) return false;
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
  },
});

export const status = query({
  args: { projectId: v.id("objects") },
  returns: v.union(v.null(), v.object({
    requestId: v.string(), started: v.number(), answered: v.number(), expires: v.number(),
    state: v.union(v.literal("active"), v.literal("stopped"), v.literal("revoked"),
      v.literal("expired"), v.literal("uncertain"), v.literal("complete")),
  })),
  handler: async (ctx, { projectId }) => {
    const row = await latest(ctx, await requireUserId(ctx), projectId);
    if (!row) return null;
    return {
      requestId: row.requestId, state: state(row, Date.now()), expires: row.expires,
      started: row.turns.length, answered: row.turns.filter(t => t.answer !== null).length,
    };
  },
});

// An owner can still stop after losing beta access. Never stop a different
// request just because the user had an old project screen open.
async function close(ctx: MutationCtx, userId: string, args: Target, next: "stopped" | "revoked") {
  const row = await latest(ctx, userId, args.projectId);
  if (!row || row.requestId !== args.requestId || row.state !== "active") return false;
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

async function current(ctx: MutationCtx, args: Turn) {
  const row = await ctx.db.query("councilControls")
    .withIndex("by_request", q => q.eq("requestId", args.requestId)).unique();
  if (!row || row.state !== "active" || row.projectId !== args.projectId ||
      row.approval !== args.approval || !row.seats.includes(args.seat)) return null;
  const latestRow = await latest(ctx, row.userId, row.projectId);
  const authorized = latestRow?._id === row._id && await hasBetaAccess(ctx, row.userId);
  const next = authorized ? state(row, Date.now()) : "revoked";
  if (next === "active") return row;
  await ctx.db.patch(row._id, { state: next });
  return null;
}

function matches(args: Turn) {
  return (t: Control["turns"][number]) => t.seat === args.seat && t.round === args.round;
}

// One atomic read and write is the start boundary. No lease, retry or early
// reservation. A lost return stays spent. Only one turn can be in flight.
export const start = internalMutation({
  args: turn, returns: v.boolean(),
  handler: async (ctx, args) => {
    const row = await current(ctx, args);
    if (!row || row.turns.length >= 6 || row.turns.some(t => t.answer === null) ||
        row.turns.some(matches(args)) || args.round !== (row.turns.length < 3 ? 1 : 2)) return false;
    const entry = { seat: args.seat, round: args.round, answer: null };
    await ctx.db.patch(row._id, { turns: [...row.turns, entry], updated: Date.now() });
    return true;
  },
});

export const finish = internalMutation({
  args: { ...turn, answer: v.string() }, returns: v.boolean(),
  handler: async (ctx, args) => {
    const row = await current(ctx, args);
    const entry = row?.turns.find(matches(args));
    if (!row || !entry) return false;
    if (!digest(args.answer) || (entry.answer !== null && entry.answer !== args.answer)) {
      await ctx.db.patch(row._id, { state: "uncertain", updated: Date.now() });
      return false;
    }
    if (entry.answer === null) {
      entry.answer = args.answer;
      await ctx.db.patch(row._id, {
        turns: row.turns, updated: Date.now(), state: row.turns.length === 6 ? "complete" : "active",
      });
    }
    return true;
  },
});

export const uncertain = internalMutation({
  args: turn, returns: v.boolean(),
  handler: async (ctx, args) => {
    const row = await current(ctx, args);
    // Either start or finish can commit before the worker loses its reply.
    // Close the active discussion even when this receipt is already stored.
    if (!row || !row.turns.some(matches(args))) return false;
    await ctx.db.patch(row._id, { state: "uncertain", updated: Date.now() });
    return true;
  },
});
