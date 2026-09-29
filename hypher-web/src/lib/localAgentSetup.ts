import { localAgentKindForClientId, type LocalAgentKind } from "../../shared/oauthClients";
import { HYPHER_MCP_URL } from "./cursorPlugin";

export interface LocalAgentSetup {
  kind: Exclude<LocalAgentKind, "local-agent">;
  name: string;
  /** One line to paste into a terminal. Installs for the user, in every repository. */
  command: string;
  signIn: string;
  use: string;
}

export const LOCAL_AGENT_SETUPS: LocalAgentSetup[] = [
  {
    kind: "claude-code",
    name: "Claude Code",
    command: `claude mcp add --transport http --scope user hypher ${HYPHER_MCP_URL} && claude mcp login hypher`,
    signIn: "Your browser opens. Click Allow. No API key.",
    use: "In any repository, say “resume from Hypher” to start and “save to Hypher” to stop. The desktop app reads the same setup.",
  },
  {
    kind: "codex",
    name: "Codex",
    command: `codex mcp add hypher --url ${HYPHER_MCP_URL}`,
    signIn: "Codex opens your browser to sign in. Click Allow. If it does not, run codex mcp login hypher.",
    use: "In any repository, say “resume from Hypher” to start and “save to Hypher” to stop. The Codex app reads the same setup.",
  },
];

export interface OAuthConnectionRow {
  clientId: string;
  revokedAt?: number;
  expiresAt: number;
  lastUsedAt?: number;
}

export function localAgentConnectionStatus(
  kind: LocalAgentSetup["kind"],
  connections: OAuthConnectionRow[],
  now: number
): { connected: boolean; lastUsedAt?: number } {
  const active = connections.filter(
    (connection) =>
      localAgentKindForClientId(connection.clientId) === kind &&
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
