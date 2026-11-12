// What init and uninstall owe a builder's own files: later edits survive,
// a link stays a link, and a file Hypher cannot read is left alone.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, lstatSync, mkdtempSync, readFileSync, readlinkSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { undoTrackedFile, writeTrackedFile } from "../src/manifest.mjs";
import { readJsonObject, writeAtomic } from "../src/fsutil.mjs";

function tempDir(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "hypher-install-safety-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const BLOCK = "# hypher\n";
const clean = (text) => text.replace(BLOCK, "");

test("an edit made between two installs survives uninstall when the second install changes nothing", (t) => {
  const file = path.join(tempDir(t), "rc");
  writeFileSync(file, "original\n");
  const manifest = { entries: [] };
  assert.equal(writeTrackedFile(manifest, file, `original\n${BLOCK}`, "shell-path"), "added");
  writeFileSync(file, `original\n${BLOCK}mine\n`);
  assert.equal(writeTrackedFile(manifest, file, `original\n${BLOCK}mine\n`, "shell-path"), "unchanged");
  assert.equal(undoTrackedFile(manifest.entries[0], clean), "cleaned");
  assert.equal(readFileSync(file, "utf8"), "original\nmine\n");
});

test("an edit made between two installs survives uninstall when the second install rewrites the file", (t) => {
  const file = path.join(tempDir(t), "rc");
  writeFileSync(file, "original\n");
  const manifest = { entries: [] };
  writeTrackedFile(manifest, file, `original\n${BLOCK}`, "shell-path");
  writeFileSync(file, "original\nmine\n");
  assert.equal(writeTrackedFile(manifest, file, `original\nmine\n${BLOCK}`, "shell-path"), "updated");
  assert.equal(undoTrackedFile(manifest.entries[0], clean), "cleaned");
  assert.equal(readFileSync(file, "utf8"), "original\nmine\n");
});

test("a file nobody edited still goes back to its original bytes, across two installs", (t) => {
  const file = path.join(tempDir(t), "rc");
  writeFileSync(file, "original\n");
  const manifest = { entries: [] };
  writeTrackedFile(manifest, file, `original\n${BLOCK}`, "shell-path");
  assert.equal(writeTrackedFile(manifest, file, `original\n${BLOCK}`, "shell-path"), "unchanged");
  assert.equal(undoTrackedFile(manifest.entries[0], () => null), "restored");
  assert.equal(readFileSync(file, "utf8"), "original\n");
});

test("writing through a symlink changes the target and keeps the link", (t) => {
  const dir = tempDir(t);
  const target = path.join(dir, "dotfiles-settings.json");
  const link = path.join(dir, "settings.json");
  writeFileSync(target, "{}\n");
  symlinkSync(target, link);
  writeAtomic(link, '{"a":1}\n');
  assert.equal(lstatSync(link).isSymbolicLink(), true);
  assert.equal(readlinkSync(link), target);
  assert.equal(readFileSync(target, "utf8"), '{"a":1}\n');
});

test("a rewrite keeps the file's permissions unless a mode is given", (t) => {
  const file = path.join(tempDir(t), "private");
  writeFileSync(file, "one\n");
  chmodSync(file, 0o600);
  writeAtomic(file, "two\n");
  assert.equal(statSync(file).mode & 0o777, 0o600);
  writeAtomic(file, "three\n", { mode: 0o644 });
  assert.equal(statSync(file).mode & 0o777, 0o644);
});

test("readJsonObject reads a missing or blank file as empty and refuses anything that is not a JSON object", (t) => {
  const dir = tempDir(t);
  const file = path.join(dir, "settings.json");
  assert.deepEqual(readJsonObject(file), { ok: true, value: {} });
  writeFileSync(file, "  \n");
  assert.deepEqual(readJsonObject(file), { ok: true, value: {} });
  writeFileSync(file, '{"permissions":{}}');
  assert.deepEqual(readJsonObject(file), { ok: true, value: { permissions: {} } });
  writeFileSync(file, '{"permissions":{},}');
  assert.deepEqual(readJsonObject(file), { ok: false });
  writeFileSync(file, "[1,2]");
  assert.deepEqual(readJsonObject(file), { ok: false });
});
