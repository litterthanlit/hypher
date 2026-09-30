import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AgentCliSetupSection } from "./AgentCliSetupSection";

const NOW = Date.now();

function order(html: string, labels: string[]): number[] {
  return labels.map((label) => html.indexOf(`>${label}</h5>`));
}

describe("AgentCliSetupSection", () => {
  it("leads with M0a's two sign-in cards while the installer cannot be run, and keeps the any-agent card last", () => {
    const html = renderToStaticMarkup(<AgentCliSetupSection connections={[]} />);
    const positions = order(html, ["Claude Code", "Codex", "Automatic handoffs", "Any other agent"]);
    expect(positions.every((index) => index >= 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
    // Sign-in commands stay: the no-install option, said to be manual on each card.
    expect(html).toContain("claude mcp add --transport http --scope user hypher");
    expect(html).toContain("codex mcp add hypher --url");
    expect(html.match(/>Save and resume on request</g)?.length).toBe(2);
    expect(html).toContain("nothing runs on its own");
    // Not on npm yet: the command, and every hypher command after it, is not offered to run.
    expect(html).toContain("Not on npm yet");
    expect(html).not.toContain("npx @litterthanlit/hypher-cli init");
    expect(html).not.toContain("hypher uninstall");
    expect(html).not.toContain("hypher doctor");
    expect(html).not.toContain("Or sign in only");
    // Nor is the any-agent entry: it points at a bridge only the installer puts there.
    expect(html).not.toContain("/Users/you/.hypher/bin/hypher");
    expect(html).not.toContain("hypher seal --decision");
    expect(html).toContain("The installer is not on npm yet; once it is, this card shows the MCP entry");
    expect(html).not.toContain("hypher init prints it");
    expect(html).toContain("Not yet tested with any tool other than Claude Code, Codex, and Cursor.");
    expect(html.match(/Pilot · not yet recorded/g)?.length).toBe(1);
  });

  it("makes the installer the primary path once the CLI is published, with sign-in as the alternative", () => {
    const html = renderToStaticMarkup(<AgentCliSetupSection connections={[]} published />);
    const positions = order(html, ["Automatic handoffs", "Claude Code", "Codex", "Any other agent"]);
    expect(positions.every((index) => index >= 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
    expect(html).toContain('data-primary="true"');
    expect(html).toContain("Recommended · Pilot");
    expect(html).toContain("Or sign in only · save and resume on request");
    expect(html.indexOf("Or sign in only")).toBeGreaterThan(html.indexOf(">Automatic handoffs</h5>"));
    expect(html.indexOf("Or sign in only")).toBeLessThan(html.indexOf(">Claude Code</h5>"));
    expect(html).toContain("npx @litterthanlit/hypher-cli init");
    expect(html).toContain("hypher doctor");
    expect(html).toContain("hypher seal --decision");
    expect(html).not.toContain("not on npm yet");
    expect(html).toContain("hypher init prints it");
  });

  it("shows the any-agent MCP entry as an example, without a Copy button", () => {
    const html = renderToStaticMarkup(<AgentCliSetupSection connections={[]} published />);
    expect(html).toContain("&quot;hypher&quot;: { &quot;command&quot;: &quot;/Users/you/.hypher/bin/hypher&quot;, &quot;args&quot;: [&quot;mcp&quot;] }");
    expect(html).toContain("Example · hypher init prints yours");
    expect(html).toContain('data-example="true"');
    expect(html).not.toContain("Copy the MCP entry");
    expect(html).not.toContain("Copy the Example");
    // The shell commands are real, so they keep Copy.
    expect(html).toContain('aria-label="Copy the Shell commands"');
    expect(html).toContain('aria-label="Copy the Installer command"');
  });

  it("labels a live OAuth token signed in, not connected", () => {
    const html = renderToStaticMarkup(
      <AgentCliSetupSection
        connections={[{ clientId: "hypher-claude-code", expiresAt: NOW + 60_000, lastUsedAt: NOW - 3 * 60_000 }]}
      />
    );
    expect(html).toContain("Signed in · last used 3 min ago");
    expect(html).toContain("Not signed in");
    expect(html).not.toMatch(/>Connected/);
    const loading = renderToStaticMarkup(<AgentCliSetupSection connections={undefined} />);
    expect(loading.match(/Checking…/g)?.length).toBe(2);
  });
});
