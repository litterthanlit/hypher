import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { setupStatusRows } from "@/lib/agentCliSetup";
import { SetupStatusSummary } from "./SetupStatusSummary";

const NOW = 1_800_000_000_000;

describe("SetupStatusSummary", () => {
  it("writes each state out, and says set up is not handed off", () => {
    const rows = setupStatusRows({
      published: true,
      signedIn: [{ name: "Codex", connected: true, lastUsedAt: NOW - 60_000 }],
      keys: [{ name: "Hypher CLI · studio-mbp", createdAt: NOW - 1 }],
      projects: [{ githubRepo: "acme/shop" }],
      now: NOW,
    });
    const html = renderToStaticMarkup(<SetupStatusSummary rows={rows} />);
    const labels = ["Signed in", "Automatic setup", "Repositories"].map((label) => html.indexOf(`>${label}<`));
    expect(labels.every((index) => index >= 0)).toBe(true);
    expect([...labels].sort((a, b) => a - b)).toEqual(labels);
    expect(html).toContain('data-state="on"');
    expect(html).toContain('data-state="unverified"');
    // The state is a word for screen readers too, not only a dot.
    expect(html).toContain('<span class="sr-only">: unverified</span>');
    expect(html).toContain("Unverified · approved on studio-mbp");
    expect(html).toContain("Its key has not been used yet.");
    expect(html).toContain("None of these rows says a handoff reached the next agent");
  });

  it("says it is checking until the server answers", () => {
    const html = renderToStaticMarkup(<SetupStatusSummary rows={undefined} />);
    expect(html).toContain("Checking…");
    expect(html).not.toContain("<dl");
  });
});
