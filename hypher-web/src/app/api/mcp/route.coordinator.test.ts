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
        expectedBaseRevision: 1,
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
      expectedBaseRevision: 2,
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

  it("preserves concurrent saves on hosted seal (rebased in ledger mode, stale-revision in v1, idempotent retry)", async () => {
    const r = await routeWorld();
    holder.current = r;

    // Cold v1 save (expectedBaseRevision defaults to 0 on brand-new project)
    const rev1 = await mcp("seal", {
      source: "claude-code",
      currentRepo: repoAt("main"),
      goal: "Ship checkout",
      decisions: [{ decision: "Keep Stripe webhooks idempotent", why: "Prevents double charges" }],
      nextAction: "Add tests",
    });
    expect(rev1.isError).toBe(false);
    expect(rev1.structured.revision).toBe(1);

    // Omitting expectedBaseRevision when a handoff already exists must fail closed (never silently overwrite head)
    const missingBase = await mcp("seal", {
      source: "codex",
      currentRepo: repoAt("main"),
      nextAction: "Silent overwrite attempt",
    });
    expect(missingBase.isError).toBe(true);
    expect(missingBase.structured.code).toBe("missing-base-revision");

    // Two concurrent v1 sessions resume at revision 1
    const v1A = await mcp("seal", {
      source: "claude-code",
      currentRepo: repoAt("main"),
      expectedBaseRevision: 1,
      nextAction: "Finish Stripe webhook",
    });
    expect(v1A.isError).toBe(false);
    expect(v1A.structured.revision).toBe(2);

    // Identical retry of v1A returns revision 2 (no duplicate revision 3)
    const v1ARetry = await mcp("seal", {
      source: "claude-code",
      currentRepo: repoAt("main"),
      expectedBaseRevision: 1,
      nextAction: "Finish Stripe webhook",
    });
    expect(v1ARetry.isError).toBe(false);
    expect(v1ARetry.structured.revision).toBe(2);

    // Stale concurrent v1B (still at expectedBaseRevision: 1, different body) is rejected, never overwrites
    const v1B = await mcp("seal", {
      source: "codex",
      currentRepo: repoAt("main"),
      expectedBaseRevision: 1,
      nextAction: "Refactor cart totals",
    });
    expect(v1B.isError).toBe(true);
    expect(v1B.structured.code).toBe("stale-revision");

    // Switch to Ledger: on (requires at least one drained shadow save) and test two concurrent sessions resuming at revision 3 on main
    await r.w.setMode("shadow");
    const shadowSave = await mcp("seal", {
      source: "claude-code",
      currentRepo: repoAt("main"),
      expectedBaseRevision: 2,
      nextAction: "Verify shadow backfill",
    });
    expect(shadowSave.isError).toBe(false);
    await r.w.drain();
    expect((await r.w.setMode("on")).ok).toBe(true);

    const ledgerA = await mcp("seal", {
      source: "claude-code",
      currentRepo: repoAt("main"),
      expectedBaseRevision: 3,
      nextAction: "Add refund tests",
    });
    expect(ledgerA.isError).toBe(false);

    // Concurrent session B also resumed at revision 3 and writes a different next action -> rebased, both survive
    const ledgerB = await mcp("seal", {
      source: "codex",
      currentRepo: repoAt("main"),
      expectedBaseRevision: 3,
      nextAction: "Audit rate limits",
    });
    expect(ledgerB.isError).toBe(false);

    const afterBoth = await mcp("resume", { destination: "cursor", currentRepo: repoAt("main") });
    expect(afterBoth.text).toContain("Add refund tests");
    expect(afterBoth.text).toContain("Audit rate limits");
  });

  it("binds hosted acknowledge to the caller's exact receiptId or (destination, branch) and never acknowledges another session's receipt", async () => {
    const r = await routeWorld();
    holder.current = r;
    expect(await r.w.save(proposal({ nextAction: "Next step" }), { source: "codex", base: 0, key: "k-ack-1" })).toMatchObject({ ok: true, revision: 1 });

    // Cursor resumes on main
    const cursorResume = await mcp("resume", { destination: "cursor", currentRepo: repoAt("main") });
    expect(cursorResume.isError).toBe(false);
    const cursorReceiptId = String(cursorResume.structured.receiptId);

    // Codex never resumed -> acknowledging for codex must return no-receipt and leave Cursor's receipt prepared
    const wrongDest = await mcp("acknowledge", { destination: "codex", currentRepo: repoAt("main") });
    expect(wrongDest.isError).toBe(true);
    expect(wrongDest.structured.code).toBe("no-receipt");

    // Two parallel Claude threads resume on feat/a and feat/b
    const claudeA = await mcp("resume", { destination: "claude-code", currentRepo: repoAt("feat/a") });
    const claudeB = await mcp("resume", { destination: "claude-code", currentRepo: repoAt("feat/b") });
    const claudeAReceiptId = String(claudeA.structured.receiptId);
    const claudeBReceiptId = String(claudeB.structured.receiptId);
    expect(claudeAReceiptId).not.toBe(claudeBReceiptId);

    // Omitting both receiptId and branch when two Claude receipts are unacknowledged is rejected as ambiguous
    const ambiguous = await mcp("acknowledge", { destination: "claude-code", repository: "litterthanlit/hypher" });
    expect(ambiguous.isError).toBe(true);
    expect(ambiguous.structured.code).toBe("ambiguous-receipt");

    // Passing receiptId acknowledges ONLY thread A's exact receipt
    const ackA = await mcp("acknowledge", {
      receiptId: claudeAReceiptId,
      destination: "claude-code",
      currentRepo: repoAt("feat/a"),
    });
    expect(ackA.isError).toBe(false);
    expect(ackA.structured.receiptId).toBe(claudeAReceiptId);

    // Passing branch acknowledges thread B's receipt without touching Cursor's receipt
    const ackB = await mcp("acknowledge", {
      destination: "claude-code",
      currentRepo: repoAt("feat/b"),
    });
    expect(ackB.isError).toBe(false);
    expect(ackB.structured.receiptId).toBe(claudeBReceiptId);

    // Cursor's receipt is still unacknowledged until Cursor acknowledges it
    const ackCursor = await mcp("acknowledge", {
      receiptId: cursorReceiptId,
      destination: "cursor",
      currentRepo: repoAt("main"),
    });
    expect(ackCursor.isError).toBe(false);
    expect(ackCursor.structured.code).toBe("acknowledged");
    expect(ackCursor.structured.receiptId).toBe(cursorReceiptId);
  });

  it("accepts test evidence on a clean hosted checkout without dirtyFingerprint and verifies same-tree on resume", async () => {
    const r = await routeWorld();
    holder.current = r;
    const cleanCommit = "c".repeat(40);
    const cleanRepo = { repository: "litterthanlit/hypher", branch: "main", commit: cleanCommit, dirty: false };

    const sealed = await mcp("seal", {
      source: "claude-code",
      currentRepo: cleanRepo,
      goal: "Verify clean checkout evidence",
      decisions: [{ decision: "Run unit tests on clean tree", why: "Baseline check" }],
      nextAction: "Open PR",
      evidence: [{ command: "npm test", exitCode: 0 }],
    });
    expect(sealed.isError).toBe(false);
    expect(sealed.structured.revision).toBe(1);

    const resumed = await mcp("resume", { destination: "codex", currentRepo: cleanRepo });
    expect(resumed.isError).toBe(false);
    expect(resumed.text).toContain("`npm test` exit 0");
    expect(resumed.text).toContain("same tree as now");
  });

  it("surfaces an unsealed crash checkpoint on hosted resume even when the first session crashed before its first seal", async () => {
    const r = await routeWorld();
    holder.current = r;
    const now = Date.now();
    await r.w.fake.seed("handoffCheckpoints", {
      userId: "u1",
      projectId: r.w.projectId,
      repository: "litterthanlit/hypher",
      branch: "feat/first-crash",
      commit: "d".repeat(40),
      treeHash: TREE_B,
      dirty: true,
      changedFiles: ["src/billing.ts"],
      source: "claude-code",
      event: "PostToolUseFailure",
      capturedAt: now - 30_000,
      receivedAt: now - 29_000,
      evidence: [
        { command: "npm test", exitCode: 1, tree: TREE_B, capturedBy: "hook" as const, capturedAt: now - 31_000 },
      ],
    });

    const resumed = await mcp("resume", {
      destination: "codex",
      currentRepo: { repository: "litterthanlit/hypher", branch: "feat/first-crash", commit: "d".repeat(40), dirty: true, dirtyFingerprint: `tree:${TREE_B}` },
    });
    expect(resumed.structured.checkpoint).toBeDefined();
    expect(resumed.structured.checkpoint.changedFiles).toEqual(["src/billing.ts"]);
    expect(resumed.text).toContain("Last checkpoint:");
    expect(resumed.text).toContain("src/billing.ts");
    expect(resumed.text).toContain("`npm test` exit 1");
  });
});
