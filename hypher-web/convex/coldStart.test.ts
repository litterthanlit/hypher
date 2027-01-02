/**
 * Pilot Fix #1 — Cold start (docs/PRODUCT.md#pilot-fixes, docs/PLAN.md#known-gaps).
 *
 * Covers both ordinary web capture (`objects.put`) and the first-use form (`seedColdStart`)
 * before any agent seal, with the decision ledger both `off` and `on`:
 * - A constraint ("Don't widen OAuth") reaches a fresh agent on `deliverForUser`.
 * - No approval, branch, commit, or false Git stop is invented.
 * - A later real handoff retains its own Git identity and checks.
 * - Existing handoffs are preserved when a later web capture arrives.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { FakeConvex } from "../shared/ledgerFakeConvex";
import { buildSealProposal } from "../shared/handoffSeal";
import { assignToProject, listForProject, patchCaptureMetadata, put as putObject, remove } from "./objects";
import { seedColdStart } from "./ledgerHuman";
import { setMode } from "./ledger";
import { commitForUser, deliverForUser } from "./structuredHandoffs";
import { recordOpsForUser } from "./ledgerApi";
import { formatHandoffResumeResult } from "../src/lib/mcpTools";
import { truthCheck, worktreeTreeHash } from "../../packages/hypher-git/index.mjs";

type Handler = (ctx: any, args: any) => Promise<any>;
const handlerOf = (fn: unknown) => (fn as { _handler: Handler })._handler;

const put = handlerOf(putObject);
const seed = handlerOf(seedColdStart);
const setLedgerMode = handlerOf(setMode);
const deliver = handlerOf(deliverForUser);
const save = handlerOf(commitForUser);
const recordOps = handlerOf(recordOpsForUser);

function asUser(fake: FakeConvex, userId: string, fn: Handler, args: Record<string, unknown>) {
  return fake.run(
    (ctx) =>
      fn(
        {
          ...ctx,
          auth: { getUserIdentity: async () => ({ subject: userId }) },
        },
        args,
      ),
    {},
  );
}

function makeCleanCheckout(repository: string, branch = "feat/oauth") {
  const dir = mkdtempSync(path.join(os.tmpdir(), "hypher-cold-start-"));
  const run = (...args: string[]) =>
    execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  run("init", "-q", "-b", branch);
  run("config", "user.name", "Test");
  run("config", "user.email", "test@example.com");
  run("remote", "add", "origin", `git@github.com:${repository}.git`);
  writeFileSync(path.join(dir, "README.md"), "# demo\n");
  run("add", "-A");
  run("commit", "-q", "-m", "init");
  const commit = run("rev-parse", "HEAD");
  const tree = worktreeTreeHash(dir) as string;
  return {
    dir,
    branch,
    commit,
    tree,
    currentRepo: {
      repository,
      branch,
      commit,
      dirty: false,
      dirtyFingerprint: `tree:${tree}`,
    },
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

async function createLinkedProject(fake: FakeConvex, mode: "off" | "on", repository = "acme/oauth-app") {
  const projectId = await fake.seed("objects", {
    userId: "u1",
    kind: "project",
    name: "OAuth App",
    githubRepo: repository,
    createdAt: 1,
    modifiedAt: 1,
  });
  await fake.run(setLedgerMode, { userId: "u1", projectId, mode, now: 5 });
  return projectId;
}

afterEach(() => {
  delete process.env.HYPHER_NEW_PROJECT_LEDGER_MODE;
});

describe("Cold start before first handoff (objects.put and seedColdStart, ledger off and on)", () => {
  for (const mode of ["off", "on"] as const) {
    for (const entryPath of ["objects.put", "seedColdStart"] as const) {
      it(`delivers "Don't widen OAuth" via ${entryPath} with ledger ${mode} without fabricated Git baseline, invented approval, or false stop`, async () => {
        const repo = makeCleanCheckout("acme/oauth-app", "feat/oauth");
        try {
          const fake = new FakeConvex();
          const projectId = await createLinkedProject(fake, mode, "acme/oauth-app");

          if (entryPath === "objects.put") {
            await asUser(fake, "u1", put, {
              kind: "note",
              projectId: String(projectId),
              content: "Shipped the gate. Empty state still broken. Don't widen OAuth.",
              createdAt: 10,
              modifiedAt: 10,
            });
          } else {
            const seeded = await asUser(fake, "u1", seed, {
              projectId,
              constraint: "Don't widen OAuth",
            });
            expect(seeded.ok).toBe(true);
          }

          const delivered = await fake.run(deliver, {
            userId: "u1",
            projectId,
            destinationProjectId: projectId,
            destination: "claude-code",
            currentRepo: repo.currentRepo,
            result: "prepared",
            now: 20,
          });

          expect(delivered.ok).toBe(true);
          expect(delivered.code).toBe("prepared");

          // Constraint must reach the agent in structured proposal and rendered note text.
          const constraints: string[] = delivered.proposal?.constraints ?? [];
          expect(constraints.some((c) => /don't widen oauth/i.test(c))).toBe(true);
          const rendered = formatHandoffResumeResult(delivered).content[0].text;
          expect(rendered).toMatch(/Don't widen OAuth/i);

          // No invented approval.
          const decisions = delivered.proposal?.decisions ?? [];
          expect(decisions.some((d: any) => d.status === "approved")).toBe(false);
          expect(rendered).not.toMatch(/approved; pinned decision/i);

          // No invented branch ("main") or fabricated commit ("0000000").
          expect(delivered.repoSnapshot?.branch).not.toBe("main");
          expect(delivered.repoSnapshot?.commit).not.toBe("0000000");
          expect(delivered.repoMatch).toBe(true);
          expect(rendered).not.toContain("0000000");
          expect(rendered).not.toMatch(/handoff recorded main/i);
          expect(rendered).not.toMatch(/Workstream: branch/i);

          // Local Git truth check must NOT falsely stop on a clean checkout.
          const verdict = truthCheck(repo.dir, delivered.proposal.repo);
          expect(verdict.stop).toBe(false);
          expect(verdict.kind).toBe("no-baseline");
          expect(verdict.commitMissing).toBeUndefined();
          expect(verdict.branchNote).toBeUndefined();

          // A mismatched repository MUST still stop.
          const wrongRepoVerdict = truthCheck(repo.dir, {
            ...delivered.proposal.repo,
            repository: "acme/different-repo",
          });
          expect(wrongRepoVerdict.kind).toBe("wrong-repository");
          expect(wrongRepoVerdict.stop).toBe(true);

          // A later real handoff must succeed and retain its own Git identity and checks.
          const checkEvidence = {
            command: "npm test",
            exitCode: 0,
            tree: repo.tree,
            capturedBy: "agent" as const,
            capturedAt: 25,
          };
          if (mode === "on") {
            const saved = await fake.run(recordOps, {
              userId: "u1",
              projectId,
              source: "claude-code",
              now: 30,
              call: {
                baseRevision: delivered.revision,
                idempotencyKey: `real-seal-${entryPath}-${mode}`,
                repo: repo.currentRepo,
                ops: [
                  { type: "decision.add", text: "Use PKCE for native auth", reason: "No client secret on device" },
                  { type: "evidence.record", command: checkEvidence.command, exitCode: checkEvidence.exitCode, tree: checkEvidence.tree, capturedAt: checkEvidence.capturedAt },
                  { type: "seal", goal: "Finish OAuth callback", nextAction: "Add refresh token tests" },
                ],
              },
            });
            expect(saved.ok).toBe(true);
          } else {
            const saved = await fake.run(save, {
              userId: "u1",
              projectId,
              source: "claude-code",
              title: "OAuth callback handoff",
              body: "Real first handoff after cold start.",
              expectedBaseRevision: delivered.revision,
              idempotencyKey: `real-seal-${entryPath}-${mode}`,
              now: 30,
              proposal: {
                schemaVersion: 1,
                goal: "Finish OAuth callback",
                constraints: delivered.proposal.constraints,
                decisions: [{ decision: "Use PKCE for native auth", reason: "No client secret on device" }],
                completed: ["Wired callback route"],
                unverified: ["Refresh token tests"],
                blockers: [],
                nextAction: "Add refresh token tests",
                sources: [{ ref: "claude-session-1", kind: "agent_report" }],
                repo: repo.currentRepo,
                evidence: [checkEvidence],
              },
            });
            expect(saved.ok).toBe(true);
          }

          const afterSeal = await fake.run(deliver, {
            userId: "u1",
            projectId,
            destinationProjectId: projectId,
            destination: "codex",
            currentRepo: repo.currentRepo,
            result: "prepared",
            now: 40,
          });
          expect(afterSeal.ok).toBe(true);
          expect(afterSeal.repoSnapshot.branch).toBe("feat/oauth");
          expect(afterSeal.repoSnapshot.commit).toBe(repo.commit);
          expect(afterSeal.proposal.evidence).toEqual([checkEvidence]);
          expect(afterSeal.proposal.constraints.some((c: string) => /don't widen oauth/i.test(c))).toBe(true);

          const postSealVerdict = truthCheck(repo.dir, afterSeal.proposal.repo);
          expect(postSealVerdict.kind).toBe("identical");
          expect(postSealVerdict.stop).toBe(false);
        } finally {
          repo.cleanup();
        }
      });
    }
  }

  it("preserves an existing real handoff's Git identity and checks when a later web capture arrives", async () => {
    const repo = makeCleanCheckout("acme/oauth-app", "feat/existing");
    try {
      for (const mode of ["off", "on"] as const) {
        const fake = new FakeConvex();
        const projectId = await createLinkedProject(fake, mode, "acme/oauth-app");
        const checkEvidence = {
          command: "npm run lint",
          exitCode: 0,
          tree: repo.tree,
          capturedBy: "agent" as const,
          capturedAt: 15,
        };
        const first = await fake.run(save, {
          userId: "u1",
          projectId,
          source: "claude-code",
          title: "Existing feature handoff",
          body: "Existing feature handoff body.",
          expectedBaseRevision: 0,
          idempotencyKey: `existing-${mode}`,
          now: 20,
          proposal: {
            schemaVersion: 1,
            goal: "Ship existing feature",
            constraints: ["Keep API backward compatible"],
            decisions: [{ decision: "Keep REST endpoint", reason: "Clients depend on it" }],
            completed: ["Added handler"],
            unverified: [],
            blockers: [],
            nextAction: "Run integration tests",
            sources: [{ ref: "session-1", kind: "agent_report" }],
            repo: repo.currentRepo,
            evidence: [checkEvidence],
          },
        });
        expect(first.ok).toBe(true);

        // Now add a web capture constraint after the real handoff already exists.
        await asUser(fake, "u1", put, {
          kind: "note",
          projectId: String(projectId),
          content: "Don't widen OAuth",
          createdAt: 25,
          modifiedAt: 25,
        });

        const delivered = await fake.run(deliver, {
          userId: "u1",
          projectId,
          destinationProjectId: projectId,
          destination: "codex",
          currentRepo: repo.currentRepo,
          result: "prepared",
          now: 30,
        });
        expect(delivered.ok).toBe(true);
        expect(delivered.repoSnapshot.branch).toBe("feat/existing");
        expect(delivered.repoSnapshot.commit).toBe(repo.commit);
        expect(delivered.proposal.evidence).toEqual([checkEvidence]);
        expect(truthCheck(repo.dir, delivered.proposal.repo)).toMatchObject({ kind: "identical", stop: false });
      }
    } finally {
      repo.cleanup();
    }
  });

  it("delivers full four-field seedColdStart (with pinned decision) and plain single-sentence constraint put without fabricated Git baseline", async () => {
    const repo = makeCleanCheckout("acme/oauth-app", "feat/cold-full");
    try {
      for (const mode of ["off", "on"] as const) {
        // 1. Plain single-sentence constraint via objects.put
        const fakePlain = new FakeConvex();
        const plainProjectId = await createLinkedProject(fakePlain, mode, "acme/oauth-app");
        await asUser(fakePlain, "u1", put, {
          kind: "note",
          projectId: String(plainProjectId),
          content: "Don't widen OAuth",
          createdAt: 10,
          modifiedAt: 10,
        });
        const plainDelivered = await fakePlain.run(deliver, {
          userId: "u1",
          projectId: plainProjectId,
          destinationProjectId: plainProjectId,
          destination: "codex",
          currentRepo: repo.currentRepo,
          result: "prepared",
          now: 20,
        });
        expect(plainDelivered.ok).toBe(true);
        expect(plainDelivered.proposal.constraints.some((c: string) => /don't widen oauth/i.test(c))).toBe(true);
        expect(plainDelivered.proposal.decisions.some((d: any) => d.status === "approved")).toBe(false);
        expect(truthCheck(repo.dir, plainDelivered.proposal.repo)).toMatchObject({ kind: "no-baseline", stop: false });

        // 2. Full four-field seedColdStart (goal, constraint, decision, nextAction)
        const fakeFull = new FakeConvex();
        const fullProjectId = await createLinkedProject(fakeFull, mode, "acme/oauth-app");
        const seeded = await asUser(fakeFull, "u1", seed, {
          projectId: fullProjectId,
          goal: "Ship OAuth callback",
          constraint: "Don't widen OAuth",
          decision: "Keep PKCE only",
          nextAction: "Add callback integration test",
        });
        expect(seeded.ok).toBe(true);
        const fullDelivered = await fakeFull.run(deliver, {
          userId: "u1",
          projectId: fullProjectId,
          destinationProjectId: fullProjectId,
          destination: "claude-code",
          currentRepo: repo.currentRepo,
          result: "prepared",
          now: 20,
        });
        expect(fullDelivered.ok).toBe(true);
        const text = formatHandoffResumeResult(fullDelivered).content[0].text;
        expect(text).toContain("Ship OAuth callback");
        expect(text).toContain("Don't widen OAuth");
        expect(text).toContain("Keep PKCE only");
        expect(text).toContain("Add callback integration test");
        expect(text).not.toContain("0000000");
        expect(text).not.toMatch(/Workstream: branch/i);
        // Decision came from an explicit builder pin in seedColdStart -> genuinely approved.
        expect(fullDelivered.proposal.decisions.some((d: any) => d.decision === "Keep PKCE only" && d.status === "approved")).toBe(true);
        expect(truthCheck(repo.dir, fullDelivered.proposal.repo)).toMatchObject({ kind: "no-baseline", stop: false });
      }
    } finally {
      repo.cleanup();
    }
  });
});

for (const mode of ["off", "on"] as const) {
  it(`keeps excluded capture text out of every cold-start field with ledger ${mode}`, async () => {
    const fake = new FakeConvex();
    const projectId = await createLinkedProject(fake, mode);
    const read = () => fake.run(deliver, {
      userId: "u1", projectId, destinationProjectId: projectId, destination: "codex",
      currentRepo: { repository: "acme/oauth-app", branch: "main", commit: "abcdef1", dirty: false },
      result: "prepared", now: 20,
    });
    await asUser(fake, "u1", put, {
      kind: "note", projectId, content: "Don't share private-canary.", excludeFromPackets: true,
      createdAt: 10, modifiedAt: 10,
    });
    const empty = await read();
    expect(empty.code).toBe(mode === "on" ? "prepared" : "no-handoff");
    expect(JSON.stringify(empty)).not.toContain("private-canary");
    await asUser(fake, "u1", put, {
      kind: "note", projectId, content: "Don't widen OAuth.", createdAt: 11, modifiedAt: 11,
    });
    const result = await read();
    expect(result.proposal.constraints.join(" ")).toContain("OAuth");
    expect(JSON.stringify(result)).not.toContain("private-canary");
  });
}

for (const mode of ["off", "on"] as const) {
  it(`excludes a previously seeded constraint without losing the goal with ledger ${mode}`, async () => {
    const fake = new FakeConvex();
    const projectId = await createLinkedProject(fake, mode);
    await asUser(fake, "u1", seed, { projectId, goal: "Ship checkout", constraint: "Never share private-canary" });
    const capture = fake.rows("objects").find((row) => row.tags?.includes("constraint"))!;
    await asUser(fake, "u1", handlerOf(patchCaptureMetadata), {
      id: capture._id, timestamp: 30, excludeFromPackets: true,
    });
    const read = () => fake.run(deliver, {
      userId: "u1", projectId, destinationProjectId: projectId, destination: "codex",
      currentRepo: { repository: "acme/oauth-app", branch: "main", commit: "abcdef1", dirty: false },
      result: "prepared", now: 40,
    });
    const result = await read();
    expect(JSON.stringify(result)).not.toContain("private-canary");
    expect(result.proposal?.goal).toBe("Ship checkout");
    await asUser(fake, "u1", handlerOf(remove), { id: capture._id });
    expect(JSON.stringify(await read())).not.toContain("private-canary");
  });
}

describe("Capture project isolation before the first agent save", () => {
  for (const mode of ["off", "on"] as const) {
    for (const route of ["assign", "put", "inbox"] as const) {
      for (const excluded of [true, false]) {
        it(`${route} removes an ${excluded ? "excluded" : "active"} capture from its old project with ledger ${mode}`, async () => {
          const fake = new FakeConvex();
          const a = await createLinkedProject(fake, mode);
          const b = await createLinkedProject(fake, mode, "acme/other");
          const read = (projectId: string, repository: string) => fake.run(deliver, {
            userId: "u1", projectId, destinationProjectId: projectId, destination: "codex",
            currentRepo: { repository, branch: "main", commit: "abcdef1", dirty: false },
            result: "prepared", now: 50,
          });
          const note = { kind: "note", createdAt: 10, modifiedAt: 10 };
          const id = await asUser(fake, "u1", put, {
            ...note, projectId: a, confirmedProjectId: a,
            content: "Never share private-canary.", excludeFromPackets: excluded,
          });
          if (route === "assign") {
            await asUser(fake, "u1", handlerOf(assignToProject), { id, projectId: b, timestamp: 30 });
          } else {
            await asUser(fake, "u1", put, {
              ...note, id, modifiedAt: 30, projectId: route === "inbox" ? null : b,
            });
          }
          expect(JSON.stringify(await read(a, "acme/oauth-app"))).not.toContain("private-canary");
          expect(fake.rows("objects").find(row => row._id === id)?.confirmedProjectId).not.toBe(a);
          const other = await read(b, "acme/other");
          expect(JSON.stringify(other).includes("private-canary")).toBe(!excluded && route !== "inbox");
        });
      }
    }
  }

  it("preserves a constraint backed by another capture until its last source leaves", async () => {
    const fake = new FakeConvex();
    const projectId = await createLinkedProject(fake, "on");
    const add = () => asUser(fake, "u1", put, {
      kind: "note", createdAt: 10, modifiedAt: 10, projectId, content: "Never drop checkout.",
    });
    const first = await add();
    const second = await add();
    const move = (id: string) => asUser(fake, "u1", put, {
      id, kind: "note", createdAt: 10, modifiedAt: 20, projectId: null,
    });
    const active = () => fake.rows("ledgerItems").filter(row => row.status !== "retired");
    await move(first);
    expect(active()).toHaveLength(1);
    await move(second);
    expect(active()).toHaveLength(0);
  });

  it("rejects mismatched destination projects before returning initial memory", async () => {
    const fake = new FakeConvex();
    const projectId = await createLinkedProject(fake, "off");
    const destinationProjectId = await createLinkedProject(fake, "off", "acme/other");
    await asUser(fake, "u1", seed, { projectId, goal: "Ship checkout" });
    const result = await fake.run(deliver, {
      userId: "u1", projectId, destinationProjectId, destination: "codex",
      currentRepo: { repository: "acme/oauth-app", branch: "main", commit: "abcdef1", dirty: false },
      result: "prepared", now: 50,
    });
    expect(result.code).toBe("wrong-project");
    expect(result.proposal).toBeUndefined();
  });
});

it("deleting one source preserves the remaining constraint", async () => {
  const fake = new FakeConvex();
  const projectId = await createLinkedProject(fake, "on");
  const add = () => asUser(fake, "u1", put, {
    kind: "note", createdAt: 10, modifiedAt: 10, projectId, content: "Never drop checkout.",
  });
  const first = await add();
  const second = await add();
  await asUser(fake, "u1", handlerOf(remove), { id: first });
  expect(fake.rows("ledgerItems").filter(row => row.status !== "retired")).toHaveLength(1);
  await asUser(fake, "u1", handlerOf(remove), { id: second });
  expect(fake.rows("ledgerItems").filter(row => row.status !== "retired")).toHaveLength(0);
});

it("keeps a capture and its approval in place when the destination is invalid", async () => {
  const fake = new FakeConvex();
  const projectId = await createLinkedProject(fake, "on");
  await asUser(fake, "u1", seed, { projectId, decision: "Use guest checkout" });
  const pin = fake.rows("objects").find(row => row.pinnedAsDecision)!;
  const before = fake.dump();
  await expect(asUser(fake, "u1", put, {
    id: pin._id, kind: "note", projectId: pin._id, createdAt: 10, modifiedAt: 20,
  })).rejects.toThrow("Invalid project");
  expect(fake.dump()).toEqual(before);
});

it("moving a pinned decision retires it only in its original project", async () => {
  const fake = new FakeConvex();
  const a = await createLinkedProject(fake, "on");
  const b = await createLinkedProject(fake, "on", "acme/other");
  await asUser(fake, "u1", seed, { projectId: a, decision: "Use guest checkout" });
  const pin = fake.rows("objects").find(row => row.pinnedAsDecision)!;
  await asUser(fake, "u1", handlerOf(assignToProject), { id: pin._id, projectId: b, timestamp: 30 });
  const items = fake.rows("ledgerItems");
  expect(items.find(row => row.projectId === a)?.status).toBe("retired");
  expect(items.find(row => row.projectId === b)?.status).toBe("approved");
});

it("limits first-resume reads to this project and ignores other owners' rows", async () => {
  const fake = new FakeConvex();
  const projectId = await createLinkedProject(fake, "off");
  await asUser(fake, "u1", seed, { projectId, goal: "Ship checkout" });
  const read = () => fake.run(deliver, {
    userId: "u1", projectId, destinationProjectId: projectId, destination: "codex",
    currentRepo: { repository: "acme/oauth-app", branch: "main", commit: "abcdef1", dirty: false },
    result: "prepared", now: 50,
  });
  const row = { kind: "note", content: "Foreign decision", pinnedAsDecision: true, createdAt: 1, modifiedAt: 1 };
  await fake.seed("objects", { ...row, projectId, userId: "u2" });
  const before = await read();
  expect(before.proposal.goal).toBe("Ship checkout");
  expect(JSON.stringify(before)).not.toContain("Foreign decision");
  const reads = fake.lastRun.reads.objects;
  const other = await createLinkedProject(fake, "off", "acme/other");
  await fake.seed("objects", { ...row, projectId: other, userId: "u1" });
  expect(await read()).toEqual(before);
  expect(fake.lastRun.reads.objects).toBe(reads);
});

async function captureSession(mode: "on" | "off") {
  const fake = new FakeConvex();
  const projectId = await createLinkedProject(fake, mode);
  const repo = { repository: "acme/oauth-app", branch: "main", commit: "abcdef1", dirty: false };
  let now = Date.now();
  const note = (content: string, extra = {}) => asUser(fake, "u1", put, {
    kind: "note", projectId, content, createdAt: now, modifiedAt: ++now, ...extra,
  });
  const patch = (id: string, extra: object) => asUser(fake, "u1", handlerOf(patchCaptureMetadata), {
    id, timestamp: ++now, ...extra,
  });
  const read = () => fake.run(deliver, {
    userId: "u1", projectId, destinationProjectId: projectId, destination: "codex",
    currentRepo: repo, result: "prepared", now: ++now,
  });
  const seal = async (result: any, includeDecision = true) => {
    const built = buildSealProposal({
      prior: result.proposal ?? null, repo, sessionRef: "session-" + ++now,
      seal: { goal: "Ship checkout", nextAction: "Test checkout",
        decisions: includeDecision ? [{ decision: "Keep guests", why: "Reduce friction" }] : [] },
    });
    if (!built.ok) throw new Error(built.error);
    const saved = await fake.run(save, {
      userId: "u1", projectId, source: "codex", expectedBaseRevision: result.revision ?? 0,
      title: "Save", body: "Progress", idempotencyKey: "save-" + ++now, now,
      proposal: built.proposal,
    });
    expect(saved.ok, saved.error).toBe(true);
  };
  return { fake, note, read, patch, seal, start: (fields: object) => asUser(fake, "u1", seed, { projectId, ...fields }) };
}

for (const mode of ["off", "on"] as const) {
  describe("Current capture guidance with ledger " + mode, () => {
    it("replaces edited text on first resume", async () => {
      const w = await captureSession(mode);
      const id = await w.note("Don't use Acorn.");
      await w.note("Don't use Birch.", { id });
      const result = await w.read();
      expect(JSON.stringify(result)).not.toContain("Acorn");
      expect(result.proposal.constraints.join(" ")).toContain("Birch");
    });

    it("keeps explicit Pulse constraints and the builder's next action", async () => {
      const w = await captureSession(mode);
      await w.start({ goal: "Ship checkout", nextAction: "Add callback tests" });
      await w.note("EU data residency required.", { source: "pulse-quick-capture", tags: ["constraint"] });
      await w.note("No progress today.");
      const result = await w.read();
      expect(result.proposal.constraints).toContain("EU data residency required.");
      expect(result.proposal.nextAction).toBe("Add callback tests");
    });

    it("withdraws a stale pin before the next save", async () => {
      const w = await captureSession(mode);
      await w.start({ decision: "Keep Acorn", goal: "Ship checkout" });
      const pin = w.fake.rows("objects").find(row => row.pinnedAsDecision)!;
      await w.patch(pin._id, { stale: true });
      const result = await w.read();
      expect(JSON.stringify(result)).not.toContain("Acorn");
      await w.seal(result);
    });
  });
}

it("approves the new decision when pinning a former constraint", async () => {
  const w = await captureSession("on");
  const id = await w.note("Don't require signup.");
  await w.patch(id, { pinnedAsDecision: true, captureType: "decision" });
  expect(w.fake.rows("handoffOps").at(-1)?.outcome).toMatchObject({ status: "applied" });
  expect((await w.read()).proposal.decisions).toContainEqual(expect.objectContaining({ status: "approved" }));
});

it("removes excluded guidance from a saved snapshot and allows another save", async () => {
  const w = await captureSession("off");
  const id = await w.note("Don't use Acorn.");
  await w.note("Don't use Birch.");
  await w.seal(await w.read());
  await w.patch(id, { excludeFromPackets: true });
  const result = await w.read();
  expect(JSON.stringify(result.proposal)).not.toContain("Acorn");
  expect(result.proposal.constraints.join(" ")).toContain("Birch");
  await w.seal(result);
});

it("allows a real decision after saving the generated empty decision", async () => {
  const w = await captureSession("off");
  await w.note("Don't widen OAuth.");
  await w.seal(await w.read(), false);
  await w.seal(await w.read());
});

it("withdraws a saved approval when the builder excludes its pin", async () => {
  const w = await captureSession("off");
  await w.start({ decision: "Keep Acorn", goal: "Ship checkout" });
  await w.seal(await w.read());
  const pin = w.fake.rows("objects").find(row => row.pinnedAsDecision)!;
  await w.patch(pin._id, { excludeFromPackets: true });
  const result = await w.read();
  expect(JSON.stringify(result.proposal)).not.toContain("Acorn");
  await w.seal(result);
});

it("returns no handoff when the sole pin is stale and accepts a fresh save", async () => {
  const w = await captureSession("off");
  await w.start({ decision: "Keep Acorn" });
  const pin = w.fake.rows("objects").find(row => row.pinnedAsDecision)!;
  await w.patch(pin._id, { stale: true });
  const result = await w.read();
  expect(result.code).toBe("no-handoff");
  expect(result.proposal).toBeUndefined();
  await w.seal(result);
});

describe("First-resume source capacity", () => {
  it("saves a first decision after eight ordinary notes and can save again", async () => {
    const w = await captureSession("off");
    for (let i = 0; i < 8; i++) await w.note("Working on task number " + i + ".");
    const initial = await w.read();
    expect(initial.ok).toBe(true);
    await w.seal(initial);
    const saved = await w.read();
    expect(saved.proposal.decisions[0].decision).toBe("Keep guests");
    expect(saved.proposal.sources).toContainEqual(expect.objectContaining({
      kind: "agent_report", ref: saved.proposal.decisions[0].sourceRefs[0],
    }));
    await w.seal(saved);
  });

  it("keeps an older constraint and pin ahead of unrelated notes so exclusion still works", async () => {
    const w = await captureSession("off");
    const constraint = await w.note("Don't use Acorn.");
    const pin = await w.note("Use guest checkout", { pinnedAsDecision: true });
    for (let i = 0; i < 10; i++) await w.note("Working on task number " + i + ".");
    const initial = await w.read();
    expect(initial.proposal.constraints).toContain("Don't use Acorn.");
    expect(initial.proposal.sources.map((s: { ref: string }) => s.ref)).toContain(constraint);
    await w.seal(initial);
    await w.patch(constraint, { excludeFromPackets: true });
    const saved = await w.read();
    expect(saved.proposal.constraints).not.toContain("Don't use Acorn.");
    expect(saved.proposal.decisions).toContainEqual(expect.objectContaining({
      decision: "Use guest checkout", status: "approved", sourceRefs: [pin],
    }));
    await w.seal(saved);
  });

  it("fits seven approved decisions and one new session decision", async () => {
    const w = await captureSession("off");
    const pins = [];
    for (let i = 0; i < 7; i++) pins.push(await w.note("Use option " + i, { pinnedAsDecision: true }));
    await w.note("Working on task number eight.");
    await w.seal(await w.read());
    const { proposal } = await w.read();
    expect(proposal.sources).toHaveLength(8);
    expect(proposal.decisions).toHaveLength(8);
    for (const id of pins) {
      expect(proposal.sources).toContainEqual({ kind: "capture", sourceId: id, ref: id });
      expect(proposal.decisions).toContainEqual(expect.objectContaining({ status: "approved", sourceRefs: [id] }));
    }
  });
});

it("saves a next action without displacing the eighth pinned decision", async () => {
  const w = await captureSession("off");
  for (let i = 0; i < 8; i++) await w.note("Use option " + i, { pinnedAsDecision: true });
  const initial = await w.read();
  expect(initial.proposal.decisions).toHaveLength(8);
  await w.seal(initial, false);
  const saved = await w.read();
  expect(saved.proposal.nextAction).toBe("Test checkout");
  expect(saved.proposal.decisions).toEqual(initial.proposal.decisions);
  expect(saved.proposal.sources).toEqual(initial.proposal.sources);
});

describe("A decision pinned after a save (ledger off)", () => {
  const pinned = { pinnedAsDecision: true, captureType: "decision" };
  const approved = (id: string, decision: string) =>
    expect.objectContaining({ decision, status: "approved", sourceRefs: [id] });
  const attempt = (w: Awaited<ReturnType<typeof captureSession>>, result: any, change: (proposal: any) => any) =>
    w.fake.run(save, {
      userId: "u1", projectId: w.fake.rows("objects")[0]._id, source: "codex", expectedBaseRevision: result.revision,
      title: "Save", body: "Progress", idempotencyKey: "attempt-" + Math.random(), now: Date.now(), proposal: change(result.proposal),
    });
  const started = async () => {
    const w = await captureSession("off");
    await w.note("Don't widen OAuth.");
    await w.seal(await w.read());
    return w;
  };

  it("reaches the next agent without another save", async () => {
    const w = await started();
    const created = await w.note("Proof comes first", pinned);
    const later = await w.note("Ask before spending");
    expect(JSON.stringify((await w.read()).proposal)).not.toContain("Ask before spending");
    await w.patch(later, pinned);
    const { proposal, revision } = await w.read();
    expect(revision).toBe(1);
    expect(proposal.decisions).toContainEqual(approved(created, "Proof comes first"));
    expect(proposal.decisions).toContainEqual(approved(later, "Ask before spending"));
    expect(proposal.decisions).toContainEqual(expect.objectContaining({ decision: "Keep guests" }));
  });

  it("is carried by the next save and stays after it", async () => {
    const w = await started();
    const id = await w.note("Proof comes first", pinned);
    await w.seal(await w.read(), false);
    expect(w.fake.rows("objects").find(row => row._id === id)?.pinAwaitingSave).toBe(false);
    expect((await w.read()).proposal.decisions.filter((d: any) => d.decision === "Proof comes first")).toEqual([approved(id, "Proof comes first")]);
  });

  it("is not lost when an agent that never saw it saves", async () => {
    const w = await started();
    const before = await w.read();
    const id = await w.note("Proof comes first", pinned);
    await w.seal(before, false);
    expect((await w.read()).proposal.decisions).toContainEqual(approved(id, "Proof comes first"));
  });

  it("disappears when it is unpinned before any save", async () => {
    const w = await started();
    const id = await w.note("Proof comes first", pinned);
    await w.patch(id, { pinnedAsDecision: false });
    const result = await w.read();
    expect(JSON.stringify(result.proposal)).not.toContain("Proof comes first");
    await w.seal(result, false);
  });

  it("approves the same words an agent had only reported", async () => {
    const w = await started();
    const id = await w.note("Keep guests", pinned);
    const result = await w.read();
    expect(result.proposal.decisions).toEqual([approved(id, "Keep guests")]);
    await w.seal(result, false);
    expect((await w.read()).proposal.decisions).toEqual([approved(id, "Keep guests")]);
  });

  it("can be replaced only by another approved decision, and then stays replaced", async () => {
    const w = await started();
    await w.note("Council first", pinned);
    const seen = await w.read();
    const swap = (decision: object) => (proposal: any) => ({
      ...proposal,
      decisions: [...proposal.decisions.filter((d: any) => d.decision !== "Council first"), { reason: "Changed", supersedes: "Council first", ...decision }],
    });
    const source = seen.proposal.sources.find((s: any) => s.kind === "agent_report").ref;
    expect(await attempt(w, seen, swap({ decision: "Agent idea", sourceRefs: [source] }))).toMatchObject({
      ok: false, error: expect.stringContaining("requires an approved, sourced decision"),
    });
    const id = await w.note("Proof first", pinned);
    const saved = await attempt(w, seen, (proposal) => ({
      ...swap({ decision: "Proof first", status: "approved", sourceRefs: [id] })(proposal),
      sources: [...proposal.sources, { ref: id, kind: "capture", sourceId: id }],
    }));
    expect(saved.ok, saved.error).toBe(true);
    const after = await w.read();
    expect(after.proposal.decisions.map((d: any) => d.decision)).toEqual(["Keep guests", "Proof first"]);
    await w.seal(after, false);
    expect((await w.read()).proposal.decisions.map((d: any) => d.decision)).toEqual(["Keep guests", "Proof first"]);
  });

  it("comes back when the person pins a replaced decision again", async () => {
    const w = await started();
    const old = await w.note("Council first", pinned);
    const id = await w.note("Proof first", pinned);
    const seen = await w.read();
    const saved = await attempt(w, seen, (proposal) => ({
      ...proposal,
      decisions: [
        ...proposal.decisions.filter((d: any) => !["Council first", "Proof first"].includes(d.decision)),
        { decision: "Proof first", reason: "Changed", status: "approved", sourceRefs: [id], supersedes: "Council first" },
      ],
    }));
    expect(saved.ok, saved.error).toBe(true);
    const unaware = await w.read();
    await w.patch(old, { pinnedAsDecision: false });
    await w.patch(old, pinned);
    await w.seal(unaware, false);
    const result = await w.read();
    expect(result.proposal.decisions).toContainEqual(approved(old, "Council first"));
    expect(result.proposal.decisions.every((d: any) => !d.supersedes)).toBe(true);
    await w.seal(result, false);
    expect((await w.read()).proposal.decisions).toContainEqual(approved(old, "Council first"));
  });

  it("takes the place of the oldest reported decision when the note is full, and the note still saves", async () => {
    const w = await started();
    const full = await w.read();
    const source = full.proposal.sources.find((s: any) => s.kind === "agent_report").ref;
    const filled = await attempt(w, full, (proposal) => ({
      ...proposal,
      decisions: [...proposal.decisions, ...Array.from({ length: 7 }, (_, i) => ({ decision: "Report " + i, reason: "Because", sourceRefs: [source] }))],
    }));
    expect(filled.ok, filled.error).toBe(true);
    const id = await w.note("Proof comes first", pinned);
    const result = await w.read();
    expect(result.proposal.decisions).toHaveLength(8);
    expect(result.proposal.decisions).toContainEqual(approved(id, "Proof comes first"));
    expect(JSON.stringify(result.proposal.decisions)).not.toContain("Keep guests");
    await w.seal(result, false);
    expect((await w.read()).proposal.decisions).toContainEqual(approved(id, "Proof comes first"));
  });

  it("shows when every source slot is taken, keeps the other decisions, and the note still saves", async () => {
    const w = await captureSession("off");
    for (const word of ["Acorn", "Birch", "Cedar"]) await w.note(`Don't use ${word}.`);
    await w.seal(await w.read());
    const seen = await w.read();
    const refs = Array.from({ length: 8 - seen.proposal.sources.length }, (_, i) => `older-session-${i}`);
    const filled = await attempt(w, seen, (proposal) => ({
      ...proposal,
      sources: [...proposal.sources, ...refs.map((ref) => ({ ref, kind: "agent_report" }))],
      decisions: [...proposal.decisions, ...refs.map((ref, i) => ({ decision: "Report " + i, reason: "Because", sourceRefs: [ref] }))],
    }));
    expect(filled.ok, filled.error).toBe(true);
    const full = await w.read();
    expect(full.proposal.sources).toHaveLength(8);
    expect(full.proposal.decisions.length).toBeLessThan(8);
    const id = await w.note("Proof comes first", pinned);
    const result = await w.read();
    expect(result.proposal.decisions).toContainEqual(approved(id, "Proof comes first"));
    expect(result.proposal.sources).toHaveLength(8);
    const words = (view: any) => view.proposal.decisions.map((d: any) => d.decision);
    expect(words(result)).toEqual(expect.arrayContaining(words(full)));
    await w.seal(result, false);
    expect(words(await w.read())).toEqual(words(result));
  });

  it("shows only the new words when a saved pin is reworded and pinned again", async () => {
    const w = await started();
    const id = await w.note("Council first", pinned);
    await w.seal(await w.read(), false);
    await w.patch(id, { pinnedAsDecision: false });
    await w.note("Proof first", { id, ...pinned });
    const result = await w.read();
    expect(result.proposal.decisions.map((d: any) => d.decision)).toEqual(["Keep guests", "Proof first"]);
    await w.seal(result, false);
    expect((await w.read()).proposal.decisions.map((d: any) => d.decision)).toEqual(["Keep guests", "Proof first"]);
  });

  it("does not bring back a decision replaced while the ledger was on", async () => {
    const w = await captureSession("on");
    const projectId = w.fake.rows("objects")[0]._id;
    await w.note("Council first", pinned);
    await w.seal(await w.read(), false);
    const kept = await w.note("Ask before spending", pinned);
    const old = w.fake.rows("ledgerItems").find(row => row.text === "Council first")!;
    const replaced = await w.fake.run(recordOps, {
      userId: "u1", projectId, source: "codex", now: Date.now(),
      call: {
        baseRevision: (await w.read()).revision, idempotencyKey: "replace",
        repo: { repository: "acme/oauth-app", branch: "main", commit: "abcdef1", dirty: false },
        ops: [
          { type: "decision.supersede", id: old.displayId, text: "Proof first", reason: "Changed" },
        ],
      },
    });
    expect(replaced.ok, replaced.error).toBe(true);
    await w.note("Proof first", pinned);
    expect(w.fake.rows("ledgerItems").find(row => row.text === "Council first")?.status).not.toBe("approved");
    await w.fake.run(setLedgerMode, { userId: "u1", projectId, mode: "off", now: Date.now() });
    const { proposal } = await w.read();
    expect(proposal.decisions.map((d: any) => d.decision)).not.toContain("Council first");
    expect(proposal.decisions).toContainEqual(expect.objectContaining({ decision: "Proof first", status: "approved" }));
    expect(proposal.decisions).toContainEqual(approved(kept, "Ask before spending"));
  });

  it("follows a pinned decision moved into the project", async () => {
    const w = await started();
    const projectId = w.fake.rows("objects")[0]._id;
    const id = await w.note("Proof comes first", { ...pinned, projectId: null });
    expect(JSON.stringify((await w.read()).proposal)).not.toContain("Proof comes first");
    await asUser(w.fake, "u1", handlerOf(assignToProject), { id, projectId, timestamp: Date.now() });
    expect((await w.read()).proposal.decisions).toContainEqual(approved(id, "Proof comes first"));
  });

  it("keeps the server's marker out of the rows the web app sends back", async () => {
    const w = await started();
    const projectId = w.fake.rows("objects")[0]._id;
    const id = await w.note("Proof comes first", pinned);
    const rows = await asUser(w.fake, "u1", handlerOf(listForProject), { projectId });
    const row = rows.find((item: any) => item.id === id);
    expect(row).toMatchObject({ pinnedAsDecision: true });
    expect(row).not.toHaveProperty("pinAwaitingSave");
  });

  it("never shows another owner's or another project's pin", async () => {
    const w = await started();
    const projectId = w.fake.rows("objects")[0]._id;
    const row = { kind: "note", pinnedAsDecision: true, pinAwaitingSave: true, createdAt: 1, modifiedAt: 1 };
    await w.fake.seed("objects", { ...row, content: "Foreign owner", projectId, userId: "u2" });
    const other = await createLinkedProject(w.fake, "off", "acme/other");
    await w.fake.seed("objects", { ...row, content: "Foreign project", projectId: other, userId: "u1" });
    expect(JSON.stringify(await w.read())).not.toContain("Foreign");
  });
});

describe("Approved decisions past the eighth (ledger off)", () => {
  const pinned = { pinnedAsDecision: true, captureType: "decision" };
  const text = (result: any) => formatHandoffResumeResult(result).content[0].text;

  it("reach the agent when eight are already saved, and never break a save", async () => {
    const w = await captureSession("off");
    for (let i = 0; i < 8; i++) await w.note("Use option " + i, pinned);
    await w.seal(await w.read(), false);
    expect(await w.read()).not.toHaveProperty("unshownDecisions");
    await w.note("Proof comes first", pinned);
    const result = await w.read();
    expect(result.proposal.decisions).toHaveLength(8);
    expect(result.unshownDecisions).toEqual(["Proof comes first"]);
    expect(formatHandoffResumeResult(result).structuredContent).toMatchObject({ unshownDecisions: ["Proof comes first"] });
    expect(text(result)).toMatch(/Also approved.*Proof comes first/);
    await w.seal(result, false);
    expect((await w.read()).unshownDecisions).toEqual(["Proof comes first"]);
  });

  it("reach the first agent, before any save", async () => {
    const w = await captureSession("off");
    for (let i = 0; i < 9; i++) await w.note("Use option " + i, pinned);
    const result = await w.read();
    const shown = result.proposal.decisions.map((d: any) => d.decision);
    expect(result.unshownDecisions).toHaveLength(1);
    expect([...shown, ...result.unshownDecisions].sort()).toEqual(Array.from({ length: 9 }, (_, i) => "Use option " + i));
    expect(text(result)).toMatch(/Also approved/);
  });
});

describe("Retiring a rule (ledger off)", () => {
  const change = (w: Awaited<ReturnType<typeof captureSession>>, result: any, constraints: string[]) =>
    w.fake.run(save, {
      userId: "u1", projectId: w.fake.rows("objects")[0]._id, source: "codex", expectedBaseRevision: result.revision,
      title: "Save", body: "Progress", idempotencyKey: "retire-" + Math.random(), now: Date.now(), proposal: { ...result.proposal, constraints },
    });

  it("lets a save drop an agent's rule but never the owner's, until the owner removes it", async () => {
    const w = await captureSession("off");
    const id = await w.note("Don't widen OAuth.");
    await w.seal(await w.read());
    const [owned] = (await w.read()).proposal.constraints;
    expect((await change(w, await w.read(), [owned, "Small cleanups only"])).ok).toBe(true);

    const refused = await change(w, await w.read(), ["Small cleanups only"]);
    expect(refused).toMatchObject({ ok: false, status: 400 });
    expect(refused.error).toContain(owned);
    expect((await w.read()).proposal.constraints).toEqual([owned, "Small cleanups only"]);

    expect((await change(w, await w.read(), [owned])).ok).toBe(true);
    expect((await w.read()).proposal.constraints).toEqual([owned]);
    await w.patch(id, { excludeFromPackets: true });
    expect((await w.read()).proposal.constraints).toEqual([]);
    expect((await change(w, await w.read(), [])).ok).toBe(true);
  });

  it("keeps the owner's rule when seven pins leave its note no room among the sources", async () => {
    const w = await captureSession("off");
    const id = await w.note("Don't widen OAuth.");
    for (let i = 0; i < 7; i++) await w.note("Use option " + i, { pinnedAsDecision: true, captureType: "decision" });
    const first = await w.read();
    expect(first.proposal.sources.map((source: any) => source.sourceId)).not.toContain(id);
    await w.seal(first, false);
    const refused = await change(w, await w.read(), []);
    expect(refused).toMatchObject({ ok: false, status: 400 });
    expect(refused.error).toContain("widen OAuth");
  });

  it("keeps the owner's rule after a save that stopped citing its note", async () => {
    const w = await captureSession("off");
    await w.note("Don't widen OAuth.");
    await w.seal(await w.read());
    const result = await w.read();
    const uncited = { ...result, proposal: { ...result.proposal, sources: result.proposal.sources.filter((source: any) => source.kind !== "capture") } };
    expect((await change(w, uncited, result.proposal.constraints)).ok).toBe(true);
    expect(await change(w, await w.read(), [])).toMatchObject({ ok: false, status: 400 });
  });
});
