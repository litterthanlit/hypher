/**
 * The repository's AGENTS.md: `init` and `link` add the marked Hypher block,
 * creating the file if needed, unless the file already tells agents to use
 * Hypher. It goes in the manifest, so `uninstall` takes out exactly it.
 */
import path from "node:path";
import { readBytes } from "./fsutil.mjs";
import { writeTrackedFile } from "./manifest.mjs";
import { BLOCK_BEGIN, BLOCK_END, addBlock, agentsBlock, alreadyUsesHypher, removeBlock } from "./agentsBlock.mjs";

const CLAUDE_IMPORT_LINE_RE = /^\s*@([^\s]+)(?:\s|$)/gm;

export function claudeImportBlock(importRef = "@AGENTS.md") {
  return [BLOCK_BEGIN, importRef, BLOCK_END, ""].join("\n");
}

function alreadyImportsRepoAgentsOrHypher(text, file, root) {
  if (alreadyUsesHypher(text)) return true;
  const outside = removeBlock(text);
  const targetAgents = path.resolve(root, "AGENTS.md");
  const baseDir = path.dirname(path.resolve(file));
  CLAUDE_IMPORT_LINE_RE.lastIndex = 0;
  let match;
  while ((match = CLAUDE_IMPORT_LINE_RE.exec(outside)) !== null) {
    const rawRef = match[1];
    if (!rawRef || rawRef.startsWith("~") || path.isAbsolute(rawRef)) continue;
    if (path.resolve(baseDir, rawRef) === targetAgents) return true;
  }
  return false;
}

/**
 * When a repository already has `CLAUDE.md` or `.claude/CLAUDE.md`, Claude Code loads it in preference to `AGENTS.md`
 * unless it imports the repository-root `AGENTS.md`. Never creates a `CLAUDE.md` where none exists; tracks edits so
 * uninstall restores the builder's file byte-for-byte.
 * @param {{ entries: any[] }} manifest
 * @param {string} root
 * @returns {Array<{ file: string, rel: string, change: "added" | "updated" | "unchanged" | "skipped" }>}
 */
export function syncClaudeAgentsImport(manifest, root) {
  const candidates = [
    ["CLAUDE.md", "@AGENTS.md"],
    [path.join(".claude", "CLAUDE.md"), "@../AGENTS.md"],
  ];
  const touched = [];
  for (const [rel, importRef] of candidates) {
    const file = path.join(root, rel);
    const raw = readBytes(file);
    if (raw === null) continue;
    const text = raw.toString("utf8");
    if (alreadyImportsRepoAgentsOrHypher(text, file, root)) {
      touched.push({ file, rel: rel.replace(/\\/g, "/"), change: "skipped" });
      continue;
    }
    const change = writeTrackedFile(manifest, file, addBlock(text, claudeImportBlock(importRef)), "claude-md");
    touched.push({ file, rel: rel.replace(/\\/g, "/"), change });
  }
  return touched;
}

/**
 * @param {{ entries: any[] }} manifest
 * @param {string} root the repository root
 * @returns {{ file: string, change: "added" | "updated" | "unchanged" | "skipped", claudeImports: Array<{ file: string, rel: string, change: string }> }}
 */
export function addRepositoryBlock(manifest, root) {
  const file = path.join(root, "AGENTS.md");
  const text = readBytes(file)?.toString("utf8") ?? "";
  const claudeImports = syncClaudeAgentsImport(manifest, root);
  if (alreadyUsesHypher(text)) return { file, change: "skipped", claudeImports };
  return {
    file,
    change: writeTrackedFile(manifest, file, addBlock(text, agentsBlock("repository")), "agents-md"),
    claudeImports,
  };
}

/** How to show a path: ./relative inside the working directory, ~/ under HOME, else absolute. */
export function displayPath(file, { cwd, home }) {
  if (cwd && (file === cwd || file.startsWith(`${cwd}/`))) return `./${path.relative(cwd, file)}`;
  if (home && file.startsWith(`${home}/`)) return `~/${file.slice(home.length + 1)}`;
  return file;
}
