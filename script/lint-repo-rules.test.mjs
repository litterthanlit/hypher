import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { lintRepoRules } from "./lint-repo-rules.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function withTempRepo(files, fn) {
  const dir = mkdtempSync(path.join(tmpdir(), "hypher-lint-rules-"));
  try {
    for (const [relPath, content] of Object.entries(files)) {
      const full = path.join(dir, relPath);
      mkdirSync(path.dirname(full), { recursive: true });
      writeFileSync(full, content, "utf8");
    }
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("script/lint-repo-rules.mjs", () => {
  it("passes cleanly on the real repository", () => {
    const result = lintRepoRules(REPO_ROOT);
    assert.deepEqual(result.violations, []);
    assert.equal(result.ok, true);
  });

  it("rejects refused dependencies (SQLite, canvas, Notion, orchestration)", () => {
    withTempRepo(
      {
        "package.json": JSON.stringify({ dependencies: { "better-sqlite3": "^11.0.0" } }),
        "hypher-web/package.json": JSON.stringify({ dependencies: { "@xyflow/react": "^12.0.0", "@notionhq/client": "^2.0.0" } }),
      },
      (dir) => {
        const result = lintRepoRules(dir);
        assert.equal(result.ok, false);
        const rules = result.violations.map((v) => v.rule);
        assert.equal(rules.filter((r) => r === "refused-dependency").length, 3);
      }
    );
  });

  it("rejects every refused package", () => {
    const refused = [
      "better-sqlite3", "sqlite3", "sql.js", "@libsql/client", "drizzle-orm",
      "reactflow", "@xyflow/react", "tldraw", "excalidraw", "@excalidraw/excalidraw", "konva", "react-konva", "fabric",
      "@notionhq/client",
      "langchain", "@langchain/core", "@langchain/langgraph", "@langchain/openai", "crewai", "@mastra/core", "@mastra/memory",
    ];
    const packages = Object.fromEntries(refused.map((name) => [name, "1.0.0"]));
    withTempRepo({ "package.json": JSON.stringify({ devDependencies: packages }) }, (dir) => {
      const { violations } = lintRepoRules(dir);
      for (const name of refused) assert.ok(violations.some((v) => v.message.includes(`"${name}"`)), name);
    });
  });

  it("catches every kind of secret it knows", () => {
    const tail = "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8";
    const secrets = [
      ["hyp_", tail], ["hct_", tail], ["hya_", tail], ["hyc_", tail], ["hdc_", tail],
      ["ghp_", tail], ["github_pat_", tail], ["sk_live_", tail], ["rk_live_", tail], ["sk-", tail], ["sk-ant-", tail],
      ["AKIA", "ABCDEFGHIJKLMNOP"], ["npm_", tail], ["xoxb-", tail], ["AIza", tail.slice(0, 35)],
      ["glpat-", tail], ["hf_", tail], ["lin_api_", tail], ["-----BEGIN RSA ", "PRIVATE KEY-----"],
    ].map((parts) => parts.join(""));
    withTempRepo(Object.fromEntries(secrets.map((secret, i) => [`src/file${i}.ts`, `export const k = "${secret}";\n`])), (dir) => {
      const flagged = new Set(lintRepoRules(dir).violations.filter((v) => v.rule === "no-committed-secrets").map((v) => v.file));
      secrets.forEach((secret, i) => assert.ok(flagged.has(`src/file${i}.ts`), secret.slice(0, 11)));
    });
  });

  it("rejects refused routes, extra per-tool extensions, hypher switch, agent spawning, MCP elicitation, and Cursor ops", () => {
    withTempRepo(
      {
        "hypher-web/src/app/app/canvas/page.tsx": "export default function Canvas() { return null; }",
        "extensions/windsurf/README.md": "# Windsurf",
        "packages/hypher-cli/src/cli.mjs": 'const COMMANDS = { switch: () => import("./commands/switch.mjs") };',
        "packages/hypher-cli/src/commands/run.mjs": 'import { spawn } from "node:child_process"; spawn("claude", []);',
        "hypher-web/src/app/api/mcp/route.ts": 'const method = "elicitation/create";',
        "extensions/cursor/scripts/hypher-session.mjs": 'fetch("/api/cli/ledger");',
      },
      (dir) => {
        const result = lintRepoRules(dir);
        assert.equal(result.ok, false);
        const rules = new Set(result.violations.map((v) => v.rule));
        assert.ok(rules.has("refused-route"));
        assert.ok(rules.has("refused-plugin"));
        assert.ok(rules.has("refused-cli-switch"));
        assert.ok(rules.has("refused-agent-spawn"));
        assert.ok(rules.has("refused-mcp-elicitation"));
        assert.ok(rules.has("cursor-v1-only"));
      }
    );
  });

  it("enforces public claims honesty while allowing explicitly qualified unrecorded notes in doors/CLI README", () => {
    withTempRepo(
      {
        "README.md": "Hypher never forgets and works everywhere. Pull the plug works!",
        "hypher-web/src/components/marketing/landingCopy.ts": 'export const X = "50% better than alternatives";',
        "packages/hypher-cli/README.md": "Automatic Pull the plug is live!\n",
        "docs/doors/codex.md": "Pilot · Pull the plug not yet recorded.\n",
      },
      (dir) => {
        const result = lintRepoRules(dir);
        assert.equal(result.ok, false);
        const files = result.violations.filter((v) => v.rule === "public-claims-honesty").map((v) => v.file);
        assert.ok(files.includes("README.md"));
        assert.ok(files.includes("hypher-web/src/components/marketing/landingCopy.ts"));
        assert.ok(files.includes("packages/hypher-cli/README.md"));
        assert.ok(!files.includes("docs/doors/codex.md"));
      }
    );
  });

  it("enforces the STYLING.md boundary: tw- allowed in marketing, banned in signed-in app", () => {
    withTempRepo(
      {
        "hypher-web/src/components/marketing/Hero.tsx": 'export const Hero = () => <div className="tw-flex" />;',
        "hypher-web/src/app/app/Pulse.tsx": 'export const Pulse = () => <div className="tw-flex" />;',
      },
      (dir) => {
        const result = lintRepoRules(dir);
        assert.equal(result.ok, false);
        assert.deepEqual(
          result.violations.map((v) => ({ rule: v.rule, file: v.file })),
          [{ rule: "styling-boundary", file: "hypher-web/src/app/app/Pulse.tsx" }]
        );
      }
    );
  });

  it("bans .skip and .only in test files, committed secrets in source, and missing reduced-motion in globals.css", () => {
    const fakeKey = ["hyp", "_", "abcdefghijklmnopqrstuvwxyz123456"].join("");
    withTempRepo(
      {
        "hypher-web/src/lib/foo.test.ts": 'import { it } from "vitest";\nit.skip("broken", () => {});\n',
        "hypher-web/src/lib/leak.ts": `export const k = "${fakeKey}";\n`,
        "hypher-web/src/app/globals.css": "body { color: black; }\n",
      },
      (dir) => {
        const result = lintRepoRules(dir);
        assert.equal(result.ok, false);
        const rules = new Set(result.violations.map((v) => v.rule));
        assert.ok(rules.has("test-hygiene"));
        assert.ok(rules.has("no-committed-secrets"));
        assert.ok(rules.has("css-reduced-motion"));
      }
    );
  });

  it("scans dotenv files (.env, .env.example) and rc files (.npmrc) for committed secrets", () => {
    const fakeHyp = ["hyp", "_", "abcdefghijklmnopqrstuvwxyz123456"].join("");
    const fakeNpm = ["npm", "_", "1234567890abcdefghijklmnopqrstuvwxyz"].join("");
    const fakeStripe = ["sk", "_live_", "1234567890abcdefghij"].join("");
    withTempRepo(
      {
        "hypher-web/.env.example": `HYPHER_API_KEY=${fakeHyp}\n`,
        ".env.local": `STRIPE_SECRET_KEY=${fakeStripe}\n`,
        ".npmrc": `//registry.npmjs.org/:_authToken=${fakeNpm}\n`,
      },
      (dir) => {
        const result = lintRepoRules(dir);
        assert.equal(result.ok, false);
        const secretFiles = result.violations
          .filter((v) => v.rule === "no-committed-secrets")
          .map((v) => v.file)
          .sort();
        assert.deepEqual(secretFiles, [".env.local", ".npmrc", "hypher-web/.env.example"]);
      }
    );
  });
});
