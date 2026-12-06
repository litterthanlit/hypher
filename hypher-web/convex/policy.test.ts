import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const CONVEX_DIR = __dirname;

const PUBLIC_WRAPPER_NAMES = new Set(["query", "mutation", "action"]);

/**
 * Approved caller-authentication or server-secret verification calls inside a
 * public Convex handler (or in an intra-file helper invoked by that handler).
 */
const AUTH_IDENTIFIERS = new Set([
  "requireBetaAccess",
  "requireUserId",
  "requireAdmin",
  "requireActionBetaAccess",
  "runAsApiKeyUser",
  "runAsOAuthUser",
  "runAsSessionUser",
  "requireOAuthServerSecret",
  "hasOAuthServerSecret",
  "requireServerSecret",
  "validateApiKey",
  "getUserIdentity",
  "STRIPE_CONVEX_SHARED_SECRET",
  "HYPHER_OAUTH_CONSENT_SECRET",
  "HYPHER_CLI_DEVICE_SECRET",
]);

const SERVER_SECRET_IDENTIFIERS = new Set([
  "requireOAuthServerSecret",
  "hasOAuthServerSecret",
  "requireServerSecret",
  "runAsOAuthUser",
  "STRIPE_CONVEX_SHARED_SECRET",
  "HYPHER_OAUTH_CONSENT_SECRET",
  "HYPHER_CLI_DEVICE_SECRET",
]);

/** Sensitive identity/token args that a public function may NEVER trust without a server secret. */
const SENSITIVE_CALLER_ARGS = new Set([
  "userId",
  "tokenHash",
  "codeHash",
  "deviceCodeHash",
]);

/**
 * Intentionally unauthenticated public Convex entrypoints (must still be rate-limited).
 * Keep this list minimal and audited.
 */
const INTENTIONALLY_PUBLIC_FUNCTIONS = new Set([
  "beta.ts:submitRequest",
]);

/**
 * Legacy tables kept only for additive-schema deployment safety (packages/hypher-cli/RELEASING.md).
 * No new tables matching refused-surface names may ever be added.
 */
const FROZEN_LEGACY_REFUSED_TABLES = new Set([
  "canvasShares",
  "digestPrefs",
  "digestReplyTokens",
]);

const REFUSED_TABLE_PATTERN = /(canvas|digest|notion|healthring|ambientask|orchestrat|sqlite)/i;

const LEDGER_TABLES = new Set([
  "projectLedger",
  "handoffOps",
  "ledgerItems",
  "workstreams",
  "ledgerDisputes",
  "ledgerCheckpoints",
  "ledgerShadowChecks",
]);

const LEDGER_WRITER_ALLOWLIST_PREFIXES = [
  "ledger",
  "structuredHandoffs.ts",
  "lib/ledger",
  "lib/captureLedgerBridge.ts",
  "objects.ts",
];

const SECRET_LOG_IDENTIFIERS = new Set([
  "serverSecret",
  "apiKey",
  "plainKey",
  "accessToken",
  "refreshToken",
  "tokenHash",
  "codeHash",
  "deviceCodeHash",
  "pat",
]);

type PublicConvexExport = {
  file: string;
  name: string;
  kind: string;
  argNames: string[];
  identifiersInHandler: Set<string>;
};

function walkConvexTsFiles(dir: string, relBase = ""): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "_generated") continue;
    const abs = path.join(dir, entry.name);
    const rel = relBase ? `${relBase}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      out.push(...walkConvexTsFiles(abs, rel));
    } else if (entry.isFile() && entry.name.endsWith(".ts") && !entry.name.endsWith(".test.ts")) {
      out.push(rel);
    }
  }
  return out.sort();
}

function collectIdentifiers(node: ts.Node, out: Set<string>) {
  if (ts.isIdentifier(node)) {
    out.add(node.text);
  }
  ts.forEachChild(node, (child) => collectIdentifiers(child, out));
}

function extractObjectPropertyNames(expr: ts.Expression | undefined): string[] {
  if (!expr || !ts.isObjectLiteralExpression(expr)) return [];
  const names: string[] = [];
  for (const prop of expr.properties) {
    if (ts.isPropertyAssignment(prop) || ts.isShorthandPropertyAssignment(prop)) {
      if (ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name)) {
        names.push(prop.name.text);
      }
    }
  }
  return names;
}

function extractLocalHelperIdentifiers(sf: ts.SourceFile): Map<string, Set<string>> {
  const helpers = new Map<string, Set<string>>();
  for (const stmt of sf.statements) {
    if (ts.isFunctionDeclaration(stmt) && stmt.name && stmt.body) {
      const ids = new Set<string>();
      collectIdentifiers(stmt.body, ids);
      helpers.set(stmt.name.text, ids);
    } else if (ts.isVariableStatement(stmt)) {
      for (const decl of stmt.declarationList.declarations) {
        if (
          ts.isIdentifier(decl.name) &&
          decl.initializer &&
          (ts.isArrowFunction(decl.initializer) || ts.isFunctionExpression(decl.initializer))
        ) {
          const ids = new Set<string>();
          collectIdentifiers(decl.initializer.body, ids);
          helpers.set(decl.name.text, ids);
        }
      }
    }
  }
  // Propagate one level of local helper calls (e.g. handler -> requireMyAuth -> requireUserId).
  for (let pass = 0; pass < 3; pass += 1) {
    for (const [, ids] of helpers) {
      for (const id of [...ids]) {
        const nested = helpers.get(id);
        if (nested) {
          for (const nestedId of nested) ids.add(nestedId);
        }
      }
    }
  }
  return helpers;
}

function analyzeConvexFile(relFile: string, source: string): {
  exports: PublicConvexExport[];
  secretLogs: string[];
  ledgerWrites: Array<{ table: string; op: string }>;
} {
  const sf = ts.createSourceFile(relFile, source, ts.ScriptTarget.Latest, true);
  const helpers = extractLocalHelperIdentifiers(sf);
  const exports: PublicConvexExport[] = [];
  const secretLogs: string[] = [];
  const ledgerWrites: Array<{ table: string; op: string }> = [];

  for (const stmt of sf.statements) {
    if (!ts.isVariableStatement(stmt)) continue;
    const isExported = stmt.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
    if (!isExported) continue;

    for (const decl of stmt.declarationList.declarations) {
      if (!ts.isIdentifier(decl.name) || !decl.initializer || !ts.isCallExpression(decl.initializer)) {
        continue;
      }
      const callee = decl.initializer.expression;
      if (!ts.isIdentifier(callee) || !PUBLIC_WRAPPER_NAMES.has(callee.text)) {
        continue;
      }
      const firstArg = decl.initializer.arguments[0];
      let argNames: string[] = [];
      const ids = new Set<string>();

      if (firstArg && ts.isObjectLiteralExpression(firstArg)) {
        for (const prop of firstArg.properties) {
          if (ts.isPropertyAssignment(prop) && ts.isIdentifier(prop.name)) {
            if (prop.name.text === "args") {
              argNames = extractObjectPropertyNames(prop.initializer);
            } else if (prop.name.text === "handler") {
              collectIdentifiers(prop.initializer, ids);
            }
          } else if (ts.isMethodDeclaration(prop) && ts.isIdentifier(prop.name) && prop.name.text === "handler") {
            collectIdentifiers(prop, ids);
          }
        }
      } else if (firstArg) {
        collectIdentifiers(firstArg, ids);
      }

      // Expand any local helper functions called inside the handler.
      for (const id of [...ids]) {
        const helperIds = helpers.get(id);
        if (helperIds) {
          for (const hId of helperIds) ids.add(hId);
        }
      }

      exports.push({
        file: relFile,
        name: decl.name.text,
        kind: callee.text,
        argNames,
        identifiersInHandler: ids,
      });
    }
  }

  // Scan AST for secret logging and direct ledger table writes.
  function visit(node: ts.Node) {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const obj = node.expression.expression;
      const prop = node.expression.name.text;
      if (ts.isIdentifier(obj) && obj.text === "console" && ["log", "info", "warn", "error", "debug"].includes(prop)) {
        for (const arg of node.arguments) {
          const argIds = new Set<string>();
          collectIdentifiers(arg, argIds);
          for (const secretId of SECRET_LOG_IDENTIFIERS) {
            if (argIds.has(secretId)) {
              secretLogs.push(`${relFile}: console.${prop} references "${secretId}"`);
            }
          }
        }
      }

      if (
        (prop === "insert" || prop === "patch" || prop === "replace" || prop === "delete") &&
        ts.isPropertyAccessExpression(obj) &&
        obj.name.text === "db"
      ) {
        const first = node.arguments[0];
        if (first && ts.isStringLiteral(first) && LEDGER_TABLES.has(first.text)) {
          ledgerWrites.push({ table: first.text, op: prop });
        }
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(sf);

  return { exports, secretLogs, ledgerWrites };
}

function extractSchemaTables(source: string): string[] {
  const sf = ts.createSourceFile("schema.ts", source, ts.ScriptTarget.Latest, true);
  const tables: string[] = [];
  function visit(node: ts.Node) {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "defineSchema" &&
      node.arguments[0] &&
      ts.isObjectLiteralExpression(node.arguments[0])
    ) {
      tables.push(...extractObjectPropertyNames(node.arguments[0]));
    }
    ts.forEachChild(node, visit);
  }
  visit(sf);
  return tables;
}

function checkPublicAuthViolations(exports: PublicConvexExport[]): string[] {
  const violations: string[] = [];
  for (const fn of exports) {
    const fqName = `${fn.file}:${fn.name}`;
    if (INTENTIONALLY_PUBLIC_FUNCTIONS.has(fqName)) {
      if (!fn.identifiersInHandler.has("ratelimitConvex")) {
        violations.push(`${fqName}: intentionally public function must call ratelimitConvex`);
      }
      continue;
    }

    const hasApiKeyValidate =
      fn.identifiersInHandler.has("apiKeys") && fn.identifiersInHandler.has("validate");
    const hasAuth =
      hasApiKeyValidate || [...AUTH_IDENTIFIERS].some((id) => fn.identifiersInHandler.has(id));
    if (!hasAuth) {
      violations.push(`${fqName} (${fn.kind}): no recognized auth or server-secret verification found`);
    }

    const sensitiveArgs = fn.argNames.filter((a) => SENSITIVE_CALLER_ARGS.has(a));
    if (sensitiveArgs.length > 0) {
      const hasServerSecret = [...SERVER_SECRET_IDENTIFIERS].some((id) => fn.identifiersInHandler.has(id));
      if (!hasServerSecret) {
        violations.push(
          `${fqName} (${fn.kind}): accepts caller-supplied ${sensitiveArgs.join(", ")} without verifying a server secret`
        );
      }
    }

    if (
      (fn.file === "oauth.ts" || fn.file === "oauthContext.ts") &&
      fn.argNames.some((a) => a === "serverSecret" || a === "tokenHash" || a === "codeHash" || a === "now")
    ) {
      const checksOAuthSecret =
        fn.identifiersInHandler.has("requireOAuthServerSecret") ||
        fn.identifiersInHandler.has("hasOAuthServerSecret");
      if (!checksOAuthSecret) {
        violations.push(`${fqName}: OAuth function accepting secret/hash/clock args must check OAuth server secret`);
      }
    }
  }
  return violations;
}

describe("Convex security and schema policy (REVIEW.md #1, #12, #14, #18)", () => {
  const files = walkConvexTsFiles(CONVEX_DIR);
  const analyzed = files.map((file) => ({
    file,
    ...analyzeConvexFile(file, readFileSync(path.join(CONVEX_DIR, file), "utf8")),
  }));
  const allExports = analyzed.flatMap((entry) => entry.exports);

  it("refuses any new canvas, digest, Notion, health-ring, ambient-ask, orchestration, or SQLite tables in schema.ts", () => {
    const schemaSource = readFileSync(path.join(CONVEX_DIR, "schema.ts"), "utf8");
    const tables = extractSchemaTables(schemaSource);
    expect(tables.length).toBeGreaterThan(10);
    const forbidden = tables.filter(
      (name) => REFUSED_TABLE_PATTERN.test(name) && !FROZEN_LEGACY_REFUSED_TABLES.has(name)
    );
    expect(forbidden).toEqual([]);
  });

  it("requires every public Convex query/mutation/action to authenticate its caller and never trust raw userId/tokenHash without a server secret", () => {
    expect(allExports.length).toBeGreaterThan(50);
    expect(checkPublicAuthViolations(allExports)).toEqual([]);
    // Pin the wrapper guarantee: runAsOAuthUser itself checks hasOAuthServerSecret before rate-limiting.
    const authActionSrc = readFileSync(path.join(CONVEX_DIR, "lib/authenticatedAction.ts"), "utf8");
    const oauthIdx = authActionSrc.indexOf("export async function runAsOAuthUser");
    expect(oauthIdx).toBeGreaterThan(-1);
    const oauthBody = authActionSrc.slice(oauthIdx, oauthIdx + 800);
    const secretPos = oauthBody.indexOf("hasOAuthServerSecret");
    const ratePos = oauthBody.indexOf("allowed(");
    expect(secretPos).toBeGreaterThan(-1);
    expect(ratePos).toBeGreaterThan(secretPos);
  });

  it("restricts direct writes on decision-ledger tables to ledger/handoff modules", () => {
    const badWrites: string[] = [];
    for (const entry of analyzed) {
      if (LEDGER_WRITER_ALLOWLIST_PREFIXES.some((prefix) => entry.file.startsWith(prefix))) {
        continue;
      }
      for (const w of entry.ledgerWrites) {
        badWrites.push(`${entry.file}: direct ctx.db.${w.op}("${w.table}")`);
      }
    }
    expect(badWrites).toEqual([]);
  });

  it("never passes secret/token variables to console.* in convex/", () => {
    const secretLogs = analyzed.flatMap((entry) => entry.secretLogs);
    expect(secretLogs).toEqual([]);
  });

  it("counterfactual check: catches unauthenticated exports, trusted userId args, refused tables, and secret console logs", () => {
    const badFile = analyzeConvexFile(
      "evil.ts",
      `
      export const leak = query({
        args: { userId: v.string() },
        handler: async (ctx, args) => {
          console.log(args.userId, serverSecret);
          return ctx.db.query("objects").collect();
        },
      });
      `
    );
    const violations = checkPublicAuthViolations(badFile.exports);
    expect(violations.some((v) => v.includes("no recognized auth"))).toBe(true);
    expect(violations.some((v) => v.includes("caller-supplied userId"))).toBe(true);
    expect(badFile.secretLogs.some((v) => v.includes("serverSecret"))).toBe(true);

    const badTables = extractSchemaTables(`export default defineSchema({ notionImports: defineTable({}) });`);
    expect(badTables.filter((t) => REFUSED_TABLE_PATTERN.test(t))).toEqual(["notionImports"]);
  });
});
