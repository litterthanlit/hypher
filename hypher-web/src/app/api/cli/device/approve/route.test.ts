import { NextRequest } from "next/server";
import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const fetchMutation = vi.fn();
const ratelimitUser = vi.fn();
const requireBetaAccess = vi.fn();

vi.mock("convex/nextjs", () => ({ fetchMutation }));
vi.mock("../../../../../../convex/_generated/api", () => ({ api: { cliDevice: { approve: "approve", deny: "deny" } } }));
vi.mock("@/lib/rateLimit", () => ({ ratelimitUser }));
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

/** The Approve button's form POST, with the headers a browser would send. */
function approveRequest(headers: Record<string, string>) {
  return new NextRequest("https://www.hypher.app/api/cli/device/approve", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", ...headers },
    body: new URLSearchParams({ code: "ABC-DEF", action: "approve" }).toString(),
  });
}

describe("POST /api/cli/device/approve", () => {
  beforeEach(() => {
    vi.resetModules();
    fetchMutation.mockReset().mockResolvedValue({ ok: true });
    ratelimitUser.mockReset().mockResolvedValue(true);
    requireBetaAccess.mockReset().mockResolvedValue({ userId: "user_1", convexToken: "convex-token" });
  });

  it("approves the page's own POST even when the browser sends Origin: null", async () => {
    // What a browser sent from /connect under Referrer-Policy: no-referrer.
    const { POST } = await import("./route");
    const response = await POST(approveRequest({ origin: "null", "sec-fetch-site": "same-origin" }));
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("https://www.hypher.app/connect?code=ABC-DEF&done=approved");
    expect(fetchMutation).toHaveBeenCalledWith("approve", expect.objectContaining({ userCode: "ABC-DEF" }), { token: "convex-token" });
  });

  it("approves a same-origin POST from a browser that sends Origin only", async () => {
    const { POST } = await import("./route");
    const response = await POST(approveRequest({ origin: "https://www.hypher.app" }));
    expect(response.status).toBe(303);
    expect(fetchMutation).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["another site", { origin: "https://evil.example", "sec-fetch-site": "cross-site" }],
    ["a sibling subdomain", { origin: "https://hypher.app", "sec-fetch-site": "same-site" }],
    ["another site, Origin only", { origin: "https://evil.example" }],
    ["a null Origin without Sec-Fetch-Site", { origin: "null" }],
  ])("refuses a POST from %s before reading the session", async (_label, headers) => {
    const { POST } = await import("./route");
    const response = await POST(approveRequest(headers));
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "cross-origin" });
    expect(requireBetaAccess).not.toHaveBeenCalled();
    expect(fetchMutation).not.toHaveBeenCalled();
  });

  it("serves /connect with a referrer policy that keeps Origin on its own POST", () => {
    const config = readFileSync(path.join(__dirname, "../../../../../../next.config.ts"), "utf8");
    expect(config).toMatch(/"Referrer-Policy", value: "same-origin"/);
    expect(config).not.toMatch(/value: "no-referrer"/);
  });
});
