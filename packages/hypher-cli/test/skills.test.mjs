// `/hypher-save` and `$hypher-save`: init writes them, never over a builder's own, and uninstall takes out exactly them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { undoTrackedFile, writeTrackedFile } from "../src/manifest.mjs";
import { LOCAL_TOOLS } from "../src/commands/mcp.mjs";
import { cleanSkillText, installSkills, missingSkills, SKILL_NAMES, skillText } from "../src/skills.mjs";

function home(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "hypher-skills-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return { dir, env: { HOME: dir }, file: (tool, name) => path.join(dir, tool, "skills", name, "SKILL.md") };
}
const typed = (items) => items.map(([, command]) => command);
const undo = (manifest) => [...manifest.entries].reverse().map((entry) => undoTrackedFile(entry, cleanSkillText));

test("both tools get both commands where they look for them, and a second init changes nothing", (t) => {
  const { env, file } = home(t);
  const manifest = { entries: [] };
  assert.deepEqual(missingSkills("claude", env), ["/hypher-save", "/hypher-resume"]);
  assert.deepEqual(typed(installSkills(manifest, "claude", env).written), ["/hypher-save", "/hypher-resume"]);
  assert.deepEqual(typed(installSkills(manifest, "codex", env).written), ["$hypher-save", "$hypher-resume"]);
  for (const tool of [".claude", ".agents"]) for (const name of SKILL_NAMES) assert.equal(readFileSync(file(tool, name), "utf8"), skillText(name));
  assert.deepEqual([...missingSkills("claude", env), ...missingSkills("codex", env)], []);
  assert.deepEqual(typed(installSkills(manifest, "claude", env).written), []);
  assert.equal(manifest.entries.length, 4);
});

test("uninstall leaves the home directory as it was", (t) => {
  const { dir, env } = home(t);
  const manifest = { entries: [] };
  installSkills(manifest, "claude", env);
  installSkills(manifest, "codex", env);
  assert.deepEqual(undo(manifest), ["removed", "removed", "removed", "removed"]);
  assert.deepEqual(readdirSync(dir), []);
});

test("a builder's own skill with the same name is left alone by init and by uninstall", (t) => {
  const { env, file } = home(t);
  const mine = file(".claude", "hypher-save");
  mkdirSync(path.dirname(mine), { recursive: true });
  writeFileSync(mine, "my own\n");
  const manifest = { entries: [] };
  assert.deepEqual(installSkills(manifest, "claude", env), {
    written: [[file(".claude", "hypher-resume"), "/hypher-resume"]],
    foreign: [[mine, "/hypher-save"]],
  });
  undo(manifest);
  assert.equal(readFileSync(mine, "utf8"), "my own\n");
  assert.equal(existsSync(file(".claude", "hypher-resume")), false);
});

test("uninstall preserves edited skills with or without the marker", (t) => {
  const { env, file } = home(t);
  const manifest = { entries: [] };
  installSkills(manifest, "claude", env);
  writeFileSync(file(".claude", "hypher-save"), `${skillText("hypher-save")}One more line.\n`);
  writeFileSync(file(".claude", "hypher-resume"), "mine now\n");
  undo(manifest);
  assert.equal(readFileSync(file(".claude", "hypher-save"), "utf8"), `${skillText("hypher-save")}One more line.\n`);
  assert.equal(readFileSync(file(".claude", "hypher-resume"), "utf8"), "mine now\n");
});

test("each skill has the front matter both tools need and names only tools the bridge has", () => {
  const tools = new Set(LOCAL_TOOLS.map((tool) => tool.name));
  for (const name of SKILL_NAMES) {
    const text = skillText(name);
    assert.match(text, new RegExp(`^---\\nname: ${name}\\ndescription: [^\\n:]+\\n---\\n`));
    const named = [...text.matchAll(/`(seal|resume|acknowledge)`/g)].map((match) => match[1]);
    assert.ok(named.length > 0);
    for (const tool of named) assert.ok(tools.has(tool), tool);
  }
});

test("repeat init and uninstall preserve edits even with the original marker", (t) => {
  const { env, file } = home(t);
  const manifest = { entries: [] };
  installSkills(manifest, "codex", env);
  const saved = file(".agents", "hypher-save");
  const edited = skillText("hypher-save") + "My project instructions.\n";
  writeFileSync(saved, edited);
  const changes = installSkills(manifest, "codex", env);
  assert.equal(readFileSync(saved, "utf8"), edited);
  assert.deepEqual(changes.foreign, [[saved, "$hypher-save"]]);
  undo(manifest);
  assert.equal(readFileSync(saved, "utf8"), edited);
  assert.equal(existsSync(file(".agents", "hypher-resume")), false);
});

test("a copied marker alone cannot transfer ownership to Hypher", (t) => {
  const { env, file } = home(t);
  const mine = file(".claude", "hypher-resume");
  mkdirSync(path.dirname(mine), { recursive: true });
  const copied = skillText("hypher-resume") + "My changes.\n";
  writeFileSync(mine, copied);
  const manifest = { entries: [] };
  installSkills(manifest, "claude", env);
  assert.equal(readFileSync(mine, "utf8"), copied);
  undo(manifest);
  assert.equal(readFileSync(mine, "utf8"), copied);
});

test("a dangling skill link is never replaced", (t) => {
  const { env, file } = home(t);
  const mine = file(".agents", "hypher-save");
  mkdirSync(path.dirname(mine), { recursive: true });
  symlinkSync("custom-skill.md", mine);
  const manifest = { entries: [] };
  assert.deepEqual(installSkills(manifest, "codex", env).foreign, [[mine, "$hypher-save"]]);
  undo(manifest);
  assert.deepEqual(readdirSync(path.dirname(mine)), ["SKILL.md"]);
});

test("init upgrades an untouched managed skill and uninstall removes it", (t) => {
  const { env, file } = home(t);
  const manifest = { entries: [] };
  const saved = file(".claude", "hypher-save");
  writeTrackedFile(manifest, saved, skillText("hypher-save") + "Old version.\n", "skill");
  installSkills(manifest, "claude", env);
  assert.equal(readFileSync(saved, "utf8"), skillText("hypher-save"));
  undo(manifest);
  assert.equal(existsSync(saved), false);
});
