/**
 * Stub of the Hypher HTTP API for the rehearsal. It reuses the validators and
 * the note renderer in hypher-web/shared, so the contract cannot drift from
 * the server. What it fakes: Convex storage (one JSON file), Clerk sign-in
 * (one user, "u1"), the browser approval (POST /__stub/approve), and
 * rate limits (in-memory counters). It logs every request it receives, raw,
 * so the privacy check can search for canaries.
 */
import { createServer } from "node:http";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { parseArgs } from "node:util";
import { normalizeGitHubRepo } from "../../hypher-web/shared/githubRepo.ts";
import {
  commitStructuredHandoff,
  parseHandoffProposal,
  planHandoffDelivery,
  readHandoffCommand,
  validateDecisionTransition,
} from "../../hypher-web/shared/structuredHandoff.ts";

const { values } = parseArgs({ options: { port: { type: "string" }, state: { type: "string" }, log: { type: "string" } } });
const STATE_FILE = values.state;
const LOG_FILE = values.log;
const USER = "u1";

function sha256(text) {
  return createHash("sha256").update(text).digest("hex");
}

function freshState() {
  return {
    projects: [
      { id: "p_checkout", userId: USER, name: "Checkout", githubRepo: "acme/checkout" },
      { id: "p_other", userId: USER, name: "Side project", githubRepo: null },
    ],
    keys: [],
    grants: [],
    handoffs: [],
    receipts: [],
    checkpoints: [],
  };
}

let state;
try {
  state = JSON.parse(readFileSync(STATE_FILE, "utf8"));
} catch {
  state = freshState();
}
function save() {
  writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
}

function send(res, status, body, headers = {}) {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store", ...headers });
  res.end(JSON.stringify(body));
}

function keyFor(req) {
  const match = String(req.headers.authorization ?? "").match(/^Bearer\s+(.+)$/i);
  if (!match) return null;
  const hash = sha256(match[1].trim());
  return state.keys.find((key) => key.hash === hash && !key.revokedAt) ?? null;
}

function projectForRepo(repository) {
  const wanted = normalizeGitHubRepo(repository)?.toLowerCase();
  if (!wanted) return null;
  return state.projects.find((project) => project.githubRepo && normalizeGitHubRepo(project.githubRepo)?.toLowerCase() === wanted) ?? null;
}

function toolResult(structuredContent, text) {
  return { structuredContent, content: [{ type: "text", text }] };
}

const TOOLS = {
  list_projects() {
    const projects = state.projects.map(({ id, name, githubRepo }) => ({ id, name, githubRepo }));
    return toolResult({ projects }, projects.map((project) => project.name).join("\n"));
  },
  resolve_project_for_repo(args) {
    const project = projectForRepo(args.repo);
    if (!project) return toolResult({ matched: false, repo: args.repo, projectId: null }, `No Hypher project is linked to ${args.repo}.`);
    return toolResult({ matched: true, repo: args.repo, projectId: project.id, projectName: project.name }, `Resolved ${args.repo} to ${project.name}.`);
  },
};

async function mcp(req, res, body) {
  const key = keyFor(req);
  if (!key) return send(res, 401, { jsonrpc: "2.0", id: body?.id ?? null, error: { code: -32001, message: "unauth" } },
    { "www-authenticate": 'Bearer resource_metadata="stub"' });
  if (body.method === "initialize") {
    return send(res, 200, { jsonrpc: "2.0", id: body.id, result: { protocolVersion: "2024-11-05", serverInfo: { name: "hypher", version: "stub" }, capabilities: { tools: {} } } });
  }
  if (body.method === "tools/list") {
    return send(res, 200, { jsonrpc: "2.0", id: body.id, result: { tools: Object.keys(TOOLS).map((name) => ({ name })) } });
  }
  if (body.method !== "tools/call") return send(res, 200, { jsonrpc: "2.0", id: body.id, error: { code: -32601, message: "Method not found" } });
  const tool = TOOLS[body.params?.name];
  if (!tool) return send(res, 200, { jsonrpc: "2.0", id: body.id, error: { code: -32000, message: "unknown-tool" } });
  try {
    const result = await tool(body.params.arguments ?? {}, key);
    save();
    return send(res, 200, { jsonrpc: "2.0", id: body.id, result });
  } catch (error) {
    return send(res, 200, { jsonrpc: "2.0", id: body.id, error: { code: -32000, message: error instanceof Error ? error.message : String(error) } });
  }
}

// Referenced by later stages; kept here so the stub imports what the server uses.
void commitStructuredHandoff; void parseHandoffProposal; void planHandoffDelivery; void readHandoffCommand; void validateDecisionTransition; void randomBytes;

const ADMIN = {
  state: () => state,
};

const server = createServer((req, res) => {
  const chunks = [];
  req.on("data", (chunk) => chunks.push(chunk));
  req.on("end", async () => {
    const raw = Buffer.concat(chunks).toString("utf8");
    const url = new URL(req.url, "http://127.0.0.1");
    if (!url.pathname.startsWith("/__stub/")) {
      appendFileSync(LOG_FILE, `${JSON.stringify({ at: Date.now(), method: req.method, url: req.url, headers: req.headers, body: raw })}\n`);
    }
    let body = {};
    try {
      body = raw ? JSON.parse(raw) : {};
    } catch {
      return send(res, 400, { error: "invalid json" });
    }
    try {
      if (url.pathname.startsWith("/__stub/")) {
        const handler = ADMIN[url.pathname.slice("/__stub/".length)];
        if (!handler) return send(res, 404, { error: "no such admin route" });
        const result = await handler(body, url);
        save();
        return send(res, 200, result ?? { ok: true });
      }
      if (url.pathname === "/api/mcp" && req.method === "POST") return await mcp(req, res, body);
      return send(res, 404, { error: "not found" });
    } catch (error) {
      return send(res, 500, { error: error instanceof Error ? error.message : String(error) });
    }
  });
});

server.listen(Number(values.port ?? 0), "127.0.0.1", () => {
  save();
  process.stdout.write(`stub listening http://127.0.0.1:${server.address().port}\n`);
});
process.on("SIGTERM", () => server.close(() => process.exit(0)));
