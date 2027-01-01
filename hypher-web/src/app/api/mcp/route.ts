import { NextRequest, NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { fetchAction, fetchMutation, fetchQuery } from "convex/nextjs";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import type { ActivityEntry, AgentEvent, AnyObject, Handoff, Project, ProjectAction, ProjectMemory } from "@/types";
import {
  HYPHER_MCP_SCOPE,
  baseUrlFromRequest,
  mcpWwwAuthenticateChallenge,
  oauthConsentServerSecret,
  sha256Base64url,
} from "@/lib/oauthBridge";
import { saveQuestionLine } from "../../../../shared/handoffNote";
import { withApprovalAsk } from "../../../../shared/decisionApproval";
import { canonicalizeOAuthResource } from "../../../../shared/oauthResources";
import { projectForRepository } from "../../../../shared/githubRepo";
import { buildSealProposal, describeRetired, retiredRulesBody, sealDecisions, sealRetirements, type SealInput } from "../../../../shared/handoffSeal";
import { checkLedgerCall, describeLedgerSave, planLedgerSeal, type DecisionItem, type LedgerSealInput } from "../../../../shared/ledgerSeal";
import { workstreamRank } from "../../../../shared/ledgerFold";
import { canonicalJson, parseRepoSnapshot, sha256Hex } from "../../../../shared/structuredHandoff";
import { PACKET_AGENT_EVENT_FETCH_LIMIT, prioritizeAgentEventsForPacket } from "../../../../shared/projectMemoryGenerate";
import { hydratePacketAgentEvents } from "@/lib/projectContext";
import { isRequestBodyTooLarge, readJsonWithLimit } from "@/lib/requestBody";
import {
  buildMcpToolResult,
  formatAgentEventWriteResult,
  formatHandoffAcknowledgeResult,
  formatHandoffResumeResult,
  formatLedgerReadResult,
  formatRecordOpsResult,
  formatSearchLedgerResult,
  formatUnmatchedRepositoryResult,
  formatWriteProjectMemoryResult,
  getHypherMcpToolDescriptors,
  HYPHER_MCP_INSTRUCTIONS,
  isMcpWriteTool,
  isStructuredHandoffResume,
  latestStructuredHandoff,
  mcpToolNeedsProjectContext,
  parseHandoffResumeArgs,
  parseHandoffAcknowledgeArgs,
  parsePostAgentEventArgs,
  parseWriteProjectMemoryArgs,
  resolveZeroArgumentProject,
  type HypherMcpContext,
  type HypherMcpProjectContext,
  type HypherMcpToolResult,
} from "@/lib/mcpTools";

export const runtime = "nodejs";
const MAX_BODY_BYTES = 25_000;

type JsonRpcRequest = {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: any;
};

function mcpRequestResource(req: NextRequest): string {
  const baseUrl = baseUrlFromRequest(req.url);
  return canonicalizeOAuthResource(baseUrl) ?? baseUrl;
}

function jsonRpc(id: JsonRpcRequest["id"], result: unknown, status = 200) {
  return NextResponse.json({ jsonrpc: "2.0", id: id ?? null, result }, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

function jsonRpcError(id: JsonRpcRequest["id"], code: number, message: string, status = 200, headers?: HeadersInit) {
  return NextResponse.json({ jsonrpc: "2.0", id: id ?? null, error: { code, message } }, {
    status,
    headers: { "Cache-Control": "no-store", ...headers },
  });
}

function authChallenge(req: NextRequest) {
  return mcpWwwAuthenticateChallenge(req.url);
}

function bearerToken(req: NextRequest): string | null {
  const header = req.headers.get("authorization") ?? "";
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match?.[1]?.trim() || null;
}

async function hasClerkSession(): Promise<boolean> {
  try {
    const { userId } = await auth();
    return Boolean(userId);
  } catch {
    return false;
  }
}

async function unauthenticatedMcpChallenge(req: NextRequest, id: JsonRpcRequest["id"]) {
  if (bearerToken(req) || await hasClerkSession()) {
    return null;
  }
  return jsonRpcError(id, -32001, "unauth", 401, {
    "WWW-Authenticate": authChallenge(req),
  });
}

function isMissingConvexFunctionError(err: unknown): boolean {
  return err instanceof Error && err.message.includes("Could not find public function");
}

function mapProject(row: any): Project | null {
  if (!row || row.kind !== "project") return null;
  return {
    id: String(row._id ?? row.id),
    kind: "project",
    name: row.name ?? "Untitled project",
    description: row.description ?? "",
    status: row.status ?? "active",
    priority: row.priority,
    blockers: row.blockers,
    lastActivity: row.lastActivity,
    githubRepo: row.githubRepo,
    githubLastSync: row.githubLastSync,
    createdAt: row.createdAt,
    modifiedAt: row.modifiedAt,
  };
}

function packetAgentEvents(
  events: AgentEvent[],
  memory?: ProjectMemory | null,
  captures: AnyObject[] = [],
): AgentEvent[] {
  return hydratePacketAgentEvents(
    prioritizeAgentEventsForPacket(events, PACKET_AGENT_EVENT_FETCH_LIMIT),
    memory,
    captures,
  );
}

async function getProjectContext(projectId: string, token: string): Promise<HypherMcpProjectContext> {
  const generationInput = await fetchQuery(
    api.projectMemories.generationInput,
    { projectId: projectId as Id<"objects"> },
    { token }
  ) as {
    project: Project;
    items: AnyObject[];
    activities: ActivityEntry[];
    githubSummary?: string;
  };

  const [memories, actions, agentEvents, handoffs, subscription] = await Promise.all([
    fetchQuery(api.projectMemories.listForDashboard, {}, { token }) as Promise<ProjectMemory[]>,
    fetchQuery(api.actions.listForProject, { projectId: projectId as Id<"objects"> }, { token }) as Promise<ProjectAction[]>,
    fetchQuery(api.agentEvents.listForProject, { projectId: projectId as Id<"objects">, limit: PACKET_AGENT_EVENT_FETCH_LIMIT }, { token }) as Promise<AgentEvent[]>,
    fetchQuery(api.handoffs.listForProject, { projectId: projectId as Id<"objects">, limit: 6, withLedgerNote: true }, { token }) as Promise<Handoff[]>,
    fetchQuery(api.subscriptions.getMine, {}, { token }) as Promise<{ status?: string; plan?: string } | null>,
  ]);

  const memory = memories.find((item) => item.projectId === projectId) ?? null;
  const captures = generationInput.items;

  return {
    project: generationInput.project,
    memory,
    captures,
    activity: generationInput.activities,
    actions,
    agentEvents: packetAgentEvents(agentEvents, memory, captures),
    handoffs,
    subscription,
  };
}

async function getMcpContext(token: string, projectId?: string): Promise<HypherMcpContext> {
  const rows = await fetchQuery(api.objects.list, {}, { token });
  const projects = rows.map(mapProject).filter((project): project is Project => Boolean(project));
  const projectContexts: HypherMcpContext["projectContexts"] = {};

  if (projectId) {
    projectContexts[projectId] = await getProjectContext(projectId, token);
  }

  return { projects, projectContexts };
}

function isHypherApiKey(token: string | null): token is string {
  return typeof token === "string" && token.startsWith("hyp_");
}

async function getMcpContextForApiKey(apiKey: string, projectId?: string): Promise<HypherMcpContext | null> {
  type ApiKeyData = { projects: Project[]; projectContext: HypherMcpProjectContext | null } | null;
  const read = async () => await fetchQuery(api.mcpApiKey.dataForApiKey, { key: apiKey, projectId }) as ApiKeyData;
  let data: ApiKeyData;
  try {
    data = await read();
    if (!data) {
      const recheck = await fetchAction(api.mcpApiKey.recheckKey, { key: apiKey });
      if (recheck === "rate-limited") throw new Error("Rate limited. Wait a minute, then try again.");
      if (recheck === "ok") data = await read();
    }
  } catch (err) {
    if (isMissingConvexFunctionError(err)) {
      console.warn("[api/mcp] mcpApiKey.dataForApiKey is unavailable in the configured Convex backend");
      return null;
    }
    throw err;
  }
  if (!data) return null;

  return {
    projects: data.projects,
    projectContexts: projectId && data.projectContext ? { [projectId]: data.projectContext } : {},
  };
}

/**
 * The secret that proves a Convex call comes from this server. Convex refuses a token hash without it.
 * Missing configuration is logged once per request and reads as "not signed in", never as a crash.
 */
function oauthServerSecret(): string {
  const secret = oauthConsentServerSecret();
  if (!secret) console.error("[api/mcp] HYPHER_OAUTH_CONSENT_SECRET missing: OAuth callers cannot be verified");
  return secret ?? "";
}

async function getMcpContextForTokenHash(tokenHash: string, resource: string, projectId?: string): Promise<HypherMcpContext | null> {
  const now = Date.now();
  const serverSecret = oauthServerSecret();

  let validated: unknown;
  try {
    validated = await fetchMutation(api.oauth.validateAccessToken, {
      tokenHash,
      resource,
      scope: HYPHER_MCP_SCOPE,
      now,
      serverSecret,
    });
  } catch (err) {
    if (isMissingConvexFunctionError(err)) {
      console.warn("[api/mcp] oauth.validateAccessToken is unavailable in the configured Convex backend");
      return null;
    }
    throw err;
  }
  if (!validated) return null;

  let data: { projects: Project[]; projectContext: HypherMcpProjectContext | null } | null;
  try {
    data = await fetchQuery(api.oauthContext.dataForToken, {
      tokenHash,
      resource,
      scope: HYPHER_MCP_SCOPE,
      projectId,
      now,
      serverSecret,
    }) as { projects: Project[]; projectContext: HypherMcpProjectContext | null } | null;
  } catch (err) {
    if (isMissingConvexFunctionError(err)) {
      console.warn("[api/mcp] oauthContext.dataForToken is unavailable in the configured Convex backend");
      return null;
    }
    throw err;
  }
  if (!data) return null;

  const projectContext = data.projectContext
    ? {
      ...data.projectContext,
      agentEvents: packetAgentEvents(
        data.projectContext.agentEvents,
        data.projectContext.memory,
        data.projectContext.captures,
      ),
    }
    : null;

  return {
    projects: data.projects,
    projectContexts: projectId && projectContext ? { [projectId]: projectContext } : {},
  };
}

/** Who is calling `tools/call`, resolved once per request. */
type McpCaller =
  | { kind: "apiKey"; apiKey: string }
  | { kind: "oauth"; tokenHash: string; resource: string }
  | { kind: "session"; convexToken: string };

async function resolveMcpCaller(req: NextRequest): Promise<McpCaller | null> {
  const accessToken = bearerToken(req);
  if (isHypherApiKey(accessToken)) return { kind: "apiKey", apiKey: accessToken };
  if (accessToken) {
    return { kind: "oauth", tokenHash: sha256Base64url(accessToken), resource: mcpRequestResource(req) };
  }
  const { userId, getToken } = await auth();
  if (!userId) return null;
  const convexToken = await getToken({ template: "convex" });
  return convexToken ? { kind: "session", convexToken } : null;
}

async function loadMcpContext(caller: McpCaller, projectId?: string): Promise<HypherMcpContext | null> {
  switch (caller.kind) {
    case "apiKey":
      return await getMcpContextForApiKey(caller.apiKey, projectId);
    case "oauth":
      return await getMcpContextForTokenHash(caller.tokenHash, caller.resource, projectId);
    case "session":
      return await getMcpContext(caller.convexToken, projectId);
  }
}

/** A Convex write action answered 401; the route replies with the MCP auth challenge. */
class McpUnauthorizedError extends Error {
  constructor() {
    super("unauth");
  }
}

type OAuthActionAuth = { tokenHash: string; resource: string; scope: string; now: number; serverSecret: string };

/**
 * One call per caller kind. Each Convex write feature exposes `...FromApiRequest`,
 * `...FromOAuthRequest`, and `...FromSession`; the handler says how to call each,
 * this picks the one for the caller and maps a 401 to the auth challenge.
 */
async function callAuthed<Result extends { status?: number }>(
  caller: McpCaller,
  calls: {
    apiKey: (auth: { apiKey: string }) => Promise<Result>;
    oauth: (auth: OAuthActionAuth) => Promise<Result>;
    session: (options: { token: string }) => Promise<Result>;
  }
): Promise<Result> {
  let result: Result;
  switch (caller.kind) {
    case "apiKey":
      result = await calls.apiKey({ apiKey: caller.apiKey });
      break;
    case "oauth":
      result = await calls.oauth({
        tokenHash: caller.tokenHash,
        resource: caller.resource,
        scope: HYPHER_MCP_SCOPE,
        now: Date.now(),
        serverSecret: oauthServerSecret(),
      });
      break;
    case "session":
      result = await calls.session({ token: caller.convexToken });
      break;
  }
  if (result.status === 401) throw new McpUnauthorizedError();
  return result;
}

function errorToolResult(code: string, message: string): HypherMcpToolResult {
  return {
    structuredContent: { ok: false, code, error: message, transfersCode: false, checksOut: false },
    content: [{ type: "text", text: message }],
    isError: true,
  };
}

function asStringList(value: unknown): string[] | undefined {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : undefined;
}

/** What the request says about itself, for the log: not who the caller is (that is `McpCaller`). */
type McpRequestMeta = { origin: string; supportsNoBaseline?: boolean; userAgent?: string; resolvedProjectId?: string };

type McpToolHandler = {
  /** When set and false, the call falls through to the read tools. */
  when?: (args: Record<string, unknown>) => boolean;
  handle: (args: Record<string, unknown>, caller: McpCaller, context: HypherMcpContext, meta: McpRequestMeta) => Promise<HypherMcpToolResult>;
};

/**
 * Write and structured-handoff tools. Adding one: a descriptor in
 * `getHypherMcpToolDescriptors`, then one entry here. Everything else goes
 * through `buildMcpToolResult`.
 */
const MCP_TOOL_HANDLERS = new Map<string, McpToolHandler>([
  ["acknowledge_handoff", {
    handle: async (args, caller) => {
      const ackArgs = parseHandoffAcknowledgeArgs(args);
      const result = await callAuthed(caller, {
        apiKey: (auth) => fetchAction(api.structuredHandoffs.acknowledgeFromApiRequest, { ...auth, ...ackArgs }),
        oauth: (auth) => fetchAction(api.structuredHandoffs.acknowledgeFromOAuthRequest, { ...auth, ...ackArgs }),
        session: (options) => fetchAction(api.structuredHandoffs.acknowledgeFromSession, ackArgs, options),
      });
      return formatHandoffAcknowledgeResult(result);
    },
  }],
  ["prepare_handoff", {
    when: isStructuredHandoffResume,
    handle: async (args, caller, _context, meta) => {
      const parsed = parseHandoffResumeArgs(args);
      const resumeArgs = {
        projectId: parsed.projectId,
        destinationProjectId: parsed.destinationProjectId,
        destination: parsed.destination,
        currentRepo: parsed.currentRepo,
        result: parsed.result,
        ...(parsed.reason ? { reason: parsed.reason } : {}),
      };
      const result = await callAuthed(caller, {
        apiKey: (auth) => fetchAction(api.structuredHandoffs.resumeFromApiRequest, { ...auth, ...resumeArgs }),
        oauth: (auth) => fetchAction(api.structuredHandoffs.resumeFromOAuthRequest, { ...auth, ...resumeArgs }),
        session: (options) => fetchAction(api.structuredHandoffs.resumeFromSession, resumeArgs, options),
      });
      return formatHandoffResumeResult(
        {
          ...result,
          resolvedProjectId: meta.resolvedProjectId,
          callerBranch: parsed.currentRepo.branch,
          checkpointChecked: meta.userAgent?.startsWith("hypher-cli/") && parsed.result === "prepared",
        },
        !meta.supportsNoBaseline && meta.userAgent?.startsWith("hypher-cli/") ? parsed.currentRepo : undefined,
      );
    },
  }],
  ["resume", {
    handle: async (args, caller, context) => {
      const resolved = resolveZeroArgumentProject(args, context.projects);
      if (!resolved.ok) return { ...formatUnmatchedRepositoryResult(resolved.repository), isError: true };
      const parsed = parseHandoffResumeArgs(resolved.args);
      const resumeArgs = {
        projectId: parsed.projectId,
        destinationProjectId: parsed.destinationProjectId,
        destination: parsed.destination,
        currentRepo: parsed.currentRepo,
        result: parsed.result,
        ...(parsed.reason ? { reason: parsed.reason } : {}),
      };
      const result = await callAuthed(caller, {
        apiKey: (auth) => fetchAction(api.structuredHandoffs.resumeFromApiRequest, { ...auth, ...resumeArgs }),
        oauth: (auth) => fetchAction(api.structuredHandoffs.resumeFromOAuthRequest, { ...auth, ...resumeArgs }),
        session: (options) => fetchAction(api.structuredHandoffs.resumeFromSession, resumeArgs, options),
      });
      return formatHandoffResumeResult({ ...result, resolvedProjectId: parsed.projectId, callerBranch: parsed.currentRepo.branch });
    },
  }],
  ["acknowledge", {
    handle: async (args, caller, context) => {
      const receiptId = typeof args.receiptId === "string" && args.receiptId.trim() ? args.receiptId.trim() : "";
      if (!receiptId) {
        return errorToolResult(
          "invalid",
          "Pass the receiptId returned by resume so retries and parallel sessions never acknowledge another session's receipt."
        );
      }
      const currentRepo = args.currentRepo && typeof args.currentRepo === "object" ? (args.currentRepo as Record<string, unknown>) : null;
      const repoInput =
        (typeof currentRepo?.repository === "string" && currentRepo.repository.trim()) ||
        (typeof args.repository === "string" && args.repository.trim()) ||
        null;
      let projectId: string | undefined;
      if (repoInput) {
        const project = projectForRepository(context.projects, repoInput);
        if (!project) return { ...formatUnmatchedRepositoryResult(repoInput), isError: true };
        projectId = project.id;
      }
      const destination = typeof args.destination === "string" && args.destination.trim() ? args.destination.trim() : undefined;
      const ackArgs = {
        receiptId,
        ...(projectId ? { projectId } : {}),
        ...(destination ? { destination } : {}),
      };
      const result = await callAuthed(caller, {
        apiKey: (auth) => fetchAction(api.structuredHandoffs.acknowledgeLatestFromApiRequest, { ...auth, ...ackArgs }),
        oauth: (auth) => fetchAction(api.structuredHandoffs.acknowledgeLatestFromOAuthRequest, { ...auth, ...ackArgs }),
        session: (options) => fetchAction(api.structuredHandoffs.acknowledgeLatestFromSession, ackArgs, options),
      });
      return formatHandoffAcknowledgeResult(result);
    },
  }],
  ["seal", {
    handle: async (args, caller, context, meta) => {
      const rawRepo = args.currentRepo ?? args.repo;
      const parsedRepo = parseRepoSnapshot(rawRepo);
      if (!parsedRepo.ok) return errorToolResult("invalid", parsedRepo.error);
      const repo = parsedRepo.value;
      const project = projectForRepository(context.projects, repo.repository ?? null);
      if (!project) return { ...formatUnmatchedRepositoryResult(repo.repository ?? null), isError: true };

      const expectedBaseRevision =
        typeof args.expectedBaseRevision === "number" && Number.isInteger(args.expectedBaseRevision) && args.expectedBaseRevision >= 0
          ? args.expectedBaseRevision
          : undefined;
      if (args.expectedBaseRevision !== undefined && expectedBaseRevision === undefined) {
        return errorToolResult("invalid", "expectedBaseRevision must be a non-negative integer.");
      }
      const explicitIdempotencyKey =
        typeof args.idempotencyKey === "string" && args.idempotencyKey.trim()
          ? args.idempotencyKey.trim().slice(0, 120)
          : undefined;

      const source = typeof args.source === "string" && args.source.trim() ? args.source.trim() : "agent";
      // Only a genuine Git tree hash (`tree:<40|64 hex>`) binds check evidence; never substitute a commit SHA.
      const treeMatch = /^tree:([0-9a-f]{40}|[0-9a-f]{64})$/i.exec(repo.dirtyFingerprint?.trim() ?? "");
      const tree = treeMatch ? treeMatch[1].toLowerCase() : null;
      const now = Date.now();
      const sessionRef = `${source} cloud session on ${repo.branch}`;
      const decisions = sealDecisions(args.decisions);
      const evidence = Array.isArray(args.evidence)
        ? args.evidence.map((item: any) => ({ command: item?.command, exitCode: item?.exitCode }))
        : undefined;
      if (evidence && evidence.length > 0 && !tree) {
        return errorToolResult(
          "invalid",
          "Recording check evidence requires the Git tree hash in currentRepo.dirtyFingerprint as \"tree:<hex>\" (use `git rev-parse HEAD^{tree}` when clean, or `git write-tree` when dirty)."
        );
      }
      const sealInput: LedgerSealInput & SealInput = {
        nextAction: typeof args.nextAction === "string" ? args.nextAction : "",
        ...(typeof args.goal === "string" ? { goal: args.goal } : {}),
        decisions,
        constraints: asStringList(args.constraints),
        branchRules: asStringList(args.branchRules),
        ...(Array.isArray(args.retireConstraints) ? { retireConstraints: sealRetirements(args.retireConstraints) } : {}),
        completed: asStringList(args.completed),
        unverified: asStringList(args.unverified),
        open: asStringList(args.open),
        blockers: asStringList(args.blockers),
        ...(args.ops !== undefined ? { ops: args.ops as unknown[] } : {}),
        ...(evidence !== undefined ? { evidence } : {}),
      };

      const readLedger = async (section: "all" | "items", cursor?: string) => {
        const query = { projectId: project.id, branch: repo.branch, section, ...(section === "items" ? { limit: 100 } : {}), ...(cursor ? { cursor } : {}) };
        return await callAuthed(caller, {
          apiKey: (auth) => fetchAction(api.ledgerApi.readFromApiRequest, { ...auth, query }),
          oauth: (auth) => fetchAction(api.ledgerApi.readFromOAuthRequest, { ...auth, query }),
          session: (options) => fetchAction(api.ledgerApi.readFromSession, { query }, options),
        }) as Record<string, any>;
      };
      const ledgerRead = await readLedger("all");

      // Fail closed: only write via v1 when read explicitly confirms the ledger is off.
      if (!ledgerRead || ledgerRead.ok !== true || typeof ledgerRead.ledgerOn !== "boolean") {
        return errorToolResult(
          ledgerRead?.code ?? "ledger-read-failed",
          ledgerRead?.error ?? "Could not confirm project ledger state; nothing was saved."
        );
      }

      const fullRepo = { ...repo, repository: project.githubRepo ?? repo.repository };

      const checkReplay = async (baseRevision: number, ledgerMode: boolean) => {
        const sealFingerprint = sha256Hex(
          canonicalJson({ projectId: project.id, baseRevision, source, repo: fullRepo, seal: sealInput })
        );
        const idempotencyKey = explicitIdempotencyKey ?? `hosted-seal-${sealFingerprint.slice(0, 40)}`;
        const replayArgs = { projectId: project.id, idempotencyKey, sealFingerprint };
        const replay = withApprovalAsk(await callAuthed(caller, {
          apiKey: (auth) => fetchAction(api.structuredHandoffs.lookupSealReplayFromApiRequest, { ...auth, ...replayArgs }),
          oauth: (auth) => fetchAction(api.structuredHandoffs.lookupSealReplayFromOAuthRequest, { ...auth, ...replayArgs }),
          session: (options) => fetchAction(api.structuredHandoffs.lookupSealReplayFromSession, replayArgs, options),
        }), meta.origin) as Record<string, any>;
        if (!replay || replay.ok !== true) {
          return {
            done: true as const,
            result: errorToolResult(replay?.code ?? "idempotency-conflict", replay?.error ?? "Could not verify idempotency key; nothing was saved."),
          };
        }
        if (replay.code === "already-saved" && typeof replay.revision === "number") {
          // The first answer may never have arrived, so a retry says everything it said: what was held, and what to ask.
          return {
            done: true as const,
            result: {
              structuredContent: {
                ok: true,
                ...(replay.results ? { results: replay.results, counts: replay.counts } : {}),
                ...(replay.ask ? { ask: replay.ask } : {}),
                code: ledgerMode ? "already-recorded" : "already-saved",
                replay: true,
                revision: replay.revision,
                headRevision: replay.headRevision ?? replay.revision,
                idempotencyKey,
                matchedProjectId: replay.matchedProjectId ?? project.id,
                matchedProjectName: replay.matchedProjectName ?? project.name,
                ...(replay.awaitingApproval ? { awaitingApproval: replay.awaitingApproval } : {}),
                transfersCode: false,
                checksOut: false,
              },
              content: [
                {
                  type: "text" as const,
                  text: ledgerMode && replay.results
                    ? describeLedgerSave({
                        answer: { ...replay, replay: true } as never,
                        labels: [],
                        base: baseRevision,
                        projectName: replay.matchedProjectName ?? project.name,
                        branch: repo.branch,
                      })
                    : `Already saved handoff revision ${replay.revision} for ${replay.matchedProjectName ?? project.name} (${repo.branch}). Memory did not transfer code.${(replay.ask ?? []).map((question: string) => `\n${saveQuestionLine(question)}`).join("")}`,
                },
              ],
            },
          };
        }
        return { done: false as const, idempotencyKey, sealFingerprint };
      };

      if (ledgerRead.ledgerOn === true) {
        const headRev = typeof ledgerRead.revision === "number" ? ledgerRead.revision : 0;
        if (expectedBaseRevision === undefined && headRev > 0) {
          return errorToolResult(
            "missing-base-revision",
            `Pass expectedBaseRevision (the revision returned by resume) when saving over revision ${headRev}, so concurrent work is never overwritten.`
          );
        }
        const baseRevision = expectedBaseRevision ?? 0;
        const replayCheck = await checkReplay(baseRevision, true);
        if (replayCheck.done) return replayCheck.result;

        // The overview holds one short page of items. A reference by text needs them all.
        const allItems = Array.isArray(ledgerRead.items?.list) ? [...ledgerRead.items.list] : [];
        let nextItems: string | null = ledgerRead.items?.next ?? null;
        for (let page = 0; nextItems && page < 10; page += 1) {
          const more = await readLedger("items", nextItems);
          if (more?.ok !== true || !Array.isArray(more.items?.list)) break;
          allItems.push(...more.items.list);
          nextItems = more.items.next ?? null;
        }
        const decisionItems: DecisionItem[] = allItems
          .filter((item: any) => item?.kind === "decision" && typeof item.id === "string" && typeof item.text === "string")
          .map((item: any) => ({ id: item.id, text: item.text }));
        const constraintItems: DecisionItem[] = allItems
          .filter((item: any) => item?.kind === "constraint" && typeof item.id === "string" && typeof item.text === "string")
          .map((item: any) => ({ id: item.id, text: item.text }));
        const wsList = Array.isArray(ledgerRead.workstreams?.list) ? ledgerRead.workstreams.list : [];
        const currentWs = wsList.find((ws: any) => ws?.branch === repo.branch);
        // A branch with no save of its own starts from the goal its resume showed: the first by rank, then
        // the newest. Once any branch was saved after that resume, which one it was is a guess, so none is carried.
        const movedOn = wsList.some((ws: any) => typeof ws?.lastRevision !== "number" || ws.lastRevision > baseRevision);
        const fallbackWs = movedOn || ledgerRead.branchClosed ? undefined : [...wsList].sort((a: any, b: any) => workstreamRank(b) - workstreamRank(a))[0];
        const goalLeftOut = !currentWs && movedOn && !sealInput.goal?.trim();
        const prior = {
          goal: String((currentWs ?? fallbackWs)?.goal ?? ""),
          decisions: decisionItems.map((d) => ({ decision: d.text, reason: "", sourceRefs: [] })),
          constraints: constraintItems.map((item) => item.text),
        };
        const planned = planLedgerSeal({
          seal: sealInput,
          prior,
          labeled: !currentWs && Boolean(fallbackWs),
          sessionRef,
          tree,
          now,
          decisions: decisionItems,
          decisionsComplete: !nextItems,
          constraintItems,
          constraintsComplete: !nextItems,
          branch: repo.branch,
        });
        if (!planned.ok) {
          return errorToolResult("invalid", "error" in planned ? planned.error : "Could not resolve decision reference.");
        }
        const checked = checkLedgerCall({
          source,
          projectId: project.id,
          baseRevision,
          idempotencyKey: replayCheck.idempotencyKey,
          repo: fullRepo,
          ops: planned.ops,
          labels: planned.labels,
        });
        if (!checked.ok) return errorToolResult("invalid", checked.error);
        const request = {
          request: checked.args,
          sealFingerprint: replayCheck.sealFingerprint,
          ...(meta.userAgent ? { userAgent: meta.userAgent } : {}),
        };
        const recorded = withApprovalAsk(await callAuthed(caller, {
          apiKey: (auth) => fetchAction(api.ledgerApi.recordOpsFromApiRequest, { ...auth, ...request }),
          oauth: (auth) => fetchAction(api.ledgerApi.recordOpsFromOAuthRequest, { ...auth, ...request }),
          session: (options) => fetchAction(api.ledgerApi.recordOpsFromSession, request, options),
        }), meta.origin) as Record<string, any>;
        if (!recorded.ok) {
          return errorToolResult(recorded.code ?? "write-failed", recorded.error ?? "Could not record ledger seal.");
        }
        const text = describeLedgerSave({
          answer: recorded as never,
          labels: planned.labels,
          base: baseRevision,
          projectName: project.name,
          branch: repo.branch,
        }) + (goalLeftOut
          ? `\n${repo.branch} has no goal yet: work was saved on another branch after revision ${baseRevision}, so which goal this branch continues is unclear. Seal again with \`goal\`.`
          : "");
        return {
          structuredContent: {
            ...recorded,
            transfersCode: false,
            checksOut: false,
          },
          content: [{ type: "text", text }],
        };
      }

      if ((sealInput.open && sealInput.open.length > 0) || (Array.isArray(sealInput.ops) && sealInput.ops.length > 0)) {
        return errorToolResult("ledger-not-on", "`open` and `ops` apply only when this project's decision ledger is on.");
      }

      const fullCtx = context.projectContexts[project.id]
        ? context
        : await loadMcpContext(caller, project.id);
      const projectContext = fullCtx?.projectContexts[project.id];
      const priorHandoff = latestStructuredHandoff(projectContext?.handoffs);
      const headRev = priorHandoff?.revision ?? 0;
      if (expectedBaseRevision === undefined && headRev > 0) {
        return errorToolResult(
          "missing-base-revision",
          `Pass expectedBaseRevision (the revision returned by resume) when saving over revision ${headRev}, so concurrent work is never overwritten.`
        );
      }
      const baseRevision = expectedBaseRevision ?? 0;
      const replayCheck = await checkReplay(baseRevision, false);
      if (replayCheck.done) return replayCheck.result;

      const built = buildSealProposal({
        prior: priorHandoff?.proposal ?? null,
        seal: sealInput,
        repo: fullRepo,
        sessionRef,
        tree,
        now,
      });
      if (!built.ok) return errorToolResult("invalid", built.error);

      const body = retiredRulesBody(built.proposal.nextAction, built.retired);
      const parsedEvent = parsePostAgentEventArgs({
        kind: "handoff",
        source,
        projectId: project.id,
        proposal: built.proposal,
        ...(body ? { body } : {}),
        expectedBaseRevision: baseRevision,
        idempotencyKey: replayCheck.idempotencyKey,
      });
      const writeResult = withApprovalAsk(await callAuthed(caller, {
        apiKey: (auth) => fetchAction(api.agentEvents.createFromApiRequest, { ...auth, payload: parsedEvent.payload, sealFingerprint: replayCheck.sealFingerprint }),
        oauth: (auth) => fetchAction(api.agentEvents.createFromOAuthRequest, { ...auth, payload: parsedEvent.payload, projectId: parsedEvent.projectId, sealFingerprint: replayCheck.sealFingerprint }),
        session: (options) => fetchAction(api.agentEvents.createFromSession, { payload: parsedEvent.payload, projectId: parsedEvent.projectId, sealFingerprint: replayCheck.sealFingerprint }, options),
      }), meta.origin);
      if (!writeResult.ok) {
        return { ...formatAgentEventWriteResult(writeResult), isError: true };
      }
      return {
        structuredContent: {
          ok: true,
          code: writeResult.code,
          revision: writeResult.revision,
          headRevision: writeResult.headRevision,
          matchedProjectId: writeResult.matchedProjectId ?? project.id,
          matchedProjectName: writeResult.matchedProjectName ?? project.name,
          ...(writeResult.awaitingApproval ? { awaitingApproval: writeResult.awaitingApproval, ask: writeResult.ask } : {}),
          transfersCode: false,
          checksOut: false,
        },
        content: [
          {
            type: "text",
            text: `Saved handoff revision ${writeResult.revision} for ${writeResult.matchedProjectName ?? project.name} (${repo.branch}).${built.retired.length ? ` ${describeRetired(built.retired)}` : ""} Memory did not transfer code.${(writeResult.ask ?? []).map((question: string) => `\n${saveQuestionLine(question)}`).join("")}`,
          },
        ],
      };
    },
  }],
  ["record_ops", {
    handle: async (args, caller, _context, meta) => {
      // The action checks the request, the project, the mode, and every op; the route only forwards it.
      const request = { request: args, ...(meta.userAgent ? { userAgent: meta.userAgent } : {}) };
      const result = await callAuthed(caller, {
        apiKey: (auth) => fetchAction(api.ledgerApi.recordOpsFromApiRequest, { ...auth, ...request }),
        oauth: (auth) => fetchAction(api.ledgerApi.recordOpsFromOAuthRequest, { ...auth, ...request }),
        session: (options) => fetchAction(api.ledgerApi.recordOpsFromSession, request, options),
      });
      return formatRecordOpsResult(withApprovalAsk(result, meta.origin));
    },
  }],
  ["read_ledger", {
    handle: async (args, caller, _context, meta) => {
      const result = await callAuthed(caller, {
        apiKey: (auth) => fetchAction(api.ledgerApi.readFromApiRequest, { ...auth, query: args }),
        oauth: (auth) => fetchAction(api.ledgerApi.readFromOAuthRequest, { ...auth, query: args }),
        session: (options) => fetchAction(api.ledgerApi.readFromSession, { query: args }, options),
      });
      return formatLedgerReadResult(result, meta.origin);
    },
  }],
  ["search_ledger", {
    handle: async (args, caller) => {
      const searchArgs = {
        ...(typeof args.query === "string" ? { query: args.query } : {}),
        ...(typeof args.projectId === "string" ? { projectId: args.projectId } : {}),
        ...(typeof args.repository === "string" ? { repository: args.repository } : {}),
        ...(typeof args.limit === "number" ? { limit: args.limit } : {}),
        ...(typeof args.includeRetired === "boolean" ? { includeRetired: args.includeRetired } : {}),
      };
      const result = await callAuthed(caller, {
        apiKey: (auth) => fetchAction(api.ledgerHuman.searchLedgerFromApiRequest, { ...auth, ...searchArgs }),
        oauth: (auth) => fetchAction(api.ledgerHuman.searchLedgerFromOAuthRequest, { ...auth, ...searchArgs }),
        session: (options) => fetchAction(api.ledgerHuman.searchLedgerFromSession, searchArgs, options),
      });
      return formatSearchLedgerResult({
        ...result,
        ...(typeof args.includeRetired === "boolean" ? { includeRetired: args.includeRetired } : {}),
      });
    },
  }],
  ["write_project_memory", {
    handle: async (args, caller) => {
      const parsed = parseWriteProjectMemoryArgs(args);
      const writeArgs = {
        projectId: parsed.projectId,
        compiledJson: parsed.compiledJson,
        source: parsed.source,
      };
      const result = await callAuthed(caller, {
        apiKey: (auth) => fetchAction(api.projectMemoryMcp.writeCompiledFromApiRequest, { ...auth, ...writeArgs }),
        oauth: (auth) => fetchAction(api.projectMemoryMcp.writeCompiledFromOAuthRequest, { ...auth, ...writeArgs }),
        session: (options) => fetchAction(api.projectMemoryMcp.writeCompiledFromSession, writeArgs, options),
      });
      return formatWriteProjectMemoryResult(result);
    },
  }],
  ["post_agent_event", {
    handle: async (args, caller, _context, meta) => {
      const parsed = parsePostAgentEventArgs(args);
      const writeArgs = {
        payload: parsed.payload,
        projectId: parsed.projectId,
      };
      const result = await callAuthed(caller, {
        // The API-key action takes the payload only; its project id rides inside the payload.
        apiKey: (auth) => fetchAction(api.agentEvents.createFromApiRequest, { ...auth, payload: parsed.payload }),
        oauth: (auth) => fetchAction(api.agentEvents.createFromOAuthRequest, { ...auth, ...writeArgs }),
        session: (options) => fetchAction(api.agentEvents.createFromSession, writeArgs, options),
      });
      return formatAgentEventWriteResult(withApprovalAsk(result, meta.origin));
    },
  }],
]);

export async function OPTIONS() {
  return new NextResponse(null, {
    status: 204,
    headers: { "Cache-Control": "no-store" },
  });
}

export async function GET(req: NextRequest) {
  const challenge = await unauthenticatedMcpChallenge(req, null);
  if (challenge) return challenge;

  return NextResponse.json({
    name: "hypher",
    protocol: "mcp",
    tools: getHypherMcpToolDescriptors().map(({ name, title, description, annotations }) => ({
      name,
      title,
      description,
      annotations,
    })),
  }, {
    headers: { "Cache-Control": "no-store" },
  });
}

export async function POST(req: NextRequest) {
  let body: JsonRpcRequest;
  try {
    body = await readJsonWithLimit<JsonRpcRequest>(req, MAX_BODY_BYTES);
  } catch (error) {
    if (isRequestBodyTooLarge(error)) {
      return jsonRpcError(null, -32700, "Request body too large", 413);
    }
    return jsonRpcError(null, -32700, "Parse error", 400);
  }

  if (body.method === "initialize" || body.method === "tools/list") {
    const challenge = await unauthenticatedMcpChallenge(req, body.id);
    if (challenge) return challenge;

    if (body.method === "initialize") {
      return jsonRpc(body.id, {
        protocolVersion: "2024-11-05",
        serverInfo: { name: "hypher", version: "0.1.0" },
        capabilities: { tools: {} },
        instructions: HYPHER_MCP_INSTRUCTIONS,
      });
    }

    return jsonRpc(body.id, { tools: getHypherMcpToolDescriptors() });
  }

  if (body.method !== "tools/call") {
    return jsonRpcError(body.id, -32601, "Method not found");
  }

  const toolName = String(body.params?.name ?? "");
  let args = (body.params?.arguments ?? {}) as Record<string, unknown>;

  try {
    const caller = await resolveMcpCaller(req);
    // Decided once, here. Filling in the project id below makes the same
    // arguments read as a request for the plain note (isStructuredHandoffResume).
    const structuredResume = toolName === "prepare_handoff" && isStructuredHandoffResume(args);
    // Zero-argument resume: the repository names the project.
    let resolvedProjectId: string | undefined;
    let context: HypherMcpContext | null = null;
    if (caller && structuredResume && !args.projectId) {
      const listing = await loadMcpContext(caller);
      if (!listing) {
        return jsonRpcError(body.id, -32001, "unauth", 401, { "WWW-Authenticate": authChallenge(req) });
      }
      const resolved = resolveZeroArgumentProject(args, listing.projects);
      if (!resolved.ok) return jsonRpc(body.id, formatUnmatchedRepositoryResult(resolved.repository));
      args = resolved.args;
      resolvedProjectId = typeof args.projectId === "string" ? args.projectId : undefined;
      context = listing;
    }
    const projectId = typeof args.projectId === "string" ? args.projectId : undefined;
    if (caller && !context) {
      context = await loadMcpContext(caller, mcpToolNeedsProjectContext(toolName) ? projectId : undefined);
    }

    if (!caller || !context) {
      return jsonRpcError(body.id, -32001, "unauth", 401, {
        "WWW-Authenticate": authChallenge(req),
      });
    }

    const tool = MCP_TOOL_HANDLERS.get(toolName);
    if (tool && (structuredResume || !tool.when || tool.when(args))) {
      return jsonRpc(body.id, await tool.handle(args, caller, context, {
        supportsNoBaseline: req.headers.get("x-hypher-no-baseline") === "1",
        userAgent: req.headers.get("user-agent") ?? undefined,
        resolvedProjectId,
        origin: req.nextUrl?.origin ?? new URL(req.url).origin,
      }));
    }
    if (isMcpWriteTool(toolName)) {
      throw new Error("unknown-tool");
    }

    return jsonRpc(body.id, buildMcpToolResult(toolName, args, context));
  } catch (err) {
    if (err instanceof McpUnauthorizedError) {
      return jsonRpcError(body.id, -32001, "unauth", 401, {
        "WWW-Authenticate": authChallenge(req),
      });
    }
    console.error("[api/mcp]", err);
    const message = err instanceof Error ? err.message : "tool-call-failed";
    return jsonRpcError(body.id, -32000, message);
  }
}
