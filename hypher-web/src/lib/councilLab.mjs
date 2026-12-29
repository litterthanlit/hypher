import { createHash, randomUUID } from "node:crypto";
import { bounded, reserveTurn } from "../../../prototype/council/shared.mjs";
import { isDeepStrictEqual } from "node:util";
import { createCouncil } from "../../../prototype/council/council.mjs";
import { endpoints, grantFor, makePreview } from "../../convex/lib/councilConsent";
import { createControl } from "../../convex/council";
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
    // Only the recovery fixtures seed arbitrary controls. There is no registration RPC.
    register: grant => owner.run(ctx => createControl(ctx, grant)),
    start: args => db.mutation(internal.council.start, args),
    canSend: args => db.query(internal.council.canSend, args),
    finish: args => db.mutation(internal.council.finish, args),
    uncertain: args => db.mutation(internal.council.uncertain, args),
    status,
  };
  const revoke = requestId => phone.mutation(api.council.revoke, { projectId, requestId });
  const row = () => db.run(({ db }) => db.query("councilControls").unique());

  // Bind the in-memory controller to the returned grant. Neither an edited
  // local snapshot nor a valid grant from a different brief can supply text.
  function bind(card, grant) {
    const { requestId, expires, brief } = card;
    const expected = makePreview(userId, projectId, requestId, expires, brief);
    if (!expected || !isDeepStrictEqual(expected, card) || !isDeepStrictEqual(grantFor(userId, expected), grant)) {
      throw new Error("Approval mismatch");
    }
    const seats = grant.seats.slice();
    const { approval } = grant;
    const participants = endpoints(requestId).map(({ agent, session }) => ({ agent, session }));
    const controller = createCouncil({
      project: "p-" + card.version.slice(0, 32), brief, participants,
    }, Date.now, { requestId, expires });
    controller.approve(controller.preview());
    // Keep the controller's candidate private. A local sixth answer can
    // arrive before Stop, before the observation or before the last receipt.
    let matched = 0;
    let pending = null;
    let closed = false;
    const target = { projectId, requestId };

    async function fail(job) {
      closed = true;
      controller.uncertain();
      try { await bounded(store.uncertain(job)); } catch { /* No local fallback. */ }
    }

    async function take(i, round) {
      if (closed || pending || !participants[i]) return null;
      const job = {
        ...target, round, endpoint: endpoints(requestId)[i], attemptId: randomUUID(),
        seat: seats[i], approval,
      };
      pending = { job };
      try {
        const permit = await reserveTurn(store, job);
        if (!permit) {
          closed = true;
          return null;
        }
        const turn = controller.take(round, participants[i]);
        if (!turn || !permit.fresh()) throw new Error("Permission lost");
        pending = { job, ticket: structuredClone(turn.ticket), replyUntil: permit.replyUntil };
        return { ...turn, endpoint: { ...job.endpoint } };
      } catch {
        await fail(job);
        return null;
      }
    }

    async function reply(ticket, response) {
      if (closed || !pending?.ticket || !isDeepStrictEqual(pending.ticket, ticket)) return false;
      const { job, replyUntil } = pending;
      pending = { job };
      try {
        controller.reply(ticket, response);
        if (controller.result()?.status === "incomplete") throw new Error("Invalid reply");
        const answer = createHash("sha256").update(JSON.stringify([expected.version, ticket, response])).digest("hex");
        const recorded = await bounded(store.finish({ ...job, answer, usageMicros: 0 }), replyUntil - Date.now());
        if (recorded !== true) throw new Error("Unconfirmed receipt");
        matched++;
        pending = null;
        return true;
      } catch {
        await fail(job);
        return false;
      }
    }

    async function report() {
      if (closed || matched !== 6) return null;
      try {
        const current = await bounded(status());
        if (current?.requestId !== requestId || current.state !== "complete") return null;
        const proof = await bounded(owner.query(internal.council.evidence, target));
        return proof?.matchedReceipts === 6 ? controller.result()?.summary ?? null : null;
      } catch {
        return null;
      }
    }
    return { preview: controller.preview, take, reply, report };
  }
  return { db, projectId, store, status, stop, revoke, row, bind };
}
