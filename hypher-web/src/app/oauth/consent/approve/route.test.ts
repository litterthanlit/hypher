import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const fetchMutation = vi.fn();
const requireBetaAccess = vi.fn();

vi.mock("convex/nextjs", () => ({
  fetchMutation,
}));

vi.mock("../../../../../convex/_generated/api", () => ({
  api: {
    oauth: {
      createAuthorizationCode: "createAuthorizationCode",
      denyPendingConsent: "denyPendingConsent",
    },
  },
}));

vi.mock("@/lib/serverAuth", () => ({
  ServerAuthError: class ServerAuthError extends Error {
    status: number;

    constructor(message: string, status: number) {
      super(message);
      this.status = status;
    }
  },
  requireBetaAccess,
}));

function formPost(
  fields: Record<string, string>,
  headers: Record<string, string> = { "sec-fetch-site": "same-origin" }
) {
  const body = new URLSearchParams(fields);
  return new NextRequest("https://hypher.app/oauth/consent/approve", {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      ...headers,
    },
    body: body.toString(),
  });
}

describe("OAuth consent approval route", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    process.env.HYPHER_OAUTH_CONSENT_SECRET = "test-oauth-consent-secret-at-least-32-bytes";
    requireBetaAccess.mockResolvedValue({ convexToken: "convex-token" });
    fetchMutation.mockResolvedValue({
      redirectUri: "https://chatgpt.com/connector/oauth/callback",
      state: "state-1",
    });
  });

  it("refuses GET with 405 so link prefetchers and scanners never consume consent", async () => {
    const { GET } = await import("./route");
    const response = await GET(
      new NextRequest(
        "https://hypher.app/oauth/consent/approve?consent_id=consent-1&csrf_token=csrf-1"
      )
    );

    expect(response.status).toBe(405);
    expect(response.headers.get("allow")).toBe("POST");
    expect(fetchMutation).not.toHaveBeenCalled();
  });

  it("refuses cross-origin POST submissions before touching Convex", async () => {
    const { POST } = await import("./route");
    const response = await POST(
      formPost(
        { consent_id: "consent-1", csrf_token: "csrf-1", decision: "approve" },
        { "sec-fetch-site": "cross-site", origin: "https://evil.example" }
      )
    );

    expect(response.status).toBe(403);
    expect(fetchMutation).not.toHaveBeenCalled();
  });

  it("HYP-SEC-003 issues a code only through a same-origin POST pending consent transaction", async () => {
    const { POST } = await import("./route");
    const response = await POST(
      formPost({ consent_id: "consent-1", csrf_token: "csrf-1", decision: "approve" })
    );

    expect(fetchMutation).toHaveBeenCalledTimes(1);
    expect(fetchMutation.mock.calls[0][0]).toBe("createAuthorizationCode");
    expect(fetchMutation.mock.calls[0][1]).toMatchObject({
      consentId: "consent-1",
      serverSecret: "test-oauth-consent-secret-at-least-32-bytes",
    });
    expect(fetchMutation.mock.calls[0][1].csrfTokenHash).not.toBe("csrf-1");
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toMatch(
      /^https:\/\/chatgpt\.com\/connector\/oauth\/callback\?code=hyc_/
    );
    expect(response.headers.get("location")).toContain("state=state-1");
  });

  it("consumes pending consent and redirects with access_denied when the user clicks Cancel", async () => {
    const { POST } = await import("./route");
    const response = await POST(
      formPost({ consent_id: "consent-1", csrf_token: "csrf-1", decision: "deny" })
    );

    expect(fetchMutation).toHaveBeenCalledTimes(1);
    expect(fetchMutation.mock.calls[0][0]).toBe("denyPendingConsent");
    expect(response.status).toBe(303);
    const location = new URL(response.headers.get("location")!);
    expect(location.origin + location.pathname).toBe("https://chatgpt.com/connector/oauth/callback");
    expect(location.searchParams.get("error")).toBe("access_denied");
    expect(location.searchParams.get("state")).toBe("state-1");
  });
});
