import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const fetchAction = vi.fn();
const fetchMutation = vi.fn();

vi.mock("convex/nextjs", () => ({ fetchAction, fetchMutation }));
vi.mock("../../../../../convex/_generated/api", () => ({ api: { cliDevice: { revokeSelf: "revoke" }, mcpApiKey: { recheckKey: "recheck" } } }));

async function revoke() {
  const { DELETE } = await import("./route");
  return await DELETE(new NextRequest("https://hypher.app/api/cli/key", { method: "DELETE", headers: { authorization: "Bearer hyp_old" } }));
}

describe("DELETE /api/cli/key", () => {
  beforeEach(() => {
    fetchAction.mockReset();
    fetchMutation.mockReset();
    process.env.HYPHER_CLI_DEVICE_SECRET = "secret";
  });

  it("revokes a known key without a recheck", async () => {
    fetchMutation.mockResolvedValue({ ok: true });
    expect((await revoke()).status).toBe(200);
    expect(fetchAction).not.toHaveBeenCalled();
  });

  it("revokes an older key once the recheck knows it", async () => {
    fetchMutation.mockResolvedValueOnce({ ok: false }).mockResolvedValueOnce({ ok: true });
    fetchAction.mockResolvedValue("ok");
    expect((await revoke()).status).toBe(200);
    expect(fetchMutation).toHaveBeenCalledTimes(2);
  });

  it("answers 401 only for a key that was looked up; `hypher uninstall` reads 401 as already revoked", async () => {
    fetchMutation.mockResolvedValue({ ok: false });
    fetchAction.mockResolvedValueOnce("unknown").mockResolvedValueOnce("rate-limited");
    expect((await revoke()).status).toBe(401);
    expect((await revoke()).status).toBe(429);
  });
});
