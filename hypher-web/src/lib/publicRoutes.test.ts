import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { createRouteMatcher } from "@clerk/nextjs/server";
import { NextRequest } from "next/server";
import ts from "typescript";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PUBLIC_ROUTES } from "./publicRoutes";

const fetchMutation = vi.fn();
const fetchAction = vi.fn();
const fetchQuery = vi.fn();
const requireBetaAccessMock = vi.fn();
const requireAdminMock = vi.fn();
const verifyWebhookMock = vi.fn();

vi.mock("convex/nextjs", () => ({
  fetchMutation,
  fetchAction,
  fetchQuery,
}));

vi.mock("@clerk/backend/webhooks", () => ({
  verifyWebhook: verifyWebhookMock,
}));

vi.mock("@/lib/serverAuth", async () => {
  const actual = await vi.importActual<typeof import("@/lib/serverAuth")>("@/lib/serverAuth");
  return {
    ...actual,
    requireBetaAccess: requireBetaAccessMock,
    requireAdmin: requireAdminMock,
  };
});

const isPublicRoute = createRouteMatcher(PUBLIC_ROUTES);
const request = (pathname: string) => new NextRequest(new URL(pathname, "https://www.hypher.app"));

/** CLI routes that are buttons on a signed-in page, so they need the session. Every other one is the CLI's. */
const SESSION_ONLY_CLI_ROUTES = ["/api/cli/device/approve"];

/**
 * GET routes explicitly audited under Plan 005 (#149) for state creation:
 * - oauth/authorize creates a short-lived consent row only after Clerk beta auth + registered client check
 * - capture/route.ts delegates to handleCapture which checks Sec-Fetch-Site and a capture token
 */
const AUDITED_MUTATING_GET_ROUTES = new Set([
  "oauth/authorize/route.ts",
  "capture/route.ts",
]);

const HTTP_METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE"]);

/**
 * Recognized credential/session/signature verification calls that must be INVOKED
 * (not merely mentioned in a comment or unused import) by every public /api/* handler.
 */
const ROUTE_AUTH_CALL_NAMES = new Set([
  "bearerApiKey",
  "bearerToken",
  "requireBetaAccess",
  "requireAdmin",
  "requireAuth",
  "requireUserId",
  "auth",
  "constructEvent",
  "verifyWebhook",
  "unauthenticatedMcpChallenge",
  "cliDeviceServerSecret",
  "oauthConsentServerSecret",
  "extractApiKey",
  "extractBearer",
  "resolveMcpCaller",
  "getCaller",
]);

/** Every folder under src/app/api/cli that has a route.ts, as the path it serves. */
function cliRoutePaths(): string[] {
  const root = path.join(__dirname, "../app/api/cli");
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name === "route.ts")
    .map((entry) => "/api/cli/" + path.relative(root, entry.parentPath).split(path.sep).join("/"))
    .sort();
}

function allAppRouteFiles(): Array<{ relFile: string; routePath: string; source: string }> {
  const appRoot = path.join(__dirname, "../app");
  return readdirSync(appRoot, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name === "route.ts")
    .map((entry) => {
      const fullPath = path.join(entry.parentPath, entry.name);
      const relFile = path.relative(appRoot, fullPath).split(path.sep).join("/");
      const relDir = path.relative(appRoot, entry.parentPath).split(path.sep).join("/");
      const routePath = "/" + relDir.replace(/\[([^\]]+)\]/g, "sample-$1");
      return { relFile, routePath, source: readFileSync(fullPath, "utf8") };
    })
    .sort((a, b) => a.relFile.localeCompare(b.relFile));
}

function calleeName(expr: ts.LeftHandSideExpression): string | null {
  if (ts.isIdentifier(expr)) return expr.text;
  if (ts.isPropertyAccessExpression(expr)) return expr.name.text;
  return null;
}

type FnCallInfo = {
  called: Set<string>;
  readsAuthHeader: boolean;
  callsMutation: boolean;
};

function collectFnCalls(node: ts.Node): FnCallInfo {
  const called = new Set<string>();
  let readsAuthHeader = false;
  let callsMutation = false;

  function visit(n: ts.Node) {
    if (ts.isCallExpression(n)) {
      const name = calleeName(n.expression);
      if (name) {
        called.add(name);
        if (name === "fetchMutation" || name === "mutation") {
          callsMutation = true;
        }
        if (
          name === "get" &&
          ts.isPropertyAccessExpression(n.expression) &&
          ts.isPropertyAccessExpression(n.expression.expression) &&
          n.expression.expression.name.text === "headers" &&
          n.arguments[0] &&
          ts.isStringLiteral(n.arguments[0]) &&
          ["authorization", "stripe-signature", "svix-signature"].includes(n.arguments[0].text.toLowerCase())
        ) {
          readsAuthHeader = true;
        }
      }
    }
    ts.forEachChild(n, visit);
  }
  visit(node);
  return { called, readsAuthHeader, callsMutation };
}

function analyzeRouteFile(relFile: string, source: string): {
  handlers: Map<string, FnCallInfo>;
} {
  const sf = ts.createSourceFile(relFile, source, ts.ScriptTarget.Latest, true);
  const helpers = new Map<string, FnCallInfo>();
  const handlers = new Map<string, FnCallInfo>();

  for (const stmt of sf.statements) {
    if (ts.isFunctionDeclaration(stmt) && stmt.name && stmt.body) {
      const info = collectFnCalls(stmt.body);
      const isExported = stmt.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
      if (isExported && HTTP_METHODS.has(stmt.name.text)) {
        handlers.set(stmt.name.text, info);
      } else {
        helpers.set(stmt.name.text, info);
      }
    } else if (ts.isVariableStatement(stmt)) {
      const isExported = stmt.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
      for (const decl of stmt.declarationList.declarations) {
        if (
          ts.isIdentifier(decl.name) &&
          decl.initializer &&
          (ts.isArrowFunction(decl.initializer) || ts.isFunctionExpression(decl.initializer))
        ) {
          const info = collectFnCalls(decl.initializer.body);
          if (isExported && HTTP_METHODS.has(decl.name.text)) {
            handlers.set(decl.name.text, info);
          } else {
            helpers.set(decl.name.text, info);
          }
        }
      }
    }
  }

  // Transitive closure over intra-file helper calls so delegated auth/writes are always seen.
  const expand = (info: FnCallInfo) => {
    let changed = true;
    while (changed) {
      changed = false;
      for (const name of [...info.called]) {
        const helper = helpers.get(name);
        if (!helper) continue;
        for (const hCall of helper.called) {
          if (!info.called.has(hCall)) {
            info.called.add(hCall);
            changed = true;
          }
        }
        if (helper.readsAuthHeader && !info.readsAuthHeader) {
          info.readsAuthHeader = true;
          changed = true;
        }
        if (helper.callsMutation && !info.callsMutation) {
          info.callsMutation = true;
          changed = true;
        }
      }
    }
  };

  for (const [, info] of handlers) expand(info);
  return { handlers };
}

function handlerHasInvokedAuth(info: FnCallInfo): boolean {
  if (info.readsAuthHeader) return true;
  for (const name of info.called) {
    if (ROUTE_AUTH_CALL_NAMES.has(name)) return true;
  }
  return false;
}

describe("the routes the middleware lets through without a session", () => {
  beforeEach(() => {
    fetchMutation.mockReset();
    fetchAction.mockReset();
    fetchQuery.mockReset();
    requireBetaAccessMock.mockReset();
    requireAdminMock.mockReset();
    verifyWebhookMock.mockReset();
  });

  it("include every /api/cli route the CLI calls with its own key or device code", () => {
    const paths = cliRoutePaths().filter((pathname) => !SESSION_ONLY_CLI_ROUTES.includes(pathname));
    expect(paths).toContain("/api/cli/ledger");
    // A route left out is answered 404 by Clerk before it runs, which no route test sees.
    expect(paths.filter((pathname) => !isPublicRoute(request(pathname)))).toEqual([]);
  });

  it("do not include a route that needs a signed-in session", () => {
    expect(cliRoutePaths()).toEqual(expect.arrayContaining(SESSION_ONLY_CLI_ROUTES));
    for (const pathname of [...SESSION_ONLY_CLI_ROUTES, "/api/launch-readiness", "/api/cli/ledger/anything-else"]) {
      expect(isPublicRoute(request(pathname)), pathname).toBe(false);
    }
  });

  it("send a signed-out person who opens an approval page to sign in", () => {
    for (const pathname of ["/approve/p1/d-1", "/approve/p1/d-1,d-2", "/connect", "/api/decisions/answer"]) {
      expect(isPublicRoute(request(pathname)), pathname).toBe(false);
    }
    for (const pathname of ["/app", "/app?project=p1", "/app/p/p1", "/app/settings"]) {
      expect(isPublicRoute(request(pathname)), pathname).toBe(true);
    }
  });

  it("requires every public /api/* handler to invoke its own auth/signature verification (not comments or unused imports) (REVIEW.md #3)", () => {
    const routes = allAppRouteFiles().filter(
      (r) => r.routePath.startsWith("/api/") && isPublicRoute(request(r.routePath))
    );
    expect(routes.length).toBeGreaterThan(5);
    const missingAuth: string[] = [];
    for (const route of routes) {
      const { handlers } = analyzeRouteFile(route.relFile, route.source);
      for (const [method, info] of handlers) {
        if (!handlerHasInvokedAuth(info)) {
          missingAuth.push(`${route.relFile}:${method}`);
        }
      }
    }
    expect(missingAuth).toEqual([]);

    // Counterfactual: auth keywords in comments or unused imports MUST fail.
    const fake = analyzeRouteFile(
      "api/fake/route.ts",
      `
      import { requireBetaAccess } from "@/lib/serverAuth";
      // bearerApiKey Authorization verifyWebhook
      export async function POST() { return new Response("leaked"); }
      `
    );
    expect(handlerHasInvokedAuth(fake.handlers.get("POST")!)).toBe(false);
  });

  it("forbids direct or helper-delegated state mutations inside non-allowlisted GET handlers and requires allowlisted OAuth redirects (REVIEW.md #11)", () => {
    const routes = allAppRouteFiles();
    const mutatingGets: string[] = [];
    for (const route of routes) {
      if (AUDITED_MUTATING_GET_ROUTES.has(route.relFile)) continue;
      const { handlers } = analyzeRouteFile(route.relFile, route.source);
      const getInfo = handlers.get("GET");
      if (getInfo?.callsMutation) {
        mutatingGets.push(route.relFile);
      }
    }
    expect(mutatingGets).toEqual([]);

    // Counterfactual: a GET handler delegating fetchMutation to a helper MUST be caught.
    const delegated = analyzeRouteFile(
      "api/sneaky/route.ts",
      `
      async function persistSideEffect() { return fetchMutation("x" as any, {}); }
      async function middle() { return persistSideEffect(); }
      export async function GET() { return middle(); }
      `
    );
    expect(delegated.handlers.get("GET")?.callsMutation).toBe(true);

    const oauthAuth = routes.find((r) => r.relFile === "oauth/authorize/route.ts");
    expect(oauthAuth?.source).toContain("isRedirectUriRegistered");
    expect(oauthAuth?.source).toContain("registeredRedirectUri");
  });

  it("behaviorally rejects unauthenticated requests to public /api/* routes without invoking Convex mutations or queries", async () => {
    const { ServerAuthError } = await import("@/lib/serverAuth");
    requireBetaAccessMock.mockRejectedValue(new ServerAuthError("Unauthorized", 401));
    verifyWebhookMock.mockRejectedValue(new Error("Invalid webhook signature"));
    const prevStripeKey = process.env.STRIPE_SECRET_KEY;
    const prevWebhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
    const prevDeviceSecret = process.env.HYPHER_CLI_DEVICE_SECRET;
    process.env.STRIPE_SECRET_KEY = "sk_test_placeholder_for_unit_test";
    process.env.STRIPE_WEBHOOK_SECRET = "whsec_placeholder_for_unit_test";
    process.env.HYPHER_CLI_DEVICE_SECRET = "device-secret";
    try {

    const checkpoints = await import("../app/api/cli/checkpoints/route");
    const ledger = await import("../app/api/cli/ledger/route");
    const verdicts = await import("../app/api/cli/verdicts/route");
    const cliKey = await import("../app/api/cli/key/route");
    const cliDeviceToken = await import("../app/api/cli/device/token/route");
    const agentEvents = await import("../app/api/agent/events/route");
    const projects = await import("../app/api/projects/route");
    const agentContext = await import("../app/api/projects/[projectId]/agent-context/route");
    const mcp = await import("../app/api/mcp/route");
    const stripeCheckout = await import("../app/api/stripe/checkout/route");
    const stripeWebhook = await import("../app/api/stripe/webhook/route");
    const clerkWebhook = await import("../app/api/clerk-webhook/route");

    const responses: Array<[string, Response]> = [
      ["POST /api/cli/checkpoints", await checkpoints.POST(new NextRequest("https://www.hypher.app/api/cli/checkpoints", { method: "POST", body: "{}" }))],
      ["GET /api/cli/checkpoints", await checkpoints.GET(new NextRequest("https://www.hypher.app/api/cli/checkpoints?repository=a/b"))],
      ["GET /api/cli/ledger", await ledger.GET(new NextRequest("https://www.hypher.app/api/cli/ledger?repository=a/b"))],
      ["POST /api/cli/verdicts", await verdicts.POST(new NextRequest("https://www.hypher.app/api/cli/verdicts", { method: "POST", body: "{}" }))],
      ["DELETE /api/cli/key", await cliKey.DELETE(new NextRequest("https://www.hypher.app/api/cli/key", { method: "DELETE" }))],
      ["POST /api/cli/device/token (missing code)", await cliDeviceToken.POST(new NextRequest("https://www.hypher.app/api/cli/device/token", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }))],
      ["POST /api/agent/events", await agentEvents.POST(new Request("https://www.hypher.app/api/agent/events", { method: "POST", body: "{}" }))],
      ["GET /api/projects", await projects.GET(new NextRequest("https://www.hypher.app/api/projects"))],
      ["GET /api/projects/[id]/agent-context", await agentContext.GET(new NextRequest("https://www.hypher.app/api/projects/p1/agent-context"), { params: Promise.resolve({ projectId: "p1" }) })],
      ["GET /api/mcp", await mcp.GET(new NextRequest("https://www.hypher.app/api/mcp"))],
      ["POST /api/mcp", await mcp.POST(new NextRequest("https://www.hypher.app/api/mcp", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) }))],
      ["POST /api/stripe/checkout", await stripeCheckout.POST(new Request("https://www.hypher.app/api/stripe/checkout", { method: "POST", body: "{}" }))],
      ["POST /api/stripe/webhook (no signature)", await stripeWebhook.POST(new Request("https://www.hypher.app/api/stripe/webhook", { method: "POST", body: "{}" }))],
      ["POST /api/clerk-webhook (bad signature)", await clerkWebhook.POST(new Request("https://www.hypher.app/api/clerk-webhook", { method: "POST", body: "{}" }))],
    ];

    for (const [label, res] of responses) {
      expect(res.status, `${label} must reject unauthenticated caller`).toBeGreaterThanOrEqual(400);
      expect(res.status, `${label} must not 500 on missing credentials`).toBeLessThan(500);
    }
      expect(fetchMutation).not.toHaveBeenCalled();
      expect(fetchAction).not.toHaveBeenCalled();
      expect(fetchQuery).not.toHaveBeenCalled();
    } finally {
      process.env.STRIPE_SECRET_KEY = prevStripeKey;
      process.env.STRIPE_WEBHOOK_SECRET = prevWebhookSecret;
      process.env.HYPHER_CLI_DEVICE_SECRET = prevDeviceSecret;
    }
  });

  it("behaviorally verifies non-allowlisted GET routes leave state untouched (zero fetchMutation calls)", async () => {
    requireBetaAccessMock.mockResolvedValue({ userId: "u1", convexToken: "tok" });
    requireAdminMock.mockResolvedValue({ userId: "admin_1", convexToken: "tok" });
    fetchAction.mockResolvedValue({ ok: true, status: 200, ledgerOn: false, checkpoint: null });
    fetchQuery.mockResolvedValue([]);

    const checkpoints = await import("../app/api/cli/checkpoints/route");
    const ledger = await import("../app/api/cli/ledger/route");
    const projects = await import("../app/api/projects/route");
    const launchReadiness = await import("../app/api/launch-readiness/route");
    const consentApprove = await import("../app/oauth/consent/approve/route");
    const wellKnownAuth = await import("../app/.well-known/oauth-authorization-server/route");
    const wellKnownRes = await import("../app/.well-known/oauth-protected-resource/route");
    const wellKnownOidc = await import("../app/.well-known/openid-configuration/route");

    const authHeaders = { authorization: "Bearer hyp_valid_test_key_1234567890" };
    await checkpoints.GET(new NextRequest("https://www.hypher.app/api/cli/checkpoints?repository=a/b&branch=main", { headers: authHeaders }));
    await ledger.GET(new NextRequest("https://www.hypher.app/api/cli/ledger?repository=a/b&branch=main", { headers: authHeaders }));
    await projects.GET(new NextRequest("https://www.hypher.app/api/projects"));
    await launchReadiness.GET();
    const approveRes = await consentApprove.GET(new NextRequest("https://www.hypher.app/oauth/consent/approve"));
    expect(approveRes.status).toBe(405);
    await wellKnownAuth.GET(new NextRequest("https://www.hypher.app/.well-known/oauth-authorization-server"));
    await wellKnownRes.GET(new NextRequest("https://www.hypher.app/.well-known/oauth-protected-resource"));
    await wellKnownOidc.GET(new NextRequest("https://www.hypher.app/.well-known/openid-configuration"));

    expect(fetchMutation).not.toHaveBeenCalled();
  });
});
