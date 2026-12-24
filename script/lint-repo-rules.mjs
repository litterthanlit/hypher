#!/usr/bin/env node
/**
 * Executable repository rules enforced in CI (`npm run lint:rules`).
 *
 * The refusals in 1 and 2 are owner decisions from November 7, 2026, recorded in
 * `git show 9296093:docs/PRODUCT.md`, "What we refuse". docs/PRODUCT.md now sets
 * direction and no longer lists each one. Only the owner lifts a refusal.
 *   1. Refused dependencies (local SQLite/Core, canvas libs, Notion SDK, agent orchestration)
 *   2. Refused routes, extra per-tool plugins, `hypher switch`/agent spawning, MCP elicitation,
 *      and Cursor v1-only boundary
 *   3. Public claims honesty (unbacked superlatives & unrecorded Pull the plug claims)
 *   4. Styling boundary (`tw-` Tailwind classes restricted to marketing surfaces)
 *   5. Test hygiene (no `.skip(` or `.only(` in test suites)
 *   6. No raw credentials/tokens committed in non-test source/config files
 *   7. Reduced-motion accessibility guard in `hypher-web/src/app/globals.css`
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const IGNORED_DIRS = new Set([
  ".git",
  "node_modules",
  ".next",
  "dist",
  "build",
  "out",
  ".turbo",
  ".vercel",
  "_generated",
  "coverage",
]);

const REFUSED_PACKAGES = new Set([
  // Local SQLite / local Core (cut Nov 7, 2026)
  "better-sqlite3",
  "sqlite3",
  "sql.js",
  "@libsql/client",
  "drizzle-orm",
  // Spatial canvas
  "reactflow",
  "@xyflow/react",
  "tldraw",
  "excalidraw",
  "@excalidraw/excalidraw",
  "konva",
  "react-konva",
  "fabric",
  // Notion import
  "@notionhq/client",
  // Agent orchestration frameworks
  "langchain",
  "@langchain/core",
  "@langchain/langgraph",
  "crewai",
  "@mastra/core",
]);

const REFUSED_APP_ROUTE_SEGMENTS = new Set([
  "canvas",
  "digest",
  "daily-digest",
  "health-rings",
  "notion",
  "ambient-ask",
]);

const ALLOWED_EXTENSIONS = new Set(["chrome", "cursor"]);

const MARKETING_TW_ALLOWLIST_PREFIXES = [
  "hypher-web/src/components/marketing/",
  "hypher-web/src/app/pricing/",
];

const MARKETING_TW_ALLOWLIST_FILES = new Set([
  "hypher-web/src/components/BetaRequestForm.tsx",
]);

const UNBACKED_SUPERLATIVES = [
  { name: '"never forgets"', pattern: /\bnever forgets\b/i },
  { name: '"works everywhere"', pattern: /\bworks everywhere\b/i },
  { name: 'unrun "X% better" benchmark claim', pattern: /\b\d+\s*%\s*better\b/i },
  { name: '"AI memory for all your chats"', pattern: /\bAI memory for all your chats\b/i },
];

const RAW_SECRET_PATTERNS = [
  { name: "Hypher API key (hyp_…)", pattern: /(?<![A-Za-z0-9_])hyp_[A-Za-z0-9]{16,}/ },
  { name: "Hypher token (hct_/hya_/hyc_/hdc_…)", pattern: /(?<![A-Za-z0-9_])h(?:ct|ya|yc|dc)_[A-Za-z0-9_-]{16,}/ },
  { name: "GitHub token (ghp_/github_pat_…)", pattern: /(?<![A-Za-z0-9_])(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{22,})/ },
  { name: "Stripe live key (sk_live_/rk_live_…)", pattern: /(?<![A-Za-z0-9_])[sr]k_live_[A-Za-z0-9]{16,}/ },
  { name: "API secret key (sk-…)", pattern: /(?<![A-Za-z0-9_])sk-(?:[A-Za-z]+-)?[A-Za-z0-9_-]{16,}/ },
  { name: "AWS access key (AKIA…)", pattern: /(?<![A-Za-z0-9_])AKIA[0-9A-Z]{16}\b/ },
  { name: "npm token (npm_…)", pattern: /(?<![A-Za-z0-9_])npm_[A-Za-z0-9]{30,}/ },
  { name: "Slack token (xox…)", pattern: /(?<![A-Za-z0-9_])xox[abprs]-[A-Za-z0-9-]{10,}/ },
  { name: "Google API key (AIza…)", pattern: /(?<![A-Za-z0-9_])AIza[0-9A-Za-z_-]{35}\b/ },
  { name: "GitLab token (glpat-…)", pattern: /(?<![A-Za-z0-9_])glpat-[A-Za-z0-9_-]{20,}/ },
  { name: "Hugging Face token (hf_…)", pattern: /(?<![A-Za-z0-9_])hf_[A-Za-z0-9]{30,}/ },
  { name: "Linear API key (lin_api_…)", pattern: /(?<![A-Za-z0-9_])lin_api_[A-Za-z0-9]{30,}/ },
  { name: "PEM private key", pattern: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/ },
];

const SECRET_SCAN_BASENAMES = new Set([
  ".env",
  ".npmrc",
  ".yarnrc",
  ".pypirc",
  ".netrc",
]);

function isSecretScanTarget(relPath) {
  const base = path.posix.basename(relPath);
  if (base === "package-lock.json") return false;
  if (SECRET_SCAN_BASENAMES.has(base) || base.startsWith(".env.")) return true;
  return /\.(?:[cm]?[jt]sx?|json|toml|ya?ml|sh|env|ini|cfg|conf|properties)$/.test(base);
}

/**
 * @param {string} root
 * @param {string} relDir
 * @returns {string[]} repo-relative posix file paths
 */
function walkFiles(root, relDir = "") {
  const absDir = relDir ? path.join(root, relDir) : root;
  if (!existsSync(absDir)) return [];
  const results = [];
  for (const entry of readdirSync(absDir, { withFileTypes: true })) {
    if (IGNORED_DIRS.has(entry.name)) continue;
    const relPath = relDir ? `${relDir}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      results.push(...walkFiles(root, relPath));
    } else if (entry.isFile()) {
      results.push(relPath);
    }
  }
  return results.sort();
}

function isTestFile(relPath) {
  return /\.(?:test|spec)\.[cm]?[jt]sx?$/.test(relPath) || relPath.includes("/test/") || relPath.includes("/fixtures/");
}

function isCodeFile(relPath) {
  return /\.[cm]?[jt]sx?$/.test(relPath);
}

/**
 * Strip single-line `//` and block `/* ... *\/` comments while keeping line count intact.
 */
function stripJsComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (block) => block.replace(/[^\n]/g, " "))
    .replace(/(^|[^:\\])\/\/.*$/gm, "$1");
}

function lineNumberAt(text, index) {
  let line = 1;
  for (let i = 0; i < index; i += 1) {
    if (text.charCodeAt(i) === 10) line += 1;
  }
  return line;
}

/**
 * @param {string} root
 * @returns {{ ok: boolean, violations: Array<{ rule: string, file: string, line?: number, message: string }> }}
 */
export function lintRepoRules(root) {
  const violations = [];
  const allFiles = walkFiles(root);

  const add = (rule, file, message, line) => {
    violations.push(line !== undefined ? { rule, file, line, message } : { rule, file, message });
  };

  // 1. Refused dependencies in every package.json
  for (const relPath of allFiles) {
    if (path.posix.basename(relPath) !== "package.json") continue;
    let pkg;
    try {
      pkg = JSON.parse(readFileSync(path.join(root, relPath), "utf8"));
    } catch {
      continue;
    }
    for (const section of ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"]) {
      const deps = pkg[section];
      if (!deps || typeof deps !== "object") continue;
      for (const name of Object.keys(deps)) {
        if (REFUSED_PACKAGES.has(name) || name.startsWith("@langchain/") || name.startsWith("@mastra/")) {
          add("refused-dependency", relPath, `Refused dependency "${name}" in ${section} (owner decision, Nov 7, 2026; see the header of script/lint-repo-rules.mjs).`);
        }
      }
    }
  }

  // 2a. Refused routes under hypher-web/src/app/
  for (const relPath of allFiles) {
    if (!relPath.startsWith("hypher-web/src/app/")) continue;
    const segments = relPath.slice("hypher-web/src/app/".length).split("/");
    for (const segment of segments) {
      if (REFUSED_APP_ROUTE_SEGMENTS.has(segment.toLowerCase())) {
        add("refused-route", relPath, `Refused surface route segment "${segment}" under hypher-web/src/app/.`);
        break;
      }
    }
  }

  // 2b. No extra per-tool extensions beyond chrome and cursor
  const extensionsDir = path.join(root, "extensions");
  if (existsSync(extensionsDir)) {
    for (const entry of readdirSync(extensionsDir, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
      if (!ALLOWED_EXTENSIONS.has(entry.name)) {
        add(
          "refused-plugin",
          `extensions/${entry.name}`,
          `Unexpected plugin/extension "${entry.name}". Tools beyond Claude Code, Codex, and Cursor use open standards (MCP, AGENTS.md, CLI).`
        );
      }
    }
  }

  // 2c. No `hypher switch` command or agent-spawning command in packages/hypher-cli/src/
  const cliSwitchFile = "packages/hypher-cli/src/commands/switch.mjs";
  if (existsSync(path.join(root, cliSwitchFile))) {
    add("refused-cli-switch", cliSwitchFile, "`hypher switch` was cut on Nov 7, 2026; Hypher never launches agents.");
  }
  const cliEntry = "packages/hypher-cli/src/cli.mjs";
  if (existsSync(path.join(root, cliEntry))) {
    const cliText = stripJsComments(readFileSync(path.join(root, cliEntry), "utf8"));
    const switchCmdMatch = cliText.match(/\bswitch\s*:\s*\(\)\s*=>/);
    if (switchCmdMatch) {
      add(
        "refused-cli-switch",
        cliEntry,
        "`hypher switch` command is banned (cut Nov 7, 2026).",
        lineNumberAt(cliText, switchCmdMatch.index ?? 0)
      );
    }
  }
  for (const relPath of allFiles) {
    if (!relPath.startsWith("packages/hypher-cli/src/") || !isCodeFile(relPath)) continue;
    const raw = readFileSync(path.join(root, relPath), "utf8");
    const stripped = stripJsComments(raw);
    const spawnRe = /\b(?:spawn|spawnSync|execFile|execFileSync)\s*\(\s*["'`](claude|codex|cursor)["'`]\s*(?:,\s*(\[[^\]]*\]))?/g;
    let m;
    while ((m = spawnRe.exec(stripped)) !== null) {
      const bin = m[1];
      const argsRaw = (m[2] ?? "").replace(/\s+/g, " ").trim();
      const isAuditedCodexConfigProbe =
        relPath === "packages/hypher-cli/src/codex.mjs" &&
        bin === "codex" &&
        (argsRaw === '["features", "list"]' || argsRaw === '["app-server"]');
      if (!isAuditedCodexConfigProbe) {
        add(
          "refused-agent-spawn",
          relPath,
          `CLI must never launch a coding agent session (${bin} ${argsRaw || "(no args)"}).`,
          lineNumberAt(stripped, m.index)
        );
      }
    }
  }

  // 2d. No MCP elicitation (cut Nov 7, 2026)
  for (const relPath of allFiles) {
    if (!isCodeFile(relPath) || isTestFile(relPath)) continue;
    if (!relPath.startsWith("hypher-web/src/") && !relPath.startsWith("packages/hypher-cli/src/")) continue;
    const raw = readFileSync(path.join(root, relPath), "utf8");
    const stripped = stripJsComments(raw);
    const elicitMatch = stripped.match(/\belicitation\/create\b|\belicitInput\b|\bmcp\.elicit\b/);
    if (elicitMatch) {
      add(
        "refused-mcp-elicitation",
        relPath,
        "MCP elicitation for approvals was cut on Nov 7, 2026.",
        lineNumberAt(stripped, elicitMatch.index ?? 0)
      );
    }
  }

  // 2e. Cursor plugin stays on v1 saves (no record_ops or /api/cli/ledger)
  for (const relPath of allFiles) {
    if (!relPath.startsWith("extensions/cursor/") || isTestFile(relPath)) continue;
    const raw = readFileSync(path.join(root, relPath), "utf8");
    const content = isCodeFile(relPath) ? stripJsComments(raw) : raw;
    const opsMatch = content.match(/\brecord_ops\b|\/api\/cli\/ledger\b/);
    if (opsMatch) {
      add(
        "cursor-v1-only",
        relPath,
        "Cursor plugin stays on v1 saves (moving Cursor to ledger ops was cut Nov 7, 2026).",
        lineNumberAt(content, opsMatch.index ?? 0)
      );
    }
  }

  // 3. Public claims honesty across READMEs, marketing copy, and door docs
  const publicDocFiles = [
    "README.md",
    "packages/hypher-cli/README.md",
    ...allFiles.filter((f) => f.startsWith("docs/doors/") && f.endsWith(".md") && !f.endsWith("mac-proof-script.md")),
    ...allFiles.filter(
      (f) => f.startsWith("hypher-web/src/components/marketing/") && /\.[cm]?[jt]sx?$/.test(f) && !isTestFile(f)
    ),
  ].filter((f) => existsSync(path.join(root, f)));

  for (const relPath of publicDocFiles) {
    const raw = readFileSync(path.join(root, relPath), "utf8");
    const text = isCodeFile(relPath) ? stripJsComments(raw) : raw;
    const lines = text.split("\n");
    const isMarketingOrRootReadme =
      relPath === "README.md" || relPath.startsWith("hypher-web/src/components/marketing/");

    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      for (const { name, pattern } of UNBACKED_SUPERLATIVES) {
        if (pattern.test(line)) {
          add("public-claims-honesty", relPath, `Unbacked public claim ${name} is forbidden.`, i + 1);
        }
      }
      if (/pull the plug/i.test(line)) {
        if (isMarketingOrRootReadme) {
          add(
            "public-claims-honesty",
            relPath,
            'Public copy must not mention "Pull the plug" until the Baton proof is recorded.',
            i + 1
          );
        } else if (!/not yet recorded|not recorded|unrecorded/i.test(line)) {
          add(
            "public-claims-honesty",
            relPath,
            'Mentions "Pull the plug" without explicitly stating it is not yet recorded.',
            i + 1
          );
        }
      }
    }
  }

  // 4. Styling boundary (hypher-web/STYLING.md): tw- Tailwind classes only in marketing surfaces
  for (const relPath of allFiles) {
    if (!relPath.startsWith("hypher-web/src/") || !/\.[jt]sx?$/.test(relPath) || isTestFile(relPath)) continue;
    if (MARKETING_TW_ALLOWLIST_FILES.has(relPath)) continue;
    if (MARKETING_TW_ALLOWLIST_PREFIXES.some((prefix) => relPath.startsWith(prefix))) continue;
    const raw = readFileSync(path.join(root, relPath), "utf8");
    const stripped = stripJsComments(raw);
    const twMatch = stripped.match(/(?:className\s*=\s*[^>\n]*|\b["'`][^"'`\n]*)\btw-[a-z][a-z0-9-]*\b/);
    if (twMatch) {
      add(
        "styling-boundary",
        relPath,
        "Tailwind `tw-` utility classes are restricted to marketing surfaces (see hypher-web/STYLING.md).",
        lineNumberAt(stripped, twMatch.index ?? 0)
      );
    }
  }

  // 5. Test hygiene (VERIFY.md rule 4): ban .skip / .only in test suites
  for (const relPath of allFiles) {
    if (!/\.(?:test|spec)\.[cm]?[jt]sx?$/.test(relPath)) continue;
    if (relPath === "script/lint-repo-rules.test.mjs") continue;
    const raw = readFileSync(path.join(root, relPath), "utf8");
    const stripped = stripJsComments(raw);
    const lines = stripped.split("\n");
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      if (/(?:^|[\s;(])(?:it|test|describe|suite)\.(?:skip|only)\s*\(/.test(line)) {
        add(
          "test-hygiene",
          relPath,
          "Skipped or focused test (.skip/.only) is forbidden by VERIFY.md rule 4.",
          i + 1
        );
      }
    }
  }

  // 6. No raw secrets committed in non-test code/config files (including .env*, .npmrc, etc.)
  for (const relPath of allFiles) {
    if (isTestFile(relPath)) continue;
    if (!isSecretScanTarget(relPath)) continue;
    const raw = readFileSync(path.join(root, relPath), "utf8");
    const lines = raw.split("\n");
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      for (const { name, pattern } of RAW_SECRET_PATTERNS) {
        if (pattern.test(line)) {
          add("no-committed-secrets", relPath, `Possible committed secret (${name}).`, i + 1);
        }
      }
    }
  }

  // 7. Accessibility reduced-motion guard in hypher-web/src/app/globals.css
  const globalsCssPath = "hypher-web/src/app/globals.css";
  if (existsSync(path.join(root, globalsCssPath))) {
    const css = readFileSync(path.join(root, globalsCssPath), "utf8");
    if (!/@media[^{]*prefers-reduced-motion:\s*reduce/.test(css)) {
      add(
        "css-reduced-motion",
        globalsCssPath,
        "hypher-web/src/app/globals.css must include @media (prefers-reduced-motion: reduce) guards."
      );
    }
  }

  return { ok: violations.length === 0, violations };
}

function parseCliArgs(argv) {
  let root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  let json = false;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--root" && argv[i + 1]) {
      root = path.resolve(argv[i + 1]);
      i += 1;
    } else if (argv[i] === "--json") {
      json = true;
    }
  }
  return { root, json };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const { root, json } = parseCliArgs(process.argv.slice(2));
  const result = lintRepoRules(root);
  if (json) {
    console.log(JSON.stringify(result, null, 2));
  } else if (result.ok) {
    console.log("ok repo rules passed (0 violations)");
  } else {
    for (const v of result.violations) {
      const loc = v.line ? `${v.file}:${v.line}` : v.file;
      console.error(`FAIL [${v.rule}] ${loc}: ${v.message}`);
    }
    console.error(`\n${result.violations.length} repo rule violation(s) found.`);
  }
  process.exit(result.ok ? 0 : 1);
}
