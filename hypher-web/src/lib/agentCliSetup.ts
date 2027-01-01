// Setup for Claude Code and Codex, shown in Settings → Integrations.
// One command per tool installs Hypher for the user (every repository) and
// signs in through the browser; there is no API key. The save and resume steps
// ride on the MCP server itself (initialize instructions and tool descriptions).
// This is a pilot path: the live switch is not recorded, so never label
// either door as supported here.

import { keyNameFor } from "../../shared/cliDevice";
import { localAgentKindForClientId } from "../../shared/oauthClients";

export const HYPHER_MCP_URL = "https://www.hypher.app/api/mcp";

export const REPOSITORY_SHARING_NOTICE =
  "Repository links apply to every connected computer. When you work in a linked repository, Hypher hooks can automatically share the branch, commit and changed file names with your project. The hooks omit file contents.";

export const AGENT_CLI_PILOT_NOTE =
  "Pilot · Codex ↔ Claude Code switch (Oct 8, 2026) and parallel decision ledger (Nov 1, 2026) are recorded on named Mac versions. Automatic crash recovery (Pull the plug), same-tool checks, and other tools are not yet recorded.";

export const HYPHER_LATEST_CLI_VERSION = "0.6.1";

/**
 * The automatic path: one command in any git repository and one browser
 * approval. The package is `@litterthanlit/hypher-cli` (the `@hypher` scope on
 * npm is taken). On since 0.1.1, the first release whose own hints name this
 * package, went out through the publish workflow on October 8, 2026 (an owner
 * decision: it shows the installer to every builder).
 */
export const HYPHER_CLI_PUBLISHED = true;
export const HYPHER_INSTALL_COMMAND = "npx @litterthanlit/hypher-cli init";

export const INSTALLER_DOOR = {
  title: "Automatic handoffs",
  summary:
    "One command in any git repository, then Approve once in the browser. It keeps the sign-in below and adds hooks, so Claude Code and Codex load the handoff and record checkpoints without being asked. It lists every file it changes.",
  steps: [
    "Codex asks once to trust the hooks: run /hooks in Codex and approve Hypher.",
    "Undo everything with hypher uninstall.",
  ],
  unpublished: "Not on npm yet. This card shows the command once Hypher publishes it.",
};

/** Any other agentic tool: open standards only, nothing tool-specific. `hypher init` prints the entry with the real path. */
export const ANY_AGENT_DOOR = {
  title: "Any other agent",
  summary:
    "After the installer, give any agent that runs MCP servers this entry (hypher init prints it with your path), or let an agent with a terminal run the commands. The repository's AGENTS.md tells agents to resume first and save at the end. There are no hooks there, so the agent does it when it reads that block.",
  mcpEntry: '"hypher": { "command": "/Users/you/.hypher/bin/hypher", "args": ["mcp"] }',
  shell: 'hypher resume\nhypher seal --decision "…" --why "…" --next "…"',
  tested: "Not yet tested with any tool other than Claude Code, Codex, and Cursor.",
  /** Replaces the summary and the snippets until the installer is on npm. */
  unpublished:
    "Any agent that runs MCP servers, or has a terminal, reaches the same note through the installer's bridge. The installer is not on npm yet; once it is, this card shows the MCP entry and the shell commands. The repository's AGENTS.md tells agents to resume first and save at the end. There are no hooks there, so the agent does it when it reads that block.",
};

/**
 * Cursor's plugin hooks cannot see Cursor's MCP sign-in, so automatic load and
 * writeback need a key in the hook process. Name `hypher init` only once it can be run.
 */
export function cursorHookKeyNote(published: boolean): string {
  return published
    ? "Signing in covers MCP. The plugin's automatic hooks cannot see that sign-in, so they use the key hypher init stored on this computer, or HYPHER_API_KEY from Settings → API keys."
    : "Signing in covers MCP. The plugin's automatic hooks cannot see that sign-in, so they need HYPHER_API_KEY, a key from Settings → API keys, in Cursor's environment. Without it, the agent still saves through MCP.";
}

/** The terminal twin of Settings → Integrations → Bind repositories. Shown only once the CLI is installable. */
export function bindRepositoriesCliHint(published: boolean): string | null {
  return published
    ? "From a terminal, hypher link binds the repository you are in, with one browser approval."
    : null;
}

export const SETTINGS_INTEGRATIONS_SUMMARY =
  "Claude Code, Codex, Cursor, and any other agent. Bind each project to its GitHub repo.";

export type AgentCliDoor = {
  id: "claude-code" | "codex";
  name: string;
  /** One line to paste into a terminal. Installs for the user, in every repository. */
  connect: string;
  signIn: string;
  save: string;
  resume: string;
};

export const AGENT_CLI_DOORS: AgentCliDoor[] = [
  {
    id: "claude-code",
    name: "Claude Code",
    connect: `claude mcp add --transport http --scope user hypher ${HYPHER_MCP_URL} && claude mcp login hypher`,
    signIn: "Your browser opens. Click Allow. The desktop app reads the same user settings (not yet verified).",
    save: "“save to Hypher”",
    resume: "“resume from Hypher”",
  },
  {
    id: "codex",
    name: "Codex",
    connect: `codex mcp add hypher --url ${HYPHER_MCP_URL}`,
    signIn:
      "Codex opens your browser. Click Allow. If it does not, run codex mcp login hypher. The Codex app reads the same user settings (not yet verified).",
    save: "“save to Hypher”",
    resume: "“resume from Hypher”",
  },
];

export interface OAuthConnectionRow {
  clientId: string;
  revokedAt?: number;
  expiresAt: number;
  lastUsedAt?: number;
}

export function agentConnectionStatus(
  id: AgentCliDoor["id"],
  connections: OAuthConnectionRow[],
  now: number
): { connected: boolean; lastUsedAt?: number } {
  const active = connections.filter(
    (connection) =>
      localAgentKindForClientId(connection.clientId) === id &&
      connection.revokedAt === undefined &&
      connection.expiresAt > now
  );
  if (active.length === 0) return { connected: false };
  const lastUsedAt = active
    .map((connection) => connection.lastUsedAt)
    .filter((value): value is number => typeof value === "number")
    .sort((a, b) => b - a)[0];
  return { connected: true, lastUsedAt };
}

export interface ApiKeyConnectionRow {
  name: string;
  createdAt: number;
  lastUsed?: number;
  revokedAt?: number;
}

/** True when `hypher init` connected a computer. A key made by hand, for a cloud session, says nothing about one. */
export function installerConnected(apiKeys: ApiKeyConnectionRow[] | undefined): boolean {
  return (apiKeys ?? []).some((key) => key.revokedAt === undefined && key.name.startsWith(keyNameFor("")));
}

export function cliInstallerStatus(
  apiKeys: ApiKeyConnectionRow[] | undefined
): { connected: boolean; count: number; lastUsedAt?: number } {
  if (!apiKeys) return { connected: false, count: 0 };
  const active = apiKeys.filter((key) => key.revokedAt === undefined);
  if (active.length === 0) return { connected: false, count: 0 };
  const lastUsedAt = active
    .map((key) => key.lastUsed)
    .filter((value): value is number => typeof value === "number")
    .sort((a, b) => b - a)[0];
  return { connected: true, count: active.length, lastUsedAt };
}

export function formatLastUsed(lastUsedAt: number | undefined, now: number): string {
  if (lastUsedAt === undefined) return "not used yet";
  const minutes = Math.max(0, Math.round((now - lastUsedAt) / 60_000));
  if (minutes < 1) return "last used just now";
  if (minutes < 60) return `last used ${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `last used ${hours} h ago`;
  return `last used ${Math.round(hours / 24)} days ago`;
}
