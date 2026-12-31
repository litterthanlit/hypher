// Routes the middleware lets through without a Clerk session. A route that checks
// its own credential (an API key, an OAuth token, a device code, a webhook
// signature) must be listed, or Clerk answers 404 before the route runs.
// src/lib/publicRoutes.test.ts holds every /api/cli route to this.
export const PUBLIC_ROUTES = [
  "/",
  "/pricing",
  "/beta/request",
  "/capture",
  // Not "/app(.*)", which also lets /approve through and shows a signed-out person an error.
  "/app",
  "/app/(.*)",
  "/share/s/(.*)",
  "/sign-in(.*)",
  "/sign-up(.*)",
  "/.well-known(.*)",
  "/oauth(.*)",
  "/api/capture(.*)",
  "/api/agent/events(.*)",
  "/mcp(.*)",
  "/api/mcp(.*)",
  // The Hypher CLI authenticates these with its own key or device code.
  "/api/cli/device",
  "/api/cli/device/token",
  "/api/cli/key",
  "/api/cli/checkpoints",
  "/api/cli/verdicts",
  "/api/cli/ledger",
  "/api/projects(.*)",
  "/api/stripe/checkout(.*)",
  "/api/stripe/webhook(.*)",
  "/api/clerk-webhook(.*)",
];
