import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Project } from "@/types";
import { setupStatusRows } from "@/lib/agentCliSetup";
import { Overview } from "./Overview";

const NOW = Date.now();

const projects = [
  { id: "old", kind: "project", name: "Old site", status: "active", createdAt: 1, modifiedAt: NOW - 5 * 86_400_000 },
  { id: "shop", kind: "project", name: "Shop", status: "active", createdAt: 1, modifiedAt: 1, lastActivity: NOW - 60_000, githubRepo: "acme/shop" },
] as Project[];

const rows = setupStatusRows({
  published: false,
  signedIn: [{ name: "Claude Code", connected: true, lastUsedAt: NOW - 60_000 }],
  keys: [],
  projects,
  now: NOW,
});

function render(props: Partial<Parameters<typeof Overview>[0]> = {}) {
  return renderToStaticMarkup(
    <Overview projects={projects} setupRows={rows} onAddContext={() => {}} onSelectProject={() => {}} {...props} />
  );
}

describe("Overview", () => {
  it("opens with the projects, most recent first, then setup and Settings", () => {
    const html = render();
    expect(html).toContain('<h2 class="dashboard-title">Overview</h2>');
    expect(html).toContain(">Add context</button>");
    expect(html.indexOf(">Shop</button>")).toBeLessThan(html.indexOf(">Old site</button>"));
    expect(html).toContain("acme/shop");
    expect(html).toContain("No repo bound");
    const sections = [">Projects</h3>", ">Setup</h3>", ">Settings</h3>"].map((label) => html.indexOf(label));
    expect(sections.every((index) => index >= 0)).toBe(true);
    expect([...sections].sort((a, b) => a - b)).toEqual(sections);
    expect(html).toContain('href="/app/settings/integrations"');
    expect(html).toContain('href="/app/settings/api-keys"');
    expect(html).toContain("1 of 2 projects bound");
  });

  it("never prompts to create a project, even with none", () => {
    const html = render({ projects: [] });
    expect(html).toContain("No projects yet. Add context and put it on a project");
    expect(html).not.toMatch(/Create|New project/);
    // Setup and Settings still show, so a new builder can connect agents first.
    expect(html).toContain(">Setup</h3>");
    expect(html).toContain(">Settings</h3>");
  });

  it("shows loading rather than an empty state while the lists load", () => {
    const html = render({ projects: undefined, setupRows: undefined });
    expect(html).toContain("Loading…");
    expect(html).toContain("Checking…");
    expect(html).not.toContain("No projects yet");
  });

  it("is a list and states, not metrics", () => {
    const html = render().toLowerCase();
    expect(html).not.toMatch(/health|score|streak|digest|%/);
  });
});
