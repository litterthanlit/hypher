#!/usr/bin/env node
// Copy packages/hypher-git/index.mjs into the Cursor plugin and the Hypher CLI,
// and the CLI's credential store into the Cursor plugin: each is installed
// from its own folder and cannot import outside it.
// `--check` exits 1 instead of writing when a copy is stale.
import { copyFileSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const GIT = path.join(root, "packages/hypher-git/index.mjs");
const CREDENTIALS = path.join(root, "packages/hypher-cli/src/credentials.mjs");
const COPIES = [
  [GIT, path.join(root, "extensions/cursor/scripts/vendor/hypher-git.mjs")],
  [GIT, path.join(root, "packages/hypher-cli/vendor/hypher-git.mjs")],
  [CREDENTIALS, path.join(root, "extensions/cursor/scripts/vendor/hypher-credentials.mjs")],
];

function read(file) {
  try {
    return readFileSync(file);
  } catch {
    return null;
  }
}

const check = process.argv.includes("--check");
for (const [canonical, vendored] of COPIES) {
  const same = read(vendored)?.equals(read(canonical)) ?? false;
  if (check) {
    if (!same) {
      console.error(`${path.relative(root, vendored)} is stale. Run: node script/sync-hypher-git.mjs`);
      process.exitCode = 1;
    }
  } else if (!same) {
    copyFileSync(canonical, vendored);
    console.log(`Updated ${path.relative(root, vendored)}`);
  }
}
