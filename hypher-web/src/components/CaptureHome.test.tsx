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

describe("the home page", () => {
  it("names Settings in words", () => {
    expect(home({ projects: [project] })).toMatch(/<a[^>]*href="\/app\/settings"[^>]*>\s*Settings\s*<\/a>/);
  });
});
