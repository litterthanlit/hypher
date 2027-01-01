import { describe, expect, it } from "vitest";
import { createForApiUser, validateAgentEventPayload } from "./agentEvents";

describe("HYP-REL-009 agent event payload caps", () => {
  it("rejects oversized strings and suggested-action arrays", () => {
    expect(
      validateAgentEventPayload({
        source: "codex",
        kind: "handoff",
        title: "x".repeat(201),
        body: "ok",
      })
    ).toEqual({ ok: false, error: "title is too long" });

    expect(
      validateAgentEventPayload({
        source: "codex",
        kind: "handoff",
        title: "ok",
        body: "ok",
        suggestedActions: Array.from({ length: 11 }, (_, i) => `action ${i}`),
      })
    ).toEqual({ ok: false, error: "suggestedActions has too many items" });
  });
});

describe("the repository stored with an agent event", () => {
  const create = (createForApiUser as unknown as { _handler: (ctx: any, args: any) => Promise<any> })._handler;
  const stored = async (repo?: string) => {
    const rows: Record<string, unknown>[] = [];
    const db = { insert: async (_table: string, row: Record<string, unknown>) => { rows.push(row); return "event-1"; } };
    await create({ db }, { userId: "u1", source: "codex", kind: "handoff", title: "t", body: "b", status: "new", createdAt: 1, ...(repo ? { repo } : {}) });
    return rows[0];
  };

  it("is owner/repo, so a login inside a GitHub address is not kept", async () => {
    expect(await stored("https://someone:not-a-known-shape@github.com/acme/checkout.git")).toMatchObject({ repo: "acme/checkout" });
    expect(await stored("acme/checkout")).toMatchObject({ repo: "acme/checkout" });
  });

  it("keeps the name of a repository outside GitHub, which the inbox shows, without its login", async () => {
    expect(await stored("https://someone:not-a-known-shape@git.example.test/acme/checkout.git")).toMatchObject({ repo: "https://git.example.test/acme/checkout.git" });
    for (const name of ["git@github-work:acme/checkout", "checkout"]) expect(await stored(name)).toMatchObject({ repo: name });
    expect(await stored()).not.toHaveProperty("repo");
  });
});
