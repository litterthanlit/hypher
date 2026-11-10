# Plan 003: Only Hypher's own server can redeem an OAuth authorization code

> **Executor instructions**: Follow this plan step by step. Run every
> verification command and confirm the expected result before moving to the
> next step. If anything in the "STOP conditions" section occurs, stop and
> report — do not improvise. When done, update the status row for this plan
> in `plans/README.md` — unless a reviewer dispatched you and told you they
> maintain the index.
>
> **Drift check (run first)**: `git diff --stat 7e1ff3a..HEAD -- hypher-web/convex/oauth.ts hypher-web/convex/oauth.test.ts hypher-web/src/app/oauth/token/route.ts hypher-web/src/app/oauth/token/route.test.ts hypher-web/src/lib/oauthBridge.ts`
> If any of those files changed since this plan was written, compare the
> "Current state" excerpts against the live code before proceeding; on a
> mismatch, treat it as a STOP condition.

## Status

- **Priority**: P1
- **Effort**: S
- **Risk**: LOW (one caller; a short sign-in gap during the deploy, see Maintenance notes)
- **Depends on**: plans/001-pr-ci-gate.md (recommended, not required)
- **Category**: security
- **Planned at**: commit `7e1ff3a`, 2026-11-10

## Why this matters

When Claude Code or Codex signs in to Hypher's MCP server, the last step
swaps a one-time authorization code for a 30-day access token. That swap is
protected by PKCE: the client must prove it holds the secret verifier that
matches the challenge it sent at the start.

The proof is checked only in the Next.js route `/oauth/token`. The Convex
function that actually redeems the code is public and accepts the challenge
as a plain argument, along with the caller's own clock. Convex public
functions are reachable directly by anyone who knows the deployment address,
so a caller who obtained a code can skip the route, send the challenge (which
is visible in the sign-in URL), send any clock value, and receive a token for
that user. PKCE and the 10-minute code expiry protect nothing on that path.

After this plan the Convex function refuses every caller that does not
present the server secret, which only the Next.js server holds. The route's
PKCE check and clock then cannot be bypassed.

## Current state

All paths are under `hypher-web/`.

### The public mutation (`convex/oauth.ts`, lines 177–224)

```ts
export const exchangeAuthorizationCode = mutation({
  args: {
    codeHash: v.string(),
    clientId: v.string(),
    redirectUri: v.string(),
    codeChallenge: v.string(),
    resource: v.string(),
    accessTokenHash: v.string(),
    now: v.number(),
  },
  handler: async (ctx, args) => {
    const code = await ctx.db
      .query("oauthAuthorizationCodes")
      .withIndex("by_codeHash", (q) => q.eq("codeHash", args.codeHash))
      .unique();

    if (!code || code.consumedAt !== undefined || code.expiresAt <= args.now) {
      return null;
    }
    if (
      code.clientId !== args.clientId ||
      code.redirectUri !== args.redirectUri ||
      code.codeChallenge !== args.codeChallenge ||
      !oauthResourcesEquivalent(code.resource, args.resource)
    ) {
      return null;
    }
    ...
```

It has no identity check and no server secret.

### The pattern that already exists in the same file (lines 24–29 and 66–77)

```ts
function requireOAuthServerSecret(serverSecret: string) {
  const expected = process.env.HYPHER_OAUTH_CONSENT_SECRET;
  if (!expected || serverSecret !== expected) {
    throw new Error("Unauthorized OAuth server");
  }
}
...
    csrfTokenHash: v.string(),
    now: v.number(),
    serverSecret: v.string(),
  },
  handler: async (ctx, args) => {
    const userId = await requireBetaAccess(ctx);
    requireOAuthServerSecret(args.serverSecret);
```

`createPendingConsent`, `getPendingConsent` and `createAuthorizationCode` all
take `serverSecret` and call `requireOAuthServerSecret`. The exchange is the
one OAuth write that does not. **Reuse this function; do not write a new one.**

### The only caller (`src/app/oauth/token/route.ts`, lines 88–101)

```ts
  const accessToken = generateOpaqueToken("hya");
  const exchanged = await fetchMutation((api as any).oauth.exchangeAuthorizationCode, {
    codeHash: sha256Base64url(code),
    clientId,
    redirectUri,
    codeChallenge: codeChallengeS256(codeVerifier),
    resource,
    accessTokenHash: sha256Base64url(accessToken),
    now: Date.now(),
  });

  if (!exchanged) {
    return oauthError("invalid_grant", "Authorization code is invalid, expired, already used, or not bound to this client.");
  }
```

`grep -rn exchangeAuthorizationCode hypher-web/src hypher-web/convex` shows
this route, its test, and the definition. Nothing else calls it.

### How the Next.js side reads the secret (`src/lib/oauthBridge.ts`, lines 76–78)

```ts
export function oauthConsentServerSecret(): string | null {
  return process.env.HYPHER_OAUTH_CONSENT_SECRET || null;
}
```

How another route handles it being absent
(`src/app/oauth/authorize/route.ts`, lines 140–143):

```ts
  const serverSecret = oauthConsentServerSecret();
  if (!serverSecret) {
    console.error("[oauth/authorize] HYPHER_OAUTH_CONSENT_SECRET missing");
    return errorRedirect(
```

The secret is already configured in both places (Vercel for Next.js, and the
Convex deployment), because the consent step needs it. This plan adds no new
environment variable.

### Test conventions

- `src/app/oauth/token/route.test.ts` mocks `convex/nextjs` with a top-level
  `const fetchMutation = vi.fn()`, builds requests with `tokenRequest()`, and
  resets in `beforeEach` (`vi.resetModules(); vi.clearAllMocks();
  fetchMutation.mockResolvedValue(null);`). It does **not** set
  `HYPHER_OAUTH_CONSENT_SECRET` today.
- `src/app/oauth/authorize/route.test.ts:57` sets the secret this way:
  `process.env.HYPHER_OAUTH_CONSENT_SECRET = "test-oauth-consent-secret-at-least-32-bytes";`
- Convex handlers are tested by calling the handler directly. Exemplar,
  `convex/structuredHandoffs.test.ts:6-7`:

  ```ts
  type TestHandler = (ctx: any, args: any) => Promise<any>;
  const commit = (commitForUser as unknown as { _handler: TestHandler })._handler;
  ```

## Commands you will need

| Purpose | Command (from the repository root) | Expected on success |
|---|---|---|
| Install | `npm ci --ignore-scripts --no-audit --no-fund` | exit 0 |
| One test file | `cd hypher-web && npx vitest run <path relative to hypher-web>` | all pass |
| All web tests | `npm run test:web` | exit 0 |
| Typecheck | `npm run typecheck:web` | exit 0 |

## Scope

**In scope** (the only files you may modify):

- `hypher-web/convex/oauth.ts` — `exchangeAuthorizationCode` only
- `hypher-web/convex/oauth.test.ts`
- `hypher-web/src/app/oauth/token/route.ts`
- `hypher-web/src/app/oauth/token/route.test.ts`
- `plans/README.md` (status row only)

**Out of scope** (do NOT touch):

- `validateAccessToken` (`convex/oauth.ts:259-269`) and `dataForToken`
  (`convex/oauthContext.ts`). They have a related weakness (they accept a
  token hash and a caller clock) but every MCP request and every
  `*FromOAuthRequest` action depends on their signatures. That is a separate,
  larger plan.
- `requireOAuthServerSecret` itself, including its `!==` comparison.
- `convex/cliDevice.ts`, `convex/subscriptions.ts` — other secrets, other plans.
- Any file under `convex/_generated/`. Do not run `npx convex dev`,
  `npx convex deploy` or `npx convex codegen`. The route reaches the function
  through `(api as any)`, so no generated type needs to change.
- Any environment variable in Vercel or Convex.

## Git workflow

- Branch: `advisor/003-oauth-code-exchange-server-only`, or the branch your operator named.
- One commit. Message style is a plain sentence, for example:
  `OAuth code exchange requires the server secret, so PKCE cannot be skipped by calling Convex directly`
- Do NOT push or open a pull request unless the operator instructed it.

## Steps

### Step 1: Write the failing Convex test

In `hypher-web/convex/oauth.test.ts`:

- Change the import to
  `import { exchangeAuthorizationCode, validatePendingOAuthConsentForCodeIssue } from "./oauth";`
- Add `afterEach, beforeEach` to the `vitest` import.
- Append:

```ts
type TestHandler = (ctx: any, args: any) => Promise<any>;
const exchange = (exchangeAuthorizationCode as unknown as { _handler: TestHandler })._handler;

describe("OAuth code exchange is server-only", () => {
  const args = {
    codeHash: "code-hash",
    clientId: "hypher-grok",
    redirectUri: "https://www.cursor.com/agents/mcp/oauth/callback",
    codeChallenge: "challenge-1",
    resource: "https://hypher.app",
    accessTokenHash: "token-hash",
    now: 1_000,
  };
  // The secret is checked before anything is read, so a database that throws proves the order.
  const db = { query: () => { throw new Error("the database was read before the secret was checked"); } };
  let saved: string | undefined;

  beforeEach(() => {
    saved = process.env.HYPHER_OAUTH_CONSENT_SECRET;
    process.env.HYPHER_OAUTH_CONSENT_SECRET = "server-secret";
  });
  afterEach(() => {
    if (saved === undefined) delete process.env.HYPHER_OAUTH_CONSENT_SECRET;
    else process.env.HYPHER_OAUTH_CONSENT_SECRET = saved;
  });

  it("refuses a caller that sends no server secret", async () => {
    await expect(exchange({ db }, args)).rejects.toThrow("Unauthorized OAuth server");
  });

  it("refuses a caller that sends the wrong server secret", async () => {
    await expect(exchange({ db }, { ...args, serverSecret: "guess" })).rejects.toThrow("Unauthorized OAuth server");
  });

  it("refuses every caller when the deployment has no server secret", async () => {
    delete process.env.HYPHER_OAUTH_CONSENT_SECRET;
    await expect(exchange({ db }, { ...args, serverSecret: "" })).rejects.toThrow("Unauthorized OAuth server");
  });
});
```

**Verify**: `cd hypher-web && npx vitest run convex/oauth.test.ts` → the three
new tests fail with `the database was read before the secret was checked`;
the two existing tests pass.

### Step 2: Require the secret in the mutation

In `hypher-web/convex/oauth.ts`, in `exchangeAuthorizationCode`:

1. Add `serverSecret: v.string(),` to `args`, after `now: v.number(),`.
2. Make the first line of the handler:

   ```ts
    // Only Hypher's own server may redeem a code: it is what checks the PKCE
    // verifier and supplies the clock. A direct caller could send both.
    requireOAuthServerSecret(args.serverSecret);
   ```

Change nothing else in the handler. `args.now` stays: once the caller is
proven to be the server, its clock is the server's clock, the same as in
`createPendingConsent`.

**Verify**: `cd hypher-web && npx vitest run convex/oauth.test.ts` → all 5 pass.

### Step 3: Update the route tests first

In `hypher-web/src/app/oauth/token/route.test.ts`:

1. In `beforeEach`, add:
   `process.env.HYPHER_OAUTH_CONSENT_SECRET = "test-oauth-consent-secret-at-least-32-bytes";`
2. In the test `"limits per client and caller address, since public client IDs are shared"`,
   add `serverSecret: "test-oauth-consent-secret-at-least-32-bytes",` to the
   `expect.objectContaining({...})` passed to `toHaveBeenCalledWith`.
3. Add a new test at the end of the `describe`:

```ts
  it("answers server_error and redeems nothing when the server secret is not configured", async () => {
    delete process.env.HYPHER_OAUTH_CONSENT_SECRET;
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const { POST } = await import("./route");
    const response = await POST(tokenRequest());

    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({
      error: "server_error",
      error_description: "OAuth token exchange is not configured.",
    });
    expect(fetchMutation).not.toHaveBeenCalled();
    errorSpy.mockRestore();
  });
```

**Verify**: `cd hypher-web && npx vitest run src/app/oauth/token/route.test.ts`
→ exactly two failures: the edited `"limits per client..."` test (no
`serverSecret` in the call yet) and the new `server_error` test.

### Step 4: Send the secret from the route

In `hypher-web/src/app/oauth/token/route.ts`:

1. Add `oauthConsentServerSecret,` to the import list from `@/lib/oauthBridge`
   (keep the list alphabetical, as it is now).
2. Immediately before `const accessToken = generateOpaqueToken("hya");`, add:

   ```ts
  const serverSecret = oauthConsentServerSecret();
  if (!serverSecret) {
    console.error("[oauth/token] HYPHER_OAUTH_CONSENT_SECRET missing");
    return oauthError("server_error", "OAuth token exchange is not configured.", 500);
  }
   ```

3. Add `serverSecret,` as the last property of the object passed to
   `fetchMutation`, after `now: Date.now(),`.

The secret must never appear in a response body, a log line, or an error
message. The `console.error` above names the variable, not its value.

**Verify**:
- `cd hypher-web && npx vitest run src/app/oauth convex/oauth.test.ts` → all pass.
- `grep -n "serverSecret" hypher-web/src/app/oauth/token/route.ts` → three
  lines: the declaration, the `if`, and the `fetchMutation` argument.
- `npm run test:web` → exit 0.
- `npm run typecheck:web` → exit 0.

Commit.

## Test plan

- `convex/oauth.test.ts`: three new tests (no secret, wrong secret, secret unset).
- `src/app/oauth/token/route.test.ts`: one new test (missing configuration),
  one existing assertion extended (the secret is forwarded), and the shared
  `beforeEach` now sets the secret so the four existing tests still reach
  `fetchMutation`.
- Full run: `npm run test:web` → exit 0.

## Done criteria

- [ ] `cd hypher-web && npx vitest run src/app/oauth convex/oauth.test.ts` → all pass, 4 new tests among them
- [ ] `npm run test:web` exits 0
- [ ] `npm run typecheck:web` exits 0
- [ ] `grep -n "requireOAuthServerSecret(args.serverSecret)" hypher-web/convex/oauth.ts` → 4 matches (three existing, one new)
- [ ] `git diff 7e1ff3a..HEAD --stat -- hypher-web/convex/_generated` prints nothing
- [ ] Only the in-scope files are modified (`git status --short`, `git show --stat`)
- [ ] `plans/README.md` status row updated

## STOP conditions

- `grep -rn exchangeAuthorizationCode hypher-web/src hypher-web/convex packages extensions script`
  shows a caller other than `src/app/oauth/token/route.ts` and the test files.
- Calling `._handler` on `exchangeAuthorizationCode` does not work in the test
  (the property is missing). Report it; do not restructure `oauth.ts` to
  export a helper without asking.
- Typecheck fails in a file you did not edit.
- You find the secret's value, or any token, in a file tracked by git. Report
  the file and line and the credential type only; never copy the value.

## Maintenance notes

- **Deploy window.** Vercel's production build pushes the Convex functions
  and only then makes the new web deployment live
  (`packages/hypher-cli/RELEASING.md`, "Each release"). For the seconds in
  between, the old web code calls the new function without `serverSecret`, and
  a sign-in that completes in that window fails with a server error. The user
  signs in again. If the owner wants no gap at all, ship it in two merges:
  first the route sending the secret with the argument declared
  `v.optional(v.string())` and unchecked, then the check.
- **If `HYPHER_OAUTH_CONSENT_SECRET` is ever rotated**, it must change in
  Vercel and in Convex together, or both consent and token exchange fail.
- **Still open after this plan** (the next security plan):
  `validateAccessToken` and `oauthContext.dataForToken` are public and accept
  a token hash plus a caller-supplied `now`, so a stored hash works as a
  credential and expiry can be bypassed. The fix is the same idea — hash the
  raw token inside Convex or gate the functions with the server secret — but
  it touches every MCP request path.
- **Reviewer focus.** The secret check is the first statement in the handler,
  before the database read. The secret is not logged or echoed.
