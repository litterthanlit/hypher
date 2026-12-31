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
  vi.unstubAllEnvs();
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

  it("offers a conditional approval link on the very first save of a new project, through seal and through post_agent_event", async () => {
    vi.stubEnv("HYPHER_NEW_PROJECT_LEDGER_MODE", "on");
    holder.current = await routeWorld();
    const firstSeal = {
      source: "claude-code",
      currentRepo: { ...repoAt("main"), dirty: true, dirtyFingerprint: `tree:${TREE_A}` },
      goal: "Let students hold a seat",
      decisions: [{ decision: "Hold a seat for 15 minutes", why: "Long enough to pay" }],
      nextAction: "Release it",
    };
    const sealed = await mcp("seal", firstSeal);
    expect(sealed.structured).toMatchObject({ ok: true, revision: 1, awaitingApproval: ["d-1"] });
    expect(sealed.text).toMatch(/Share this link only if the user made the choice in chat or needs to decide\. Approve d-1\? https:\/\/www\.hypher\.app\/approve\/[^/ ]+\/d-1 shows the exact words/);
    const again = await mcp("seal", { ...firstSeal, expectedBaseRevision: 0 });
    expect(again.structured, "the first answer may have been lost").toMatchObject({ ok: true, replay: true, revision: 1, awaitingApproval: ["d-1"] });
    expect(again.text).toContain("Share this link only if the user made the choice in chat or needs to decide. Approve d-1?");

    holder.current = await routeWorld();
    const posted = await mcp("post_agent_event", {
      kind: "handoff",
      source: "codex",
      expectedBaseRevision: 0,
      proposal: proposal({ repo: { ...repoAt("main"), dirty: true, dirtyFingerprint: `tree:${TREE_A}` } }),
    });
    expect(posted.structured).toMatchObject({ ok: true, awaitingApproval: ["d-1"] });
    expect(posted.text).toContain("/d-1 shows the exact words");
    for (const result of [sealed, again, posted]) {
      expect(result.structured.ask[0]).toMatch(/^Share this link only if the user made the choice in chat or needs to decide\./);
      expect(result.text).not.toContain("Ask the user:");
      expect(result.text).toContain("For implementation details you chose, say nothing.");
    }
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
      receiptId: String(resumedV1.structured.receiptId),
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

  it("retires a rule and keeps a branch's rule to that branch, with the ledger off and then on", async () => {
    const r = await routeWorld();
    holder.current = r;
    const RULE = "No production access for this check";
    const side = "codex/invites";
    const seal = (branch: string, expectedBaseRevision: number, args: Record<string, unknown>) =>
      mcp("seal", { source: "codex", currentRepo: repoAt(branch), expectedBaseRevision, ...args });
    const rules = async (branch: string) =>
      (await mcp("resume", { destination: "codex", currentRepo: repoAt(branch) })).text.split("\n").find((line) => line.startsWith("Constraints:"));

    await seal("main", 0, { goal: "Clean up", decisions: [{ decision: "Stripe only", why: "One provider" }], constraints: ["Small cleanups only", "Never upload code"], nextAction: "Tidy" });
    const retired = await seal("main", 1, { nextAction: "Tidy", retireConstraints: [{ constraint: "small cleanups", why: "That job ended" }] });
    expect(retired.isError, retired.text).toBe(false);
    expect(retired.text).toContain('Retired: "Small cleanups only".');
    expect(r.w.fake.rows("agentEvents").at(-1)?.body).toContain("Why: That job ended");
    expect(await rules("main")).toBe("Constraints: Never upload code.");
    // The same save without the retirement is a different save, never taken for a retry of it.
    expect((await seal("main", 1, { nextAction: "Tidy" })).structured.code).toBe("stale-revision");

    await r.w.setMode("shadow");
    await seal(side, 2, { goal: "Fix invites", nextAction: "Test", branchRules: [RULE], constraints: ["Ask before spending"] });
    // Ledger off: main saves its own job, and only the branch the rule is for still reads it.
    await seal("main", 3, { goal: "Compare tools", nextAction: "Build the samples" });
    for (const tool of ["resume", "prepare_handoff"]) {
      const read = async (branch: string) => (await mcp(tool, { destination: "codex", currentRepo: repoAt(branch) })).text;
      expect(await read(side)).toContain(RULE);
      expect(await read("main")).not.toContain(RULE);
      expect(await read("main")).toContain("1 rule for another branch is not shown");
    }
    await r.w.drain();
    expect((await r.w.setMode("on")).ok).toBe(true);
    await seal("main", 4, { nextAction: "Build the samples" });
    expect(await rules(side)).toContain(`Only on branch ${side}: ${RULE}`);
    const onMain = await rules("main");
    expect(onMain).toContain("Ask before spending");
    expect(onMain).not.toContain(RULE);
    expect(onMain).toContain("1 rule for another branch is not shown");

    const onLedger = await seal("main", 5, { nextAction: "Build the samples", retireConstraints: [{ constraint: "ask before", why: "Settled" }] });
    expect(onLedger.isError, onLedger.text).toBe(false);
    expect(await rules("main")).not.toContain("Ask before spending");
  });

  it("preserves concurrent saves and replays retries without duplicates in both v1 (including decision replacement) and Ledger: on (P2, P6)", async () => {
    const r = await routeWorld();
    holder.current = r;

    // Cold v1 save (expectedBaseRevision defaults to 0 on brand-new project)
    const rev1 = await mcp("seal", {
      source: "claude-code",
      currentRepo: repoAt("main"),
      goal: "Ship checkout",
      decisions: [{ decision: "Keep PayPal", why: "Initial checkout" }],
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

    // P6: v1 save that replaces a decision ("Keep PayPal" -> "Use Stripe"), then retries identically after "Keep PayPal" is gone from head
    const v1ReplaceArgs = {
      source: "claude-code",
      currentRepo: repoAt("main"),
      expectedBaseRevision: 1,
      decisions: [{ decision: "Use Stripe", why: "Simpler webhooks", replaces: "Keep PayPal" }],
      nextAction: "Finish Stripe webhook",
    };
    const v1A = await mcp("seal", v1ReplaceArgs);
    expect(v1A.isError).toBe(false);
    expect(v1A.structured.revision).toBe(2);

    const v1ARetry = await mcp("seal", v1ReplaceArgs);
    expect(v1ARetry.isError).toBe(false);
    expect(v1ARetry.structured.revision).toBe(2);
    expect(v1ARetry.structured.replay).toBe(true);

    // Stale concurrent v1B (still at expectedBaseRevision: 1, different body) is rejected, never overwrites
    const v1B = await mcp("seal", {
      source: "codex",
      currentRepo: repoAt("main"),
      expectedBaseRevision: 1,
      nextAction: "Refactor cart totals",
    });
    expect(v1B.isError).toBe(true);
    expect(v1B.structured.code).toBe("stale-revision");

    // Switch to Ledger: on (requires at least one drained shadow save)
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

    // P2: Ledger seal with a new decision — retrying with omitted idempotencyKey replays revision 4, never creates revision 5
    const ledgerRetryArgs = {
      source: "claude-code",
      currentRepo: repoAt("main"),
      expectedBaseRevision: 3,
      decisions: [{ decision: "Log webhook latency", why: "Observability" }],
      nextAction: "Add refund tests",
    };
    const ledgerA = await mcp("seal", ledgerRetryArgs);
    expect(ledgerA.isError).toBe(false);
    expect(ledgerA.structured.revision).toBe(4);

    const ledgerARetry = await mcp("seal", ledgerRetryArgs);
    expect(ledgerARetry.isError).toBe(false);
    expect(ledgerARetry.structured.revision).toBe(4);
    expect(ledgerARetry.structured.replay).toBe(true);

    // P2: Ledger seal with an explicit idempotencyKey — identical retry replays revision 5, changed body is rejected as idempotency-conflict
    const ledgerKeyedArgs = {
      source: "codex",
      currentRepo: repoAt("main"),
      expectedBaseRevision: 3,
      idempotencyKey: "explicit-ledger-key-1",
      decisions: [{ decision: "Cap retries at 5", why: "Avoid thundering herd" }],
      nextAction: "Audit rate limits",
    };
    const ledgerB = await mcp("seal", ledgerKeyedArgs);
    expect(ledgerB.isError).toBe(false);
    expect(ledgerB.structured.revision).toBe(5);

    const ledgerBRetry = await mcp("seal", ledgerKeyedArgs);
    expect(ledgerBRetry.isError).toBe(false);
    expect(ledgerBRetry.structured.revision).toBe(5);
    expect(ledgerBRetry.structured.replay).toBe(true);

    const ledgerBConflict = await mcp("seal", {
      ...ledgerKeyedArgs,
      nextAction: "Different body under same key",
    });
    expect(ledgerBConflict.isError).toBe(true);
    expect(ledgerBConflict.structured.code).toBe("idempotency-conflict");

    const afterBoth = await mcp("resume", { destination: "cursor", currentRepo: repoAt("main") });
    expect(afterBoth.text).toContain("Add refund tests");
    expect(afterBoth.text).toContain("Audit rate limits");
  });

  it("fails closed on hosted seal when ledger read fails (e.g. 429 rate-limited) and never falls back to v1 writer (P3)", async () => {
    const r = await routeWorld();
    holder.current = r;

    expect(await r.w.save(proposal({ nextAction: "Initial" }), { source: "codex", base: 0, key: "k-rl-1" })).toMatchObject({ ok: true, revision: 1 });
    await r.w.setMode("shadow");
    expect(await r.w.save(proposal({ nextAction: "Shadow" }), { source: "codex", base: 1, key: "k-rl-2" })).toMatchObject({ ok: true, revision: 2 });
    await r.w.drain();
    expect((await r.w.setMode("on")).ok).toBe(true);

    const rateLimit = await import("../../../../convex/lib/rateLimit");
    vi.mocked(rateLimit.ratelimitConvex).mockResolvedValueOnce(false);

    const failed = await mcp("seal", {
      source: "claude-code",
      currentRepo: repoAt("main"),
      expectedBaseRevision: 2,
      nextAction: "Should not bypass ledger on 429",
    });
    expect(failed.isError).toBe(true);
    // Still at revision 2 — no v1 fallback write occurred
    const handoffs = r.w.fake.dump().handoffs ?? [];
    const maxRev = Math.max(...handoffs.map((row: any) => Number(row.revision ?? 0)));
    expect(maxRev).toBe(2);
  });

  it("requires receiptId on hosted acknowledge so retrying session A never consumes session B's receipt on the same branch (P5)", async () => {
    const r = await routeWorld();
    holder.current = r;
    expect(await r.w.save(proposal({ nextAction: "Next step" }), { source: "codex", base: 0, key: "k-ack-1" })).toMatchObject({ ok: true, revision: 1 });

    // Session A resumes on main and acknowledges its receipt
    const sessionA = await mcp("resume", { destination: "claude-code", currentRepo: repoAt("main") });
    expect(sessionA.isError).toBe(false);
    const receiptA = String(sessionA.structured.receiptId);

    // Omitting receiptId is always rejected
    const missingId = await mcp("acknowledge", { destination: "claude-code", currentRepo: repoAt("main") });
    expect(missingId.isError).toBe(true);
    expect(missingId.structured.code).toBe("invalid");

    // Wrong destination for receipt A is rejected
    const wrongDest = await mcp("acknowledge", { receiptId: receiptA, destination: "codex", currentRepo: repoAt("main") });
    expect(wrongDest.isError).toBe(true);
    expect(wrongDest.structured.code).toBe("no-receipt");

    const ackA = await mcp("acknowledge", { receiptId: receiptA, destination: "claude-code", currentRepo: repoAt("main") });
    expect(ackA.isError).toBe(false);
    expect(ackA.structured.code).toBe("acknowledged");
    expect(ackA.structured.receiptId).toBe(receiptA);

    // Session B resumes on the SAME branch (main)
    const sessionB = await mcp("resume", { destination: "claude-code", currentRepo: repoAt("main") });
    const receiptB = String(sessionB.structured.receiptId);
    expect(receiptB).not.toBe(receiptA);

    // Session A retries its acknowledgment with receiptA -> idempotent already-acknowledged on A, leaving B untouched
    const ackARetry = await mcp("acknowledge", { receiptId: receiptA, destination: "claude-code", currentRepo: repoAt("main") });
    expect(ackARetry.isError).toBe(false);
    expect(ackARetry.structured.code).toBe("already-acknowledged");
    expect(ackARetry.structured.receiptId).toBe(receiptA);

    // Session B's receipt is still prepared and acknowledges cleanly when B calls acknowledge(receiptB)
    const ackB = await mcp("acknowledge", { receiptId: receiptB, destination: "claude-code", currentRepo: repoAt("main") });
    expect(ackB.isError).toBe(false);
    expect(ackB.structured.code).toBe("acknowledged");
    expect(ackB.structured.receiptId).toBe(receiptB);
  });

  it("uses genuine Git tree hashes (never commit SHAs) for clean-checkout evidence on hosted seal and resume (P7)", async () => {
    const r = await routeWorld();
    holder.current = r;
    const cleanCommit = "c".repeat(40);
    const cleanTree = TREE_A;
    const cleanRepoNoTree = { repository: "litterthanlit/hypher", branch: "main", commit: cleanCommit, dirty: false };
    const cleanRepoWithTree = { ...cleanRepoNoTree, dirtyFingerprint: `tree:${cleanTree}` };

    // Sending evidence without a real Git tree hash is refused rather than silently storing commit SHA as tree SHA
    const missingTree = await mcp("seal", {
      source: "claude-code",
      currentRepo: cleanRepoNoTree,
      goal: "Verify clean checkout evidence",
      decisions: [{ decision: "Run unit tests on clean tree", why: "Baseline check" }],
      nextAction: "Open PR",
      evidence: [{ command: "npm test", exitCode: 0 }],
    });
    expect(missingTree.isError).toBe(true);
    expect(missingTree.structured.code).toBe("invalid");

    // Supplying the actual Git tree hash (git rev-parse HEAD^{tree}) binds evidence to TREE_A, not commit SHA
    const sealed = await mcp("seal", {
      source: "claude-code",
      currentRepo: cleanRepoWithTree,
      goal: "Verify clean checkout evidence",
      decisions: [{ decision: "Run unit tests on clean tree", why: "Baseline check" }],
      nextAction: "Open PR",
      evidence: [{ command: "npm test", exitCode: 0 }],
    });
    expect(sealed.isError).toBe(false);
    expect(sealed.structured.revision).toBe(1);

    // Resuming on the same clean tree matches TREE_A (and never marks stale against commit SHA)
    const resumedSameTree = await mcp("resume", { destination: "codex", currentRepo: cleanRepoWithTree });
    expect(resumedSameTree.isError).toBe(false);
    expect(resumedSameTree.structured.proposal.evidence[0].tree).toBe(cleanTree);
    expect(resumedSameTree.text).toContain("`npm test` exit 0");
    expect(resumedSameTree.text).toContain("same tree as now");

    // Resuming without dirtyFingerprint leaves currentTree undefined (does not falsely report stale against commit SHA)
    const resumedNoTree = await mcp("resume", { destination: "codex", currentRepo: cleanRepoNoTree });
    expect(resumedNoTree.isError).toBe(false);
    expect(resumedNoTree.structured.currentTree).toBeUndefined();
    expect(resumedNoTree.text).not.toContain("the tree changed since");
  });

  it("keeps a branch's crash checkpoint visible even after another branch saves later, in both v1 and Ledger: on (P4)", async () => {
    const r = await routeWorld();
    holder.current = r;
    const t0 = Date.now() - 180_000;

    // 1. Save rev 1 on main at t0
    expect(await r.w.save(proposal({ nextAction: "Main rev 1", repo: repoAt("main") }), { source: "codex", base: 0, key: "k-p4-1", now: t0 })).toMatchObject({ ok: true, revision: 1 });

    // 2. Crash checkpoint on feat/other at t0 + 30s
    await r.w.fake.seed("handoffCheckpoints", {
      userId: "u1",
      projectId: r.w.projectId,
      repository: "litterthanlit/hypher",
      branch: "feat/other",
      commit: "d".repeat(40),
      treeHash: TREE_B,
      dirty: true,
      changedFiles: ["src/billing.ts"],
      source: "claude-code",
      event: "PostToolUseFailure",
      capturedAt: t0 + 30_000,
      receivedAt: t0 + 31_000,
      evidence: [
        { command: "npm test", exitCode: 1, tree: TREE_B, capturedBy: "hook" as const, capturedAt: t0 + 29_000 },
      ],
    });

    // 3. Later save on main at t0 + 60s (AFTER feat/other's crash checkpoint!)
    expect(await r.w.save(proposal({ nextAction: "Main rev 2", repo: repoAt("main") }), { source: "codex", base: 1, key: "k-p4-2", now: t0 + 60_000 })).toMatchObject({ ok: true, revision: 2 });

    // v1 mode: resuming on feat/other MUST still surface feat/other's crash checkpoint
    const resumedV1 = await mcp("resume", {
      destination: "codex",
      currentRepo: { repository: "litterthanlit/hypher", branch: "feat/other", commit: "d".repeat(40), dirty: true, dirtyFingerprint: `tree:${TREE_B}` },
    });
    expect(resumedV1.isError).toBe(false);
    expect(resumedV1.structured.checkpoint?.changedFiles).toEqual(["src/billing.ts"]);
    expect(resumedV1.text).toContain("Last checkpoint:");
    expect(resumedV1.text).toContain("src/billing.ts");

    // Switch to Ledger: on with another later save on main at t0 + 90s
    await r.w.setMode("shadow");
    expect(await r.w.save(proposal({ nextAction: "Main rev 3", repo: repoAt("main") }), { source: "codex", base: 2, key: "k-p4-3", now: t0 + 90_000 })).toMatchObject({ ok: true, revision: 3 });
    await r.w.drain();
    expect((await r.w.setMode("on")).ok).toBe(true);

    // Ledger: on mode: resuming on feat/other STILL surfaces feat/other's crash checkpoint
    const resumedLedger = await mcp("resume", {
      destination: "codex",
      currentRepo: { repository: "litterthanlit/hypher", branch: "feat/other", commit: "d".repeat(40), dirty: true, dirtyFingerprint: `tree:${TREE_B}` },
    });
    expect(resumedLedger.isError).toBe(false);
    expect(resumedLedger.structured.checkpoint?.changedFiles).toEqual(["src/billing.ts"]);
    expect(resumedLedger.text).toContain("Last checkpoint:");

    // Sealing feat/other itself at now (> checkpoint.capturedAt) supersedes feat/other's checkpoint
    const sealedFeature = await mcp("seal", {
      source: "codex",
      currentRepo: { repository: "litterthanlit/hypher", branch: "feat/other", commit: "d".repeat(40), dirty: true, dirtyFingerprint: `tree:${TREE_B}` },
      expectedBaseRevision: 3,
      nextAction: "Feature sealed",
    });
    expect(sealedFeature.isError).toBe(false);

    const afterFeatureSeal = await mcp("resume", {
      destination: "claude-code",
      currentRepo: { repository: "litterthanlit/hypher", branch: "feat/other", commit: "d".repeat(40), dirty: true, dirtyFingerprint: `tree:${TREE_B}` },
    });
    expect(afterFeatureSeal.structured.checkpoint).toBeUndefined();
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
