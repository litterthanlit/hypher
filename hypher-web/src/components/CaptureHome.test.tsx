import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { CaptureHome } from "./CaptureHome";

vi.mock("@clerk/nextjs", () => ({ UserButton: () => null }));

const noop = async () => {};
const project = { id: "p1", kind: "project", name: "Checkout", description: "", status: "active", createdAt: 1, modifiedAt: 1 } as const;

function home(over: Partial<Parameters<typeof CaptureHome>[0]> = {}) {
  return renderToStaticMarkup(
    <CaptureHome
      projects={[]}
      projectsLoaded
      allObjects={[]}
      onCapture={async () => ({ noteId: "n", suggestions: [] })}
      onAssignCaptured={noop}
      onKeepInInbox={noop}
      onCreateProjectAndCapture={noop}
      onNavigateToWorkspace={() => {}}
      onProjectClick={() => {}}
      {...over}
    />
  );
}

describe("the home page before the first project", () => {
  it("shows the setup command and the other ways to connect", () => {
    const html = home();
    expect(html).toContain("npx @litterthanlit/hypher-cli init");
    expect(html).toContain('href="/app/settings/integrations"');
    expect(html).toContain("/hooks");
    expect(html).toContain(">Pilot<");
    expect(html.indexOf("hypher-cli init")).toBeLessThan(html.indexOf("<textarea"));
    expect(html.match(/<h1/g)).toHaveLength(1);
  });

  it("shows no setup while projects load, or once there is one", () => {
    expect(home({ projectsLoaded: false })).not.toContain("hypher-cli init");
    expect(home({ projects: [project] })).not.toContain("hypher-cli init");
  });

  it("names Settings in words", () => {
    expect(home({ projects: [project] })).toMatch(/<a[^>]*href="\/app\/settings"[^>]*>\s*Settings\s*<\/a>/);
  });
});
