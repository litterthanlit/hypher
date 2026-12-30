import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const fetchAction = vi.fn();
const fetchMutation = vi.fn();
const ratelimitUser = vi.fn();

vi.mock("convex/nextjs", () => ({ fetchAction, fetchMutation }));
vi.mock("../../../../../convex/_generated/api", () => ({ api: { cliDevice: { start: "start" }, mcpApiKey: { recheckKey: "recheck" } } }));
vi.mock("@/lib/rateLimit", () => ({ ratelimitUser }));

function startRequest(body: unknown, headers: Record<string, string> = {}) {
  return new NextRequest("https://hypher.app/api/cli/device", {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.7", ...headers },
    body: JSON.stringify(body),
  });
}

describe("POST /api/cli/device", () => {
  beforeEach(() => {
    vi.resetModules();
    fetchAction.mockReset();
    fetchMutation.mockReset();
    ratelimitUser.mockReset();
    process.env.HYPHER_CLI_DEVICE_SECRET = "secret";
  });

  it("returns a user code and a device code, and stores only the device code's hash", async () => {
    ratelimitUser.mockResolvedValue(true);
    fetchMutation.mockResolvedValue({ ok: true, expiresIn: 600, interval: 5 });
    const { POST } = await import("./route");
    const response = await POST(startRequest({ machineName: "studio-mbp", repository: "acme/checkout" }));
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.userCode).toMatch(/^[A-Z0-9]{3}-[A-Z0-9]{3}$/);
    expect(body.deviceCode).toMatch(/^hdc_[0-9a-f]{64}$/);
    expect(body.verificationUriComplete).toBe(`https://hypher.app/connect?code=${body.userCode}`);
    const sent = fetchMutation.mock.calls[0][1];
    expect(sent.deviceCodeHash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(sent)).not.toContain(body.deviceCode);
    expect(sent.requestIp).toBe("203.0.113.7");
    expect(ratelimitUser).toHaveBeenCalledWith("cli-device:203.0.113.7", "cli-device-start", expect.any(Object));
  });

  it("rate-limits per caller address", async () => {
    ratelimitUser.mockResolvedValue(false);
    const { POST } = await import("./route");
    const response = await POST(startRequest({ machineName: "m" }));
    expect(response.status).toBe(429);
    expect(fetchMutation).not.toHaveBeenCalled();
  });

  it("needs this computer's key to link a repository", async () => {
    ratelimitUser.mockResolvedValue(true);
    const { POST } = await import("./route");
    const response = await POST(startRequest({ purpose: "link", repository: "acme/checkout" }));
    expect(response.status).toBe(401);
  });

  it("rechecks a key it does not know once, so an older key can still link", async () => {
    ratelimitUser.mockResolvedValue(true);
    const link = () => startRequest({ purpose: "link", repository: "acme/checkout" }, { authorization: "Bearer hyp_old" });
    const { POST } = await import("./route");

    fetchMutation.mockResolvedValueOnce({ ok: false, error: "unauthorized" }).mockResolvedValueOnce({ ok: true, expiresIn: 600, interval: 5 });
    fetchAction.mockResolvedValue("ok");
    expect((await POST(link())).status).toBe(200);
    expect(fetchAction.mock.calls).toEqual([["recheck", { key: "hyp_old" }]]);

    fetchMutation.mockReset().mockResolvedValue({ ok: false, error: "unauthorized" });
    fetchAction.mockReset().mockResolvedValue("unknown");
    expect((await POST(link())).status).toBe(401);
    expect(fetchMutation).toHaveBeenCalledTimes(1);

    fetchAction.mockReset().mockResolvedValue("rate-limited");
    expect((await POST(link())).status).toBe(429);
  });
});
