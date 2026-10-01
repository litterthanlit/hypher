import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Project } from "@/types";
import { Sidebar } from "./Sidebar";

const projects = [
  { id: "p1", kind: "project", name: "Shop", status: "active", createdAt: 1, modifiedAt: 1, githubRepo: "acme/shop" },
  { id: "p2", kind: "project", name: "API", status: "active", createdAt: 1, modifiedAt: 1 },
] as Project[];

function render(props: Partial<Parameters<typeof Sidebar>[0]> = {}) {
  return renderToStaticMarkup(
    <Sidebar
      projects={projects}
      selectedProjectId={null}
      onSelectProject={() => {}}
      onAdd={() => {}}
      onOverview={() => {}}
      onAddContext={() => {}}
      {...props}
    />
  );
}

describe("Sidebar", () => {
  it("lists projects as buttons a keyboard can reach, marking the open one", () => {
    const html = render({ selectedProjectId: "p1", activeSection: "project" });
    expect(html).not.toMatch(/<li[^>]*class="sidebar-item/);
    expect(html.match(/<button type="button" class="sidebar-item/g)?.length).toBe(2);
    expect(html).toMatch(/<button type="button" class="sidebar-item selected" aria-current="page">/);
    expect(html.match(/aria-current="page"/g)?.length).toBe(1);
  });

  it("leads with the Overview, then Add context, and no Home or All projects", () => {
    const html = render({ activeSection: "overview" });
    expect(html).toMatch(/class="sidebar-primary-link is-active" aria-current="page">Overview</);
    expect(html).toContain(">Add context<");
    expect(html.indexOf(">Overview<")).toBeLessThan(html.indexOf(">Add context<"));
    expect(html).not.toContain(">Home<");
    expect(html).not.toContain(">All projects<");
    expect(html).toContain('title="Overview"');
  });
});
