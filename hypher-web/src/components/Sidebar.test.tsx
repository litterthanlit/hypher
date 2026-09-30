import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Project } from "@/types";
import { Sidebar } from "./Sidebar";

const projects = [
  { id: "p1", kind: "project", name: "Shop", status: "active", createdAt: 1, modifiedAt: 1, githubRepo: "acme/shop" },
  { id: "p2", kind: "project", name: "API", status: "active", createdAt: 1, modifiedAt: 1 },
] as Project[];

describe("Sidebar", () => {
  it("lists projects as buttons a keyboard can reach, marking the open one", () => {
    const html = renderToStaticMarkup(
      <Sidebar
        projects={projects}
        selectedProjectId="p1"
        onSelectProject={() => {}}
        onAdd={() => {}}
        onGoHome={() => {}}
        onDashboard={() => {}}
      />
    );
    expect(html).not.toMatch(/<li[^>]*class="sidebar-item/);
    expect(html.match(/<button type="button" class="sidebar-item/g)?.length).toBe(2);
    expect(html).toMatch(/<button type="button" class="sidebar-item selected" aria-current="page">/);
    expect(html.match(/aria-current="page"/g)?.length).toBe(1);
  });
});
