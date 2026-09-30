import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AgentCliSetupSection } from "./AgentCliSetupSection";

describe("AgentCliSetupSection", () => {
  it("renders the installer above M0a's two sign-in cards and the any-agent card below them", () => {
    const html = renderToStaticMarkup(<AgentCliSetupSection connections={[]} />);
    const order = ["Automatic handoffs", "Claude Code", "Codex", "Any other agent"].map((label) => html.indexOf(`>${label}</h5>`));
    expect(order.every((index) => index >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    // Sign-in commands stay: the no-install option.
    expect(html).toContain("claude mcp add --transport http --scope user hypher");
    expect(html).toContain("codex mcp add hypher --url");
    // Not on npm yet: the command is not offered to run.
    expect(html).toContain("Not on npm yet");
    expect(html).not.toContain("npx @hypher/cli init");
    expect(html).toContain("&quot;hypher&quot;: { &quot;command&quot;: &quot;/Users/you/.hypher/bin/hypher&quot;, &quot;args&quot;: [&quot;mcp&quot;] }");
    expect(html).toContain("Not yet tested with any tool other than Claude Code, Codex, and Cursor.");
    expect(html.match(/Pilot · not yet recorded/g)?.length).toBe(1);
  });
});
