import { describe, expect, it } from "vitest";
import { isNewerCheckpoint, parseCheckpoint } from "./handoffCheckpoint";

const now = 1_800_000_000_000;
const good = {
  repository: "git@github.com:Acme/Checkout.git", branch: "feat/checkout", commit: "a".repeat(40), treeHash: "b".repeat(40),
  dirty: true, changedFiles: ["src/cart/totals.ts", "README.md"], source: "claude-code", event: "Stop", capturedAt: now - 1_000,
};

describe("parseCheckpoint", () => {
  it("keeps identity, a tree hash, and file names", () => {
    expect(parseCheckpoint(good, now)).toEqual({ ok: true, value: { ...good, repository: "Acme/Checkout" } });
  });

  it("refuses anything that could carry contents", () => {
    expect(parseCheckpoint({ ...good, diff: "+secret" }, now)).toMatchObject({ ok: false, error: "diff is not allowed" });
    expect(parseCheckpoint({ ...good, changedFiles: ["a\nb"] }, now).ok).toBe(false);
    expect(parseCheckpoint({ ...good, changedFiles: Array.from({ length: 201 }, (_, i) => `f${i}`) }, now).ok).toBe(false);
    expect(parseCheckpoint({ ...good, changedFiles: [`ghp_${"Zk4".repeat(12)}.txt`] }, now).ok).toBe(false);
    expect(parseCheckpoint({ ...good, commit: "HEAD" }, now).ok).toBe(false);
    expect(parseCheckpoint({ ...good, capturedAt: now + 3_600_000 }, now).ok).toBe(false);
  });

  it("accepts a PostToolUse checkpoint", () => {
    expect(parseCheckpoint({ ...good, event: "PostToolUse" }, now)).toEqual({
      ok: true, value: { ...good, repository: "Acme/Checkout", event: "PostToolUse" },
    });
  });

  it("accepts a PostToolUseFailure checkpoint with secret-scanned evidence (up to 8)", () => {
    const check = { command: "npm test", exitCode: 1, tree: "b".repeat(40), capturedBy: "hook" as const, capturedAt: now - 1_000 };
    expect(parseCheckpoint({ ...good, event: "PostToolUseFailure", evidence: [check] }, now)).toEqual({
      ok: true, value: { ...good, repository: "Acme/Checkout", event: "PostToolUseFailure", evidence: [check] },
    });
    const secretCmd = `curl -H "Authorization: Bearer ${"ghp_" + "Zk4".repeat(12)}"`;
    expect(parseCheckpoint({ ...good, evidence: [{ ...check, command: secretCmd }] }, now).ok).toBe(false);
    expect(parseCheckpoint({ ...good, evidence: Array.from({ length: 8 }, () => check) }, now).ok).toBe(true);
    expect(parseCheckpoint({ ...good, evidence: Array.from({ length: 9 }, () => check) }, now).ok).toBe(false);
    expect(parseCheckpoint({ ...good, evidence: [{ ...check, stdout: "secret" }] }, now)).toMatchObject({ ok: false, error: "evidence.stdout is not allowed" });
  });

  it("independently enforces safe command forms and env values on checkpoint evidence", () => {
    const check = (command: string) => ({ command, exitCode: 0, tree: "b".repeat(40), capturedBy: "hook" as const, capturedAt: now - 1_000 });
    for (const safe of ["npm test", "CI=true npm test", "NODE_ENV=test npx vitest run", "cd hypher-web && npm run lint"]) {
      expect(parseCheckpoint({ ...good, evidence: [check(safe)] }, now).ok, safe).toBe(true);
    }
    const marker = "SYNTH_SERVER_SENSITIVE_441";
    const unsafe = [
      `FOO=https://alice:${marker}@db.example.test/app npm test`,
      `CUSTOM_ENV=${marker} npm test`,
      `CI=https://alice:${marker}@example.test npm test`,
      `npx vitest run https://alice:${marker}@example.test/spec`,
      `cd user:${marker}@host && npm test`,
      "npx playwright test --list",
      "npm test | tee out.log",
      "ls -la",
    ];
    for (const bad of unsafe) {
      const parsed = parseCheckpoint({ ...good, evidence: [check(bad)] }, now);
      expect(parsed.ok, bad).toBe(false);
      if (!parsed.ok) {
        expect(parsed.error).not.toContain(marker);
      }
    }
  });

  it("still refuses an event it does not know", () => {
    for (const event of ["Notification", "posttooluse", ""]) {
      expect(parseCheckpoint({ ...good, event }, now)).toMatchObject({ ok: false, error: "event is invalid" });
    }
    expect(parseCheckpoint({ ...good, event: undefined }, now)).toMatchObject({ ok: false, error: "event is invalid" });
  });

  it("keeps the newer of two checkpoints", () => {
    expect(isNewerCheckpoint({ capturedAt: 2 }, { capturedAt: 1 })).toBe(true);
    expect(isNewerCheckpoint({ capturedAt: 1 }, { capturedAt: 2 })).toBe(false);
    expect(isNewerCheckpoint({ capturedAt: 1 }, null)).toBe(true);
  });
});
