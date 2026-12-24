#!/usr/bin/env node
/**
 * `npm run preflight`: run what the `checks` job in .github/workflows/ci.yml runs.
 *
 * The workflow is the only list of checks. This file reads its steps and never
 * names one, so the two cannot drift. Anything in the workflow it does not
 * understand is an error, because skipping it would report a pass CI may not give.
 *
 *   --list       print the steps and stop
 *   --install    also run the workflow's install step (it replaces node_modules)
 *   --jobs N     run N steps at once (default 1, the order CI uses)
 *   --base REF   compare protected files with REF (default origin/main)
 */
import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const WORKFLOW = ".github/workflows/ci.yml";
const JOB = "checks";
const AFTER_INSTALL = "${{ !cancelled() && steps.install.outcome == 'success' }}";
const SETUP_ACTIONS = /^actions\/(checkout|setup-node)@/;

/** Split YAML lines into `key: value` entries at one indent, each with its nested lines. */
function entries(lines, indent, where) {
  const found = [];
  for (const line of lines) {
    if (!line.trim() || (/^\s*#/.test(line) && line.search(/\S/) <= indent)) continue;
    const depth = line.search(/\S/);
    if (depth > indent && found.length) {
      found.at(-1).body.push(line);
      continue;
    }
    const match = depth === indent && line.trim().match(/^([\w-]+):(?:\s+(.*))?$/);
    if (!match) throw new Error(`${where}: cannot read "${line.trim()}"`);
    found.push({ key: match[1], value: match[2] ?? "", body: [] });
  }
  return found;
}

function only(list, allowed, where) {
  for (const { key } of list) if (!allowed.includes(key)) throw new Error(`${where}: "${key}" is not supported`);
  return Object.fromEntries(list.map((entry) => [entry.key, entry]));
}

function command({ value, body }, where) {
  if (value === "|") return body.map((line) => line.slice(10)).join("\n");
  if (!value || body.length || /^[|>&*!'"[{]/.test(value) || /\s#/.test(value)) throw new Error(`${where}: write run as one plain line or a "|" block`);
  return value;
}

function readSteps({ body }, where) {
  const groups = [];
  for (const line of body) {
    if (/^ {6}- /.test(line)) groups.push([line.replace("- ", "  ")]);
    else if (/^\s*#/.test(line) && line.search(/\S/) <= 8) continue;
    else if (groups.length) groups.at(-1).push(line);
    else throw new Error(`${where}: cannot read "${line.trim()}"`);
  }
  return groups.map((lines, index) => {
    const at = `${where}, step ${index + 1}`;
    const list = entries(lines, 8, at);
    if (list.some((entry) => entry.key === "uses")) {
      const step = only(list, ["uses", "with"], at);
      if (!SETUP_ACTIONS.test(step.uses.value)) throw new Error(`${at}: the action ${step.uses.value} cannot run here`);
      return null;
    }
    const step = only(list, ["name", "id", "if", "run"], at);
    if (!step.run) throw new Error(`${at}: no run command`);
    return {
      name: step.name?.value ?? `step ${index + 1}`,
      id: step.id?.value ?? "",
      condition: step.if?.value ?? "",
      run: command(step.run, at),
    };
  }).filter(Boolean);
}

/** @returns {{ install: object, checks: object[], elsewhere: Array<{ job: string, commands: string[] }> }} */
export function readWorkflow(text) {
  const top = only(entries(text.split("\n"), 0, WORKFLOW), ["name", "on", "permissions", "concurrency", "jobs"], WORKFLOW);
  const jobs = entries(top.jobs?.body ?? [], 2, WORKFLOW);
  const steps = new Map();
  for (const job of jobs) {
    const where = `${WORKFLOW}, job ${job.key}`;
    const allowed = ["name", "runs-on", "timeout-minutes", "defaults", "steps", ...(job.key === JOB ? [] : ["strategy"])];
    const fields = only(entries(job.body, 4, where), allowed, where);
    if (fields.defaults?.body.map((line) => line.trim()).join(" ") !== "run: shell: bash") throw new Error(`${where}: expected only bash as the default shell`);
    if (!fields.steps) throw new Error(`${where}: no steps`);
    steps.set(job.key, readSteps(fields.steps, where));
  }
  const [install, ...checks] = steps.get(JOB) ?? [];
  if (install?.id !== "install" || !checks.length) throw new Error(`${WORKFLOW}: the ${JOB} job must install first, then run checks`);
  for (const step of checks) {
    if (step.condition !== AFTER_INSTALL) throw new Error(`${WORKFLOW}, "${step.name}": unsupported condition ${step.condition || "(none)"}`);
  }
  steps.delete(JOB);
  const known = new Set([install, ...checks].map((step) => step.run));
  const elsewhere = [...steps].map(([job, list]) => {
    const extra = list.find((step) => !known.has(step.run));
    if (extra) throw new Error(`${WORKFLOW}, job ${job}: "${extra.name}" is not in the ${JOB} job, so preflight would miss it`);
    return { job, commands: list.filter((step) => step.run !== install.run).map((step) => step.run) };
  });
  return { install, checks, elsewhere };
}

/** Why node_modules does not match package-lock.json, or null when it does. */
export function installProblem(root) {
  const read = (file) => JSON.parse(readFileSync(path.join(root, file), "utf8")).packages;
  let installed;
  try {
    installed = read("node_modules/.package-lock.json");
  } catch {
    return "dependencies are not installed";
  }
  for (const [name, wanted] of Object.entries(read("package-lock.json"))) {
    if (!name.includes("node_modules/") || wanted.link) continue;
    const found = installed[name];
    if (found ? found.version !== wanted.version : !(wanted.optional || wanted.devOptional || wanted.peer)) {
      return `${name} is ${found?.version ?? "missing"}, package-lock.json has ${wanted.version}`;
    }
  }
  return null;
}

/**
 * Ask npm whether the lockfile still matches every package.json, as CI's install step does.
 * It runs on copies because npm 10.0.0 and older delete node_modules even with --dry-run.
 */
function lockProblem(root, install) {
  if (!/^npm ci( --[\w-]+)*$/.test(install)) throw new Error(`${WORKFLOW}: the install step must be one plain "npm ci" command`);
  const listed = spawnSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", ":(glob)**/package.json", "package-lock.json", ".npmrc"], { cwd: root, encoding: "utf8" });
  if (listed.status !== 0) throw new Error(`git ls-files failed: ${listed.stderr}`);
  const dir = mkdtempSync(path.join(os.tmpdir(), "hypher-lockfile-"));
  try {
    for (const file of listed.stdout.split("\0").filter((name) => name && existsSync(path.join(root, name)))) {
      mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
      cpSync(path.join(root, file), path.join(dir, file));
    }
    // Explicit, because `npm --prefix` and `npm run -s` pass their settings down through the environment.
    const npm = spawnSync("bash", ["-c", `${install} --dry-run --loglevel error --prefix "$PWD"`], { cwd: dir, encoding: "utf8" });
    if (npm.status === 0) return null;
    const differences = new Set(npm.stderr.match(/\b(?:Missing|Invalid): .+/g));
    if (differences.size) return `package.json and package-lock.json disagree. ${[...differences].join("; ")}. Run: npm install`;
    return `npm could not check package-lock.json:\n${npm.error?.message ?? npm.stderr.trimEnd()}`;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** The check files VERIFY.md rule 5 lists. An entry ending in "/" is a directory. */
export function protectedPaths(verify) {
  const rule = verify.match(/^5\. [\s\S]*?(?=^6\. )/m)?.[0] ?? "";
  return rule.split("\n").filter((line) => /^\s+- /.test(line)).flatMap((line) => [...line.matchAll(/`([^`\s=]+[./][^`\s=]*)`/g)].map((m) => m[1]));
}

function protectedChanges(root, base) {
  const git = spawnSync("git", ["diff", "--name-only", "--merge-base", base], { cwd: root, encoding: "utf8" });
  if (git.status !== 0) return null;
  const listed = protectedPaths(readFileSync(path.join(root, "VERIFY.md"), "utf8"));
  return git.stdout.split("\n").filter((file) => listed.some((entry) => (entry.endsWith("/") ? file.startsWith(entry) : file === entry)));
}

function runStep(step, root, logs) {
  return new Promise((resolve) => {
    const started = Date.now();
    // CI does not set UPDATE_GOLDEN, which would rewrite the fixtures these checks compare with.
    const { UPDATE_GOLDEN, ...env } = process.env;
    // The flags GitHub uses for `shell: bash`.
    const child = spawn("bash", ["--noprofile", "--norc", "-eo", "pipefail", "-c", step.run], {
      cwd: root,
      env: { ...env, CI: "true" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    for (const stream of [child.stdout, child.stderr]) stream.setEncoding("utf8").on("data", (text) => { output += text; });
    child.on("error", (error) => { output += error.message; });
    // A crashed step can leave a server behind that keeps its output open, and "close" would never come.
    child.on("exit", () => setTimeout(() => {
      if (child.stdout.destroyed && child.stderr.destroyed) return;
      output += "\npreflight: this step left a process running\n";
      child.stdout.destroy();
      child.stderr.destroy();
    }, 2_000).unref());
    child.on("close", (code) => {
      const log = path.join(logs, `${step.name.replace(/\W+/g, "-").toLowerCase()}.log`);
      writeFileSync(log, output);
      const ok = code === 0;
      console.log(`${ok ? "ok  " : "FAIL"} ${step.name} (${((Date.now() - started) / 1000).toFixed(1)}s)`);
      if (!ok) console.log(`${output.trimEnd().split("\n").slice(-60).join("\n")}\n     command: ${step.run.replaceAll("\n", " && ")}\n     full log: ${log}`);
      resolve(ok);
    });
  });
}

function parseArgs(argv) {
  const options = { list: false, install: false, jobs: 1, base: "origin/main", root: path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..") };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (flag === "--list" || flag === "--install") options[flag.slice(2)] = true;
    else if (["--jobs", "--base", "--root"].includes(flag) && argv[i + 1]) options[flag.slice(2)] = argv[(i += 1)];
    else throw new Error(`unknown option ${flag}`);
  }
  options.jobs = Number(options.jobs);
  if (!Number.isInteger(options.jobs) || options.jobs < 1) throw new Error("--jobs needs a whole number above 0");
  return options;
}

async function main() {
  const { root, ...options } = parseArgs(process.argv.slice(2));
  const { install, checks, elsewhere } = readWorkflow(readFileSync(path.join(root, WORKFLOW), "utf8"));
  if (options.list) {
    for (const step of checks) console.log(`${step.name}\n    ${step.run.replaceAll("\n", "\n    ")}`);
    return 0;
  }
  const logs = mkdtempSync(path.join(os.tmpdir(), "hypher-preflight-"));
  if (options.install && !(await runStep(install, root, logs))) return 1;
  const stale = lockProblem(root, install.run);
  if (stale) throw new Error(stale);
  const problem = installProblem(root);
  if (problem) throw new Error(`${problem}. Run: ${install.run}`);

  const failed = [];
  const queue = [...checks];
  await Promise.all(Array.from({ length: options.jobs }, async () => {
    for (let step = queue.shift(); step; step = queue.shift()) if (!(await runStep(step, root, logs))) failed.push(step.name);
  }));

  console.log(`\n${checks.length - failed.length} of ${checks.length} steps passed on Node ${process.versions.node}. Logs: ${logs}`);
  for (const { job, commands } of elsewhere) console.log(`Not run here: the ${job} job repeats ${commands.join(", ")} on other Node versions.`);
  const touched = protectedChanges(root, options.base);
  if (touched === null) console.log(`Could not compare protected check files with ${options.base}.`);
  else if (touched.length) console.log(`Protected check files changed since ${options.base}. Say so at the top of the pull request (VERIFY.md, rule 5):\n  ${touched.join("\n  ")}`);
  if (failed.length) console.log(`FAILED: ${failed.join(", ")}`);
  return failed.length ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then((code) => { process.exitCode = code; }, (error) => {
    console.error(`preflight: ${error.message}`);
    process.exitCode = 2;
  });
}
