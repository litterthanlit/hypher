import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { afterEach, describe, expect, it, vi } from "vitest";
import { requireAdmin, requireBetaAccess, requireUserId } from "./lib/auth";
import { requireActionBetaAccess } from "./lib/actionAuth";
import { runAsApiKeyUser, runAsOAuthUser, runAsSessionUser } from "./lib/authenticatedAction";
import { hasOAuthServerSecret } from "./lib/oauthServerSecret";
import { create as createApiKey } from "./apiKeys";
import { poll as cliDevicePoll } from "./cliDevice";
import { recordFromApiRequest as recordCheckpointFromApi } from "./handoffCheckpoints";
import { recordOpsFromApiRequest, recordOpsFromOAuthRequest } from "./ledgerApi";
import { approveItem } from "./ledgerHuman";
import { exchangeAuthorizationCode } from "./oauth";
import { list as listObjects, put as putObject } from "./objects";
import { resumeFromOAuthRequest } from "./structuredHandoffs";
import { applyStripeSync } from "./subscriptions";

const CONVEX_DIR = __dirname;

const PUBLIC_WRAPPER_NAMES = new Set(["query", "mutation", "action"]);

/**
 * Approved caller-authentication or server-secret verification calls that MUST be
 * invoked (not merely referenced) inside a public Convex handler or intra-file helper.
 */
const AUTH_CALL_NAMES = new Set([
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
]);

const SERVER_SECRET_CALL_NAMES = new Set([
  "requireOAuthServerSecret",
  "hasOAuthServerSecret",
  "requireServerSecret",
  "runAsOAuthUser",
]);

const SERVER_SECRET_ENV_NAMES = new Set([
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
 * Intentionally unauthenticated public Convex entrypoints (must still invoke ratelimitConvex).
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

type HandlerAnalysis = {
  calledNames: Set<string>;
  callsApiKeysValidate: boolean;
  guardsServerSecretEnv: boolean;
};

type PublicConvexExport = {
  file: string;
  name: string;
  kind: string;
  argNames: string[];
  analysis: HandlerAnalysis;
};

type LedgerWriteFinding = {
  table: string;
  op: string;
  detail: string;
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
  if (ts.isIdentifier(node)) out.add(node.text);
  ts.forEachChild(node, (child) => collectIdentifiers(child, out));
}

function calleeName(expr: ts.LeftHandSideExpression): string | null {
  if (ts.isIdentifier(expr)) return expr.text;
  if (ts.isPropertyAccessExpression(expr)) return expr.name.text;
  return null;
}

function exprMentionsApiKeysValidate(node: ts.Node): boolean {
  if (
    ts.isPropertyAccessExpression(node) &&
    node.name.text === "validate" &&
    ts.isPropertyAccessExpression(node.expression) &&
    node.expression.name.text === "apiKeys"
  ) {
    return true;
  }
  let found = false;
  ts.forEachChild(node, (child) => {
    if (exprMentionsApiKeysValidate(child)) found = true;
  });
  return found;
}

function analyzeCallableBody(node: ts.Node): HandlerAnalysis {
  const calledNames = new Set<string>();
  let callsApiKeysValidate = false;
  let hasServerSecretEnvRead = false;
  let hasThrowOrEarlyReturn = false;

  function visit(n: ts.Node) {
    if (ts.isCallExpression(n)) {
      const name = calleeName(n.expression);
      if (name) calledNames.add(name);
      if (name === "runQuery" && n.arguments[0] && exprMentionsApiKeysValidate(n.arguments[0])) {
        callsApiKeysValidate = true;
      }
    }
    if (
      ts.isPropertyAccessExpression(n) &&
      SERVER_SECRET_ENV_NAMES.has(n.name.text) &&
      ts.isPropertyAccessExpression(n.expression) &&
      n.expression.name.text === "env"
    ) {
      hasServerSecretEnvRead = true;
    }
    if (ts.isThrowStatement(n)) {
      hasThrowOrEarlyReturn = true;
    }
    ts.forEachChild(n, visit);
  }
  visit(node);

  return {
    calledNames,
    callsApiKeysValidate,
    guardsServerSecretEnv: hasServerSecretEnvRead && hasThrowOrEarlyReturn,
  };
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

function extractLocalHelpers(sf: ts.SourceFile): Map<string, HandlerAnalysis> {
  const helpers = new Map<string, HandlerAnalysis>();
  for (const stmt of sf.statements) {
    if (ts.isFunctionDeclaration(stmt) && stmt.name && stmt.body) {
      helpers.set(stmt.name.text, analyzeCallableBody(stmt.body));
    } else if (ts.isVariableStatement(stmt)) {
      for (const decl of stmt.declarationList.declarations) {
        if (
          ts.isIdentifier(decl.name) &&
          decl.initializer &&
          (ts.isArrowFunction(decl.initializer) || ts.isFunctionExpression(decl.initializer))
        ) {
          helpers.set(decl.name.text, analyzeCallableBody(decl.initializer.body));
        }
      }
    }
  }
  for (let pass = 0; pass < 3; pass += 1) {
    for (const [, analysis] of helpers) {
      for (const name of [...analysis.calledNames]) {
        const nested = helpers.get(name);
        if (nested) {
          for (const nestedName of nested.calledNames) analysis.calledNames.add(nestedName);
          if (nested.callsApiKeysValidate) analysis.callsApiKeysValidate = true;
          if (nested.guardsServerSecretEnv) analysis.guardsServerSecretEnv = true;
        }
      }
    }
  }
  return helpers;
}

function extractLedgerTableFromQueryExpr(node: ts.Node): string | null {
  let found: string | null = null;
  function visit(n: ts.Node) {
    if (found) return;
    if (
      ts.isCallExpression(n) &&
      ts.isPropertyAccessExpression(n.expression) &&
      n.expression.name.text === "query" &&
      ts.isPropertyAccessExpression(n.expression.expression) &&
      n.expression.expression.name.text === "db"
    ) {
      const arg = n.arguments[0];
      if (arg && ts.isStringLiteral(arg) && LEDGER_TABLES.has(arg.text)) {
        found = arg.text;
        return;
      }
    }
    ts.forEachChild(n, visit);
  }
  visit(node);
  return found;
}

function extractLedgerTableFromTypeNode(typeNode: ts.TypeNode | undefined): string | null {
  if (!typeNode) return null;
  let found: string | null = null;
  function visit(n: ts.Node) {
    if (found) return;
    if (
      ts.isTypeReferenceNode(n) &&
      ts.isIdentifier(n.typeName) &&
      (n.typeName.text === "Id" || n.typeName.text === "Doc") &&
      n.typeArguments?.[0] &&
      ts.isLiteralTypeNode(n.typeArguments[0]) &&
      ts.isStringLiteral(n.typeArguments[0].literal) &&
      LEDGER_TABLES.has(n.typeArguments[0].literal.text)
    ) {
      found = n.typeArguments[0].literal.text;
      return;
    }
    ts.forEachChild(n, visit);
  }
  visit(typeNode);
  return found;
}

function extractLedgerTableFromValidator(expr: ts.Expression): string | null {
  let found: string | null = null;
  function visit(n: ts.Node) {
    if (found) return;
    if (
      ts.isCallExpression(n) &&
      ts.isPropertyAccessExpression(n.expression) &&
      n.expression.name.text === "id" &&
      n.arguments[0] &&
      ts.isStringLiteral(n.arguments[0]) &&
      LEDGER_TABLES.has(n.arguments[0].text)
    ) {
      found = n.arguments[0].text;
      return;
    }
    ts.forEachChild(n, visit);
  }
  visit(expr);
  return found;
}

function rootIdentifierOf(expr: ts.Expression): string | null {
  let cur: ts.Expression = expr;
  while (true) {
    if (ts.isParenthesizedExpression(cur) || ts.isNonNullExpression(cur) || ts.isAsExpression(cur)) {
      cur = cur.expression;
    } else if (ts.isPropertyAccessExpression(cur)) {
      cur = cur.expression;
    } else if (ts.isElementAccessExpression(cur)) {
      cur = cur.expression;
    } else {
      break;
    }
  }
  return ts.isIdentifier(cur) ? cur.text : null;
}

function ledgerTableFromIdExpr(
  expr: ts.Expression,
  trackedVars: Map<string, string>,
  trackedArgFields: Map<string, string>,
  checker?: ts.TypeChecker
): string | null {
  // 1. Explicit cast: `id as Id<"ledgerItems">`
  if (ts.isAsExpression(expr)) {
    const castTable = extractLedgerTableFromTypeNode(expr.type);
    if (castTable) return castTable;
  }
  // 2. Args property access: `args.itemId` where `itemId: v.id("ledgerItems")`
  if (ts.isPropertyAccessExpression(expr) && trackedArgFields.has(expr.name.text)) {
    return trackedArgFields.get(expr.name.text)!;
  }
  // 3. Direct identifier or property chain rooted at a variable queried/typed from a ledger table
  const rootId = rootIdentifierOf(expr);
  if (rootId && trackedVars.has(rootId)) {
    return trackedVars.get(rootId)!;
  }
  if (ts.isIdentifier(expr) && trackedArgFields.has(expr.text)) {
    return trackedArgFields.get(expr.text)!;
  }
  // 4. Full TypeScript TypeChecker resolution on real program files
  if (checker) {
    const typeStr = checker.typeToString(checker.getTypeAtLocation(expr));
    for (const table of LEDGER_TABLES) {
      if (typeStr.includes(`"${table}"`) || typeStr.includes(`'${table}'`)) {
        return table;
      }
    }
  }
  return null;
}

function analyzeConvexSourceFile(
  relFile: string,
  sf: ts.SourceFile,
  checker?: ts.TypeChecker
): {
  exports: PublicConvexExport[];
  secretLogs: string[];
  ledgerWrites: LedgerWriteFinding[];
} {
  const helpers = extractLocalHelpers(sf);
  const exports: PublicConvexExport[] = [];
  const secretLogs: string[] = [];
  const ledgerWrites: LedgerWriteFinding[] = [];

  // Track bindings that originate from any of the 7 ledger tables (queries, types, v.id args, loops).
  const trackedLedgerVars = new Map<string, string>();
  const trackedLedgerArgFields = new Map<string, string>();

  function collectLedgerBindings(node: ts.Node) {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
      const fromType = extractLedgerTableFromTypeNode(node.type);
      const fromInit = node.initializer ? extractLedgerTableFromQueryExpr(node.initializer) : null;
      const fromCopy =
        node.initializer && rootIdentifierOf(node.initializer)
          ? trackedLedgerVars.get(rootIdentifierOf(node.initializer)!)
          : null;
      const table = fromType ?? fromInit ?? fromCopy;
      if (table) trackedLedgerVars.set(node.name.text, table);
    }
    if (ts.isForOfStatement(node) && ts.isVariableDeclarationList(node.initializer)) {
      const iterRoot = rootIdentifierOf(node.expression);
      const table =
        (iterRoot ? trackedLedgerVars.get(iterRoot) : null) ??
        extractLedgerTableFromQueryExpr(node.expression);
      const decl = node.initializer.declarations[0];
      if (table && decl && ts.isIdentifier(decl.name)) {
        trackedLedgerVars.set(decl.name.text, table);
      }
    }
    if (ts.isParameter(node) && ts.isIdentifier(node.name)) {
      const fromType = extractLedgerTableFromTypeNode(node.type);
      if (fromType) trackedLedgerVars.set(node.name.text, fromType);
    }
    if (ts.isPropertyAssignment(node) && ts.isIdentifier(node.name)) {
      const fromVal = extractLedgerTableFromValidator(node.initializer);
      if (fromVal) trackedLedgerArgFields.set(node.name.text, fromVal);
    }
    ts.forEachChild(node, collectLedgerBindings);
  }
  collectLedgerBindings(sf);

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
      let analysis: HandlerAnalysis = {
        calledNames: new Set<string>(),
        callsApiKeysValidate: false,
        guardsServerSecretEnv: false,
      };

      if (firstArg && ts.isObjectLiteralExpression(firstArg)) {
        for (const prop of firstArg.properties) {
          if (ts.isPropertyAssignment(prop) && ts.isIdentifier(prop.name)) {
            if (prop.name.text === "args") {
              argNames = extractObjectPropertyNames(prop.initializer);
            } else if (prop.name.text === "handler") {
              analysis = analyzeCallableBody(prop.initializer);
            }
          } else if (ts.isMethodDeclaration(prop) && ts.isIdentifier(prop.name) && prop.name.text === "handler") {
            analysis = analyzeCallableBody(prop);
          }
        }
      } else if (firstArg) {
        analysis = analyzeCallableBody(firstArg);
      }

      // Expand local helper calls made by this handler.
      for (const name of [...analysis.calledNames]) {
        const helper = helpers.get(name);
        if (helper) {
          for (const hName of helper.calledNames) analysis.calledNames.add(hName);
          if (helper.callsApiKeysValidate) analysis.callsApiKeysValidate = true;
          if (helper.guardsServerSecretEnv) analysis.guardsServerSecretEnv = true;
        }
      }

      exports.push({
        file: relFile,
        name: decl.name.text,
        kind: callee.text,
        argNames,
        analysis,
      });
    }
  }

  // Scan AST for secret logging and both literal-table & ID-based ledger table writes.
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
        if (prop === "insert" && first && ts.isStringLiteral(first) && LEDGER_TABLES.has(first.text)) {
          ledgerWrites.push({ table: first.text, op: prop, detail: `ctx.db.insert("${first.text}", ...)` });
        } else if ((prop === "patch" || prop === "replace" || prop === "delete") && first) {
          const table = ledgerTableFromIdExpr(first, trackedLedgerVars, trackedLedgerArgFields, checker);
          if (table) {
            ledgerWrites.push({
              table,
              op: prop,
              detail: `ctx.db.${prop}(${first.getText(sf)}) -> ${table}`,
            });
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(sf);

  return { exports, secretLogs, ledgerWrites };
}

function analyzeConvexSourceText(relFile: string, source: string) {
  const sf = ts.createSourceFile(relFile, source, ts.ScriptTarget.Latest, true);
  return analyzeConvexSourceFile(relFile, sf);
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
      if (!fn.analysis.calledNames.has("ratelimitConvex")) {
        violations.push(`${fqName}: intentionally public function must invoke ratelimitConvex`);
      }
      continue;
    }

    const hasAuthCall =
      fn.analysis.callsApiKeysValidate ||
      fn.analysis.guardsServerSecretEnv ||
      [...AUTH_CALL_NAMES].some((id) => fn.analysis.calledNames.has(id));
    if (!hasAuthCall) {
      violations.push(`${fqName} (${fn.kind}): no invoked auth or server-secret verification found`);
    }

    const sensitiveArgs = fn.argNames.filter((a) => SENSITIVE_CALLER_ARGS.has(a));
    if (sensitiveArgs.length > 0) {
      const hasServerSecretCheck =
        fn.analysis.guardsServerSecretEnv ||
        [...SERVER_SECRET_CALL_NAMES].some((id) => fn.analysis.calledNames.has(id));
      if (!hasServerSecretCheck) {
        violations.push(
          `${fqName} (${fn.kind}): accepts caller-supplied ${sensitiveArgs.join(", ")} without invoking a server secret check`
        );
      }
    }

    if (
      (fn.file === "oauth.ts" || fn.file === "oauthContext.ts") &&
      fn.argNames.some((a) => a === "serverSecret" || a === "tokenHash" || a === "codeHash" || a === "now")
    ) {
      const checksOAuthSecret =
        fn.analysis.calledNames.has("requireOAuthServerSecret") ||
        fn.analysis.calledNames.has("hasOAuthServerSecret");
      if (!checksOAuthSecret) {
        violations.push(`${fqName}: OAuth function accepting secret/hash/clock args must invoke OAuth server secret check`);
      }
    }
  }
  return violations;
}

function buildConvexTypeProgram(files: string[]) {
  const absFiles = files.map((f) => path.join(CONVEX_DIR, f));
  const tsconfigPath = path.join(CONVEX_DIR, "../tsconfig.json");
  const configFile = ts.readConfigFile(tsconfigPath, ts.sys.readFile);
  const parsed = ts.parseJsonConfigFileContent(configFile.config, ts.sys, path.dirname(tsconfigPath));
  const program = ts.createProgram({
    rootNames: absFiles,
    options: { ...parsed.options, noEmit: true, skipLibCheck: true },
  });
  return { program, checker: program.getTypeChecker() };
}

type ConvexHandler = (ctx: any, args: any) => Promise<any>;
function handlerOf(fn: unknown): ConvexHandler {
  return (fn as { _handler: ConvexHandler })._handler;
}

const originalEnv = {
  STRIPE_CONVEX_SHARED_SECRET: process.env.STRIPE_CONVEX_SHARED_SECRET,
  HYPHER_OAUTH_CONSENT_SECRET: process.env.HYPHER_OAUTH_CONSENT_SECRET,
  HYPHER_CLI_DEVICE_SECRET: process.env.HYPHER_CLI_DEVICE_SECRET,
};

afterEach(() => {
  process.env.STRIPE_CONVEX_SHARED_SECRET = originalEnv.STRIPE_CONVEX_SHARED_SECRET;
  process.env.HYPHER_OAUTH_CONSENT_SECRET = originalEnv.HYPHER_OAUTH_CONSENT_SECRET;
  process.env.HYPHER_CLI_DEVICE_SECRET = originalEnv.HYPHER_CLI_DEVICE_SECRET;
});

describe("Convex security and schema policy (REVIEW.md #1, #12, #14, #18)", () => {
  const files = walkConvexTsFiles(CONVEX_DIR);
  const { program, checker } = buildConvexTypeProgram(files);
  const analyzed = files.map((file) => {
    const abs = path.join(CONVEX_DIR, file);
    const sf =
      program.getSourceFile(abs) ??
      ts.createSourceFile(file, readFileSync(abs, "utf8"), ts.ScriptTarget.Latest, true);
    return {
      file,
      ...analyzeConvexSourceFile(file, sf, checker),
    };
  });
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

  it("requires every public Convex query/mutation/action to invoke caller auth and never trust raw userId/tokenHash without a server secret", () => {
    expect(allExports.length).toBeGreaterThan(50);
    expect(checkPublicAuthViolations(allExports)).toEqual([]);
  });

  it("behaviorally rejects missing or invalid credentials across session, API-key, OAuth, and server-secret Convex entrypoints without touching protected state", async () => {
    process.env.STRIPE_CONVEX_SHARED_SECRET = "stripe-expected-secret";
    process.env.HYPHER_OAUTH_CONSENT_SECRET = "oauth-expected-secret";
    process.env.HYPHER_CLI_DEVICE_SECRET = "device-expected-secret";

    const dbInsert = vi.fn(() => {
      throw new Error("db.insert must not run for unauthorized caller");
    });
    const dbPatch = vi.fn(() => {
      throw new Error("db.patch must not run for unauthorized caller");
    });
    const dbQuery = vi.fn(() => {
      throw new Error("db.query must not run for unauthorized caller");
    });
    const runMutation = vi.fn(() => {
      throw new Error("runMutation must not run for unauthorized caller");
    });
    const unauthCtx = {
      auth: { getUserIdentity: vi.fn(async () => null) },
      db: { insert: dbInsert, patch: dbPatch, query: dbQuery, get: vi.fn(async () => null) },
      runQuery: vi.fn(async () => null),
      runMutation,
    };

    // 1. Core auth helpers reject missing/invalid credentials directly.
    await expect(requireUserId(unauthCtx as any)).rejects.toThrow(/Unauthorized/i);
    await expect(requireBetaAccess(unauthCtx as any)).rejects.toThrow(/Unauthorized/i);
    await expect(requireAdmin(unauthCtx as any)).rejects.toThrow(/Unauthorized/i);
    await expect(requireActionBetaAccess(unauthCtx as any)).rejects.toThrow(/Unauthorized/i);
    expect(hasOAuthServerSecret("wrong-secret")).toBe(false);
    expect(hasOAuthServerSecret(undefined)).toBe(false);

    // 2. Action auth wrappers never execute the protected callback when credentials fail.
    const protectedFn = vi.fn(async () => ({ ok: true }));
    const apiDenied = await runAsApiKeyUser(
      unauthCtx as any,
      { apiKey: "hyp_invalid_key", rateLimit: { bucket: "test", requests: 10, window: "1m" }, touchWhen: () => true },
      protectedFn
    );
    expect(apiDenied).toEqual({ ok: false, status: 401, error: "Unauthorized" });

    const oauthDenied = await runAsOAuthUser(
      unauthCtx as any,
      {
        tokenHash: "stolen-hash",
        resource: "https://www.hypher.app/api/mcp",
        scope: "hypher.projects.read",
        now: Date.now(),
        serverSecret: "wrong-secret",
        rateLimit: { bucket: "test", requests: 10, window: "1m" },
      },
      protectedFn
    );
    expect(oauthDenied).toEqual({ ok: false, status: 401, error: "Unauthorized" });

    await expect(
      runAsSessionUser(
        unauthCtx as any,
        { rateLimit: { bucket: "test", requests: 10, window: "1m" } },
        protectedFn
      )
    ).rejects.toThrow(/Unauthorized/i);
    expect(protectedFn).not.toHaveBeenCalled();

    // 3. Real public Convex handlers reject unauthenticated/wrong-secret calls before touching protected state.
    await expect(handlerOf(listObjects)(unauthCtx, {})).rejects.toThrow(/Unauthorized/i);
    await expect(
      handlerOf(putObject)(unauthCtx, { kind: "note", content: "hi", createdAt: 1, modifiedAt: 1 })
    ).rejects.toThrow(/Unauthorized/i);
    await expect(handlerOf(createApiKey)(unauthCtx, { name: "stolen" })).rejects.toThrow(/Unauthorized/i);
    await expect(
      handlerOf(approveItem)(unauthCtx, { projectId: "p1", itemId: "d-1" })
    ).rejects.toThrow(/Unauthorized/i);

    await expect(
      handlerOf(applyStripeSync)(unauthCtx, {
        serverSecret: "wrong-secret",
        stripeCustomerId: "cus_1",
        userId: "user_victim",
        status: "active",
      })
    ).rejects.toThrow(/Unauthorized/i);

    await expect(
      handlerOf(exchangeAuthorizationCode)(unauthCtx, {
        serverSecret: "wrong-secret",
        codeHash: "hash",
        clientId: "hypher-cursor",
        redirectUri: "cursor://cb",
        codeVerifier: "ver",
        resource: "https://www.hypher.app/api/mcp",
        accessTokenHash: "at-hash",
        now: Date.now(),
      })
    ).rejects.toThrow(/Unauthorized/i);

    await expect(
      handlerOf(cliDevicePoll)(unauthCtx, {
        serverSecret: "wrong-secret",
        deviceCodeHash: "hash",
        now: Date.now(),
      })
    ).rejects.toThrow(/Unauthorized/i);

    const cpDenied = await handlerOf(recordCheckpointFromApi)(unauthCtx, {
      apiKey: "hyp_bad_key",
      checkpoint: {},
    });
    expect(cpDenied).toMatchObject({ ok: false, status: 401 });

    const opsApiDenied = await handlerOf(recordOpsFromApiRequest)(unauthCtx, {
      apiKey: "hyp_bad_key",
      request: {},
    });
    expect(opsApiDenied).toMatchObject({ ok: false, status: 401 });

    const opsOAuthDenied = await handlerOf(recordOpsFromOAuthRequest)(unauthCtx, {
      tokenHash: "stolen-hash",
      resource: "https://www.hypher.app/api/mcp",
      scope: "hypher.projects.read",
      now: Date.now(),
      serverSecret: "wrong-secret",
      request: {},
    });
    expect(opsOAuthDenied).toMatchObject({ ok: false, status: 401 });

    const resumeOAuthDenied = await handlerOf(resumeFromOAuthRequest)(unauthCtx, {
      tokenHash: "stolen-hash",
      resource: "https://www.hypher.app/api/mcp",
      scope: "hypher.projects.read",
      now: Date.now(),
      serverSecret: "wrong-secret",
      args: {},
    });
    expect(resumeOAuthDenied).toMatchObject({ ok: false, status: 401 });

    expect(dbInsert).not.toHaveBeenCalled();
    expect(dbPatch).not.toHaveBeenCalled();
    expect(dbQuery).not.toHaveBeenCalled();
    expect(runMutation).not.toHaveBeenCalled();
  });

  it("restricts direct literal-table and ID-based writes on decision-ledger tables to ledger/handoff modules", () => {
    const badWrites: string[] = [];
    for (const entry of analyzed) {
      if (LEDGER_WRITER_ALLOWLIST_PREFIXES.some((prefix) => entry.file.startsWith(prefix))) {
        continue;
      }
      for (const w of entry.ledgerWrites) {
        badWrites.push(`${entry.file}: ${w.detail}`);
      }
    }
    expect(badWrites).toEqual([]);
  });

  it("never passes secret/token variables to console.* in convex/", () => {
    const secretLogs = analyzed.flatMap((entry) => entry.secretLogs);
    expect(secretLogs).toEqual([]);
  });

  it("counterfactual check: catches unused auth refs, trusted userId args, ID-based ledger writes, refused tables, and secret logs", () => {
    const badAuth = analyzeConvexSourceText(
      "evil-auth.ts",
      `
      export const bypass = query({
        args: { userId: v.string() },
        handler: async (ctx, args) => {
          // Mentioning requireBetaAccess in a comment or unused expression must NOT pass:
          void requireBetaAccess;
          console.log(args.userId, serverSecret);
          return ctx.db.query("objects").collect();
        },
      });
      `
    );
    const violations = checkPublicAuthViolations(badAuth.exports);
    expect(violations.some((v) => v.includes("no invoked auth"))).toBe(true);
    expect(violations.some((v) => v.includes("caller-supplied userId"))).toBe(true);
    expect(badAuth.secretLogs.some((v) => v.includes("serverSecret"))).toBe(true);

    // ID-based patch, replace, and delete on ledger rows must all be caught, not only literal insert().
    const badLedgerWrites = analyzeConvexSourceText(
      "evil-ledger.ts",
      `
      export const tamper = mutation({
        args: { wsId: v.id("workstreams"), opId: v.string() },
        handler: async (ctx, args) => {
          await requireBetaAccess(ctx);
          const item = await ctx.db.query("ledgerItems").first();
          if (item) await ctx.db.patch(item._id, { text: "tampered" });
          await ctx.db.replace(args.wsId, {} as any);
          await ctx.db.delete(args.opId as Id<"handoffOps">);
        },
      });
      `
    );
    expect(badLedgerWrites.ledgerWrites.map((w) => `${w.op}:${w.table}`)).toEqual([
      "patch:ledgerItems",
      "replace:workstreams",
      "delete:handoffOps",
    ]);

    const badTables = extractSchemaTables(`export default defineSchema({ notionImports: defineTable({}) });`);
    expect(badTables.filter((t) => REFUSED_TABLE_PATTERN.test(t))).toEqual(["notionImports"]);
  });
});
