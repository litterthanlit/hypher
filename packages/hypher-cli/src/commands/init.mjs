/**
 * `hypher init`: one command and at most one browser approval.
 * Installs a pinned copy under ~/.hypher, connects this computer, links this
 * repository when a human picks its project, and adds hooks and the save and
 * resume commands to Claude Code and Codex, and the Hypher plugin to Cursor.
 * Every change goes into the manifest so `uninstall` can undo exactly it.
 */
import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CLI_VERSION, API_KEYS_URL, apiBase, machineName, paths } from "../env.mjs";
import { readConfig, writeConfig, linkFor, saveLink } from "../config.mjs";
import { ambiguousLinkLine, findLink } from "../cloud.mjs";
import { credentialPromptLine, credentialStore, deleteCredential, loadCredential, saveCredential } from "../credentials.mjs";
import { createClient, HypherRejected, HypherUnavailable } from "../api.mjs";
import { runDeviceFlow } from "../device.mjs";
import { readManifest, recordEntry, writeManifest, writeTrackedFile } from "../manifest.mjs";
import { mergeClaudeHooks, renderSettings, installedHookEvents } from "../claude.mjs";
import { claudeHypherServer, claudeMcpAdd, detectTools, isSignInEntry } from "../tools.mjs";
import { readBytes, readJsonObject, removeFile, writeAtomic } from "../fsutil.mjs";
import { CODEX_HOOKS, CODEX_TRUST_LINE, addBridge, codexHookTrust, codexHypherEntry, codexSupportsHooks, mergeCodexHooks } from "../codex.mjs";
import { renderJson } from "../hookConfig.mjs";
import { addBlock, agentsBlock, alreadyUsesHypher } from "../agentsBlock.mjs";
import { addRepositoryBlock, displayPath } from "../repoBlock.mjs";
import { addPathBlock, manualPathLine, pathBlock, shellStartupFile } from "../shellPath.mjs";
import { installSkills } from "../skills.mjs";
import { installCursorPlugin } from "../cursor.mjs";
import { KIT_SCRIPT, inspectRepoKit, installRepoKit, kitScriptUntouched } from "../repoKit.mjs";
import { compareSemver } from "../versionCheck.mjs";
import { run as link } from "./link.mjs";
import { git, repoIdentity } from "../../vendor/hypher-git.mjs";

const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

function pad(text, width) {
  return text.length >= width - 1 ? `${text}  ` : text + " ".repeat(width - text.length);
}

/** Preserve existing directories, including empty ones. Failed connects can leave a log and version cache. */
function ownsHypherHome(hypherHome) {
  if (!existsSync(hypherHome)) return true;
  try {
    const top = readdirSync(hypherHome);
    if (top.length !== 1 || top[0] !== "state") return false;
    const state = readdirSync(path.join(hypherHome, "state"));
    return state.includes("sent.jsonl") && state.every((file) => file === "sent.jsonl" || file === "version-check.json");
  } catch {
    return false;
  }
}

/**
 * Why ~/.hypher cannot be written, or null. Asked before the browser step, so nobody approves a key that has nowhere
 * to go. It leaves nothing behind.
 */
function hypherHomeProblem(hypherHome) {
  const probe = path.join(hypherHome, `.write-check.${process.pid}`);
  try {
    const created = mkdirSync(hypherHome, { recursive: true });
    writeFileSync(probe, "");
    rmSync(probe);
    if (created) rmSync(created, { recursive: true });
    return null;
  } catch (error) {
    return error.code ?? "unknown error";
  }
}

/**
 * Save the approved key and, at once, what `uninstall` needs to revoke it. Nothing slow and no output goes between
 * the two: if `init` stops there, the next one finds the key, says "Connected", and never records it.
 * On failure nothing is kept, for the same reason.
 * @returns {{ ok: true, credential: { apiKey: string | null, source: string } } | { ok: false, error: string }}
 */
function keepConnection(approved, config, hypherHomeOwned, env) {
  const p = paths(env);
  const saved = saveCredential(approved.apiKey, env);
  if (!saved.ok) return { ok: false, error: saved.error };
  const before = [p.manifest, p.config].map((file) => [file, readBytes(file)]);
  let problem;
  try {
    const manifest = readManifest(env);
    recordHypherHome(manifest, p.hypherHome, hypherHomeOwned);
    recordEntry(manifest, { kind: "credential", id: "credential", store: saved.store });
    recordEntry(manifest, { kind: "api-key", id: "api-key", keyId: approved.keyId, keyName: approved.keyName });
    writeManifest(manifest, env);
    config.apiBase = apiBase(env, config);
    config.keyId = approved.keyId;
    config.keyName = approved.keyName;
    config.credentialStore = saved.store;
    writeConfig(config, env);
    // Hooks must be able to read the exact key that the store accepted.
    const credential = loadCredential(env);
    if (credential.apiKey === approved.apiKey) return { ok: true, credential };
    problem = "Hypher could not read back the approved key.";
  } catch (error) {
    problem = `Hypher could not save its install record (${error.code ?? "unknown error"}).`;
  }
  deleteCredential(env);
  for (const [file, bytes] of before) {
    try {
      if (bytes) writeAtomic(file, bytes);
      else removeFile(file);
    } catch {
      // Not a file init could write in the first place.
    }
  }
  return { ok: false, error: problem };
}

/** Add ~/.hypher itself to the manifest. The first answer to "did init create it?" is the one kept. */
function recordHypherHome(manifest, hypherHome, owned) {
  recordEntry(manifest, { kind: "hypher-home", id: "hypher-home", path: hypherHome,
    createdByInit: manifest.entries.find((entry) => entry.id === "hypher-home")?.createdByInit ?? owned });
}

/** Copy this package to ~/.hypher/lib and point ~/.hypher/bin/hypher at it. */
export function installPinnedCopy(env, manifest) {
  const p = paths(env);
  const target = path.join(p.libDir, `cli-${CLI_VERSION}`);
  if (path.resolve(PACKAGE_ROOT) !== path.resolve(target)) {
    mkdirSync(p.libDir, { recursive: true });
    cpSync(PACKAGE_ROOT, target, {
      recursive: true,
      filter: (source) => !/\/(node_modules|test)(\/|$)/.test(source.slice(PACKAGE_ROOT.length)),
    });
  }
  const shim = [
    "#!/bin/sh",
    "# Hypher CLI. Installed by `hypher init`; removed by `hypher uninstall`.",
    `node_bin="${process.execPath}"`,
    '[ -x "$node_bin" ] || node_bin="$(command -v node 2>/dev/null || echo node)"',
    `exec "$node_bin" "${path.join(target, "bin", "hypher.mjs")}" "$@"`,
    "",
  ].join("\n");
  const change = writeTrackedFile(manifest, p.shim, shim, "shim");
  chmodSync(p.shim, 0o755);
  return change;
}

/**
 * `hypher init --repo`: write the repo kit (repoKit.mjs) into the repository you are in, so Claude Code cloud sessions
 * run Hypher's hooks. Never commits and never pushes: it prints what to commit. Writing the kit needs no sign-in and
 * touches nothing outside the repository. In a terminal on a connected computer it then runs `hypher link`, because
 * a cloud session loads nothing until a person has picked this repository's project.
 */
async function runRepo({ flags, io }) {
  const identity = repoIdentity(io.cwd);
  if (!identity.root) {
    io.err("hypher init --repo: run this inside a git repository.");
    return 2;
  }
  const done = installRepoKit(identity.root, CLI_VERSION);
  if (!done.ok) {
    io.err(`hypher init --repo: ${done.error}`);
    return 1;
  }
  // Only files git sees as new or modified need committing; a rerun on a committed kit says so.
  const dirty = (git(identity.root, ["status", "--porcelain", "--untracked-files=all", "--", ...done.files]) ?? "").split("\n").filter(Boolean);
  const toCommit = done.files.filter((file) => dirty.some((line) => line.slice(3) === file));
  const say = flags.json ? (line = "") => io.err(line) : (line = "") => io.out(line);
  say(`Hypher · cloud kit  (hypher-cli ${CLI_VERSION}, pinned in the script)`);
  say("");
  if (done.changes.length) {
    say("  Changed");
    for (const [file, what] of done.changes) say(`    ${pad(file, 28)}${what}`);
  } else {
    say("  Already set up. Nothing changed.");
  }
  say("");
  if (toCommit.length) {
    say("  Hypher did not commit or push anything. To turn it on for cloud sessions, commit these files:");
    say(`    git add ${toCommit.join(" ")}`);
    say('    git commit -m "Add Hypher project memory for Claude Code cloud sessions"');
    say("  hypher.sh must stay executable; git add records that. A committed hook runs a script at session start for anyone who clones, so Claude Code asks them to trust it.");
  } else {
    say("  These files are already committed.");
  }
  say("");
  say("  In the Claude Code cloud environment for this repository, add a variable:");
  say("    HYPHER_API_KEY = a Hypher API key (Settings → API keys, named for that environment, revoked when you are done)");
  say(`  ${API_KEYS_URL}`);
  const linkNow = Boolean(identity.repository && io.isTTY && !flags.json && loadCredential(io.env).apiKey);
  if (!identity.repository) say("  This repository has no GitHub remote, so it cannot be linked, and Hypher uploads nothing.");
  else if (!linkNow) say(`  Hypher uploads nothing until a person has linked ${identity.repository} to a project. Run \`hypher link\` here, once.`);
  say("  Undo: hypher uninstall --repo");
  if (flags.json) {
    io.out(JSON.stringify({ ok: true, version: CLI_VERSION, alreadySetUp: done.changes.length === 0, changed: done.changes.map(([file, what]) => ({ file, what })), commit: toCommit, env: ["HYPHER_API_KEY"] }));
  }
  if (linkNow) {
    say("");
    // The kit is written either way, so a link nobody approved is not a failed command: link says what happened.
    await link({ flags, io });
  }
  return 0;
}

/**
 * This computer's key after asking Hypher about it, and what to tell the person. `apiKey` is null when init should
 * ask for a new one: there is none, or Hypher answered 401 to the stored one. A refused HYPHER_API_KEY starts no
 * approval, because a stored key is read first and would hide the variable for good. Offline, the key stays.
 */
async function checkedCredential(env, keyName) {
  const credential = loadCredential(env);
  if (!credential.apiKey) return { ...credential, ok: true };
  const connected = `Connected · key "${keyName ?? "Hypher CLI"}" (${credential.source})`;
  try {
    await createClient({ env, timeoutMs: 5_000 }).tool("list_projects", {});
  } catch (error) {
    if (!(error instanceof HypherRejected || error instanceof HypherUnavailable)) throw error;
    if (error.status !== 401) return { ...credential, ok: true, line: `– ${connected} · could not check it with Hypher now. Run \`hypher doctor\` later.` };
    if (credential.source === "HYPHER_API_KEY") return { ...credential, ok: false, line: `✗ ${error.message}` };
    return { ...credential, apiKey: null, ok: true, line: "– Hypher no longer accepts the key on this computer. Approve once to replace it." };
  }
  return { ...credential, ok: true, line: `✓ ${connected}` };
}

/**
 * `--yes` never asks in the terminal (today init asks nothing there; the one
 * approval is in the browser). `--json` prints one JSON summary on stdout.
 * @param {{ args: string[], flags: Record<string, any>, io: any }} input
 */
export async function run({ flags, io }) {
  if (flags.repo) return runRepo({ flags, io });
  const env = io.env;
  const started = Date.now();
  let approvalMs = 0;
  // --json: the human lines go to stderr, and stdout carries one JSON summary.
  const say = flags.json ? (line = "") => io.err(line) : (line = "") => io.out(line);
  const human = { ...io, out: say };
  const p = paths(env);
  const home = p.home;
  // Check before device flow (which logs to state/sent.jsonl) so uninstall removes ~/.hypher cleanly when init created it.
  const hypherHomeOwned = ownsHypherHome(p.hypherHome);
  const changed = [];
  const summary = { ok: true, tools: {}, changed, link: null, key: null };

  say("Setting up Hypher (pilot)");
  say("");

  const tools = detectTools(env);
  summary.tools = tools;
  const claudeEntry = tools.claude.found ? claudeHypherServer(env) : null;
  const codexText = readBytes(p.codexConfig)?.toString("utf8") ?? "";
  const codexEntry = tools.codex.found ? codexHypherEntry(codexText) : null;
  say(`  ${tools.claude.found ? "✓" : "–"} ${pad(`Claude Code${tools.claude.version ? ` ${tools.claude.version}` : ""}`, 24)}${
    tools.claude.found ? `found${isSignInEntry(claudeEntry) ? " · Hypher sign-in kept" : ""}` : "not found"}`);
  say(`  ${tools.codex.found ? "✓" : "–"} ${pad(`Codex${tools.codex.version ? ` ${tools.codex.version}` : ""}`, 24)}${
    tools.codex.found ? `found${codexEntry?.kind === "sign-in" ? " · Hypher sign-in kept" : ""}` : "not found"}`);
  say(`  ${tools.cursor.found ? "✓" : "–"} ${pad("Cursor", 24)}${tools.cursor.found ? "found" : "not found"}`);
  say("");

  // 1. Connect this computer first: do not write shell PATH, hooks, MCP, or skills if approval is cancelled or fails.
  const config = { ...(readConfig(env) ?? {}) };
  const identity = repoIdentity(io.cwd);
  const repository = identity.repository;
  let credential = await checkedCredential(env, config.keyName);
  let approved = null;
  if (credential.line) say(`  ${credential.line}`);
  if (!credential.ok) summary.ok = false;
  const homeProblem = credential.apiKey ? null : hypherHomeProblem(p.hypherHome);
  if (homeProblem) {
    say(`  ✗ Hypher cannot write to ${displayPath(p.hypherHome, { cwd: io.cwd, home })} (${homeProblem}). Fix that, then run \`hypher init\` again.`);
    summary.ok = false;
  } else if (!credential.apiKey) {
    const client = createClient({ env });
    const store = credentialStore(env);
    try {
      const waitStarted = Date.now();
      const flow = await runDeviceFlow(client, {
        purpose: "connect",
        repository: repository && !linkFor(repository, env) ? repository : null,
        io: human,
        noBrowser: flags["no-browser"],
      });
      approvalMs = Date.now() - waitStarted;
      if (!flow.ok) {
        say(`  ✗ ${flow.error}`);
        summary.ok = false;
      } else {
        const promptLine = credentialPromptLine(store);
        if (promptLine) say(`  ${promptLine}`);
        if (promptLine) summary.keychain = promptLine;
        const kept = keepConnection(flow.result, config, hypherHomeOwned, env);
        if (!kept.ok) {
          say(`  ✗ ${kept.error}`);
          say(`  Revoke the unused key in Settings → API keys: ${API_KEYS_URL}`);
          summary.ok = false;
        } else {
          approved = flow.result;
          credential = kept.credential;
          summary.key = approved.keyName;
          say(`  ✓ Approved · key "${approved.keyName}" (revoke in Settings → API keys: ${API_KEYS_URL})`);
        }
      }
    } catch (error) {
      if (!(error instanceof HypherUnavailable)) throw error;
      say(`  ✗ Hypher unavailable at ${client.base}. Check your connection, then run \`hypher init\` again.`);
      summary.ok = false;
    }
  }

  if (!summary.ok) {
    say("");
    say("  Nothing was installed or changed in your shell or agent settings.");
    const ms = Date.now() - started;
    if (flags.json) {
      io.out(JSON.stringify({
        ...summary,
        alreadySetUp: false,
        changed: [],
        mcpEntry: { hypher: { command: p.shim, args: ["mcp"] } },
        humanSteps: [],
        ms,
        approvalMs,
      }));
    }
    return 1;
  }

  mkdirSync(p.hypherHome, { recursive: true });
  const manifest = readManifest(env);
  recordHypherHome(manifest, p.hypherHome, hypherHomeOwned);

  const addSkills = (tool) => {
    // Keep an earlier skill reversible even if the next write fails.
    let result;
    try {
      result = installSkills(manifest, tool, env);
    } finally {
      writeManifest(manifest, env);
    }
    const { written, foreign } = result;
    for (const [file, command] of written) changed.push([file, `+ ${command}`]);
    for (const [file, command] of foreign) say(`  – ${command} already exists (${displayPath(file, { cwd: io.cwd, home })}), so Hypher left it alone.`);
  };

  // 2. Pinned copy, so nothing calls npx at session start.
  const shimChange = installPinnedCopy(env, manifest);
  if (shimChange !== "unchanged") changed.push([p.shim, `installed ${CLI_VERSION} (Hypher's own files stay in ~/.hypher)`]);
  config.apiBase = apiBase(env, config);
  config.machineName = config.machineName ?? machineName(env);
  config.nodePath = process.execPath;
  config.installedVersion = CLI_VERSION;
  writeConfig(config, env);
  writeManifest(manifest, env);

  // 2b. `hypher` by name, in new terminals and in agents' shells (hooks and MCP use the full path).
  if (!flags["no-path"]) {
    const startup = shellStartupFile(env, home);
    const block = startup.file ? pathBlock(startup.shell, p.binDir, home) : null;
    if (startup.file && block) {
      const text = readBytes(startup.file)?.toString("utf8") ?? "";
      const change = writeTrackedFile(manifest, startup.file, addPathBlock(text, block), "shell-path");
      writeManifest(manifest, env);
      if (change !== "unchanged") changed.push([startup.file, "+ ~/.hypher/bin on PATH, so `hypher` runs by name in new terminals"]);
    } else {
      say(`  – To run \`hypher\` by name, add this to your shell's startup file: ${manualPathLine(p.binDir)}`);
    }
  }

  // 3. This repository's project, picked by a human on the same page.
  if (repository) {
    // A link a person already made in Hypher needs no second yes on this computer.
    const found = approved ? { link: linkFor(repository, env) } : await findLink(env, repository, { force: true, timeoutMs: 5_000 });
    const known = found.link;
    if (known) {
      say(`  ✓ ${repository} → project "${known.projectName ?? known.projectId}"`);
      summary.link = known;
    } else if (approved?.link?.projectId) {
      saveLink(repository, { projectId: approved.link.projectId, projectName: approved.link.projectName }, env);
      say(`  ✓ ${repository} → project "${approved.link.projectName ?? approved.link.projectId}"`);
      summary.link = approved.link;
    } else if (found.status === "ambiguous") {
      say(`  – ${ambiguousLinkLine(repository)}`);
    } else if (found.status === "unavailable" || found.status === "rejected") {
      say(`  – ${repository} has no link on this computer, and Hypher could not be asked for one. Run \`hypher doctor\`.`);
    } else if (credential.apiKey) {
      say(`  – ${repository} is not linked. Run \`hypher link\` here to pick its project.`);
    }
  } else if (identity.root) {
    say("  – This repository has no GitHub remote, so Hypher cannot link it.");
  }
  // The repository's AGENTS.md tells any agent to resume first and save at the end.
  if (summary.link && identity.root) {
    const block = addRepositoryBlock(manifest, identity.root);
    writeManifest(manifest, env);
    if (block.change === "skipped") say("  ✓ AGENTS.md already tells agents to use Hypher; left as is");
    else if (block.change !== "unchanged") changed.push([block.file, "+ Hypher block (resume first, save at the end)"]);
    for (const item of block.claudeImports ?? []) {
      if (item.change !== "unchanged" && item.change !== "skipped") {
        changed.push([item.file, "+ @AGENTS.md import so Claude loads Hypher's block"]);
      }
    }
  }
  const repoFilesChanged = changed.some(([file]) => identity.root && file.startsWith(`${identity.root}/`));
  // A cloud kit an older CLI wrote moves to this version, so updating takes one command. A newer pin stays.
  let kitUpdated = false;
  const pinned = identity.root ? inspectRepoKit(identity.root).version : null;
  const kitIsOld = pinned && compareSemver(CLI_VERSION, pinned) === 1;
  if (kitIsOld && !kitScriptUntouched(identity.root)) {
    say(`  – Cloud kit left at ${pinned}: ${KIT_SCRIPT} may hold your own edits. To replace it, run \`hypher init --repo\`.`);
  } else if (kitIsOld) {
    const kit = installRepoKit(identity.root, CLI_VERSION);
    if (!kit.ok) say(`  – Cloud kit left at ${pinned}: ${kit.error}`);
    else {
      kitUpdated = kit.changes.length > 0;
      for (const [file, what] of kit.changes) changed.push([path.join(identity.root, file), what]);
    }
  }

  // 4. Claude Code: hooks, and the bridge only when M0a's sign-in is absent.
  if (tools.claude.found) {
    const settings = readJsonObject(p.claudeSettings);
    if (!settings.ok) {
      say(`  ✗ ${displayPath(p.claudeSettings, { cwd: io.cwd, home })} is not valid JSON, so Hypher left it alone. Fix it, then run \`hypher init\` again.`);
      summary.ok = false;
    } else {
      const merged = mergeClaudeHooks(settings.value, p.shim);
      const change = writeTrackedFile(manifest, p.claudeSettings, renderSettings(merged), "claude-settings");
      if (change !== "unchanged") changed.push([p.claudeSettings, `+ hooks ${installedHookEvents(merged).join(", ")}`]);
    }
    writeManifest(manifest, env);
    if (!claudeEntry) {
      const added = claudeMcpAdd(env, p.shim);
      if (added.status === 0) {
        recordEntry(manifest, { kind: "claude-mcp", id: "claude-mcp", name: "hypher", command: p.shim });
        writeManifest(manifest, env);
        changed.push([p.claudeJson, "+ MCP server hypher (local bridge)"]);
      } else {
        say("  ✗ Could not add the Hypher MCP server to Claude Code. Run `hypher doctor`.");
        summary.ok = false;
      }
    }
    addSkills("claude");
  }

  // 5. Codex: the bridge unless a hypher entry is there, hooks where this version has them,
  //    and the ~/.codex/AGENTS.md fallback for when the hooks are not trusted yet.
  let codexHooks = false;
  if (tools.codex.found) {
    if (!codexEntry) {
      const change = writeTrackedFile(manifest, p.codexConfig, addBridge(codexText, p.shim), "codex-config");
      writeManifest(manifest, env);
      if (change !== "unchanged") changed.push([p.codexConfig, "+ MCP server hypher (bridge; resume, seal, acknowledge never prompt)"]);
    }
    if (codexSupportsHooks(env)) {
      const hooks = readJsonObject(p.codexHooks);
      if (!hooks.ok) {
        say(`  ✗ ${p.codexHooks} is not valid JSON, so Hypher left it alone. Fix it, then run \`hypher init\` again.`);
        summary.ok = false;
      } else {
        codexHooks = true;
        const change = writeTrackedFile(manifest, p.codexHooks, renderJson(mergeCodexHooks(hooks.value, p.shim)), "codex-hooks");
        writeManifest(manifest, env);
        if (change !== "unchanged") changed.push([p.codexHooks, `+ hooks ${CODEX_HOOKS.map((hook) => hook.event).join(", ")}`]);
      }
    }
    const agentsText = readBytes(p.codexAgents)?.toString("utf8") ?? "";
    if (!alreadyUsesHypher(agentsText)) {
      const change = writeTrackedFile(manifest, p.codexAgents, addBlock(agentsText, agentsBlock("codex")), "codex-agents");
      if (change !== "unchanged") changed.push([p.codexAgents, `+ Hypher block (${codexHooks ? "fallback until the hooks are trusted" : "this Codex has no hooks"})`]);
    }
    writeManifest(manifest, env);
    addSkills("codex");
  }

  // 6. Cursor: Hypher's plugin, in its own folder. None of the person's Cursor files change.
  let cursorChanged = false;
  if (tools.cursor.found) {
    let plugin;
    try {
      plugin = installCursorPlugin(manifest, env);
    } finally {
      writeManifest(manifest, env);
    }
    const shown = displayPath(p.cursorPlugin, { cwd: io.cwd, home });
    cursorChanged = plugin.status === "installed" || plugin.status === "updated";
    if (cursorChanged) changed.push([p.cursorPlugin, `${plugin.status === "installed" ? "+" : "updated:"} Hypher plugin (loads the note, records the end, uses this computer's key)`]);
    if (plugin.status === "foreign") say(`  – Cursor already has a Hypher plugin at ${shown}, so Hypher left it alone.`);
    if (plugin.status === "skipped-link") say(`  ! ${shown} is a link, and Cursor no longer loads linked plugins. Delete that link, then run \`hypher init\` again.`);
    for (const file of plugin.kept) say(`  – You edited ${displayPath(file, { cwd: io.cwd, home })}, so Hypher kept your copy.`);
  }

  say("");
  if (changed.length) {
    say("  Changed");
    for (const [file, what] of changed) say(`    ${pad(displayPath(file, { cwd: io.cwd, home }), 28)}${what}`);
  } else {
    say("  Already set up. Nothing changed.");
  }
  say("");
  if (repoFilesChanged) say("  The Hypher lines in this repository tell other agents how to use it. Commit them to share that with your team. Hypher also works if you don't.");
  if (kitUpdated) say(`  The cloud kit here moved from ${pinned} to ${CLI_VERSION}. Commit it so cloud sessions use it.`);
  say("  Any other agent with a terminal: nothing to paste. In a linked repository, AGENTS.md tells it what to run.");
  say("  An agent without a terminal needs this MCP server:");
  say(`    "hypher": { "command": "${p.shim}", "args": ["mcp"] }`);
  say("");
  const humanSteps = [];
  if (codexHooks) {
    const trust = await codexHookTrust(env, io.cwd);
    if (trust.known && trust.trusted) say("  ✓ Codex trusts Hypher's hooks.");
    else {
      say(`  ${CODEX_TRUST_LINE}`);
      humanSteps.push(CODEX_TRUST_LINE);
    }
  }
  if (cursorChanged) {
    const line = "Cursor: restart it once to load Hypher. Cursor may ask before an agent's first Hypher call.";
    say(`  ${line}`);
    humanSteps.push(line);
  }
  if (changed.length) say("  Next: open a new terminal, and restart Claude Code or Codex if one is open, so they load Hypher.");
  if (!identity.root) say("  No repository was linked, because this folder is not one. In a git repository, run `hypher link`.");
  say("  Undo everything: hypher uninstall");
  const ms = Date.now() - started;
  say(`  Done in ${(ms / 1000).toFixed(1)} s${approvalMs ? ` (${((ms - approvalMs) / 1000).toFixed(1)} s without the wait for your approval)` : ""}.`);
  if (flags.json) {
    io.out(JSON.stringify({
      ...summary,
      alreadySetUp: changed.length === 0,
      changed: changed.map(([file, what]) => ({ file, what })),
      mcpEntry: { hypher: { command: p.shim, args: ["mcp"] } },
      humanSteps,
      ms,
      approvalMs,
    }));
  }
  return summary.ok ? 0 : 1;
}
