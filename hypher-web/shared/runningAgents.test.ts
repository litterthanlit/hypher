/**
 * What an agent that is already working is told, end to end: the CLI's real hooks in real git checkouts, talking
 * over HTTP to the real checkpoint handlers on the in-memory Convex. Only the API key check is left out.
 *
 * Two real overlaps of December 31, 2026 are replayed as if every agent had been connected to Hypher. Neither
 * night's cloud agents were. Times marked "real" are from the pull requests; the others are chosen here.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handleAgentHook, SAVE_REMINDER } from "../../packages/hypher-cli/src/hooks/index.mjs";
import { agentsNowForUser, recordForUser } from "../convex/handoffCheckpoints";
import { parseCheckpoint } from "./handoffCheckpoint";
import { proposal, repoAt, REPO, world, type World } from "./ledgerWorld";

const MINUTE = 60_000;
const at = (clock: string) => Date.parse(`${clock.startsWith("23") ? "2026-12-30" : "2026-12-31"}T${clock}Z`);
const PR_259 = "claude/project-thread-63hz5n";
const APPROVE = "claude/project-thread-sqnhmb";
const ROUTES = "hypher-web/src/lib/publicRoutes.ts";

let w: World;
let server: Server;
let root: string;
let down: boolean;
let requests: Array<{ method: string; url: URL; body: string }>;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.setSystemTime(at("23:00:00"));
  root = mkdtempSync(path.join(os.tmpdir(), "hypher-running-agents-"));
  down = false;
  requests = [];
  w = await world();
  server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", async () => {
      const url = new URL(req.url ?? "/", "http://hypher.test");
      const body = Buffer.concat(chunks).toString("utf8");
      requests.push({ method: req.method ?? "", url, body });
      const json = (status: number, value: unknown) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(value));
      };
      if (down) return json(503, { ok: false });
      const scope = { userId: "u1", projectId: w.projectId, now: Date.now() };
      if (url.pathname !== "/api/cli/checkpoints") return json(404, { ok: false });
      if (req.method === "POST") {
        const parsed = parseCheckpoint(JSON.parse(body), Date.now());
        if (!parsed.ok) return json(400, parsed);
        await w.fake.run((recordForUser as any)._handler, { ...scope, checkpoint: parsed.value });
        return json(200, { ok: true });
      }
      const others = await w.fake.run((agentsNowForUser as any)._handler, { ...scope, branch: url.searchParams.get("branch"), agent: url.searchParams.get("agent") });
      return json(200, { ok: true, others });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
});

afterEach(() => {
  server.closeAllConnections();
  server.close();
  rmSync(root, { recursive: true, force: true });
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** One agent in its own checkout with its own home. In the cloud its checkpoints leave at once; on a Mac they queue. */
function agentAt(name: string, branch: string, where: "cloud" | "mac" = "cloud") {
  const home = path.join(root, `${name}-home`);
  const repo = path.join(root, `${name}-repo`);
  mkdirSync(path.join(home, ".hypher"), { recursive: true });
  mkdirSync(repo);
  const key = `hyp_${"0123456789abcdef".repeat(4)}`;
  writeFileSync(path.join(home, ".hypher", "links.json"), JSON.stringify({ [REPO]: { projectId: "p1", projectName: "Hypher", linkedAt: 1 } }));
  if (where === "mac") writeFileSync(path.join(home, ".hypher", "credentials"), JSON.stringify({ apiKey: key }));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, encoding: "utf8" });
  git("init", "-q", "-b", branch);
  git("config", "user.email", "t@example.com");
  git("config", "user.name", "t");
  git("remote", "add", "origin", `https://github.com/${REPO}`);
  writeFileSync(path.join(repo, "a.txt"), "one\n");
  git("add", "-A");
  git("commit", "-qm", "init");
  const env = {
    HOME: home, PATH: process.env.PATH, HYPHER_CREDENTIAL_STORE: "file",
    HYPHER_API_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    ...(where === "cloud" ? { CLAUDE_CODE_REMOTE: "true", HYPHER_API_KEY: key } : {}),
  } as unknown as NodeJS.ProcessEnv;
  const hook = async (agent: "claude-code" | "codex", event: string, clock: string | number, payload: Record<string, unknown> = {}): Promise<string | null> => {
    vi.setSystemTime(typeof clock === "number" ? clock : at(clock));
    const answer = await handleAgentHook(agent, event, { cwd: repo, ...payload }, env);
    // Only the agent reads this: nothing for the person, and nothing that blocks.
    if (answer && event !== "Stop") expect(Object.keys(answer)).toEqual(["hookSpecificOutput"]);
    return answer && "hookSpecificOutput" in answer ? answer.hookSpecificOutput.additionalContext : null;
  };
  return {
    git,
    hook,
    edit(clock: string | number, file: string) {
      mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
      writeFileSync(path.join(repo, file), `${clock}\n`);
      return hook("claude-code", "PostToolUse", clock, { tool_name: "Edit" });
    },
    command: (clock: string | number) => hook("claude-code", "PostToolUse", clock, { tool_name: "Bash", tool_input: { command: "git status" } }),
    commit() {
      git("add", "-A");
      git("commit", "-qm", "work");
    },
  };
}

async function turnOn() {
  await w.setMode("shadow");
  await w.save(proposal(), { source: "claude-code", base: 0, key: "first", now: at("23:00:00") });
  await w.drain();
  expect(await w.setMode("on")).toMatchObject({ ok: true });
}

const looks = () => requests.filter((request) => request.method === "GET");

describe("pull request 259: a cloud agent and a Mac agent answered the same review comment", () => {
  it("tells the cloud agent about the Mac agent at its first edit, before its push at 00:32:03 (real)", async () => {
    await turnOn();
    const cloud = agentAt("cloud", PR_259);
    expect(await cloud.edit("23:30:00", "note.ts")).toBeNull();
    cloud.commit();
    // The Mac agent opens the branch before its first push at 00:23:37 (real). Loading the note is enough.
    await w.resume({ destination: "codex", currentRepo: repoAt(PR_259), now: at("00:15:00") });

    const told = await cloud.edit("00:30:00", "note.ts");
    expect(told).toContain("codex was seen 15 min ago on this branch and may still be working");
    expect(told).toContain("Before you commit or push, fetch and read the branch's newest commits");
  });

  it("tells it from the Mac agent's turn end alone, sent once its queue is five minutes old", async () => {
    const cloud = agentAt("cloud", PR_259);
    const mac = agentAt("mac", PR_259, "mac");
    await cloud.edit("00:10:00", "note.ts");
    await mac.hook("codex", "Stop", "00:20:00");
    await cloud.edit("00:24:00", "note.ts");
    await mac.hook("codex", "Stop", "00:25:00");
    expect(await cloud.edit("00:30:00", "note.ts")).toContain("codex was seen 5 min ago on this branch");
  });

  it("still tells it when the Mac agent's checkpoint arrives after a newer one of its own", async () => {
    const cloud = agentAt("cloud", PR_259);
    await cloud.edit("00:25:00", "note.ts");
    const late = { repository: REPO, branch: PR_259, commit: "a".repeat(40), treeHash: "b".repeat(40), dirty: true, changedFiles: ["note.ts"], source: "codex", event: "Stop", capturedAt: at("00:24:00") };
    expect(await w.fake.run((recordForUser as any)._handler, { userId: "u1", projectId: w.projectId, checkpoint: late, now: at("00:26:00") })).toEqual({ stored: false });
    expect(await cloud.edit("00:27:00", "note.ts")).toContain("codex was seen 3 min ago on this branch");
  });

  it("cannot tell the Mac agent, whose hooks run only at a start and a turn end", async () => {
    const cloud = agentAt("cloud", PR_259);
    await cloud.edit("00:30:00", "note.ts");
    const mac = agentAt("mac", PR_259, "mac");
    expect(await mac.hook("codex", "PostToolUse", "00:34:00", { tool_name: "Bash" })).toBeNull();
    expect(looks()).toHaveLength(1);
  });

  it("stays silent as the night really was, with the Mac agent not known to Hypher", async () => {
    const cloud = agentAt("cloud", PR_259);
    expect(await cloud.edit("00:30:00", "note.ts")).toBeNull();
  });
});

describe("the signed-out /approve error: two cloud agents fixed it on two branches", () => {
  it("tells the second agent at its first edit, whether the first is still editing or has committed (01:26:46, real)", async () => {
    const first = agentAt("first", APPROVE);
    expect(await first.edit("01:20:00", ROUTES)).toBeNull();

    const during = agentAt("during", "claude/second");
    const told = await during.edit("01:22:00", ROUTES);
    expect(told).toContain(`claude-code was seen 2 min ago on ${APPROVE}, which also changed ${ROUTES}`);
    expect(told).toContain("check whether it is the same job");

    first.commit();
    await first.hook("claude-code", "Stop", "01:26:46");
    const after = agentAt("after", "claude/third");
    expect(await after.edit("01:28:00", ROUTES)).toContain(APPROVE);
  });

  it("still tells the second agent after the first loaded its note again", async () => {
    await turnOn();
    await agentAt("first", APPROVE).edit("01:20:00", ROUTES);
    await w.resume({ destination: "claude-code", currentRepo: repoAt(APPROVE), now: at("01:21:00") });
    expect(await agentAt("second", "claude/second").edit("01:22:00", ROUTES)).toContain(`claude-code was seen 60 s ago on ${APPROVE}, which also changed ${ROUTES}`);
  });

  it("tells the first agent too, once it works on after the second began", async () => {
    const first = agentAt("first", APPROVE);
    await first.edit("01:20:00", ROUTES);
    first.commit();
    await agentAt("second", "claude/second").edit("01:22:00", ROUTES);
    // Its file is committed, so git no longer lists it. The checkout remembers.
    expect(await first.command("01:24:00")).toContain("on claude/second, which also changed");
  });
});

describe("beside the reminder to save", () => {
  it("gives the agent both in one text the person does not see", async () => {
    await agentAt("one", "claude/one").edit("01:00:00", "same.ts");
    const two = agentAt("two", "claude/two");
    await two.hook("claude-code", "Stop", "01:01:00");
    const told = await two.edit("01:02:00", "same.ts");
    expect(told?.split("\n")).toEqual([expect.stringContaining("on claude/one, which also changed same.ts"), SAVE_REMINDER]);
  });
});

describe("it stays quiet", () => {
  it("says nothing when the files differ, or for the same agent on its own branch", async () => {
    await agentAt("one", "claude/one").edit("01:00:00", "one.ts");
    expect(await agentAt("two", "claude/two").edit("01:01:00", "two.ts")).toBeNull();
    expect(await agentAt("three", "claude/one").edit("01:02:00", "three.ts")).toBeNull();
  });

  it("says nothing about an agent on the branch whose session has ended", async () => {
    const mac = agentAt("mac", "claude/one", "mac");
    const cloud = agentAt("cloud", "claude/one");
    await cloud.edit("01:00:00", "a.ts");
    await mac.hook("codex", "SessionEnd", "01:01:00");
    expect(await cloud.edit("01:02:00", "a.ts")).toBeNull();
  });

  it("says it once, and again only half an hour later if the other was seen since", async () => {
    const one = agentAt("one", "claude/one");
    const two = agentAt("two", "claude/two");
    await one.edit("01:00:00", "same.ts");
    expect(await two.edit("01:01:00", "same.ts")).not.toBeNull();
    await one.edit("01:05:00", "same.ts");
    expect(await two.edit("01:06:00", "same.ts")).toBeNull();
    expect(await two.edit("01:32:00", "same.ts")).not.toBeNull();
    expect(await two.edit("02:03:00", "same.ts")).toBeNull();
  });

  it("asks at most once a minute, and not at all before anything changed", async () => {
    const one = agentAt("one", "claude/one");
    await one.command("01:00:00");
    expect(looks()).toHaveLength(0);
    await one.edit("01:01:00", "a.ts");
    await one.edit("01:01:30", "b.ts");
    expect(looks()).toHaveLength(1);
    await one.edit("01:02:00", "b.ts");
    expect(looks()).toHaveLength(2);
  });

  it("does not report a branch this same checkout just left", async () => {
    const one = agentAt("one", "claude/one");
    await one.edit("01:00:00", "same.ts");
    one.git("switch", "-q", "-c", "claude/next");
    expect(await one.edit("01:02:00", "same.ts")).toBeNull();
  });

  it("forgets an agent after two hours", async () => {
    const one = agentAt("one", "claude/one");
    const start = at("01:00:00");
    await one.edit(start, "same.ts");
    expect(await agentAt("two", "claude/two").edit(start + 120 * MINUTE - 1, "same.ts")).not.toBeNull();
    expect(await agentAt("three", "claude/three").edit(start + 240 * MINUTE, "same.ts")).toBeNull();
  });

  it("drops a file two hours after the change, though its branch is still in use", async () => {
    const one = agentAt("one", "claude/one");
    await one.edit("01:00:00", "same.ts");
    one.commit();
    await one.edit("02:50:00", "other.ts");
    const two = agentAt("two", "claude/two");
    expect(await two.edit("03:01:00", "same.ts")).toBeNull();
    expect(await two.edit("03:02:00", "other.ts")).toContain("on claude/one, which also changed other.ts. ");
  });

  it("does not call an agent that saved and stopped one that may still be working", async () => {
    await turnOn();
    const cloud = agentAt("cloud", PR_259);
    await cloud.edit("23:30:00", "note.ts");
    const read = await w.resume({ destination: "claude-code", currentRepo: repoAt(PR_259), now: at("23:31:00") });
    expect(await w.save({ ...read.proposal, completed: ["Note kept"], repo: repoAt(PR_259) }, { source: "codex", base: read.revision, key: "codex-save", now: at("23:40:00") })).toMatchObject({ ok: true });
    expect(await cloud.edit("23:45:00", "note.ts")).toBeNull();
  });

  it("says nothing when Hypher is down, and waits five minutes before it asks again", async () => {
    down = true;
    const mac = agentAt("mac", "claude/one", "mac");
    expect(await mac.edit("01:00:00", "a.ts")).toBeNull();
    await mac.edit("01:04:00", "a.ts");
    expect(looks()).toHaveLength(1);
    await mac.edit("01:05:00", "a.ts");
    expect(looks()).toHaveLength(2);
  });
});

describe("what leaves the computer", () => {
  it("sends the repository, the branch, and the agent's name, and uploads nothing more from a Mac", async () => {
    const mac = agentAt("mac", "claude/one", "mac");
    await mac.edit("01:00:00", "private-name.ts");
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ method: "GET", body: "" });
    expect(Object.fromEntries(requests[0].url.searchParams)).toEqual({ repository: REPO, branch: "claude/one", agent: "claude-code" });
  });

  it("never names another account's agents", async () => {
    await agentAt("one", "claude/one").edit("01:00:00", "same.ts");
    const theirs = await w.fake.run((agentsNowForUser as any)._handler, { userId: "u2", projectId: w.projectId, branch: "x", agent: "codex", now: at("01:01:00") });
    expect(theirs).toEqual([]);
  });
});
