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

  it("accepts a PostToolUseFailure checkpoint with secret-scanned evidence (up to 3)", () => {
    const check = { command: "npm test", exitCode: 1, tree: "b".repeat(40), capturedBy: "hook" as const, capturedAt: now - 1_000 };
    expect(parseCheckpoint({ ...good, event: "PostToolUseFailure", evidence: [check] }, now)).toEqual({
      ok: true, value: { ...good, repository: "Acme/Checkout", event: "PostToolUseFailure", evidence: [check] },
    });
    const secretCmd = `curl -H "Authorization: Bearer ${"ghp_" + "Zk4".repeat(12)}"`;
    expect(parseCheckpoint({ ...good, evidence: [{ ...check, command: secretCmd }] }, now).ok).toBe(false);
    expect(parseCheckpoint({ ...good, evidence: [check, check, check, check] }, now).ok).toBe(false);
    expect(parseCheckpoint({ ...good, evidence: [{ ...check, stdout: "secret" }] }, now)).toMatchObject({ ok: false, error: "evidence.stdout is not allowed" });
  });

  it("accepts a SubagentStop checkpoint with bounded, deduplicated, secret-scanned openTasks", () => {
    const parsed = parseCheckpoint({
      ...good,
      event: "SubagentStop",
      openTasks: ["Fix rounding bug", "fix rounding bug", "Add migration test"],
    }, now);
    expect(parsed).toEqual({
      ok: true,
      value: {
        ...good,
        repository: "Acme/Checkout",
        event: "SubagentStop",
        openTasks: ["Fix rounding bug", "Add migration test"],
      },
    });
    const secretTask = `Rotate ${"ghp_" + "Zk4".repeat(12)} key`;
    expect(parseCheckpoint({ ...good, openTasks: [secretTask] }, now).ok).toBe(false);
    expect(parseCheckpoint({ ...good, openTasks: Array.from({ length: 9 }, (_, i) => `Task ${i}`) }, now).ok).toBe(false);
    expect(parseCheckpoint({ ...good, openTasks: ["line1\nline2"] }, now).ok).toBe(false);
    expect(parseCheckpoint({ ...good, openTasks: ["x".repeat(161)] }, now).ok).toBe(false);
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
