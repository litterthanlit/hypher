# Plan 008: Only Hypher's own server can use an OAuth token hash

> **Executor instructions**: Follow this plan step by step. Run every
> verification command and confirm the expected result before moving to the
> next step. If anything in the "STOP conditions" section occurs, stop and
> report — do not improvise. When done, update the status row for this plan
> in `plans/README.md` — unless a reviewer dispatched you and told you they
> maintain the index.
>
> **Drift check (run first)**: `git diff --stat d6d4090..HEAD -- hypher-web/convex/oauth.ts hypher-web/convex/oauthContext.ts hypher-web/convex/lib/authenticatedAction.ts hypher-web/convex/agentEvents.ts hypher-web/convex/ledgerApi.ts hypher-web/convex/structuredHandoffs.ts hypher-web/convex/projectMemoryMcp.ts hypher-web/src/app/api/mcp/route.ts`
> If any of those changed since this plan was written, compare the
> "Current state" excerpts against the live code before proceeding; on a
> mismatch, treat it as a STOP condition.

## Status

- **Priority**: P1
- **Effort**: M
- **Risk**: MED (every MCP request made with an OAuth token passes through this)
- **Depends on**: plans/003-oauth-code-exchange-server-only.md (DONE; this uses the same secret and the same idea)
- **Category**: security
- **Planned at**: commit `d6d4090`, 2026-11-14

## Why this matters

When Claude Code or Codex is signed in to Hypher's MCP server, it holds an
access token. Hypher stores only a hash of that token, which is the right
design: a leaked database row should not be a usable credential.

That protection does not hold today. The Next.js route hashes the incoming
token and passes the **hash** to public Convex functions, which accept it as
proof of identity. Convex public functions can be called directly by anyone
who knows the deployment address. So anyone who obtains a stored hash (from
a database export, a backup, or a log line) can call those functions with it
and read or write that user's project memory. The same functions also take
the current time as an argument, so a caller can send an old time and an
expired token keeps working.

Plan 003 closed the same kind of hole for the code exchange by requiring the
server secret that only the Next.js server holds. This plan does the same for
the eight functions that accept a token hash.

## Current state

All paths are under `hypher-web/`.

### The eight public functions that accept a token hash

Two lookups, called on every OAuth MCP request:

`convex/oauth.ts`, lines 263–273:

```ts
export const validateAccessToken = mutation({
  args: {
    tokenHash: v.string(),
    resource: v.string(),
    scope: v.string(),
    now: v.number(),
  },
  handler: async (ctx, args) => {
    return await lookupAccessToken(ctx, args, true);
  },
});
```

`convex/oauthContext.ts`, lines 31–44:

```ts
export const dataForToken = query({
  args: {
    tokenHash: v.string(),
    resource: v.string(),
    scope: v.string(),
    projectId: v.optional(v.string()),
    now: v.number(),
  },
  handler: async (ctx, args) => {
    const token = await validateToken(ctx, args);
    if (!token) return null;
    return await buildMcpContextForUser(ctx, token.userId, args.projectId);
  },
});
```

Six write actions, each declaring `tokenHash`, `resource`, `scope`, `now` in
its own `args` and passing all of `args` to one shared helper:

| Action | File |
|---|---|
| `createFromOAuthRequest` | `convex/agentEvents.ts` (line 506) |
| `recordOpsFromOAuthRequest`, `readFromOAuthRequest` | `convex/ledgerApi.ts` (lines 192, 296) |
| `acknowledgeFromOAuthRequest`, `resumeFromOAuthRequest` | `convex/structuredHandoffs.ts` (lines 668, 737) |
| `writeCompiledFromOAuthRequest` | `convex/projectMemoryMcp.ts` (line 162) |

Example (`convex/agentEvents.ts`, lines 506–518):

```ts
export const createFromOAuthRequest = action({
  args: {
    tokenHash: v.string(),
    resource: v.string(),
    scope: v.string(),
    now: v.number(),
    payload: mcpEventPayloadValidator,
    projectId: v.optional(v.string()),
  },
  returns: writeResultValidator,
  handler: async (ctx, args): Promise<WriteResult> => await runAsOAuthUser(
    ctx,
    { ...args, rateLimit: AGENT_EVENTS_OAUTH_LIMIT },
```

All six call `runAsOAuthUser` with `{ ...args, rateLimit: ... }`.

### The shared helper (`convex/lib/authenticatedAction.ts`, lines 55–68)

```ts
export async function runAsOAuthUser<R>(
  ctx: AuthedActionCtx,
  opts: { tokenHash: string; resource: string; scope: string; now: number; rateLimit: RateLimitRule },
  fn: (userId: string) => Promise<R>
): Promise<R | AuthDenied> {
  if (!await allowed(opts.tokenHash, opts.rateLimit)) return { ...RATE_LIMITED };
  const token = await ctx.runQuery(internal.oauth.userIdForAccessToken, {
    tokenHash: opts.tokenHash,
    resource: opts.resource,
    scope: opts.scope,
    now: opts.now,
  });
  if (!token) return { ...UNAUTHORIZED };
  return await fn(token.userId);
}
```

with, in the same file:

```ts
export const UNAUTHORIZED = { ok: false, status: 401, error: "Unauthorized" } as const;
```

Its header comment says of the denial shapes: "keep them byte-for-byte stable."

### The existing secret check (`convex/oauth.ts`, lines 24–29)

```ts
function requireOAuthServerSecret(serverSecret: string) {
  const expected = process.env.HYPHER_OAUTH_CONSENT_SECRET;
  if (!expected || serverSecret !== expected) {
    throw new Error("Unauthorized OAuth server");
  }
}
```

It throws, which suits the consent and exchange functions. The functions in
this plan answer "no such token" instead, so they need a version that returns
a boolean.

### The only caller (`src/app/api/mcp/route.ts`)

`getMcpContextForTokenHash`, lines 205–241, calls both lookups:

```ts
    validated = await fetchMutation(api.oauth.validateAccessToken, {
      tokenHash,
      resource,
      scope: HYPHER_MCP_SCOPE,
      now,
    });
...
    data = await fetchQuery(api.oauthContext.dataForToken, {
      tokenHash,
      resource,
      scope: HYPHER_MCP_SCOPE,
      projectId,
      now,
    }) as { projects: Project[]; projectContext: HypherMcpProjectContext | null } | null;
```

`callAuthed`, lines 296–322, builds the auth object for all six actions:

```ts
type OAuthActionAuth = { tokenHash: string; resource: string; scope: string; now: number };
...
    case "oauth":
      result = await calls.oauth({
        tokenHash: caller.tokenHash,
        resource: caller.resource,
        scope: HYPHER_MCP_SCOPE,
        now: Date.now(),
      });
      break;
```

Each tool handler spreads that object into its action call, for example
`fetchAction(api.structuredHandoffs.resumeFromOAuthRequest, { ...auth, ...resumeArgs })`.
So one added field here reaches all six actions.

`grep -rn "validateAccessToken\|dataForToken\|FromOAuthRequest" hypher-web/src --include=*.ts --include=*.tsx`
(excluding tests) shows `src/app/api/mcp/route.ts` and one comment in
`src/lib/projectContext.ts`. Nothing else calls these.

The secret is read on the Next.js side by `oauthConsentServerSecret()` in
`src/lib/oauthBridge.ts`, which `src/app/oauth/token/route.ts` already uses:

```ts
  const serverSecret = oauthConsentServerSecret();
  if (!serverSecret) {
    console.error("[oauth/token] HYPHER_OAUTH_CONSENT_SECRET missing");
    return oauthError("server_error", "OAuth token exchange is not configured.", 500);
  }
```

`route.ts` already imports from `@/lib/oauthBridge` (line 12).

### Tests that exercise this

- `convex/lib/authenticatedAction.test.ts` — unit tests for `runAsOAuthUser`
  (line 112 onward) with a fixture
  `const oauth = { tokenHash: "th", resource: "...", scope: "...", now: 123, rateLimit };`
  and a table that calls each of the six actions' handlers with a shared
  `oauthArgs` fixture (line 175 onward). One test asserts the internal query
  receives exactly `{ tokenHash, resource, scope, now }`; that must stay true:
  the secret is checked in the helper and never forwarded to the internal query.
- `src/app/api/mcp/route.dispatch.test.ts` — asserts, for the OAuth caller,
  `expect(actionArgs).toMatchObject({ tokenHash: sha256Base64url(OAUTH_TOKEN), resource: "https://www.hypher.app", scope: "hypher.projects.read" })`.
- `src/app/api/mcp/route.test.ts` and `src/app/api/mcp/route.ledger.test.ts`
  — route tests; the ledger one runs real Convex handlers against a fake
  database, so it needs the secret present in the environment.
- `convex/oauth.test.ts` — shows how to call a Convex handler directly and
  how to set and restore the secret:

  ```ts
  type TestHandler = (ctx: any, args: any) => Promise<any>;
  const exchange = (exchangeAuthorizationCode as unknown as { _handler: TestHandler })._handler;
  ...
  beforeEach(() => {
    saved = process.env.HYPHER_OAUTH_CONSENT_SECRET;
    process.env.HYPHER_OAUTH_CONSENT_SECRET = "server-secret";
  });
  afterEach(() => {
    if (saved === undefined) delete process.env.HYPHER_OAUTH_CONSENT_SECRET;
    else process.env.HYPHER_OAUTH_CONSENT_SECRET = saved;
  });
  ```

## Design decisions (made in this plan)

1. **Gate with the server secret; keep the hash and the clock as arguments.**
   Once only the Next.js server can call these functions, the hash and the
   time it sends are the server's own. This is the smallest change and the
   same choice plan 003 made. Hashing the raw token inside Convex would also
   work but changes every signature and needs a crypto primitive in a Convex
   query; it is not done here.
2. **A wrong or missing secret answers exactly like an unknown token.** The
   two lookups return `null`; the six actions return the existing
   `UNAUTHORIZED` shape. A caller learns nothing about which check failed,
   and the route's existing 401 handling applies unchanged.
3. **The secret is checked before the rate limit.** Otherwise a direct caller
   could spend a victim's hourly budget by sending their token hash.
4. **One deploy, with a short gap.** See Maintenance notes.

## Commands you will need

| Purpose | Command (from the repository root) | Expected on success |
|---|---|---|
| Install | `npm ci --ignore-scripts --no-audit --no-fund` | exit 0 |
| One test file | `cd hypher-web && npx vitest run <path relative to hypher-web>` | all pass |
| All web tests | `npm run test:web` | exit 0; 1507 tests in 113 files at planning time |
| Typecheck | `npm run typecheck:web` | exit 0 |

Run each command on its own; do not chain commands with `&&` or `;`.

## Scope

**In scope**:

- `hypher-web/convex/lib/oauthServerSecret.ts` (create)
- `hypher-web/convex/lib/oauthServerSecret.test.ts` (create)
- `hypher-web/convex/lib/authenticatedAction.ts`
- `hypher-web/convex/lib/authenticatedAction.test.ts`
- `hypher-web/convex/oauth.ts` — `validateAccessToken` only
- `hypher-web/convex/oauthContext.ts` — `dataForToken` only
- `hypher-web/convex/oauthContext.test.ts`
- `hypher-web/convex/agentEvents.ts`, `convex/ledgerApi.ts`,
  `convex/structuredHandoffs.ts`, `convex/projectMemoryMcp.ts` — one line
  each per OAuth action: `serverSecret: v.string()` in `args`
- `hypher-web/src/app/api/mcp/route.ts`
- `hypher-web/src/app/api/mcp/route.dispatch.test.ts`,
  `route.test.ts`, `route.ledger.test.ts`, `route.ledgerSeal.test.ts` — only
  to set the secret in test setup and, in the dispatch test, to assert it is
  forwarded
- `plans/README.md` (status row only)

**Out of scope** (do NOT touch):

- `requireOAuthServerSecret` in `convex/oauth.ts` and the functions that use
  it (`createPendingConsent`, `getPendingConsent`, `createAuthorizationCode`,
  `exchangeAuthorizationCode`).
- `userIdForAccessToken` — it is an `internalQuery`, already unreachable from
  outside, and its argument list is pinned by a test.
- The `...FromApiRequest` and `...FromSession` actions, and
  `mcpApiKey.dataForApiKey`. They authenticate with a real key or a session.
- `convex/_generated/**`. Do not run `npx convex dev`, `npx convex deploy`,
  or `npx convex codegen`.
- `listConnections` and `revokeConnection` in `convex/oauth.ts`.
- Any environment variable in Vercel or Convex. No new variable is added.
- The denial shapes `UNAUTHORIZED` and `RATE_LIMITED`.

## Git workflow

- Branch: `advisor/008-oauth-token-lookups-server-only`, or the branch your operator named.
- Two commits: Convex side, then the route. Plain-sentence messages, for example:
  `OAuth token lookups and writes require the server secret, so a stored token hash is not a credential`
- Do NOT push or open a pull request unless the operator instructed it.

## Steps

### Step 1: Baseline

Install, then run `npm run test:web` and `npm run typecheck:web`.

**Verify**: both exit 0. Note the test count. If not green, STOP.

### Step 2: The shared check, test first

Create `hypher-web/convex/lib/oauthServerSecret.test.ts`:

```ts
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { hasOAuthServerSecret } from "./oauthServerSecret";

describe("hasOAuthServerSecret", () => {
  let saved: string | undefined;
  beforeEach(() => {
    saved = process.env.HYPHER_OAUTH_CONSENT_SECRET;
    process.env.HYPHER_OAUTH_CONSENT_SECRET = "server-secret";
  });
  afterEach(() => {
    if (saved === undefined) delete process.env.HYPHER_OAUTH_CONSENT_SECRET;
    else process.env.HYPHER_OAUTH_CONSENT_SECRET = saved;
  });

  it("accepts the deployment's own secret", () => {
    expect(hasOAuthServerSecret("server-secret")).toBe(true);
  });

  it("refuses a wrong, empty, missing, or non-string secret", () => {
    for (const value of ["guess", "", undefined, null, 7, { secret: "server-secret" }]) {
      expect(hasOAuthServerSecret(value)).toBe(false);
    }
  });

  it("refuses every caller when the deployment has no secret, including an empty one", () => {
    delete process.env.HYPHER_OAUTH_CONSENT_SECRET;
    expect(hasOAuthServerSecret("")).toBe(false);
    expect(hasOAuthServerSecret("server-secret")).toBe(false);
  });
});
```

**Verify**: it fails at import.

Create `hypher-web/convex/lib/oauthServerSecret.ts`:

```ts
/**
 * Whether a caller presented this deployment's OAuth server secret. Only
 * Hypher's Next.js server holds it. Public functions that accept a token hash
 * check it first: a stored hash is then not a credential, and the clock the
 * caller sends is the server's own.
 */
export function hasOAuthServerSecret(serverSecret: unknown): boolean {
  const expected = process.env.HYPHER_OAUTH_CONSENT_SECRET;
  return Boolean(expected) && typeof serverSecret === "string" && serverSecret === expected;
}
```

**Verify**: `cd hypher-web && npx vitest run convex/lib/oauthServerSecret.test.ts` → 3 pass.

### Step 3: `runAsOAuthUser`, test first

In `convex/lib/authenticatedAction.test.ts`:

1. Add `serverSecret: "server-secret"` to the `oauth` fixture in
   `describe("runAsOAuthUser", ...)` and to the shared `oauthArgs` fixture
   used by the action table. Find them with
   `grep -n "tokenHash: \"th\"\|const oauthArgs" hypher-web/convex/lib/authenticatedAction.test.ts`.
2. In the file's top-level `beforeEach`, add
   `process.env.HYPHER_OAUTH_CONSENT_SECRET = "server-secret";`.
3. Add three tests inside `describe("runAsOAuthUser", ...)`:

```ts
  it("returns 401 without the server secret, before the rate limit and before any lookup", async () => {
    const { ctx, queries } = fakeCtx();
    const fn = vi.fn();
    const { serverSecret: _omitted, ...withoutSecret } = oauth;
    expect(await runAsOAuthUser(ctx, withoutSecret as any, fn)).toEqual({ ok: false, status: 401, error: "Unauthorized" });
    expect(await runAsOAuthUser(ctx, { ...oauth, serverSecret: "guess" }, fn)).toEqual({ ok: false, status: 401, error: "Unauthorized" });
    expect(rateLimitCalls()).toEqual([]);
    expect(queries).toEqual([]);
    expect(fn).not.toHaveBeenCalled();
  });

  it("returns 401 for every caller when the deployment has no server secret", async () => {
    delete process.env.HYPHER_OAUTH_CONSENT_SECRET;
    const { ctx, queries } = fakeCtx();
    expect(await runAsOAuthUser(ctx, { ...oauth, serverSecret: "" }, vi.fn())).toEqual({ ok: false, status: 401, error: "Unauthorized" });
    expect(queries).toEqual([]);
  });

  it("never forwards the server secret to the token lookup", async () => {
    const { ctx, queries } = fakeCtx();
    await runAsOAuthUser(ctx, oauth, async () => ({ ok: true }));
    expect(JSON.stringify(queries)).not.toContain("server-secret");
  });
```

4. Add one test that covers all six actions. Reuse the table of OAuth
   actions that the file already builds (the entries named
   `...FromOAuthRequest`): for each, call its handler with the same args
   minus `serverSecret` and expect `{ ok: false, status: 401, error: "Unauthorized" }`
   and no `oauth:userIdForAccessToken` query. Name it
   `"every OAuth action refuses a caller without the server secret"`.

**Verify**: `cd hypher-web && npx vitest run convex/lib/authenticatedAction.test.ts`
→ the new tests fail (the calls succeed today); every existing test passes.

Then change `convex/lib/authenticatedAction.ts`:

```ts
import { hasOAuthServerSecret } from "./oauthServerSecret";
...
export async function runAsOAuthUser<R>(
  ctx: AuthedActionCtx,
  opts: { tokenHash: string; resource: string; scope: string; now: number; serverSecret: string; rateLimit: RateLimitRule },
  fn: (userId: string) => Promise<R>
): Promise<R | AuthDenied> {
  // First, and before the rate limit: only Hypher's own server may present a token hash,
  // and a direct caller must not be able to spend a user's budget with one.
  if (!hasOAuthServerSecret(opts.serverSecret)) return { ...UNAUTHORIZED };
  if (!await allowed(opts.tokenHash, opts.rateLimit)) return { ...RATE_LIMITED };
  ...unchanged...
```

Also update the sentence in the file's header comment that describes
`...FromOAuthRequest` from "(MCP bearer token hash)" to
"(MCP bearer token hash, with the server secret)".

Then add `serverSecret: v.string(),` to the `args` of the six OAuth actions
listed under "Current state", directly after `now: v.number()` in each. Do
not change their handlers: each already passes all of `args` to
`runAsOAuthUser`. Confirm that with
`grep -n "runAsOAuthUser(" -A2 hypher-web/convex/agentEvents.ts hypher-web/convex/ledgerApi.ts hypher-web/convex/structuredHandoffs.ts hypher-web/convex/projectMemoryMcp.ts`
→ every call's second argument starts `{ ...args, rateLimit:`. If one does
not, pass `serverSecret: args.serverSecret` there explicitly.

**Verify**:
- `cd hypher-web && npx vitest run convex/lib/authenticatedAction.test.ts` → all pass.
- `grep -c "serverSecret: v.string()" hypher-web/convex/agentEvents.ts hypher-web/convex/ledgerApi.ts hypher-web/convex/structuredHandoffs.ts hypher-web/convex/projectMemoryMcp.ts`
  → `1`, `2`, `2`, `1`.

### Step 4: The two lookups, test first

In `convex/oauthContext.test.ts`, add tests for `dataForToken` in the style
of `convex/oauth.test.ts` (call `_handler` directly; a database whose `query`
throws proves the order):

```ts
  it("answers null without the server secret, before reading anything", async () => {
    const db = { query: () => { throw new Error("the database was read before the secret was checked"); } };
    const args = { tokenHash: "th", resource: "https://www.hypher.app", scope: "hypher.projects.read", now: 1_000 };
    expect(await dataFor({ db }, args)).toBeNull();
    expect(await dataFor({ db }, { ...args, serverSecret: "guess" })).toBeNull();
  });
```

with `dataFor` being `dataForToken`'s `_handler`, and the secret set and
restored as in `convex/oauth.test.ts`. Add the same test for
`validateAccessToken` in this same file (`convex/oauthContext.test.ts`),
importing `validateAccessToken` from `./oauth` and calling its `_handler`.
Keep both in this file: `convex/oauth.test.ts` is not in scope.

**Verify**: both new tests fail with
`the database was read before the secret was checked`.

Then:

- `convex/oauth.ts`, `validateAccessToken`: add `serverSecret: v.string(),`
  to `args`; make the handler

  ```ts
  handler: async (ctx, args) => {
    // Only Hypher's own server may present a token hash. Anyone else gets the same answer as for an unknown token.
    if (!hasOAuthServerSecret(args.serverSecret)) return null;
    return await lookupAccessToken(ctx, args, true);
  },
  ```

  and import `hasOAuthServerSecret` from `./lib/oauthServerSecret`.
- `convex/oauthContext.ts`, `dataForToken`: the same, returning `null`
  before `validateToken`.

**Verify**: `cd hypher-web && npx vitest run convex/oauthContext.test.ts convex/oauth.test.ts` → all pass.

Commit (the Convex side).

### Step 5: The route sends the secret, test first

1. In `src/app/api/mcp/route.dispatch.test.ts`: in `beforeEach`, add
   `process.env.HYPHER_OAUTH_CONSENT_SECRET = "test-oauth-consent-secret-at-least-32-bytes";`
   and add `serverSecret: "test-oauth-consent-secret-at-least-32-bytes",` to
   the OAuth branch's `expect(actionArgs).toMatchObject({...})`. Add one test:

```ts
  it("an OAuth request sends the server secret to both token lookups", async () => {
    await setCaller("oauth");
    const { fetchAction, fetchMutation, fetchQuery } = await import("convex/nextjs");
    vi.mocked(fetchAction).mockResolvedValue(tools[0].result as never);
    const { POST } = await import("./route");
    await POST(toolCall("oauth", tools[0].name, tools[0].args));
    const validate = vi.mocked(fetchMutation).mock.calls.find(([ref]) => ref === "oauth.validateAccessToken");
    const data = vi.mocked(fetchQuery).mock.calls.find(([ref]) => ref === "oauthContext.dataForToken");
    expect(validate?.[1]).toMatchObject({ serverSecret: "test-oauth-consent-secret-at-least-32-bytes" });
    expect(data?.[1]).toMatchObject({ serverSecret: "test-oauth-consent-secret-at-least-32-bytes" });
  });
```

**Verify**: `cd hypher-web && npx vitest run src/app/api/mcp/route.dispatch.test.ts`
→ the new test and the six OAuth dispatch cases fail (no `serverSecret` yet).

2. In `src/app/api/mcp/route.ts`:

   - Add `oauthConsentServerSecret` to the import from `@/lib/oauthBridge`.
   - Add a small helper near `getMcpContextForTokenHash`:

     ```ts
     /**
      * The secret that proves a Convex call comes from this server. Convex refuses a token hash without it.
      * Missing configuration is logged once per request and reads as "not signed in", never as a crash.
      */
     function oauthServerSecret(): string {
       const secret = oauthConsentServerSecret();
       if (!secret) console.error("[api/mcp] HYPHER_OAUTH_CONSENT_SECRET missing: OAuth callers cannot be verified");
       return secret ?? "";
     }
     ```

   - In `getMcpContextForTokenHash`, read it once
     (`const serverSecret = oauthServerSecret();`) and add `serverSecret,` to
     the arguments of both `validateAccessToken` and `dataForToken`.
   - Change the type to
     `type OAuthActionAuth = { tokenHash: string; resource: string; scope: string; now: number; serverSecret: string };`
     and add `serverSecret: oauthServerSecret(),` to the object built in
     `callAuthed`'s `"oauth"` case.

   The secret's value must never appear in a response, a log line, or an
   error message.

3. For the other three route test files, run them and, only where a test now
   fails because the secret is absent from the environment, set it in that
   file's `beforeEach`/`beforeAll` the same way. Do not change any assertion
   other than adding the forwarded secret where a test compares the complete
   argument object with `toEqual`.

**Verify**:
- `cd hypher-web && npx vitest run src/app/api/mcp` → all pass.
- `grep -n "serverSecret" hypher-web/src/app/api/mcp/route.ts` → the helper,
  the type, one read in `getMcpContextForTokenHash`, its two uses, and the
  one use in `callAuthed`.
- `npm run test:web` → exit 0.
- `npm run typecheck:web` → exit 0.

Commit (the route).

## Test plan

- New: `convex/lib/oauthServerSecret.test.ts` (3); in
  `authenticatedAction.test.ts`, three tests for the helper and one covering
  all six actions; in `oauthContext.test.ts`, one for each lookup; in
  `route.dispatch.test.ts`, one for the lookups plus the extended OAuth
  dispatch assertion.
- Existing tests change only by gaining the secret in fixtures and setup.
  The test asserting the internal query's exact arguments
  (`{ tokenHash, resource, scope, now }`) is not edited and must pass.

## Done criteria

- [ ] `npm run test:web` exits 0, with more passing tests than the Step 1 count and none removed
- [ ] `npm run typecheck:web` exits 0
- [ ] `grep -rn "tokenHash: v.string()" hypher-web/convex --include=*.ts | grep -v "test.ts" | grep -v "schema.ts"` → every match is in a function whose `args` also has `serverSecret: v.string()`, except `userIdForAccessToken` (internal)
- [ ] `git diff d6d4090..HEAD --stat -- hypher-web/convex/_generated packages extensions` prints nothing
- [ ] `git diff d6d4090..HEAD -- hypher-web/convex/lib/authenticatedAction.ts | grep "^-" | grep -c "UNAUTHORIZED = \|RATE_LIMITED = "` → `0`
- [ ] Only the in-scope files are modified
- [ ] `plans/README.md` status row updated

## STOP conditions

- A caller of `validateAccessToken`, `dataForToken`, or any
  `...FromOAuthRequest` action exists outside `src/app/api/mcp/route.ts`
  (search `hypher-web/src`, `packages`, `extensions`, `script`).
- An existing test fails for a reason other than the secret being absent
  from its setup or from a complete-argument comparison.
- Making `route.ledger.test.ts` pass seems to need a change to the fake
  database or world helpers under `hypher-web/shared/` or `hypher-web/convex/`
  beyond setting the environment variable.
- Typecheck fails in a file you did not edit.
- You find the secret's value, or any token, in a tracked file. Report the
  file, line, and credential type only; never copy the value.

## Maintenance notes

- **Deploy gap.** The production build pushes the Convex functions and only
  then makes the new web deployment live
  (`packages/hypher-cli/RELEASING.md`, "Each release"). For the seconds in
  between, the old web code calls the new functions without the secret, and
  every MCP request made with an OAuth sign-in in that window is answered as
  not signed in. API-key callers (the CLI's hooks) are not affected. If no
  gap is acceptable, ship it in two merges: first the route sending the
  secret with `serverSecret: v.optional(v.string())` accepted and unchecked,
  then the check.
- **If the secret is ever rotated**, change it in Vercel and Convex together,
  or OAuth MCP callers, consent, and the code exchange all fail.
- **Still open:** `HYPHER_CLI_DEVICE_SECRET` falls back to this same secret
  (`convex/cliDevice.ts`, `src/lib/cliRoutes.ts`), so one leaked value unlocks
  the device flow too; and secrets are compared with `!==`. Both are recorded
  in `plans/README.md` as low-priority.
- **A new `...FromOAuthRequest` action** must declare `serverSecret` in its
  `args` and pass all of `args` to `runAsOAuthUser`. The test
  "every OAuth action refuses a caller without the server secret" covers the
  ones in its table; add new actions to that table.
- **Reviewer focus:** the secret check is the first statement in
  `runAsOAuthUser` and in both lookups; it is never forwarded to an internal
  function or logged; a refusal is indistinguishable from an unknown token.
