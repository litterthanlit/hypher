import { describe, expect, it, vi } from "vitest";
import { world } from "../shared/ledgerWorld";
import { start as startDevice, poll as pollDevice, approve as approveDevice } from "./cliDevice";
import { insertApiKey } from "./apiKeys";
import { executeForHumanToken, revokeHumanTokensForUser } from "./cliHuman";
import { captureForApiKey } from "./cliCapture";

vi.mock("./lib/auth", () => ({
  requireBetaAccess: vi.fn(async () => "u1"),
  hasBetaAccess: vi.fn(async () => true),
}));
vi.mock("./lib/rateLimit", () => ({
  ratelimitConvex: vi.fn(async () => true),
}));

const SECRET = "test-cli-device-secret-32-bytes!!";

describe("Touch ID human tokens & CLI quick capture / constraint / seed", () => {
  it("issues a hyh_ humanToken on device poll, uses 1s poll interval for approve/retire, and enforces hyh_ (never hyp_) on cliHuman", async () => {
    process.env.HYPHER_CLI_DEVICE_SECRET = SECRET;
    const w = await world();

    // 1. Connect grant keeps 5s interval and issues a hyh_ humanToken on poll
    const startedConnect = await w.fake.run((startDevice as any)._handler, {
      serverSecret: SECRET,
      userCode: "ABC-234",
      deviceCodeHash: "hash-connect-1",
      purpose: "connect",
      machineName: "nick-mac",
      repository: "litterthanlit/hypher",
      now: 1_000,
    });
    expect(startedConnect).toEqual({ ok: true, expiresIn: 600, interval: 5 });

    await w.fake.run((approveDevice as any)._handler, {
      userCode: "ABC-234",
      projectId: String(w.projectId),
      now: 1_500,
    });

    const polled: any = await w.fake.run((pollDevice as any)._handler, {
      serverSecret: SECRET,
      deviceCodeHash: "hash-connect-1",
      now: 2_000,
    });
    expect(polled.ok).toBe(true);
    expect(polled.apiKey).toMatch(/^hyp_[0-9a-f]{64}$/);
    expect(polled.humanToken).toMatch(/^hyh_[0-9a-f]{64}$/);

    // 2. Seed an agent-reported decision d-1 and constraint c-1 in Ledger: on mode
    await w.setMode("shadow");
    await w.save(
      {
        schemaVersion: 1,
        goal: "Ship Touch ID approvals",
        constraints: ["Keep browser fallback"],
        decisions: [{ decision: "Use Keychain biometryCurrentSet", reason: "Kernel-gated", sourceRefs: ["claude"] }],
        completed: [],
        unverified: [],
        blockers: [],
        nextAction: "Test CLI",
        sources: [{ ref: "claude", kind: "agent_report" }],
        repo: { repository: "litterthanlit/hypher", branch: "main", commit: "abc123", dirty: false },
      },
      { source: "claude-code", base: 0, key: "k-1", now: 3_000 }
    );
    await w.drain();
    expect((await w.setMode("on")).ok).toBe(true);

    // 3. Approve/retire device grants advertise 1s poll interval
    const startedApprove = await w.fake.run((startDevice as any)._handler, {
      serverSecret: SECRET,
      userCode: "DEF-567",
      deviceCodeHash: "hash-approve-1",
      purpose: "approve",
      machineName: "nick-mac",
      projectId: String(w.projectId),
      itemId: "d-1",
      apiKey: polled.apiKey,
      now: 4_000,
    });
    expect(startedApprove).toEqual({ ok: true, expiresIn: 600, interval: 1 });

    // 4. Plain hyp_ API key is REJECTED by executeForHumanToken (cannot spoof origin: human!)
    const forged = await w.fake.run((executeForHumanToken as any)._handler, {
      humanToken: polled.apiKey,
      action: "approve",
      projectId: String(w.projectId),
      itemId: "d-1",
      now: 5_000,
    });
    expect(forged).toMatchObject({ ok: false, status: 401 });

    // 5. Real hyh_ token approves d-1 and adds a human-standing constraint via dont
    const approved = await w.fake.run((executeForHumanToken as any)._handler, {
      humanToken: polled.humanToken,
      action: "approve",
      projectId: String(w.projectId),
      itemId: "d-1",
      now: 5_100,
    });
    expect(approved).toMatchObject({ ok: true, status: 200, code: "approved", itemId: "d-1" });

    const humanDont = await w.fake.run((executeForHumanToken as any)._handler, {
      humanToken: polled.humanToken,
      action: "dont",
      projectId: String(w.projectId),
      text: "Never store hyh_ tokens in plain files",
      branch: "main",
      now: 5_200,
    });
    expect(humanDont).toMatchObject({ ok: true, status: 200, origin: "human" });
    const items = w.fake.rows("ledgerItems");
    const addedConstraint = items.find((i: any) => i.text === "Never store hyh_ tokens in plain files");
    expect(addedConstraint).toMatchObject({ kind: "constraint", origin: "human", status: "reported" });

    // 6. Revoking human tokens invalidates subsequent calls
    await w.fake.run((revokeHumanTokensForUser as any)._handler, { userId: "u1" });
    const afterRevoke = await w.fake.run((executeForHumanToken as any)._handler, {
      humanToken: polled.humanToken,
      action: "retire",
      projectId: String(w.projectId),
      itemId: "d-1",
      now: 5_300,
    });
    expect(afterRevoke).toMatchObject({ ok: false, status: 401 });
  });

  it("saves notes, non-Touch-ID constraints (origin: agent), and seeded rules via captureForApiKey while rejecting secrets", async () => {
    const w = await world();
    const { plainKey } = await w.fake.run(async (ctx) => await insertApiKey(ctx as any, "u1", "CLI Test"), {});
    await w.setMode("shadow");
    await w.save(
      {
        schemaVersion: 1,
        goal: "Warm project",
        constraints: ["Existing rule"],
        decisions: [{ decision: "Keep Pulse three panels", reason: "PRODUCT.md", sourceRefs: ["init"] }],
        completed: [],
        unverified: [],
        blockers: [],
        nextAction: "Test cliCapture",
        sources: [{ ref: "init", kind: "agent_report" }],
        repo: { repository: "litterthanlit/hypher", branch: "main", commit: "abc123", dirty: false },
      },
      { source: "codex", base: 0, key: "k-1", now: 1_000 }
    );
    await w.drain();
    expect((await w.setMode("on")).ok).toBe(true);

    // Secret is refused
    const fakeTok = ["ghp", "_", "A".repeat(36)].join("");
    const secretRes = await w.fake.run((captureForApiKey as any)._handler, {
      apiKey: plainKey,
      kind: "note",
      repository: "litterthanlit/hypher",
      text: `Token ${fakeTok}`,
      now: 2_000,
    });
    expect(secretRes).toMatchObject({ ok: false, status: 400 });

    // Quick note warms project captures
    const noteRes = await w.fake.run((captureForApiKey as any)._handler, {
      apiKey: plainKey,
      kind: "note",
      repository: "litterthanlit/hypher",
      text: "Webhook handler needs raw body buffer before JSON parse",
      now: 2_100,
    });
    expect(noteRes).toMatchObject({ ok: true, status: 200, projectName: "Hypher" });

    // Non-biometric `dont` records constraint with origin: "agent" (never spoofs origin: "human")
    const dontRes = await w.fake.run((captureForApiKey as any)._handler, {
      apiKey: plainKey,
      kind: "constraint",
      repository: "litterthanlit/hypher",
      branch: "main",
      text: "Do not add new Pulse panels",
      now: 2_200,
    });
    expect(dontRes).toMatchObject({ ok: true, status: 200, origin: "agent", itemId: "c-2" });

    // Seed rules deduplicates and adds constraints
    const seedRes = await w.fake.run((captureForApiKey as any)._handler, {
      apiKey: plainKey,
      kind: "seed",
      repository: "litterthanlit/hypher",
      branch: "main",
      rules: ["Never upload code or transcripts", "Always run VERIFY.md checks before done"],
      now: 2_300,
    });
    expect(seedRes).toMatchObject({ ok: true, status: 200, addedCount: 2 });
  });
});
