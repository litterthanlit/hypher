import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { LedgerBriefView, PulseWritebackStatus } from "../src/components/ProjectPulse";
import { recordForUser } from "./handoffVerdicts";
import { patchCaptureMetadata, put } from "./objects";
import { FakeConvex } from "../shared/ledgerFakeConvex";
import { insertApiKey } from "./apiKeys";
import { approve as approveDevice, poll as pollDevice, start as startDevice } from "./cliDevice";
import { setMode } from "./ledger";
import { recordOpsForUser } from "./ledgerApi";
import {
  approveItem,
  getForProject,
  resolveDispute,
  retireItem,
  searchLedger,
  seedColdStart,
} from "./ledgerHuman";
import { commitForUser, deliverForUser } from "./structuredHandoffs";

type Handler = (ctx: any, args: any) => Promise<any>;
const handlerOf = (fn: unknown) => (fn as { _handler: Handler })._handler;
const setLedgerMode = handlerOf(setMode);
const recordOps = handlerOf(recordOpsForUser);
const getLedgerForProject = handlerOf(getForProject);
const approve = handlerOf(approveItem);
const retire = handlerOf(retireItem);
const resolve = handlerOf(resolveDispute);
const search = handlerOf(searchLedger);
const seed = handlerOf(seedColdStart);
const deviceStart = handlerOf(startDevice);
const deviceApprove = handlerOf(approveDevice);
const devicePoll = handlerOf(pollDevice);
const saveV1 = handlerOf(commitForUser);
const deliver = handlerOf(deliverForUser);

const REPO = { repository: "litterthanlit/hypher", branch: "main", commit: "abc1234", dirty: false };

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

async function seedProject(fake: FakeConvex, mode: "off" | "on" = "on") {
  await fake.seed("betaAccess", { userId: "u1", grantedAt: 1 });
  const projectId = await fake.seed("objects", {
    userId: "u1",
    kind: "project",
    name: "Hypher",
    githubRepo: "litterthanlit/hypher",
    createdAt: 1,
    modifiedAt: 1,
  });
  if (mode === "on") {
    await fake.run(setLedgerMode, { userId: "u1", projectId, mode: "on", now: 10 });
  }
  return projectId;
}

afterEach(() => { vi.restoreAllMocks(); });

describe("ledgerHuman (WS-3.2 / D2)", () => {
  it("refuses non-allowlisted hook ops before downgrading provenance and keeps explicit agent reports", async () => {
    const fake = new FakeConvex();
    const projectId = await seedProject(fake);
    const save = (capturedBy: "hook" | "agent") => fake.run(recordOps, {
      userId: "u1", projectId, source: "claude-code", now: 20, allowHookEvidence: true,
      call: {
        baseRevision: 0, idempotencyKey: "evidence-1", repo: REPO,
        ops: [{ type: "evidence.record", command: "custom-check", exitCode: 0, tree: "a".repeat(40), capturedBy, capturedAt: 19 }],
      },
    });
    expect(await save("hook")).toMatchObject({ ok: false, code: "invalid" });
    expect(await save("agent")).toMatchObject({ ok: true, revision: 1 });
  });

  it("approves an agent-reported decision, backs it with a real pinned capture compatible with v1 validation, and promotes constraints via browser-confirmed device flow", async () => {
    const fake = new FakeConvex();
    const projectId = await seedProject(fake, "on");
    process.env.HYPHER_CLI_DEVICE_SECRET = "test-device-secret";
    const { plainKey } = await fake.run((ctx) => insertApiKey(ctx as any, "u1", "mac"), {});

    // Agent records a reported decision + agent-sourced constraint + unverified "hook" evidence.
    const recorded = await fake.run(recordOps, {
      userId: "u1",
      projectId,
      source: "claude-code",
      now: 20,
      call: {
        baseRevision: 0,
        idempotencyKey: "agent-init-1",
        repo: REPO,
        ops: [
          { type: "constraint.add", text: "Keep Pulse to three panels" },
          { type: "decision.add", text: "Use Postgres for queue", reason: "Fewer moving parts" },
          { type: "evidence.record", command: "npm test", exitCode: 0, tree: "a".repeat(40), capturedBy: "hook", capturedAt: 19 },
          { type: "seal", goal: "Ship queue", nextAction: "Write worker tests" },
        ],
      },
    });
    expect(recorded.ok).toBe(true);

    // Unverified "hook" claim on record_ops (no matching hook checkpoint) is downgraded to "agent".
    const afterAgent = await asUser(fake, "u1", getLedgerForProject, { projectId });
    expect(afterAgent.workstreams[0].evidence[0].capturedBy).toBe("agent");

    // Human approves d-1 via Pulse mutation.
    const approvedDecision = await asUser(fake, "u1", approve, { projectId, itemId: "d-1" });
    expect(approvedDecision.ok).toBe(true);
    expect(approvedDecision.code).toBe("approved");
    expect(approvedDecision.revision).toBe(2);

    // CLI starts a browser confirmation for c-1 — starting alone MUST NOT promote c-1!
    const started = await fake.run(deviceStart, {
      serverSecret: "test-device-secret",
      userCode: "KQ7-M2P",
      deviceCodeHash: "hash_c1",
      purpose: "approve",
      machineName: "mac",
      projectId,
      itemId: "c-1",
      apiKey: plainKey,
      now: 25,
    });
    expect(started.ok).toBe(true);
    const beforeBrowserClick = await asUser(fake, "u1", getLedgerForProject, { projectId });
    expect(beforeBrowserClick.items.find((i: any) => i.id === "c-1")?.origin).toBe("agent");

    // Only once the signed-in builder clicks Approve in the browser does c-1 become origin "human".
    vi.spyOn(Date, "now").mockReturnValue(30);
    const browserApproved = await asUser(fake, "u1", deviceApprove, { userCode: "KQ7-M2P", now: 30 });
    expect(browserApproved.ok).toBe(true);
    const polled = await fake.run(devicePoll, { serverSecret: "test-device-secret", deviceCodeHash: "hash_c1", now: 35 });
    expect(polled).toMatchObject({
      ok: true,
      status: "approved",
      ledgerResult: { action: "approve", itemId: "c-1", code: "approved", revision: 3 },
    });

    // Verify backing capture is a real project-owned pinned decision capture.
    const view = await asUser(fake, "u1", getLedgerForProject, { projectId });
    expect(view.mode).toBe("on");
    const d1 = view.items.find((i: any) => i.id === "d-1");
    const c1 = view.items.find((i: any) => i.id === "c-1");
    expect(d1?.status).toBe("approved");
    expect(d1?.approvedVia).toBeTruthy();
    expect(c1?.origin).toBe("human");

    const backingCapture = fake.rows("objects").find((row) => row._id === d1.approvedVia);
    expect(backingCapture).toBeTruthy();
    expect(backingCapture?.pinnedAsDecision).toBe(true);
    expect(backingCapture?.captureType).toBe("decision");
    expect(backingCapture?.projectId).toBe(projectId);

    // Subsequent v1 handoff carrying the approved decision passes validateProposalSources!
    const v1Save = await fake.run(saveV1, {
      userId: "u1",
      projectId,
      source: "codex",
      title: "Handoff from codex",
      body: "Carried forward approved decision",
      expectedBaseRevision: 3,
      idempotencyKey: "v1-carry-forward-1",
      now: 40,
      proposal: {
        schemaVersion: 1,
        goal: "Ship queue",
        constraints: ["Keep Pulse to three panels"],
        decisions: [
          {
            decision: "Use Postgres for queue",
            reason: "Fewer moving parts",
            status: "approved",
            sourceRefs: [d1.approvedVia],
          },
        ],
        completed: ["Approved queue decision"],
        unverified: ["Load test"],
        blockers: [],
        nextAction: "Write worker tests",
        sources: [{ ref: d1.approvedVia, kind: "capture", sourceId: d1.approvedVia }],
        repo: REPO,
      },
    });
    expect(v1Save.ok).toBe(true);
    expect(v1Save.revision).toBe(4);
  });

  it("retires items with origin human, blocks secrets in reason, and resolves disputes cleanly", async () => {
    const fake = new FakeConvex();
    const projectId = await seedProject(fake, "on");

    // Seed an approved human decision d-1 via seedColdStart.
    const seeded = await asUser(fake, "u1", seed, {
      projectId,
      goal: "Ship auth",
      constraint: "Never widen OAuth scopes",
      decision: "Use opaque session tokens",
      nextAction: "Verify refresh flow",
    });
    expect(seeded.ok).toBe(true);
    expect(seeded.code).toBe("seeded");

    // Agent tries to replace approved d-1 -> creates a dispute with candidate d-2.
    const disputed = await fake.run(recordOps, {
      userId: "u1",
      projectId,
      source: "claude-code",
      now: 50,
      call: {
        baseRevision: seeded.revision,
        idempotencyKey: "agent-replace-1",
        repo: REPO,
        ops: [{ type: "decision.supersede", id: "d-1", text: "Use short-lived JWTs", reason: "Stateless edge check" }],
      },
    });
    expect(disputed.ok).toBe(true);
    expect(disputed.results[0].status).toBe("disputed");

    const beforeResolve = await asUser(fake, "u1", getLedgerForProject, { projectId });
    expect(beforeResolve.disputes).toHaveLength(1);
    expect(beforeResolve.disputes[0].subject).toBe("d-1");
    const candidateId = beforeResolve.disputes[0].claims[0].itemId;
    expect(candidateId).toBe("d-2");

    // Secret in retire reason is rejected before touching the ledger.
    const fakeSecret = ["ghp", "_", "B".repeat(36)].join("");
    const rejectedSecret = await asUser(fake, "u1", retire, {
      projectId,
      itemId: "c-1",
      reason: `Leak ${fakeSecret}`,
    });
    expect(rejectedSecret.ok).toBe(false);
    expect(rejectedSecret.code).toBe("secret");

    // Resolving the dispute by approving the candidate clears the dispute and supersedes d-1.
    const resolved = await asUser(fake, "u1", resolve, {
      projectId,
      subject: "d-1",
      action: "approve_candidate",
      candidateId,
    });
    expect(resolved.ok).toBe(true);

    const afterResolve = await asUser(fake, "u1", getLedgerForProject, { projectId });
    expect(afterResolve.disputes).toHaveLength(0);
    expect(afterResolve.items.find((i: any) => i.id === "d-2")?.status).toBe("approved");

    // Human can also retire c-1 with an explicit reason.
    const retired = await asUser(fake, "u1", retire, {
      projectId,
      itemId: "c-1",
      reason: "Superseded by OAuth2 PKCE spec",
    });
    expect(retired.ok).toBe(true);
    expect(retired.code).toBe("retired");

    const afterRetire = await asUser(fake, "u1", getLedgerForProject, { projectId });
    const c1 = afterRetire.items.find((i: any) => i.id === "c-1");
    expect(c1?.status).toBe("retired");
    expect(c1?.retiredReason).toBe("Superseded by OAuth2 PKCE spec");

    // Human can also retire an approved decision (d-2) cleanly and unpin its backing capture.
    const d2Before = afterRetire.items.find((i: any) => i.id === "d-2");
    expect(d2Before?.status).toBe("approved");
    expect(d2Before?.approvedVia).toBeTruthy();
    const retiredApproved = await asUser(fake, "u1", retire, {
      projectId,
      itemId: "d-2",
      reason: "Dropped JWT experiment",
    });
    expect(retiredApproved.ok).toBe(true);
    const afterRetireD2 = await asUser(fake, "u1", getLedgerForProject, { projectId });
    expect(afterRetireD2.items.find((i: any) => i.id === "d-2")).toMatchObject({
      status: "retired",
      retiredReason: "Dropped JWT experiment",
    });
    expect(fake.rows("objects").find((r) => r._id === d2Before.approvedVia)?.pinnedAsDecision).toBe(false);
  });

  it("resolves a dispute via retire_candidates without retiring the approved subject", async () => {
    const fake = new FakeConvex();
    const projectId = await seedProject(fake, "on");

    const seeded = await asUser(fake, "u1", seed, {
      projectId,
      decision: "Use SQLite in CI",
    });
    expect(seeded.ok).toBe(true);

    await fake.run(recordOps, {
      userId: "u1",
      projectId,
      source: "codex",
      now: 50,
      call: {
        baseRevision: seeded.revision,
        idempotencyKey: "agent-contest-1",
        repo: REPO,
        ops: [{ type: "decision.supersede", id: "d-1", text: "Use Postgres in CI", reason: "Parity" }],
      },
    });

    const resolved = await asUser(fake, "u1", resolve, {
      projectId,
      subject: "d-1",
      action: "retire_candidates",
      reason: "Keep SQLite for speed",
    });
    expect(resolved.ok).toBe(true);

    const view = await asUser(fake, "u1", getLedgerForProject, { projectId });
    expect(view.disputes).toHaveLength(0);
    expect(view.items.find((i: any) => i.id === "d-1")?.status).toBe("approved");
    expect(view.items.find((i: any) => i.id === "d-2")?.status).toBe("retired");
  });

  it("shows Pulse and Copy the selected branch's save and compares its checkpoint to that same save", async () => {
    const fake = new FakeConvex();
    const projectId = await seedProject(fake);
    const now = Date.now();
    const save = (branch: string, agent: string, revision: number, at: number, op: unknown) =>
      fake.run(recordOps, {
        userId: "u1", projectId, source: agent, now: at,
        call: { repo: { ...REPO, branch }, baseRevision: revision, ops: [op] },
      });
    const checkpoint = (branch: string, at: number) => fake.seed("handoffCheckpoints", {
      ...REPO, branch, projectId, userId: "u1", treeHash: "t1", source: "cursor", event: "Stop",
      changedFiles: ["app.ts"], receivedAt: at, capturedAt: at,
    });
    await save("main", "codex", 0, now - 86_400_000, { type: "seal", goal: "Ship", nextAction: "Test" });
    await save("main", "cursor", 1, now - 120_000, { type: "task.upsert", text: "Totals", status: "done" });
    await checkpoint("main", now - 90_000);
    await save("side", "claude-code", 2, now - 60_000, { type: "seal", nextAction: "Review" });
    await checkpoint("side", now - 30_000);

    const view = await asUser(fake, "u1", getLedgerForProject, { projectId, branch: "main" });
    const html = renderToStaticMarkup(createElement(LedgerBriefView, {
      ledger: view, selectedBranch: "main", onSelectBranch: vi.fn(), busyId: null,
      onApprove: vi.fn(), onRetire: vi.fn(), onResolveDispute: vi.fn(),
    }));
    expect(view.renderedBrief).toContain("from cursor · main");
    expect.soft(html).toContain("saved by cursor · 2m ago");
    const warning = (ledger: typeof view) => renderToStaticMarkup(createElement(PulseWritebackStatus, {
      latestDelivery: null, latestCheckpoint: ledger.latestCheckpoint, latestHandoffAt: now,
    }));
    expect.soft(warning(view)).toContain("Unsealed checkpoint (cursor · main");
    await save("main", "cursor", 3, now, { type: "seal", nextAction: "Review totals" });
    const updated = await asUser(fake, "u1", getLedgerForProject, { projectId, branch: "main" });
    expect(warning(updated)).not.toContain("Unsealed checkpoint");
    const defaultView = await asUser(fake, "u1", getLedgerForProject, { projectId });
    expect(defaultView.renderedBrief).toContain("from cursor · main");
    expect(warning(defaultView)).not.toContain("Unsealed checkpoint");
  });

  it.each([false, true])("shows a first crash without a branch tab (main has a covered checkpoint: %s)", async (covered) => {
    const fake = new FakeConvex();
    const projectId = await seedProject(fake);
    const checkpoint = (branch: string, at: number) => fake.seed("handoffCheckpoints", {
      ...REPO, branch, projectId, userId: "u1", treeHash: "t1", source: "cursor", event: "Stop",
      changedFiles: ["app.ts"], receivedAt: at, capturedAt: at,
    });
    const pulse = (branch?: string) => asUser(fake, "u1", getLedgerForProject, { projectId, branch });
    const main = covered ? await checkpoint("main", 10) : null;
    await checkpoint("fresh", 20);
    await fake.run(recordOps, {
      userId: "u1", projectId, source: "codex", now: 30,
      call: { repo: REPO, baseRevision: 0, ops: [{ type: "seal", goal: "Ship", nextAction: "Test" }] },
    });
    const view = await pulse();
    expect(view.workstreams.map((ws: { branch: string }) => ws.branch)).toEqual(["main"]);
    expect.soft(view.latestCheckpoint).toMatchObject({ branch: "fresh", unsealed: true });
    const selected = (await pulse("main")).latestCheckpoint;
    if (covered) expect(selected).toMatchObject({ branch: "main", unsealed: false });
    else expect(selected).toBeNull();

    // A project decision can save fresh without giving it a workstream.
    await fake.run(recordOps, {
      userId: "u1", projectId, source: "cursor", now: 40,
      call: { repo: { ...REPO, branch: "fresh" }, baseRevision: 1, ops: [{ type: "constraint.add", text: "No new dependencies" }] },
    });
    expect((await pulse()).latestCheckpoint?.unsealed).toBe(false);
    if (main) fake.edit(main, { receivedAt: 50, capturedAt: 50 });
    else await checkpoint("main", 50);
    await checkpoint("newer", 60);
    expect((await pulse()).latestCheckpoint).toMatchObject({ branch: "main", unsealed: true });
  });

  it("returns latestDelivery verdict and latestCheckpoint in getForProject", async () => {
    const fake = new FakeConvex();
    const projectId = await seedProject(fake, "on");

    await asUser(fake, "u1", seed, { projectId, goal: "Ship Pulse", nextAction: "Wire UI" });
    const delivery = await fake.run(deliver, {
      userId: "u1",
      projectId,
      destinationProjectId: projectId,
      destination: "claude-code",
      currentRepo: REPO,
      result: "prepared",
      now: 60,
    });
    await fake.run(handlerOf(recordForUser), {
      userId: "u1", receiptId: delivery.receiptId, report: { kind: "behind", stop: true, behind: 2 }, now: 61,
    });
    await fake.seed("handoffCheckpoints", {
      userId: "u1",
      projectId,
      repository: "litterthanlit/hypher",
      branch: "main",
      commit: "abc1234",
      treeHash: "t1",
      dirty: true,
      changedFiles: ["src/app.tsx"],
      evidence: [{ command: "npm test", exitCode: 0, tree: "t1", capturedBy: "hook", capturedAt: 70 }],
      capturedAt: 70,
      receivedAt: 75,
      event: "PostToolUse",
      source: "claude-code",
    });

    const view = await asUser(fake, "u1", getLedgerForProject, { projectId });
    expect(view.latestDelivery).toMatchObject({ destination: "claude-code", result: "prepared" });
    const html = renderToStaticMarkup(createElement(PulseWritebackStatus, {
      latestDelivery: view.latestDelivery, latestCheckpoint: view.latestCheckpoint, latestHandoffAt: 60,
    }));
    expect(html).toContain("pulse-verdict-badge--stop");
    expect(html).toContain("behind");
    expect(html).toContain("Unsealed checkpoint");
    expect(view.latestCheckpoint).toMatchObject({
      branch: "main",
      dirty: true,
      changedFilesCount: 1,
      event: "PostToolUse",
    });
    expect(view.latestCheckpoint.evidence).toHaveLength(1);
  });

  it("searchLedger matches active decisions, constraints, and goals while skipping retired items and other users", async () => {
    const fake = new FakeConvex();
    const projectId = await seedProject(fake, "on");

    await asUser(fake, "u1", seed, {
      projectId,
      goal: "Ship OAuth PKCE hardening",
      constraint: "Never widen OAuth scopes",
      decision: "Use Postgres queue workers",
      nextAction: "Verify PKCE refresh",
    });

    // Retire the constraint so it should no longer appear in active search.
    await asUser(fake, "u1", retire, { projectId, itemId: "c-1", reason: "Moved to spec" });

    const queueMatches = await asUser(fake, "u1", search, { query: "postgres" });
    expect(queueMatches).toHaveLength(1);
    expect(queueMatches[0]).toMatchObject({ projectId, kind: "decision", id: "d-1" });

    const oauthMatches = await asUser(fake, "u1", search, { query: "oauth" });
    expect(oauthMatches.map((m: any) => m.kind)).toEqual(["goal"]);

    const otherUserMatches = await asUser(fake, "u2", search, { query: "postgres" });
    expect(otherUserMatches).toHaveLength(0);
  });

  it("returns the newest 200 ledger items, searches newest items first, and picks the newest checkpoint across >20 branches", async () => {
    const fake = new FakeConvex();
    const projectId = await seedProject(fake, "on");

    // Seed 210 ledger items directly (seq 1..210) so oldest-200 queries would miss d-201..d-210.
    for (let i = 1; i <= 210; i++) {
      await fake.seed("ledgerItems", {
        userId: "u1",
        projectId,
        displayId: `d-${i}`,
        kind: "decision",
        text: i === 210 ? "Newest architecture decision zebra-210" : `Old decision ${i}`,
        status: "approved",
        origin: "human",
        sourceRefs: [],
        supersededBy: [],
        disputedWith: [],
        branch: "main",
        seq: i,
        revision: i,
      });
    }

    // Seed 25 checkpoints across alphabetically earlier branches + one newest branch "z-latest".
    for (let i = 1; i <= 24; i++) {
      const label = `a-branch-${String(i).padStart(2, "0")}`;
      await fake.seed("handoffCheckpoints", {
        userId: "u1",
        projectId,
        repository: "litterthanlit/hypher",
        branch: label,
        commit: `c${i}`,
        treeHash: `t${i}`,
        dirty: false,
        changedFiles: [],
        capturedAt: 100 + i,
        receivedAt: 100 + i,
        event: "Stop",
        source: "codex",
      });
    }
    await fake.seed("handoffCheckpoints", {
      userId: "u1",
      projectId,
      repository: "litterthanlit/hypher",
      branch: "z-latest",
      commit: "cz999",
      treeHash: "tz999",
      dirty: true,
      changedFiles: ["src/index.ts"],
      capturedAt: 9999,
      receivedAt: 9999,
      event: "PostToolUse",
      source: "claude-code",
    });

    const view = await asUser(fake, "u1", getLedgerForProject, { projectId });
    expect(view.items).toHaveLength(200);
    expect(view.items[0].id).toBe("d-210");
    expect(view.items[view.items.length - 1].id).toBe("d-11");
    expect(view.latestCheckpoint).toMatchObject({
      branch: "z-latest",
      commit: "cz999",
      receivedAt: 9999,
    });

    const matches = await asUser(fake, "u1", search, { query: "zebra-210", projectId });
    expect(matches).toHaveLength(1);
    expect(matches[0]).toMatchObject({ id: "d-210", text: "Newest architecture decision zebra-210" });
  });

  it("dismisses non-item retire and amend disputes without retiring the standing constraint or approved decision", async () => {
    const fake = new FakeConvex();
    const projectId = await seedProject(fake, "on");

    const seeded = await asUser(fake, "u1", seed, {
      projectId,
      constraint: "Never upload source code",
      decision: "Use opaque tokens",
    });
    expect(seeded.ok).toBe(true);

    // Agent proposes retiring human c-1 AND amending approved d-1 -> two non-item disputes!
    const agentAttempt = await fake.run(recordOps, {
      userId: "u1",
      projectId,
      source: "claude-code",
      now: 40,
      call: {
        baseRevision: seeded.revision,
        idempotencyKey: "agent-non-item-dispute",
        repo: REPO,
        ops: [
          { type: "constraint.retire", id: "c-1", reason: "Easier debugging" },
          { type: "decision.amend", id: "d-1", reason: "Agent prefers JWT rationale" },
        ],
      },
    });
    expect(agentAttempt.ok).toBe(true);

    const before = await asUser(fake, "u1", getLedgerForProject, { projectId });
    expect(before.disputes).toHaveLength(2);
    expect(typeof before.renderedBrief).toBe("string");

    const dismissC1 = await asUser(fake, "u1", resolve, {
      projectId,
      subject: "c-1",
      action: "retire_candidates",
      reason: "Rule stands",
    });
    expect(dismissC1.ok).toBe(true);

    const dismissD1 = await asUser(fake, "u1", resolve, {
      projectId,
      subject: "d-1",
      action: "retire_candidates",
      reason: "Keep original rationale",
    });
    expect(dismissD1.ok).toBe(true);

    const after = await asUser(fake, "u1", getLedgerForProject, { projectId });
    expect(after.disputes).toHaveLength(0);
    expect(after.items.find((i: any) => i.id === "c-1")?.status).not.toBe("retired");
    expect(after.items.find((i: any) => i.id === "d-1")?.status).toBe("approved");
  });

  it("preserves active c-1 when >200 retired items exist, skips mode-off projects in search, and supports multi-word + includeRetired search", async () => {
    const fake = new FakeConvex();
    const projectId = await seedProject(fake, "on");
    const shadowProjectId = await fake.seed("objects", {
      userId: "u1",
      kind: "project",
      name: "ShadowProj",
      createdAt: 2,
      modifiedAt: 2,
    });
    await fake.run(setLedgerMode, { userId: "u1", projectId: shadowProjectId, mode: "shadow", now: 10 });
    await fake.seed("ledgerItems", {
      userId: "u1",
      projectId: shadowProjectId,
      displayId: "d-1",
      kind: "decision",
      text: "Shadow secret canary item",
      status: "reported",
      origin: "agent",
      sourceRefs: [],
      supersededBy: [],
      disputedWith: [],
      branch: "main",
      seq: 1,
      revision: 1,
    });

    // c-1 at seq 1 is active; d-2..d-220 are retired!
    await fake.seed("ledgerItems", {
      userId: "u1",
      projectId,
      displayId: "c-1",
      kind: "constraint",
      text: "Original standing OAuth constraint",
      status: "reported",
      origin: "human",
      sourceRefs: [],
      supersededBy: [],
      disputedWith: [],
      branch: "main",
      seq: 1,
      revision: 1,
    });
    for (let i = 2; i <= 220; i++) {
      await fake.seed("ledgerItems", {
        userId: "u1",
        projectId,
        displayId: `d-${i}`,
        kind: "decision",
        text: `Retired historical experiment ${i}`,
        status: "retired",
        retiredReason: "Obsolete",
        origin: "agent",
        sourceRefs: [],
        supersededBy: [],
        disputedWith: [],
        branch: "main",
        seq: i,
        revision: i,
      });
    }

    const view = await asUser(fake, "u1", getLedgerForProject, { projectId });
    expect(view.items.some((i: any) => i.id === "c-1")).toBe(true);

    // Shadow project items never leak into searchLedger
    expect(await asUser(fake, "u1", search, { query: "canary" })).toHaveLength(0);

    // Multi-word out-of-order token query matches active c-1
    const multi = await asUser(fake, "u1", search, { query: "constraint oauth" });
    expect(multi.map((m: any) => m.id)).toContain("c-1");

    // includeRetired finds retired decisions when asked, and omits them by default
    expect(await asUser(fake, "u1", search, { query: "historical experiment 220" })).toHaveLength(0);
    const withRetired = await asUser(fake, "u1", search, { query: "historical experiment 220", includeRetired: true });
    expect(withRetired).toHaveLength(1);
    expect(withRetired[0]).toMatchObject({ id: "d-220", status: "retired" });
  });
});

describe("Pulse unpin", () => {
  it("keeps an approval backed by another pin when duplicate captures were merged", async () => {
    const fake = new FakeConvex();
    const projectId = await seedProject(fake);
    const capture = {
      projectId, kind: "note", content: "Keep guest checkout", captureType: "decision",
      pinnedAsDecision: true, createdAt: 11, modifiedAt: 11,
    };
    const first = await asUser(fake, "u1", handlerOf(put), capture);
    const second = await asUser(fake, "u1", handlerOf(put), capture);
    const unpin = (id: string) => asUser(fake, "u1", handlerOf(put), { ...capture, id, pinnedAsDecision: false });
    await unpin(second);
    const view = await asUser(fake, "u1", getLedgerForProject, { projectId });
    expect(view.items).toMatchObject([{ approvedVia: first, status: "approved" }]);
    await unpin(first);
    const after = await asUser(fake, "u1", getLedgerForProject, { projectId });
    expect(after.items).toMatchObject([{ approvedVia: null, status: "reported" }]);
  });

  for (const source of ["capture", "agent"] as const) {
    it(`removes only the approval of the ${source} decision on the next resume`, async () => {
      const fake = new FakeConvex();
      const projectId = await seedProject(fake);
      const text = "Keep guest checkout";
      if (source === "capture") {
        await asUser(fake, "u1", handlerOf(put), {
          projectId, kind: "note", content: text, captureType: "decision", pinnedAsDecision: true, createdAt: 11, modifiedAt: 11,
        });
      } else {
        await fake.run(recordOps, {
          userId: "u1", projectId, source: "codex", now: 11,
          call: { baseRevision: 0, idempotencyKey: "guest", repo: REPO, ops: [
            { type: "decision.add", text, reason: "Avoid signup friction" },
          ] },
        });
        await asUser(fake, "u1", approve, { projectId, itemId: "d-1" });
      }
      const read = () => asUser(fake, "u1", getLedgerForProject, { projectId });
      const resume = () => fake.run(deliver, {
        userId: "u1", projectId, destinationProjectId: projectId, destination: "codex",
        currentRepo: REPO, result: "prepared", now: 50,
      });
      const original = (await read()).items[0];
      expect(original.status).toBe("approved");
      expect((await resume()).ledgerNote).toContain("approved; pinned decision");
      const pin = (value: boolean) => asUser(fake, "u1", handlerOf(patchCaptureMetadata), {
        id: original.approvedVia, pinnedAsDecision: value, timestamp: 30,
      });
      await pin(false);
      expect((await read()).items).toMatchObject([{
        id: original.id, status: "reported", approvedVia: null, text, reason: original.reason, origin: original.origin,
      }]);
      const afterUnpin = await read();
      expect(afterUnpin.renderedBrief).not.toContain("approved; pinned decision");
      await pin(false);
      expect((await read()).revision).toBe(afterUnpin.revision);
      const next = await resume();
      expect(next.proposal.decisions[0].decision).toBe(text);
      expect(next.proposal.decisions[0].status).not.toBe("approved");
      expect(next.ledgerNote).not.toContain("approved; pinned decision");
      await pin(true);
      expect((await resume()).ledgerNote).toContain("approved; pinned decision");
    });
  }
});

it("copies the selected workstream after a newer save on another branch", async () => {
  const fake = new FakeConvex();
  const projectId = await seedProject(fake);
  for (const [baseRevision, branch] of ["pears", "plums"].entries()) {
    const saved = await fake.run(recordOps, {
      userId: "u1", projectId, source: "codex", now: 100 + baseRevision,
      call: { repo: { ...REPO, branch }, baseRevision, idempotencyKey: "save-" + branch,
        ops: [{ type: "seal", goal: "Ship " + branch, nextAction: "Test " + branch }] },
    });
    expect(saved.ok).toBe(true);
  }
  const latest = await asUser(fake, "u1", getLedgerForProject, { projectId });
  expect(latest.renderedBrief).toContain("Ship plums");
  const selected = await asUser(fake, "u1", getLedgerForProject, { projectId, branch: "pears" });
  const resumed = await fake.run(deliver, {
    userId: "u1", projectId, destinationProjectId: projectId, destination: "codex",
    currentRepo: { ...REPO, branch: "pears" }, result: "prepared", now: 200,
  });
  expect(resumed.proposal.goal).toBe("Ship pears");
  expect(selected.renderedBrief).toContain(resumed.proposal.goal);
  expect(selected.renderedBrief).toContain(resumed.proposal.nextAction);
  expect(selected.renderedBrief).not.toContain("Ship plums");
});

it("compares the checkpoint receipt with the seal on its own branch despite client clock skew", async () => {
  const fake = new FakeConvex();
  const projectId = await seedProject(fake);
  const sealBranch = (branch: string, baseRevision: number, now: number) => fake.run(recordOps, {
    userId: "u1", projectId, source: "codex", now,
    call: { repo: { ...REPO, branch }, baseRevision, idempotencyKey: "seal-" + now,
      ops: [{ type: "seal", goal: "Ship " + branch, nextAction: "Test " + branch }] },
  });
  const read = () => fake.run(deliver, {
    userId: "u1", projectId, destinationProjectId: projectId, destination: "codex",
    currentRepo: REPO, result: "prepared", now: 500,
  });
  expect((await sealBranch("main", 0, 100)).ok).toBe(true);
  await fake.seed("handoffCheckpoints", {
    ...REPO, userId: "u1", projectId, capturedAt: 50, receivedAt: 200, source: "codex",
    treeHash: "a".repeat(40), event: "Stop", changedFiles: ["app.ts"],
  });
  expect((await sealBranch("side", 1, 300)).ok).toBe(true);
  expect((await read()).checkpoint).toMatchObject({ branch: "main", capturedAt: 50 });
  expect((await sealBranch("main", 2, 400)).ok).toBe(true);
  const after = await read();
  expect(after.ok).toBe(true);
  expect(after.checkpoint).toBeUndefined();
});
