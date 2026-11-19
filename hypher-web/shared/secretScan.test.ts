import { describe, expect, it } from "vitest";
import { findSecret, findSecretInValue } from "./secretScan";
import { parseHandoffProposal, readHandoffCommand } from "./structuredHandoff";

// Built at runtime so this file itself never holds a secret-shaped string.
const SECRETS: Record<string, string> = {
  hyp_: `hyp_${"a1b2c3d4".repeat(8)}`,
  "sk-": `sk-${"Q9x".repeat(10)}`,
  ghp_: `ghp_${"Zk4".repeat(12)}`,
  aws: `AKIA${"ABCDEFGHJKLMNPQR"}`,
  pem: ["-----BEGIN", "OPENSSH PRIVATE KEY-----"].join(" "),
  stripe_live: `sk_${"live"}_${"Ab3".repeat(8)}`,
  stripe_restricted: `rk_${"live"}_${"Ab3".repeat(8)}`,
  github_pat: `github_${"pat"}_${"Zk4".repeat(10)}`,
  hct_: `hct_${"a1b2c3d4".repeat(4)}`,
  hya_: `hya_${"a1b2c3d4".repeat(4)}`,
  hdc_: `hdc_${"a1b2c3d4".repeat(4)}`,
  slack: `xox${"b"}-${"1234567890"}-${"Ab3".repeat(6)}`,
  google: `AIza${"Sy"}${"Ab3_".repeat(8)}x`,
  jwt: [`eyJ${"hbGci".repeat(3)}`, `eyJ${"zdWIi".repeat(3)}`, "Ab3_".repeat(6)].join("."),
};

const base = {
  schemaVersion: 1, goal: "Ship", constraints: [], completed: [], unverified: [], blockers: [],
  decisions: [{ decision: "Use OAuth", reason: "No key to copy" }], nextAction: "Record the switch",
  sources: [{ ref: "Hypher handoff revision 3" }], repo: { repository: "o/r", branch: "main", commit: "abc", dirty: false },
};

describe("secret scan", () => {
  it.each(Object.entries(SECRETS))("finds %s", (_shape, secret) => {
    expect(findSecret(`deploy with ${secret} now`)).not.toBeNull();
  });

  it("leaves ordinary text alone", () => {
    for (const text of ["sk-learn is a library", "task-1234", "hyp_short", "Ask the AKIA team", "BEGIN PUBLIC KEY"]) {
      expect(findSecret(text), text).toBeNull();
    }
  });

  it("leaves the nearest ordinary look-alikes alone, in prose and as file names", () => {
    const ordinary = [
      "sk_live", "use sk_test_ keys in staging", "rk_live_", "github_pat_", "hct_", "hya_token", "hdc_",
      "xoxb-", "AIza", "eyJ", "eyJhbGciOiJIUzI1NiJ9", "a.b.c", "v1.2.3",
      "src/auth/jwt.verify.test.ts", "docs/stripe-keys.md", "scripts/slack_notify.sh", "hypher-web/src/lib/googleApiKey.ts",
      "skeleton_live_reload.ts", "risk_live_dashboard.tsx",
      "The token is read from HYPHER_API_KEY and never logged.",
      "Rotate the Stripe key (sk_live_…) before Friday.",
    ];
    for (const text of ordinary) expect(findSecret(text), text).toBeNull();
  });

  it("names the field without echoing the secret", () => {
    const found = findSecretInValue({ decisions: [{ decision: "x", reason: `use ${SECRETS.ghp_}` }] });
    expect(found).toEqual({ field: "decisions[0].reason", shape: "a GitHub token (ghp_…)" });
  });

  it("refuses secrets in new structured saves but still reads stored rows", () => {
    for (const secret of Object.values(SECRETS)) {
      const proposal = { ...base, nextAction: `Use ${secret}` };
      const parsed = parseHandoffProposal(proposal);
      expect(parsed.ok).toBe(false);
      if (!parsed.ok) {
        expect(parsed.error).toMatch(/^nextAction looks like .*Hypher never stores secrets\.$/);
        expect(parsed.error).not.toContain(secret);
      }
      expect(parseHandoffProposal(proposal, { allowPlaceholders: true }).ok).toBe(true);
    }
  });

  it("accepts a save with no base revision or idempotency key", () => {
    const command = readHandoffCommand({ kind: "handoff", source: "claude-code", proposal: base });
    expect(command.ok && command.command?.type === "save" && command.command.expectedBaseRevision === undefined).toBe(true);
  });

  it("fails a ninth decision with one actionable line", () => {
    const decisions = Array.from({ length: 9 }, (_, index) => ({ decision: `D${index}`, reason: "r" }));
    const parsed = parseHandoffProposal({ ...base, decisions });
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(parsed.error).toBe("A handoff keeps at most 8 decisions; this one has 9. Replace an old one (name it in supersedes) or leave one out. The decision ledger comes in M2.");
    }
  });
});
