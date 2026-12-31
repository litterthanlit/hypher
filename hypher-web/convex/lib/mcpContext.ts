import type { QueryCtx } from "../_generated/server";
import {
  PACKET_AGENT_EVENT_FETCH_LIMIT,
  prioritizeAgentEventsForPacket,
} from "../../shared/projectMemoryGenerate";
import { handoffsOfOtherBranches } from "./branchHandoffs";
import { ledgerBriefFor } from "./ledgerBrief";
import { withLedgerBrief } from "./ledgerBriefRows";

/**
 * Shared builder for the read-side MCP context (projects + one optional project
 * context). Both the OAuth token path (`oauthContext.dataForToken`) and the API
 * key path (`mcpApiKey.dataForApiKey`) return the exact same shape so the
 * `/api/mcp` route and Hypher MCP tools behave identically regardless of which
 * credential a caller (IDE plugin, cloud agent, ChatGPT) presents.
 */

function mapObject(doc: any) {
  const { _id, _creationTime, userId, ...rest } = doc;
  return { ...rest, id: String(_id) };
}

function mapMemory(doc: any) {
  const { _id, _creationTime, userId, ...rest } = doc;
  return { ...rest, id: String(_id) };
}

function mapAction(doc: any) {
  const { _id, _creationTime, ...rest } = doc;
  return { ...rest, id: String(_id) };
}

function mapEvent(doc: any) {
  const { _id, _creationTime, ...rest } = doc;
  return { ...rest, id: String(_id) };
}

function mapHandoff(doc: any) {
  const { _id, _creationTime, ...rest } = doc;
  return { ...rest, id: String(_id) };
}

function mapActivity(doc: any) {
  const { _id, _creationTime, userId, ...rest } = doc;
  return { ...rest, id: String(_id) };
}

/**
 * User-scoped recent activity, matching the Clerk MCP path. Kept exported (and
 * re-exported from `oauthContext`) so the OAuth context behaviour stays covered
 * by its unit test.
 */
export function selectActivityForOAuthContext(
  entries: Array<{ userId?: string; timestamp: number }>,
  userId: string,
  limit = 24
) {
  return entries
    .filter((entry) => entry.userId === userId)
    .sort((a, b) => b.timestamp - a.timestamp)
    .slice(0, limit)
    .map(mapActivity);
}

export type McpContextData = {
  projects: Array<Record<string, unknown>>;
  projectContext: Record<string, unknown> | null;
};

export async function buildMcpContextForUser(
  ctx: QueryCtx,
  userId: string,
  projectId?: string
): Promise<McpContextData> {
  const objects = await ctx.db
    .query("objects")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .collect();
  const projects = objects.filter((obj) => obj.kind === "project").map(mapObject);

  if (!projectId) {
    return { projects, projectContext: null };
  }

  const project = objects.find(
    (obj) => String(obj._id) === projectId && obj.kind === "project"
  );
  if (!project) return { projects, projectContext: null };

  const items = objects
    .filter((obj) => obj.projectId === projectId && obj.kind !== "project")
    .sort((a, b) => (b.modifiedAt ?? 0) - (a.modifiedAt ?? 0))
    .slice(0, 24)
    .map(mapObject);

  const memory = await ctx.db
    .query("projectMemories")
    .withIndex("by_user_project", (q) => q.eq("userId", userId).eq("projectId", project._id))
    .unique();

  const actions = await ctx.db
    .query("actions")
    .withIndex("by_user_project", (q) => q.eq("userId", userId).eq("projectId", project._id))
    .collect();

  const agentEvents = await ctx.db
    .query("agentEvents")
    .withIndex("by_user_project", (q) => q.eq("userId", userId).eq("projectId", project._id))
    .collect();

  const handoffs = await ctx.db
    .query("handoffs")
    .withIndex("by_user_project", (q) => q.eq("userId", userId).eq("projectId", project._id))
    .order("desc")
    .take(6);
  const selectedHandoffs = handoffs.sort((a, b) => b.generatedAt - a.generatedAt);
  const latestStructured = await ctx.db
    .query("handoffs")
    .withIndex("by_user_project_revision", (q) => q.eq("userId", userId).eq("projectId", project._id))
    .order("desc")
    .first();
  if (latestStructured && !selectedHandoffs.some((row) => row._id === latestStructured._id)) {
    selectedHandoffs.push(latestStructured);
  }

  selectedHandoffs.push(...(await handoffsOfOtherBranches(ctx, userId, project._id, selectedHandoffs)));

  const activities = await ctx.db
    .query("activity")
    .withIndex("by_project", (q) => q.eq("projectId", projectId))
    .order("desc")
    .collect();

  const subscription = await ctx.db
    .query("subscriptions")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .first();

  // A project in ledger mode `on` has its ledger note on the latest structured row; every other project gets exactly the rows it always did.
  const briefHandoffs = latestStructured
    ? withLedgerBrief(selectedHandoffs.map(mapHandoff), String(latestStructured._id), await ledgerBriefFor(ctx, userId, project._id, Date.now()))
    : selectedHandoffs.map(mapHandoff);

  return {
    projects,
    projectContext: {
      project: mapObject(project),
      memory: memory ? mapMemory(memory) : null,
      captures: items,
      activity: selectActivityForOAuthContext(activities, userId, 24),
      actions: actions.sort((a, b) => b.updatedAt - a.updatedAt).map(mapAction),
      agentEvents: prioritizeAgentEventsForPacket(agentEvents, PACKET_AGENT_EVENT_FETCH_LIMIT).map(mapEvent),
      handoffs: briefHandoffs,
      subscription: subscription
        ? { status: subscription.status, plan: subscription.plan }
        : null,
    },
  };
}
