#!/usr/bin/env node
// Transpile the hypher-web/shared modules the CLI uses into
// packages/hypher-cli/vendor, so the note renderer and validators the server
// uses are exactly what the CLI runs (Node 20 cannot run TypeScript).
// `--check` exits 1 instead of writing when a copy is stale.
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(path.join(root, "hypher-web", "package.json"));
const ts = require("typescript");

export const SHARED_FOR_CLI = [
  "structuredHandoff",
  "branchRule",
  "handoffNote",
  "handoffSeal",
  "secretScan",
  "checkCommand",
  // The decision ledger (M2 slice 6): the op shapes and their checks, what `seal` means there, and the note as the CLI shows it.
  // Not vendored on purpose: ledgerApi, ledgerFold, ledgerNote, ledgerStore. The server owns the fold and the note; the CLI keeps its own words.
  "ledgerOps",
  "ledgerSeal",
  "ledgerNoteLocal",
];

export const SHARED_FOR_CURSOR = ["secretScan"];

export function transpileShared(name) {
  const source = readFileSync(path.join(root, "hypher-web/shared", `${name}.ts`), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, removeComments: false },
    fileName: `${name}.ts`,
  });
  const body = outputText.replace(/from "(\.\/[^"]+)"/g, (_, spec) => `from "${spec}.mjs"`);
  return `// Generated from hypher-web/shared/${name}.ts by script/sync-hypher-shared.mjs. Do not edit.\n${body}`;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const check = process.argv.includes("--check");
  const targets = [
    ...SHARED_FOR_CLI.map((name) => ({ name, target: path.join(root, "packages/hypher-cli/vendor", `${name}.mjs`) })),
    ...SHARED_FOR_CURSOR.map((name) => ({ name, target: path.join(root, "extensions/cursor/scripts/vendor", `${name}.mjs`) })),
  ];
  for (const { name, target } of targets) {
    const next = transpileShared(name);
    let current = null;
    try {
      current = readFileSync(target, "utf8");
    } catch {
      current = null;
    }
    if (current === next) continue;
    if (check) {
      console.error(`${path.relative(root, target)} is stale. Run: node script/sync-hypher-shared.mjs`);
      process.exitCode = 1;
    } else {
      writeFileSync(target, next);
      console.log(`Updated ${path.relative(root, target)}`);
    }
  }
}
