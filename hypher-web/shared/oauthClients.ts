export type RegisteredOAuthClient = {
  clientId: string;
  name: string;
  redirectUris: string[];
  /**
   * RFC 8252 §7.3 native app: also accept any http loopback redirect
   * (127.0.0.1, [::1], or localhost) on any port. Only a process on the
   * user's own machine can receive the code, and PKCE S256 stays required.
   */
  loopbackRedirects?: boolean;
};

export const HYPHER_MCP_SCOPE = "hypher.projects.read";
export const HYPHER_CURSOR_OAUTH_CLIENT_ID = "hypher-cursor";
export const HYPHER_GROK_OAUTH_CLIENT_ID = "hypher-grok";

export const CHATGPT_OAUTH_CLIENT: RegisteredOAuthClient = {
  clientId: "https://chatgpt.com/oauth/client.json",
  name: "ChatGPT",
  redirectUris: ["https://chatgpt.com/connector/oauth/callback"],
};

/** Cursor desktop, cloud agents, and custom-scheme MCP OAuth callbacks. */
export const CURSOR_MCP_OAUTH_REDIRECT_URIS = [
  "http://localhost:8787/callback",
  "https://www.cursor.com/agents/mcp/oauth/callback",
  "cursor://anysphere.cursor-mcp/oauth/callback",
  "https://cursor.com/agents/mcp/oauth/callback",
] as const;

export const CURSOR_OAUTH_CLIENT: RegisteredOAuthClient = {
  clientId: HYPHER_CURSOR_OAUTH_CLIENT_ID,
  name: "Cursor",
  redirectUris: [...CURSOR_MCP_OAUTH_REDIRECT_URIS],
};

/** Public client for Grok Bot (a Cursor agent). Same MCP callbacks as Cursor. */
export const GROK_OAUTH_CLIENT: RegisteredOAuthClient = {
  clientId: HYPHER_GROK_OAUTH_CLIENT_ID,
  name: "Grok",
  redirectUris: [...CURSOR_MCP_OAUTH_REDIRECT_URIS],
};

export const HYPHER_CLAUDE_CODE_OAUTH_CLIENT_ID = "hypher-claude-code";
export const HYPHER_CODEX_OAUTH_CLIENT_ID = "hypher-codex";
export const HYPHER_LOCAL_AGENT_OAUTH_CLIENT_ID = "hypher-local-agent";

/**
 * Claude Code's client ID metadata document. Its published redirect_uris are
 * port-less loopback callbacks; Claude Code picks a free port per sign-in.
 */
export const CLAUDE_CODE_CIMD_CLIENT_ID = "https://claude.ai/oauth/claude-code-client-metadata";

/**
 * Codex names a per-server metadata document under chatgpt.com/oauth/codex/
 * and signs in through a loopback callback.
 */
const CODEX_CIMD_CLIENT_ID = /^https:\/\/chatgpt\.com\/oauth\/codex\/(?:[A-Za-z0-9_-]{1,64}\/)?client\.json$/;

const LOOPBACK_CALLBACKS = ["http://localhost/callback", "http://127.0.0.1/callback"];

export const CLAUDE_CODE_CIMD_CLIENT: RegisteredOAuthClient = {
  clientId: CLAUDE_CODE_CIMD_CLIENT_ID,
  name: "Claude Code",
  redirectUris: [...LOOPBACK_CALLBACKS],
  loopbackRedirects: true,
};

/** DCR fallbacks for coding agents that run on the user's machine. Stateless, like hypher-grok. */
export const CLAUDE_CODE_OAUTH_CLIENT: RegisteredOAuthClient = {
  clientId: HYPHER_CLAUDE_CODE_OAUTH_CLIENT_ID,
  name: "Claude Code",
  redirectUris: [],
  loopbackRedirects: true,
};

export const CODEX_OAUTH_CLIENT: RegisteredOAuthClient = {
  clientId: HYPHER_CODEX_OAUTH_CLIENT_ID,
  name: "Codex",
  redirectUris: [],
  loopbackRedirects: true,
};

export const LOCAL_AGENT_OAUTH_CLIENT: RegisteredOAuthClient = {
  clientId: HYPHER_LOCAL_AGENT_OAUTH_CLIENT_ID,
  name: "Coding agent on this computer",
  redirectUris: [],
  loopbackRedirects: true,
};

/**
 * Built in regardless of HYPHER_OAUTH_CLIENTS_JSON: they only ever redirect to
 * the user's own machine.
 */
export const LOCAL_AGENT_OAUTH_CLIENTS: RegisteredOAuthClient[] = [
  CLAUDE_CODE_CIMD_CLIENT,
  CLAUDE_CODE_OAUTH_CLIENT,
  CODEX_OAUTH_CLIENT,
  LOCAL_AGENT_OAUTH_CLIENT,
];

export const HYPHER_CLAUDE_WEB_OAUTH_CLIENT_ID = "hypher-claude-web";

/**
 * Claude on the web / Claude Desktop published Client ID Metadata Document (CIMD).
 * Claude sends this URL as client_id when an MCP server advertises client_id_metadata_document_supported.
 */
export const CLAUDE_WEB_CIMD_CLIENT_ID = "https://claude.ai/oauth/mcp-oauth-client-metadata";

/** Claude on the web (claude.ai / claude.com) remote MCP connector OAuth callbacks. */
export const CLAUDE_WEB_MCP_OAUTH_REDIRECT_URIS = [
  "https://claude.ai/api/mcp/auth_callback",
  "https://claude.com/api/mcp/auth_callback",
] as const;

export const CLAUDE_WEB_CIMD_CLIENT: RegisteredOAuthClient = {
  clientId: CLAUDE_WEB_CIMD_CLIENT_ID,
  name: "Claude",
  redirectUris: [...CLAUDE_WEB_MCP_OAUTH_REDIRECT_URIS],
};

export const CLAUDE_WEB_OAUTH_CLIENT: RegisteredOAuthClient = {
  clientId: HYPHER_CLAUDE_WEB_OAUTH_CLIENT_ID,
  name: "Claude",
  redirectUris: [...CLAUDE_WEB_MCP_OAUTH_REDIRECT_URIS],
};

export const DEFAULT_OAUTH_CLIENTS: RegisteredOAuthClient[] = [
  CHATGPT_OAUTH_CLIENT,
  CURSOR_OAUTH_CLIENT,
  GROK_OAUTH_CLIENT,
  CLAUDE_WEB_CIMD_CLIENT,
  CLAUDE_WEB_OAUTH_CLIENT,
];

export function parseOAuthClientsJson(raw: string | undefined): RegisteredOAuthClient[] | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as RegisteredOAuthClient[];
    if (!Array.isArray(parsed)) return null;
    const clients = parsed.filter(
      (client) =>
        typeof client.clientId === "string" &&
        typeof client.name === "string" &&
        Array.isArray(client.redirectUris) &&
        client.redirectUris.every((uri) => typeof uri === "string")
    );
    return clients.length > 0 ? clients : null;
  } catch {
    return null;
  }
}

export function registeredOAuthClients(
  raw: string | undefined = typeof process !== "undefined" ? process.env.HYPHER_OAUTH_CLIENTS_JSON : undefined
): RegisteredOAuthClient[] {
  return parseOAuthClientsJson(raw) ?? DEFAULT_OAUTH_CLIENTS;
}

export function getRegisteredOAuthClient(
  clientId: string,
  clients: RegisteredOAuthClient[] = registeredOAuthClients()
): RegisteredOAuthClient | null {
  const configured = clients.find((client) => client.clientId === clientId);
  if (configured) return configured;
  if (clientId === CLAUDE_WEB_CIMD_CLIENT_ID) return CLAUDE_WEB_CIMD_CLIENT;
  if (clientId === HYPHER_CLAUDE_WEB_OAUTH_CLIENT_ID) return CLAUDE_WEB_OAUTH_CLIENT;
  const local = LOCAL_AGENT_OAUTH_CLIENTS.find((client) => client.clientId === clientId);
  if (local) return local;
  if (CODEX_CIMD_CLIENT_ID.test(clientId)) {
    return { clientId, name: "Codex", redirectUris: [], loopbackRedirects: true };
  }
  return null;
}

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "[::1]", "localhost"]);

/** An http redirect that can only land on the user's own machine (RFC 8252 §7.3). */
export function isLoopbackRedirectUri(redirectUri: string): boolean {
  let url: URL;
  try {
    url = new URL(redirectUri);
  } catch {
    return false;
  }
  return (
    url.protocol === "http:" &&
    LOOPBACK_HOSTS.has(url.hostname) &&
    !url.username &&
    !url.password &&
    !url.hash &&
    !redirectUri.includes("#")
  );
}

export function isRedirectUriRegistered(client: RegisteredOAuthClient, redirectUri: string): boolean {
  if (client.redirectUris.includes(redirectUri)) return true;
  return client.loopbackRedirects === true && isLoopbackRedirectUri(redirectUri);
}

export type LocalAgentKind = "claude-code" | "codex" | "local-agent";

/** Which local coding agent an OAuth client ID belongs to, for connection status. */
export function localAgentKindForClientId(clientId: string): LocalAgentKind | null {
  if (clientId === CLAUDE_CODE_CIMD_CLIENT_ID || clientId === HYPHER_CLAUDE_CODE_OAUTH_CLIENT_ID) {
    return "claude-code";
  }
  if (clientId === HYPHER_CODEX_OAUTH_CLIENT_ID || CODEX_CIMD_CLIENT_ID.test(clientId)) return "codex";
  if (clientId === HYPHER_LOCAL_AGENT_OAUTH_CLIENT_ID) return "local-agent";
  return null;
}

/** Stateless DCR: pick a built-in local-agent client from the self-reported name. */
export function localAgentClientForName(clientName: unknown): RegisteredOAuthClient {
  const name = typeof clientName === "string" ? clientName : "";
  if (/claude/i.test(name)) return CLAUDE_CODE_OAUTH_CLIENT;
  if (/codex/i.test(name)) return CODEX_OAUTH_CLIENT;
  return LOCAL_AGENT_OAUTH_CLIENT;
}

export function isClaudeWebOAuthClientId(clientId: string): boolean {
  return clientId === CLAUDE_WEB_CIMD_CLIENT_ID || clientId === HYPHER_CLAUDE_WEB_OAUTH_CLIENT_ID;
}

export function isCursorOAuthClientId(clientId: string): boolean {
  return clientId === HYPHER_CURSOR_OAUTH_CLIENT_ID;
}

export function isGrokOAuthClientId(clientId: string): boolean {
  return clientId === HYPHER_GROK_OAUTH_CLIENT_ID;
}

/**
 * RFC 7591 DCR: keep only redirect URIs already on the Cursor/Grok allowlist.
 * Does not persist clients or invent grokbot:// URIs.
 */
export function intersectCursorMcpRedirectUris(redirectUris: readonly string[]): string[] {
  const allow = new Set<string>(CURSOR_MCP_OAUTH_REDIRECT_URIS);
  const matched: string[] = [];
  const seen = new Set<string>();
  for (const uri of redirectUris) {
    if (!allow.has(uri) || seen.has(uri)) continue;
    seen.add(uri);
    matched.push(uri);
  }
  return matched;
}

/**
 * RFC 7591 DCR: keep only redirect URIs on the Claude web MCP callback allowlist.
 */
export function intersectClaudeWebMcpRedirectUris(redirectUris: readonly string[]): string[] {
  const allow = new Set<string>(CLAUDE_WEB_MCP_OAUTH_REDIRECT_URIS);
  const matched: string[] = [];
  const seen = new Set<string>();
  for (const uri of redirectUris) {
    if (!allow.has(uri) || seen.has(uri)) continue;
    seen.add(uri);
    matched.push(uri);
  }
  return matched;
}
