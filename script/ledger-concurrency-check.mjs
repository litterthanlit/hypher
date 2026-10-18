#!/usr/bin/env node
// M2 design, section F row 14: two simultaneous HTTP calls on one project lose no op.
//
// The unit tests run whole calls in every order, because one call is one Convex transaction. This is the
// check that needs a real deployment: it fires two `record_ops` calls at the same moment and then reads
// the ledger to confirm that both ops landed. It is for the owner, on a Convex dev deployment or on
// `litterthanlit/hypher-demo`; never run it from a cloud agent, and never against a real server by hand
// from a test.
//
// It reads first and refuses to go on unless the project's ledger mode is `on`. By default it is a dry
// run that only reads (one GET) and prints the two calls it would send. `--execute` fires them. Each call
// adds one open task (`task.upsert`) to the workstream of your branch; when both have been read back,
// a third call drops the two tasks again (`--keep` leaves them). The key is read from an environment
// variable and is never printed.
//
//   HYPHER_API_KEY=hyp_… node script/ledger-concurrency-check.mjs --repo owner/repo            # dry run
//   HYPHER_API_KEY=hyp_… node script/ledger-concurrency-check.mjs --repo owner/repo --execute
//
// Exit 0: the dry run could read a ledger that is on, or both ops landed. 1: an op was lost or a call
// failed. 2: it refused to run (mode not on, no key, bad arguments, no answer from the server).
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { pathToFileURL } from "node:url";

export const USAGE = `Usage: HYPHER_API_KEY=hyp_… node script/ledger-concurrency-check.mjs --repo owner/repo [options]

  --repo owner/repo     The GitHub repository linked to the project (required).
  --base-url URL        Where Hypher runs. Default https://www.hypher.app. For a dev deployment, its site URL.
  --branch NAME         The branch the two tasks go on. Default: this checkout's branch.
  --commit SHA          The commit recorded with the calls. Default: this checkout's HEAD.
  --key-env NAME        The environment variable that holds the API key. Default HYPHER_API_KEY.
  --execute             Fire the two calls. Without it nothing is written: it only reads.
  --keep                Leave the two tasks in the ledger instead of dropping them afterwards.
  --help                This text.
`;

function parseArgs(argv) {
  const out = { baseUrl: "https://www.hypher.app", keyEnv: "HYPHER_API_KEY", execute: false, keep: false, help: false };
  for (let at = 0; at < argv.length; at += 1) {
    const arg = argv[at];
    const value = () => {
      const next = argv[at + 1];
      if (next === undefined || next.startsWith("--")) throw new Error(`${arg} needs a value`);
      at += 1;
      return next;
    };
    switch (arg) {
      case "--repo": out.repo = value(); break;
      case "--base-url": out.baseUrl = value(); break;
      case "--branch": out.branch = value(); break;
      case "--commit": out.commit = value(); break;
      case "--key-env": out.keyEnv = value(); break;
      case "--execute": out.execute = true; break;
      case "--keep": out.keep = true; break;
      case "--help": case "-h": out.help = true; break;
      default: throw new Error(`Unknown argument ${arg}`);
    }
  }
  return out;
}

function gitOut(args) {
  return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
}

/** What the checkout says about itself, unless the caller named it. */
function localRepoState(args) {
  const branch = args.branch ?? gitOut(["rev-parse", "--abbrev-ref", "HEAD"]);
  const commit = args.commit ?? gitOut(["rev-parse", "HEAD"]);
  let dirty = false;
  try {
    dirty = args.commit ? false : gitOut(["status", "--porcelain"]).length > 0;
  } catch {
    dirty = false;
  }
  return { branch, commit, dirty };
}

/** The line to print for any failure: the message, with the key scrubbed in case a server or a library echoed it. */
function scrub(text, key) {
  return key ? String(text).split(key).join("hyp_…") : String(text);
}

/**
 * @param {string[]} argv
 * @param {{ env?: Record<string, string | undefined>, stdout?: { write(text: string): unknown }, stderr?: { write(text: string): unknown }, fetchImpl?: typeof fetch, repoState?: (args: any) => { branch: string, commit: string, dirty: boolean } }} [io]
 */
export async function main(argv, io = {}) {
  const env = io.env ?? process.env;
  const stdout = io.stdout ?? process.stdout;
  const stderr = io.stderr ?? process.stderr;
  const fetchImpl = io.fetchImpl ?? fetch;
  const say = (text = "") => stdout.write(`${text}\n`);
  const fail = (text) => stderr.write(`${text}\n`);

  let args;
  try {
    args = parseArgs(argv);
  } catch (error) {
    fail(`${error.message}\n\n${USAGE}`);
    return 2;
  }
  if (args.help) {
    say(USAGE);
    return 0;
  }
  const key = env[args.keyEnv];
  if (!key) {
    fail(`Set ${args.keyEnv} to a Hypher API key (hyp_…). It is read from the environment and never printed.`);
    return 2;
  }
  if (!/^hyp_[A-Za-z0-9]+$/.test(key)) {
    fail(`${args.keyEnv} does not look like a Hypher API key (it should start with hyp_).`);
    return 2;
  }
  if (!args.repo || !/^[\w.-]+\/[\w.-]+$/.test(args.repo)) {
    fail(`--repo owner/repo is required.\n\n${USAGE}`);
    return 2;
  }
  let base;
  try {
    base = new URL(args.baseUrl);
  } catch {
    fail(`--base-url is not a URL: ${args.baseUrl}`);
    return 2;
  }
  let local;
  try {
    local = (io.repoState ?? localRepoState)(args);
  } catch {
    fail("Could not read this checkout's branch and commit with git. Pass --branch and --commit.");
    return 2;
  }
  const repo = { repository: args.repo, branch: local.branch, commit: local.commit, dirty: local.dirty };
  const headers = { authorization: `Bearer ${key}`, "user-agent": "hypher-ledger-check/1", accept: "application/json" };

  const send = async (method, route, body) => {
    const response = await fetchImpl(new URL(route, base), {
      method,
      headers: body === undefined ? headers : { ...headers, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    });
    let json = null;
    try {
      json = await response.json();
    } catch {
      json = null;
    }
    return { status: response.status, json };
  };
  const readLedger = async () => {
    const query = new URLSearchParams({ repository: args.repo, branch: local.branch, section: "workstreams", limit: "25" });
    return await send("GET", `/api/cli/ledger?${query}`);
  };

  // 1. Read, and refuse unless the ledger is on.
  let read;
  try {
    read = await readLedger();
  } catch (error) {
    fail(`Could not reach ${base.origin}: ${scrub(error instanceof Error ? error.message : error, key)}`);
    return 2;
  }
  if (!read.json || read.json.ok !== true) {
    fail(`Could not read the ledger (HTTP ${read.status}): ${scrub(read.json?.error ?? "no answer", key)}`);
    return 2;
  }
  if (read.json.ledgerOn !== true) {
    fail(`Refusing to run: this project's decision ledger is not on (mode ${read.json.mode ?? "unknown"}). The check only means something in mode on, and record_ops is refused otherwise. Nothing was written.`);
    return 2;
  }
  const project = read.json.matchedProjectName ?? "the project";
  const revision = read.json.revision;
  const nonce = randomBytes(4).toString("hex");
  const text = (side) => `Concurrency check ${nonce} ${side}`;
  const call = (side) => ({
    source: "ledger-concurrency-check",
    recordOps: { baseRevision: revision, repo, ops: [{ type: "task.upsert", text: text(side), status: "open" }] },
  });

  say(`Ledger of ${project} is on, at revision ${revision}; branch ${local.branch}.`);
  if (!args.execute) {
    say("");
    say("Dry run. It read the ledger and wrote nothing. With --execute it would send these two calls at the same moment to");
    say(`POST ${new URL("/api/agent/events", base).href}`);
    say(JSON.stringify([call("A"), call("B")], null, 2));
    say("");
    say(`Then it would read the ledger and check that both tasks ("${text("A")}", "${text("B")}") are on branch ${local.branch}, and drop them again${args.keep ? " (not with --keep)" : ""}.`);
    return 0;
  }

  // 2. Fire both at once.
  say(`Firing two record_ops calls at the same moment, both based on revision ${revision}…`);
  const settled = await Promise.allSettled([call("A"), call("B")].map((body) => send("POST", "/api/agent/events", body)));
  const answers = settled.map((item) => (item.status === "fulfilled" ? item.value : { status: 0, json: { ok: false, error: scrub(item.reason?.message ?? item.reason, key) } }));
  let failed = false;
  answers.forEach((answer, at) => {
    const side = at === 0 ? "A" : "B";
    if (answer.json?.ok === true && answer.json.results?.[0]?.status === "applied") {
      say(`  call ${side}: revision ${answer.json.revision}, task ${answer.json.results[0].id}`);
    } else {
      failed = true;
      say(`  call ${side}: FAILED (HTTP ${answer.status}) ${scrub(answer.json?.error ?? JSON.stringify(answer.json?.results ?? answer.json), key)}`);
    }
  });

  // 3. Read the ledger back and see that both are there.
  let after;
  try {
    after = await readLedger();
  } catch (error) {
    fail(`Could not read the ledger back: ${scrub(error instanceof Error ? error.message : error, key)}`);
    return 1;
  }
  const ws = after.json?.workstreams?.list?.find((item) => item.branch === local.branch);
  const tasks = ws?.tasks ?? [];
  const found = ["A", "B"].map((side) => tasks.find((task) => task.text === text(side)));
  ["A", "B"].forEach((side, at) => {
    if (found[at]) say(`  read back: ${found[at].id} "${text(side)}" (${found[at].status})`);
    else {
      failed = true;
      say(`  read back: "${text(side)}" is NOT in the ledger`);
    }
  });
  const revisions = answers.map((answer) => answer.json?.revision).filter((value) => typeof value === "number").sort((a, b) => a - b);
  if (revisions.length === 2 && (revisions[0] === revisions[1] || revisions[0] <= revision)) {
    failed = true;
    say(`  revisions ${revisions.join(" and ")} are not two new, different revisions after ${revision}`);
  }

  // 4. Put it back the way it was.
  if (!args.keep && found.every(Boolean)) {
    const cleanup = await send("POST", "/api/agent/events", {
      source: "ledger-concurrency-check",
      recordOps: { baseRevision: after.json.revision, repo, ops: found.map((task) => ({ type: "task.drop", id: task.id })) },
    }).catch((error) => ({ status: 0, json: { ok: false, error: scrub(error.message, key) } }));
    say(cleanup.json?.ok === true ? `  dropped the two tasks again (revision ${cleanup.json.revision})` : `  could not drop the two tasks: ${scrub(cleanup.json?.error ?? "no answer", key)}; drop ${found.map((task) => task.id).join(" and ")} by hand`);
  } else if (!args.keep) {
    say("  left whatever landed in place; drop it by hand");
  }

  say("");
  say(failed ? "FAIL: an op was lost or a call failed." : `PASS: both ops landed, as revisions ${revisions.join(" and ")}. No op was lost.`);
  return failed ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
