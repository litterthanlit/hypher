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
  hyc_: `hyc_${"a1b2c3d4".repeat(4)}`,
  hdc_: `hdc_${"a1b2c3d4".repeat(4)}`,
  slack: `xox${"b"}-${"1234567890"}-${"Ab3".repeat(6)}`,
  google: `AIza${"Sy"}${"Ab3_".repeat(8)}x`,
  jwt: [`eyJ${"hbGci".repeat(3)}`, `eyJ${"zdWIi".repeat(3)}`, "Ab3_".repeat(6)].join("."),
  npm_: `npm_${"Zk4m9Q".repeat(6)}`,
  glpat: `glpat-${"Ab3_x9".repeat(4)}`,
  hf_: `hf_${"Lm4n8P".repeat(6)}`,
  lin_api_: `lin_${"api"}_${"Qr7v2K".repeat(6)}`,
  auth_bearer: `Authorization: Bearer ${" opaqueToken9xK2mP4qR8vL7nB3".trim()}`,
  auth_basic: `Authorization: Basic ${"dXNlcjpzdXBlclNlY3JldFBhc3N3b3JkMTIz"}`,
  postgres_url: `postgresql://neondb_owner:${"npg_9xK2mP4qR8vL"}@ep-cool-frog.us-east-2.aws.neon.tech/neondb`,
  redis_empty_user_url: `redis://:${"upstashSecretToken99"}@us1-merry-cat.upstash.io:6379`,
  mongo_srv_url: `mongodb+srv://app_user:${"m0ng0Pr0dSecret9"}@cluster0.example.mongodb.net/prod`,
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

  it("catches secrets preceded by URL-encoded delimiters (%20, %3D, %3A, %22)", () => {
    for (const prefix of ["%20", "%3D", "%3d", "%3A", "%22"]) {
      expect(findSecret(`https://example.test/cb?q=${prefix}${SECRETS.ghp_}`)).not.toBeNull();
      expect(findSecret(`body=${prefix}${SECRETS["sk-"]}`)).not.toBeNull();
      expect(findSecret(`key${prefix}${SECRETS.hyp_}`)).not.toBeNull();
      expect(findSecret(`aws${prefix}${SECRETS.aws}`)).not.toBeNull();
    }
  });

  it("leaves ordinary text alone", () => {
    for (const text of ["sk-learn is a library", "task-1234", "hyp_short", "Ask the AKIA team", "BEGIN PUBLIC KEY"]) {
      expect(findSecret(text), text).toBeNull();
    }
  });

  it("leaves the nearest ordinary look-alikes alone, in prose and as file names", () => {
    const ordinary = [
      "sk_live", "use sk_test_ keys in staging", "rk_live_", "github_pat_", "hct_", "hya_token", "hyc_", "hdc_",
      "xoxb-", "AIza", "eyJ", "eyJhbGciOiJIUzI1NiJ9", "a.b.c", "v1.2.3",
      "npm_config_registry", "hf_hub_download", "lin_api_client", "glpat-",
      "src/auth/jwt.verify.test.ts", "docs/stripe-keys.md", "scripts/slack_notify.sh", "hypher-web/src/lib/googleApiKey.ts",
      "skeleton_live_reload.ts", "risk_live_dashboard.tsx",
      "The token is read from HYPHER_API_KEY and never logged.",
      "Rotate the Stripe key (sk_live_…) before Friday.",
      "Authorization: Bearer <api-key>",
      "Authorization: Bearer $HYPHER_API_KEY",
      "Authorization: Bearer [redacted]",
      "Authorization: Bearer YOUR_API_KEY_HERE_FOR_TESTING",
      "postgres://localhost:5432/hypher_dev",
      "postgresql://postgres@localhost:5432/hypher_dev",
      "postgresql://user:<password>@localhost:5432/hypher_dev",
      "postgresql://user:${DB_PASSWORD}@localhost:5432/hypher_dev",
      "postgresql://postgres:password@localhost:5432/hypher_dev",
      "postgresql://postgres:***@localhost:5432/hypher_dev",
      "redis://localhost:6379/0",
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
