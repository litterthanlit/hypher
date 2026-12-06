import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { createRouteMatcher } from "@clerk/nextjs/server";
import { NextRequest } from "next/server";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { PUBLIC_ROUTES } from "./publicRoutes";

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

const ROUTE_AUTH_PATTERN =
  /\b(bearerApiKey|Authorization|authorization|requireBetaAccess|requireAuth|requireUserId|auth\(|constructEvent|verifyWebhook|Webhook|svix|unauthenticatedMcpChallenge|cliDeviceServerSecret|oauthConsentServerSecret|extractApiKey|bearerToken|extractBearer|resolveMcpCaller|getCaller)\b/;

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

function getHandlerCallsFetchMutation(relFile: string, source: string): boolean {
  const sf = ts.createSourceFile(relFile, source, ts.ScriptTarget.Latest, true);
  let found = false;
  for (const stmt of sf.statements) {
    if (
      ts.isFunctionDeclaration(stmt) &&
      stmt.name?.text === "GET" &&
      stmt.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword) &&
      stmt.body
    ) {
      const visit = (node: ts.Node) => {
        if (ts.isIdentifier(node) && node.text === "fetchMutation") found = true;
        ts.forEachChild(node, visit);
      };
      visit(stmt.body);
    }
  }
  return found;
}

describe("the routes the middleware lets through without a session", () => {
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

  it("requires every public /api/* route to verify its own key, token, session, or webhook signature (REVIEW.md #3)", () => {
    const routes = allAppRouteFiles().filter(
      (r) => r.routePath.startsWith("/api/") && isPublicRoute(request(r.routePath))
    );
    expect(routes.length).toBeGreaterThan(5);
    const missingAuth = routes
      .filter((r) => !ROUTE_AUTH_PATTERN.test(r.source))
      .map((r) => r.relFile);
    expect(missingAuth).toEqual([]);
  });

  it("forbids un-audited state mutations inside GET route handlers and requires allowlisted OAuth redirects (REVIEW.md #11)", () => {
    const routes = allAppRouteFiles();
    const mutatingGets = routes
      .filter((r) => !AUDITED_MUTATING_GET_ROUTES.has(r.relFile) && getHandlerCallsFetchMutation(r.relFile, r.source))
      .map((r) => r.relFile);
    expect(mutatingGets).toEqual([]);

    const oauthAuth = routes.find((r) => r.relFile === "oauth/authorize/route.ts");
    expect(oauthAuth?.source).toContain("isRedirectUriRegistered");
    expect(oauthAuth?.source).toContain("registeredRedirectUri");
  });
});
