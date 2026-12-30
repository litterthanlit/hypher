import { action, query } from "./_generated/server";
import { v } from "convex/values";
import { validateApiKey } from "./apiKeys";
import { runAsApiKeyUser, touchOnOk } from "./lib/authenticatedAction";
import { buildMcpContextForUser } from "./lib/mcpContext";

/**
 * Read-side MCP context for a plaintext `hyp_` API key.
 *
 * Lets a headless caller (Cursor cloud agents, CI, other tools) load the same
 * Builder Brief / project context over `/api/mcp` with a single API key instead
 * of the browser OAuth flow. Writes go through `agentEvents.createFromApiRequest`
 * and `projectMemoryMcp.writeCompiledFromApiRequest`. Returns null for
 * unknown/revoked/non-beta keys so the route replies with the standard MCP
 * auth challenge.
 */
export const dataForApiKey = query({
  args: {
    key: v.string(),
    projectId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const validated = await validateApiKey(ctx, args.key);
    if (!validated) return null;
    return await buildMcpContextForUser(ctx, validated.userId, args.projectId);
  },
});

/**
 * Whether this key works, checked in an action so an older bcrypt key can be rehashed on the way.
 * Routes that read a key in a query or mutation call this once when that answers "unknown key".
 * "rate-limited" means nobody looked: `hypher uninstall` reads a 401 as "already revoked".
 */
export const recheckKey = action({
  args: { key: v.string() },
  handler: async (ctx, { key }): Promise<"ok" | "unknown" | "rate-limited"> => {
    const checked = await runAsApiKeyUser(
      ctx,
      { apiKey: key, rateLimit: { bucket: "api-key-recheck", requests: 30, window: "1m" }, touchWhen: touchOnOk },
      async () => ({ ok: true as const })
    );
    if (checked.ok) return "ok";
    return checked.status === 429 ? "rate-limited" : "unknown";
  },
});
