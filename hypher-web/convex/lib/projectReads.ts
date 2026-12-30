import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";

type Reader = Pick<QueryCtx | MutationCtx, "db">;

/**
 * A user's projects. Captures share the `objects` table and can hold whole images, so filtering after
 * a `by_user` read would pass Convex's per-query read limit on a large account.
 */
export async function projectsOfUser(ctx: Reader, userId: string): Promise<Doc<"objects">[]> {
  return await ctx.db
    .query("objects")
    .withIndex("by_user_kind", (q) => q.eq("userId", userId).eq("kind", "project"))
    .collect();
}

/** The project's 24 most recently modified captures, newest first. */
export async function recentProjectItems(ctx: Reader, userId: string, projectId: Id<"objects">): Promise<Doc<"objects">[]> {
  const rows = ctx.db
    .query("objects")
    .withIndex("by_user_project_modified", (q) => q.eq("userId", userId).eq("projectId", projectId))
    .order("desc");
  const items: Doc<"objects">[] = [];
  for await (const row of rows) {
    if (row.kind === "project") continue;
    items.push(row);
    if (items.length === 24) break;
  }
  return items;
}
