/**
 * The real route handlers on top of the real Convex handlers, for the slice 5 tests: a Next.js route
 * calls `fetchAction` / `fetchQuery` / `fetchMutation`; here those run the exported action, query, and
 * mutation handlers against the in-memory Convex (shared/ledgerFakeConvex.ts), which checks every
 * document against the real schema and every index against the real indexes. Not imported by any Convex
 * or app code, so it is never bundled.
 *
 * What is stubbed is only what is not under test: the key and token lookups (`apiKeys.validate`,
 * `oauth.userIdForAccessToken`), the beta check, and the key's "last used" touch. A test mocks
 * `convex/lib/rateLimit` so the limits allow the call. Every mutation and query runs whole, as Convex
 * runs it: it commits or it rolls back.
 */
import { getFunctionName } from "convex/server";
import { createForApiUser, createFromApiRequest, createFromOAuthRequest, createFromSession, listProjectsForApiUser } from "../convex/agentEvents";
import { readForUser, readFromApiRequest, readFromOAuthRequest, readFromSession, recordOpsForUser, recordOpsFromApiRequest, recordOpsFromOAuthRequest, recordOpsFromSession } from "../convex/ledgerApi";
import { searchLedgerForUser, searchLedgerFromApiRequest, searchLedgerFromOAuthRequest, searchLedgerFromSession } from "../convex/ledgerHuman";
import { buildMcpContextForUser } from "../convex/lib/mcpContext";
import {
  acknowledgeForUser,
  acknowledgeFromApiRequest,
  acknowledgeFromOAuthRequest,
  acknowledgeFromSession,
  acknowledgeLatestForUser,
  acknowledgeLatestFromApiRequest,
  acknowledgeLatestFromOAuthRequest,
  acknowledgeLatestFromSession,
  commitForUser,
  deliverForUser,
  lookupSealReplayForUser,
  lookupSealReplayFromApiRequest,
  lookupSealReplayFromOAuthRequest,
  lookupSealReplayFromSession,
  resumeFromApiRequest,
  resumeFromOAuthRequest,
  resumeFromSession,
} from "../convex/structuredHandoffs";
import { validatorProblem } from "./ledgerFakeConvex";
import { world, type World } from "./ledgerWorld";

type Registered = { _handler: (ctx: any, args: any) => Promise<any>; exportArgs(): string; exportReturns(): string };
const fnOf = (fn: unknown) => fn as Registered;

/** A key for the project's owner, and one for somebody else. */
export const API_KEY = "hyp_ownerkey1";
export const OTHER_KEY = "hyp_strangerkey2";
export const OTHER_USER = "u2";

const ACTIONS: Record<string, Registered> = {
  "ledgerApi:recordOpsFromApiRequest": fnOf(recordOpsFromApiRequest),
  "ledgerApi:recordOpsFromOAuthRequest": fnOf(recordOpsFromOAuthRequest),
  "ledgerApi:recordOpsFromSession": fnOf(recordOpsFromSession),
  "ledgerApi:readFromApiRequest": fnOf(readFromApiRequest),
  "ledgerApi:readFromOAuthRequest": fnOf(readFromOAuthRequest),
  "ledgerApi:readFromSession": fnOf(readFromSession),
  "ledgerHuman:searchLedgerFromApiRequest": fnOf(searchLedgerFromApiRequest),
  "ledgerHuman:searchLedgerFromOAuthRequest": fnOf(searchLedgerFromOAuthRequest),
  "ledgerHuman:searchLedgerFromSession": fnOf(searchLedgerFromSession),
  "agentEvents:createFromApiRequest": fnOf(createFromApiRequest),
  "agentEvents:createFromOAuthRequest": fnOf(createFromOAuthRequest),
  "agentEvents:createFromSession": fnOf(createFromSession),
  "structuredHandoffs:resumeFromApiRequest": fnOf(resumeFromApiRequest),
  "structuredHandoffs:resumeFromOAuthRequest": fnOf(resumeFromOAuthRequest),
  "structuredHandoffs:resumeFromSession": fnOf(resumeFromSession),
  "structuredHandoffs:acknowledgeFromApiRequest": fnOf(acknowledgeFromApiRequest),
  "structuredHandoffs:acknowledgeFromOAuthRequest": fnOf(acknowledgeFromOAuthRequest),
  "structuredHandoffs:acknowledgeFromSession": fnOf(acknowledgeFromSession),
  "structuredHandoffs:acknowledgeLatestFromApiRequest": fnOf(acknowledgeLatestFromApiRequest),
  "structuredHandoffs:acknowledgeLatestFromOAuthRequest": fnOf(acknowledgeLatestFromOAuthRequest),
  "structuredHandoffs:acknowledgeLatestFromSession": fnOf(acknowledgeLatestFromSession),
  "structuredHandoffs:lookupSealReplayFromApiRequest": fnOf(lookupSealReplayFromApiRequest),
  "structuredHandoffs:lookupSealReplayFromOAuthRequest": fnOf(lookupSealReplayFromOAuthRequest),
  "structuredHandoffs:lookupSealReplayFromSession": fnOf(lookupSealReplayFromSession),
};

/** Convex drops `undefined` from the arguments it sends to a function; the fake database refuses it in a document. */
function withoutUndefined(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutUndefined);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).filter(([, item]) => item !== undefined).map(([key, item]) => [key, withoutUndefined(item)]));
  }
  return value;
}

const DATABASE: Record<string, Registered> = {
  "ledgerApi:recordOpsForUser": fnOf(recordOpsForUser),
  "ledgerApi:readForUser": fnOf(readForUser),
  "ledgerHuman:searchLedgerForUser": fnOf(searchLedgerForUser),
  "agentEvents:listProjectsForApiUser": fnOf(listProjectsForApiUser),
  "agentEvents:createForApiUser": fnOf(createForApiUser),
  "structuredHandoffs:commitForUser": fnOf(commitForUser),
  "structuredHandoffs:deliverForUser": fnOf(deliverForUser),
  "structuredHandoffs:acknowledgeForUser": fnOf(acknowledgeForUser),
  "structuredHandoffs:acknowledgeLatestForUser": fnOf(acknowledgeLatestForUser),
  "structuredHandoffs:lookupSealReplayForUser": fnOf(lookupSealReplayForUser),
};

export async function routeWorld() {
  const w = await world();
  const { fake } = w;
  /** Every function a route or an action called, by name, so a test can say which ones ran. */
  const called: string[] = [];

  /** What Convex does around a function: check the arguments against its validator, run it, and check what it returns against the `returns` validator. */
  const checked = async (name: string, fn: Registered, args: unknown, run: (args: unknown) => Promise<unknown>) => {
    const sent = withoutUndefined(args);
    const wrong = validatorProblem(JSON.parse(fn.exportArgs()), sent, "args");
    if (wrong) throw new Error(`ArgumentValidationError in ${name}: ${wrong}`);
    const result = withoutUndefined(await run(sent));
    const returns = JSON.parse(fn.exportReturns() || "null");
    const bad = returns ? validatorProblem(returns, result, "returns") : null;
    if (bad) throw new Error(`ReturnsValidationError in ${name}: ${bad}`);
    return result;
  };

  /** Convex runs one transaction at a time on a project's rows (and retries a conflict), so calls that arrive together are run one after the other. */
  let queue: Promise<unknown> = Promise.resolve();
  const serial = <T>(run: () => Promise<T>): Promise<T> => {
    const next = queue.then(run, run);
    queue = next.then(() => undefined, () => undefined);
    return next;
  };

  const runDatabase = async (name: string, args: unknown) => {
    const fn = DATABASE[name];
    if (!fn) throw new Error(`The route world has no handler for ${name}`);
    return await checked(name, fn, args, (sent) => serial(() => fake.run(fn._handler, sent)));
  };

  const stubs = (name: string, args: any): { handled: true; value: unknown } | { handled: false } => {
    switch (name) {
      case "apiKeys:validate":
        if (args.key === API_KEY) return { handled: true, value: { userId: "u1", keyId: "key-owner", rateLimitKey: "rl-owner" } };
        if (args.key === OTHER_KEY) return { handled: true, value: { userId: OTHER_USER, keyId: "key-other", rateLimitKey: "rl-other" } };
        return { handled: true, value: null };
      case "apiKeys:touch":
        return { handled: true, value: null };
      case "oauth:userIdForAccessToken":
        return { handled: true, value: { userId: "u1" } };
      case "authz:hasBetaAccessForUser":
        return { handled: true, value: true };
      default:
        return { handled: false };
    }
  };

  const callOf = async (name: string, args: unknown) => {
    called.push(name);
    const stub = stubs(name, args);
    return stub.handled ? stub.value : await runDatabase(name, args);
  };

  const actionCtx = (signedIn: boolean) => ({
    auth: { getUserIdentity: async () => (signedIn ? { subject: "u1" } : null) },
    runQuery: async (ref: unknown, args: unknown) => await callOf(getFunctionName(ref as never), args),
    runMutation: async (ref: unknown, args: unknown) => await callOf(getFunctionName(ref as never), args),
  });

  return {
    w: w as World,
    called,
    async fetchAction(ref: unknown, args: unknown, options?: { token?: string }) {
      const name = getFunctionName(ref as never);
      called.push(name);
      const fn = ACTIONS[name];
      if (!fn) throw new Error(`The route world has no action ${name}`);
      return await checked(name, fn, args, (sent) => fn._handler(actionCtx(Boolean(options?.token)), sent));
    },
    /** The read side of the MCP route for an API key or an OAuth token: the project list and one project's context. */
    async fetchQuery(ref: unknown, args: any) {
      const name = getFunctionName(ref as never);
      called.push(name);
      if (name === "mcpApiKey:dataForApiKey" || name === "oauthContext:dataForToken") {
        const userId = name === "mcpApiKey:dataForApiKey" ? (args.key === API_KEY ? "u1" : args.key === OTHER_KEY ? OTHER_USER : null) : "u1";
        if (!userId) return null;
        return await serial(() => fake.run(async (ctx) => await buildMcpContextForUser(ctx, userId, args.projectId), {}));
      }
      throw new Error(`The route world has no query ${name}`);
    },
    async fetchMutation(ref: unknown) {
      const name = getFunctionName(ref as never);
      called.push(name);
      if (name === "oauth:validateAccessToken") return { ok: true };
      throw new Error(`The route world has no mutation ${name}`);
    },
  };
}

export type RouteWorld = Awaited<ReturnType<typeof routeWorld>>;
