import { test } from "node:test";
import assert from "node:assert/strict";
import {
  addBridge,
  cleanCodexHooksText,
  codexEntriesConflict,
  codexHypherEntry,
  hypherTrustKeys,
  mergeCodexHooks,
  parseKeyPath,
  projectLevelCodexHypherEntry,
  removeHypherTables,
  tomlChunks,
  trustKey,
} from "../src/codex.mjs";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { addBlock, agentsBlock, alreadyUsesHypher, hasBlock, removeBlock } from "../src/agentsBlock.mjs";

const SHIM = "/Users/you/.hypher/bin/hypher";

test("TOML keys and chunks keep every byte", () => {
  assert.deepEqual(parseKeyPath('hooks.state."/a b/hooks.json:stop:0:0"'), ["hooks", "state", "/a b/hooks.json:stop:0:0"]);
  assert.deepEqual(parseKeyPath("mcp_servers . 'odd.name'"), ["mcp_servers", "odd.name"]);
  const text = '# top\nmodel = "o3"\n\n[mcp_servers.notes]\ncommand = "notes"\n\n[[profiles]]\nname = "x"\n';
  const chunks = tomlChunks(text);
  assert.equal(chunks.map((chunk) => chunk.text).join(""), text);
  assert.deepEqual(chunks.map((chunk) => chunk.name?.join(".") ?? null), [null, "mcp_servers.notes", "profiles"]);
});

test("M0a's sign-in entry is recognized and kept apart from the bridge", () => {
  assert.equal(codexHypherEntry('[mcp_servers.hypher]\nurl = "https://www.hypher.app/api/mcp"\n').kind, "sign-in");
  assert.equal(codexHypherEntry('[mcp_servers]\nhypher = { url = "https://www.hypher.app/api/mcp" }\n').kind, "sign-in");
  assert.equal(codexHypherEntry(addBridge("", SHIM)).kind, "bridge");
  assert.equal(codexHypherEntry('[mcp_servers.hypherish]\ncommand = "x"\n'), null);
});

test("mixed command (stdio) and url (HTTP) entries are flagged as conflicts", () => {
  const mixed = '[mcp_servers.hypher]\ncommand = "/Users/you/.hypher/bin/hypher"\nargs = ["mcp"]\nurl = "https://www.hypher.app/api/mcp"\n';
  assert.equal(codexHypherEntry(mixed).kind, "conflict");

  const userBridge = codexHypherEntry(addBridge("", SHIM));
  const repoUrl = codexHypherEntry('[mcp_servers.hypher]\nurl = "https://www.hypher.app/api/mcp"\n');
  const userUrl = codexHypherEntry('[mcp_servers.hypher]\nurl = "https://www.hypher.app/api/mcp"\n');
  assert.equal(codexEntriesConflict(userBridge, repoUrl), true);
  assert.equal(codexEntriesConflict(userUrl, userBridge), true);
  assert.equal(codexEntriesConflict(userUrl, repoUrl), false);
  assert.equal(codexEntriesConflict(userBridge, userBridge), false);

  const dir = mkdtempSync(path.join(os.tmpdir(), "hypher-codex-proj-"));
  try {
    assert.equal(projectLevelCodexHypherEntry(dir), null);
    mkdirSync(path.join(dir, ".codex"), { recursive: true });
    writeFileSync(path.join(dir, ".codex", "config.toml"), '[mcp_servers.hypher]\nurl = "https://www.hypher.app/api/mcp"\n');
    const found = projectLevelCodexHypherEntry(dir);
    assert.equal(found?.file, path.join(dir, ".codex", "config.toml"));
    assert.equal(found?.entry.kind, "sign-in");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the bridge approves resume, seal, and acknowledge; removal restores the builder's file", () => {
  const original = '[mcp_servers.notes]\ncommand = "notes-mcp"\n';
  const added = addBridge(original, SHIM);
  const entry = codexHypherEntry(added);
  assert.deepEqual({ command: entry.command, args: entry.args }, { command: SHIM, args: ["mcp"] });
  for (const tool of ["resume", "seal", "acknowledge"]) assert.match(added, new RegExp(`\\[mcp_servers\\.hypher\\.tools\\.${tool}\\]\\napproval_mode = "approve"`));
  assert.equal(removeHypherTables(added, { shim: SHIM }), original);

  // Codex adds trust records for Hypher's hooks, and the builder adds a server later.
  const hooksFile = "/Users/you/.codex/hooks.json";
  const hooks = mergeCodexHooks({ hooks: { Stop: [{ hooks: [{ type: "command", command: "echo mine" }] }] } }, SHIM);
  const keys = hypherTrustKeys(hooksFile, hooks);
  assert.deepEqual(keys, [`${hooksFile}:stop:1:0`, `${hooksFile}:session_start:0:0`, `${hooksFile}:post_tool_use:0:0`], "Hypher's Stop hook sits after the builder's");
  assert.equal(trustKey(hooksFile, "SessionStart", 0, 0), `${hooksFile}:session_start:0:0`);
  const later = `${added}\n[hooks.state."${hooksFile}:session_start:0:0"]\ntrusted_hash = "sha256:aa"\n\n[hooks.state."${hooksFile}:stop:0:0"]\ntrusted_hash = "sha256:mine"\n\n[mcp_servers.later]\ncommand = "later"\n`;
  const cleaned = removeHypherTables(later, { shim: SHIM, trustKeys: keys });
  assert.equal(cleaned.includes("mcp_servers.hypher"), false);
  assert.equal(cleaned.includes("session_start:0:0"), false);
  assert.match(cleaned, /stop:0:0"\]\ntrusted_hash = "sha256:mine"/, "the builder's own hook keeps its trust");
  assert.match(cleaned, /\[mcp_servers\.later\]/);
  assert.match(cleaned, /\[mcp_servers\.notes\]/);
});

test("a bridge that is not this shim, and a sign-in entry, are never removed", () => {
  const other = addBridge("", "/elsewhere/hypher");
  assert.equal(removeHypherTables(other, { shim: SHIM }), other);
  const signIn = '[mcp_servers.hypher]\nurl = "https://www.hypher.app/api/mcp"\n';
  assert.equal(removeHypherTables(signIn, { shim: SHIM }), signIn);
});

test("Codex hooks go after the builder's own and come out cleanly", () => {
  const builder = { hooks: { SessionStart: [{ hooks: [{ type: "command", command: "echo hi" }] }] } };
  const merged = mergeCodexHooks(builder, SHIM);
  assert.equal(merged.hooks.SessionStart[0].hooks[0].command, "echo hi");
  assert.equal(merged.hooks.SessionStart[1].hooks[0].command, `"${SHIM}" hook codex SessionStart`);
  assert.equal(merged.hooks.Stop[0].hooks[0].command, `"${SHIM}" hook codex Stop`);
  assert.deepEqual(merged.hooks.PostToolUse, [{
    matcher: "^(apply_patch|mcp__hypher__seal|mcp__hypher__post_agent_event|mcp__hypher__record_ops)$",
    hooks: [{ type: "command", command: `"${SHIM}" hook codex PostToolUse`, timeout: 5 }],
  }]);
  assert.deepEqual(JSON.parse(cleanCodexHooksText(JSON.stringify(merged))), builder);
  assert.equal(cleanCodexHooksText(JSON.stringify(mergeCodexHooks({}, SHIM))), "");
});

test("doctor names only the hooks Codex does not trust yet", () => {
  const home = mkdtempSync(path.join(os.tmpdir(), "hypher-codex-doctor-"));
  try {
    const codexHome = path.join(home, ".codex");
    const hooksFile = path.join(codexHome, "hooks.json");
    mkdirSync(codexHome);
    writeFileSync(hooksFile, JSON.stringify(mergeCodexHooks({}, SHIM)));
    const shims = fileURLToPath(new URL("../../../script/baton/shims/codex", import.meta.url));
    const env = { HOME: home, PATH: `${shims}:${path.dirname(process.execPath)}:/usr/bin:/bin`, HYPHER_CREDENTIAL_STORE: "file", HYPHER_API_URL: "http://127.0.0.1:9" };
    const doctor = () => spawnSync(process.execPath, [fileURLToPath(new URL("../bin/hypher.mjs", import.meta.url)), "doctor"], { cwd: home, env, encoding: "utf8" }).stdout;
    assert.match(doctor(), /hooks SessionStart, Stop, PostToolUse are not trusted yet, so Codex skips them/);

    // An update from 0.6.1: the two older hooks were trusted before.
    const config = JSON.parse(readFileSync(hooksFile, "utf8"));
    const trust = (events) => writeFileSync(path.join(codexHome, "config.toml"), events.map((event) => {
      const [{ matcher = null, hooks: [hook] }] = config.hooks[event];
      const hash = createHash("sha256").update(JSON.stringify([event, matcher, hook.command, hook.timeout ?? null])).digest("hex");
      return `[hooks.state.${JSON.stringify(trustKey(hooksFile, event, 0, 0))}]\ntrusted_hash = "sha256:${hash}"\n`;
    }).join("\n"));
    trust(["SessionStart", "Stop"]);
    const updated = doctor();
    assert.match(updated, /hook PostToolUse is not trusted yet, so Codex skips it/);
    assert.match(updated, /run \/hooks in Codex/);
    trust(["SessionStart", "Stop", "PostToolUse"]);
    assert.match(doctor(), /hooks SessionStart, Stop, PostToolUse \(trusted\)/);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("the AGENTS.md block is added once, refreshed in place, and removed exactly", () => {
  const original = "# Agents\n\nUse pnpm.\n";
  const block = agentsBlock("repository");
  const added = addBlock(original, block);
  assert.equal(hasBlock(added), true);
  assert.equal(addBlock(added, block), added);
  assert.equal(removeBlock(added), original);
  assert.equal(removeBlock(addBlock("", block)), "");
  const edited = `${added}\nMore rules.\n`;
  assert.equal(removeBlock(edited), `${original}\nMore rules.\n`);
  assert.match(block, /<hypher-memory>/);
  assert.match(block, /skip both steps silently/);
  assert.match(agentsBlock("codex"), /hypher resume/);
});

test("a file that already tells agents to use Hypher gets no block", () => {
  assert.equal(alreadyUsesHypher("If Hypher MCP tools are connected, call prepare_handoff to resume."), true);
  assert.equal(alreadyUsesHypher("Use pnpm."), false);
  assert.equal(alreadyUsesHypher(addBlock("Use pnpm.\n", agentsBlock("repository"))), false);
});
