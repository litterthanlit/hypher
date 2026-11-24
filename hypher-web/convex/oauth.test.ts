import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  denyPendingConsent,
  exchangeAuthorizationCode,
  validatePendingOAuthConsentForCodeIssue,
} from "./oauth";

const pendingConsent = {
  userId: "user-1",
  clientId: "https://chatgpt.com/oauth/client.json",
  redirectUri: "https://chatgpt.com/connector/oauth/callback",
  csrfTokenHash: "csrf-hash",
  expiresAt: 2_000,
};

describe("HYP-SEC-003 OAuth consent enforcement", () => {
  it("rejects direct authorization code creation without the server consent secret", () => {
    expect(
      validatePendingOAuthConsentForCodeIssue({
        consent: pendingConsent,
        userId: "user-1",
        csrfTokenHash: "csrf-hash",
        now: 1_000,
        serverSecret: undefined,
        expectedServerSecret: "server-secret",
      })
    ).toEqual({ ok: false, reason: "server_secret" });
  });

  it("requires a matching pending consent transaction before issuing a code", () => {
    expect(
      validatePendingOAuthConsentForCodeIssue({
        consent: null,
        userId: "user-1",
        csrfTokenHash: "csrf-hash",
        now: 1_000,
        serverSecret: "server-secret",
        expectedServerSecret: "server-secret",
      })
    ).toEqual({ ok: false, reason: "not_found" });

    expect(
      validatePendingOAuthConsentForCodeIssue({
        consent: pendingConsent,
        userId: "user-1",
        csrfTokenHash: "csrf-hash",
        now: 1_000,
        serverSecret: "server-secret",
        expectedServerSecret: "server-secret",
      })
    ).toEqual({ ok: true });
  });
});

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

  it("marks consent consumed and returns registered redirectUri + state on denyPendingConsent", async () => {
    const patches: Array<[string, Record<string, unknown>]> = [];
    const denyHandler = (denyPendingConsent as unknown as { _handler: TestHandler })._handler;
    const ctx = {
      auth: { getUserIdentity: async () => ({ subject: "user-1" }) },
      db: {
        get: async () => ({
          ...pendingConsent,
          state: "st-99",
        }),
        patch: async (id: string, data: Record<string, unknown>) => {
          patches.push([id, data]);
        },
        query: () => ({ withIndex: () => ({ first: async () => null, unique: async () => null }) }),
      },
    };

    const res = await denyHandler(ctx, {
      consentId: "consent-1",
      csrfTokenHash: "csrf-hash",
      now: 1_500,
      serverSecret: "server-secret",
    });

    expect(res).toEqual({
      redirectUri: "https://chatgpt.com/connector/oauth/callback",
      state: "st-99",
    });
    expect(patches).toEqual([["consent-1", { codeIssuedAt: 1_500 }]]);
  });
});
