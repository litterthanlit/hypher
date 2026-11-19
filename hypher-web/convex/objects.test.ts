import { describe, expect, it } from "vitest";
import {
  patchTags,
  selectInboxObjects,
  selectObjectsForProject,
  selectRecentObjects,
} from "./objects";
import { selectProjects } from "./projects";

const rows = [
  {
    _id: "p1",
    userId: "u1",
    kind: "project",
    name: "Alpha",
    description: "",
    status: "active",
    createdAt: 1,
    modifiedAt: 10,
  },
  {
    _id: "p2",
    userId: "u2",
    kind: "project",
    name: "Other",
    description: "",
    status: "active",
    createdAt: 2,
    modifiedAt: 20,
  },
  {
    _id: "n-inbox-new",
    userId: "u1",
    kind: "note",
    content: "New inbox",
    maturity: "fleeting",
    createdAt: 30,
    modifiedAt: 30,
  },
  {
    _id: "n-reviewed",
    userId: "u1",
    kind: "note",
    content: "Reviewed inbox",
    maturity: "fleeting",
    reviewedAt: 40,
    createdAt: 40,
    modifiedAt: 40,
  },
  {
    _id: "n-project",
    userId: "u1",
    kind: "note",
    content: "Project note",
    maturity: "developing",
    projectId: "p1",
    createdAt: 50,
    modifiedAt: 50,
  },
  {
    _id: "n-archived",
    userId: "u1",
    kind: "note",
    content: "Archived note",
    maturity: "fleeting",
    projectId: "p1",
    captureStatus: "archived",
    createdAt: 60,
    modifiedAt: 60,
  },
] as any[];

describe("object query selectors", () => {
  it("returns only the current user's projects", () => {
    expect(selectProjects(rows, "u1").map((item) => item.id)).toEqual(["p1"]);
  });

  it("returns unsorted and reviewed inbox objects without archived/project items", () => {
    expect(selectInboxObjects(rows, "u1").map((item) => item.id)).toEqual([
      "n-inbox-new",
      "n-reviewed",
    ]);
  });

  it("returns active project children for a project", () => {
    expect(selectObjectsForProject(rows, "u1", "p1").map((item) => item.id)).toEqual([
      "n-project",
    ]);
  });

  it("returns recent non-project objects newest first", () => {
    expect(selectRecentObjects(rows, "u1", 2).map((item) => item.id)).toEqual([
      "n-archived",
      "n-project",
    ]);
  });
});

describe("patchTags", () => {
  it("updates only tags and preserves concurrent project assignment", async () => {
    const store = new Map<string, any>([
      ["n1", { _id: "n1", userId: "u1", kind: "note", content: "Don't widen OAuth", projectId: "p1", captureStatus: "sorted", tags: [] }],
    ]);
    const ctx = {
      auth: { getUserIdentity: async () => ({ subject: "u1" }) },
      db: {
        get: async (id: string) => store.get(id) ?? null,
        patch: async (id: string, patch: Record<string, unknown>) => {
          store.set(id, { ...store.get(id), ...patch });
        },
        query: () => ({ withIndex: () => ({ first: async () => null, collect: async () => [] }) }),
      },
    };
    const handler = (patchTags as unknown as { _handler: (c: any, a: any) => Promise<void> })._handler;
    await handler(ctx, { id: "n1", tags: ["oauth", "security"], timestamp: 999 });
    expect(store.get("n1")).toMatchObject({
      projectId: "p1",
      captureStatus: "sorted",
      tags: ["oauth", "security"],
      modifiedAt: 999,
    });
  });
});
