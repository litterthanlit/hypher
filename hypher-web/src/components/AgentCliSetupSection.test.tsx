import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AgentCliSetupSection } from "./AgentCliSetupSection";

describe("AgentCliSetupSection", () => {
  it("renders the installer above M0a's two sign-in cards and the any-agent card below them", () => {
    const html = renderToStaticMarkup(<AgentCliSetupSection connections={[]} published={false} />);
    const order = ["Automatic handoffs", "Claude Code", "Codex", "Any other agent"].map((label) => html.indexOf(`>${label}</h5>`));
    expect(order.every((index) => index >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    // Sign-in commands stay: the no-install option.
    expect(html).toContain("claude mcp add --transport http --scope user hypher");
    expect(html).toContain("codex mcp add hypher --url");
    // Not on npm yet: the command is not offered to run.
    expect(html).toContain("Not on npm yet");
    expect(html).not.toContain("npx @litterthanlit/hypher-cli init");
    // Nor is the any-agent entry: it points at a bridge only the installer puts there.
    expect(html).not.toContain("/Users/you/.hypher/bin/hypher");
    expect(html).not.toContain("hypher seal --decision");
    expect(html).toContain("The installer is not on npm yet; once it is, this card shows the MCP entry");
    expect(html).not.toContain("hypher init prints it");
    expect(html).toContain("Not yet tested with any tool other than Claude Code, Codex, and Cursor.");
    expect(html.match(/not yet recorded/g)?.length).toBe(1);
    expect(html).toContain("Codex ↔ Claude Code switch (Oct 8, 2026)");
  });

  it("shows the installer on the page by default, since the CLI is on npm", () => {
    const html = renderToStaticMarkup(<AgentCliSetupSection connections={[]} />);
    expect(html).toContain("npx @litterthanlit/hypher-cli init");
    expect(html).not.toContain("Not on npm yet");
  });

  it("offers the installer and the any-agent entry once the CLI is published", () => {
    const html = renderToStaticMarkup(<AgentCliSetupSection connections={[]} published />);
    expect(html).toContain("npx @litterthanlit/hypher-cli init");
    expect(html).toContain("&quot;hypher&quot;: { &quot;command&quot;: &quot;/Users/you/.hypher/bin/hypher&quot;, &quot;args&quot;: [&quot;mcp&quot;] }");
    expect(html).toContain("hypher seal --decision");
    expect(html).not.toContain("not on npm yet");
    expect(html).toContain("hypher init prints it");
  });

  it("shows Connected on Automatic handoffs when active CLI API keys exist", () => {
    const html = renderToStaticMarkup(
      <AgentCliSetupSection
        connections={[]}
        apiKeys={[{ name: "Hypher CLI (builder-mac)", createdAt: Date.now() - 60_000, lastUsed: Date.now() - 30_000 }]}
        published
      />
    );
    expect(html).toContain('data-connected="true"');
    expect(html).toContain("Connected · 1 key · last used");
  });
});
