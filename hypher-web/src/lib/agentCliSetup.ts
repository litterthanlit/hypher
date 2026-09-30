// Setup for Claude Code and Codex, shown in Settings → Integrations.
// One command per tool installs Hypher for the user (every repository) and
// signs in through the browser; there is no API key. The save and resume steps
// ride on the MCP server itself (initialize instructions and tool descriptions).
// This is a pilot path: the live switch is not recorded, so never label
// either door as supported here.

import { localAgentKindForClientId } from "../../shared/oauthClients";

export const HYPHER_MCP_URL = "https://www.hypher.app/api/mcp";

export const AGENT_CLI_PILOT_NOTE =
  "Pilot · not yet recorded: the switch between Claude Code and Codex has not been recorded. Automatic checkpoints come only through the optional installer and claim nothing until a recording shows them working.";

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

export function formatLastUsed(lastUsedAt: number | undefined, now: number): string {
  if (lastUsedAt === undefined) return "not used yet";
  const minutes = Math.max(0, Math.round((now - lastUsedAt) / 60_000));
  if (minutes < 1) return "last used just now";
  if (minutes < 60) return `last used ${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `last used ${hours} h ago`;
  return `last used ${Math.round(hours / 24)} days ago`;
}
