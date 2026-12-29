import { convexTest } from "convex-test";
import { api, internal } from "../../convex/_generated/api";
import schema from "../../convex/schema";

export async function lab() {
  const db = convexTest(schema, {
    "./_generated/api.js": () => import("../../convex/_generated/api"),
    "./council.ts": () => import("../../convex/council"),
  });
  const userId = "demo-builder";
  const projectId = await db.run(async ({ db }) => {
    await db.insert("betaAccess", { userId, grantedAt: Date.now() });
    return db.insert("objects", { kind: "project", userId, createdAt: Date.now(), modifiedAt: Date.now() });
  });
  const owner = db.withIdentity({ subject: userId });
  const phone = db.withIdentity({ subject: userId });
  const status = () => phone.query(api.council.status, { projectId });
  const stop = requestId => phone.mutation(api.council.stop, { projectId, requestId });
  const store = {
    register: grant => owner.mutation(internal.council.register, grant),
    start: args => db.mutation(internal.council.start, args),
    canSend: args => db.query(internal.council.canSend, args),
    finish: args => db.mutation(internal.council.finish, args),
    uncertain: args => db.mutation(internal.council.uncertain, args),
    status,
  };
  const revoke = requestId => phone.mutation(api.council.revoke, { projectId, requestId });
  const row = () => db.run(({ db }) => db.query("councilControls").unique());
  return { db, projectId, store, status, stop, revoke, row };
}
