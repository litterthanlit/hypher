#!/usr/bin/env node
/**
 * Structure checks for the text agents read. They hold no required wording
 * except the one safety line in `precedence`, so a document can be rewritten freely.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { alreadyUsesHypher } from "../packages/hypher-cli/src/agentsBlock.mjs";
import { protectedPaths } from "./preflight.mjs";

const LOADS = ["resume", "prepare_handoff", "get_project_context"];
const SAVES = ["seal", "post_agent_event", "record_ops"];
const TOOL_SOURCES = ["hypher-web/src/lib/mcpTools.ts", "packages/hypher-cli/src/commands/mcp.mjs"];
const FOLLOW = String.raw`(?<!\b(?:not|never) |n['’]t )\bfollow `;
const FOLLOW_PRODUCT = new RegExp(String.raw`${FOLLOW}(?:the product document|\[?(?:docs/)?PRODUCT\.md)`, "i");
const FOLLOW_NOTE = new RegExp(String.raw`${FOLLOW}(?:the|a|that) (?:Hypher |stored )?(?:note|(?:Builder )?Brief)\b`, "i");
const AGENT_TEXT = /^(AGENTS\.md|CLAUDE\.md|\.(agents|claude)\/.*\.md)$/;

/** Replace fenced code with blank lines so examples are not read as headings or links. */
const prose = (text) => text.replace(/^(```|~~~)[\s\S]*?^\1.*$/gm, (block) => block.replace(/[^\n]/g, ""));

/** GitHub's heading anchors, plus explicit `<a id>` targets. A repeated heading gets -1, -2, … */
export function anchors(text) {
  const found = new Set([...text.matchAll(/<a id="([^"]+)">/g)].map((m) => m[1]));
  const seen = new Map();
  for (const [, heading] of prose(text).matchAll(/^#{1,6} +(.+?) *#*$/gm)) {
    const slug = heading.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").toLowerCase().replace(/[^\p{L}\p{N}_\- ]/gu, "").replaceAll(" ", "-");
    const count = seen.get(slug) ?? 0;
    seen.set(slug, count + 1);
    found.add(count ? `${slug}-${count}` : slug);
  }
  return found;
}

export function checkDocs(root) {
  const problems = [];
  const read = (file) => readFileSync(path.join(root, file), "utf8");
  const listed = spawnSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "*.md", "*.mdc"], { cwd: root, encoding: "utf8" });
  if (listed.status !== 0) throw new Error(`git ls-files failed: ${listed.stderr}`);
  const docs = listed.stdout.split("\0").filter((file) => file && existsSync(path.join(root, file)));

  for (const file of docs) {
    for (const [, raw] of prose(read(file)).matchAll(/\]\(<?([^)>\s]+)>?(?: "[^"]*")?\)/g)) {
      if (/^[a-z][a-z+.-]*:/i.test(raw)) continue;
      const [target, anchor] = decodeURIComponent(raw).split("#");
      const linked = target ? path.normalize(path.join(path.dirname(file), target)) : file;
      if (!existsSync(path.join(root, linked))) problems.push(`${file}: broken link ${raw}`);
      else if (anchor && /\.mdc?$/.test(linked) && !anchors(read(linked)).has(anchor)) problems.push(`${file}: no heading for ${raw}`);
    }
  }

  const agents = read("AGENTS.md");
  for (const link of ["docs/PRODUCT.md", "docs/PLAN.md#active-sequence", "docs/EVIDENCE.md#recorded-runs", "VERIFY.md", "REVIEW.md"]) {
    if (!agents.includes(`](${link})`)) problems.push(`AGENTS.md: must link to ${link}`);
  }
  // Precedence is a safety rule: a stored note must never outrank the product document.
  const sentences = agents.replace(/\s+/g, " ").split(/(?<=[.!?]) /);
  const conflict = sentences.filter((text) => /\bnote\b/i.test(text) && /\bdisagrees?\b/i.test(text));
  if (!conflict.length || !conflict.every((text) => FOLLOW_PRODUCT.test(text)) || sentences.some((text) => FOLLOW_NOTE.test(text))) {
    problems.push('AGENTS.md: must say the product document wins ("follow the product document") when a Hypher note disagrees, and never to follow the note');
  }

  const active = read("docs/PLAN.md").match(/^## Active sequence\n([\s\S]*?)(?=^## )/m)?.[1] ?? "";
  const next = active.match(/\*\*Next\b/g)?.length ?? 0;
  if (next !== 1) problems.push(`docs/PLAN.md: Active sequence must mark exactly one task **Next**, found ${next}`);

  const tools = new Set(TOOL_SOURCES.flatMap((file) => [...read(file).matchAll(/\bname: "([a-z_]+)"/g)].map((m) => m[1])));
  const named = (text) => [...text.matchAll(/`([a-z]+(?:_[a-z]+)*)`/g)].map((m) => m[1]);
  for (const file of docs.filter((name) => AGENT_TEXT.test(name))) {
    for (const name of named(read(file))) if (name.includes("_") && !tools.has(name)) problems.push(`${file}: names the tool ${name}, which Hypher does not have`);
  }
  for (const [purpose, choices] of [["load", LOADS], ["save", SAVES]]) {
    if (!named(agents).some((name) => choices.includes(name) && tools.has(name))) problems.push(`AGENTS.md: must name a Hypher tool to ${purpose} memory`);
  }
  if (!alreadyUsesHypher(agents)) problems.push("AGENTS.md: `hypher init` would no longer see that this file covers Hypher and would add its own block");

  const skills = [".claude/skills/verify/SKILL.md", ".agents/skills/verify/SKILL.md"];
  if (read(skills[0]) !== read(skills[1])) problems.push(`${skills.join(" and ")} must be the same`);

  const guarded = protectedPaths(read("VERIFY.md"));
  if (!guarded.length) problems.push("VERIFY.md: rule 5 lists no protected files");
  for (const file of guarded) if (!existsSync(path.join(root, file))) problems.push(`VERIFY.md: rule 5 protects ${file}, which does not exist`);
  return problems;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const problems = checkDocs(path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."));
  for (const problem of problems) console.error(`FAIL ${problem}`);
  if (!problems.length) console.log("ok agent-facing docs link and match the code");
  process.exitCode = problems.length ? 1 : 0;
}
