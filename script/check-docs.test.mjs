import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, lstatSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { anchors, checkDocs } from "./check-docs.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const copy = mkdtempSync(path.join(tmpdir(), "hypher-check-docs-"));
const git = (args, cwd) => {
  const run = spawnSync("git", args, { cwd, encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  return run.stdout;
};
for (const file of git(["ls-files", "-z", "--cached", "--others", "--exclude-standard"], ROOT).split("\0").filter(Boolean)) {
  // Skip a deleted file, and a symlinked node_modules, which .gitignore's "node_modules/" does not cover.
  if (lstatSync(path.join(ROOT, file), { throwIfNoEntry: false })?.isFile()) cpSync(path.join(ROOT, file), path.join(copy, file));
}
git(["init", "-q"], copy);
after(() => rmSync(copy, { recursive: true, force: true }));

/** Check the copy with one file changed, then put the file back. */
function withChange(file, change) {
  const full = path.join(copy, file);
  const original = readFileSync(full, "utf8");
  const changed = change(original);
  assert.notEqual(changed, original, `the change to ${file} did nothing`);
  try {
    writeFileSync(full, changed);
    return checkDocs(copy).join("\n");
  } finally {
    writeFileSync(full, original);
  }
}

describe("script/check-docs.mjs", () => {
  it("passes on this repository", () => assert.deepEqual(checkDocs(copy), []));

  for (const [what, file, change, problem] of [
    ["a link to a missing file", "docs/README.md", (t) => `${t}\n[x](gone.md)\n`, /broken link gone\.md/],
    ["a link to a missing heading", "docs/EVIDENCE.md", (t) => t.replace("## Recorded runs", "## Runs"), /no heading for .*#recorded-runs/],
    ["no single next task", "docs/PLAN.md", (t) => t.replace("**Next", "**Later"), /exactly one task \*\*Next\*\*, found 0/],
    ["two next tasks", "docs/PLAN.md", (t) => t.replace("**Next", "**Next** and **Next"), /found 2/],
    ["AGENTS.md without the work queue", "AGENTS.md", (t) => t.replace("](docs/PLAN.md#active-sequence)", "](docs/PLAN.md)"), /must link to docs\/PLAN\.md#active-sequence/],
    ["a note allowed to outrank PRODUCT.md", "AGENTS.md", (t) => t.replace("disagrees with it, follow the product document", "is newer, follow the note"), /product document wins/],
    ["a conclusion that favors the note", "AGENTS.md", (t) => t.replace("disagrees with it, follow the product document", "disagrees with it, follow the note"), /product document wins/],
    ["a conclusion that is negated", "AGENTS.md", (t) => t.replace("disagrees with it, follow the product document", "disagrees with it, do not follow the product document"), /product document wins/],
    ["a second rule that favors the note", "AGENTS.md", (t) => t.replace("follow the product document.", "follow the product document. If the note is newer, follow the note."), /product document wins/],
    ["a tool that does not exist", "AGENTS.md", (t) => t.replaceAll("get_project_context", "get_project_brief"), /get_project_brief, which Hypher does not have/],
    ["no way to load memory", "AGENTS.md", (t) => t.replace(/`(resume|prepare_handoff|get_project_context)`/g, "it"), /tool to load memory/],
    ["no way to save memory", "AGENTS.md", (t) => t.replace(/`(seal|post_agent_event)`/g, "it"), /tool to save memory/],
    ["different verify skills", ".agents/skills/verify/SKILL.md", (t) => `${t}\nMore.\n`, /must be the same/],
    ["a protected file that is gone", "VERIFY.md", (t) => t.replace("convex/policy.test.ts", "convex/policies.test.ts"), /policies\.test\.ts, which does not exist/],
  ]) it(`reports ${what}`, () => assert.match(withChange(file, change), problem));

  it("builds the anchors GitHub does", () => {
    const found = anchors('# A & B\n## Use `x`\n## Use `x`\n### [Link](y) · 1\n<a id="old"></a>\n```\n# not a heading\n```\n');
    assert.deepEqual([...found].sort(), ["a--b", "link--1", "old", "use-x", "use-x-1"]);
  });
});
