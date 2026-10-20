import { readdirSync } from "node:fs";
import path from "node:path";
import { createRouteMatcher } from "@clerk/nextjs/server";
import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { PUBLIC_ROUTES } from "./publicRoutes";

const isPublicRoute = createRouteMatcher(PUBLIC_ROUTES);
const request = (pathname: string) => new NextRequest(new URL(pathname, "https://www.hypher.app"));

/** CLI routes that are buttons on a signed-in page, so they need the session. Every other one is the CLI's. */
const SESSION_ONLY_CLI_ROUTES = ["/api/cli/device/approve"];

/** Every folder under src/app/api/cli that has a route.ts, as the path it serves. */
function cliRoutePaths(): string[] {
  const root = path.join(__dirname, "../app/api/cli");
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name === "route.ts")
    .map((entry) => "/api/cli/" + path.relative(root, entry.parentPath).split(path.sep).join("/"))
    .sort();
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
});
