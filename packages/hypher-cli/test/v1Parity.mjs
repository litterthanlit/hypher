/**
 * The recorder behind `fixtures/cli-0.1.8-v1.golden.json` (M2 slice 6).
 *
 * Installed CLIs never update themselves, so what the CLI does for a project whose decision ledger is
 * `off` or `shadow` must not change when it learns to speak ops. This plays the CLI through a fake
 * Hypher with realistic answers (the shapes `convex/structuredHandoffs.ts` returns, as recorded in
 * `hypher-web/shared/fixtures/v1-modes.golden.json`) and writes down, for every step, the exit code, all
 * printed text, every request's route and body, and the worktree state file. `Date.now`, git dates, and
 * commits are pinned; temp paths, the port, and the user-agent version are normalized.
 *
 * It uses only the public surface that exists in both versions (`main`, `handleMessage`, the state file),
 * and nothing the ledger work added, so it can run on the old tree and on the new one. The golden was
 * recorded on the unmodified tree (see its header); `v1Parity.test.mjs` replays it and compares.
 *
 * Excluded on purpose, because they are additive: `--help` and the bridge `tools/list` schema.
 *
 * Record again only after deciding on purpose that these answers should change:
 *   node test/v1Parity.mjs --write test/fixtures/cli-0.1.8-v1.golden.json
 */
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { main } from "../src/cli.mjs";
import { CLI_VERSION } from "../src/env.mjs";
import { createClient } from "../src/api.mjs";
import { saveCredential } from "../src/credentials.mjs";
import { saveLink } from "../src/config.mjs";
import { handleMessage } from "../src/commands/mcp.mjs";
import { listOutbox } from "../src/outbox.mjs";

export const PINNED_NOW = 1_760_000_000_000;
const KEY = `hyp_${"0123456789abcdef".repeat(4)}`;
const GIT_DATE = "2025-10-09T08:00:00Z";
const SAVED_AT = PINNED_NOW - 17 * 60_000;
const PROJECT = { id: "p_widgets", name: "Widgets" };
const REMOTE = "acme/widgets";

const GIT_IDENTITY = {
  GIT_AUTHOR_NAME: "Parity Builder",
  GIT_AUTHOR_EMAIL: "builder@example.test",
  GIT_COMMITTER_NAME: "Parity Builder",
  GIT_COMMITTER_EMAIL: "builder@example.test",
  GIT_AUTHOR_DATE: GIT_DATE,
  GIT_COMMITTER_DATE: GIT_DATE,
};

// ---------------------------------------------------------------- a fake Hypher

/**
 * One fake Hypher server. It keeps a single handoff head, answers the three handoff tools in the
 * shapes the real server uses, and logs every request. It validates nothing: what a save is checked
 * against belongs to the real server's tests. `mode` switches the failures a scenario needs.
 */
async function fakeHypher() {
  const state = {
    head: null,
    receipts: 0,
    saves: 0,
    mode: {},
    checkpoint: null,
    log: [],
  };
  const server = createServer((req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      let body = null;
      try {
        body = raw ? JSON.parse(raw) : null;
      } catch {
        body = raw;
      }
      state.log.push({ method: req.method, url: req.url, authorization: req.headers.authorization ?? null, userAgent: req.headers["user-agent"] ?? null, body });
      const json = (status, value) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(value));
      };
      if (state.mode.down) return json(503, { error: "unavailable" });
      if (req.url.startsWith("/api/cli/checkpoints")) {
        if (req.method === "GET") return json(200, { ok: true, checkpoint: state.checkpoint });
        return json(200, { ok: true, code: "recorded" });
      }
      if (req.url !== "/api/mcp") return json(404, { error: "not found" });
      if (state.mode.unauthorized) return json(401, { jsonrpc: "2.0", id: body?.id ?? null, error: { code: -32001, message: "unauth" } });
      const id = body?.id ?? null;
      const answer = (structured, text = "ok") => json(200, { jsonrpc: "2.0", id, result: { structuredContent: structured, content: [{ type: "text", text }] } });
      const rpcError = (message) => json(200, { jsonrpc: "2.0", id, error: { code: -32000, message } });
      if (body?.method === "tools/list") return json(200, { jsonrpc: "2.0", id, result: { tools: [] } });
      const { name, arguments: args } = body?.params ?? {};
      if (name === "prepare_handoff") {
        if (state.mode.prepareError) return rpcError(state.mode.prepareError);
        if (state.mode.prepareRefused) {
          return answer({ ok: false, status: 400, code: "wrong-project", error: state.mode.prepareRefused, transfersCode: false, checksOut: false }, state.mode.prepareRefused);
        }
        if (!state.head) {
          return answer({ ok: false, status: 400, code: "no-handoff", error: "No structured handoff is stored for this project." }, "No structured handoff is stored for this project.");
        }
        state.receipts += 1;
        const receiptId = `r_${state.receipts}`;
        return answer({
          ok: true,
          status: 200,
          code: "prepared",
          handoffId: `handoffs:${state.head.revision}`,
          matchedProjectId: PROJECT.id,
          matchedProjectName: PROJECT.name,
          revision: state.head.revision,
          repoMatch: true,
          warning: "Supplied repository metadata matches. Inspect the local working tree before continuing; Hypher did not verify file contents.",
          transfersCode: false,
          checksOut: false,
          proposal: state.head.proposal,
          repoSnapshot: state.head.proposal.repo,
          destination: args?.destination,
          receiptId,
          savedAt: state.head.savedAt,
          sourceAgent: state.head.source,
        }, `Prepared handoff revision ${state.head.revision} for ${args?.destination}. Receipt ${receiptId}.`);
      }
      if (name === "post_agent_event") {
        if (state.mode.saveError) return rpcError(state.mode.saveError);
        const evidence = args?.proposal?.evidence;
        if (state.mode.refuseEvidence === "error" && evidence) return rpcError("proposal.evidence is not allowed");
        if (state.mode.refuseEvidence === "result" && evidence) {
          return answer({ ok: false, status: 400, code: "invalid", error: "Uncaught ArgumentValidationError: Object contains extra field `evidence` that is not in the validator." });
        }
        if (state.mode.saveRefused) return answer({ ok: false, status: 400, code: "invalid", error: state.mode.saveRefused });
        const headRevision = state.head?.revision ?? 0;
        if (args?.expectedBaseRevision !== headRevision) {
          return answer({
            ok: false, status: 409, code: "stale-revision",
            error: `Stale handoff revision. Expected base ${args?.expectedBaseRevision}, current revision is ${headRevision}.`,
            headRevision, matchedProjectId: PROJECT.id, matchedProjectName: PROJECT.name,
          });
        }
        state.saves += 1;
        const revision = headRevision + 1;
        state.head = { revision, proposal: args.proposal, source: args.source, savedAt: PINNED_NOW };
        return answer({
          ok: true, status: 200, code: "saved", eventId: `agentEvents:${revision}`, handoffId: `handoffs:${revision}`,
          matchedProjectId: PROJECT.id, matchedProjectName: PROJECT.name, needsReview: false, revision, headRevision: revision,
          transfersCode: false, checksOut: false,
        }, `Stored structured handoff revision ${revision}. Memory did not transfer code.`);
      }
      if (name === "acknowledge_handoff") {
        if (state.mode.ackRefused) return answer({ ok: false, status: 400, code: "invalid", error: "Receipt does not match this handoff." });
        return answer({ ok: true, status: 200, code: "acknowledged", revision: args?.revision, receiptId: args?.receiptId, destination: args?.destination, transfersCode: false, checksOut: false });
      }
      // Where the refusal is about something else, the account still names the project, so the saved link stays.
      if (name === "list_projects") return answer({ projects: [{ id: PROJECT.id, name: PROJECT.name, ...(state.mode.prepareRefused ? { githubRepo: "acme/widgets" } : {}) }] });
      return rpcError("unknown-tool");
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    state,
    /** Requests logged since the last call. */
    take() {
      return state.log.splice(0, state.log.length);
    },
    close: () => new Promise((resolve) => { server.closeAllConnections?.(); server.close(resolve); }),
  };
}

// ---------------------------------------------------------------- a world

function sh(cwd, args, env) {
  return execFileSync("git", args, { cwd, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

/**
 * A temp HOME and one git repository with a GitHub remote and one pinned commit. `link: false` leaves
 * the repository unlinked, `connect: false` leaves the computer without a key.
 */
function makeWorld(label, hypher, { link = true, connect = true, remote = REMOTE, extraEnv = {} } = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), `hypher-parity-${label}-`));
  const home = path.join(root, "home");
  const repo = path.join(root, "repo");
  mkdirSync(home, { recursive: true });
  mkdirSync(repo, { recursive: true });
  const gitConfig = path.join(root, "gitconfig");
  writeFileSync(gitConfig, "[init]\n\tdefaultBranch = main\n[commit]\n\tgpgsign = false\n");
  const gitEnv = { PATH: process.env.PATH, HOME: home, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: gitConfig, ...GIT_IDENTITY };
  sh(repo, ["init", "-q", "-b", "main"], gitEnv);
  if (remote) sh(repo, ["remote", "add", "origin", `git@github.com:${remote}.git`], gitEnv);
  writeFileSync(path.join(repo, "README.md"), "# widgets\n");
  mkdirSync(path.join(repo, "src"));
  writeFileSync(path.join(repo, "src", "cart.ts"), "export const total = (a: number, b: number) => a + b;\n");
  sh(repo, ["add", "-A"], gitEnv);
  sh(repo, ["commit", "-q", "-m", "initial"], gitEnv);
  const env = {
    HOME: home,
    PATH: process.env.PATH,
    HYPHER_CREDENTIAL_STORE: "file",
    HYPHER_API_URL: hypher.url,
    HYPHER_AGENT: "codex",
    // The CLI, local bridge and Claude hooks here belong to one synthetic session.
    CLAUDE_CODE_SESSION_ID: "parity-session",
    ...extraEnv,
  };
  if (connect) saveCredential(KEY, env);
  if (link && remote) saveLink(remote, { projectId: PROJECT.id, projectName: PROJECT.name }, env);
  return { root, home, repo, env, gitEnv, git: (...args) => sh(repo, args, gitEnv) };
}

/** The repository as a handoff would record it: the commit, and the working tree's own hash. */
function repoSnapshotOf(world) {
  return {
    repository: REMOTE,
    branch: "main",
    commit: world.git("rev-parse", "HEAD"),
    dirty: false,
  };
}

function proposalFor(world, over = {}) {
  return {
    schemaVersion: 1,
    goal: "Ship guest checkout",
    constraints: ["No new payment provider in v1"],
    decisions: [
      { decision: "Accounts required in v1", reason: "Simpler fraud checks", sourceRefs: ["codex session 1"] },
      { decision: "Guest checkout only", reason: "Accounts block the pilot", status: "reported", sourceRefs: ["codex session 2"], supersedes: "Accounts required in v1" },
    ],
    completed: ["Cart totals"],
    unverified: ["Totals rounding"],
    blockers: [],
    nextAction: "Fix rounding in src/cart.ts",
    sources: [
      { ref: "codex session 1", kind: "agent_report" },
      { ref: "codex session 2", kind: "agent_report" },
    ],
    repo: repoSnapshotOf(world),
    ...over,
  };
}

function seedHead(hypher, proposal, { revision = 2, source = "codex" } = {}) {
  hypher.state.head = { revision, proposal, source, savedAt: SAVED_AT };
}

// ---------------------------------------------------------------- driving the CLI

function capture() {
  const out = [];
  const err = [];
  return { out, err, stdout: { write: (text) => out.push(String(text)) }, stderr: { write: (text) => err.push(String(text)) } };
}

/** Run one `hypher` command in process, the way `bin/hypher.mjs` does. */
async function cli(world, argv, { stdin, env } = {}) {
  const sink = capture();
  const exit = await main(argv, {
    env: env ?? world.env,
    cwd: world.repo,
    stdout: sink.stdout,
    stderr: sink.stderr,
    stdin: stdin === undefined ? Readable.from([]) : Readable.from([Buffer.from(stdin)]),
    isTTY: false,
  });
  return { exit, stdout: sink.out.join(""), stderr: sink.err.join("") };
}

/** `hypher hook <agent> <event>` with a payload on stdin. Returns the printed JSON. */
async function hook(world, agent, event, payload = {}) {
  const result = await cli(world, ["hook", agent, event], { stdin: JSON.stringify({ hook_event_name: event, cwd: world.repo, session_id: "parity-session", ...payload }) });
  return { exit: result.exit, stdout: result.stdout, stderr: result.stderr };
}

/** One call to the bridge, the way a client sends it. Returns the text and the error flag. */
async function bridge(world, hypher, name, args = {}) {
  const client = createClient({ env: world.env });
  const session = { env: world.env, cwd: world.repo, clientName: "claude-code" };
  const answer = await handleMessage(client, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }, session);
  return { text: answer.result.content.map((item) => item.text).join("\n"), isError: Boolean(answer.result.isError) };
}

/** The worktree state files, parsed, in file-name order of their content. */
function readStates(world) {
  const dir = path.join(world.home, ".hypher", "state", "worktrees");
  let names = [];
  try {
    names = readdirSync(dir).filter((name) => name.endsWith(".json"));
  } catch {
    return [];
  }
  return names.map((name) => JSON.parse(readFileSync(path.join(dir, name), "utf8")));
}

const lines = (text) => (text === "" ? [] : text.replace(/\n$/, "").split("\n"));

// ---------------------------------------------------------------- the recording

/** Replace what differs between machines and runs. */
function normalizer(roots, hypherUrls) {
  return (value) => {
    let text = JSON.stringify(value);
    for (const root of roots) text = text.split(JSON.stringify(root).slice(1, -1)).join("<TMP>");
    for (const url of hypherUrls) text = text.split(url.replace("http://", "")).join("<HYPHER>").split(url).join("http://<HYPHER>");
    text = text.split(`hypher-cli/${CLI_VERSION}`).join("hypher-cli/<version>");
    return JSON.parse(text);
  };
}

/**
 * Play every scenario and return what happened. Nothing here reads the real HOME, the real git
 * configuration, or the real clock.
 */
export async function recordV1Parity() {
  const realNow = Date.now;
  const saved = {};
  for (const key of ["GIT_CONFIG_NOSYSTEM", "GIT_CONFIG_GLOBAL", ...Object.keys(GIT_IDENTITY)]) saved[key] = process.env[key];
  Date.now = () => PINNED_NOW;
  const roots = [];
  const urls = [];
  const scenarios = [];
  const hyphers = [];
  try {
    /** Run steps in a fresh world; each step records what a person or an agent would have seen. */
    async function scenario(name, options, body) {
      const hypher = await fakeHypher();
      hyphers.push(hypher);
      urls.push(hypher.url);
      const world = makeWorld(name, hypher, options?.world);
      roots.push(world.root);
      realpathVariants(world.root).forEach((variant) => roots.push(variant));
      process.env.GIT_CONFIG_NOSYSTEM = "1";
      process.env.GIT_CONFIG_GLOBAL = path.join(world.root, "gitconfig");
      Object.assign(process.env, GIT_IDENTITY);
      options?.setup?.(world, hypher);
      const steps = [];
      // What the outbox held after each step. 0.1.8's golden has no outbox, so this is not compared with it:
      // the test reads it to check the one kind of entry that is new (a SessionStart checkpoint).
      const queueTrail = [];
      let lastState = null;
      const record = async (label, run) => {
        hypher.take();
        const result = await run();
        // A request the CLI started and stopped waiting for can still be on its way to the server: wait until
        // the server's log has not grown for a moment (at least 60 ms, at most about half a second).
        let seen = -1;
        for (let wait = 0; wait < 25; wait += 1) {
          await new Promise((resolve) => setTimeout(resolve, 20));
          const now = hypher.state.log.length;
          if (now === seen && wait >= 2) break;
          seen = now;
        }
        const states = readStates(world);
        const stateText = JSON.stringify(states);
        const state = stateText === lastState ? "unchanged" : states;
        lastState = stateText;
        steps.push({
          step: label,
          ...result,
          ...(result.stdout !== undefined ? { stdout: lines(result.stdout) } : {}),
          ...(result.stderr !== undefined ? { stderr: lines(result.stderr) } : {}),
          ...(result.text !== undefined ? { text: lines(result.text) } : {}),
          // A resume asks for the handoff and the latest checkpoint at the same moment, so arrival order
          // between two routes is not a fact. Order within one route is (a stable sort keeps it).
          requests: hypher.take().sort((a, b) => (a.url < b.url ? -1 : a.url > b.url ? 1 : 0)).map((entry) => ({
            method: entry.method,
            route: entry.url,
            authorization: entry.authorization ? "Bearer <key>" : null,
            userAgent: entry.userAgent,
            body: entry.body,
          })),
          state,
        });
        queueTrail.push({ step: label, queued: listOutbox(world.env).map((entry) => entry.item.body) });
      };
      await body({ world, hypher, record, cli: (argv, o) => cli(world, argv, o), hook: (agent, event, payload) => hook(world, agent, event, payload), bridge: (tool, args) => bridge(world, hypher, tool, args) });
      scenarios.push({ scenario: name, steps, queueTrail });
    }

    const resumeSteps = async ({ record, cli: run, hook: runHook, bridge: runBridge }) => {
      await record("hypher resume", () => run(["resume"]));
      await record("hypher resume --json", () => run(["resume", "--json"]));
      await record("SessionStart hook (claude-code)", () => runHook("claude-code", "SessionStart", { source: "startup" }));
      await record("bridge resume", () => runBridge("resume"));
    };

    // ---- resume: none, ready, rejected, unavailable, read-only, cut note
    await scenario("resume-none", {}, resumeSteps);

    await scenario("resume-ready", { setup: (world, hypher) => seedHead(hypher, proposalFor(world)) }, async (ctx) => {
      await resumeSteps(ctx);
      await ctx.record("bridge acknowledge", () => ctx.bridge("acknowledge"));
      await ctx.record("hypher ack", () => ctx.cli(["ack"]));
      writeFileSync(path.join(ctx.world.repo, "src", "cart.ts"), "export const total = (a: number, b: number) => Math.round((a + b) * 100) / 100;\n");
      await ctx.record("hypher resume after a hand edit", () => ctx.cli(["resume"]));
      await ctx.record("hypher resume --json after a hand edit", () => ctx.cli(["resume", "--json"]));
      await ctx.record("SessionStart hook (codex) after a hand edit", () => ctx.hook("codex", "SessionStart", { source: "resume" }));
      ctx.hypher.state.checkpoint = { capturedAt: PINNED_NOW - 4 * 60_000, source: "claude-code", event: "Stop", branch: "main", commit: ctx.world.git("rev-parse", "HEAD"), changedFiles: ["src/cart.ts"] };
      await ctx.record("hypher resume with a newer checkpoint", () => ctx.cli(["resume"]));
    });

    await scenario("resume-rejected", { setup: (world, hypher) => { seedHead(hypher, proposalFor(world)); hypher.state.mode.prepareRefused = "Destination repository does not match the linked project."; } }, async (ctx) => {
      await resumeSteps(ctx);
      ctx.hypher.state.mode = { prepareError: "project-not-found" };
      await ctx.record("hypher resume, tool error", () => ctx.cli(["resume"]));
      ctx.hypher.state.mode = { unauthorized: true };
      await ctx.record("hypher resume, key refused", () => ctx.cli(["resume"]));
      await ctx.record("bridge resume, key refused", () => ctx.bridge("resume"));
    });

    await scenario("resume-unavailable", { setup: (world, hypher) => { seedHead(hypher, proposalFor(world)); hypher.state.mode.down = true; } }, async (ctx) => {
      await resumeSteps(ctx);
      await ctx.record("Stop hook (claude-code)", () => ctx.hook("claude-code", "Stop", {}));
    });

    await scenario("resume-unreachable", {}, async (ctx) => {
      const env = { ...ctx.world.env, HYPHER_API_URL: "http://127.0.0.1:1" };
      await ctx.record("hypher resume, nothing listening", () => cli(ctx.world, ["resume"], { env }));
      await ctx.record("SessionStart hook, nothing listening", async () => {
        const sink = await cli(ctx.world, ["hook", "claude-code", "SessionStart"], { env, stdin: JSON.stringify({ hook_event_name: "SessionStart", cwd: ctx.world.repo, source: "startup" }) });
        return sink;
      });
    });

    await scenario("resume-read-only", { setup: (world, hypher) => seedHead(hypher, { ...proposalFor(world), schemaVersion: 2, ledger: { next: "d-9" } }) }, async (ctx) => {
      await resumeSteps(ctx);
      await ctx.record("hypher seal on a read-only handoff", () => ctx.cli(["seal", "--next", "Carry on"]));
      await ctx.record("bridge seal on a read-only handoff", () => ctx.bridge("seal", { nextAction: "Carry on" }));
    });

    await scenario("resume-cut", {
      setup: (world, hypher) => {
        const many = (word, count) => Array.from({ length: count }, (_, index) => `${word} ${index + 1}`);
        seedHead(hypher, proposalFor(world, {
          constraints: many("Constraint", 10),
          decisions: many("Decision", 10).map((text) => ({ decision: text, reason: `Because ${text}`, sourceRefs: ["codex session 1"] })),
          completed: many("Done", 9),
          unverified: many("Unverified", 9),
          blockers: many("Blocker", 9),
          sources: [{ ref: "codex session 1", kind: "agent_report" }],
          evidence: many("npm run check", 9).map((command, index) => ({ command, exitCode: index % 2, tree: "a".repeat(40), capturedBy: "agent", capturedAt: PINNED_NOW - 600_000 })),
        }));
      },
    }, async (ctx) => {
      await resumeSteps(ctx);
      await ctx.record("hypher seal over a note that was cut", () => ctx.cli(["seal", "--next", "Trim the lists"]));
    });

    // ---- other places a resume can end
    await scenario("resume-elsewhere", { world: { link: false } }, async (ctx) => {
      await ctx.record("hypher resume, not linked", () => ctx.cli(["resume"]));
      await ctx.record("SessionStart hook, not linked", () => ctx.hook("claude-code", "SessionStart", { source: "startup" }));
      await ctx.record("hypher seal, not linked", () => ctx.cli(["seal", "--next", "Anything"]));
    });
    await scenario("resume-not-connected", { world: { connect: false } }, async (ctx) => {
      await ctx.record("hypher resume, no key", () => ctx.cli(["resume"]));
      await ctx.record("hypher seal, no key, nothing resumed", () => ctx.cli(["seal", "--next", "Anything"]));
    });
    await scenario("resume-sandboxed", { world: { connect: false, extraEnv: { CODEX_SANDBOX: "seatbelt" } } }, async (ctx) => {
      await ctx.record("hypher resume in the Codex sandbox", () => ctx.cli(["resume"]));
    });
    // A seal after the key is gone: the computer is not connected, or the sandbox hides the key.
    await scenario("seal-not-connected", { setup: (world, hypher) => seedHead(hypher, proposalFor(world)) }, async (ctx) => {
      await ctx.record("hypher resume", () => ctx.cli(["resume"]));
      rmSync(path.join(ctx.world.home, ".hypher", "credentials"), { force: true });
      await ctx.record("hypher seal, the key is gone", () => ctx.cli(["seal", "--next", "Anything"]));
      await ctx.record("bridge seal, the key is gone", () => ctx.bridge("seal", { nextAction: "Anything" }));
      await ctx.record("hypher ack, the key is gone", () => ctx.cli(["ack"]));
      const sandboxed = { ...ctx.world.env, CODEX_SANDBOX: "seatbelt" };
      await ctx.record("hypher seal in the Codex sandbox", () => cli(ctx.world, ["seal", "--next", "Anything"], { env: sandboxed }));
      await ctx.record("hypher ack in the Codex sandbox", () => cli(ctx.world, ["ack"], { env: sandboxed }));
    });
    await scenario("resume-no-remote", { world: { remote: null } }, async (ctx) => {
      await ctx.record("hypher resume, no remote", () => ctx.cli(["resume"]));
      await ctx.record("hypher seal, no remote", () => ctx.cli(["seal", "--next", "Anything"]));
    });

    // ---- seal: first, replaces, evidence, stale, secret, an old server refusing evidence
    await scenario("seal-first", {}, async (ctx) => {
      await ctx.record("hypher seal without a resume", () => ctx.cli(["seal", "--next", "Anything"]));
      await ctx.record("hypher resume (nothing saved)", () => ctx.cli(["resume"]));
      await ctx.record("hypher seal without a goal", () => ctx.cli(["seal", "--next", "Fix rounding", "--decision", "Guest checkout only", "--why", "Accounts block the pilot"]));
      await ctx.record("hypher seal with no decision", () => ctx.cli(["seal", "--goal", "Ship guest checkout", "--next", "Fix rounding"]));
      writeFileSync(path.join(ctx.world.repo, "src", "cart.ts"), "export const total = (a: number, b: number) => a + b; // rounding next\n");
      await ctx.record("hypher seal, the first handoff", () => ctx.cli([
        "seal", "--goal", "Ship guest checkout", "--constraint", "No new payment provider in v1",
        "--decision", "Accounts required in v1", "--why", "Simpler fraud checks", "--unverified", "Totals rounding", "--next", "Decide on accounts",
      ]));
      await ctx.record("hypher seal, the same save again", () => ctx.cli([
        "seal", "--goal", "Ship guest checkout", "--constraint", "No new payment provider in v1",
        "--decision", "Accounts required in v1", "--why", "Simpler fraud checks", "--unverified", "Totals rounding", "--next", "Decide on accounts",
      ]));
    });

    await scenario("seal-replaces", { setup: (world, hypher) => seedHead(hypher, proposalFor(world, { decisions: [{ decision: "Accounts required in v1", reason: "Simpler fraud checks", sourceRefs: ["codex session 1"] }], sources: [{ ref: "codex session 1", kind: "agent_report" }] }), { revision: 1 }) }, async (ctx) => {
      await ctx.record("hypher resume", () => ctx.cli(["resume"]));
      await ctx.record("hypher seal --replaces a text that matches nothing", () => ctx.cli(["seal", "--decision", "Guest checkout only", "--why", "Accounts block the pilot", "--replaces", "payments", "--next", "Fix rounding"]));
      await ctx.record("hypher seal --replaces D9", () => ctx.cli(["seal", "--decision", "Guest checkout only", "--why", "Accounts block the pilot", "--replaces", "D9", "--next", "Fix rounding"]));
      await ctx.record("hypher seal --why without a decision", () => ctx.cli(["seal", "--why", "because", "--next", "Fix rounding"]));
      await ctx.record("hypher seal --decision without a why", () => ctx.cli(["seal", "--decision", "Guest checkout only", "--next", "Fix rounding"]));
      writeFileSync(path.join(ctx.world.repo, "src", "cart.ts"), "export const total = (a: number, b: number) => Math.round(a + b);\n");
      await ctx.record("hypher seal, a decision replaced, with lists", () => ctx.cli([
        "seal", "--decision", "Guest checkout only", "--why", "Accounts block the pilot", "--replaces", "D1",
        "--completed", "Cart totals", "--unverified", "Totals rounding", "--blocker", "Tax table missing", "--constraint", "Keep the CLI offline", "--next", "Fix rounding in src/cart.ts",
      ]));
      await ctx.record("hypher seal, a restated decision and a new next action", () => ctx.cli(["seal", "--decision", "Guest checkout only", "--why", "Accounts block the pilot", "--next", "Open the PR"]));
      await ctx.record("hypher seal, a new goal", () => ctx.cli(["seal", "--goal", "Polish the receipt", "--next", "Write the receipt copy"]));
      await ctx.record("hypher seal, JSON as an argument", () => ctx.cli(["seal", JSON.stringify({ nextAction: "Ship it", decisions: [{ decision: "Receipts are emailed", why: "Fewer support requests" }], unverified: ["Email copy"] })]));
      await ctx.record("hypher seal, JSON on stdin", () => ctx.cli(["seal", "--stdin"], { stdin: JSON.stringify({ next: "Review the copy", completed: ["Receipt email"] }) }));
      await ctx.record("hypher seal, a JSON array", () => ctx.cli(["seal", "[1]"]));
      await ctx.record("hypher seal, broken JSON", () => ctx.cli(["seal", "{nope"]));
      await ctx.record("hypher seal, no next action", () => ctx.cli(["seal", "--decision", "Receipts by email", "--why", "Fewer requests"]));
    });

    await scenario("seal-evidence", { setup: (world, hypher) => seedHead(hypher, proposalFor(world), { revision: 2 }) }, async (ctx) => {
      await ctx.record("hypher resume", () => ctx.cli(["resume"]));
      writeFileSync(path.join(ctx.world.repo, "src", "cart.ts"), "export const total = (a: number, b: number) => Math.round(a + b);\n");
      await ctx.record("hypher seal --evidence without an exit code", () => ctx.cli(["seal", "--next", "Fix rounding", "--evidence", "npm test"]));
      await ctx.record("hypher seal --evidence with a bad exit code", () => ctx.cli(["seal", "--next", "Fix rounding", "--evidence", "npm test=256"]));
      await ctx.record("hypher seal with two checks", () => ctx.cli(["seal", "--next", "Fix rounding", "--evidence", "npm test=0", "--evidence", "npm run lint=1"]));
      await ctx.record("hypher seal restating one check", () => ctx.cli(["seal", "--next", "Fix lint", "--evidence", "npm run lint=0"]));
      await ctx.record("bridge seal with checks", () => ctx.bridge("seal", { nextAction: "Ship", evidence: [{ command: "npm run build", exitCode: 0, output: "never read" }] }));
      await ctx.record("bridge seal with a check that is not a list", () => ctx.bridge("seal", { nextAction: "Ship", evidence: "npm test=0" }));
      await ctx.record("hypher seal, a new goal drops the checks", () => ctx.cli(["seal", "--goal", "Polish the receipt", "--next", "Write the copy"]));
    });

    await scenario("seal-stale", { setup: (world, hypher) => seedHead(hypher, proposalFor(world), { revision: 2 }) }, async (ctx) => {
      await ctx.record("hypher resume", () => ctx.cli(["resume"]));
      // Another agent saved while this session worked.
      seedHead(ctx.hypher, { ...proposalFor(ctx.world), nextAction: "Someone else moved on" }, { revision: 3, source: "claude-code" });
      await ctx.record("hypher seal on a stale base", () => ctx.cli(["seal", "--next", "Fix rounding"]));
      await ctx.record("bridge seal on a stale base", () => ctx.bridge("seal", { nextAction: "Fix rounding" }));
      await ctx.record("hypher resume again", () => ctx.cli(["resume"]));
      await ctx.record("hypher seal after reading again", () => ctx.cli(["seal", "--next", "Fix rounding"]));
    });

    await scenario("seal-secret", { setup: (world, hypher) => seedHead(hypher, proposalFor(world), { revision: 2 }) }, async (ctx) => {
      await ctx.record("hypher resume", () => ctx.cli(["resume"]));
      const awsKey = `AKIA${"ABCDEFGHIJKLMNOP"}`;
      await ctx.record("hypher seal with a key in the next action", () => ctx.cli(["seal", "--next", `Use ${awsKey} to deploy`]));
      await ctx.record("hypher seal with a key in a reason", () => ctx.cli(["seal", "--decision", "Deploy from CI", "--why", `Token ${awsKey}`, "--next", "Deploy"]));
      await ctx.record("bridge seal with a key in the goal", () => ctx.bridge("seal", { nextAction: "Deploy", goal: `Goal ${awsKey}` }));
    });

    for (const variant of ["error", "result"]) {
      await scenario(`seal-old-server-${variant}`, { setup: (world, hypher) => { seedHead(hypher, proposalFor(world), { revision: 2 }); hypher.state.mode.refuseEvidence = variant; } }, async (ctx) => {
        await ctx.record("hypher resume", () => ctx.cli(["resume"]));
        await ctx.record("hypher seal with a check the server refuses", () => ctx.cli(["seal", "--next", "Fix rounding", "--evidence", "npm test=0"]));
        await ctx.record("hypher seal without a check", () => ctx.cli(["seal", "--next", "Fix lint"]));
      });
    }

    await scenario("seal-refused-and-down", { setup: (world, hypher) => seedHead(hypher, proposalFor(world), { revision: 2 }) }, async (ctx) => {
      await ctx.record("hypher resume", () => ctx.cli(["resume"]));
      ctx.hypher.state.mode = { saveRefused: "Decision cannot disappear without sourced supersession: Guest checkout only" };
      await ctx.record("hypher seal, refused by the server", () => ctx.cli(["seal", "--next", "Fix rounding"]));
      ctx.hypher.state.mode = { saveError: "tool-call-failed" };
      await ctx.record("hypher seal, a tool error", () => ctx.cli(["seal", "--next", "Fix rounding"]));
      ctx.hypher.state.mode = { unauthorized: true };
      await ctx.record("hypher seal, key refused", () => ctx.cli(["seal", "--next", "Fix rounding"]));
      ctx.hypher.state.mode = { down: true };
      await ctx.record("hypher seal, Hypher down", () => ctx.cli(["seal", "--next", "Fix rounding"]));
      await ctx.record("bridge seal, Hypher down", () => ctx.bridge("seal", { nextAction: "Fix rounding" }));
      await ctx.record("hypher ack, Hypher down", () => ctx.cli(["ack"]));
      ctx.hypher.state.mode = { ackRefused: true };
      await ctx.record("hypher ack, refused", () => ctx.cli(["ack"]));
    });

    await scenario("seal-too-many", {
      setup: (world, hypher) => {
        const decisions = Array.from({ length: 8 }, (_, index) => ({ decision: `Decision ${index + 1}`, reason: `Because ${index + 1}`, sourceRefs: ["codex session 1"] }));
        seedHead(hypher, proposalFor(world, { decisions, sources: [{ ref: "codex session 1", kind: "agent_report" }] }), { revision: 4 });
      },
    }, async (ctx) => {
      await ctx.record("hypher resume", () => ctx.cli(["resume"]));
      await ctx.record("hypher seal, a ninth decision", () => ctx.cli(["seal", "--decision", "Decision 9", "--why", "Because 9", "--next", "Go on"]));
      await ctx.record("hypher seal, a ninth constraint after eight", () => ctx.cli(["seal", "--next", "Go on", ...Array.from({ length: 9 }, (_, index) => ["--constraint", `Rule ${index + 1}`]).flat()]));
      await ctx.record("hypher seal, a replaced decision", () => ctx.cli(["seal", "--decision", "Decision nine", "--why", "Because", "--replaces", "D3", "--next", "Go on"]));
    });

    await scenario("resume-verdicts", { setup: (world, hypher) => seedHead(hypher, proposalFor(world)) }, async (ctx) => {
      const head = ctx.hypher.state.head;
      ctx.hypher.state.head = { ...head, proposal: { ...head.proposal, repo: { ...head.proposal.repo, repository: "someone/else" } } };
      await ctx.record("hypher resume, the handoff is for another repository", () => ctx.cli(["resume"]));
      ctx.hypher.state.head = { ...head, proposal: { ...head.proposal, repo: { ...head.proposal.repo, commit: "f".repeat(40) } } };
      await ctx.record("hypher resume, the handoff commit is not in this clone", () => ctx.cli(["resume"]));
      ctx.hypher.state.head = head;
      writeFileSync(path.join(ctx.world.repo, "src", "cart.ts"), "export const total = (a: number, b: number) => a + b + 2;\n");
      ctx.world.git("add", "-A");
      ctx.world.git("commit", "-q", "-m", "round the total");
      await ctx.record("hypher resume, one commit since the handoff", () => ctx.cli(["resume"]));
      await ctx.record("hypher resume --json, one commit since the handoff", () => ctx.cli(["resume", "--json"]));
    });

    await scenario("hooks-stop", { setup: (world, hypher) => seedHead(hypher, proposalFor(world)) }, async (ctx) => {
      await ctx.record("SessionStart hook (codex)", () => ctx.hook("codex", "SessionStart", { source: "startup" }));
      writeFileSync(path.join(ctx.world.repo, "src", "cart.ts"), "export const total = (a: number, b: number) => a + b + 3;\n");
      await ctx.record("Stop hook (codex), tree changed, a handoff exists", () => ctx.hook("codex", "Stop", {}));
      await ctx.record("Stop hook (codex), asked once already", () => ctx.hook("codex", "Stop", {}));
      await ctx.record("Stop hook (claude-code), stop_hook_active", () => ctx.hook("claude-code", "Stop", { stop_hook_active: true }));
    });

    // ---- hooks: the Stop request and what SessionStart and Stop print
    await scenario("hooks", {}, async (ctx) => {
      await ctx.record("SessionStart hook (nothing saved)", () => ctx.hook("claude-code", "SessionStart", { source: "startup" }));
      await ctx.record("Stop hook, tree unchanged", () => ctx.hook("claude-code", "Stop", {}));
      writeFileSync(path.join(ctx.world.repo, "src", "cart.ts"), "export const total = (a: number, b: number) => a + b + 0;\n");
      await ctx.record("Stop hook, tree changed, first handoff", () => ctx.hook("claude-code", "Stop", {}));
      await ctx.record("Stop hook, asked once already", () => ctx.hook("claude-code", "Stop", {}));
      await ctx.record("Stop hook, stop_hook_active", () => ctx.hook("claude-code", "Stop", { stop_hook_active: true }));
      await ctx.record("PreCompact hook", () => ctx.hook("claude-code", "PreCompact", {}));
      await ctx.record("SessionEnd hook", () => ctx.hook("claude-code", "SessionEnd", {}));
      await ctx.record("hook for an agent without hooks", () => ctx.hook("cursor", "Stop", {}));
      seedHead(ctx.hypher, proposalFor(ctx.world), { revision: 2 });
      await ctx.record("SessionStart hook (a handoff)", () => ctx.hook("codex", "SessionStart", { source: "startup" }));
      await ctx.record("hook with a payload that is not JSON", async () => {
        // Without a cwd in the payload the hook uses the process's own directory.
        const before = process.cwd();
        process.chdir(ctx.world.repo);
        try {
          return await cli(ctx.world, ["hook", "claude-code", "SessionStart"], { stdin: "not json" });
        } finally {
          process.chdir(before);
        }
      });
    });

    const normalize = normalizer(roots, urls);
    return normalize({
      header: {
        what: "What the CLI sends and prints for a project whose decision ledger is off or shadow. Recorded on the unmodified tree; replayed by test/v1Parity.test.mjs.",
        cliVersion: CLI_VERSION,
        recordedAtCommit: gitHead(),
        pinned: { dateNow: PINNED_NOW, gitDate: GIT_DATE },
        excluded: ["--help", "the bridge tools/list schema"],
      },
      scenarios,
    });
  } finally {
    Date.now = realNow;
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await Promise.all(hyphers.map((hypher) => hypher.close()));
    for (const root of new Set(roots.filter((item) => item.includes("hypher-parity-")))) rmSync(root, { recursive: true, force: true });
  }
}

function realpathVariants(root) {
  const variants = [];
  try {
    variants.push(execFileSync("realpath", [root], { encoding: "utf8" }).trim());
  } catch {
    // Not available: the path as made is enough.
  }
  return variants;
}

function gitHead() {
  try {
    return execFileSync("git", ["rev-parse", "--short=7", "HEAD"], { cwd: path.dirname(fileURLToPath(import.meta.url)), encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "unknown";
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const at = process.argv.indexOf("--write");
  const recorded = await recordV1Parity();
  const text = `${JSON.stringify(recorded, null, 1)}\n`;
  if (at > 0 && process.argv[at + 1]) {
    writeFileSync(path.resolve(process.argv[at + 1]), text);
    console.log(`Wrote ${process.argv[at + 1]} (${recorded.scenarios.length} scenarios, ${recorded.scenarios.reduce((sum, item) => sum + item.steps.length, 0)} steps) at ${recorded.header.recordedAtCommit}, CLI ${recorded.header.cliVersion}`);
  } else {
    process.stdout.write(text);
  }
}
