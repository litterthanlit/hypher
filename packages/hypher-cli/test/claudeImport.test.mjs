import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { main } from "../src/cli.mjs";
import { addRepositoryBlock } from "../src/repoBlock.mjs";

function makeRepo(t) {
  const root = mkdtempSync(path.join(os.tmpdir(), "hypher-claude-import-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, "home");
  const repo = path.join(root, "repo");
  mkdirSync(home);
  mkdirSync(repo);
  const git = (...args) => execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
  git("init", "-q", "-b", "main");
  git("config", "user.email", "t@example.com");
  git("config", "user.name", "t");
  git("remote", "add", "origin", "git@github.com:acme/widgets.git");
  writeFileSync(path.join(repo, "README.md"), "# Widgets\n");
  git("add", "-A");
  git("commit", "-qm", "init");
  return { root, home, repo, git };
}

async function run(args, env, cwd) {
  const out = [];
  const code = await main(args, {
    env,
    cwd,
    stdout: { write: (text) => out.push(text) },
    stderr: { write: (text) => out.push(text) },
    stdin: Readable.from([]),
  });
  return { code, text: out.join("") };
}

test("init --repo and uninstall --repo add @AGENTS.md to an existing CLAUDE.md and restore it byte-for-byte", async (t) => {
  const w = makeRepo(t);
  const originalClaude = "# Claude instructions\n\nKeep responses concise.\n";
  writeFileSync(path.join(w.repo, "CLAUDE.md"), originalClaude);
  w.git("add", "-A");
  w.git("commit", "-qm", "add CLAUDE.md");

  const env = { HOME: w.home, PATH: process.env.PATH };
  const installed = await run(["init", "--repo"], env, w.repo);
  assert.equal(installed.code, 0, installed.text);

  const claudeAfter = readFileSync(path.join(w.repo, "CLAUDE.md"), "utf8");
  assert.match(claudeAfter, /<!-- hypher:begin/);
  assert.match(claudeAfter, /^@AGENTS\.md$/m);
  assert.match(installed.text, /CLAUDE\.md/);

  const removed = await run(["uninstall", "--repo"], env, w.repo);
  assert.equal(removed.code, 0, removed.text);
  assert.equal(readFileSync(path.join(w.repo, "CLAUDE.md"), "utf8"), originalClaude, "restored byte-for-byte");
  assert.equal(w.git("status", "--porcelain"), "");
});

test("supports .claude/CLAUDE.md with @../AGENTS.md, never invents CLAUDE.md when absent, and skips when @AGENTS.md already exists", async (t) => {
  const w = makeRepo(t);
  const env = { HOME: w.home, PATH: process.env.PATH };

  // 1. No CLAUDE.md -> none created
  await run(["init", "--repo"], env, w.repo);
  assert.equal(existsSync(path.join(w.repo, "CLAUDE.md")), false);
  assert.equal(existsSync(path.join(w.repo, ".claude", "CLAUDE.md")), false);
  await run(["uninstall", "--repo"], env, w.repo);

  // 2. .claude/CLAUDE.md -> @../AGENTS.md
  mkdirSync(path.join(w.repo, ".claude"), { recursive: true });
  const nestedOriginal = "# Nested Claude rules\n";
  writeFileSync(path.join(w.repo, ".claude", "CLAUDE.md"), nestedOriginal);
  w.git("add", "-A");
  w.git("commit", "-qm", "nested claude");

  await run(["init", "--repo"], env, w.repo);
  assert.match(readFileSync(path.join(w.repo, ".claude", "CLAUDE.md"), "utf8"), /^@\.\.\/AGENTS\.md$/m);
  await run(["uninstall", "--repo"], env, w.repo);
  assert.equal(readFileSync(path.join(w.repo, ".claude", "CLAUDE.md"), "utf8"), nestedOriginal);

  // 3. Existing @AGENTS.md in root CLAUDE.md -> skipped untouched by addRepositoryBlock
  const alreadyImporting = "# Project\n\n@AGENTS.md\n";
  writeFileSync(path.join(w.repo, "CLAUDE.md"), alreadyImporting);
  const manifest = { entries: [] };
  addRepositoryBlock(manifest, w.repo);
  assert.equal(readFileSync(path.join(w.repo, "CLAUDE.md"), "utf8"), alreadyImporting);
});

test("resolves CLAUDE.md @imports relative to each file so .claude/CLAUDE.md importing @AGENTS.md still adds @../AGENTS.md", (t) => {
  const w = makeRepo(t);
  mkdirSync(path.join(w.repo, ".claude"), { recursive: true });
  // Inside .claude/CLAUDE.md, @AGENTS.md points to .claude/AGENTS.md, not the repository root.
  writeFileSync(path.join(w.repo, ".claude", "CLAUDE.md"), "# Nested\n\n@AGENTS.md\n");
  // Inside root CLAUDE.md, @../AGENTS.md points outside the repository, not to root AGENTS.md.
  writeFileSync(path.join(w.repo, "CLAUDE.md"), "# Root\n\n@../AGENTS.md\n");

  const manifest = { entries: [] };
  addRepositoryBlock(manifest, w.repo);

  assert.match(readFileSync(path.join(w.repo, ".claude", "CLAUDE.md"), "utf8"), /^@\.\.\/AGENTS\.md$/m);
  assert.match(readFileSync(path.join(w.repo, "CLAUDE.md"), "utf8"), /^@AGENTS\.md$/m);

  // When .claude/CLAUDE.md already imports @../AGENTS.md directly, it is skipped untouched.
  const nestedWithRootImport = "# Nested\n\n@../AGENTS.md\n";
  writeFileSync(path.join(w.repo, ".claude", "CLAUDE.md"), nestedWithRootImport);
  addRepositoryBlock({ entries: [] }, w.repo);
  assert.equal(readFileSync(path.join(w.repo, ".claude", "CLAUDE.md"), "utf8"), nestedWithRootImport);
});
