/**
 * Coordinator cloud doors on `/api/mcp`:
 * - `prepare_handoff` and hosted `resume` surface newer unsealed crash checkpoints and compare
 *   `currentRepo.dirtyFingerprint` (`tree:<hex>`) against recorded evidence trees, while keeping
 *   `structuredContent.ledgerNote` free of duplicate checkpoint lines for installed CLIs.
 * - Hosted `resume`, `acknowledge`, and `seal` work directly against `/api/mcp` without the local
 *   stdio bridge (both in v1 mode and in `Ledger: on` mode), with zero ID fields required.
 * - `search_ledger` forwards `includeRetired: true` end-to-end.
 */
import { NextRequest } from "next/server";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { API_KEY, routeWorld, type RouteWorld } from "../../../../shared/ledgerRouteWorld";
import { proposal, repoAt } from "../../../../shared/ledgerWorld";
import { composeLedgerNote } from "../../../../shared/ledgerNoteLocal";

const holder = vi.hoisted(() => ({ current: null as null | RouteWorld }));

vi.mock("@clerk/nextjs/server", () => ({
  auth: vi.fn(async () => ({ userId: null, getToken: async () => null })),
}));
vi.mock("convex/nextjs", () => ({
  fetchAction: (ref: unknown, args: unknown, options?: unknown) =>
    holder.current!.fetchAction(ref, args, options as never),
  fetchQuery: (ref: unknown, args: unknown) => holder.current!.fetchQuery(ref, args),
  fetchMutation: (ref: unknown) => holder.current!.fetchMutation(ref),
}));
vi.mock("../../../../convex/lib/rateLimit", () => ({ ratelimitConvex: vi.fn(async () => true) }));

beforeAll(async () => {
  await import("./route");
}, 60_000);

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

const TREE_A = "a".repeat(40);
const TREE_B = "b".repeat(40);

async function mcp(tool: string, args: Record<string, unknown>) {
  const { POST } = await import("./route");
  const response = await POST(
    new NextRequest("https://www.hypher.app/api/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${API_KEY}`,
        "user-agent": "claude-web/1.0",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: tool, arguments: args },
      }),
    })
  );
  const body = (await response.json()) as {
    result?: { structuredContent?: Record<string, any>; content?: Array<{ text: string }>; isError?: boolean };
    error?: { code: number; message: string };
  };
  return {
    status: response.status,
    structured: body.result?.structuredContent ?? {},
    text: body.result?.content?.[0]?.text ?? "",
    isError: body.result?.isError ?? false,
    error: body.error,
  };
}

describe("Hosted /api/mcp coordinator cloud doors", () => {
  it("surfaces newer unsealed checkpoints and tree-hash evidence checks on prepare_handoff in both v1 and ledger-on modes without duplicating CLI ledgerNote checkpoints", async () => {
    const r = await routeWorld();
    holder.current = r;
    const savedAt = Date.now() - 120_000;
    const first = proposal({
      constraints: ["Never upload code"],
      evidence: [{ command: "npm test", exitCode: 0, tree: TREE_A, capturedBy: "agent", capturedAt: savedAt - 1000 }],
    });
    expect(await r.w.save(first, { source: "codex", base: 0, key: "k-1", now: savedAt })).toMatchObject({
      ok: true,
      revision: 1,
    });

    const checkpointRow = {
      userId: "u1",
      projectId: r.w.projectId,
      repository: "litterthanlit/hypher",
      branch: "main",
      commit: "abc123",
      treeHash: TREE_B,
      dirty: true,
      changedFiles: ["src/cart.ts", "src/tax.ts"],
      source: "claude-code",
      event: "Stop",
      capturedAt: savedAt + 60_000,
      receivedAt: savedAt + 60_100,
      evidence: [
        { command: "npm run lint", exitCode: 1, tree: TREE_B, capturedBy: "hook" as const, capturedAt: savedAt + 59_000 },
      ],
    };
    await r.w.fake.seed("handoffCheckpoints", checkpointRow);

    // 1. v1 mode: prepare_handoff with matching tree hash
    const v1SameTree = await mcp("prepare_handoff", {
      destination: "claude-code",
      currentRepo: { ...repoAt("main"), dirty: true, dirtyFingerprint: `tree:${TREE_A}` },
    });
    expect(v1SameTree.error).toBeUndefined();
    expect(v1SameTree.text).toContain("Last checkpoint:");
    expect(v1SameTree.text).toContain("src/cart.ts, src/tax.ts");
    expect(v1SameTree.text).toContain("`npm run lint` exit 1 (captured by a hook)");
    expect(v1SameTree.text).toContain("same tree as now");

    // 2. Switch to shadow -> drain -> on, then check prepare_handoff with changed tree hash
    await r.w.setMode("shadow");
    expect(
      await r.w.save({ ...first, nextAction: "Verify tax rounding" }, { source: "codex", base: 1, key: "k-2", now: savedAt + 10_000 })
    ).toMatchObject({ ok: true, revision: 2 });
    await r.w.drain();
    expect((await r.w.setMode("on")).ok).toBe(true);

    const ledgerChangedTree = await mcp("prepare_handoff", {
      destination: "claude-code",
      currentRepo: { ...repoAt("main"), dirty: true, dirtyFingerprint: `tree:${TREE_B}` },
    });
    expect(ledgerChangedTree.error).toBeUndefined();
    expect(ledgerChangedTree.text).toContain("Ledger: on for this project.");
    expect(ledgerChangedTree.text).toContain("Last checkpoint:");
    expect(ledgerChangedTree.text).toContain("src/cart.ts, src/tax.ts");
    expect(ledgerChangedTree.text).toContain("the tree changed since; run it again before relying on it");
    // Installed CLI compatibility: raw structuredContent.ledgerNote has no Last checkpoint line, so composeLedgerNote adds exactly one.
    expect(String(ledgerChangedTree.structured.ledgerNote)).not.toContain("Last checkpoint:");
    const adapted = composeLedgerNote({
      serverNote: String(ledgerChangedTree.structured.ledgerNote),
      checkpoint: checkpointRow,
      now: Date.now(),
    });
    expect(adapted.split("\n").filter((line) => line.startsWith("Last checkpoint:")).length).toBe(1);
  });

  it("supports hosted resume, acknowledge, and seal without local stdio bridge in both v1 and Ledger: on modes", async () => {
    const r = await routeWorld();
    holder.current = r;

    // First save via hosted seal on a cold v1 project (no IDs needed)
    const firstSeal = await mcp("seal", {
      source: "claude-code",
      currentRepo: { ...repoAt("main"), dirty: true, dirtyFingerprint: `tree:${TREE_A}` },
      goal: "Ship multi-agent coordinator cloud doors",
      decisions: [{ decision: "Keep Guest Checkout", why: "Faster onboarding" }],
      constraints: ["Never upload code"],
      nextAction: "Add payment tests",
      evidence: [{ command: "npm test", exitCode: 0 }],
    });
    expect(firstSeal.error).toBeUndefined();
    expect(firstSeal.isError).toBe(false);
    expect(firstSeal.text).toMatch(/Saved handoff revision 1/);

    // Hosted resume + acknowledge without receiptId/projectId
    const resumedV1 = await mcp("resume", {
      destination: "cursor",
      currentRepo: { ...repoAt("main"), dirty: true, dirtyFingerprint: `tree:${TREE_A}` },
    });
    expect(resumedV1.error).toBeUndefined();
    expect(resumedV1.text).toContain("<hypher-memory>");
    expect(resumedV1.text).toContain("Keep Guest Checkout");
    expect(resumedV1.text).toContain("same tree as now");

    const ackedV1 = await mcp("acknowledge", {
      destination: "cursor",
      currentRepo: repoAt("main"),
    });
    expect(ackedV1.error).toBeUndefined();
    expect(ackedV1.isError).toBe(false);
    expect(ackedV1.text).toMatch(/Acknowledged handoff revision 1/);

    // Switch project to Ledger: on and test hosted seal with decision replacement + search_ledger(includeRetired)
    await r.w.setMode("shadow");
    expect(
      await mcp("seal", {
        source: "cursor",
        currentRepo: repoAt("main"),
        decisions: [{ decision: "Require OAuth PKCE", why: "Security review" }],
        nextAction: "Test cloud threads",
      })
    ).toMatchObject({ isError: false });
    await r.w.drain();
    expect((await r.w.setMode("on")).ok).toBe(true);

    const resumedLedger = await mcp("resume", {
      destination: "claude-code",
      currentRepo: repoAt("main"),
    });
    expect(resumedLedger.text).toContain("Ledger: on for this project.");

    const ledgerSeal = await mcp("seal", {
      source: "claude-code",
      currentRepo: { ...repoAt("main"), dirty: true, dirtyFingerprint: `tree:${TREE_B}` },
      decisions: [{ decision: "Support Guest and OAuth Checkout", why: "Enterprise pilot", replaces: "Keep Guest Checkout" }],
      completed: ["OAuth callback allowlist"],
      nextAction: "Run baton rehearsal",
    });
    expect(ledgerSeal.error).toBeUndefined();
    expect(ledgerSeal.isError).toBe(false);
    expect(ledgerSeal.text).toMatch(/revision 3/i);

    // Retired decision ("Keep Guest Checkout") is hidden by default in search_ledger and returned with includeRetired: true
    const activeSearch = await mcp("search_ledger", { query: "Keep Guest Checkout" });
    expect(activeSearch.structured.matches).toEqual([]);
    const retiredSearch = await mcp("search_ledger", { query: "Keep Guest Checkout", includeRetired: true });
    expect(retiredSearch.structured.matches).toHaveLength(1);
    expect(retiredSearch.structured.matches[0]).toMatchObject({
      text: "Keep Guest Checkout",
      status: "retired",
    });
  });
});
