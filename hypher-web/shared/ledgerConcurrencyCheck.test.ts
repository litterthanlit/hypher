/**
 * The owner script for section F row 14 (script/ledger-concurrency-check.mjs), against a local fake
 * server and never a real one: it is a dry run unless told otherwise, it refuses to run unless the
 * project's ledger mode is on, it fires its two calls at the same moment, it notices a lost op, and it
 * never prints the key. The same script runs against the real route handlers in
 * src/app/api/mcp/route.ledger.test.ts.
 */
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { main } from "../../script/ledger-concurrency-check.mjs";

const KEY = "hyp_secretownerkey0123";
const REPO = "litterthanlit/hypher-demo";
const ARGS = ["--repo", REPO, "--branch", "main", "--commit", "abc123"];

type Posted = { body: any; authorization: string | undefined; at: number };

/** A stand-in for the two routes the script calls. `lose` drops the Nth accepted task to play a server that loses an op. */
async function fakeHypher(options: { mode?: string; lose?: number; echoKey?: boolean; readStatus?: number; barrier?: boolean } = {}) {
  const state = { revision: 4, tasks: [] as Array<{ id: string; text: string; status: string }>, posts: [] as Posted[], gets: 0, accepted: 0 };
  const waiting: Array<() => void> = [];
  const server: Server = createServer(async (req, res) => {
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    const chunks: Buffer[] = [];
    for await (const chunk of req as AsyncIterable<Buffer>) chunks.push(chunk);
    const text = Buffer.concat(chunks).toString("utf8");
    if (req.method === "GET" && req.url?.startsWith("/api/cli/ledger")) {
      state.gets += 1;
      if (options.readStatus) return send(options.readStatus, { ok: false, error: options.echoKey ? `bad key ${req.headers.authorization?.slice(7)}` : "unauthorized" });
      if ((options.mode ?? "on") !== "on") return send(200, { ok: true, ledgerOn: false, mode: options.mode, message: "This project's decision ledger is not on." });
      return send(200, {
        ok: true,
        ledgerOn: true,
        mode: "on",
        matchedProjectName: "hypher-demo",
        revision: state.revision,
        branch: "main",
        workstreams: { total: 1, returned: 1, next: null, list: [{ branch: "main", current: true, tasks: state.tasks, blockers: [] }] },
      });
    }
    if (req.method === "POST" && req.url === "/api/agent/events") {
      const body = JSON.parse(text);
      state.posts.push({ body, authorization: req.headers.authorization as string | undefined, at: Date.now() });
      // Hold the first answer until the second call has arrived: the two were in flight together.
      if (options.barrier !== false && state.posts.length < 3) {
        if (state.posts.length === 1) await new Promise<void>((resolve) => waiting.push(resolve));
        else waiting.splice(0).forEach((resolve) => resolve());
      }
      const ops = body.recordOps.ops as Array<{ type: string; text?: string; status?: string; id?: string }>;
      const results = ops.map((op, index) => {
        if (op.type === "task.upsert") {
          state.accepted += 1;
          const id = `t-${state.accepted}`;
          if (options.lose !== state.accepted) state.tasks.push({ id, text: op.text!, status: op.status! });
          return { index, type: op.type, status: "applied", id };
        }
        state.tasks = state.tasks.filter((task) => task.id !== op.id);
        return { index, type: op.type, status: "applied" };
      });
      state.revision += 1;
      return send(200, { ok: true, status: 200, code: "recorded", revision: state.revision, results });
    }
    return send(404, { ok: false, error: "not found" });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { state, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}

let open: Array<{ close(): Promise<void> }> = [];
afterEach(async () => {
  await Promise.all(open.map((server) => server.close()));
  open = [];
});

async function run(argv: string[], env: Record<string, string | undefined> = { HYPHER_API_KEY: KEY }) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(argv, {
    env,
    stdout: { write: (text: string) => out.push(text) },
    stderr: { write: (text: string) => err.push(text) },
  });
  return { code: code as number, out: out.join(""), err: err.join("") };
}

describe("script/ledger-concurrency-check.mjs", () => {
  it("is a dry run by default: it reads once, prints the two calls it would send, and writes nothing", async () => {
    const server = await fakeHypher();
    open.push(server);
    const result = await run([...ARGS, "--base-url", server.url]);
    expect(result.code).toBe(0);
    expect(server.state.gets).toBe(1);
    expect(server.state.posts).toEqual([]);
    expect(result.out).toContain("Ledger of hypher-demo is on, at revision 4; branch main.");
    expect(result.out).toContain("Dry run. It read the ledger and wrote nothing.");
    expect(result.out).toContain("--execute");
    // The two calls are the real shape: the same base, the same branch, one open task each.
    const planned = JSON.parse(result.out.slice(result.out.indexOf("[\n"), result.out.lastIndexOf("]") + 1));
    expect(planned).toHaveLength(2);
    expect(planned.map((call: any) => call.recordOps.baseRevision)).toEqual([4, 4]);
    expect(planned.every((call: any) => call.recordOps.repo.repository === REPO && call.recordOps.repo.branch === "main" && call.source === "ledger-concurrency-check")).toBe(true);
    expect(planned.map((call: any) => call.recordOps.ops[0].type)).toEqual(["task.upsert", "task.upsert"]);
    expect(planned[0].recordOps.ops[0].text).not.toBe(planned[1].recordOps.ops[0].text);
    expect(result.out + result.err).not.toContain(KEY);
  });

  it("refuses to run unless the project's ledger mode is on, even as a dry run, and sends no write", async () => {
    for (const mode of ["off", "shadow"]) {
      const server = await fakeHypher({ mode });
      open.push(server);
      for (const extra of [[], ["--execute"]]) {
        const result = await run([...ARGS, ...extra, "--base-url", server.url]);
        expect(result.code, `${mode} ${extra}`).toBe(2);
        expect(result.err).toContain(`Refusing to run: this project's decision ledger is not on (mode ${mode}).`);
        expect(result.err).toContain("Nothing was written.");
        expect(result.out + result.err).not.toContain(KEY);
      }
      expect(server.state.posts).toEqual([]);
    }
  });

  it("refuses without a key or with something that is not one, and says where the key comes from, never what it is", async () => {
    const server = await fakeHypher();
    open.push(server);
    const none = await run([...ARGS, "--base-url", server.url], {});
    expect(none.code).toBe(2);
    expect(none.err).toContain("Set HYPHER_API_KEY to a Hypher API key (hyp_…). It is read from the environment and never printed.");
    const wrong = await run([...ARGS, "--base-url", server.url], { HYPHER_API_KEY: "not-a-key-but-secret" });
    expect(wrong.code).toBe(2);
    expect(wrong.err + wrong.out).not.toContain("not-a-key-but-secret");
    const named = await run([...ARGS, "--base-url", server.url, "--key-env", "MY_KEY"], { MY_KEY: KEY });
    expect(named.code).toBe(0);
    expect(server.state.gets).toBe(1);
    expect(named.out + named.err).not.toContain(KEY);
  });

  it("refuses bad arguments before it sends anything", async () => {
    const server = await fakeHypher();
    open.push(server);
    expect((await run(["--base-url", server.url])).code).toBe(2);
    expect((await run(["--repo", "nonsense", "--base-url", server.url])).err).toContain("--repo owner/repo is required");
    expect((await run([...ARGS, "--nope"])).err).toContain("Unknown argument --nope");
    expect((await run([...ARGS, "--base-url"])).err).toContain("--base-url needs a value");
    expect((await run([...ARGS, "--base-url", "not a url"])).err).toContain("--base-url is not a URL");
    expect((await run(["--help"])).out).toContain("Usage: HYPHER_API_KEY=hyp_…");
    expect(server.state.gets).toBe(0);
  });

  it("with --execute, fires two calls that are in flight together, reads both back, and drops its tasks", async () => {
    const server = await fakeHypher();
    open.push(server);
    const result = await run([...ARGS, "--execute", "--base-url", server.url]);
    expect(result.err).toBe("");
    expect(result.code).toBe(0);
    expect(result.out).toContain("PASS: both ops landed, as revisions 5 and 6. No op was lost.");
    // Two calls with the same base, then the cleanup call based on the head. The first was held until the second had arrived.
    expect(server.state.posts).toHaveLength(3);
    expect(server.state.posts.slice(0, 2).map((post) => post.body.recordOps.baseRevision)).toEqual([4, 4]);
    expect(server.state.posts[2].body.recordOps.baseRevision).toBe(6);
    expect(server.state.posts[2].body.recordOps.ops.map((op: { type: string }) => op.type)).toEqual(["task.drop", "task.drop"]);
    expect(server.state.tasks).toEqual([]);
    expect(result.out).toContain("dropped the two tasks again");
    // The key went out in the header and nowhere else.
    expect(server.state.posts.every((post) => post.authorization === `Bearer ${KEY}`)).toBe(true);
    expect(JSON.stringify(server.state.posts.map((post) => post.body))).not.toContain(KEY);
    expect(result.out + result.err).not.toContain(KEY);
  });

  it("--keep leaves the two tasks in the ledger", async () => {
    const server = await fakeHypher();
    open.push(server);
    const result = await run([...ARGS, "--execute", "--keep", "--base-url", server.url]);
    expect(result.code).toBe(0);
    expect(server.state.posts).toHaveLength(2);
    expect(server.state.tasks).toHaveLength(2);
  });

  it("fails, and says which op, when the ledger lost one", async () => {
    const server = await fakeHypher({ lose: 2 });
    open.push(server);
    const result = await run([...ARGS, "--execute", "--base-url", server.url]);
    expect(result.code).toBe(1);
    expect(result.out).toMatch(/read back: "Concurrency check [0-9a-f]{8} [AB]" is NOT in the ledger/);
    expect(result.out).toContain("FAIL: an op was lost or a call failed.");
    expect(result.out + result.err).not.toContain(KEY);
  });

  it("never prints the key, even when the server echoes it in an error", async () => {
    const server = await fakeHypher({ readStatus: 401, echoKey: true });
    open.push(server);
    const result = await run([...ARGS, "--base-url", server.url]);
    expect(result.code).toBe(2);
    expect(result.err).toContain("Could not read the ledger (HTTP 401)");
    expect(result.err).toContain("bad key hyp_…");
    expect(result.out + result.err).not.toContain(KEY);
    const unreachable = await run([...ARGS, "--base-url", "http://127.0.0.1:1"]);
    expect(unreachable.code).toBe(2);
    expect(unreachable.err).toContain("Could not reach http://127.0.0.1:1");
    expect(unreachable.out + unreachable.err).not.toContain(KEY);
  });
});
