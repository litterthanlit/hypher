import { describe, expect, it } from "vitest";
import {
  CLAUDE_WEB_CIMD_CLIENT,
  CLAUDE_WEB_CIMD_CLIENT_ID,
  CLAUDE_WEB_MCP_OAUTH_REDIRECT_URIS,
  CLAUDE_WEB_OAUTH_CLIENT,
  CURSOR_MCP_OAUTH_REDIRECT_URIS,
  CURSOR_OAUTH_CLIENT,
  DEFAULT_OAUTH_CLIENTS,
  GROK_OAUTH_CLIENT,
  HYPHER_CLAUDE_WEB_OAUTH_CLIENT_ID,
  HYPHER_CURSOR_OAUTH_CLIENT_ID,
  HYPHER_GROK_OAUTH_CLIENT_ID,
  getRegisteredOAuthClient,
  intersectClaudeWebMcpRedirectUris,
  intersectCursorMcpRedirectUris,
  isClaudeWebOAuthClientId,
  isGrokOAuthClientId,
  isLoopbackRedirectUri,
  localAgentKindForClientId,
  isRedirectUriRegistered,
  registeredOAuthClients,
} from "./oauthClients";

describe("DEFAULT_OAUTH_CLIENTS registration", () => {
  it("registers hypher-cursor, hypher-grok, Claude web CIMD, and hypher-claude-web as public clients", () => {
    const ids = DEFAULT_OAUTH_CLIENTS.map((client) => client.clientId);
    expect(ids).toContain(HYPHER_CURSOR_OAUTH_CLIENT_ID);
    expect(ids).toContain(HYPHER_GROK_OAUTH_CLIENT_ID);
    expect(ids).toContain(CLAUDE_WEB_CIMD_CLIENT_ID);
    expect(ids).toContain(HYPHER_CLAUDE_WEB_OAUTH_CLIENT_ID);
    expect(getRegisteredOAuthClient("hypher-cursor")).toEqual(CURSOR_OAUTH_CLIENT);
    expect(getRegisteredOAuthClient("hypher-grok")).toEqual(GROK_OAUTH_CLIENT);
    expect(getRegisteredOAuthClient(CLAUDE_WEB_CIMD_CLIENT_ID)).toEqual(CLAUDE_WEB_CIMD_CLIENT);
    expect(getRegisteredOAuthClient("hypher-claude-web")).toEqual(CLAUDE_WEB_OAUTH_CLIENT);
    // Claude web connections are classified separately from the local Claude Code CLI.
    expect(localAgentKindForClientId(CLAUDE_WEB_CIMD_CLIENT_ID)).toBeNull();
    expect(localAgentKindForClientId("hypher-claude-web")).toBeNull();
    expect(isClaudeWebOAuthClientId(CLAUDE_WEB_CIMD_CLIENT_ID)).toBe(true);
    expect(isClaudeWebOAuthClientId("hypher-claude-web")).toBe(true);
    expect(isClaudeWebOAuthClientId("hypher-claude-code")).toBe(false);
    expect(isGrokOAuthClientId("hypher-grok")).toBe(true);
    expect(isGrokOAuthClientId("hypher-cursor")).toBe(false);
  });

  it("loads default clients including Claude web CIMD and hypher-claude-web when HYPHER_OAUTH_CLIENTS_JSON is unset", () => {
    expect(registeredOAuthClients(undefined).map((client) => client.clientId)).toEqual([
      "https://chatgpt.com/oauth/client.json",
      "hypher-cursor",
      "hypher-grok",
      "https://claude.ai/oauth/mcp-oauth-client-metadata",
      "hypher-claude-web",
    ]);
  });

  it("resolves Claude web CIMD and hypher-claude-web even when HYPHER_OAUTH_CLIENTS_JSON overrides defaults", () => {
    const custom = registeredOAuthClients(
      JSON.stringify([{ clientId: "only-one", name: "Only", redirectUris: ["https://example.com/cb"] }])
    );
    expect(getRegisteredOAuthClient(CLAUDE_WEB_CIMD_CLIENT_ID, custom)).toEqual(CLAUDE_WEB_CIMD_CLIENT);
    expect(getRegisteredOAuthClient("hypher-claude-web", custom)).toEqual(CLAUDE_WEB_OAUTH_CLIENT);
    expect([...CLAUDE_WEB_MCP_OAUTH_REDIRECT_URIS]).toEqual([
      "https://claude.ai/api/mcp/auth_callback",
      "https://claude.com/api/mcp/auth_callback",
    ]);
    expect(
      intersectClaudeWebMcpRedirectUris([
        "https://claude.ai/api/mcp/auth_callback",
        "https://attacker.example/callback",
      ])
    ).toEqual(["https://claude.ai/api/mcp/auth_callback"]);
  });
});

describe("Grok and Cursor MCP redirect allowlists", () => {
  it("allows the documented Cursor MCP callbacks on both hypher-grok and hypher-cursor", () => {
    expect([...CURSOR_MCP_OAUTH_REDIRECT_URIS]).toEqual([
      "http://localhost:8787/callback",
      "https://www.cursor.com/agents/mcp/oauth/callback",
      "cursor://anysphere.cursor-mcp/oauth/callback",
      "https://cursor.com/agents/mcp/oauth/callback",
    ]);
    expect(GROK_OAUTH_CLIENT.redirectUris).toEqual([...CURSOR_MCP_OAUTH_REDIRECT_URIS]);
    expect(CURSOR_OAUTH_CLIENT.redirectUris).toEqual([...CURSOR_MCP_OAUTH_REDIRECT_URIS]);

    for (const redirectUri of CURSOR_MCP_OAUTH_REDIRECT_URIS) {
      expect(isRedirectUriRegistered(GROK_OAUTH_CLIENT, redirectUri)).toBe(true);
      expect(isRedirectUriRegistered(CURSOR_OAUTH_CLIENT, redirectUri)).toBe(true);
    }
  });

  it("rejects redirects that are not on the Cursor MCP allowlist", () => {
    expect(isRedirectUriRegistered(GROK_OAUTH_CLIENT, "https://chatgpt.com/connector/oauth/callback")).toBe(
      false
    );
    expect(isRedirectUriRegistered(GROK_OAUTH_CLIENT, "https://attacker.example/callback")).toBe(false);
    expect(isRedirectUriRegistered(GROK_OAUTH_CLIENT, "grokbot://oauth/callback")).toBe(false);
    expect(isRedirectUriRegistered(CURSOR_OAUTH_CLIENT, "http://localhost:3000/callback")).toBe(false);
  });

  it("intersects DCR redirect_uris with the Cursor MCP allowlist", () => {
    expect(
      intersectCursorMcpRedirectUris([
        "https://www.cursor.com/agents/mcp/oauth/callback",
        "grokbot://oauth/callback",
        "https://www.cursor.com/agents/mcp/oauth/callback",
        "http://localhost:8787/callback",
      ])
    ).toEqual([
      "https://www.cursor.com/agents/mcp/oauth/callback",
      "http://localhost:8787/callback",
    ]);
    expect(intersectCursorMcpRedirectUris(["https://attacker.example/callback"])).toEqual([]);
  });
});

describe("local coding agents (RFC 8252 loopback)", () => {
  it("accepts http loopback callbacks on any port and path", () => {
    for (const uri of [
      "http://localhost:59720/callback",
      "http://127.0.0.1:46573/callback/BZdKlv6G6YbW",
      "http://[::1]:5000/callback",
      "http://localhost/callback",
    ]) {
      expect(isLoopbackRedirectUri(uri)).toBe(true);
    }
  });

  it("rejects anything that could leave the machine or smuggle a fragment", () => {
    for (const uri of [
      "https://localhost/callback",
      "http://localhost.attacker.example/callback",
      "http://127.0.0.1@attacker.example/callback",
      "http://user:pass@127.0.0.1/callback",
      "http://127.0.0.2/callback",
      "http://127.0.0.1:5000/callback#frag",
      "http://127.0.0.1:5000/callback#",
      "cursor://anysphere.cursor-mcp/oauth/callback",
      "not a url",
    ]) {
      expect(isLoopbackRedirectUri(uri)).toBe(false);
    }
  });

  it("resolves Claude Code and Codex client IDs even when HYPHER_OAUTH_CLIENTS_JSON replaces the defaults", () => {
    const configured = registeredOAuthClients(
      JSON.stringify([{ clientId: "only-one", name: "Only", redirectUris: ["https://example.com/cb"] }])
    );
    expect(getRegisteredOAuthClient("https://claude.ai/oauth/claude-code-client-metadata", configured)?.name).toBe(
      "Claude Code"
    );
    expect(getRegisteredOAuthClient("https://chatgpt.com/oauth/codex/BZdKlv6G6YbW/client.json", configured)?.name).toBe(
      "Codex"
    );
    expect(getRegisteredOAuthClient("hypher-codex", configured)?.name).toBe("Codex");
    expect(getRegisteredOAuthClient("https://chatgpt.com/oauth/codex/../evil/client.json", configured)).toBeNull();
    expect(getRegisteredOAuthClient("https://chatgpt.com/oauth/client.json", configured)).toBeNull();
  });

  it("keeps Cursor's fixed-port callback exact", () => {
    expect(isRedirectUriRegistered(CURSOR_OAUTH_CLIENT, "http://localhost:3000/callback")).toBe(false);
  });

  it("labels connections by agent for Integrations status", () => {
    expect(localAgentKindForClientId("https://claude.ai/oauth/claude-code-client-metadata")).toBe("claude-code");
    expect(localAgentKindForClientId("hypher-claude-code")).toBe("claude-code");
    expect(localAgentKindForClientId("https://chatgpt.com/oauth/codex/BZdKlv6G6YbW/client.json")).toBe("codex");
    expect(localAgentKindForClientId("hypher-codex")).toBe("codex");
    expect(localAgentKindForClientId("hypher-local-agent")).toBe("local-agent");
    expect(localAgentKindForClientId("hypher-cursor")).toBeNull();
  });
});
