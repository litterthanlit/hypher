/**
 * What the next agent is told about work that nobody saved, through the real checkpoint, save, and resume handlers.
 * A crashed session and one that ended after its save leave the same kind of checkpoint, so only the files and the
 * checks can tell them apart.
 */
import { describe, expect, it } from "vitest";
import { parseCheckpoint } from "../shared/handoffCheckpoint";
import { proposal, REPO, world, type World } from "../shared/ledgerWorld";
import type { RepoSnapshot } from "../shared/structuredHandoff";
import { latestForUser, recordForUser } from "./handoffCheckpoints";
import { getForProject } from "./ledgerHuman";

const MINUTE = 60_000;
const START = Date.parse("2027-01-01T09:00:00Z");
const handlerOf = (fn: unknown) => (fn as { _handler: (ctx: any, args: any) => Promise<any> })._handler;
const hash = (letter: string) => letter.repeat(40);

/** A folder: its commit, the hash of all its files, and the names Git lists as changed. */
type Folder = { commit: string; tree: string; changed: string[] };
const SAVED: Folder = { commit: hash("1"), tree: hash("a"), changed: [] };
const EDITED: Folder = { commit: hash("1"), tree: hash("b"), changed: ["a.ts"] };
const EDITED_MORE: Folder = { commit: hash("1"), tree: hash("c"), changed: ["a.ts", "b.ts"] };
const COMMITTED: Folder = { commit: hash("2"), tree: hash("b"), changed: [] };
const PULLED: Folder = { commit: hash("3"), tree: hash("d"), changed: [] };

/** What a CLI save sends: the hash of the files only when some are uncommitted. */
const savedRepo = ({ commit, tree, changed }: Folder, branch: string): RepoSnapshot => ({
  repository: REPO, branch, commit, dirty: changed.length > 0, ...(changed.length ? { dirtyFingerprint: `tree:${tree}` } : {}),
});

type Check = { ok: boolean; folder: Folder; at: number; command?: string };
const evidence = (checks: Check[]) => checks.map(({ ok, folder, at, command = "npm test" }) => (
  { command, exitCode: ok ? 0 : 1, tree: folder.tree, capturedBy: "hook" as const, capturedAt: START + at * MINUTE }));

/** One project. Times are minutes after the first save, which describes `SAVED` on main. */
async function project(mode: "off" | "on" = "on") {
  const w = await world();
  const life = {
    w,
    async save(at: number, folder: Folder, options: { agent?: string; branch?: string; checks?: Check[] } = {}) {
      const base = w.handoffs().at(-1)?.revision ?? 0;
      const repo = savedRepo(folder, options.branch ?? "main");
      const saved = await w.save(proposal({ repo, nextAction: `Step ${at}`, ...(options.checks ? { evidence: evidence(options.checks) } : {}) }), {
        source: options.agent ?? "claude-code", base, key: `save-${at}`, now: START + at * MINUTE, allowHookEvidence: true,
      });
      expect(saved).toMatchObject({ ok: true });
    },
    async checkpoint(at: number, folder: Folder, event: string, options: { agent?: string; branch?: string; checks?: Check[]; arrives?: number } = {}) {
      const now = START + (options.arrives ?? at) * MINUTE;
      const parsed = parseCheckpoint({
        repository: REPO, branch: options.branch ?? "main", commit: folder.commit, treeHash: folder.tree, dirty: folder.changed.length > 0,
        changedFiles: folder.changed, source: options.agent ?? "claude-code", event, capturedAt: START + at * MINUTE,
        ...(options.checks ? { evidence: evidence(options.checks) } : {}),
      }, now);
      if (!parsed.ok) throw new Error(parsed.error);
      await w.fake.run(handlerOf(recordForUser), { userId: "u1", projectId: w.projectId, checkpoint: parsed.value, now });
    },
    async left(at: number, folder: Folder, branch = "main") {
      const answer = await w.resume({
        destination: "codex", now: START + at * MINUTE,
        currentRepo: { ...savedRepo(folder, branch), dirtyFingerprint: `tree:${folder.tree}` },
      });
      expect(answer.ok).toBe(true);
      const shown = answer.checkpoint;
      return shown && {
        from: shown.source, at: (shown.capturedAt - START) / MINUTE, event: shown.event, changed: shown.changedFiles,
        ...(shown.evidence ? { exitCodes: shown.evidence.map((item: { exitCode: number }) => item.exitCode) } : {}),
      };
    },
  };
  await w.setMode("shadow");
  await life.save(0, SAVED);
  await w.drain();
  expect(await w.setMode(mode)).toMatchObject({ ok: true });
  return life;
}
type Life = Awaited<ReturnType<typeof project>>;

describe.each(["on", "off"] as const)("with the ledger %s, nothing is reported as unsaved", (mode) => {
  it.each<[string, Folder, (life: Life) => Promise<void>]>([
    ["when the session ended after its save", SAVED, async (life) => {
      await life.checkpoint(1, SAVED, "Stop");
      await life.checkpoint(2, SAVED, "SessionEnd");
    }],
    ["when the save described uncommitted files", EDITED, async (life) => {
      await life.save(1, EDITED);
      await life.checkpoint(2, EDITED, "SessionEnd");
    }],
    ["when the saved files were committed after the save", COMMITTED, async (life) => {
      await life.save(1, EDITED);
      await life.checkpoint(2, COMMITTED, "SessionEnd");
    }],
    ["when another agent only answered a question", SAVED, (life) => life.checkpoint(1, SAVED, "Stop", { agent: "codex" })],
    ["when another copy of the branch has none of the uncommitted files", SAVED, async (life) => {
      await life.save(1, EDITED);
      await life.checkpoint(2, SAVED, "SessionEnd", { agent: "codex" });
    }],
    ["when a checkpoint from before the save arrives late", EDITED, async (life) => {
      await life.save(20, EDITED_MORE);
      await life.checkpoint(1, EDITED, "SessionEnd", { arrives: 30 });
    }],
    ["when a session was opened on pulled commits and closed again", PULLED, async (life) => {
      await life.checkpoint(1, PULLED, "SessionStart");
      await life.checkpoint(2, PULLED, "SessionEnd");
    }],
    ["when the save already holds the check, though this computer's clock runs ahead", SAVED, async (life) => {
      const check = { ok: true, folder: EDITED, at: 2 };
      await life.save(1, EDITED, { checks: [check] });
      await life.checkpoint(3, EDITED, "SessionEnd", { checks: [check] });
    }],
    ["when the save left out a check that ran before it", EDITED, async (life) => {
      await life.save(2, EDITED);
      await life.checkpoint(3, EDITED, "SessionEnd", { checks: [{ ok: true, folder: EDITED, at: 1 }] });
    }],
  ])("%s", async (_name, folder, happened) => {
    const life = await project(mode);
    await happened(life);
    expect(await life.left(10, folder)).toBeUndefined();
  });
});

describe.each(["on", "off"] as const)("with the ledger %s, what a crash left is reported", (mode) => {
  it("edits nobody saved, with the test that was failing", async () => {
    const life = await project(mode);
    await life.checkpoint(1, EDITED, "PostToolUse");
    await life.checkpoint(2, EDITED, "PostToolUseFailure", { checks: [{ ok: false, folder: EDITED, at: 2 }] });
    expect(await life.left(10, EDITED)).toEqual({ from: "claude-code", at: 2, event: "PostToolUseFailure", changed: ["a.ts"], exitCodes: [1] });
  });

  it("edits made after the save of other edits", async () => {
    const life = await project(mode);
    await life.save(1, EDITED);
    await life.checkpoint(2, EDITED_MORE, "PostToolUse");
    expect(await life.left(10, EDITED_MORE)).toMatchObject({ at: 2, changed: ["a.ts", "b.ts"] });
  });

  it("a commit nobody saved", async () => {
    const life = await project(mode);
    await life.checkpoint(1, COMMITTED, "PostToolUse");
    expect(await life.left(10, COMMITTED)).toMatchObject({ from: "claude-code", at: 1, changed: [] });
  });

  it("a test that failed on the saved files after the save", async () => {
    const life = await project(mode);
    await life.checkpoint(1, SAVED, "PostToolUseFailure", { checks: [{ ok: false, folder: SAVED, at: 1 }] });
    expect(await life.left(10, SAVED)).toMatchObject({ at: 1, exitCodes: [1] });
  });

  it("edits that were already there when a session started", async () => {
    const life = await project(mode);
    await life.checkpoint(1, EDITED, "SessionStart");
    expect(await life.left(10, EDITED)).toMatchObject({ event: "SessionStart", changed: ["a.ts"] });
  });
});

describe.each(["on", "off"] as const)("with the ledger %s, a branch saved before another one", (mode) => {
  it("is compared with its own save", async () => {
    const life = await project(mode);
    await life.save(1, EDITED, { branch: "feat" });
    await life.checkpoint(2, EDITED, "SessionEnd", { branch: "feat" });
    await life.save(3, SAVED);
    expect(await life.left(10, EDITED, "feat")).toBeUndefined();
    await life.checkpoint(11, EDITED_MORE, "PostToolUse", { branch: "feat" });
    expect(await life.left(20, EDITED_MORE, "feat")).toMatchObject({ at: 11, changed: ["a.ts", "b.ts"] });
  });
});

describe("a new branch with no save of its own", () => {
  it("has nothing unsaved while it holds the files of the save it is shown", async () => {
    const life = await project();
    await life.checkpoint(1, SAVED, "Stop", { agent: "codex", branch: "feat" });
    expect(await life.left(10, SAVED, "feat")).toBeUndefined();
  });

  it("reports its own edits, also when the other branch was saved later", async () => {
    const life = await project();
    await life.checkpoint(1, EDITED, "PostToolUse", { branch: "feat" });
    await life.save(20, SAVED);
    expect(await life.left(30, EDITED, "feat")).toMatchObject({ at: 1, changed: ["a.ts"] });
  });
});

describe("sessions opened after a crash", () => {
  const crashed = { from: "claude-code", at: 1, event: "PostToolUseFailure", changed: ["a.ts"], exitCodes: [1] };
  async function crash() {
    const life = await project();
    await life.checkpoint(1, EDITED, "PostToolUseFailure", { checks: [{ ok: false, folder: EDITED, at: 1 }] });
    return life;
  }

  it("do not take its place when they change nothing", async () => {
    const life = await crash();
    await life.checkpoint(30, EDITED, "Stop", { agent: "codex" });
    expect(await life.left(40, EDITED)).toEqual(crashed);
    await life.checkpoint(50, EDITED, "SessionStart");
    expect(await life.left(60, EDITED)).toEqual(crashed);
  });

  it("do not hide the failing test behind an older pass of their own, and can still save that one as seen by Hypher", async () => {
    const life = await crash();
    const older = { ok: true, folder: SAVED, at: 0.5 };
    await life.checkpoint(30, EDITED, "Stop", { agent: "codex", checks: [older] });
    expect(await life.left(40, EDITED)).toEqual(crashed);
    await life.save(50, EDITED, { agent: "codex", checks: [older] });
    expect(life.w.handoffs().at(-1)?.proposal?.evidence).toMatchObject([{ exitCode: 0, capturedBy: "hook" }]);
  });

  it("do not bring back a failure that a later run has passed", async () => {
    const life = await project();
    await life.checkpoint(5, EDITED, "PostToolUse", { checks: [{ ok: true, folder: EDITED, at: 5 }] });
    await life.checkpoint(30, EDITED, "Stop", { agent: "codex", checks: [{ ok: false, folder: SAVED, at: 1 }] });
    expect(await life.left(40, EDITED)).toMatchObject({ at: 5, exitCodes: [0] });
  });

  it("do not bring it back either when a crash and a full row of passes are kept beside that run", async () => {
    const life = await project();
    await life.checkpoint(1, EDITED, "PostToolUseFailure", { checks: [{ ok: false, folder: EDITED, at: 1, command: "npm run lint" }] });
    const passed = [...Array.from({ length: 7 }, (_, n) => `npm run check-${n}`), "npm test"];
    await life.checkpoint(20, EDITED, "Stop", { agent: "codex", checks: passed.map((command) => ({ ok: true, folder: EDITED, at: 20, command })) });
    await life.checkpoint(30, EDITED, "Stop", { checks: [{ ok: false, folder: EDITED, at: 2 }] });
    expect((await life.left(40, EDITED))?.exitCodes, "only lint still fails").toEqual([1, ...Array(7).fill(0)]);
  });

  it("do not make a test that failed again after a save look as old as the failure they saw before it", async () => {
    const life = await project();
    const failed = (at: number) => ({ checks: [{ ok: false, folder: EDITED, at }] });
    await life.save(2, EDITED);
    await life.checkpoint(5, EDITED, "PostToolUseFailure", failed(5));
    await life.checkpoint(30, EDITED, "Stop", { agent: "codex", ...failed(1) });
    expect(await life.left(40, EDITED)).toMatchObject({ at: 5, exitCodes: [1] });
  });

  it("keep the failing test also when the same agent comes back and only looks", async () => {
    const life = await crash();
    await life.checkpoint(30, EDITED, "SessionStart");
    await life.checkpoint(31, EDITED, "SessionEnd");
    expect(await life.left(40, EDITED)).toMatchObject({ from: "claude-code", changed: ["a.ts"], exitCodes: [1] });
  });

  it("take its place once they change a file or commit", async () => {
    const edited = await crash();
    await edited.checkpoint(30, EDITED_MORE, "Stop", { agent: "codex" });
    expect(await edited.left(40, EDITED_MORE)).toEqual({ from: "codex", at: 30, event: "Stop", changed: ["a.ts", "b.ts"] });
    const committed = await crash();
    await committed.checkpoint(30, COMMITTED, "Stop", { agent: "codex" });
    expect(await committed.left(40, COMMITTED)).toEqual({ from: "codex", at: 30, event: "Stop", changed: [], exitCodes: [1] });
  });

  it("do not push the failing test out of the three checks a note shows, or out of the eight kept, with passes of their own", async () => {
    const passes = (...commands: string[]) => ({ agent: "codex", checks: commands.map((command) => ({ ok: true, folder: EDITED, at: 30, command })) });
    const others = Array.from({ length: 8 }, (_, n) => `npm run check-${n}`);
    for (const count of [3, 8]) {
      const life = await crash();
      await life.checkpoint(30, EDITED, "Stop", passes(...others.slice(0, count)));
      expect((await life.left(40, EDITED))?.exitCodes?.slice(0, 3), `${count} passes`).toEqual([1, 0, 0]);
    }
    const fixed = await crash();
    await fixed.checkpoint(30, EDITED, "Stop", passes(...others.slice(1), "npm test"));
    expect((await fixed.left(40, EDITED))?.exitCodes, "the failing test passes now").not.toContain(1);
  });

  it("do not silence a commit nobody saved by opening the folder", async () => {
    const life = await project();
    await life.checkpoint(1, EDITED, "PostToolUse");
    await life.checkpoint(30, COMMITTED, "SessionStart", { agent: "codex" });
    const left = { from: "claude-code", at: 1, event: "PostToolUse", changed: [] };
    expect(await life.left(40, COMMITTED)).toEqual(left);
    await life.checkpoint(50, COMMITTED, "Stop", { agent: "codex" });
    expect(await life.left(60, COMMITTED)).toEqual(left);
  });

  it("show that the files are still there after a save in another folder", async () => {
    const life = await crash();
    await life.save(60, SAVED);
    expect(await life.left(61, SAVED)).toBeUndefined();
    await life.checkpoint(90, EDITED, "Stop", { agent: "codex" });
    expect(await life.left(100, SAVED)).toEqual(crashed);
  });

  it.each([["at once", 0], ["three days later, when the computer is online again", 3 * 24 * 60]])("do not let an older checkpoint replace what was seen since, sent %s", async (_sent, late) => {
    const life = await crash();
    await life.checkpoint(30, EDITED, "Stop", { agent: "codex", arrives: late + 31 });
    await life.checkpoint(20, SAVED, "Stop", { arrives: late + 32 });
    expect(await life.left(late + 40, EDITED)).toEqual(crashed);
  });
});

describe("checks beside a checkpoint", () => {
  const command = { command: "npm test", capturedBy: "hook" };

  it.each(["resume", "the lookup of an older CLI"])("in %s, a pass counts only for the files it ran on", async (door) => {
    const life = await project();
    const read = async () => (door === "resume"
      ? (await life.w.resume({ destination: "codex", now: START + 10 * MINUTE })).checkpoint
      : await life.w.fake.run(handlerOf(latestForUser), { userId: "u1", projectId: life.w.projectId, branch: "main" }));
    await life.checkpoint(1, EDITED, "PostToolUse", { checks: [{ ok: true, folder: EDITED, at: 1 }] });
    expect((await read()).evidence).toMatchObject([{ ...command, exitCode: 0 }]);
    await life.checkpoint(2, EDITED_MORE, "PostToolUse", { checks: [{ ok: true, folder: EDITED, at: 1 }] });
    expect(await read()).not.toHaveProperty("evidence");
  });

  it("keep a failure from before the last edit, which says what was being fixed", async () => {
    const life = await project();
    await life.checkpoint(2, EDITED_MORE, "PostToolUse", { checks: [{ ok: false, folder: EDITED, at: 1 }] });
    expect(await life.left(10, EDITED_MORE)).toMatchObject({ exitCodes: [1] });
  });

  it("of several sessions on the same files are told within the limit, the newest first, and the row does not grow with each one", async () => {
    const life = await project();
    const checks = (at: number, names: string) => [...names].map((name) => ({ ok: false, folder: EDITED, at, command: `npx vitest run ${name}.test.ts` }));
    const told = async () => (await life.w.resume({ destination: "codex", now: START + 10 * MINUTE })).checkpoint.evidence
      .map((item: { command: string }) => item.command.at(-9)).join("");
    await life.checkpoint(1, EDITED, "PostToolUseFailure", { checks: checks(1, "abcdefgh") });
    await life.checkpoint(2, EDITED, "PostToolUseFailure", { agent: "codex", checks: checks(2, "bz") });
    expect(await told()).toBe("bzacdefg");
    await life.checkpoint(3, EDITED, "PostToolUseFailure", { checks: checks(3, "ijklmnop") });
    await life.checkpoint(4, EDITED, "PostToolUseFailure", { agent: "codex", checks: checks(4, "qrstuvwx") });
    expect(await told()).toBe("qrstuvwx");
    expect(life.w.fake.rows("handoffCheckpoints")[0].evidence).toHaveLength(16);
  });

  it("are all saved as seen by Hypher when a session brings eight of its own to files a crash left", async () => {
    const life = await project();
    await life.checkpoint(1, EDITED, "PostToolUseFailure", { checks: [{ ok: false, folder: EDITED, at: 1 }] });
    const checks = Array.from({ length: 8 }, (_, n) => ({ ok: true, folder: EDITED, at: 30, command: `npm run check-${n}` }));
    await life.checkpoint(30, EDITED, "Stop", { agent: "codex", checks });
    await life.save(31, EDITED, { agent: "codex", checks });
    const saved = life.w.handoffs().at(-1)?.proposal?.evidence?.map((item: { capturedBy: string }) => item.capturedBy);
    expect(saved).toEqual(Array(8).fill("hook"));
  });
});

it.each(["on", "off"] as const)("with the ledger %s, Pulse marks the newest checkpoint as unsealed only when something was left, and counts the checks an agent is told of", async (mode) => {
  const life = await project(mode);
  await life.w.fake.seed("betaAccess", { userId: "u1", grantedAt: 1 });
  const pulse = async (branch?: string) => (await life.w.fake.run((ctx) => handlerOf(getForProject)({
    ...ctx, auth: { getUserIdentity: async () => ({ subject: "u1" }) },
  }, { projectId: life.w.projectId, branch }), {})).latestCheckpoint;
  await life.checkpoint(1, SAVED, "SessionEnd");
  expect(await pulse()).toMatchObject({ unsealed: false });
  await life.checkpoint(2, EDITED, "PostToolUse", { checks: [{ ok: true, folder: SAVED, at: 1 }] });
  expect(await pulse()).toMatchObject({ unsealed: true, evidence: [] });
  await life.checkpoint(3, SAVED, "Stop");
  await life.checkpoint(4, SAVED, "Stop", { agent: "codex", branch: "feat" });
  expect(await pulse()).toMatchObject({ branch: "feat", unsealed: false });
  await life.save(5, EDITED, { branch: "feat" });
  await life.save(6, SAVED);
  await life.checkpoint(7, EDITED, "SessionEnd", { branch: "feat" });
  expect(await pulse("feat")).toMatchObject({ branch: "feat", unsealed: false });
});
