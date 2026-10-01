import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  AGENT_CLI_DOORS,
  AGENT_CLI_PILOT_NOTE,
  ANY_AGENT_DOOR,
  HYPHER_CLI_PUBLISHED,
  HYPHER_INSTALL_COMMAND,
  INSTALLER_DOOR,
  MANUAL_MODE,
  SETTINGS_API_KEYS_SUMMARY,
  SETTINGS_INTEGRATIONS_SUMMARY,
  agentConnectionStatus,
  agentSetupIntro,
  bindRepositoriesCliHint,
  cursorHookKeyNote,
  formatLastUsed,
  installerComputers,
  serverSetupStatusRows,
  setupStatusRows,
  signedInLabel,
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

  it("adds the installer to the sign-in cards without replacing them, and hides an unpublished command", () => {
    expect(HYPHER_INSTALL_COMMAND).toBe("npx @litterthanlit/hypher-cli init");
    expect(HYPHER_CLI_PUBLISHED).toBe(false);
    expect(INSTALLER_DOOR.summary).toMatch(/keeps the sign-in/);
    expect(INSTALLER_DOOR.steps.join(" ")).toMatch(/\/hooks/);
    expect(INSTALLER_DOOR.steps.join(" ")).toMatch(/hypher uninstall/);
    expect(INSTALLER_DOOR.steps.join(" ")).toMatch(/hypher doctor/);
    // Unpublished, the note names no command and points back at the sign-in that does work.
    expect(INSTALLER_DOOR.unpublished).not.toMatch(/hypher (init|doctor|uninstall)|npx/);
    expect(INSTALLER_DOOR.unpublished).toMatch(/sign in/i);
    const section = readFileSync(path.join(repoRoot, "hypher-web/src/components/AgentCliSetupSection.tsx"), "utf8");
    // The page defaults to the flag; both published states, and their order, are rendered in AgentCliSetupSection.test.tsx.
    expect(section).toMatch(/published = HYPHER_CLI_PUBLISHED/);
  });

  it("says on every sign-in card that it saves and resumes on request, and makes the installer primary only once it runs", () => {
    expect(MANUAL_MODE).toBe("Save and resume on request");
    expect(agentSetupIntro(true)).toMatch(/Automatic setup is the main path/);
    expect(agentSetupIntro(true)).toMatch(/only when you ask/);
    expect(agentSetupIntro(false)).toMatch(/nothing runs on its own/);
    expect(agentSetupIntro(false)).toMatch(/not on npm yet/);
    expect(agentSetupIntro(false)).not.toMatch(/hypher (init|doctor)|npx/);
  });

  it("the any-agent MCP entry is an example, labeled as one", () => {
    expect(ANY_AGENT_DOOR.mcpEntryLabel).toMatch(/^Example/);
    expect(ANY_AGENT_DOOR.mcpEntryLabel).toMatch(/prints yours/);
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
  });

  it("calls a live sign-in signed in, never connected or automatic", () => {
    expect(signedInLabel({ connected: true, lastUsedAt: NOW - 2 * 60_000 }, NOW)).toBe("Signed in · last used 2 min ago");
    expect(signedInLabel({ connected: true }, NOW)).toBe("Signed in · not used yet");
    expect(signedInLabel({ connected: false }, NOW)).toBe("Not signed in");
  });

  it("finds the computers approved on /connect by their live CLI keys only", () => {
    const keys = [
      { name: "Hypher CLI · studio-mbp", createdAt: NOW - 9, lastUsed: NOW - 60 * 60_000 },
      { name: "Hypher CLI · old-air", createdAt: NOW - 8, revokedAt: NOW - 1 },
      { name: "Hypher CLI · build-box", createdAt: NOW - 7 },
      { name: "My script", createdAt: NOW - 6, lastUsed: NOW - 1 },
    ];
    expect(installerComputers(keys)).toEqual([
      { machine: "studio-mbp", lastUsed: NOW - 60 * 60_000 },
      { machine: "build-box", lastUsed: undefined },
    ]);
  });

  it("keeps signed in, automatic setup, and repositories apart, and never marks automatic setup verified", () => {
    const base = {
      published: true,
      signedIn: [
        { name: "Claude Code", connected: true, lastUsedAt: NOW - 3 * 60_000 },
        { name: "Codex", connected: false },
        { name: "Cursor", connected: false },
      ],
      keys: [] as { name: string; createdAt: number; lastUsed?: number; revokedAt?: number }[],
      projects: [{ githubRepo: "acme/shop" }, { githubRepo: null }, {}],
      now: NOW,
    };
    const rows = setupStatusRows(base);
    expect(rows.map((row) => row.id)).toEqual(["signed-in", "automatic", "repositories"]);
    expect(rows[0]).toMatchObject({ state: "on", value: "Claude Code · last used 3 min ago" });
    expect(rows[0].detail).toMatch(/not to one computer/);
    expect(rows[0].detail).toMatch(/when you ask/);
    // Signed in is not set up for automatic handoffs.
    expect(rows[1]).toMatchObject({ state: "off", value: "Not set up" });
    expect(rows[2]).toMatchObject({ state: "on", value: "1 of 3 projects bound" });
    expect(rows[2].detail).toMatch(/finds no project/);

    const approved = setupStatusRows({ ...base, keys: [{ name: "Hypher CLI · studio-mbp", createdAt: NOW - 9, lastUsed: NOW - 2 * 3_600_000 }] });
    expect(approved[1]).toMatchObject({ state: "unverified", value: "Unverified · approved on studio-mbp" });
    expect(approved[1].detail).toMatch(/last used 2 h ago/);
    expect(approved[1].detail).toMatch(/cannot see a computer's hooks/);
    expect(approved[1].detail).toMatch(/hypher doctor/);
    for (const rowsFor of [rows, approved]) {
      expect(rowsFor.find((row) => row.id === "automatic")?.state).not.toBe("on");
      expect(rowsFor.map((row) => `${row.value} ${row.detail}`).join(" ").toLowerCase()).not.toMatch(/connected|(?<!un)verified|works|proven|recorded/);
    }

    const unpublished = setupStatusRows({ ...base, published: false, signedIn: [], projects: [] });
    expect(unpublished[0]).toMatchObject({ state: "off", value: "No agent yet" });
    expect(unpublished[1]).toMatchObject({ state: "off", value: "Not available yet" });
    expect(unpublished[1].detail).not.toMatch(/hypher (init|doctor)|npx/);
    expect(unpublished[2]).toMatchObject({ state: "off", value: "No projects yet" });
  });

  it("builds the same rows from the server's sign-ins, keys, and projects, for Integrations and the Overview", () => {
    const rows = serverSetupStatusRows({
      published: false,
      oauthConnections: [
        { clientId: "hypher-codex", expiresAt: NOW + 1, lastUsedAt: NOW - 5 * 60_000 },
        { clientId: "hypher-claude-code", expiresAt: NOW + 1, revokedAt: NOW - 1 },
        { clientId: "hypher-cursor", expiresAt: NOW + 1, lastUsedAt: NOW - 60 * 60_000 },
        { clientId: "hypher-claude-code", expiresAt: NOW - 1 },
      ],
      apiKeys: [],
      projects: [{ githubRepo: "acme/shop" }],
      now: NOW,
    });
    expect(rows[0]).toMatchObject({ state: "on", value: "Codex · last used 5 min ago; Cursor · last used 1 h ago" });
    expect(rows[0].value).not.toContain("Claude Code");
    // No "below": the rows read the same on the Overview as in Settings.
    for (const published of [true, false]) {
      const empty = serverSetupStatusRows({ published, oauthConnections: [], apiKeys: [], projects: [], now: NOW });
      expect(empty.map((row) => row.detail).join(" ")).not.toMatch(/\bbelow\b/);
    }
  });

  it("offers no create prompt on Integrations and no create link into the app", () => {
    const integrations = readFileSync(path.join(repoRoot, "hypher-web/src/app/app/settings/integrations/page.tsx"), "utf8");
    const app = readFileSync(path.join(repoRoot, "hypher-web/src/app/app/HypherApp.tsx"), "utf8");
    expect(integrations).not.toMatch(/new=project|Create a project/);
    expect(app).not.toMatch(/new=project|returnToIntegrations/);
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

  it("lists every door in the Settings summary, and keys as the fallback", () => {
    for (const name of ["Claude Code", "Codex", "Cursor", "any other agent"]) {
      expect(SETTINGS_INTEGRATIONS_SUMMARY).toContain(name);
    }
    expect(SETTINGS_INTEGRATIONS_SUMMARY).toMatch(/^Start here/);
    expect(SETTINGS_API_KEYS_SUMMARY).toMatch(/headless and cloud sessions/);
    // The Settings hub and the Overview share these links.
    const hub = readFileSync(path.join(repoRoot, "hypher-web/src/components/SettingsHubLinks.tsx"), "utf8");
    expect(hub.indexOf("/app/settings/integrations")).toBeLessThan(hub.indexOf("/app/settings/api-keys"));
  });
});
