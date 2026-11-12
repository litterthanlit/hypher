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
