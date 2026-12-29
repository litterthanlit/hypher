import { describe, expect, it } from "vitest";
import { FakeConvex } from "../shared/ledgerFakeConvex";
import { apiKeyProbeRateLimitKey, list as listApiKeys } from "./apiKeys";
import { GRANT_PRUNE_BATCH, pruneExpiredGrants } from "./cliDevice";
import { countsForUser } from "./handoffVerdicts";
import { resolveCaptureKind } from "./http";
import { listConnections, OAUTH_PRUNE_BATCH, pruneExpiredOAuth } from "./oauth";
import { cascadeDeleteProjectBatch, PROJECT_DELETE_BATCH_SIZE, remove as removeObject } from "./objects";
import { appendManualModelSuffix } from "./projectMemories";

type Handler = (ctx: any, args: any) => Promise<any>;
const handlerOf = (fn: unknown) => (fn as { _handler: Handler })._handler;

function asUser(fake: FakeConvex, userId: string, fn: Handler, args: Record<string, unknown>) {
  return fake.run(
    (ctx) =>
      fn(
        {
          ...ctx,
          auth: { getUserIdentity: async () => ({ subject: userId }) },
        },
        args
      ),
    {}
  );
}

describe("WS-4.2 backend lifecycle, indexes, and hardening", () => {
  it("cascade-deletes a project and all its derived rows without touching other projects", async () => {
    const fake = new FakeConvex();
    const userId = "user_a";
    const now = 1_750_000_000_000;

    await fake.seed("betaAccess", { userId, grantedAt: now });
    const p1 = await fake.seed("objects", {
      userId,
      kind: "project",
      name: "Doomed",
      createdAt: now,
      modifiedAt: now,
    });
    const p2 = await fake.seed("objects", {
      userId,
      kind: "project",
      name: "Survivor",
      createdAt: now,
      modifiedAt: now,
    });
    for (const projectId of [p1, p2]) {
      await fake.seed("councilPreviews", {
        userId, projectId, requestId: "test-" + projectId, version: "b".repeat(64), expires: now + 900_000,
      });
      await fake.seed("councilControls", {
        userId, projectId, requestId: "test-" + projectId, approval: "a".repeat(64),
        seats: ["1", "2", "3"].map(s => s.repeat(64)), turns: [],
        updated: now, expires: now + 60000, state: "active",
      });
    }
    const child1 = await fake.seed("objects", {
      userId,
      kind: "note",
      content: "Child note",
      projectId: String(p1),
      createdAt: now,
      modifiedAt: now,
    });
    const child2 = await fake.seed("objects", {
      userId,
      kind: "note",
      content: "Survivor note",
      projectId: String(p2),
      createdAt: now,
      modifiedAt: now,
    });

    await fake.seed("projectMemories", {
      userId,
      projectId: p1,
      summary: "s",
      currentDirection: "d",
      recentChanges: [],
      openQuestions: [],
      nextActions: [],
      generatedAt: now,
      sourceUpdatedAt: now,
      model: "manual",
    });
    await fake.seed("projectMemories", {
      userId,
      projectId: p2,
      summary: "keep",
      currentDirection: "d",
      recentChanges: [],
      openQuestions: [],
      nextActions: [],
      generatedAt: now,
      sourceUpdatedAt: now,
      model: "manual",
    });

    const h1 = await fake.seed("handoffs", {
      userId,
      projectId: p1,
      generatedAt: now,
      targetTool: "Claude",
      packetContent: "p",
      sourceCaptures: [],
      requestedTask: "t",
      status: "pending",
    });
    await fake.seed("handoffDeliveries", {
      userId,
      projectId: p1,
      handoffId: h1,
      revision: 1,
      destination: "codex",
      result: "prepared",
      createdAt: now,
    });
    await fake.seed("handoffCheckpoints", {
      userId,
      projectId: p1,
      repository: "acme/app",
      branch: "main",
      commit: "abc",
      treeHash: "def",
      dirty: false,
      changedFiles: [],
      source: "claude-code",
      event: "Stop",
      capturedAt: now,
      receivedAt: now,
    });
    await fake.seed("agentEvents", {
      userId,
      projectId: p1,
      source: "codex",
      kind: "handoff",
      title: "h",
      body: "b",
      status: "new",
      createdAt: now,
    });
    await fake.seed("actions", {
      userId,
      projectId: p1,
      title: "act",
      status: "suggested",
      sourceType: "manual",
      createdAt: now,
      updatedAt: now,
    });
    await fake.seed("projectLedger", {
      userId,
      projectId: p1,
      mode: "on",
      revision: 1,
      opSeq: 1,
      counters: { d: 1, c: 0, t: 0, b: 0 },
      foldVersion: 1,
      updatedAt: now,
    });
    await fake.seed("handoffOps", {
      userId,
      projectId: p1,
      seq: 1,
      type: "decision.add",
      payload: "{}",
      index: 0,
      revision: 1,
      baseRevision: 0,
      branch: "main",
      origin: "human",
      idempotencyKey: "k1",
      contentHash: "h1",
    });
    await fake.seed("ledgerItems", {
      userId,
      projectId: p1,
      displayId: "d-1",
      kind: "decision",
      text: "Use Postgres",
      status: "active",
      origin: "human",
      sourceRefs: [],
      supersededBy: [],
      disputedWith: [],
      branch: "main",
      seq: 1,
      revision: 1,
    });
    await fake.seed("workstreams", {
      userId,
      projectId: p1,
      branch: "main",
      nextActions: [],
      tasks: [],
      blockers: [],
      evidence: [],
      stale: { tasks: [], blockers: [], evidence: [] },
      lastSeq: 1,
      lastRevision: 1,
    });
    await fake.seed("ledgerDisputes", {
      userId,
      projectId: p1,
      disputeId: "x:d-1",
      subject: "d-1",
      cause: "standing",
      claims: [],
    });
    await fake.seed("ledgerCheckpoints", {
      userId,
      projectId: p1,
      key: "meta",
      payload: "{}",
    });
    await fake.seed("ledgerShadowChecks", {
      userId,
      projectId: p1,
      revision: 1,
      result: "clean",
      diffs: [],
      diffCount: 0,
      expected: [],
      expectedCount: 0,
      attempts: 1,
      opCount: 1,
      checkedAt: now,
    });
    await fake.seed("canvasShares", {
      userId,
      projectId: String(p1),
      publicSlug: "slug1",
      tokenHash: "th1",
      createdAt: now,
    });
    await fake.seed("workspacePrefs", {
      userId,
      projectId: String(p1),
      globalDefaultMode: "pulse",
    });
    await fake.seed("connections", {
      userId,
      sourceId: String(child1),
      targetId: String(p1),
      sourceKind: "note",
      targetKind: "project",
      type: "manual",
      confidence: 1,
      reason: "linked",
      createdAt: now,
    });

    await asUser(fake, userId, handlerOf(removeObject), { id: p1 });

    // Project row itself is deleted immediately and derived cleanup is scheduled in background batches.
    expect(fake.rows("objects").some((row: any) => row._id === p1)).toBe(false);
    expect(fake.scheduled).toHaveLength(1);
    expect(fake.scheduled[0].name).toBe("objects:cascadeDeleteProjectBatch");

    while (fake.scheduled.length > 0) {
      const next = fake.scheduled.shift()!;
      expect(next.name).toBe("objects:cascadeDeleteProjectBatch");
      await fake.run(handlerOf(cascadeDeleteProjectBatch), next.args);
    }

    const remaining = await fake.run(async (ctx) => ({
      objects: await ctx.db.query("objects").collect(),
      memories: await ctx.db.query("projectMemories").collect(),
      handoffs: await ctx.db.query("handoffs").collect(),
      deliveries: await ctx.db.query("handoffDeliveries").collect(),
      checkpoints: await ctx.db.query("handoffCheckpoints").collect(),
      events: await ctx.db.query("agentEvents").collect(),
      actions: await ctx.db.query("actions").collect(),
      ledgers: await ctx.db.query("projectLedger").collect(),
      ops: await ctx.db.query("handoffOps").collect(),
      items: await ctx.db.query("ledgerItems").collect(),
      workstreams: await ctx.db.query("workstreams").collect(),
      disputes: await ctx.db.query("ledgerDisputes").collect(),
      ledgerCheckpoints: await ctx.db.query("ledgerCheckpoints").collect(),
      shadowChecks: await ctx.db.query("ledgerShadowChecks").collect(),
      shares: await ctx.db.query("canvasShares").collect(),
      prefs: await ctx.db.query("workspacePrefs").collect(),
      connections: await ctx.db.query("connections").collect(),
    }), {});

    expect(remaining.objects.map((row: any) => row._id)).toEqual([p2, child2]);
    expect(remaining.memories).toHaveLength(1);
    expect(remaining.memories[0].projectId).toBe(p2);
    expect(fake.rows("councilPreviews").map((row) => row.projectId)).toEqual([p2]);
    expect(fake.rows("councilControls").map((row) => row.projectId)).toEqual([p2]);
    expect(remaining.handoffs).toHaveLength(0);
    expect(remaining.deliveries).toHaveLength(0);
    expect(remaining.checkpoints).toHaveLength(0);
    expect(remaining.events).toHaveLength(0);
    expect(remaining.actions).toHaveLength(0);
    expect(remaining.ledgers).toHaveLength(0);
    expect(remaining.ops).toHaveLength(0);
    expect(remaining.items).toHaveLength(0);
    expect(remaining.workstreams).toHaveLength(0);
    expect(remaining.disputes).toHaveLength(0);
    expect(remaining.ledgerCheckpoints).toHaveLength(0);
    expect(remaining.shadowChecks).toHaveLength(0);
    expect(remaining.shares).toHaveLength(0);
    expect(remaining.prefs).toHaveLength(0);
    expect(remaining.connections).toHaveLength(0);
  });

  it("drains large projects (>PROJECT_DELETE_BATCH_SIZE rows) across multiple scheduled batches without orphaning rows", async () => {
    const fake = new FakeConvex();
    const userId = "user_big";
    const now = 1_750_000_000_000;
    await fake.seed("betaAccess", { userId, grantedAt: now });
    const projectId = await fake.seed("objects", {
      userId,
      kind: "project",
      name: "Huge",
      createdAt: now,
      modifiedAt: now,
    });

    const totalOps = PROJECT_DELETE_BATCH_SIZE + 55;
    for (let i = 1; i <= totalOps; i++) {
      await fake.seed("handoffOps", {
        userId,
        projectId,
        seq: i,
        type: "decision.add",
        payload: "{}",
        index: 0,
        revision: i,
        baseRevision: i - 1,
        branch: "main",
        origin: "agent",
        idempotencyKey: `k-${i}`,
        contentHash: `h-${i}`,
      });
    }

    await asUser(fake, userId, handlerOf(removeObject), { id: projectId });
    expect(fake.scheduled).toHaveLength(1);

    let batches = 0;
    while (fake.scheduled.length > 0) {
      const next = fake.scheduled.shift()!;
      const res = await fake.run(handlerOf(cascadeDeleteProjectBatch), next.args);
      batches += 1;
      expect(res.deleted).toBeLessThanOrEqual(PROJECT_DELETE_BATCH_SIZE);
    }
    expect(batches).toBeGreaterThanOrEqual(2);
    expect(fake.rows("handoffOps")).toHaveLength(0);
  });

  it("prunes expired CLI device grants and OAuth rows and self-schedules continuation when hitting batch cap", async () => {
    const fake = new FakeConvex();
    const now = 1_750_000_000_000;

    await fake.seed("cliDeviceGrants", {
      userCode: "OLD-1111",
      deviceCodeHash: "h_old",
      purpose: "connect",
      machineName: "mac",
      requestedAt: now - 20_000,
      expiresAt: now - 1_000,
      status: "pending",
    });
    await fake.seed("cliDeviceGrants", {
      userCode: "NEW-2222",
      deviceCodeHash: "h_new",
      purpose: "connect",
      machineName: "mac",
      requestedAt: now,
      expiresAt: now + 60_000,
      status: "pending",
    });
    await fake.seed("oauthConsentTransactions", {
      userId: "u1",
      clientId: "c1",
      redirectUri: "http://127.0.0.1/cb",
      codeChallenge: "cc",
      resource: "https://hypher.app/api/mcp",
      scope: "mcp",
      csrfTokenHash: "csrf",
      createdAt: now - 20_000,
      expiresAt: now - 1_000,
    });
    await fake.seed("oauthAuthorizationCodes", {
      codeHash: "code_old",
      userId: "u1",
      clientId: "c1",
      redirectUri: "http://127.0.0.1/cb",
      codeChallenge: "cc",
      resource: "https://hypher.app/api/mcp",
      scope: "mcp",
      consentedAt: now - 20_000,
      createdAt: now - 20_000,
      expiresAt: now - 1_000,
    });
    await fake.seed("oauthAccessTokens", {
      tokenHash: "tok_old",
      userId: "u1",
      clientId: "c1",
      resource: "https://hypher.app/api/mcp",
      scope: "mcp",
      createdAt: now - 20_000,
      expiresAt: now - 1_000,
    });
    await fake.seed("oauthAccessTokens", {
      tokenHash: "tok_active",
      userId: "u1",
      clientId: "c1",
      resource: "https://hypher.app/api/mcp",
      scope: "mcp",
      createdAt: now,
      expiresAt: now + 60_000,
    });

    const grantsRes = await fake.run(handlerOf(pruneExpiredGrants), { now });
    const oauthRes = await fake.run(handlerOf(pruneExpiredOAuth), { now });

    expect(grantsRes).toEqual({ deleted: 1, more: false });
    expect(oauthRes).toEqual({ consentsDeleted: 1, codesDeleted: 1, tokensDeleted: 1, more: false });
    expect(fake.scheduled).toHaveLength(0);

    const left = await fake.run(async (ctx) => ({
      grants: await ctx.db.query("cliDeviceGrants").collect(),
      tokens: await ctx.db.query("oauthAccessTokens").collect(),
    }), {});
    expect(left.grants.map((g: any) => g.userCode)).toEqual(["NEW-2222"]);
    expect(left.tokens.map((t: any) => t.tokenHash)).toEqual(["tok_active"]);

    // Exceeding the batch cap self-schedules continuation until drained.
    for (let i = 0; i < GRANT_PRUNE_BATCH + 15; i++) {
      await fake.seed("cliDeviceGrants", {
        userCode: `EXP-${i}`,
        deviceCodeHash: `h_exp_${i}`,
        purpose: "connect",
        machineName: "mac",
        requestedAt: now - 20_000,
        expiresAt: now - 1_000 - i,
        status: "pending",
      });
    }
    for (let i = 0; i < OAUTH_PRUNE_BATCH + 10; i++) {
      await fake.seed("oauthAccessTokens", {
        tokenHash: `tok_exp_${i}`,
        userId: "u1",
        clientId: "c1",
        resource: "https://hypher.app/api/mcp",
        scope: "mcp",
        createdAt: now - 20_000,
        expiresAt: now - 1_000 - i,
      });
    }

    const firstGrant = await fake.run(handlerOf(pruneExpiredGrants), { now });
    expect(firstGrant).toEqual({ deleted: GRANT_PRUNE_BATCH, more: true });
    expect(fake.scheduled.some((s) => s.name === "cliDevice:pruneExpiredGrants")).toBe(true);

    const firstOauth = await fake.run(handlerOf(pruneExpiredOAuth), { now });
    expect(firstOauth).toEqual({ consentsDeleted: 0, codesDeleted: 0, tokensDeleted: OAUTH_PRUNE_BATCH, more: true });
    expect(fake.scheduled.some((s) => s.name === "oauth:pruneExpiredOAuth")).toBe(true);

    while (fake.scheduled.length > 0) {
      const next = fake.scheduled.shift()!;
      if (next.name === "cliDevice:pruneExpiredGrants") {
        await fake.run(handlerOf(pruneExpiredGrants), next.args);
      } else if (next.name === "oauth:pruneExpiredOAuth") {
        await fake.run(handlerOf(pruneExpiredOAuth), next.args);
      }
    }
    expect(fake.rows("cliDeviceGrants").map((g: any) => g.userCode)).toEqual(["NEW-2222"]);
    expect(fake.rows("oauthAccessTokens").map((t: any) => t.tokenHash)).toEqual(["tok_active"]);
  });

  it("orders handoffVerdicts.countsForUser by createdAt desc across projects rather than projectId desc", async () => {
    const fake = new FakeConvex();
    const now = 1_750_000_000_000;
    const p1 = await fake.seed("objects", { userId: "u1", kind: "project", name: "First", createdAt: now, modifiedAt: now });
    const p2 = await fake.seed("objects", { userId: "u1", kind: "project", name: "Second", createdAt: now, modifiedAt: now });
    const h1 = await fake.seed("handoffs", {
      userId: "u1", projectId: p1, generatedAt: now, targetTool: "Claude", packetContent: "p", sourceCaptures: [], requestedTask: "t", status: "pending",
    });
    const h2 = await fake.seed("handoffs", {
      userId: "u1", projectId: p2, generatedAt: now, targetTool: "Claude", packetContent: "p", sourceCaptures: [], requestedTask: "t", status: "pending",
    });

    // p2 has lexicographically higher ID ("objects:2" > "objects:1") but OLDER createdAt.
    await fake.seed("handoffDeliveries", {
      userId: "u1", projectId: p2, handoffId: h2, revision: 1, destination: "codex", result: "acknowledged",
      verdict: { kind: "wrong-branch", stop: true, reportedAt: 100 }, createdAt: 100,
    });
    // p1 has lexicographically lower ID ("objects:1") but NEWEST createdAt.
    await fake.seed("handoffDeliveries", {
      userId: "u1", projectId: p1, handoffId: h1, revision: 2, destination: "claude-code", result: "acknowledged",
      verdict: { kind: "match", stop: false, reportedAt: 500 }, createdAt: 500,
    });

    const stats = await fake.run(handlerOf(countsForUser), { userId: "u1", limit: 1 });
    expect(stats).toEqual({ resumes: 1, reported: 1, stops: 0, byKind: { match: 1 } });
  });

  it("queries apiKeys.list and oauth.listConnections via by_user index", async () => {
    const fake = new FakeConvex();
    const now = 1_750_000_000_000;

    await fake.seed("betaAccess", { userId: "u1", grantedAt: now });
    await fake.seed("apiKeys", { userId: "u1", name: "Mine", prefix: "hyp_1111", createdAt: now });
    await fake.seed("apiKeys", { userId: "u2", name: "Theirs", prefix: "hyp_2222", createdAt: now });
    await fake.seed("oauthAccessTokens", {
      tokenHash: "t1",
      userId: "u1",
      clientId: "claude",
      resource: "https://hypher.app/api/mcp",
      scope: "mcp",
      createdAt: now,
      expiresAt: now + 60_000,
    });
    await fake.seed("oauthAccessTokens", {
      tokenHash: "t2",
      userId: "u2",
      clientId: "codex",
      resource: "https://hypher.app/api/mcp",
      scope: "mcp",
      createdAt: now,
      expiresAt: now + 60_000,
    });

    const keys = await asUser(fake, "u1", handlerOf(listApiKeys), {});
    const conns = await asUser(fake, "u1", handlerOf(listConnections), {});

    expect(keys.map((k: any) => k.name)).toEqual(["Mine"]);
    expect(conns.map((c: any) => c.clientId)).toEqual(["claude"]);
  });

  it("rejects kind: project on /api/capture, buckets hct_ probes, and caps +manual suffix", () => {
    expect(resolveCaptureKind(undefined)).toBe("note");
    expect(resolveCaptureKind("note")).toBe("note");
    expect(resolveCaptureKind("artifact")).toBe("artifact");
    expect(resolveCaptureKind("project")).toBeNull();
    expect(resolveCaptureKind("admin")).toBeNull();

    const hctSample = ["hct", "_", "abcdef1234567890"].join("");
    expect(apiKeyProbeRateLimitKey(hctSample)).toBe("prefix:hct_abcdef");

    expect(appendManualModelSuffix("manual")).toBe("manual");
    expect(appendManualModelSuffix("claude-sonnet")).toBe("claude-sonnet+manual");
    expect(appendManualModelSuffix("claude-sonnet+manual")).toBe("claude-sonnet+manual");
  });
});
