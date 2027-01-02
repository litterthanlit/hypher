/**
 * `hypher doctor`: one line per piece, each with the fix when it is red.
 * ✓ green, ✗ broken (exit 1), ! worth knowing, – not applicable.
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { CLI_VERSION, INTEGRATIONS_URL, inCodexSandbox, paths } from "../env.mjs";
import { linkFor, readConfig } from "../config.mjs";
import { loadCredential } from "../credentials.mjs";
import { createClient, HypherRejected, HypherUnavailable } from "../api.mjs";
import { installedHookEvents, missingHooks } from "../claude.mjs";
import { claudeHypherServer, detectTools, isSignInEntry, projectLevelHypherEntry } from "../tools.mjs";
import { listOutbox } from "../outbox.mjs";
import { readBytes, readJson } from "../fsutil.mjs";
import {
  CODEX_HOOKS,
  codexEntriesConflict,
  codexHookTrust,
  codexHypherEntry,
  codexSupportsHooks,
  installedCodexHookEvents,
  projectLevelCodexHypherEntry,
  readCodexHooks,
} from "../codex.mjs";
import { cursorPluginFromInit, cursorPluginLastRan, cursorPluginState } from "../cursor.mjs";
import { hasBlock } from "../agentsBlock.mjs";
import { accountProjects, cloudMode, reconcileLink } from "../cloud.mjs";
import { inspectRepoKit } from "../repoKit.mjs";
import { missingSkills } from "../skills.mjs";
import { staleCliNotice } from "../versionCheck.mjs";
import { remotesExposingHypherRefs, repoIdentity } from "../../vendor/hypher-git.mjs";

function pad(text, width = 22) {
  return text.length >= width ? `${text} ` : text + " ".repeat(width - text.length);
}

function hostOf(base) {
  try {
    return new URL(base).host;
  } catch {
    return base;
  }
}

/** What was tried and what came back: status and content type, never a body. */
function unavailableDetail(base, error) {
  const host = hostOf(base);
  const answer = error.answer;
  if (!answer) return `${base} (${error.causeText || "no answer"})`;
  const type = answer.contentType || "no content type";
  return answer.status >= 500
    ? `${host} answered HTTP ${answer.status} (${type})`
    : `${host} answered HTTP ${answer.status} (${type}), which is not Hypher's answer`;
}

export async function run({ io }) {
  const env = io.env;
  const p = paths(env);
  const lines = [];
  const add = (mark, label, detail, fix) => {
    lines.push({ mark, text: `  ${mark} ${pad(label)}${detail}` });
    if (fix) lines.push({ mark: " ", text: `      Fix: ${fix}` });
  };

  // Inside Codex's sandbox the Keychain and the network are blocked, so a missing key there is not a broken setup.
  const sandboxed = inCodexSandbox(env);
  if (sandboxed) {
    add("✗", "Codex sandbox", "this ran inside Codex's sandbox, which blocks the Keychain and the network, so this check cannot finish here",
      `run \`${p.shim} doctor\` in a normal terminal, or approve running it outside the sandbox. Do not run \`hypher init\` again for this.`);
  }

  // In a cloud session the repo kit installs the CLI and carries the hooks, so the user-level install and the
  // user-level Claude Code hooks are not needed there: shown with –, never counted as a problem.
  const identity = repoIdentity(io.cwd);
  const kit = identity.root ? inspectRepoKit(identity.root) : null;
  const kitCovers = cloudMode(env) && kit?.state === "present";

  const config = readConfig(env);
  if (config?.installedVersion && existsSync(p.shim)) {
    const check = spawnSync(p.shim, ["--version"], { env, encoding: "utf8", timeout: 5_000 });
    if (check.status === 0 && check.stdout.trim()) add("✓", `Hypher CLI ${config.installedVersion}`, p.shim);
    else add("✗", `Hypher CLI ${config.installedVersion}`, `${p.shim} (shim failed to run)`, "run `hypher init` to reinstall the shim.");
  } else if (kitCovers) add("–", `Hypher CLI ${CLI_VERSION}`, "not needed here (repo kit)");
  else add("✗", `Hypher CLI ${CLI_VERSION}`, "not installed on this computer", "run `npx @litterthanlit/hypher-cli init` in a git repository.");

  const credential = loadCredential(env);
  if (credential.apiKey) add("✓", "Credential", `key "${config?.keyName ?? "Hypher CLI"}" (${credential.source})`);
  else if (sandboxed) add("!", "Credential", "cannot be read inside Codex's sandbox");
  else add("✗", "Credential", "no key for the hooks", "run `hypher init` and click Approve in the browser.");

  const tools = detectTools(env);
  if (tools.claude.found) {
    const settings = readJson(p.claudeSettings, {}) ?? {};
    const events = installedHookEvents(settings);
    const missing = missingHooks(settings);
    const entry = claudeHypherServer(env);
    const mcp = entry ? (isSignInEntry(entry) ? "MCP hypher (sign-in)" : "MCP hypher (bridge)") : "no hypher MCP entry";
    if (missing.length === 0 && entry) add("✓", `Claude Code ${tools.claude.version}`, `hooks ${events.join(", ")} · ${mcp}`);
    else if (missing.length === 0 && kitCovers) add("✓", `Claude Code ${tools.claude.version}`, `hooks ${events.join(", ")} · ${mcp}`);
    else if (missing.length === 0) {
      add("!", `Claude Code ${tools.claude.version}`, `hooks ${events.join(", ")} · ${mcp}`, "run `hypher init` to add the Hypher MCP server to Claude Code.");
    } else if (kitCovers) add("–", `Claude Code ${tools.claude.version}`, "user-level hooks not needed (repo kit)");
    else add("✗", `Claude Code ${tools.claude.version}`, `hooks missing: ${missing.join(", ")}`, "run `hypher init`.");
  } else {
    add("–", "Claude Code", "not found");
  }
  const userCodexEntry = codexHypherEntry(readBytes(p.codexConfig)?.toString("utf8") ?? "");
  if (tools.codex.found) {
    const label = `Codex ${tools.codex.version}`;
    const entry = userCodexEntry;
    const mcp = entry ? `MCP hypher (${entry.kind === "sign-in" ? "sign-in" : entry.kind === "bridge" ? "bridge" : entry.kind === "conflict" ? "conflict" : "custom"})` : "no hypher MCP entry";
    const fallback = hasBlock(readBytes(p.codexAgents)?.toString("utf8") ?? "") ? " · AGENTS.md fallback" : "";
    const events = installedCodexHookEvents(readCodexHooks(env));
    if (entry?.kind === "conflict") {
      add("✗", label, "MCP hypher mixes both `command` (stdio) and `url` (HTTP) in ~/.codex/config.toml, which Codex rejects",
        "keep only `command`/`args` (for `hypher init`) or only `url` (for `codex mcp add`) under [mcp_servers.hypher] in ~/.codex/config.toml.");
    } else if (events.length === CODEX_HOOKS.length) {
      const trust = await codexHookTrust(env, io.cwd);
      if (trust.known && trust.trusted) add("✓", label, `hooks ${events.join(", ")} (trusted) · ${mcp}${fallback}`);
      else if (trust.known) {
        // After an update only the new hook waits for the person. Codex writes an event as `postToolUse`.
        const waiting = events.filter((event) => trust.hooks.some((hook) => hook.trustStatus !== "trusted" && hook.eventName?.toLowerCase() === event.toLowerCase()));
        const named = waiting.length ? waiting : events;
        add("!", label, `${named.length === 1 ? `hook ${named[0]} is not trusted yet, so Codex skips it` : `hooks ${named.join(", ")} are not trusted yet, so Codex skips them`} · ${mcp}${fallback}`,
          "run /hooks in Codex and approve Hypher (once).");
      } else {
        add("!", label, `hooks ${events.join(", ")} · Codex did not say whether it trusts them · ${mcp}${fallback}`,
          "run /hooks in Codex and check that Hypher's hooks are approved.");
      }
    } else if (codexSupportsHooks(env)) {
      add("✗", label, `hooks missing: ${CODEX_HOOKS.map((hook) => hook.event).filter((event) => !events.includes(event)).join(", ")} · ${mcp}`, "run `hypher init`.");
    } else if (entry && fallback) {
      add("✓", label, `this version has no hooks; resume and seal through ${mcp}${fallback}`);
    } else {
      add("✗", label, `not set up (${mcp})`, "run `hypher init`.");
    }
  } else {
    add("–", "Codex", "not found");
  }

  if (tools.cursor.found) {
    const plugin = cursorPluginState(env);
    const ranAt = cursorPluginLastRan(env);
    if (plugin === "folder" && !cursorPluginFromInit(env)) add("–", "Cursor", "Hypher plugin copied by hand, so doctor cannot tell whether it runs");
    else if (plugin === "folder" && ranAt) add("✓", "Cursor", `Hypher plugin installed · last ran ${new Date(ranAt).toISOString().slice(0, 16).replace("T", " ")} UTC`);
    else if (plugin === "folder") add("!", "Cursor", "Hypher plugin installed, not seen running yet", "restart Cursor and start a chat. If this stays, check that Hypher is on under Customize → Plugins.");
    else if (plugin === "leftover") add("!", "Cursor", `${p.cursorPlugin} holds leftover files, not a working plugin`, "run `hypher init`, then restart Cursor.");
    else if (plugin === "none") add("!", "Cursor", "Hypher plugin not installed", "run `hypher init`, then restart Cursor.");
    else add("!", "Cursor", `${p.cursorPlugin} is a link, and Cursor no longer loads linked plugins`, "delete that link, run `hypher init`, then restart Cursor.");
  } else {
    add("–", "Cursor", "not found");
  }

  const commandsMissing = [
    ...(tools.claude.found && !kitCovers ? missingSkills("claude", env) : []),
    ...(tools.codex.found ? missingSkills("codex", env) : []),
  ];
  if (commandsMissing.length) add("!", "Commands", `missing: ${commandsMissing.join(", ")}`, "run `hypher init`.");
  else if ((tools.claude.found && !kitCovers) || tools.codex.found) add("✓", "Commands", "hypher-save and hypher-resume");

  let projects = null;
  const client = createClient({ env, timeoutMs: 5_000 });
  if (credential.apiKey) {
    const started = Date.now();
    try {
      projects = await accountProjects(client);
      const count = projects.length;
      add("✓", "Hypher reachable", `${client.base} · ${Date.now() - started} ms · ${count} project${count === 1 ? "" : "s"}`);
    } catch (error) {
      if (error instanceof HypherUnavailable && sandboxed) {
        add("!", "Hypher reachable", `not reachable inside Codex's sandbox (${client.base})`);
      } else if (error instanceof HypherUnavailable) {
        add("✗", "Hypher unavailable", unavailableDetail(client.base, error),
          `${error.answer && error.answer.status < 500 ? `something between this computer and ${hostOf(client.base)} (a proxy, VPN, or firewall) is answering for Hypher: allow ${hostOf(client.base)}, then` : "check your network, VPN, or proxy, then"} run \`hypher doctor\` again. Sessions start without Hypher until then, and queued checkpoints are kept.`);
      } else if (error instanceof HypherRejected) {
        add("✗", "Hypher reachable", error.message, credential.source === "HYPHER_API_KEY"
          ? "put a new key in HYPHER_API_KEY, then run `hypher doctor` again."
          : "run `hypher init` to connect this computer again.");
      } else {
        throw error;
      }
    }
  } else {
    add("–", "Hypher reachable", `not checked without a key (${client.base})`);
  }

  if (!identity.root) {
    add("–", "Repository", "not in a git repository");
  } else if (!identity.repository) {
    add("–", "Repository", "no GitHub remote, so Hypher has no note for it");
  } else {
    const { link, status } = projects
      ? reconcileLink(env, identity.repository, projects)
      : { link: null, status: "unavailable" };
    if (link) add("✓", "Repository", `${identity.repository} → project "${link.projectName ?? link.projectId}"`);
    else if (status === "ambiguous") add("✗", "Repository", `${identity.repository} is linked to more than one project; hooks send nothing here`, "keep one link in Settings → Integrations.");
    else if (status === "unavailable") add("!", "Repository", linkFor(identity.repository, env)
      ? `${identity.repository} has a saved link that could not be verified`
      : `${identity.repository} has no link on this computer, and Hypher could not be asked for one`);
    else add("✗", "Repository", `${identity.repository} is not linked; hooks send nothing here`, "run `hypher link` here, or link it in Settings → Integrations.");
    if (!identity.commit) add("!", "Commits", "none yet, so there is nothing to load or save", "make the first commit in this repository.");
    const projectLevel = projectLevelHypherEntry(identity.root);
    if (projectLevel) {
      add("!", "Project-level MCP", `${projectLevel.file.slice(identity.root.length + 1)} has its own hypher entry, which overrides your user-level one in this repository (hooks still work)`,
        "remove the hypher entry from .mcp.json if you want the user-level one here.");
    }
    const projectCodex = projectLevelCodexHypherEntry(identity.root);
    if (projectCodex) {
      const rel = projectCodex.file.slice(identity.root.length + 1);
      if (projectCodex.entry.kind === "conflict" || codexEntriesConflict(userCodexEntry, projectCodex.entry)) {
        add("✗", "Project-level Codex", `${rel} defines [mcp_servers.hypher] with a conflicting transport (mixing \`command\` and \`url\` crashes Codex startup)`,
          "remove [mcp_servers.hypher] from .codex/config.toml; Codex already reads your Hypher connection from ~/.codex/config.toml.");
      } else {
        add("!", "Project-level Codex", `${rel} has its own [mcp_servers.hypher] entry, which overrides your user-level ~/.codex/config.toml in this repository`,
          "remove [mcp_servers.hypher] from .codex/config.toml if you want your user-level Codex config here.");
      }
    }
    const exposed = remotesExposingHypherRefs(identity.root);
    if (exposed.length) {
      add("!", "refs/hypher", `remote ${exposed.join(", ")} would push refs/hypher, which can hold untracked files`,
        "drop the mirror setting or narrow the push refspec to refs/heads/*.");
    } else {
      add("✓", "refs/hypher", "stay local (no remote pushes them)");
    }
  }
  if (identity.root) {
    if (kit.state === "none") {
      add("–", "Repo kit", "not in this repository (`hypher init --repo` adds it for Claude Code cloud sessions)");
    } else if (kit.state === "partial") {
      add("✗", "Repo kit", kit.problems.join("; "), "run `hypher init --repo` here and commit the result.");
    } else if (kit.version === CLI_VERSION) {
      add("✓", "Repo kit", `present · pinned @litterthanlit/hypher-cli@${kit.version}${cloudMode(env) ? " · running CLI matches" : ""} · hooks ${kit.events.join(", ")}`);
    } else if (cloudMode(env)) {
      // The script installs the pinned version at the next hook, so a session that started on an older install is stale.
      add("✗", "Repo kit", `present · pinned @litterthanlit/hypher-cli@${kit.version ?? "unknown"}; the running CLI is ${CLI_VERSION} · hooks ${kit.events.join(", ")}`,
        "start a new session; the kit installs the pinned version.");
    } else {
      add("!", "Repo kit", `present · pinned @litterthanlit/hypher-cli@${kit.version ?? "unknown"}; this copy is ${CLI_VERSION} · hooks ${kit.events.join(", ")}`,
        "to move the pin, run `npx @litterthanlit/hypher-cli@latest init --repo` here and commit the result.");
    }
  }

  const waiting = listOutbox(env);
  const oldest = waiting[0] ? Math.round((Date.now() - waiting[0].item.queuedAt) / 60_000) : 0;
  if (waiting.length === 0 || oldest < 30) add("✓", "Outbox", `${waiting.length} checkpoint${waiting.length === 1 ? "" : "s"} waiting`);
  else {
    add("!", "Outbox", `${waiting.length} checkpoint${waiting.length === 1 ? "" : "s"} waiting, oldest ${oldest} min`,
      "nothing to do: they upload when the next Claude Code or Codex session starts in a linked repository.");
  }

  const update = staleCliNotice(env, CLI_VERSION);
  if (update) add("!", "CLI update", update.text, update.fix);

  io.out(`Hypher doctor · ${CLI_VERSION} · Pilot · M0 switch & M2 ledger recorded; Pull the plug not yet recorded`);
  for (const line of lines) io.out(line.text);
  const broken = lines.filter((line) => line.mark === "✗").length;
  io.out(broken ? `${broken} problem${broken === 1 ? "" : "s"}. See the fix under each ✗.` : `All green. Integrations: ${INTEGRATIONS_URL}`);
  return broken ? 1 : 0;
}
