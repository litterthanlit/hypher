import { describe, expect, it } from "vitest";
import { FakeConvex } from "../shared/ledgerFakeConvex";
import { generationInput, generationInputForUser, selectProjectMemory } from "./projectMemories";

const rows = [
  {
    _id: "m1",
    userId: "u1",
    projectId: "p1",
    summary: "Project one",
    currentDirection: "Ship",
    recentChanges: [],
    openQuestions: [],
    nextActions: [],
    generatedAt: 1,
    sourceUpdatedAt: 1,
    model: "test",
  },
  {
    _id: "m2",
    userId: "u1",
    projectId: "p2",
    summary: "Project two",
    currentDirection: "Plan",
    recentChanges: [],
    openQuestions: [],
    nextActions: [],
    generatedAt: 2,
    sourceUpdatedAt: 2,
    model: "test",
  },
  {
    _id: "m3",
    userId: "u2",
    projectId: "p1",
    summary: "Other user",
    currentDirection: "Ignore",
    recentChanges: [],
    openQuestions: [],
    nextActions: [],
    generatedAt: 3,
    sourceUpdatedAt: 3,
    model: "test",
  },
] as any[];

describe("project memory query selectors", () => {
  it("returns only the current user's memory for the requested project", () => {
    expect(selectProjectMemory(rows, "u1", "p1")).toMatchObject({
      id: "m1",
      projectId: "p1",
      summary: "Project one",
    });
    expect(selectProjectMemory(rows, "u1", "missing")).toBeNull();
  });
});

it("bounds both memory inputs to recent project rows plus owned citations", async () => {
  const fake = new FakeConvex();
  const userId = "u1";
  await fake.seed("betaAccess", { userId, grantedAt: 1 });
  const projectId = await fake.seed("objects", {
    userId, kind: "project", name: "Hypher", createdAt: 1, modifiedAt: 1,
  });
  const note = (owner: string, project: string, modifiedAt: number) => fake.seed("objects", {
    userId: owner, kind: "note", projectId: project, content: "Note", createdAt: 1, modifiedAt,
  });
  const ids = [];
  for (let i = 30; i > 0; i--) {
    ids.push(await note(userId, projectId, i));
    await fake.seed("activity", {
      userId, projectId, action: "add", objectId: ids[ids.length - 1],
      objectKind: "note", objectName: "Note", timestamp: i,
    });
  }
  const foreign = await note("u2", projectId, 40);
  const unrelated = await note(userId, "another", 50);
  for (let i = 0; i < 99; i++) await note(userId, "another", i);
  fake.seedRaw("handoffs", {
    userId, projectId, revision: 1,
    proposal: { sources: [ids[0], ids[29], foreign, unrelated, "invalid"].map(
      (sourceId) => ({ kind: "capture", sourceId, ref: sourceId })
    ) },
  });
  const handler = (fn: unknown) => (fn as { _handler: (ctx: any, args: any) => Promise<any> })._handler;
  const background = await fake.run(handler(generationInputForUser), { userId, projectId });
  expect(background.items.map((item: { id: string }) => item.id)).toEqual(ids.slice(0, 24));
  expect.soft(fake.lastRun.reads.objects).toBe(25);

  const web = await fake.run((ctx) => handler(generationInput)({
    ...ctx, auth: { getUserIdentity: async () => ({ subject: userId }) },
  }, { projectId }), {});
  expect(web.items.map((item: { id: string }) => item.id)).toEqual([...ids.slice(0, 24), ids[29]]);
  expect(web.activities).toHaveLength(24);
  expect.soft(fake.lastRun.reads.objects).toBe(28);
  expect(fake.lastRun.reads.activity).toBe(24);
});
