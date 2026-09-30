/**
 * The repository's AGENTS.md: `init` and `link` add the marked Hypher block,
 * creating the file if needed, unless the file already tells agents to use
 * Hypher. It goes in the manifest, so `uninstall` takes out exactly it.
 */
import path from "node:path";
import { readBytes } from "./fsutil.mjs";
import { writeTrackedFile } from "./manifest.mjs";
import { addBlock, agentsBlock, alreadyUsesHypher } from "./agentsBlock.mjs";

/**
 * @param {{ entries: any[] }} manifest
 * @param {string} root the repository root
 * @returns {{ file: string, change: "added" | "updated" | "unchanged" | "skipped" }}
 */
export function addRepositoryBlock(manifest, root) {
  const file = path.join(root, "AGENTS.md");
  const text = readBytes(file)?.toString("utf8") ?? "";
  if (alreadyUsesHypher(text)) return { file, change: "skipped" };
  return { file, change: writeTrackedFile(manifest, file, addBlock(text, agentsBlock("repository")), "agents-md") };
}

/** How to show a path: ./relative inside the working directory, ~/ under HOME, else absolute. */
export function displayPath(file, { cwd, home }) {
  if (cwd && (file === cwd || file.startsWith(`${cwd}/`))) return `./${path.relative(cwd, file)}`;
  if (home && file.startsWith(`${home}/`)) return `~/${file.slice(home.length + 1)}`;
  return file;
}
