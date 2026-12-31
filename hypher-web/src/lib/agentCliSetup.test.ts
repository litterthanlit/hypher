import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  AGENT_CLI_DOORS,
  AGENT_CLI_PILOT_NOTE,
  ANY_AGENT_DOOR,
  HYPHER_CLI_PUBLISHED,
  HYPHER_INSTALL_COMMAND,
  INSTALLER_DOOR,
  REPOSITORY_SHARING_NOTICE,
  SETTINGS_INTEGRATIONS_SUMMARY,
  agentConnectionStatus,
  bindRepositoriesCliHint,
  cursorHookKeyNote,
  formatLastUsed,
} from "./agentCliSetup";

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

  it("keeps the checked-in repo configs on the same sign-in without colliding with Codex user config", () => {
    const claude = JSON.parse(readFileSync(path.join(repoRoot, ".mcp.json"), "utf8"));
    expect(claude.mcpServers.hypher).toEqual({ type: "http", url: "https://www.hypher.app/api/mcp" });
    // Codex merges repo .codex/config.toml into ~/.codex/config.toml key-by-key, so a checked-in
    // url entry crashes users who installed the stdio bridge via `hypher init`.
    expect(existsSync(path.join(repoRoot, ".codex/config.toml"))).toBe(false);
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

  it("adds the installer above the sign-in cards without replacing them, and shows the published command", () => {
    expect(HYPHER_INSTALL_COMMAND).toBe("npx @litterthanlit/hypher-cli init");
    expect(HYPHER_CLI_PUBLISHED).toBe(true);
    expect(INSTALLER_DOOR.summary).toMatch(/keeps the sign-in/);
    expect(INSTALLER_DOOR.steps.join(" ")).toMatch(/\/hooks/);
    expect(INSTALLER_DOOR.steps.join(" ")).toMatch(/hypher uninstall/);
    const section = readFileSync(path.join(repoRoot, "hypher-web/src/components/AgentCliSetupSection.tsx"), "utf8");
    // The page defaults to the flag; both published states are rendered in AgentCliSetupSection.test.tsx.
    expect(section).toMatch(/published = HYPHER_CLI_PUBLISHED/);
    expect(section.match(/\{published \?/g)?.length).toBeGreaterThanOrEqual(3);
    expect(section.indexOf("INSTALLER_DOOR")).toBeLessThan(section.indexOf("AGENT_CLI_DOORS.map"));
    expect(section.indexOf("AGENT_CLI_DOORS.map")).toBeLessThan(section.indexOf("ANY_AGENT_DOOR.title"));
  });

  it("gives any other agent the standard doors, with no IDs, no key, and no tool named as tested", () => {
    const entry = JSON.parse(`{${ANY_AGENT_DOOR.mcpEntry}}`);
    expect(entry.hypher).toEqual({ command: "/Users/you/.hypher/bin/hypher", args: ["mcp"] });
    expect(`${ANY_AGENT_DOOR.mcpEntry} ${ANY_AGENT_DOOR.shell}`).not.toMatch(/hyp_|projectId|revision|idempotency|FILL:|HYPHER_API_KEY/);
    expect(ANY_AGENT_DOOR.shell).toMatch(/^hypher resume\nhypher seal /);
    expect(ANY_AGENT_DOOR.tested).toMatch(/Not yet tested/);
    expect(`${ANY_AGENT_DOOR.summary} ${INSTALLER_DOOR.summary}`.toLowerCase()).not.toMatch(/proven|supported|recorded|works with/);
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

    const webOnlyRows = [
      { clientId: "https://claude.ai/oauth/mcp-oauth-client-metadata", expiresAt: NOW + 1, lastUsedAt: NOW - 1_000 },
      { clientId: "hypher-claude-web", expiresAt: NOW + 1, lastUsedAt: NOW - 2_000 },
    ];
    expect(agentConnectionStatus("claude-code", webOnlyRows, NOW)).toEqual({ connected: false });
  });

  it("says when a connection was last used in plain words", () => {
    expect(formatLastUsed(undefined, NOW)).toBe("not used yet");
    expect(formatLastUsed(NOW - 10_000, NOW)).toBe("last used just now");
    expect(formatLastUsed(NOW - 2 * 60_000, NOW)).toBe("last used 2 min ago");
    expect(formatLastUsed(NOW - 3 * 3_600_000, NOW)).toBe("last used 3 h ago");
    expect(formatLastUsed(NOW - 3 * 86_400_000, NOW)).toBe("last used 3 days ago");
  });

  it("names the hypher CLI only once it can be installed", () => {
    expect(cursorHookKeyNote(false)).toContain("HYPHER_API_KEY");
    expect(cursorHookKeyNote(false)).not.toContain("hypher init");
    expect(cursorHookKeyNote(true)).toContain("hypher init");
    expect(bindRepositoriesCliHint(false)).toBeNull();
    expect(bindRepositoriesCliHint(true)).toContain("hypher link");
    expect(ANY_AGENT_DOOR.unpublished).toMatch(/not on npm yet/i);
  });

  it("lists every door in the Settings summary", () => {
    for (const name of ["Claude Code", "Codex", "Cursor", "any other agent"]) {
      expect(SETTINGS_INTEGRATIONS_SUMMARY).toContain(name);
    }
  });

  it("reports CLI installer connected when active API keys exist and ignores revoked keys", async () => {
    const { cliInstallerStatus } = await import("./agentCliSetup");
    expect(cliInstallerStatus(undefined)).toEqual({ connected: false, count: 0 });
    expect(cliInstallerStatus([{ name: "old", createdAt: NOW - 10_000, revokedAt: NOW - 5_000 }])).toEqual({ connected: false, count: 0 });
    expect(
      cliInstallerStatus([
        { name: "mac-1", createdAt: NOW - 20_000, lastUsed: NOW - 5 * 60_000 },
        { name: "mac-2", createdAt: NOW - 10_000, lastUsed: NOW - 60_000 },
        { name: "revoked", createdAt: NOW - 30_000, lastUsed: NOW, revokedAt: NOW - 1_000 },
      ])
    ).toEqual({ connected: true, count: 2, lastUsedAt: NOW - 60_000 });
  });

  it("explains automatic sharing before account binding and device approval", () => {
    expect(REPOSITORY_SHARING_NOTICE).toMatch(/every connected computer/i);
    expect(REPOSITORY_SHARING_NOTICE).toMatch(/branch.+commit.+file names/i);
    for (const page of ["app/settings/integrations", "connect"]) {
      const source = readFileSync(path.join(repoRoot, "hypher-web/src/app", page, "page.tsx"), "utf8");
      expect(source).toContain("{REPOSITORY_SHARING_NOTICE}");
    }
  });

  it("never links external pilot users to private litterthanlit/hypher GitHub docs", () => {
    const cliSection = readFileSync(path.join(repoRoot, "hypher-web/src/components/AgentCliSetupSection.tsx"), "utf8");
    const integrationsPage = readFileSync(path.join(repoRoot, "hypher-web/src/app/app/settings/integrations/page.tsx"), "utf8");
    expect(cliSection).not.toContain("github.com/litterthanlit/hypher/");
    expect(integrationsPage).not.toContain("github.com/litterthanlit/hypher/");
  });
});
