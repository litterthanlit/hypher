import { describe, expect, it } from "vitest";
import { parseVerdictReport, VERDICT_KINDS } from "./handoffVerdict";

describe("parseVerdictReport", () => {
  it("accepts every known verdict kind", () => {
    for (const kind of VERDICT_KINDS) {
      const parsed = parseVerdictReport({ kind, stop: kind === "behind" || kind === "diverged" || kind === "wrong-repository" });
      expect(parsed.ok).toBe(true);
      if (parsed.ok) {
        expect(parsed.value).toEqual({
          kind,
          stop: kind === "behind" || kind === "diverged" || kind === "wrong-repository",
        });
      }
    }
    expect(VERDICT_KINDS).toHaveLength(8);
  });

  it("returns only keys that were sent", () => {
    const parsed = parseVerdictReport({ kind: "ahead", stop: false, ahead: 2, filesChanged: 3 });
    expect(parsed).toEqual({ ok: true, value: { kind: "ahead", stop: false, ahead: 2, filesChanged: 3 } });
    if (parsed.ok) {
      expect(Object.keys(parsed.value).sort()).toEqual(["ahead", "filesChanged", "kind", "stop"]);
    }
  });

  it("accepts valid counts and boolean flags", () => {
    const parsed = parseVerdictReport({
      kind: "behind",
      stop: true,
      ahead: 0,
      behind: 1_000_000,
      filesChanged: 0,
      filesUnavailable: true,
      commitMissing: true,
      shallow: false,
    });
    expect(parsed).toEqual({
      ok: true,
      value: {
        kind: "behind",
        stop: true,
        ahead: 0,
        behind: 1_000_000,
        filesChanged: 0,
        filesUnavailable: true,
        commitMissing: true,
        shallow: false,
      },
    });
  });

  it("refuses unknown kinds, non-objects, and missing stop", () => {
    expect(parseVerdictReport(null).ok).toBe(false);
    expect(parseVerdictReport([]).ok).toBe(false);
    expect(parseVerdictReport({ kind: "unknown", stop: false }).ok).toBe(false);
    expect(parseVerdictReport({ kind: "identical" }).ok).toBe(false);
    expect(parseVerdictReport({ kind: "identical", stop: "false" }).ok).toBe(false);
  });

  it("refuses negative, fractional, or oversized counts and non-boolean flags", () => {
    expect(parseVerdictReport({ kind: "ahead", stop: false, ahead: -1 }).ok).toBe(false);
    expect(parseVerdictReport({ kind: "ahead", stop: false, ahead: 1.5 }).ok).toBe(false);
    expect(parseVerdictReport({ kind: "ahead", stop: false, filesChanged: 1_000_001 }).ok).toBe(false);
    expect(parseVerdictReport({ kind: "behind", stop: true, behind: Number.NaN }).ok).toBe(false);
    expect(parseVerdictReport({ kind: "behind", stop: true, shallow: "true" }).ok).toBe(false);
    expect(parseVerdictReport({ kind: "behind", stop: true, commitMissing: 1 }).ok).toBe(false);
    expect(parseVerdictReport({ kind: "edited-since", stop: false, filesUnavailable: "yes" }).ok).toBe(false);
  });

  it("refuses any extra key and names it so file names or repo names are never quietly trimmed", () => {
    for (const extra of ["files", "repository", "note"]) {
      const parsed = parseVerdictReport({ kind: "edited-since", stop: false, [extra]: ["README.md"] });
      expect(parsed.ok).toBe(false);
      if (!parsed.ok) expect(parsed.error).toContain(extra);
    }
  });
});
