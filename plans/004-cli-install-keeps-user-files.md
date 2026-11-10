# Plan 004: `hypher init` and `hypher uninstall` never lose a builder's own settings

> **Executor instructions**: Follow this plan step by step. Run every
> verification command and confirm the expected result before moving to the
> next step. If anything in the "STOP conditions" section occurs, stop and
> report — do not improvise. When done, update the status row for this plan
> in `plans/README.md` — unless a reviewer dispatched you and told you they
> maintain the index.
>
> **Drift check (run first)**: `git diff --stat 7e1ff3a..HEAD -- packages/hypher-cli/src/manifest.mjs packages/hypher-cli/src/fsutil.mjs packages/hypher-cli/src/commands/init.mjs packages/hypher-cli/src/commands/uninstall.mjs packages/hypher-cli/src/repoKit.mjs packages/hypher-cli/test`
> If any of those files changed since this plan was written, compare the
> "Current state" excerpts against the live code before proceeding; on a
> mismatch, treat it as a STOP condition.

## Status

- **Priority**: P1
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none (plans/001-pr-ci-gate.md recommended)
- **Category**: bug
- **Planned at**: commit `7e1ff3a`, 2026-11-10

## Why this matters

`hypher init` edits files the builder owns: `~/.claude/settings.json`, the
Codex config and hooks files, `AGENTS.md`, and the shell startup file. The
launch checklist promises that `hypher uninstall` reverses it. Three defects
break that promise and can destroy the builder's own content:

1. **Uninstall restores a stale backup over later edits.** Run `init`, edit
   one of those files (or let Claude Code save a setting into
   `settings.json`), run `init` again (the documented way to upgrade), then
   `uninstall`. The file goes back to its bytes from before the first install
   and everything added since is lost.
2. **`init` overwrites a settings file it cannot parse.** A `settings.json`
   with a stray comma is read as empty, and `init` writes a file that contains
   only Hypher's hooks.
3. **`init` replaces a symlink with a regular file.** Builders who keep
   dotfiles under stow or chezmoi have `~/.zshrc` or `settings.json` as a
   link. The write breaks the link, and the file's permissions fall back to
   the default.

A tool that sits under every coding agent has to be safe to install and
remove. These three are the ways it currently is not.

## Current state

All paths are under `packages/hypher-cli/`. The package is plain `.mjs`, has
no dependencies, and is tested with `node --test`.

### Defect 1 (`src/manifest.mjs`)

The header comment (lines 1–6) states the promise:

```js
/**
 * The install manifest: every change `init` made, so `uninstall` removes
 * exactly that. A file nothing else touched since goes back to its original
 * bytes. A file changed since keeps those changes and loses only Hypher's
 * entries. A backup is never restored over later edits.
 */
```

`writeTrackedFile` (lines 53–78):

```js
export function writeTrackedFile(manifest, file, next, role) {
  const before = readBytes(file);
  const bytes = Buffer.isBuffer(next) ? next : Buffer.from(next, "utf8");
  const existing = manifest.entries.find((entry) => entry.kind === "file" && entry.path === file);
  if (before && before.equals(bytes)) {
    if (existing) existing.afterSha256 = sha256(bytes);
    return "unchanged";
  }
  const dir = file.replace(/\/[^/]+$/, "");
  const createdDirs = missingDirs(dir);
  mkdirSync(dir, { recursive: true });
  writeAtomic(file, bytes);
  if (existing) {
    existing.afterSha256 = sha256(bytes);
    return "updated";
  }
  manifest.entries.push({
    kind: "file",
    path: file,
    role,
    originalBase64: before ? before.toString("base64") : null,
    afterSha256: sha256(bytes),
    createdDirs,
  });
  return "added";
}
```

`undoTrackedFile` (lines 102–126), the relevant half:

```js
  if (sha256(current) === entry.afterSha256) {
    if (entry.originalBase64 === null) {
      removeFile(entry.path);
      removeEmptyDirs(entry.createdDirs);
      return "removed";
    }
    writeAtomic(entry.path, Buffer.from(entry.originalBase64, "base64"));
    return "restored";
  }
  const cleaned = clean(current.toString("utf8"));
```

The failure: on a second `init`, the file on disk contains the builder's
edits plus Hypher's block. `init` re-merges, the result equals what is on
disk, and the "unchanged" branch moves `afterSha256` to the hash of the
edited file. `originalBase64` still holds the bytes from before the first
install. At uninstall the hash matches, so the stale original is written
back. The "updated" branch has the same flaw.

`writeTrackedFile` is called for every tracked file: `src/commands/init.mjs`
lines 51, 160, 247, 267, 272, 277, `src/repoBlock.mjs:20`, and
`src/repoKit.mjs:187,192`. Fixing the function fixes all of them.

### Defect 2 (`src/fsutil.mjs:31-39` and `src/commands/init.mjs:244-247,272`)

```js
export function readJson(file, fallback = null) {
  const bytes = readBytes(file);
  if (!bytes) return fallback;
  try {
    return JSON.parse(bytes.toString("utf8"));
  } catch {
    return fallback;
  }
}
```

```js
  // 4. Claude Code: hooks, and the bridge only when M0a's sign-in is absent.
  if (tools.claude.found) {
    const settings = readJson(p.claudeSettings, {}) ?? {};
    const merged = mergeClaudeHooks(settings && typeof settings === "object" ? settings : {}, p.shim);
    const change = writeTrackedFile(manifest, p.claudeSettings, renderSettings(merged), "claude-settings");
    if (change !== "unchanged") changed.push([p.claudeSettings, `+ hooks ${installedHookEvents(merged).join(", ")}`]);
    writeManifest(manifest, env);
```

```js
    if (codexSupportsHooks(env)) {
      codexHooks = true;
      const change = writeTrackedFile(manifest, p.codexHooks, renderJson(mergeCodexHooks(readCodexHooks(env), p.shim)), "codex-hooks");
      if (change !== "unchanged") changed.push([p.codexHooks, `+ hooks ${CODEX_HOOKS.map((hook) => hook.event).join(", ")}`]);
    }
```

`readCodexHooks` (`src/codex.mjs:216-225`) also returns `{}` when the file
does not parse.

The repo kit already does this correctly. Match it
(`src/repoKit.mjs:176-185`):

```js
  const original = readBytes(settingsFile)?.toString("utf8");
  let settings = {};
  if (original !== undefined && original.trim() !== "") {
    try {
      settings = JSON.parse(original);
    } catch {
      return { ok: false, error: `${KIT_SETTINGS} is not valid JSON, so Hypher left it alone. Fix it, then run \`hypher init --repo\` again.` };
    }
    if (!isPlainObject(settings)) return { ok: false, error: `${KIT_SETTINGS} is not a JSON object, so Hypher left it alone.` };
  }
```

`init` reports through `say(...)` lines with a two-space indent and a mark
(`✓`, `–`, `✗`), and returns `summary.ok ? 0 : 1`. Example:
`say("  ✗ Could not add the Hypher MCP server to Claude Code. Run \`hypher doctor\`.");`

### Defect 3 (`src/fsutil.mjs:41-48`)

```js
/** Write through a temp file and rename, so a crash never leaves half a file. */
export function writeAtomic(file, data, { mode } = {}) {
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  writeFileSync(tmp, data, mode ? { mode } : undefined);
  if (mode) chmodSync(tmp, mode);
  renameSync(tmp, file);
}
```

`renameSync` over a symlink replaces the link itself. When no `mode` is
passed, the new file gets the process default instead of the old file's mode.

`fsutil.mjs` is not copied anywhere else in the repository
(`script/sync-hypher-git.mjs` copies only `packages/hypher-git/index.mjs` and
`src/credentials.mjs`), so no vendor sync is needed.

### Test conventions (`test/flightRecorder.test.mjs`)

- `node:test` and `node:assert/strict`; test names are full sentences.
- `world()` (line 66) builds a temp HOME and a temp git repository and returns
  `{ root, home, repo, env, git }`. `withFakeClaude(env, root)` (line 352)
  puts a fake `claude` on `PATH` so `init` sees Claude Code.
  `run(args, env, cwd)` (line 367) runs the CLI in-process and returns
  `{ code, text }`.
- The existing test that starts
  `"init adds PostToolUse beside the builder's hooks, says Already set up the second time, upgrades a 0.2.0 install; ..."`
  (line 372) edits `settings.json` between two installs and then expects
  uninstall to leave exactly the builder's original content. After this plan
  that result is reached by cleaning instead of restoring. The test must
  still pass **without being edited**.

## Commands you will need

| Purpose | Command (from the repository root) | Expected on success |
|---|---|---|
| CLI tests | `npm run test:cli` | exit 0; 192 tests passed at planning time, plus the new ones |
| One file | `node --test packages/hypher-cli/test/installSafety.test.mjs` | all pass |
| Vendor drift | `node script/sync-hypher-git.mjs --check` | exit 0, no output |
| Rehearsal | `npm run baton:rehearse` | exit 0 (needs `npm ci --ignore-scripts --no-audit --no-fund` first) |

## Scope

**In scope** (the only files you may modify):

- `packages/hypher-cli/src/manifest.mjs`
- `packages/hypher-cli/src/fsutil.mjs`
- `packages/hypher-cli/src/commands/init.mjs`
- `packages/hypher-cli/test/installSafety.test.mjs` (create)
- `packages/hypher-cli/test/flightRecorder.test.mjs` (append one test; edit no existing test)
- `plans/README.md` (status row only)

**Out of scope** (do NOT touch):

- `packages/hypher-cli/package.json` — do not bump the version. Releasing is
  the owner's step (`packages/hypher-cli/RELEASING.md`), and committed cloud
  kits pin an exact version.
- `packages/hypher-cli/vendor/**`, `packages/hypher-git/**`,
  `extensions/cursor/**` — vendored or separate.
- `src/codex.mjs` `readCodexHooks` — `doctor` and `uninstall` rely on its
  lenient behaviour. Step 4 checks the file in `init` instead.
- `src/repoKit.mjs` — it already refuses invalid JSON.
- `src/commands/uninstall.mjs` — the fix lives in `undoTrackedFile`.
- `src/credentials.mjs` — it has its own write path and is copied into the
  Cursor plugin.

## Git workflow

- Branch: `advisor/004-cli-install-keeps-user-files`, or the branch your operator named.
- One commit per defect (three commits). Plain-sentence messages, for example:
  `Uninstall keeps edits made between two installs instead of restoring the first backup`
- Do NOT push or open a pull request unless the operator instructed it.

## Steps

### Step 1: Baseline

**Verify**: `npm run test:cli` → exit 0. Note the pass count. If anything
fails before you change a file, STOP.

### Step 2: Tests for all three defects (they fail first)

Create `packages/hypher-cli/test/installSafety.test.mjs`:

```js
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
```

Append to `packages/hypher-cli/test/flightRecorder.test.mjs` (after the test
that starts `"init adds PostToolUse beside the builder's hooks"`):

```js
test("init leaves a Claude Code settings file it cannot parse exactly as it is, and says so", async () => {
  const w = world();
  const env = withFakeClaude(w.env, w.root);
  const settingsFile = path.join(w.home, ".claude", "settings.json");
  mkdirSync(path.dirname(settingsFile), { recursive: true });
  const broken = '{ "permissions": { "allow": ["Bash(npm test)"] }, }\n';
  writeFileSync(settingsFile, broken);

  const result = await run(["init", "--yes", "--no-path"], env, w.repo);

  assert.equal(readFileSync(settingsFile, "utf8"), broken, "the file is byte for byte what the builder had");
  assert.match(result.text, /settings\.json is not valid JSON, so Hypher left it alone/);
  assert.equal(result.code, 1);
});
```

**Verify**: `node --test packages/hypher-cli/test/installSafety.test.mjs`
→ fails at import (`readJsonObject` is not exported yet). That is the
expected failure; continue.

### Step 3: Defect 1 — never restore over edits (`src/manifest.mjs`)

1. Add one property to the `FileEntry` typedef:

   ```js
 * @property {boolean} [editedSinceInstall] Set when a later install found the file changed since the one before. The original is then older than those edits, so uninstall cleans and never restores.
   ```

2. In `writeTrackedFile`, directly after the `const existing = ...` line, add:

   ```js
  // Changed since the last install: the kept original predates those edits,
  // so from here on uninstall may only clean this file, never restore it.
  if (existing && before && sha256(before) !== existing.afterSha256) existing.editedSinceInstall = true;
   ```

3. In `undoTrackedFile`, change the restore condition from
   `if (sha256(current) === entry.afterSha256) {` to:

   ```js
  if (!entry.editedSinceInstall && sha256(current) === entry.afterSha256) {
   ```

4. Change the sentence in the comment above `writeTrackedFile` from
   "later installs only move the after-hash." to
   "later installs move the after-hash, and mark the file when it was edited in between."

**Verify**: after Step 5 (the test file cannot be imported until
`readJsonObject` exists). Commit this step on its own.

### Step 4: Defect 2 — refuse what cannot be read (`src/fsutil.mjs`, `src/commands/init.mjs`)

1. In `src/fsutil.mjs`, after `readJson`, add:

   ```js
/**
 * A JSON object from a file `init` is about to merge into. A missing or blank
 * file reads as {}. A file that is there but is not a JSON object is not
 * readable: the caller must leave it alone, never write over it.
 * @returns {{ ok: true, value: Record<string, unknown> } | { ok: false }}
 */
export function readJsonObject(file) {
  const bytes = readBytes(file);
  const text = bytes ? bytes.toString("utf8") : "";
  if (text.trim() === "") return { ok: true, value: {} };
  try {
    const value = JSON.parse(text);
    if (value && typeof value === "object" && !Array.isArray(value)) return { ok: true, value };
  } catch {
    // Falls through: not JSON.
  }
  return { ok: false };
}
   ```

2. In `src/commands/init.mjs`, change the import on line 19 to
   `import { readBytes, readJsonObject } from "../fsutil.mjs";` — but first
   run `grep -n "readJson(" packages/hypher-cli/src/commands/init.mjs`. If
   `readJson(` is used anywhere other than the Claude settings line, keep
   `readJson` in the import as well.

3. Replace the three lines that read, merge and write the Claude settings with:

   ```js
    const settings = readJsonObject(p.claudeSettings);
    if (!settings.ok) {
      say(`  ✗ ${displayPath(p.claudeSettings, { cwd: io.cwd, home })} is not valid JSON, so Hypher left it alone. Fix it, then run \`hypher init\` again.`);
      summary.ok = false;
    } else {
      const merged = mergeClaudeHooks(settings.value, p.shim);
      const change = writeTrackedFile(manifest, p.claudeSettings, renderSettings(merged), "claude-settings");
      if (change !== "unchanged") changed.push([p.claudeSettings, `+ hooks ${installedHookEvents(merged).join(", ")}`]);
    }
   ```

   Leave the `writeManifest(manifest, env);` line and the `if (!claudeEntry)`
   block that follows exactly as they are: the MCP entry does not depend on
   the settings file.

   `displayPath` and `home` are already used near the end of this function
   (`displayPath(file, { cwd: io.cwd, home })`). Confirm with
   `grep -n "displayPath\|const home\|home =" packages/hypher-cli/src/commands/init.mjs`
   that `home` is defined before this point. If it is defined later, print
   `p.claudeSettings` directly instead of calling `displayPath`.

4. Replace the Codex hooks block with:

   ```js
    if (codexSupportsHooks(env)) {
      const hooks = readJsonObject(p.codexHooks);
      if (!hooks.ok) {
        say(`  ✗ ${p.codexHooks} is not valid JSON, so Hypher left it alone. Fix it, then run \`hypher init\` again.`);
        summary.ok = false;
      } else {
        codexHooks = true;
        const change = writeTrackedFile(manifest, p.codexHooks, renderJson(mergeCodexHooks(hooks.value, p.shim)), "codex-hooks");
        if (change !== "unchanged") changed.push([p.codexHooks, `+ hooks ${CODEX_HOOKS.map((hook) => hook.event).join(", ")}`]);
      }
    }
   ```

   If `readCodexHooks` is now unused in `init.mjs`, remove it from the import
   on line 20. Do not change `readCodexHooks` itself.

### Step 5: Defect 3 — write through links, keep permissions (`src/fsutil.mjs`)

1. Add `lstatSync`, `realpathSync` and `statSync` to the `node:fs` import
   (keep it alphabetical).
2. Replace `writeAtomic` with:

   ```js
/** Where a write to `file` lands: the target when `file` is a symlink, so a dotfile manager's link stays a link. */
function writeTarget(file) {
  try {
    return lstatSync(file).isSymbolicLink() ? realpathSync(file) : file;
  } catch {
    // Missing, or a link that points nowhere: write the path itself.
    return file;
  }
}

/** The permissions a rewrite keeps: the file's own, when it exists. */
function existingMode(file) {
  try {
    return statSync(file).mode & 0o777;
  } catch {
    return undefined;
  }
}

/**
 * Write through a temp file and rename, so a crash never leaves half a file.
 * A symlink is followed, and a file keeps its permissions unless `mode` says otherwise.
 */
export function writeAtomic(file, data, { mode } = {}) {
  const target = writeTarget(file);
  mkdirSync(path.dirname(target), { recursive: true });
  const keep = mode ?? existingMode(target);
  const tmp = `${target}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  writeFileSync(tmp, data, keep ? { mode: keep } : undefined);
  if (keep) chmodSync(tmp, keep);
  renameSync(tmp, target);
}
   ```

**Verify** (all must hold):

- `node --test packages/hypher-cli/test/installSafety.test.mjs` → 6 pass, 0 fail.
- `npm run test:cli` → exit 0; the pass count is the Step 1 count plus 7.
- The existing test starting
  `"init adds PostToolUse beside the builder's hooks"` passes and
  `git diff 7e1ff3a..HEAD -- packages/hypher-cli/test/flightRecorder.test.mjs`
  shows only added lines (no existing line changed or removed).
- `node script/sync-hypher-git.mjs --check` → exit 0.
- If dependencies are installed: `npm run baton:rehearse` → exit 0.
- `git status --short` → only in-scope files.

Commit Steps 4 and 5 as two commits.

## Test plan

- New file `test/installSafety.test.mjs`, six tests: two for the lost-edit
  defect (second install unchanged, second install rewriting), one regression
  that an untouched file is still restored byte for byte, one for symlinks,
  one for permissions, one for `readJsonObject`.
- One new end-to-end test in `test/flightRecorder.test.mjs` for a settings
  file that does not parse.
- No existing test is edited.

## Done criteria

- [ ] `npm run test:cli` exits 0 with 7 more passing tests than the Step 1 baseline
- [ ] `node --test packages/hypher-cli/test/installSafety.test.mjs` → 6 pass
- [ ] `grep -n "editedSinceInstall" packages/hypher-cli/src/manifest.mjs` → 3 matches (typedef, set, check)
- [ ] `git diff 7e1ff3a..HEAD --stat -- packages/hypher-cli/package.json packages/hypher-cli/vendor packages/hypher-git extensions` prints nothing
- [ ] `node script/sync-hypher-git.mjs --check` exits 0
- [ ] Only the in-scope files are modified
- [ ] `plans/README.md` status row updated

## STOP conditions

- The existing test starting `"init adds PostToolUse beside the builder's hooks"`
  fails after Step 3. It expects uninstall to leave exactly the builder's
  original settings after an edit between installs. If cleaning does not
  reproduce that content (for example an emptied `hooks` key is left behind),
  report the difference between expected and actual. Do not edit the test and
  do not weaken the fix.
- Any test in `cloudKit.test.mjs` fails: the repo kit shares
  `writeTrackedFile`, and its committed-file behaviour must not change.
- `npm run baton:rehearse` fails after passing at baseline.
- `home` or `displayPath` is not available at the point Step 4 needs it and
  printing the raw path would change an existing test's expected output.
- A fix seems to need a change to `src/commands/uninstall.mjs`,
  `src/codex.mjs`, or anything under `vendor/`.

## Maintenance notes

- **Release.** These fixes reach builders only when a new CLI version is
  published, which the owner does (`packages/hypher-cli/RELEASING.md`). An
  installed CLI never updates itself, and manifests written by older versions
  have no `editedSinceInstall` field; they behave as before until the next
  `init` with the new version.
- **Not covered: a tracked file the builder deleted** between installs. The
  second install recreates it and uninstall then restores the first backup.
  Rare; left out to keep this change small.
- **Not covered: symlinks in `src/credentials.mjs`**, which has its own write
  path.
- **`writeAtomic` is used for Hypher's own state files too** (outbox,
  manifest, worktree state). They are regular files that pass an explicit
  `mode` or already have one, so their behaviour does not change; a reviewer
  should confirm no caller depended on a rewrite resetting permissions.
- **Reviewer focus.** The header comment of `manifest.mjs` ("A backup is
  never restored over later edits") is now true for every sequence of
  installs; the third test in `installSafety.test.mjs` is what keeps the
  byte-for-byte restore working for files nobody touched.
