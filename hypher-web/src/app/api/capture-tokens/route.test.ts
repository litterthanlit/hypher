import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const fetchAction = vi.fn();
const fetchMutation = vi.fn();
const requireBetaAccess = vi.fn();

vi.mock("convex/nextjs", () => ({
  fetchAction,
  fetchMutation,
}));

vi.mock("../../../../convex/_generated/api", () => ({
  api: {
    captureTokens: {
      mintWithApiKey: "mintWithApiKey",
      mintForUser: "mintForUser",
    },
  },
}));

vi.mock("@/lib/serverAuth", () => ({
  authErrorJson: () => new Response(JSON.stringify({ error: "unauth" }), { status: 401 }),
  requireBetaAccess,
}));

describe("/api/capture-tokens CSRF and CORS hardening", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    requireBetaAccess.mockResolvedValue({ userId: "user_1", convexToken: "convex-token" });
    fetchMutation.mockResolvedValue({
      token: "hct_0123456789abcdef0123456789abcdef_" + "a".repeat(64),
      tokenId: "0123456789abcdef0123456789abcdef",
      tokenType: "Bearer",
      expiresAt: 1_900_000_000_000,
      scopes: ["capture:create"],
      projectId: null,
      allowedOrigin: "https://hypher.app",
    });
    fetchAction.mockResolvedValue({
      ok: true,
      status: 200,
      token: "hct_0123456789abcdef0123456789abcdef_" + "b".repeat(64),
      tokenId: "0123456789abcdef0123456789abcdef",
      tokenType: "Bearer",
      expiresAt: 1_900_000_000_000,
      scopes: ["capture:create"],
      projectId: null,
      allowedOrigin: "https://partner.example",
    });
  });

  it("never advertises Access-Control-Allow-Credentials: true to external preflight origins", async () => {
    const { OPTIONS } = await import("./route");
    const res = await OPTIONS(
      new NextRequest("https://hypher.app/api/capture-tokens", {
        method: "OPTIONS",
        headers: { origin: "https://evil.example" },
      })
    );

    expect(res.headers.get("access-control-allow-credentials")).toBeNull();
  });

  it("refuses cross-origin session-cookie minting before calling requireBetaAccess or mintForUser", async () => {
    const { POST } = await import("./route");
    const res = await POST(
      new NextRequest("https://hypher.app/api/capture-tokens", {
        method: "POST",
        headers: {
          origin: "https://evil.example",
          "sec-fetch-site": "cross-site",
          "content-type": "application/json",
        },
        body: JSON.stringify({ scopes: ["capture:create", "projects:list"] }),
      })
    );

    expect(res.status).toBe(403);
    expect(requireBetaAccess).not.toHaveBeenCalled();
    expect(fetchMutation).not.toHaveBeenCalled();
  });

  it("allows same-origin session-cookie minting", async () => {
    const { POST } = await import("./route");
    const res = await POST(
      new NextRequest("https://hypher.app/api/capture-tokens", {
        method: "POST",
        headers: {
          origin: "https://hypher.app",
          "sec-fetch-site": "same-origin",
          "content-type": "application/json",
        },
        body: JSON.stringify({ scopes: ["capture:create"] }),
      })
    );

    expect(res.status).toBe(200);
    expect(fetchMutation).toHaveBeenCalledTimes(1);
  });

  it("allows cross-origin bearer API-key minting without credentialed CORS", async () => {
    const { POST } = await import("./route");
    const res = await POST(
      new NextRequest("https://hypher.app/api/capture-tokens", {
        method: "POST",
        headers: {
          origin: "https://partner.example",
          "sec-fetch-site": "cross-site",
          authorization: `Bearer hyp_${"a1b2c3d4".repeat(4)}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ scopes: ["capture:create"], allowedOrigin: "https://partner.example" }),
      })
    );

    expect(res.status).toBe(200);
    expect(fetchAction).toHaveBeenCalledTimes(1);
    expect(res.headers.get("access-control-allow-origin")).toBe("https://partner.example");
    expect(res.headers.get("access-control-allow-credentials")).toBeNull();
  });
});
