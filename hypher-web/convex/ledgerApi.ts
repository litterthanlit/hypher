/**
 * The decision ledger's hosted face (M2 slice 5): `record_ops` and the ledger read route, for the three
 * kinds of caller every agent write has (an API key, an OAuth token, a signed-in session). The routes
 * (`/api/mcp`, `/api/agent/events`, `/api/cli/ledger`) call the `...FromApiRequest`, `...FromOAuthRequest`,
 * and `...FromSession` actions; those check who the caller is, rate limit, find the project, and call
 * the internal functions below, which are the only code that decides anything.
 *
 * What the server decides, never the writer:
 * - Origin. Every op a caller sends is an `agent` op. `human` is set only by a checked route that does
 *   not exist for a hosted caller (`agentContext` in shared/ledgerStore.ts), and a request that names an
 *   origin, a status, or an approval is refused (`readRecordOpsRequest`).
 * - Approval. A `decision.approve` applies only when the capture it cites is project-owned, active, and
 *   pinned as a decision by a person in the web app (`verifyPinnedCaptures`, which uses the same rule as
 *   a v1 save). An agent can carry the op, never the authority.
 * - Mode. `record_ops` is accepted only for a project whose ledger mode is `on`, or whose ledger begins with
 *   this save (`ledgerStartFor`). In `off` the ledger does nothing; in `shadow` it follows saves made the v1
 *   way, and a second writer would break that.
 */
import { action, internalMutation, internalQuery } from "./_generated/server";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import { runAsApiKeyUser, runAsOAuthUser, runAsSessionUser, touchOnOk } from "./lib/authenticatedAction";
import { verifyLedgerOpsHookEvidence } from "./lib/hookEvidenceVerify";
import { isCheckCommand } from "../shared/checkCommand";
import { appendAndStore, loadLedgerRow, planLedgerRead } from "./lib/ledgerEngine";
import { ledgerReadWireValidator, recordOpsWireValidator } from "./lib/ledgerValidators";
import { sameLinkedRepo } from "./lib/handoffRows";
import { answerFor } from "./lib/ledgerAnswer";
import { projectForRepository } from "../shared/githubRepo";
import { actorFor, buildLedgerRead, describeResults, ledgerEventSummary, ledgerNotOnMessage, readLedgerQuery, readRecordOpsRequest, type LedgerReadQuery } from "../shared/ledgerApi";
import { ledgerCallKey, parseLedgerCall, type LedgerRawOp } from "../shared/ledgerOps";
import { lastSaveOf, WEB_NOTES_KEY } from "../shared/ledgerSync";
import { ledgerModeOf, outcomeRow } from "../shared/ledgerStore";
import { ledgerStartFor } from "./lib/webNotes";

type Wire = {
  ok: boolean;
  status: number;
  code?: string;
  error?: string;
  [key: string]: unknown;
};

const RECORD_OPS_LIMIT = { bucket: "ledger-record-ops", requests: 60, window: "1h" };
const RECORD_OPS_OAUTH_LIMIT = { bucket: "ledger-record-ops-oauth", requests: 60, window: "1h" };
const LEDGER_READ_LIMIT = { bucket: "ledger-read", requests: 120, window: "1h" };
const LEDGER_READ_OAUTH_LIMIT = { bucket: "ledger-read-oauth", requests: 120, window: "1h" };

function invalidId(error: unknown): Wire | null {
  const message = error instanceof Error ? error.message : String(error);
  if (message.includes("Expected ID") || message.includes("ArgumentValidationError") || message.includes("does not match validator")) {
    return { ok: false, status: 400, code: "invalid", error: "Invalid project id" };
  }
  return null;
}

// ---- record_ops ------------------------------------------------------------------------------

/**
 * One call to the ledger, as the user the caller is. Checks, in order, and writes nothing until the last:
 * the project is the user's; its ledger mode is `on`; the call is well formed (a malformed op refuses the
 * whole call); the repository is the one a human linked to the project. Then `appendAndStore` takes the
 * call in this transaction: the ops, the folded rows, the checkpoint, the ledger row, the window row of
 * this revision (what a v1 reader reads), and one writeback in Pulse, the way a v1 save leaves one.
 */
export const recordOpsForUser = internalMutation({
  args: {
    userId: v.string(),
    projectId: v.id("objects"),
    source: v.string(),
    call: v.any(),
    userAgent: v.optional(v.string()),
    allowHookEvidence: v.optional(v.boolean()),
    sealFingerprint: v.optional(v.string()),
    now: v.number(),
  },
  returns: recordOpsWireValidator,
  handler: async (ctx, args): Promise<Wire> => {
    const project = await ctx.db.get(args.projectId);
    if (!project || project.userId !== args.userId || project.kind !== "project") {
      return { ok: false, status: 400, code: "wrong-project", error: "project-not-found" };
    }
    const matched = { matchedProjectId: String(args.projectId), matchedProjectName: project.name ?? "Project" };
    const ledger = await loadLedgerRow(ctx, args.userId, args.projectId);
    const start = await ledgerStartFor(ctx, args.userId, project, ledger);
    const mode = ledgerModeOf(ledger);
    const headRevision = ledger?.revision ?? 0;
    if (!start && mode !== "on") {
      return { ok: false, status: 409, code: "ledger-not-on", error: ledgerNotOnMessage(mode, "record_ops"), headRevision, ...matched };
    }
    const parsed = parseLedgerCall(args.call);
    if (!parsed.ok) return { ok: false, status: 400, code: "invalid", error: parsed.error, headRevision, ...matched };
    if (parsed.value.idempotencyKey === WEB_NOTES_KEY) {
      return { ok: false, status: 400, code: "invalid", error: `idempotencyKey "${WEB_NOTES_KEY}" is Hypher's own. Send another.`, headRevision, ...matched };
    }
    // Reject before provenance downgrade. A legacy checkpoint cannot authorize a now-disallowed command.
    if (parsed.value.ops.some((op) => op.type === "evidence.record" && op.capturedBy === "hook" && !isCheckCommand(op.command))) {
      return { ok: false, status: 400, code: "invalid", error: "Hook evidence must use an allowlisted check command.", headRevision, ...matched };
    }
    const verifiedOps = await verifyLedgerOpsHookEvidence(ctx, {
      userId: args.userId,
      projectId: args.projectId,
      branch: parsed.value.repo.branch,
      ops: parsed.value.ops,
      allowHookEvidence: args.allowHookEvidence === true,
    });
    // A retry is the same call even when the checkpoint that vouched for its checks has moved on since.
    // What was decided about each check the first time stands, so the answer is the first answer.
    const claimsHook = verifiedOps.some((op, index) => op !== parsed.value.ops[index]);
    const earlier = claimsHook ? await ctx.db
      .query("handoffOps")
      .withIndex("by_user_project_idempotency", (q) => q.eq("userId", args.userId).eq("projectId", args.projectId).eq("idempotencyKey", ledgerCallKey(parsed.value)))
      .take(parsed.value.ops.length) : [];
    const decided = new Map(earlier.map((doc) => [doc.index, JSON.parse(doc.payload) as LedgerRawOp]));
    const call = {
      ...parsed.value,
      ops: verifiedOps.map((op, index) => {
        const before = decided.get(index);
        return op !== parsed.value.ops[index] && before?.type === "evidence.record" ? { ...op, capturedBy: before.capturedBy } : op;
      }),
    };
    if (!sameLinkedRepo(project.githubRepo, call.repo.repository)) {
      return { ok: false, status: 400, code: "wrong-project", error: "Handoff repository does not match the linked project.", headRevision, ...matched };
    }

    const stored = await appendAndStore(ctx, {
      userId: args.userId,
      projectId: args.projectId,
      call,
      actor: actorFor(args.source, args.userAgent),
      start,
      ...(args.sealFingerprint ? { sealFingerprint: args.sealFingerprint } : {}),
      now: args.now,
      event: ({ revision, outcomes, branch }) => {
        const summary = ledgerEventSummary({ revision, branch, ...describeResults(call.ops, outcomes.map(outcomeRow)) });
        return { source: args.source, title: summary.title, body: summary.body, ...(call.repo.repository ? { repo: call.repo.repository } : {}) };
      },
    });
    const result = stored.result;
    if (!result.ok) {
      return { ok: false, status: result.status, code: result.code, error: result.error, headRevision: result.headRevision, ...matched };
    }

    const answer = await answerFor(ctx, { userId: args.userId, projectId: args.projectId }, call.ops, result.outcomes.map(outcomeRow));
    return {
      ok: true,
      status: 200,
      code: result.replay ? "already-recorded" : "recorded",
      replay: result.replay,
      revision: result.revision,
      headRevision: result.replay ? Math.max(result.revision, headRevision) : result.revision,
      idempotencyKey: result.idempotencyKey,
      ...matched,
      branch: stored.branch ?? call.repo.branch,
      ...(stored.handoffId ? { handoffId: String(stored.handoffId) } : {}),
      ...(stored.eventId ? { eventId: String(stored.eventId) } : {}),
      ...answer,
      transfersCode: false,
      checksOut: false,
    };
  },
});

type RecordOpsInput = { request: unknown; userAgent?: string; allowHookEvidence?: boolean; sealFingerprint?: string };

/**
 * Who the caller is has been checked. Find the project (the id the caller named, or the one a human linked
 * to the repository the call names; an unmatched repository never creates a project) and run the call.
 */
async function recordOpsForAuthenticatedUser(
  ctx: { runMutation: (...args: any[]) => Promise<Wire>; runQuery: (...args: any[]) => Promise<unknown> },
  userId: string,
  input: RecordOpsInput
): Promise<Wire> {
  const request = readRecordOpsRequest(input.request);
  if (!request.ok) return { ok: false, status: 400, code: "invalid", error: request.error };
  let projectId = request.value.projectId;
  if (!projectId) {
    const repo = (request.value.call.repo ?? {}) as { repository?: unknown };
    const repository = typeof repo.repository === "string" ? repo.repository : undefined;
    const projects = await ctx.runQuery(internal.agentEvents.listProjectsForApiUser, { userId }) as Array<{ id: string; name?: string; githubRepo?: string }>;
    const found = projectForRepository(projects, repository);
    if (!found) {
      return {
        ok: false,
        status: 400,
        code: "unmatched",
        error: `No Hypher project is linked to ${repository ?? "this repository"}. Link it in Settings → Integrations, or run \`hypher link\`.`,
      };
    }
    projectId = found.id;
  }
  try {
    return await ctx.runMutation(internal.ledgerApi.recordOpsForUser, {
      userId,
      projectId,
      source: request.value.source,
      call: request.value.call,
      ...(input.userAgent ? { userAgent: input.userAgent.slice(0, 200) } : {}),
      allowHookEvidence: input.allowHookEvidence === true,
      ...(input.sealFingerprint ? { sealFingerprint: input.sealFingerprint } : {}),
      now: Date.now(),
    });
  } catch (error) {
    const invalid = invalidId(error);
    if (invalid) return invalid;
    throw error;
  }
}

export const recordOpsFromApiRequest = action({
  args: { apiKey: v.string(), request: v.any(), userAgent: v.optional(v.string()), sealFingerprint: v.optional(v.string()) },
  returns: recordOpsWireValidator,
  handler: async (ctx, args): Promise<Wire> => await runAsApiKeyUser(
    ctx,
    { apiKey: args.apiKey, rateLimit: RECORD_OPS_LIMIT, touchWhen: touchOnOk },
    (userId) => recordOpsForAuthenticatedUser(ctx, userId, { ...args, allowHookEvidence: true })
  ),
});

export const recordOpsFromOAuthRequest = action({
  args: { tokenHash: v.string(), resource: v.string(), scope: v.string(), now: v.number(), serverSecret: v.string(), request: v.any(), userAgent: v.optional(v.string()), sealFingerprint: v.optional(v.string()) },
  returns: recordOpsWireValidator,
  handler: async (ctx, args): Promise<Wire> => await runAsOAuthUser(
    ctx,
    { ...args, rateLimit: RECORD_OPS_OAUTH_LIMIT },
    (userId) => recordOpsForAuthenticatedUser(ctx, userId, { ...args, allowHookEvidence: false })
  ),
});

export const recordOpsFromSession = action({
  args: { request: v.any(), userAgent: v.optional(v.string()), sealFingerprint: v.optional(v.string()) },
  returns: recordOpsWireValidator,
  handler: async (ctx, args): Promise<Wire> => await runAsSessionUser(
    ctx,
    { rateLimit: RECORD_OPS_LIMIT },
    (userId) => recordOpsForAuthenticatedUser(ctx, userId, { ...args, allowHookEvidence: false })
  ),
});

// ---- The read route --------------------------------------------------------------------------

/** How far back the newest save of a branch is looked for. Not found only means that an agent is asked to save once more. */
const LAST_SAVE_OPS = 200;

/**
 * The ledger as one reader should see it: for a project in mode `on`, the budgeted note for the
 * reader's branch and the structured items, disputes, and workstreams, paged. For any other mode, a
 * plain answer that the ledger is not on. Only reads; the reader's own checks are the same as a resume's
 * (the ledger must be whole and in step with the saved rows, or the answer says so).
 */
export const readForUser = internalQuery({
  args: { userId: v.string(), projectId: v.id("objects"), query: v.any(), now: v.number() },
  returns: ledgerReadWireValidator,
  handler: async (ctx, args): Promise<Wire> => {
    const project = await ctx.db.get(args.projectId);
    if (!project || project.userId !== args.userId || project.kind !== "project") {
      return { ok: false, status: 400, code: "wrong-project", error: "project-not-found" };
    }
    const matched = { matchedProjectId: String(args.projectId), matchedProjectName: project.name ?? "Project" };
    const parsed = readLedgerQuery(args.query);
    if (!parsed.ok) return { ok: false, status: 400, code: "invalid", error: parsed.error, ...matched };
    const query: LedgerReadQuery = parsed.value;
    if (query.repository && !sameLinkedRepo(project.githubRepo, query.repository)) {
      return { ok: false, status: 400, code: "wrong-project", error: "That repository does not match the linked project.", ...matched };
    }
    const ledger = await loadLedgerRow(ctx, args.userId, args.projectId);
    const start = await ledgerStartFor(ctx, args.userId, project, ledger);
    const mode = ledgerModeOf(ledger);
    if (!start && mode !== "on") {
      return { ok: true, status: 200, code: "ledger-not-on", ledgerOn: false, mode, message: ledgerNotOnMessage(mode, "read_ledger"), ...matched, transfersCode: false, checksOut: false };
    }
    const plan = await planLedgerRead(ctx, {
      userId: args.userId,
      projectId: args.projectId,
      ledger,
      start,
      branch: query.branch,
      skipNote: query.section !== "all" || !!query.cursor,
    });
    if (plan.kind === "refused") return { ok: false, status: plan.status, code: plan.code, error: plan.error, headRevision: plan.headRevision, ...matched };
    const read = buildLedgerRead(
      plan.state,
      { revision: plan.revision, now: args.now, branchSave: plan.branchSave, fallbackBranch: plan.branch, repository: project.githubRepo },
      query
    );
    // The Stop hook asks this before it asks an agent for a save, so it is answered only beside the workstreams.
    const lastSave = query.section === "workstreams" && query.branch && !read.branchClosed
      ? lastSaveOf(
        await ctx.db
          .query("handoffOps")
          .withIndex("by_user_project_seq", (q) => q.eq("userId", args.userId).eq("projectId", args.projectId))
          .order("desc")
          .take(LAST_SAVE_OPS),
        query.branch
      )
      : undefined;
    return { ok: true, status: 200, code: "ledger", ledgerOn: true, mode: "on", ...matched, ...read, ...(lastSave ? { lastSave } : {}), transfersCode: false, checksOut: false };
  },
});

type ReadInput = { query: unknown };

async function readForAuthenticatedUser(
  ctx: { runQuery: (...args: any[]) => Promise<any> },
  userId: string,
  input: ReadInput
): Promise<Wire> {
  const parsed = readLedgerQuery(input.query);
  if (!parsed.ok) return { ok: false, status: 400, code: "invalid", error: parsed.error };
  let projectId = parsed.value.projectId;
  if (!projectId) {
    if (!parsed.value.repository) {
      return { ok: false, status: 400, code: "invalid", error: "Name the project: projectId, or the repository (owner/repo) a human linked to it." };
    }
    const projects = await ctx.runQuery(internal.agentEvents.listProjectsForApiUser, { userId }) as Array<{ id: string; name?: string; githubRepo?: string }>;
    const found = projectForRepository(projects, parsed.value.repository);
    if (!found) {
      return {
        ok: false,
        status: 400,
        code: "unmatched",
        error: `No Hypher project is linked to ${parsed.value.repository}. Link it in Settings → Integrations, or run \`hypher link\`.`,
      };
    }
    projectId = found.id;
  }
  try {
    return await ctx.runQuery(internal.ledgerApi.readForUser, { userId, projectId, query: parsed.value, now: Date.now() });
  } catch (error) {
    const invalid = invalidId(error);
    if (invalid) return invalid;
    throw error;
  }
}

export const readFromApiRequest = action({
  args: { apiKey: v.string(), query: v.any() },
  returns: ledgerReadWireValidator,
  handler: async (ctx, args): Promise<Wire> => await runAsApiKeyUser(
    ctx,
    { apiKey: args.apiKey, rateLimit: LEDGER_READ_LIMIT, touchWhen: touchOnOk },
    (userId) => readForAuthenticatedUser(ctx, userId, args)
  ),
});

export const readFromOAuthRequest = action({
  args: { tokenHash: v.string(), resource: v.string(), scope: v.string(), now: v.number(), serverSecret: v.string(), query: v.any() },
  returns: ledgerReadWireValidator,
  handler: async (ctx, args): Promise<Wire> => await runAsOAuthUser(
    ctx,
    { ...args, rateLimit: LEDGER_READ_OAUTH_LIMIT },
    (userId) => readForAuthenticatedUser(ctx, userId, args)
  ),
});

export const readFromSession = action({
  args: { query: v.any() },
  returns: ledgerReadWireValidator,
  handler: async (ctx, args): Promise<Wire> => await runAsSessionUser(
    ctx,
    { rateLimit: LEDGER_READ_LIMIT },
    (userId) => readForAuthenticatedUser(ctx, userId, args)
  ),
});
