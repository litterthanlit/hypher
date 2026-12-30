import { describe, expect, it } from "vitest";
import { FakeConvex } from "../shared/ledgerFakeConvex";
import { listProjectsForApiUser } from "./agentEvents";
import { buildMcpContextForUser } from "./lib/mcpContext";

const stamp = { createdAt: 1, modifiedAt: 1 };

/** An account whose captures alone hold more than one Convex query may read. */
async function largeAccount() {
  const fake = new FakeConvex();
  const projectId = await fake.seed("objects", { ...stamp, userId: "u1", kind: "project", name: "Checkout", githubRepo: "acme/checkout" });
  await fake.seed("objects", { ...stamp, userId: "u2", kind: "project", name: "Not mine" });
  for (let i = 0; i < 40; i += 1) {
    await fake.seed("objects", { userId: "u1", kind: "note", projectId, createdAt: i, modifiedAt: i, content: `note ${i}`, thumbnailDataUrl: "x".repeat(500_000) });
  }
  return { fake, projectId };
}

describe("an account with more captures than one query may read", () => {
  it("lists its projects for an agent", async () => {
    const { fake, projectId } = await largeAccount();
    const context = await fake.run((ctx) => buildMcpContextForUser(ctx, "u1"), {});
    expect(context.projects.map((project) => project.id)).toEqual([projectId]);
  });

  it("finds the project linked to a repository", async () => {
    const { fake, projectId } = await largeAccount();
    const list = (listProjectsForApiUser as any)._handler;
    expect(await fake.run(list, { userId: "u1" })).toEqual([{ id: projectId, name: "Checkout", githubRepo: "acme/checkout" }]);
  });

  it("loads the newest 24 captures of one project", async () => {
    const { fake, projectId } = await largeAccount();
    const context = await fake.run((ctx) => buildMcpContextForUser(ctx, "u1", projectId), {});
    const captures = context.projectContext!.captures as Array<{ content: string }>;
    expect(captures.map((capture) => capture.content)).toEqual(Array.from({ length: 24 }, (_, at) => `note ${39 - at}`));
  });
});
