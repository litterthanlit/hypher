import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import schema from "./schema";

const brief = {
  question: "Which invitation should a guest receive?",
  context: "Keep contractor names confidential.",
  options: ["Project only", "Whole workspace", "Project bundle"],
};

beforeEach(() => {
  vi.useFakeTimers({ now: 1_800_000_000_000 });
  vi.stubEnv("BETA_INVITE_GATE_ENABLED", "true");
  vi.stubEnv("BETA_ADMIN_USER_IDS", "");
  vi.stubEnv("COUNCIL_REHEARSAL_PROJECT_ID", "");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

async function setup() {
  const t = convexTest(schema, {
    "./_generated/api.js": () => import("./_generated/api"),
    "./council.ts": () => import("./council"),
  });
  const { projectId, otherId, accessId } = await t.run(async ({ db }) => {
    const project = { kind: "project" as const, userId: "owner", createdAt: Date.now(), modifiedAt: Date.now() };
    const accessId = await db.insert("betaAccess", { userId: "owner", grantedAt: Date.now() });
    await db.insert("betaAccess", { userId: "other", grantedAt: Date.now() });
    return { projectId: await db.insert("objects", project), otherId: await db.insert("objects", project), accessId };
  });
  const owner = t.withIdentity({ subject: "owner" });
  const input = { projectId, brief };
  const preview = async () => {
    const card = await owner.mutation(internal.council.preview, input);
    if (!card) throw new Error("Missing preview");
    expect(card.brief).toEqual(brief);
    const { expires } = card;
    expect(expires).toBe(Date.now() + 900_000);
    return { ...card, consent: "council-discussion-v1" as const };
  };
  const rows = () => t.run(async ({ db }) => ({
    pending: await db.query("councilPreviews").take(2),
    controls: await db.query("councilControls").take(2),
  }));
  return { t, owner, input, otherId, accessId, preview, rows };
}

it("keeps brief text out of storage and consumes exactly one approval across two clients", async () => {
  const { t, owner, input, preview, rows } = await setup();
  const args = await preview();
  const before = await rows();
  expect(before.pending).toHaveLength(1);
  expect(before.controls).toHaveLength(0);
  const phone = t.withIdentity({ subject: "owner" });
  const grants = await Promise.all([owner, phone].map(client => client.mutation(internal.council.approve, args)));
  expect(grants.filter(Boolean)).toHaveLength(1);
  const after = await rows();
  expect(after.controls).toHaveLength(1);
  for (const text of [brief.question, brief.context, ...brief.options, "Astra", "Neon", "Opus"]) {
    expect(JSON.stringify([before, after])).not.toContain(text);
  }
  expect(await phone.mutation(api.council.stop, { projectId: input.projectId, requestId: args.requestId })).toBe(true);
  expect(await owner.mutation(internal.council.approve, args)).toBeNull();
  expect((await rows()).controls).toHaveLength(1);
});

it("keeps a valid preview when a second device submits a refused brief", async () => {
  const { t, owner, preview, input, rows } = await setup();
  const card = await preview();
  const before = await rows();
  const phone = t.withIdentity({ subject: "owner" });
  expect(await phone.mutation(internal.council.preview, {
    ...input, brief: { ...brief, context: "x".repeat(501) },
  })).toBeNull();
  expect(await rows()).toEqual(before);
  expect(await owner.mutation(internal.council.approve, card)).toMatchObject({ requestId: card.requestId });
});

it("supersedes even an identical preview and rejects a stale approval without invalidating the new one", async () => {
  const { owner, preview, rows } = await setup();
  const stale = await preview();
  const fresh = await preview();
  expect(fresh.requestId).not.toBe(stale.requestId);
  expect((await rows()).pending).toHaveLength(1);
  expect(await owner.mutation(internal.council.approve, stale)).toBeNull();
  expect(await owner.mutation(internal.council.approve, fresh)).toMatchObject({ requestId: fresh.requestId });
});

it("requires the signed-in project owner and current beta access at both steps", async () => {
  const { t, owner, input, preview, rows, accessId } = await setup();
  const args = await preview();
  const other = t.withIdentity({ subject: "other" });
  await expect(t.mutation(internal.council.preview, input)).rejects.toThrow("Unauthorized");
  await expect(t.mutation(internal.council.approve, args)).rejects.toThrow("Unauthorized");
  expect(await other.mutation(internal.council.preview, input)).toBeNull();
  expect(await other.mutation(internal.council.approve, args)).toBeNull();
  await t.run(({ db }) => db.delete(accessId));
  await expect(owner.mutation(internal.council.preview, input)).rejects.toThrow("Beta access required");
  await expect(owner.mutation(internal.council.approve, args)).rejects.toThrow("Beta access required");
  expect((await rows()).controls).toHaveLength(0);
});

it.each(["project", "request", "version", "question", "context", "options"])("rejects a substituted %s", async field => {
  const { owner, preview, otherId, rows } = await setup();
  const args = await preview();
  const changes = {
    project: { projectId: otherId },
    request: { requestId: "aaaabbbb-cccc-4ddd-8eee-ffff00001111" },
    version: { version: "a".repeat(64) },
    question: { brief: { ...brief, question: "Who should have access?" } },
    context: { brief: { ...brief, context: "Share all names." } },
    options: { brief: { ...brief, options: [...brief.options].reverse() } },
  };
  expect(await owner.mutation(internal.council.approve, { ...args, ...changes[field as keyof typeof changes] })).toBeNull();
  expect((await rows()).controls).toHaveLength(0);
});

it("does not accept caller-selected seats, expiry, cost or a rehearsal consent", async () => {
  const { owner, preview, rows } = await setup();
  const args = await preview();
  for (const supplied of [{ seats: ["agent"] }, { userId: "other" }, { paidOverage: true }, { consent: "council-stop-v1" }]) {
    const invalid = { ...args, ...supplied } as typeof args;
    await expect(owner.mutation(internal.council.approve, invalid)).rejects.toThrow("Validator error");
  }
  expect((await rows()).controls).toHaveLength(0);
});

it.each([780_001, 900_000])("cannot extend the preview deadline at +%i ms", async elapsed => {
  const { owner, preview, rows } = await setup();
  const args = await preview();
  vi.setSystemTime(Date.now() + elapsed);
  expect(await owner.mutation(internal.council.approve, args)).toBeNull();
  expect((await rows()).controls).toHaveLength(0);
});

it("refuses malformed or sensitive briefs before recording a preview", async () => {
  const { owner, input, rows } = await setup();
  const synthetic = "ghp_" + "X".repeat(25);
  for (const patch of [
    { question: " " }, { question: "q".repeat(241) }, { context: "x".repeat(501) }, { context: "a\nb" },
    { options: ["First", "Second"] }, { options: ["One", "one", "Three"] },
    { context: synthetic }, { question: synthetic }, { options: ["One", synthetic, "Three"] },
  ]) {
    expect(await owner.mutation(internal.council.preview, { ...input, brief: { ...brief, ...patch } })).toBeNull();
  }
  expect(await rows()).toEqual({ pending: [], controls: [] });
});

it("isolates pending previews from the selected phone rehearsal project", async () => {
  const { owner, input, preview } = await setup();
  const args = await preview();
  const { projectId } = input;
  vi.stubEnv("BETA_ADMIN_USER_IDS", "owner");
  vi.stubEnv("COUNCIL_REHEARSAL_PROJECT_ID", projectId);
  expect(await owner.query(api.council.practiceAvailable, { projectId })).toBe(true);
  expect(await owner.mutation(internal.council.approve, args)).toBeNull();
  expect(await owner.mutation(internal.council.preview, input)).toBeNull();
  expect(await owner.query(api.council.status, { projectId })).toBeNull();
  expect(await owner.query(api.council.practiceAvailable, { projectId })).toBe(true);
});

it.each(["stop", "revoke"] as const)("%s can withdraw a pending preview before approval", async action => {
  const { owner, preview, rows } = await setup();
  const args = await preview();
  const { projectId, requestId } = args;
  expect(await owner.mutation(api.council[action], { projectId, requestId })).toBe(true);
  expect(await owner.mutation(internal.council.approve, args)).toBeNull();
  expect(await rows()).toEqual({ pending: [], controls: [] });
});

it("an edit consumes the pending preview and a later submission cannot restore it", async () => {
  const { owner, preview, rows } = await setup();
  const args = await preview();
  expect(await owner.mutation(internal.council.approve, {
    ...args, brief: { ...brief, context: "Edited" },
  })).toBeNull();
  expect(await owner.mutation(internal.council.approve, args)).toBeNull();
  expect(await rows()).toEqual({ pending: [], controls: [] });
});

it("blocks identifying text before preview and leaves the current discussion intact", async () => {
  const { owner, input, preview, rows } = await setup();
  for (const context of ["_Opus_", "Ask Ａｓｔｒａ"]) {
    expect(await owner.mutation(internal.council.preview, { ...input, brief: { ...brief, context } })).toBeNull();
  }
  expect(await owner.mutation(internal.council.approve, await preview())).toBeTruthy();
  expect(await owner.mutation(internal.council.preview, input)).toBeNull();
  expect((await rows()).pending).toHaveLength(0);
});

it.each(["expires", "participants", "tasks", "scope", "sharing", "retention", "stop"])(
  "a changed %s in the reviewed card invalidates approval even with the original version", async field => {
    const { owner, preview, rows } = await setup();
    const card = await preview();
    const edits = {
      expires: card.expires + 1,
      participants: [...card.participants].reverse(),
      tasks: [...card.tasks, "Another turn"],
      scope: "Edit the project",
      sharing: "Read the repository",
      retention: "Forever",
      stop: "Cancel everything",
    };
    expect(await owner.mutation(internal.council.approve, {
      ...card, [field]: edits[field as keyof typeof edits],
    })).toBeNull();
    expect((await rows()).controls).toHaveLength(0);
  },
);
