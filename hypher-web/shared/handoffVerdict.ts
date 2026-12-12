/**
 * What the CLI reports about one resume: what its truth check found. Counts and flags only.
 * No file name, no repository name, no text an agent wrote.
 */
export const VERDICT_KINDS = [
  "identical",
  "committed-since",
  "ahead",
  "edited-since",
  "rewritten",
  "behind",
  "diverged",
  "wrong-repository",
  "no-baseline",
] as const;

export type VerdictKind = (typeof VERDICT_KINDS)[number];

export type VerdictReport = {
  kind: VerdictKind;
  stop: boolean;
  ahead?: number;
  behind?: number;
  filesChanged?: number;
  filesUnavailable?: boolean;
  commitMissing?: boolean;
  shallow?: boolean;
};

const KIND_SET = new Set<string>(VERDICT_KINDS);
const COUNT_KEYS = ["ahead", "behind", "filesChanged"] as const;
const FLAG_KEYS = ["filesUnavailable", "commitMissing", "shallow"] as const;
const ALLOWED_KEYS = new Set<string>(["kind", "stop", ...COUNT_KEYS, ...FLAG_KEYS]);
const MAX_COUNT = 1_000_000;

export function parseVerdictReport(
  value: unknown,
): { ok: true; value: VerdictReport } | { ok: false; error: string } {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { ok: false, error: "verdict must be an object" };
  }
  const raw = value as Record<string, unknown>;
  for (const key of Object.keys(raw)) {
    if (!ALLOWED_KEYS.has(key)) {
      return { ok: false, error: `${key} is not allowed` };
    }
  }
  if (typeof raw.kind !== "string" || !KIND_SET.has(raw.kind)) {
    return { ok: false, error: "kind must be a known verdict kind" };
  }
  if (typeof raw.stop !== "boolean") {
    return { ok: false, error: "stop must be a boolean" };
  }
  const report: VerdictReport = { kind: raw.kind as VerdictKind, stop: raw.stop };
  for (const key of COUNT_KEYS) {
    if (!(key in raw) || raw[key] === undefined) continue;
    const n = raw[key];
    if (typeof n !== "number" || !Number.isInteger(n) || n < 0 || n > MAX_COUNT) {
      return { ok: false, error: `${key} must be an integer from 0 to ${MAX_COUNT}` };
    }
    report[key] = n;
  }
  for (const key of FLAG_KEYS) {
    if (!(key in raw) || raw[key] === undefined) continue;
    const flag = raw[key];
    if (typeof flag !== "boolean") {
      return { ok: false, error: `${key} must be a boolean` };
    }
    report[key] = flag;
  }
  return { ok: true, value: report };
}
