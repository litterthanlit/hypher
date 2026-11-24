/**
 * Cold-start rule discovery (`hypher seed`, and opt-in prompt during `hypher init` / `hypher link`).
 * Extracts candidate standing constraints from `CLAUDE.md`, `.claude/CLAUDE.md`, `AGENTS.md`
 * (excluding Hypher's own managed block), `.cursorrules`, and `.cursor/rules/*.{mdc,md}`.
 *
 * Privacy invariants:
 * - Never uploads whole files or code blocks.
 * - Drops any bullet that matches `findSecret`.
 * - Caps at 12 concise rules (<= 240 chars each), shown to the builder before sending.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { removeBlock } from "./agentsBlock.mjs";
import { findSecret } from "./secrets.mjs";

export const MAX_SEED_RULES = 12;
const MAX_RULE_LEN = 240;
const MIN_RULE_LEN = 8;

const HEADING_CUE = /\b(?:rules?|constraints?|invariants?|guardrails?|boundaries|never|do\s+not|don't)\b/i;
const LINE_CUE = /\b(?:never|do\s+not|don't|must(?:\s+not)?|always|refuse|forbid(?:den)?|prohibit(?:ed)?|cannot|can't|only\s+(?:use|allow|run|write|send|store|keep))\b/i;

function stripFrontmatter(text) {
  if (!text.startsWith("---")) return text;
  const match = /^---\r?\n[\s\S]*?\r?\n---\r?\n?/.exec(text);
  return match ? text.slice(match[0].length) : text;
}

function cleanBullet(raw) {
  return raw
    .replace(/`+/g, "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

function extractFromMarkdown(rawText, relFile, { stripHypherBlock = false } = {}) {
  const base = stripHypherBlock ? removeBlock(rawText) : rawText;
  const body = stripFrontmatter(base);
  const out = [];
  let inFence = false;
  let ruleSection = false;

  for (const rawLine of body.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (trimmed.startsWith("```")) {
      inFence = !inFence;
      continue;
    }
    if (inFence || !trimmed) continue;
    if (trimmed === "@AGENTS.md" || trimmed === "@../AGENTS.md") continue;

    const heading = /^#{1,6}\s+(.+)$/.exec(trimmed);
    if (heading) {
      ruleSection = HEADING_CUE.test(heading[1]);
      continue;
    }

    const bullet = /^(?:[-*]|\d+\.)\s+(.+)$/.exec(trimmed);
    if (!bullet) continue;
    const candidate = cleanBullet(bullet[1]);
    if (candidate.length < MIN_RULE_LEN || candidate.length > MAX_RULE_LEN) continue;
    if (!ruleSection && !LINE_CUE.test(candidate)) continue;
    if (findSecret(candidate)) continue;
    out.push({ text: candidate, file: relFile });
  }
  return out;
}

/**
 * Scan repo rule files for concise, secret-free candidate constraints.
 * @param {string} root
 * @returns {{ text: string, file: string }[]}
 */
export function discoverRepoRules(root) {
  if (!root || !existsSync(root)) return [];
  /** @type {{ rel: string, stripHypherBlock?: boolean }[]} */
  const candidates = [
    { rel: "CLAUDE.md", stripHypherBlock: true },
    { rel: path.join(".claude", "CLAUDE.md"), stripHypherBlock: true },
    { rel: "AGENTS.md", stripHypherBlock: true },
    { rel: ".cursorrules" },
  ];

  const cursorRulesDir = path.join(root, ".cursor", "rules");
  if (existsSync(cursorRulesDir)) {
    try {
      const names = readdirSync(cursorRulesDir)
        .filter((name) => name.endsWith(".mdc") || name.endsWith(".md"))
        .sort();
      for (const name of names) {
        candidates.push({ rel: path.join(".cursor", "rules", name) });
      }
    } catch {
      // Unreadable rules directory; ignore.
    }
  }

  const seen = new Set();
  const collected = [];
  for (const item of candidates) {
    const full = path.join(root, item.rel);
    if (!existsSync(full)) continue;
    let content = "";
    try {
      content = readFileSync(full, "utf8");
    } catch {
      continue;
    }
    const extracted = extractFromMarkdown(content, item.rel.replace(/\\/g, "/"), {
      stripHypherBlock: Boolean(item.stripHypherBlock),
    });
    for (const rule of extracted) {
      const key = rule.text.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      collected.push(rule);
      if (collected.length >= MAX_SEED_RULES) return collected;
    }
  }
  return collected;
}
