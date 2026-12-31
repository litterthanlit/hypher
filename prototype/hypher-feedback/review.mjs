// Private contributor tool. Only --linked queries the ledger. The CLI logs requests.
import { pathToFileURL } from "node:url";
import { findSecret } from "../../packages/hypher-cli/src/secrets.mjs";
import { LEDGER_MAX_TEXT } from "../../packages/hypher-cli/vendor/ledgerOps.mjs";

const repository = "litterthanlit/hypher";
const sha = /^[a-f0-9]{40}$/;
const toolName = /^[a-z][a-z0-9-]{0,31}$/;
const safe = value => typeof value === "string" && value.length > 0 &&
  !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value) && !findSecret(value);

// Offset pagination can silently miss a branch if another agent saves mid-read.
export async function readWorkstreams(client) {
  const rows = new Map();
  let first, cursor;
  do {
    const { structured: data } = await client.tool("read_ledger", {
      repository, section: "workstreams", limit: 25, ...(cursor && { cursor }),
    });
    const page = data?.workstreams;
    first ??= data;
    if (data?.ok !== true || data.ledgerOn !== true || !Number.isInteger(data.revision) ||
        !data.matchedProjectId || data.matchedProjectId !== first.matchedProjectId ||
        data.revision !== first.revision || !Array.isArray(page?.list) ||
        page.total !== first.workstreams.total || page.returned !== page.list.length) {
      throw new Error("Incomplete ledger");
    }
    for (const row of page.list) {
      if (!safe(row.branch) || rows.has(row.branch) || !Array.isArray(row.tasks)) throw new Error("Invalid branch");
      rows.set(row.branch, row);
    }
    cursor = page.next;
    if (cursor === null ? rows.size !== page.total :
        !page.returned || rows.size >= page.total || cursor !== "o:" + rows.size) {
      throw new Error("Incomplete page");
    }
  } while (cursor);
  return [...rows.values()];
}

function parse(text, head) {
  if (!safe(text) || text.length > LEDGER_MAX_TEXT) return;
  const [label, agent, use, commit, ...parts] = text.split("|").map(part => part.trim());
  if (label !== "Hypher check" || !toolName.test(agent) ||
      !["ack", "read", "shared", "blocked", "missed"].includes(use) ||
      commit !== head || !sha.test(commit) || !parts.length) return;
  if (parts.length === 1 && parts[0] === "none") return { agent, use, none: true };
  const report = { agent, use };
  for (const part of parts) {
    const match = /^(helped|missing|friction) (.+)$/.exec(part);
    if (!match || report[match[1]]) return;
    report[match[1]] = match[2];
  }
  return report;
}

function target(value) {
  const at = value.lastIndexOf("=");
  const branch = value.slice(0, at);
  const [head, roster, ...extra] = value.slice(at + 1).split(":");
  const agents = roster?.split(",") ?? [];
  if (at < 1 || !safe(branch) || !sha.test(head) || extra.length ||
      agents.some(agent => !toolName.test(agent)) || new Set(agents).size !== agents.length) {
    throw new Error("Expected branch=fullSHA[:agent,...]");
  }
  return [branch, { head, agents }];
}

export function summarize(rows, targets = []) {
  const notes = new Map(rows.map(row => [row.branch, row]));
  const scope = targets.length ? new Map(targets.map(target)) :
    new Map(rows.map(row => [row.branch, { head: row.repo?.commit, agents: [] }]));
  if (targets.length && scope.size !== targets.length) throw new Error("Duplicate branch");
  const observations = { helped: 0, missing: 0, friction: 0, none: 0 };
  const reports = [], gaps = [];
  for (const [branch, { head, agents }] of scope) {
    const row = notes.get(branch);
    const gap = reason => gaps.push({ branch, reason });
    if (!row) { gap("no note"); continue; }
    const repo = row.repo?.repository;
    if (typeof repo !== "string" || repo.toLowerCase() !== repository) {
      gap("unconfirmed repository");
      continue;
    }
    if (!sha.test(head) || row.repo?.branch !== branch || row.repo.commit !== head) {
      gap("different head");
      continue;
    }
    if (row.repo.dirty !== false) gap("dirty at save");
    const texts = new Set(row.tasks.filter(t => t.status === "done").map(t => t.text));
    const found = [...texts].map(text => parse(text, head))
      .filter(report => report && (!agents.length || agents.includes(report.agent)));
    if (!found.length) gap("no report");
    else if (!found.some(r => r.use === "ack" || r.use === "read")) gap("no direct read reported");
    for (const agent of agents) {
      const entries = found.filter(r => r.agent === agent);
      if (!entries.length) gaps.push({ branch, agent, reason: "no report" });
      for (const entry of entries) {
        if (["blocked", "missed"].includes(entry.use)) gaps.push({ branch, agent, reason: entry.use });
      }
    }
    for (const report of found) {
      reports.push({ branch, ...report });
      for (const kind of Object.keys(observations)) if (report[kind]) observations[kind]++;
    }
  }
  return { branches: scope.size, observations, reports, gaps };
}

async function main([mode, ...targets]) {
  if (mode !== "--linked") {
    console.log("For a private review in a trusted checkout, use node prototype/hypher-feedback/review.mjs --linked [branch=fullSHA[:agent,...] ...]");
    return;
  }
  if (process.env.CI || process.env.GITHUB_ACTIONS) return;
  targets.forEach(target);
  const { createClient } = await import("../../packages/hypher-cli/src/api.mjs");
  const client = createClient();
  if (!client.apiKey) throw new Error("Unavailable");
  const result = summarize(await readWorkstreams(client), targets);
  console.log(JSON.stringify({ scope: targets.length ? "requested heads" : "latest saved heads only",
    basis: "agent reports, unverified", ...result }, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch(() => {
    console.error("Hypher feedback unavailable. Check the requested heads, project link and ledger snapshot. Coverage is unknown.");
    process.exitCode = 1;
  });
}
