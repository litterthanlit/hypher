/**
 * `hypher init` must not install the shim, modify shell startup files, or write
 * Claude Code / Codex hooks, MCP entries, or skills until this computer is
 * connected (or already has a stored credential).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { main } from "../src/cli.mjs";
import { paths } from "../src/env.mjs";
import { loadCredential, saveCredential } from "../src/credentials.mjs";

const KEY = `hyp_${"a1b2c3d4e5f60718".repeat(4)}`;

async function runCli(argv, env, cwd) {
  const out = [];
  const err = [];
  const code = await main(argv, {
    env,
    cwd,
    isTTY: false,
    stdout: { write: (chunk) => out.push(String(chunk)) },
    stderr: { write: (chunk) => err.push(String(chunk)) },
  });
  return { code, stdout: out.join(""), stderr: err.join("") };
}

function makeWorld(t, { url, store = "file" } = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), "hypher-init-gate-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, "home");
  const repo = path.join(root, "repo");
  const bin = path.join(root, "bin");
  mkdirSync(home, { recursive: true });
  mkdirSync(repo, { recursive: true });
  mkdirSync(bin, { recursive: true });

  // Fake Claude Code and Codex binaries (config commands only).
  const claudeBin = path.join(bin, "claude");
  writeFileSync(
    claudeBin,
    `#!/bin/sh
if [ "$1" = "--version" ]; then echo "2.1.294 (Claude Code)"; exit 0; fi
if [ "$1" = "mcp" ] && [ "$2" = "add" ]; then
  "${process.execPath}" -e '
    const fs = require("node:fs");
    const p = process.env.CLAUDE_CONFIG_DIR ? process.env.CLAUDE_CONFIG_DIR + "/.claude.json" : process.env.HOME + "/.claude.json";
    let d = {}; try { d = JSON.parse(fs.readFileSync(p, "utf8")); } catch {}
    d.mcpServers = d.mcpServers || {};
    d.mcpServers.hypher = { type: "stdio", command: process.argv[1], args: ["mcp"] };
    fs.writeFileSync(p, JSON.stringify(d, null, 2) + "\\n");
  ' "$7"
  exit 0
fi
if [ "$1" = "mcp" ] && [ "$2" = "remove" ]; then
  "${process.execPath}" -e '
    const fs = require("node:fs");
    const p = process.env.CLAUDE_CONFIG_DIR ? process.env.CLAUDE_CONFIG_DIR + "/.claude.json" : process.env.HOME + "/.claude.json";
    try {
      const d = JSON.parse(fs.readFileSync(p, "utf8"));
      if (d.mcpServers) delete d.mcpServers.hypher;
      fs.writeFileSync(p, JSON.stringify(d, null, 2) + "\\n");
    } catch {}
  '
  exit 0
fi
exit 0
`,
  );
  chmodSync(claudeBin, 0o755);

  const codexBin = path.join(bin, "codex");
  writeFileSync(
    codexBin,
    `#!/bin/sh
if [ "$1" = "--version" ]; then echo "codex-cli 0.161.0"; exit 0; fi
if [ "$1" = "features" ] && [ "$2" = "list" ]; then echo "hooks  experimental  true"; exit 0; fi
exit 0
`,
  );
  chmodSync(codexBin, 0o755);

  // Git repo with a GitHub remote.
  const git = (...args) => execFileSync("git", args, { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  git("init", "-q", "-b", "main");
  git("config", "user.email", "builder@example.test");
  git("config", "user.name", "Builder");
  git("remote", "add", "origin", "https://github.com/acme/demo.git");
  writeFileSync(path.join(repo, "README.md"), "# demo\n");
  git("add", "README.md");
  git("commit", "-q", "-m", "initial");

  // Seed pre-existing builder config files so tests verify byte-for-byte preservation.
  const shellRc = path.join(home, ".zshenv");
  const claudeSettings = path.join(home, ".claude", "settings.json");
  const claudeJson = path.join(home, ".claude.json");
  const codexConfig = path.join(home, ".codex", "config.toml");
  mkdirSync(path.dirname(claudeSettings), { recursive: true });
  mkdirSync(path.dirname(codexConfig), { recursive: true });
  const originals = {
    [shellRc]: "export EDITOR=vim\n",
    [claudeSettings]: '{\n  "model": "sonnet"\n}\n',
    [claudeJson]: '{\n  "mcpServers": {}\n}\n',
    [codexConfig]: 'model = "gpt-5"\n',
  };
  for (const [file, content] of Object.entries(originals)) writeFileSync(file, content);

  const env = {
    HOME: home,
    SHELL: "/bin/zsh",
    PATH: `${bin}:${process.env.PATH}`,
    HYPHER_CREDENTIAL_STORE: store,
    HYPHER_API_URL: url,
    HYPHER_MACHINE_NAME: "test-laptop",
    GIT_CONFIG_NOSYSTEM: "1",
  };
  return { root, home, repo, env, originals, p: paths(env) };
}

async function startDeviceServer(t, { initialMode = "cancel" } = {}) {
  const state = { mode: initialMode, starts: 0, revokes: 0 };
  const grants = new Map();
  let seq = 0;
  const server = createServer((req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : null;
      if (state.latest) res.setHeader("x-hypher-latest-cli", state.latest);
      if (req.url === "/api/cli/device" && req.method === "POST") {
        state.starts += 1;
        seq += 1;
        const deviceCode = `hdc_${String(seq).padStart(64, "0")}`;
        grants.set(deviceCode, body);
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            deviceCode,
            userCode: "KQ7-M2P",
            verificationUri: "http://127.0.0.1/connect",
            verificationUriComplete: "http://127.0.0.1/connect?code=KQ7-M2P",
            expiresIn: 60,
            interval: 0.01,
          }),
        );
        return;
      }
      if (req.url === "/api/cli/device/token" && req.method === "POST") {
        const grant = grants.get(body?.deviceCode);
        if (state.mode === "cancel") {
          res.writeHead(400, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: "access_denied" }));
          return;
        }
        if (state.mode === "expire") {
          res.writeHead(400, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: "expired_token" }));
          return;
        }
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            status: "approved",
            apiKey: KEY,
            keyId: state.keyId ?? "key_1",
            keyName: "Hypher CLI · test-laptop",
            ...(grant?.repository
              ? { link: { repository: grant.repository, projectId: "proj_1", projectName: "Demo" } }
              : {}),
          }),
        );
        return;
      }
      if (req.url === "/api/cli/key" && req.method === "DELETE") {
        state.revokes += 1;
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true }));
        return;
      }
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "not found" }));
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    server.closeAllConnections?.();
    server.close();
  });
  return { url: `http://127.0.0.1:${server.address().port}`, state };
}

function assertNothingInstalled(w) {
  for (const [file, content] of Object.entries(w.originals)) {
    assert.equal(readFileSync(file, "utf8"), content, `expected ${file} to stay byte-for-byte unchanged`);
  }
  assert.equal(existsSync(w.p.shim), false, "shim should not be installed");
  assert.equal(existsSync(w.p.libDir), false, "lib copy should not be installed");
  assert.equal(existsSync(w.p.config), false, "config.json should not be written");
  assert.equal(existsSync(w.p.manifest), false, "manifest.json should not be written");
  assert.equal(existsSync(w.p.codexHooks), false, "codex hooks.json should not be created");
  assert.equal(existsSync(w.p.codexAgents), false, "codex AGENTS.md should not be created");
  assert.equal(existsSync(w.p.claudeSkills), false, "claude skills should not be created");
  assert.equal(existsSync(w.p.codexSkills), false, "codex skills should not be created");
  assert.equal(existsSync(path.join(w.repo, "AGENTS.md")), false, "repo AGENTS.md should not be created");
}

test("cancelling browser approval during init leaves shell, Claude Code, Codex, and ~/.hypher/bin untouched", async (t) => {
  const server = await startDeviceServer(t, { initialMode: "cancel" });
  const w = makeWorld(t, { url: server.url });

  const res = await runCli(["init", "--no-browser"], w.env, w.repo);
  assert.equal(res.code, 1);
  assert.match(res.stdout, /cancelled in the browser/i);
  assert.match(res.stdout, /Nothing was installed/i);
  assertNothingInstalled(w);
});

test("an expired approval leaves the installer untouched", async (t) => {
  const server = await startDeviceServer(t, { initialMode: "expire" });
  const w = makeWorld(t, { url: server.url });
  const res = await runCli(["init", "--no-browser"], w.env, w.repo);
  assert.equal(res.code, 1);
  assert.match(res.stdout, /code expired/i);
  assertNothingInstalled(w);
});

test("uninstall can revoke the approved key even if copying the CLI failed", async (t) => {
  const server = await startDeviceServer(t, { initialMode: "approve" });
  const w = makeWorld(t, { url: server.url });
  mkdirSync(w.p.hypherHome);
  writeFileSync(w.p.libDir, "block the copy\n");
  await assert.rejects(runCli(["init", "--no-browser"], w.env, w.repo), { code: "EEXIST" });
  rmSync(w.p.libDir);
  assert.equal(existsSync(w.p.credentials), true);
  assert.equal((await runCli(["uninstall", "--yes"], w.env, w.repo)).code, 0);
  assert.equal(server.state.revokes, 1);
  assert.equal(existsSync(w.p.credentials), false);
});

test("unreachable Hypher during first init leaves shell, Claude Code, Codex, and ~/.hypher/bin untouched", async (t) => {
  const w = makeWorld(t, { url: "http://127.0.0.1:1" });
  t.mock.method(globalThis, "fetch", async () => {
    throw new Error("offline");
  });

  const res = await runCli(["init", "--no-browser"], w.env, w.repo);
  assert.equal(res.code, 1);
  assert.match(res.stdout, /Hypher unavailable/);
  assert.match(res.stdout, /Nothing was installed/i);
  assertNothingInstalled(w);
});

test("credential store failure during first init leaves shell, Claude Code, Codex, and ~/.hypher/bin untouched", async (t) => {
  const server = await startDeviceServer(t, { initialMode: "approve" });
  const w = makeWorld(t, { url: server.url, store: "none" });

  const res = await runCli(["init", "--no-browser"], w.env, w.repo);
  assert.equal(res.code, 1);
  assert.match(res.stdout, /No credential store/);
  assert.match(res.stdout, /Nothing was installed/i);
  assertNothingInstalled(w);
});

test("init stops if the store accepts a credential but the hooks cannot read it back", async (t) => {
  const server = await startDeviceServer(t, { initialMode: "approve" });
  const w = makeWorld(t, { url: server.url, store: "libsecret" });
  const stub = path.join(w.root, "bin", "secret-tool");
  writeFileSync(stub, '#!/bin/sh\n[ "$1" = store ] || exit 1\ncat >/dev/null\n', { mode: 0o755 });

  const res = await runCli(["init", "--no-browser", "--json"], w.env, w.repo);
  assert.equal(res.code, 1);
  assert.match(res.stderr, /could not read/i);
  assert.ok(!res.stderr.includes(KEY) && !res.stdout.includes(KEY));
  assert.equal(JSON.parse(res.stdout).ok, false);
  assertNothingInstalled(w);
});

test("file-store write errors preserve the failed init summary and leave no temporary credential", async (t) => {
  const server = await startDeviceServer(t, { initialMode: "approve" });
  const w = makeWorld(t, { url: server.url });
  mkdirSync(w.p.credentials, { recursive: true }); // A file cannot be renamed onto this directory.

  const res = await runCli(["init", "--no-browser", "--json"], w.env, w.repo);
  assert.equal(res.code, 1);
  assert.match(res.stderr, /could not save/i);
  assert.match(res.stderr, /Revoke the unused key/);
  assert.ok(!res.stderr.includes(KEY) && !res.stdout.includes(KEY));
  const summary = JSON.parse(res.stdout);
  assert.equal(summary.ok, false);
  assert.deepEqual(summary.changed, []);
  assert.deepEqual(readdirSync(w.p.hypherHome).sort(), ["credentials", "state"]);
  assertNothingInstalled(w);
});

test("init --json emits valid JSON with ok: false and changed: [] when connection is cancelled", async (t) => {
  const server = await startDeviceServer(t, { initialMode: "cancel" });
  const w = makeWorld(t, { url: server.url });

  const res = await runCli(["init", "--no-browser", "--json"], w.env, w.repo);
  assert.equal(res.code, 1);
  const parsed = JSON.parse(res.stdout);
  assert.equal(parsed.ok, false);
  assert.deepEqual(parsed.changed, []);
  assert.equal(parsed.key, null);
  assertNothingInstalled(w);
});

test("a second init after a cancelled attempt succeeds and uninstall removes ~/.hypher and restores builder files", async (t) => {
  const server = await startDeviceServer(t, { initialMode: "cancel" });
  server.state.latest = "0.5.1";
  const w = makeWorld(t, { url: server.url });

  const cancelled = await runCli(["init", "--no-browser"], w.env, w.repo);
  assert.equal(cancelled.code, 1);
  assert.equal(existsSync(w.p.versionCheck), true);
  assertNothingInstalled(w);

  server.state.mode = "approve";
  const approved = await runCli(["init", "--no-browser"], w.env, w.repo);
  assert.equal(approved.code, 0, approved.stdout + approved.stderr);
  assert.equal(existsSync(w.p.shim), true);
  assert.equal(existsSync(w.p.codexHooks), true);
  assert.equal(existsSync(path.join(w.repo, "AGENTS.md")), true);

  const removed = await runCli(["uninstall", "--yes"], w.env, w.repo);
  assert.equal(removed.code, 0, removed.stdout + removed.stderr);
  assert.equal(existsSync(w.p.hypherHome), false, "uninstall should remove ~/.hypher completely");
  for (const [file, content] of Object.entries(w.originals)) {
    assert.equal(readFileSync(file, "utf8"), content, `uninstall should restore ${file} byte-for-byte`);
  }
});

test("an already-connected computer still updates hooks and skills when init runs offline", async (t) => {
  const w = makeWorld(t, { url: "http://127.0.0.1:1" });
  assert.equal(saveCredential(KEY, w.env).ok, true);
  t.mock.method(globalThis, "fetch", async () => {
    throw new Error("offline");
  });

  const res = await runCli(["init", "--no-browser"], w.env, w.repo);
  assert.equal(res.code, 0, res.stdout + res.stderr);
  assert.match(res.stdout, /Connected/);
  assert.equal(existsSync(w.p.shim), true);
  assert.equal(existsSync(w.p.codexHooks), true);
  assert.equal(existsSync(path.join(w.p.claudeSkills, "hypher-save", "SKILL.md")), true);
});

test("init does not claim a pre-existing empty home and remove files added later", async (t) => {
  const server = await startDeviceServer(t, { initialMode: "approve" });
  const w = makeWorld(t, { url: server.url });
  mkdirSync(w.p.hypherHome);
  assert.equal((await runCli(["init", "--no-browser"], w.env, w.repo)).code, 0);
  const customFile = path.join(w.p.hypherHome, "my-notes.txt");
  writeFileSync(customFile, "keep me\n");
  assert.equal((await runCli(["uninstall", "--yes"], w.env, w.repo)).code, 0);
  assert.equal(readFileSync(customFile, "utf8"), "keep me\n");
});

test("pre-existing user files inside ~/.hypher survive init and uninstall", async (t) => {
  const server = await startDeviceServer(t, { initialMode: "approve" });
  const w = makeWorld(t, { url: server.url });
  const customFile = path.join(w.p.hypherHome, "my-notes.txt");
  mkdirSync(w.p.hypherHome, { recursive: true });
  writeFileSync(customFile, "keep me\n");

  const approved = await runCli(["init", "--no-browser"], w.env, w.repo);
  assert.equal(approved.code, 0, approved.stdout + approved.stderr);

  const removed = await runCli(["uninstall", "--yes"], w.env, w.repo);
  assert.equal(removed.code, 0, removed.stdout + removed.stderr);
  assert.equal(readFileSync(customFile, "utf8"), "keep me\n", "uninstall must keep pre-existing files in ~/.hypher");
  assert.equal(existsSync(w.p.shim), false, "uninstall still removes Hypher's own files");
});

/** Finish the install, then uninstall: the key must be revoked and everything put back, however the first try ended. */
async function assertRetryThenUninstallIsClean(w, server) {
  const retried = await runCli(["init", "--no-browser"], w.env, w.repo);
  assert.equal(retried.code, 0, retried.stdout + retried.stderr);
  assert.match(retried.stdout, /Connected · key "Hypher CLI · test-laptop"/);

  const removed = await runCli(["uninstall", "--yes"], w.env, w.repo);
  assert.equal(removed.code, 0, removed.stdout + removed.stderr);
  assert.match(removed.stdout, /revoked key "Hypher CLI · test-laptop"/);
  assert.match(removed.stdout, /deleted the credential/);
  assert.equal(server.state.revokes, 1, "uninstall should revoke the key");
  assert.equal(existsSync(w.p.hypherHome), false, "uninstall should remove ~/.hypher completely");
  for (const [file, content] of Object.entries(w.originals)) {
    assert.equal(readFileSync(file, "utf8"), content, `uninstall should restore ${file} byte-for-byte`);
  }
}

test("an install stopped right after approval still lets uninstall revoke the key", async (t) => {
  const server = await startDeviceServer(t, { initialMode: "approve" });
  const w = makeWorld(t, { url: server.url });

  // The process ends the moment "Approved" is printed.
  await assert.rejects(
    main(["init", "--no-browser"], {
      env: w.env,
      cwd: w.repo,
      isTTY: false,
      stdout: { write: (chunk) => { if (String(chunk).includes("✓ Approved")) throw new Error("stopped"); } },
      stderr: { write() {} },
    }),
    /stopped/,
  );
  await assertRetryThenUninstallIsClean(w, server);
});

test("init does not ask for approval when ~/.hypher cannot be written", async (t) => {
  const server = await startDeviceServer(t, { initialMode: "approve" });
  const w = makeWorld(t, { url: server.url });
  writeFileSync(w.p.hypherHome, "in the way\n");

  const res = await runCli(["init", "--no-browser", "--json"], w.env, w.repo);
  assert.equal(res.code, 1);
  assert.equal(server.state.starts, 0, "no approval should be asked for");
  assert.match(res.stderr, /cannot write to/);
  assert.match(res.stderr, /Nothing was installed/i);
  const parsed = JSON.parse(res.stdout);
  assert.equal(parsed.ok, false);
  assert.deepEqual(parsed.changed, []);
  assert.equal(readFileSync(w.p.hypherHome, "utf8"), "in the way\n");
  for (const [file, content] of Object.entries(w.originals)) assert.equal(readFileSync(file, "utf8"), content);
});

test("when the install record cannot be saved after approval, init keeps no key and exits cleanly", async (t) => {
  const server = await startDeviceServer(t, { initialMode: "approve" });
  const w = makeWorld(t, { url: server.url });
  mkdirSync(w.p.manifest, { recursive: true }); // ~/.hypher is writable, but this one write fails.

  const res = await runCli(["init", "--no-browser", "--json"], w.env, w.repo);
  assert.equal(res.code, 1);
  const summary = JSON.parse(res.stdout);
  assert.equal(summary.ok, false);
  assert.equal(summary.key, null);
  assert.match(res.stderr, /Revoke the unused key/);
  assert.ok(!res.stderr.includes(KEY) && !res.stdout.includes(KEY));
  assert.equal(loadCredential(w.env).apiKey, null, "a key with no install record should not stay on this computer");
  assert.deepEqual(readdirSync(w.p.hypherHome).sort(), ["manifest.json", "state"], "no temporary file should be left");
  assert.equal(existsSync(w.p.shim), false);
  for (const [file, content] of Object.entries(w.originals)) assert.equal(readFileSync(file, "utf8"), content);
});

test("a reconnect that fails puts the earlier install record and settings back", async (t) => {
  const server = await startDeviceServer(t, { initialMode: "approve" });
  const w = makeWorld(t, { url: server.url, store: "libsecret" });
  const key = path.join(w.root, "keyring");
  const keyring = (lookup) => writeFileSync(
    path.join(w.root, "bin", "secret-tool"),
    `#!/bin/sh\ncase "$1" in store) cat > "${key}";; lookup) ${lookup};; clear) rm -f "${key}";; esac\n`,
    { mode: 0o755 },
  );
  keyring(`cat "${key}"`);
  assert.equal((await runCli(["init", "--no-browser"], w.env, w.repo)).code, 0);
  const before = [w.p.manifest, w.p.config].map((file) => readFileSync(file, "utf8"));

  // The key is gone, and the keyring now takes a new one without giving it back.
  rmSync(key);
  keyring("exit 1");
  server.state.keyId = "key_2";
  const res = await runCli(["init", "--no-browser"], w.env, w.repo);
  assert.equal(res.code, 1);
  assert.match(res.stdout, /could not read back/);
  assert.deepEqual([w.p.manifest, w.p.config].map((file) => readFileSync(file, "utf8")), before);
  assert.equal(existsSync(key), false, "the unreadable key should not stay in the keyring");
});
