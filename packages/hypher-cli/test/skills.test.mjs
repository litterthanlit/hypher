// `/hypher-save` and `$hypher-save`: init writes them, never over a builder's own, and uninstall takes out exactly them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { undoTrackedFile, writeTrackedFile } from "../src/manifest.mjs";
import { run as init } from "../src/commands/init.mjs";
import { run as uninstall } from "../src/commands/uninstall.mjs";
import { paths } from "../src/env.mjs";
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

function codexSetup(t) {
  const { dir, env, file } = home(t);
  const bin = path.join(dir, "bin");
  mkdirSync(bin);
  writeFileSync(path.join(bin, "codex"), '#!/bin/sh\necho "hooks stable true"\n', { mode: 0o755 });
  Object.assign(env, { PATH: bin, HYPHER_CREDENTIAL_STORE: "none", HYPHER_API_KEY: `hyp_${"a".repeat(32)}`, HYPHER_API_URL: "http://127.0.0.1:1" });
  t.mock.method(globalThis, "fetch", async () => { throw new Error("offline"); });
  const io = { cwd: dir, env, out() {}, err() {} };
  const p = paths(env);
  mkdirSync(path.dirname(p.codexConfig), { recursive: true });
  const original = 'model = "test"\n';
  writeFileSync(p.codexConfig, original);
  const start = () => init({ args: [], flags: { "no-path": true, "no-browser": true }, io });
  return { file, io, original, p, start };
}

for (const failed of ["codexHooks", "codexAgents"]) {
  test(`uninstall restores earlier Codex files when writing ${failed} fails`, async (t) => {
    const { io, original, p, start } = codexSetup(t);
    // A directory at the destination prevents replacing it with a file.
    mkdirSync(p[failed]);
    await assert.rejects(start(), /EISDIR|ENOTDIR|EEXIST/);
    assert.notEqual(readFileSync(p.codexConfig, "utf8"), original);
    if (failed === "codexAgents") assert.ok(existsSync(p.codexHooks));
    assert.equal(await uninstall({ flags: { yes: true }, io }), 0);
    assert.equal(readFileSync(p.codexConfig, "utf8"), original);
    if (failed === "codexAgents") assert.equal(existsSync(p.codexHooks), false);
    assert.deepEqual(readdirSync(p[failed]), []);
  });
}

for (const failed of SKILL_NAMES) {
  test(`an interrupted Codex skill install at ${failed} can be undone`, async (t) => {
    const { file, io, original, p, start } = codexSetup(t);
    // A non-directory reliably stops the write even when tests run as root.
    const obstacle = path.dirname(file(".agents", failed));
    mkdirSync(path.dirname(obstacle), { recursive: true });
    writeFileSync(obstacle, "mine");
    await assert.rejects(start(), /ENOTDIR|EEXIST/);
    assert.ok(existsSync(p.codexHooks));
    assert.ok(existsSync(p.codexAgents));
    if (failed === "hypher-resume") assert.ok(existsSync(file(".agents", "hypher-save")));
    assert.equal(await uninstall({ flags: { yes: true }, io }), 0);
    assert.equal(readFileSync(p.codexConfig, "utf8"), original);
    assert.equal(existsSync(p.codexHooks), false);
    assert.equal(existsSync(p.codexAgents), false);
    assert.equal(existsSync(file(".agents", "hypher-save")), false);
    assert.equal(readFileSync(obstacle, "utf8"), "mine");
  });
}
