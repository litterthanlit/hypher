import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { AGENT_CLI_DOORS, AGENT_CLI_PILOT_NOTE, agentConnectionStatus, formatLastUsed } from "./agentCliSetup";

const repoRoot = path.resolve(__dirname, "../../..");
const NOW = 1_800_000_000_000;

describe("agent CLI setup", () => {
  it("connects each agent for the user with one command and no API key", () => {
    const claude = AGENT_CLI_DOORS.find((door) => door.id === "claude-code");
    const codex = AGENT_CLI_DOORS.find((door) => door.id === "codex");
    expect(claude?.connect).toBe(
      "claude mcp add --transport http --scope user hypher https://www.hypher.app/api/mcp && claude mcp login hypher"
    );
    expect(codex?.connect).toBe("codex mcp add hypher --url https://www.hypher.app/api/mcp");
    for (const door of AGENT_CLI_DOORS) {
      expect(door.connect).not.toMatch(/HYPHER_API_KEY|hyp_|--header|bearer/i);
    }
  });

  it("keeps the checked-in repo configs on the same sign-in (no key that would replace it)", () => {
    const claude = JSON.parse(readFileSync(path.join(repoRoot, ".mcp.json"), "utf8"));
    expect(claude.mcpServers.hypher).toEqual({ type: "http", url: "https://www.hypher.app/api/mcp" });
    const codex = readFileSync(path.join(repoRoot, ".codex/config.toml"), "utf8");
    expect(codex).toMatch(/^url = "https:\/\/www\.hypher\.app\/api\/mcp"$/m);
    expect(codex).not.toMatch(/^bearer_token_env_var/m);
  });

  it("never claims the switch or the desktop apps are proven", () => {
    expect(AGENT_CLI_PILOT_NOTE.toLowerCase()).toContain("not yet recorded");
    for (const door of AGENT_CLI_DOORS) {
      expect(`${door.signIn} ${door.save} ${door.resume}`.toLowerCase()).not.toMatch(/proven|supported|recorded|works in/);
      expect(door.signIn).toContain("(not yet verified)");
    }
    const section = readFileSync(path.join(repoRoot, "hypher-web/src/components/AgentCliSetupSection.tsx"), "utf8");
    expect(section).not.toMatch(/works in every repository/);
  });

  it("reports connected only for live tokens from that agent", () => {
    const rows = [
      { clientId: "https://claude.ai/oauth/claude-code-client-metadata", expiresAt: NOW + 1, lastUsedAt: NOW - 5 * 60_000 },
      { clientId: "hypher-claude-code", expiresAt: NOW + 1, lastUsedAt: NOW - 60 * 60_000 },
      { clientId: "https://chatgpt.com/oauth/codex/BZdKlv6G6YbW/client.json", expiresAt: NOW - 1 },
      { clientId: "hypher-codex", expiresAt: NOW + 1, revokedAt: NOW - 10 },
      { clientId: "hypher-cursor", expiresAt: NOW + 1 },
    ];
    expect(agentConnectionStatus("claude-code", rows, NOW)).toEqual({ connected: true, lastUsedAt: NOW - 5 * 60_000 });
    expect(agentConnectionStatus("codex", rows, NOW)).toEqual({ connected: false });
  });

  it("says when a connection was last used in plain words", () => {
    expect(formatLastUsed(undefined, NOW)).toBe("not used yet");
    expect(formatLastUsed(NOW - 10_000, NOW)).toBe("last used just now");
    expect(formatLastUsed(NOW - 2 * 60_000, NOW)).toBe("last used 2 min ago");
    expect(formatLastUsed(NOW - 3 * 3_600_000, NOW)).toBe("last used 3 h ago");
    expect(formatLastUsed(NOW - 3 * 86_400_000, NOW)).toBe("last used 3 days ago");
  });
});
