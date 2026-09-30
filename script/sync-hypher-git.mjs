#!/usr/bin/env node
// Copy packages/hypher-git/index.mjs into the Cursor plugin and the Hypher CLI,
// which are installed from their own folders and cannot import outside them.
// `--check` exits 1 instead of writing when a copy is stale.
import { copyFileSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CANONICAL = path.join(root, "packages/hypher-git/index.mjs");
const VENDORED = [
  path.join(root, "extensions/cursor/scripts/vendor/hypher-git.mjs"),
  path.join(root, "packages/hypher-cli/vendor/hypher-git.mjs"),
];

function read(file) {
  try {
    return readFileSync(file);
  } catch {
    return null;
  }
}

const check = process.argv.includes("--check");
for (const vendored of VENDORED) {
  const same = read(vendored)?.equals(read(CANONICAL)) ?? false;
  if (check) {
    if (!same) {
      console.error(`${path.relative(root, vendored)} is stale. Run: node script/sync-hypher-git.mjs`);
      process.exitCode = 1;
    }
  } else if (!same) {
    copyFileSync(CANONICAL, vendored);
    console.log(`Updated ${path.relative(root, vendored)}`);
  }
}
