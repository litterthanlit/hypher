# Plan 005: `/oauth/authorize` never redirects to an unregistered address, and a link on another site cannot write a capture

> **Executor instructions**: Follow this plan step by step. Run every
> verification command and confirm the expected result before moving to the
> next step. If anything in the "STOP conditions" section occurs, stop and
> report — do not improvise. When done, update the status row for this plan
> in `plans/README.md` — unless a reviewer dispatched you and told you they
> maintain the index.
>
> **Drift check (run first)**: `git diff --stat 7e1ff3a..HEAD -- hypher-web/src/app/oauth/authorize hypher-web/src/app/capture hypher-web/src/lib/oauthBridge.ts hypher-web/src/lib/cliRoutes.ts`
> If any of those files changed since this plan was written, compare the
> "Current state" excerpts against the live code before proceeding; on a
> mismatch, treat it as a STOP condition.

## Status

- **Priority**: P2
- **Effort**: S
- **Risk**: LOW for Part A; MED for Part B (it narrows when a `GET /capture` link writes)
- **Depends on**: none (plans/001-pr-ci-gate.md recommended)
- **Category**: security
- **Planned at**: commit `7e1ff3a`, 2026-11-10

## Why this matters

Two routes on the Hypher origin act on a request before checking where it
came from.

**Part A.** `/oauth/authorize` sends its error answers to whatever
`redirect_uri` is in the query string, including when the client is unknown
or the address is not registered for that client. Anyone can build a
`hypher.app` link that forwards the visitor to a site of their choosing. That
is an open redirect on a sign-in domain, the kind used to make phishing links
look trustworthy, and the OAuth standard (RFC 6749, section 4.1.2.1) says not
to redirect in exactly these cases.

**Part B.** `GET /capture?content=...` saves a note. Browsers attach the
session cookie to a top-level GET navigation, so a link or redirect on any
website can put text of the attacker's choosing into a signed-in builder's
captures. Captures feed the project note that agents read, so this is a way
to plant instructions in front of a coding agent.

## Current state

All paths are under `hypher-web/`.

### Part A (`src/app/oauth/authorize/route.ts`)

`errorRedirect`, lines 55–77:

```ts
function errorRedirect(
  redirectUri: string | null,
  error: string,
  description: string,
  state: string | undefined,
  log: { clientId: string | null; clerkSessionExisted: boolean }
) {
  logOAuthAuthorizeFailure("error_redirect", { ... });
  if (!redirectUri) {
    return NextResponse.json({ error, error_description: description }, { status: 400 });
  }
  const redirect = new URL(redirectUri);
  redirect.searchParams.set("error", error);
  redirect.searchParams.set("error_description", description);
  if (state) redirect.searchParams.set("state", state);
  return NextResponse.redirect(redirect);
}
```

The start of `GET`, lines 79–93:

```ts
export async function GET(req: NextRequest) {
  const baseUrl = baseUrlFromRequest(req.url);
  const requestedClientId = req.nextUrl.searchParams.get("client_id");
  const requestedRedirectUri = req.nextUrl.searchParams.get("redirect_uri");
  const requestedState = req.nextUrl.searchParams.get("state") ?? undefined;
  const validation = validateOAuthAuthorizeParams(req.nextUrl.searchParams, baseUrl);
  if (!validation.ok) {
    return errorRedirect(
      requestedRedirectUri,
      validation.error,
      validation.errorDescription,
      requestedState,
      { clientId: requestedClientId, clerkSessionExisted: false }
    );
  }
```

`validateOAuthAuthorizeParams` (`src/lib/oauthBridge.ts:268-317`) fails for
an unsupported `response_type`, a missing parameter, an unknown client, an
unregistered `redirect_uri`, missing PKCE, a wrong resource, or a wrong
scope. In every one of those cases the raw `requestedRedirectUri` is used.
A value that is not a URL makes `new URL` throw, which is an unhandled 500.

The later `errorRedirect` calls in this file (lines 100, 109, 131, 143) pass
`validation.redirectUri`, which has already been checked. They are correct;
leave them.

The two helpers needed already exist in `src/lib/oauthBridge.ts` and are
used together in `src/app/oauth/token/route.ts:69-75`:

```ts
  const client = getRegisteredOAuthClient(clientId);
  if (!client) {
    return oauthError("unauthorized_client", "OAuth client is not registered with Hypher.", 401);
  }
  if (!isRedirectUriRegistered(client, redirectUri)) {
```

Tests: `src/app/oauth/authorize/route.test.ts`. It builds a valid request
with `grokAuthorizeUrl(resource)` (client `hypher-grok`, redirect
`https://www.cursor.com/agents/mcp/oauth/callback`). The existing test
`"still rejects a non-Hypher resource as invalid_target"` expects a redirect
to that registered address carrying `invalid_target`, and a log entry with
`redirect_uri_host: "www.cursor.com"`. Both must keep passing: a registered
address still receives its error.

### Part B (`src/app/capture/route.ts`)

`parseCaptureInput`, lines 71–81, reads a GET from the query string:

```ts
async function parseCaptureInput(req: Request, url: URL): Promise<Parsed> {
  const method = req.method.toUpperCase();
  if (method === "GET") {
    return normalizeCaptureInput({
      content: url.searchParams.get("content"),
      text: url.searchParams.get("text"),
      q: url.searchParams.get("q"),
      project: url.searchParams.get("project"),
      projectId: url.searchParams.get("projectId"),
      tags: url.searchParams.get("tags"),
    });
  }
```

`handleCapture`, lines 266–283, the start:

```ts
async function handleCapture(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const accept = req.headers.get("accept") ?? "";
  const wantsJson = accept.includes("application/json");

  let session;
  try {
    session = await requireBetaAccess();
  } catch (error) {
    if (error instanceof Error && error.message === "unauth") {
      return redirectSignIn(req);
    }
    return authErrorJson(error);
  }
```

It then inserts the note with `fetchMutation(api.objects.put, ...)` and runs
enrichment. `GET` and `POST` both call `handleCapture` (lines 367–373).

`errorResponse(wantsJson, code, status)` (lines 176–188) returns
`{ success: false, error: code }` as JSON, or the code as plain text.

A GET with nothing to capture already lands on the dump:

```ts
    if (!wantsJson && input.error === "content_required" && req.method.toUpperCase() === "GET") {
      return Response.redirect(new URL("/app", url.origin).toString(), 302);
    }
```

**Who uses GET with content.** Nothing in this repository. The Chrome
extension uses `POST` (`extensions/chrome/lib/capture.ts:116`). A bookmark,
an OS shortcut, or a typed address may exist outside the repository; the
design below keeps those working.

**The signal.** Browsers send `Sec-Fetch-Site` on every request. The
repository already relies on it for the same purpose
(`src/lib/cliRoutes.ts:24-38`, `isSameOriginPost`):

```ts
export function isSameOriginPost(req: NextRequest): boolean {
  const site = req.headers.get("sec-fetch-site");
  if (site) return site === "same-origin";
  const origin = req.headers.get("origin");
  return origin === null || origin === req.nextUrl.origin;
}
```

For a navigation, the values are: `none` (typed address, bookmark, or a link
opened from outside the browser), `same-origin` (Hypher's own page),
`same-site` and `cross-site` (another website).

### Decision taken in Part B (the owner may overrule it)

A GET that carries a query string writes only when `Sec-Fetch-Site` is `none`
or `same-origin`. Any other value, or no header at all, writes nothing: a
browser is sent to `/app`, and a JSON caller gets `403 cross_site`. `POST` is
unchanged.

This closes the case of a link or redirect on another website. It does not
close a link opened from a desktop app (mail, chat), which also arrives as
`none`. Closing that fully means GET never writes and instead opens the dump
with the text filled in for the builder to confirm; that touches the dump UI
and is left as a follow-up (Maintenance notes).

### Conventions to match

- Route tests mock `convex/nextjs` and `@/lib/serverAuth` at the top of the
  file and import the route inside each test after `vi.resetModules()`.
  Exemplar: `src/app/oauth/authorize/route.test.ts`, lines 1–30 and 52–61.
- Comments are plain sentences that give the reason.

## Commands you will need

| Purpose | Command (from the repository root) | Expected on success |
|---|---|---|
| Install | `npm ci --ignore-scripts --no-audit --no-fund` | exit 0 |
| One test file | `cd hypher-web && npx vitest run <path relative to hypher-web>` | all pass |
| All web tests | `npm run test:web` | exit 0 |
| Typecheck | `npm run typecheck:web` | exit 0 |

## Scope

**In scope** (the only files you may modify):

- `hypher-web/src/app/oauth/authorize/route.ts`
- `hypher-web/src/app/oauth/authorize/route.test.ts`
- `hypher-web/src/app/capture/route.ts`
- `hypher-web/src/app/capture/route.test.ts` (create)
- `plans/README.md` (status row only)

**Out of scope** (do NOT touch):

- `src/lib/oauthBridge.ts` — `validateOAuthAuthorizeParams` and the client
  registry stay as they are; the route decides where an error may be sent.
- `src/app/oauth/token/route.ts`, `src/app/oauth/consent/**`.
- The `POST` path of `/capture`, `extensionCorsHeaders`, and the `OPTIONS`
  handler. The Chrome extension depends on them.
- `convex/http.ts` (`/api/capture`, the API-key path) — a different endpoint.
- `src/lib/publicRoutes.ts`, `src/proxy.ts`.
- `src/components/CaptureHome.tsx` or any UI.

## Git workflow

- Branch: `advisor/005-authorize-redirect-and-get-capture`, or the branch your operator named.
- Two commits, one per part. Plain-sentence messages, for example:
  `OAuth authorize sends an error only to a redirect address registered for the client`
- Do NOT push or open a pull request unless the operator instructed it.

## Steps

### Step 1 (Part A): failing tests

In `hypher-web/src/app/oauth/authorize/route.test.ts`, inside the existing
`describe`, add:

```ts
  it("answers 400 and does not redirect when the client is not registered", async () => {
    const url = grokAuthorizeUrl();
    url.searchParams.set("client_id", "not-a-client");
    url.searchParams.set("redirect_uri", "https://attacker.example/landing");
    const { GET } = await import("./route");
    const response = await GET(new NextRequest(url));
    expect(response.status).toBe(400);
    expect(response.headers.get("location")).toBeNull();
    await expect(response.json()).resolves.toMatchObject({ error: "unauthorized_client" });
  });

  it("answers 400 and does not redirect when the address is not registered for the client", async () => {
    const url = grokAuthorizeUrl();
    url.searchParams.set("redirect_uri", "https://attacker.example/landing");
    const { GET } = await import("./route");
    const response = await GET(new NextRequest(url));
    expect(response.status).toBe(400);
    expect(response.headers.get("location")).toBeNull();
    await expect(response.json()).resolves.toMatchObject({ error: "invalid_request" });
  });

  it("does not redirect an unsupported response_type to an unregistered address", async () => {
    const url = grokAuthorizeUrl();
    url.searchParams.set("response_type", "token");
    url.searchParams.set("redirect_uri", "https://attacker.example/landing");
    const { GET } = await import("./route");
    const response = await GET(new NextRequest(url));
    expect(response.status).toBe(400);
    expect(response.headers.get("location")).toBeNull();
  });

  it("answers 400, not 500, when redirect_uri is not a URL", async () => {
    const url = grokAuthorizeUrl();
    url.searchParams.set("redirect_uri", "not a url");
    const { GET } = await import("./route");
    const response = await GET(new NextRequest(url));
    expect(response.status).toBe(400);
  });

  it("still sends an error to a registered address", async () => {
    const url = grokAuthorizeUrl();
    url.searchParams.delete("code_challenge");
    const { GET } = await import("./route");
    const response = await GET(new NextRequest(url));
    const location = new URL(response.headers.get("location") ?? "");
    expect(location.origin + location.pathname).toBe("https://www.cursor.com/agents/mcp/oauth/callback");
    expect(location.searchParams.get("error")).toBe("invalid_request");
    expect(location.searchParams.get("state")).toBe("state-1");
  });
```

**Verify**: `cd hypher-web && npx vitest run src/app/oauth/authorize/route.test.ts`
→ the first four new tests fail (three redirect, one throws); the fifth
passes already.

### Step 2 (Part A): redirect only to a registered address

In `hypher-web/src/app/oauth/authorize/route.ts`:

1. Add `getRegisteredOAuthClient,` and `isRedirectUriRegistered,` to the
   import from `@/lib/oauthBridge` (keep the list alphabetical).
2. Above `export async function GET`, add:

   ```ts
/**
 * The address an error may be sent to: the requested one, when it is
 * registered for a registered client. Otherwise null, and the answer stays on
 * this origin (RFC 6749 section 4.1.2.1), so /oauth/authorize cannot be used
 * to forward a visitor anywhere.
 */
function registeredRedirectUri(clientId: string | null, redirectUri: string | null): string | null {
  if (!clientId || !redirectUri) return null;
  const client = getRegisteredOAuthClient(clientId);
  return client && isRedirectUriRegistered(client, redirectUri) ? redirectUri : null;
}
   ```

3. In the `if (!validation.ok)` block, change the first argument of
   `errorRedirect` from `requestedRedirectUri` to
   `registeredRedirectUri(requestedClientId, requestedRedirectUri)`.

Change no other `errorRedirect` call.

**Verify**:
- `cd hypher-web && npx vitest run src/app/oauth/authorize/route.test.ts` → all pass, including the existing `invalid_target` test.
- `grep -n "requestedRedirectUri" hypher-web/src/app/oauth/authorize/route.ts`
  → two lines: its declaration and the `registeredRedirectUri(...)` call.

Commit.

### Step 3 (Part B): failing tests

Create `hypher-web/src/app/capture/route.test.ts`. This is the target shape;
adjust mock details only if the harness requires it, and keep the assertions.

```ts
import { beforeEach, describe, expect, it, vi } from "vitest";

const fetchAction = vi.fn();
const fetchMutation = vi.fn();
const fetchQuery = vi.fn();
const requireBetaAccess = vi.fn();

vi.mock("convex/nextjs", () => ({ fetchAction, fetchMutation, fetchQuery }));

vi.mock("../../../convex/_generated/api", () => ({
  api: {
    objects: { put: "objects.put", list: "objects.list", getIfOwner: "objects.getIfOwner", touchLastActivity: "objects.touchLastActivity" },
    connections: { list: "connections.list", put: "connections.put" },
    activity: { put: "activity.put" },
    ai: { generateTags: "ai.generateTags" },
  },
}));

vi.mock("@/lib/serverAuth", () => ({
  requireBetaAccess,
  authErrorJson: () => Response.json({ ok: false }, { status: 401 }),
}));

// The embedding model must never load in a unit test.
vi.mock("@/lib/engine", () => ({
  computeSuggestionsForObject: vi.fn(() => []),
  generateEmbedding: vi.fn(async () => null),
  suggestProjectFromData: vi.fn(() => []),
}));

function captureGet(headers: Record<string, string> = {}): Request {
  return new Request("https://www.hypher.app/capture?content=planted%20text", { method: "GET", headers });
}

const putCalls = () => fetchMutation.mock.calls.filter(([ref]) => ref === "objects.put");

describe("GET /capture only writes for a navigation the builder started", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    requireBetaAccess.mockResolvedValue({ userId: "user_1", convexToken: "convex-token" });
    fetchMutation.mockResolvedValue("note_1");
    fetchQuery.mockResolvedValue([]);
    fetchAction.mockResolvedValue([]);
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("writes nothing for a link on another site, and lands on the dump", async () => {
    const { GET } = await import("./route");
    const response = await GET(captureGet({ "sec-fetch-site": "cross-site" }));
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("https://www.hypher.app/app");
    expect(fetchMutation).not.toHaveBeenCalled();
    expect(requireBetaAccess).not.toHaveBeenCalled();
  });

  it("writes nothing for a same-site subdomain or a request that does not say where it came from", async () => {
    const { GET } = await import("./route");
    await GET(captureGet({ "sec-fetch-site": "same-site" }));
    await GET(captureGet());
    expect(fetchMutation).not.toHaveBeenCalled();
  });

  it("answers 403 cross_site to a JSON caller", async () => {
    const { GET } = await import("./route");
    const response = await GET(captureGet({ "sec-fetch-site": "cross-site", accept: "application/json" }));
    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toEqual({ success: false, error: "cross_site" });
    expect(fetchMutation).not.toHaveBeenCalled();
  });

  it("still writes for a typed address or a bookmark", async () => {
    const { GET } = await import("./route");
    await GET(captureGet({ "sec-fetch-site": "none" }));
    expect(putCalls().length).toBeGreaterThan(0);
    expect(putCalls()[0][1]).toMatchObject({ content: "planted text" });
  });

  it("still writes for Hypher's own page", async () => {
    const { GET } = await import("./route");
    await GET(captureGet({ "sec-fetch-site": "same-origin" }));
    expect(putCalls().length).toBeGreaterThan(0);
  });

  it("leaves POST as it was", async () => {
    const { POST } = await import("./route");
    await POST(new Request("https://www.hypher.app/capture", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ content: "from the extension" }),
    }));
    expect(putCalls().length).toBeGreaterThan(0);
  });
});
```

**Verify**: `cd hypher-web && npx vitest run src/app/capture/route.test.ts`
→ the first three tests fail (a note is written); the last three pass. If the
last three do not pass before any route change, fix the mocks until they do:
they prove the harness reaches the insert.

### Step 4 (Part B): gate the GET

In `hypher-web/src/app/capture/route.ts`:

1. Above `handleCapture`, add:

   ```ts
/**
 * Whether a GET may write. A browser sends the session cookie on any
 * top-level GET, so without this a link or redirect on another site could
 * plant a capture, and captures reach the note agents read. Sec-Fetch-Site
 * says where a navigation started: "none" is a typed address, a bookmark, or
 * a link opened from outside the browser; "same-origin" is Hypher's own page.
 * Anything else, or no header, does not write.
 */
function getMayWrite(req: Request): boolean {
  const site = req.headers.get("sec-fetch-site");
  return site === "none" || site === "same-origin";
}
   ```

2. In `handleCapture`, directly after the `const wantsJson = ...` line and
   before `let session;`, add:

   ```ts
  if (req.method.toUpperCase() === "GET" && url.search !== "" && !getMayWrite(req)) {
    if (wantsJson) return errorResponse(true, "cross_site", 403);
    return Response.redirect(new URL("/app", url.origin).toString(), 302);
  }
   ```

A GET with no query string is not affected: it continues to the existing
sign-in and "nothing to capture" handling.

**Verify**:
- `cd hypher-web && npx vitest run src/app/capture/route.test.ts` → all 6 pass.
- `npm run test:web` → exit 0.
- `npm run typecheck:web` → exit 0.
- `npm run test:extension` → exit 0 (the extension's capture tests are unaffected).

Commit.

## Test plan

- `src/app/oauth/authorize/route.test.ts`: five new tests — unknown client,
  unregistered address, unsupported response type, a value that is not a URL,
  and the regression that a registered address still gets its error.
- `src/app/capture/route.test.ts` (new): six tests — three refusals
  (cross-site, same-site or no header, JSON caller), two allowed GETs
  (`none`, `same-origin`), and POST unchanged.
- Full run: `npm run test:web` → exit 0.

## Done criteria

- [ ] `cd hypher-web && npx vitest run src/app/oauth/authorize src/app/capture` → all pass, 11 new tests among them
- [ ] `npm run test:web` exits 0
- [ ] `npm run typecheck:web` exits 0
- [ ] `npm run test:extension` exits 0
- [ ] `git diff 7e1ff3a..HEAD --stat -- hypher-web/src/lib extensions hypher-web/convex` prints nothing
- [ ] Only the in-scope files are modified
- [ ] `plans/README.md` status row updated

## STOP conditions

- The existing test `"still rejects a non-Hypher resource as invalid_target"`
  fails after Step 2. A registered address must still receive its error.
- The three "still writes" tests in Step 3 cannot be made to reach
  `objects.put` by adjusting mocks alone (the route needs something this plan
  did not account for).
- You find a caller inside the repository that sends `GET /capture` with a
  query string from a page on a different origin. Search first:
  `grep -rn "/capture?" --include=*.ts --include=*.tsx --include=*.mjs --include=*.html --include=*.swift --include=*.md . | grep -v node_modules | grep -v "api/capture" | grep -v "^./plans/"`
  → expected: no output.
- A fix seems to need a change to `src/lib/oauthBridge.ts` or to the POST path.

## Maintenance notes

- **Residual risk in Part B.** A link opened from a desktop app arrives as
  `Sec-Fetch-Site: none` and still writes. The complete fix is for GET never
  to write: open the dump with the text filled in and let the builder press
  save. That is a small UI change in `src/components/CaptureHome.tsx` and is
  the owner's call.
- **Sign-in in the middle.** A builder who is signed out and opens a capture
  link is sent to sign in and back. If the return trip passes through a
  sign-in page on another domain, it arrives as `same-site` or `cross-site`
  and the capture is dropped; they land on the dump and can paste again.
- **Related, not fixed here.** `/api/capture-tokens` reflects any origin on
  its session path, and Hypher sets no site-wide framing or referrer headers
  outside `/connect` (`next.config.ts`). Both are in the findings list in
  `plans/README.md`.
- **Reviewer focus.** In Part A, only the first `errorRedirect` call changed.
  In Part B, the gate runs before the session lookup, so a refused request
  costs nothing and reveals nothing about whether the visitor is signed in.
