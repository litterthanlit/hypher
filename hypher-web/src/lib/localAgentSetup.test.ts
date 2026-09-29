import { describe, expect, it } from "vitest";
import { LOCAL_AGENT_SETUPS, formatLastUsed, localAgentConnectionStatus } from "./localAgentSetup";

const NOW = 1_800_000_000_000;

describe("local agent setup", () => {
  it("installs each agent for the user with one command and no API key", () => {
    const claude = LOCAL_AGENT_SETUPS.find((setup) => setup.kind === "claude-code");
    const codex = LOCAL_AGENT_SETUPS.find((setup) => setup.kind === "codex");
    expect(claude?.command).toBe(
      "claude mcp add --transport http --scope user hypher https://www.hypher.app/api/mcp && claude mcp login hypher"
    );
    expect(codex?.command).toBe("codex mcp add hypher --url https://www.hypher.app/api/mcp");
    for (const setup of LOCAL_AGENT_SETUPS) {
      expect(setup.command).not.toMatch(/HYPHER_API_KEY|hyp_|--header/);
    }
  });

  it("reports connected only for live tokens from that agent", () => {
    const rows = [
      { clientId: "https://claude.ai/oauth/claude-code-client-metadata", expiresAt: NOW + 1, lastUsedAt: NOW - 5 * 60_000 },
      { clientId: "hypher-claude-code", expiresAt: NOW + 1, lastUsedAt: NOW - 60 * 60_000 },
      { clientId: "https://chatgpt.com/oauth/codex/BZdKlv6G6YbW/client.json", expiresAt: NOW - 1 },
      { clientId: "hypher-codex", expiresAt: NOW + 1, revokedAt: NOW - 10 },
      { clientId: "hypher-cursor", expiresAt: NOW + 1 },
    ];
    expect(localAgentConnectionStatus("claude-code", rows, NOW)).toEqual({ connected: true, lastUsedAt: NOW - 5 * 60_000 });
    expect(localAgentConnectionStatus("codex", rows, NOW)).toEqual({ connected: false });
  });

  it("says when a connection was last used in plain words", () => {
    expect(formatLastUsed(undefined, NOW)).toBe("not used yet");
    expect(formatLastUsed(NOW - 10_000, NOW)).toBe("last used just now");
    expect(formatLastUsed(NOW - 2 * 60_000, NOW)).toBe("last used 2 min ago");
    expect(formatLastUsed(NOW - 3 * 3_600_000, NOW)).toBe("last used 3 h ago");
    expect(formatLastUsed(NOW - 3 * 86_400_000, NOW)).toBe("last used 3 days ago");
  });
});
