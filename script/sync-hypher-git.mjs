#!/usr/bin/env node
// Copy packages/hypher-git/index.mjs into the Cursor plugin and the Hypher CLI,
// and the CLI's credential store into the Cursor plugin: each is installed
// from its own folder and cannot import outside it. Then copy the Cursor
// plugin into the CLI, because `hypher init` installs it from the npm package.
// `--check` exits 1 instead of writing when a copy is stale.
import { copyFileSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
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

// The plugin without what `init` writes itself (src/cursor.mjs) and what a person's computer has no use for.
const PLUGIN = path.join(root, "extensions/cursor");
const PLUGIN_COPY = path.join(root, "packages/hypher-cli/vendor/cursor-plugin");
const NOT_COPIED = /^(README\.md|mcp\.json|hooks\/.*|scripts\/vendor\/.*|.*\.test\.mjs|(.*\/)?\.DS_Store)$/;

function filesIn(dir) {
  return readdirSync(dir, { recursive: true }).filter((file) => statSync(path.join(dir, file)).isFile());
}

const pluginFiles = filesIn(PLUGIN).filter((file) => !NOT_COPIED.test(file));
COPIES.push(...pluginFiles.map((file) => [path.join(PLUGIN, file), path.join(PLUGIN_COPY, file)]));

function read(file) {
  try {
    return readFileSync(file);
  } catch {
    return null;
  }
}

const check = process.argv.includes("--check");
mkdirSync(PLUGIN_COPY, { recursive: true });
for (const file of filesIn(PLUGIN_COPY).filter((copied) => !pluginFiles.includes(copied))) {
  const extra = path.join(PLUGIN_COPY, file);
  if (check) {
    console.error(`${path.relative(root, extra)} is not in the Cursor plugin. Run: node script/sync-hypher-git.mjs`);
    process.exitCode = 1;
  } else {
    rmSync(extra);
    console.log(`Removed ${path.relative(root, extra)}`);
  }
}
for (const [canonical, vendored] of COPIES) {
  const same = read(vendored)?.equals(read(canonical)) ?? false;
  if (check) {
    if (!same) {
      console.error(`${path.relative(root, vendored)} is stale. Run: node script/sync-hypher-git.mjs`);
      process.exitCode = 1;
    }
  } else if (!same) {
    mkdirSync(path.dirname(vendored), { recursive: true });
    copyFileSync(canonical, vendored);
    console.log(`Updated ${path.relative(root, vendored)}`);
  }
}
