import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../../../../../convex/_generated/api";
import { getFunctionName } from "convex/server";

const fetchAction = vi.hoisted(() => vi.fn());
vi.mock("convex/nextjs", () => ({ fetchAction }));

import { GET } from "./route";

const ask = (query: string, authorization = "Bearer hyp_validtestkey1234567890") =>
  GET(new NextRequest(`https://www.hypher.app/api/cli/checkpoints?${query}`, { headers: { authorization } }));

beforeEach(() => {
  fetchAction.mockReset().mockResolvedValue({ ok: true, status: 200, others: [] });
});

describe("GET /api/cli/checkpoints", () => {
  it("answers who else is at work only when the caller names its agent", async () => {
    const response = await ask("repository=a/b&branch=main&agent=codex");
    expect(await response.json()).toEqual({ ok: true, others: [] });
    expect(getFunctionName(fetchAction.mock.calls[0][0])).toBe(getFunctionName(api.handoffCheckpoints.agentsNowFromApiRequest));
    expect(fetchAction.mock.calls[0][1]).toMatchObject({ repository: "a/b", branch: "main", agent: "codex" });

    await ask("repository=a/b&branch=main");
    expect(getFunctionName(fetchAction.mock.calls[1][0])).toBe(getFunctionName(api.handoffCheckpoints.latestFromApiRequest));
  });

  it("asks nothing without a key", async () => {
    expect((await ask("repository=a/b&branch=main&agent=codex", "")).status).toBe(401);
    expect(fetchAction).not.toHaveBeenCalled();
  });
});
