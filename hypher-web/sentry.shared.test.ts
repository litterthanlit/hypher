import { describe, expect, it } from "vitest";
import type { ErrorEvent } from "@sentry/core";
import { sentryBeforeSend } from "./sentry.shared";

describe("sentryBeforeSend scrubbing", () => {
  it("scrubs Hypher tokens, GitHub tokens, bearer headers, query secrets, and user memory fields", () => {
    const hypKey = ["hyp", "_", "1234567890abcdef1234567890abcdef"].join("");
    const hctTok = ["hct", "_", "abc123.def456_789"].join("");
    const hyaTok = ["hya", "_", "oauthAccessTokenValue123456"].join("");
    const hycTok = ["hyc", "_", "oauthAuthCodeValue123456"].join("");
    const hdcTok = ["hdc", "_", "cliDeviceCodeValue123456"].join("");
    const hpkKey = ["hpk", "_", "deadbeef12345678"].join("");
    const ghpTok = ["ghp", "_", "secretgithubtoken12345"].join("");

    const event: ErrorEvent = {
      message: `Auth failed for ${hypKey} and ${hctTok} and ${hpkKey} and ${hyaTok} and ${hycTok} and ${hdcTok}`,
      request: {
        url: `https://hypher.app/api/capture?token=${hctTok}&code=oauth_code_123&safe=1`,
        query_string: `token=${hctTok}&secret=shhh&view=pulse`,
        headers: {
          Authorization: `Bearer ${hypKey}`,
          Cookie: "session=secret_cookie_val",
          "X-Safe": "ok",
        },
        data: {
          content: "Private user capture content",
          goal: "Launch stealth product",
          nextAction: "Deploy to prod",
          decisions: [{ decision: "Keep private", reason: "NDA" }],
          constraints: ["Do not leak"],
          proposal: { body: "Sensitive handoff" },
          packetContent: "Full rendered packet",
          token: ghpTok,
          safeId: "proj_1",
        },
      },
      extra: {
        summary: "Sensitive summary",
        blockers: ["Customer outage"],
        nested: { apiKey: hypKey, note: `token ${hctTok} / ${hyaTok} / ${hycTok} / ${hdcTok}` },
      },
      breadcrumbs: [
        {
          message: `Request to /api/mcp with Bearer ${hypKey}`,
          data: { body: "secret body", url: `https://hypher.app/cb?code=xyz&state=ok` },
        },
      ],
      exception: {
        values: [{ value: `Failed using ${hypKey} / ${ghpTok} / ${hyaTok}` }],
      },
    } as unknown as ErrorEvent;

    const scrubbed = sentryBeforeSend(event, {})!;
    const serialized = JSON.stringify(scrubbed);

    expect(serialized).not.toContain(hypKey);
    expect(serialized).not.toContain(hctTok);
    expect(serialized).not.toContain(hyaTok);
    expect(serialized).not.toContain(hycTok);
    expect(serialized).not.toContain(hdcTok);
    expect(serialized).not.toContain(hpkKey);
    expect(serialized).not.toContain(ghpTok);
    expect(serialized).not.toContain("Private user capture content");
    expect(serialized).not.toContain("Launch stealth product");
    expect(serialized).not.toContain("Deploy to prod");
    expect(serialized).not.toContain("Keep private");
    expect(serialized).not.toContain("Do not leak");
    expect(serialized).not.toContain("Sensitive handoff");
    expect(serialized).not.toContain("Full rendered packet");
    expect(serialized).not.toContain("Sensitive summary");
    expect(serialized).not.toContain("Customer outage");
    expect(serialized).not.toContain("secret_cookie_val");
    expect(serialized).not.toContain("oauth_code_123");
    expect(serialized).not.toContain("shhh");
    expect(serialized).not.toContain("secret body");
    expect(serialized).not.toContain("code=xyz");

    // Non-sensitive metadata stays intact for debugging.
    expect((scrubbed.request?.data as Record<string, unknown>)?.safeId).toBe("proj_1");
    expect(scrubbed.request?.headers?.["X-Safe"]).toBe("ok");
    expect(scrubbed.request?.url).toContain("safe=1");
  });

  it("scrubs every widened secret shape from shared/secretScan.ts (Plan 012 / REVIEW.md #12)", () => {
    const secrets = [
      ["sk", "-", "proj-1234567890abcdefghij123456"].join(""),
      ["sk", "_live_", "1234567890abcdefghij"].join(""),
      ["AK", "IA", "IOSFODNN7EXAMPLE"].join(""),
      ["-----BEGIN ", "RSA PRIVATE KEY-----"].join(""),
      ["eyJ", "hbGciOiJIUzI1NiJ9", ".eyJ", "zdWIiOiIxMjM0NTY3ODkwIn0", ".SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c"].join(""),
      ["xox", "b-", "1234567890-abcdef123456"].join(""),
      ["AI", "za", "SyDaGmWKa4JsXZ-HjGw7ISLn_3namBGewQe"].join(""),
      ["npm", "_", "1234567890abcdefghijklmnopqrstuvwxyz"].join(""),
      ["gl", "pat-", "1234567890abcdefghij1234"].join(""),
      ["hf", "_", "1234567890abcdefghijklmnopqrstuvwxyz"].join(""),
      ["lin", "_api_", "1234567890abcdefghijklmnopqrstuvwxyz"].join(""),
      ["Authorization: Basic ", "dXNlcjpzdXBlcnNlY3JldHBhc3N3b3Jk"].join(""),
      ["postgres://admin:", "s3cr3tP4ssword", "@db.example.com:5432/prod"].join(""),
    ];

    const event = {
      message: `Leaked: ${secrets.join(" | ")}`,
      exception: { values: [{ value: secrets[0] }] },
      extra: { detail: secrets[secrets.length - 1] },
    } as unknown as ErrorEvent;

    const scrubbed = sentryBeforeSend(event, {})!;
    const serialized = JSON.stringify(scrubbed);
    for (const secret of secrets) {
      expect(serialized, `must scrub ${secret.slice(0, 12)}...`).not.toContain(secret);
    }
  });

  it("redacts full multi-line and truncated PEM private key bodies, not just headers", () => {
    const bodyLine1 = "MIIEpAIBAAKCAQEAv7FakeBase64KeyMaterialLineOne0123456789abcdef";
    const bodyLine2 = "QIDAQABo4IBATCCAQ0wFakeBase64KeyMaterialLineTwo9876543210fedcba";
    const fullPem = [
      "-----BEGIN " + "RSA PRIVATE KEY-----",
      bodyLine1,
      bodyLine2,
      "-----END " + "RSA PRIVATE KEY-----",
    ].join("\n");
    const truncatedPem = [
      "-----BEGIN " + "EC PRIVATE KEY-----",
      "MHcCAQEEIFakeTruncatedEcPrivateKeyPayload0123456789ABCDEF",
    ].join("\n");

    const event = {
      message: `Key load failed:\n${fullPem}\ntrailing context`,
      exception: { values: [{ value: `Parse error near ${truncatedPem}` }] },
      extra: { detail: `wrapped ${fullPem} ok` },
    } as unknown as ErrorEvent;

    const scrubbed = sentryBeforeSend(event, {})!;
    const serialized = JSON.stringify(scrubbed);

    expect(serialized).not.toContain("BEGIN RSA PRIVATE KEY");
    expect(serialized).not.toContain("END RSA PRIVATE KEY");
    expect(serialized).not.toContain(bodyLine1);
    expect(serialized).not.toContain(bodyLine2);
    expect(serialized).not.toContain("BEGIN EC PRIVATE KEY");
    expect(serialized).not.toContain("MHcCAQEEIFakeTruncatedEcPrivateKeyPayload0123456789ABCDEF");
    // Surrounding non-secret text after a complete PEM block stays intact.
    expect(scrubbed.message).toContain("Key load failed:");
    expect(scrubbed.message).toContain("trailing context");
  });
});
