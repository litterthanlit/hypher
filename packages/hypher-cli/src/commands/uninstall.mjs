/**
 * `hypher uninstall`: remove exactly what `init` added, following the
 * manifest. Files nothing else touched come back byte for byte; files edited
 * since keep those edits and lose only Hypher's entries. The key is revoked
 * on the server; offline, this says so and links to Settings → API keys.
 */
import { rmSync } from "node:fs";
import { API_KEYS_URL, paths } from "../env.mjs";
import { readConfig } from "../config.mjs";
import { deleteCredential, loadCredential } from "../credentials.mjs";
import { createClient, HypherUnavailable } from "../api.mjs";
import { readManifest, undoTrackedFile } from "../manifest.mjs";
import { cleanSettingsText } from "../claude.mjs";
import { cleanCodexHooksText, hypherTrustKeys, readCodexHooks, removeHypherTables } from "../codex.mjs";
import { removeBlock } from "../agentsBlock.mjs";
import { cleanSkillText } from "../skills.mjs";
import { CURSOR_ROLE, throughCursorLink } from "../cursor.mjs";
import { removePathBlock } from "../shellPath.mjs";
import { claudeHypherServer, claudeMcpRemove, detectTools } from "../tools.mjs";
import { readJson, writeAtomic } from "../fsutil.mjs";
import { uninstallRepoKit } from "../repoKit.mjs";
import { repoIdentity } from "../../vendor/hypher-git.mjs";

/**
 * How to take only Hypher's entries out of a file edited since install.
 * @param {{ shim: string, trustKeys: string[] }} context
 */
function cleaners(context) {
  return {
    "claude-settings": cleanSettingsText,
    // Codex writes a trust record for each hook the builder approves; those go too.
    "codex-config": (text) => removeHypherTables(text, context),
    "codex-hooks": cleanCodexHooksText,
    "codex-agents": removeBlock,
    "agents-md": removeBlock,
    "claude-md": removeBlock,
    "shell-path": removePathBlock,
    skill: cleanSkillText,
    // One the builder changed is theirs, as with a skill.
    [CURSOR_ROLE]: () => null,
    // Hypher's own files: when edited since, there is nothing of the builder's to keep.
    shim: () => null,
  };
}

function readLine(stdin) {
  return new Promise((resolve) => {
    stdin.setEncoding?.("utf8");
    stdin.once("data", (chunk) => resolve(String(chunk).trim()));
    stdin.once("end", () => resolve(""));
  });
}

/**
 * `hypher uninstall --repo`: take the cloud kit out of this repository and nothing else. It needs no manifest in
 * ~/.hypher and does not touch the key, the credential, or the hooks on this computer. Plain `uninstall` is unchanged.
 */
function runRepo({ io }) {
  const identity = repoIdentity(io.cwd);
  if (!identity.root) {
    io.err("hypher uninstall --repo: run this inside a git repository.");
    return 2;
  }
  const undone = uninstallRepoKit(identity.root);
  if (undone.length === 0) {
    io.out("The Hypher cloud kit is not in this repository. Nothing to undo.");
    return 0;
  }
  io.out("Hypher cloud kit removed from this repository.");
  for (const line of undone) io.out(`  ✓ ${line}`);
  io.out("  Nothing was committed. Review with `git status`, then commit the removal.");
  return 0;
}

export async function run({ flags, io }) {
  if (flags.repo) return runRepo({ io });
  const env = io.env;
  const p = paths(env);
  const manifest = readManifest(env);
  if (manifest.entries.length === 0) {
    io.out("Hypher is not installed on this computer (no install manifest). Nothing to undo.");
    return 0;
  }
  if (!flags.yes) {
    if (!io.isTTY) {
      io.err("hypher uninstall: run with --yes to confirm.");
      return 2;
    }
    io.stdout.write("Remove Hypher from this computer and revoke its key? [y/N] ");
    const answer = await readLine(io.stdin);
    if (!/^y(es)?$/i.test(answer)) {
      io.out("Nothing changed.");
      return 0;
    }
  }
  const undone = [];
  let problems = 0;
  // Before hooks.json changes: where Hypher's Codex hooks sit is how Codex keyed their trust.
  const CLEANERS = cleaners({ shim: p.shim, trustKeys: hypherTrustKeys(p.codexHooks, readCodexHooks(env)) });

  // 1. Revoke the key while we still hold it.
  const keyEntry = manifest.entries.find((entry) => entry.kind === "api-key");
  const config = readConfig(env);
  const { apiKey } = loadCredential(env);
  if (keyEntry && apiKey) {
    try {
      const client = createClient({ env, apiKey });
      const response = await client.send("DELETE", "/api/cli/key");
      if (response.ok || response.status === 401) undone.push(`revoked key "${keyEntry.keyName ?? config?.keyName ?? "Hypher CLI"}"`);
      else throw new HypherUnavailable(client.base, `HTTP ${response.status}`);
    } catch (error) {
      if (!(error instanceof HypherUnavailable)) throw error;
      io.out(`  ! Could not reach Hypher to revoke key "${keyEntry.keyName}". Revoke it in Settings → API keys: ${API_KEYS_URL}`);
      problems += 1;
    }
  }
  if (manifest.entries.some((entry) => entry.kind === "credential")) {
    const store = deleteCredential(env);
    undone.push(`deleted the credential (${store})`);
  }

  // 2. Claude Code's MCP entry, only if it is still ours.
  const mcpEntry = manifest.entries.find((entry) => entry.kind === "claude-mcp");
  if (mcpEntry) {
    const current = claudeHypherServer(env);
    if (current?.command === mcpEntry.command) {
      const removed = detectTools(env).claude.found ? claudeMcpRemove(env) : { status: 1 };
      if (removed.status !== 0) {
        // No claude binary: edit the entry out by content, keeping everything else.
        const config = readJson(p.claudeJson, null);
        if (config?.mcpServers?.hypher) {
          delete config.mcpServers.hypher;
          writeAtomic(p.claudeJson, `${JSON.stringify(config, null, 2)}\n`);
        }
      }
      undone.push("removed MCP server hypher from Claude Code");
    }
  }

  // 3. Tracked files, newest install first.
  const plugin = [];
  for (const entry of [...manifest.entries].reverse()) {
    if (entry.kind !== "file" || entry.role === "shim") continue;
    const linked = entry.role === CURSOR_ROLE && throughCursorLink(entry.path, env);
    const result = linked ? "linked" : undoTrackedFile(entry, CLEANERS[entry.role] ?? (() => null));
    if (entry.role === CURSOR_ROLE) {
      if (result === "cleaned") undone.push(`${entry.path}: kept your edited copy`);
      plugin.push(result);
      continue;
    }
    const kept = entry.role === "skill" ? "kept your customized skill" : "kept your edits, removed Hypher's entries";
    undone.push(`${entry.path}: ${result === "cleaned" ? kept : result}`);
  }

  if (plugin.includes("linked")) undone.push(`${p.cursorPlugin}: left alone what you replaced with a link`);
  if (plugin.some((result) => result !== "linked")) {
    undone.push(plugin.includes("cleaned")
      ? `${p.cursorPlugin}: removed the Cursor plugin, and left the files you edited there (restart Cursor to unload it)`
      : `${p.cursorPlugin}: removed the Cursor plugin (restart Cursor to unload it)`);
  }

  // 4. Hypher's own directory.
  const home = manifest.entries.find((entry) => entry.kind === "hypher-home");
  if (home?.createdByInit !== false) {
    rmSync(p.hypherHome, { recursive: true, force: true });
    undone.push(`removed ${p.hypherHome}`);
  } else {
    for (const file of [p.shim, p.config, p.links, p.credentials, p.manifest]) rmSync(file, { force: true });
    rmSync(p.libDir, { recursive: true, force: true });
    rmSync(p.stateDir, { recursive: true, force: true });
    undone.push(`removed Hypher's files from ${p.hypherHome}`);
  }

  io.out("Hypher uninstalled.");
  for (const line of undone) io.out(`  ✓ ${line}`);
  io.out("  Local refs/hypher/* refs in your repositories stay; delete them with `git for-each-ref --format='%(refname)' refs/hypher | xargs -n1 git update-ref -d`.");
  return problems ? 1 : 0;
}
