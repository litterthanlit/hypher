/**
 * Stub of the Hypher HTTP API for the rehearsal. It reuses the validators and
 * the note renderer in hypher-web/shared, so the contract cannot drift from
 * the server, and serves the server's own tool definitions and instructions
 * (src/lib/mcpTools.ts). What it fakes: Convex storage (one JSON file), Clerk sign-in
 * (one user, "u1"), the browser approval (POST /__stub/approve), rate limits
 * (in-memory counters), and, for one repository only after POST /__stub/seedFuture, a
 * newer server that keeps fields this code does not know. It logs every request it receives, raw,
 * so the privacy check can search for canaries.
 */
import { createServer } from "node:http";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { parseArgs } from "node:util";
import { normalizeGitHubRepo } from "../../hypher-web/shared/githubRepo.ts";
import {
  baseRevisionForSave,
  commitStructuredHandoff,
  defaultIdempotencyKey,
  knownFieldsV1,
  parseHandoffProposal,
  parseHandoffProposalLenient,
  parseResumeCall,
  planHandoffDelivery,
  readHandoffCommand,
  reattachUnknownFields,
  validateDecisionTransition,
} from "../../hypher-web/shared/structuredHandoff.ts";
import { renderHandoffNote } from "../../hypher-web/shared/handoffNote.ts";
import { getHypherMcpToolDescriptors, HYPHER_MCP_INSTRUCTIONS } from "../../hypher-web/src/lib/mcpTools.ts";
import { isNewerCheckpoint, parseCheckpoint } from "../../hypher-web/shared/handoffCheckpoint.ts";
import {
  DEVICE_CODE_TTL_MS,
  DEVICE_START_LIMIT,
  allowWithinWindow,
  approvalDecision,
  generateDeviceCode,
  generateUserCode,
  keyNameFor,
  normalizeUserCode,
  parseDeviceStart,
  pollDecision,
} from "../../hypher-web/shared/cliDevice.ts";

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

function sameLinkedRepo(linked, supplied) {
  const expected = linked && normalizeGitHubRepo(linked);
  const actual = supplied && normalizeGitHubRepo(supplied);
  return Boolean(expected && actual && expected.toLowerCase() === actual.toLowerCase());
}

function projectById(id, userId) {
  return state.projects.find((project) => project.id === id && project.userId === userId) ?? null;
}

function headFor(projectId) {
  return state.handoffs.filter((row) => row.projectId === projectId).sort((a, b) => b.revision - a.revision)[0] ?? null;
}

/** Zero-argument calls: the project comes from the repository (stage 4 on the server). */
function resolveProjectId(args, repository) {
  if (typeof args.projectId === "string" && args.projectId.trim()) return args.projectId.trim();
  return projectForRepo(repository)?.id ?? null;
}

/**
 * A save as a newer server judges it, for a repository the rehearsal seeded with `seedFuture`: the
 * fields in `fields` are known and kept as sent, any other unknown field is refused by name, and
 * everything else is the strict check. Returns the known fields for `readHandoffCommand` and the
 * read proposal the unknown fields go back from.
 */
function acceptFuture(proposal, fields) {
  const read = parseHandoffProposalLenient(proposal);
  if (!read.ok) throw new Error(read.error);
  const known = knownFieldsV1(read.value);
  if (!known) throw new Error("proposal.schemaVersion must be 1");
  const check = (where, raw, kept, allowed = []) => {
    const extra = Object.keys(raw ?? {}).find((key) => !(key in kept) && !allowed.includes(key));
    if (extra) throw new Error(`${where}.${extra} is not allowed`);
  };
  check("proposal", proposal, known, fields.top);
  proposal.decisions.forEach((item, index) => check("decisions", item, known.decisions[index], fields.decision));
  proposal.sources.forEach((item, index) => check("sources", item, known.sources[index], fields.source));
  (proposal.evidence ?? []).forEach((item, index) => check("evidence", item, known.evidence[index], fields.evidence));
  check("repo", proposal.repo, known.repo);
  return { value: read.value, known };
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
  // Mirrors convex/structuredHandoffs.ts commitForUser through the same shared validators.
  post_agent_event(args, key) {
    const source = typeof args.source === "string" && args.source.trim() ? args.source.trim() : "cursor";
    const future = state.futureFields?.[args.proposal?.repo?.repository] ? acceptFuture(args.proposal, state.futureFields[args.proposal.repo.repository]) : null;
    const command = readHandoffCommand({ ...args, ...(future ? { proposal: future.known } : {}), source });
    if (!command.ok) throw new Error(command.error);
    if (command.command?.type !== "save") throw new Error("the stub only stores structured handoffs");
    const save = command.command;
    if (future) save.proposal = reattachUnknownFields(save.proposal, future.value);
    const projectId = resolveProjectId(args, save.proposal.repo.repository);
    const project = projectId ? projectById(projectId, key.userId) : null;
    const fail = (code, error, extra = {}) => toolResult({ ok: false, code, error, transfersCode: false, checksOut: false, ...extra }, error);
    if (!project) return fail("wrong-project", "project-not-found");
    if (!sameLinkedRepo(project.githubRepo, save.proposal.repo.repository)) return fail("wrong-project", "Handoff repository does not match the linked project.");
    const head = headFor(project.id);
    const handed = state.receipts.filter((item) => item.projectId === project.id && item.destination === source).pop();
    const base = baseRevisionForSave({ expectedBaseRevision: save.expectedBaseRevision, headRevision: head?.revision ?? 0,
      lastHandedRevision: handed ? handed.revision : null });
    if (!base.ok) return fail("stale-revision", base.error, { headRevision: head?.revision ?? 0 });
    const idempotencyKey = save.idempotencyKey ?? defaultIdempotencyKey(base.value, { proposal: save.proposal, source });
    const fingerprint = JSON.stringify({ proposal: save.proposal, source, expectedBaseRevision: base.value });
    const existing = state.handoffs.find((row) => row.projectId === project.id && row.idempotencyKey === idempotencyKey);
    if (existing && existing.fingerprint === fingerprint) {
      return toolResult({ ok: true, code: "already-saved", revision: existing.revision, headRevision: head?.revision, matchedProjectId: project.id, transfersCode: false, checksOut: false },
        `Already stored as revision ${existing.revision}.`);
    }
    for (const item of save.proposal.sources) {
      if (item.kind === "capture" || item.kind === "agent_event") return fail("invalid", `Capture source is unavailable in this project: ${item.ref}`);
    }
    const transition = validateDecisionTransition(head?.proposal ?? null, save.proposal, new Set());
    if (transition) return fail("invalid", transition);
    const planned = commitStructuredHandoff({
      projectId: project.id,
      headRevision: head?.revision ?? 0,
      existingKeyRevision: existing ? existing.revision : null,
      expectedBaseRevision: base.value,
      idempotencyKey,
      proposal: save.proposal,
      source,
      savedAt: Date.now(),
    });
    if (!planned.ok) return fail(planned.code, planned.error, { headRevision: planned.headRevision, revision: planned.revision });
    state.handoffs.push({ ...planned.head, fingerprint });
    return toolResult({ ok: true, code: "saved", revision: planned.head.revision, headRevision: planned.head.revision,
      matchedProjectId: project.id, matchedProjectName: project.name, transfersCode: false, checksOut: false },
    `Stored structured handoff revision ${planned.head.revision}. Memory did not transfer code.`);
  },
  // Mirrors deliverForUser.
  prepare_handoff(args, key) {
    const currentRepo = args.currentRepo;
    const projectId = resolveProjectId(args, currentRepo?.repository);
    const fail = (code, error) => toolResult({ ok: false, code, error, transfersCode: false, checksOut: false }, error);
    if (!projectId) return fail("wrong-project", `No Hypher project is linked to ${currentRepo?.repository ?? "this repository"}.`);
    const parsed = parseResumeCall({ projectId, destination: args.destination ?? "agent", destinationProjectId: args.destinationProjectId,
      currentRepo, deliveryResult: args.deliveryResult, reason: args.reason });
    if (!parsed.ok) throw new Error(parsed.error);
    const project = projectById(projectId, key.userId);
    if (!project) return fail("wrong-project", "project-not-found");
    if (!sameLinkedRepo(project.githubRepo, parsed.value.currentRepo.repository)) return fail("wrong-project", "Destination repository does not match the linked project.");
    const head = headFor(project.id);
    const planned = planHandoffDelivery({
      handoffProjectId: project.id,
      head: head ? { projectId: head.projectId, revision: head.revision, idempotencyKey: head.idempotencyKey, proposal: head.proposal, source: head.source, savedAt: head.savedAt } : null,
      destinationProjectId: parsed.value.destinationProjectId,
      destination: parsed.value.destination,
      currentRepo: parsed.value.currentRepo,
      result: parsed.value.result,
      reason: parsed.value.reason,
      createdAt: Date.now(),
    });
    if (!planned.receipt || !head) return fail(planned.ok ? "invalid" : planned.code, planned.ok ? "Handoff delivery failed." : planned.error);
    const receiptId = `r_${randomBytes(6).toString("hex")}`;
    state.receipts.push({ id: receiptId, projectId: project.id, revision: head.revision, destination: planned.receipt.destination, result: planned.receipt.result, createdAt: Date.now() });
    const note = renderHandoffNote({ proposal: head.proposal, revision: head.revision, now: Date.now(), from: head.source, savedAt: head.savedAt,
      acknowledge: `acknowledge_handoff with receiptId ${receiptId}` });
    return toolResult({ ok: planned.ok, code: planned.code, revision: head.revision, proposal: head.proposal, repoSnapshot: head.proposal.repo,
      repoMatch: planned.repoMatch, warning: planned.warning, destination: planned.receipt.destination, receiptId,
      projectId: project.id, projectName: project.name, savedAt: head.savedAt, sourceAgent: head.source, transfersCode: false, checksOut: false },
    `Prepared handoff revision ${head.revision}. Receipt ${receiptId}.\n\n${note}`);
  },
  acknowledge_handoff(args, key) {
    const receipt = state.receipts.find((item) => item.id === args.receiptId);
    const project = projectById(args.projectId, key.userId);
    if (!project || !receipt || receipt.projectId !== project.id || receipt.revision !== args.revision || receipt.destination !== args.destination) {
      return toolResult({ ok: false, code: "invalid", error: "Receipt does not match this handoff." }, "Receipt does not match this handoff.");
    }
    if (receipt.result === "prepared") {
      receipt.result = "acknowledged";
      receipt.acknowledgedAt = Date.now();
    }
    return toolResult({ ok: true, code: "acknowledged", revision: receipt.revision, receiptId: receipt.id, destination: receipt.destination },
      `Acknowledged handoff revision ${receipt.revision}.`);
  },
};

async function mcp(req, res, body) {
  const key = keyFor(req);
  if (!key) return send(res, 401, { jsonrpc: "2.0", id: body?.id ?? null, error: { code: -32001, message: "unauth" } },
    { "www-authenticate": 'Bearer resource_metadata="stub"' });
  if (body.method === "initialize") {
    return send(res, 200, { jsonrpc: "2.0", id: body.id, result: { protocolVersion: "2024-11-05", serverInfo: { name: "hypher", version: "stub" },
      capabilities: { tools: {} }, instructions: HYPHER_MCP_INSTRUCTIONS } });
  }
  if (body.method === "tools/list") {
    // The server's real tool definitions; the stub answers calls for a subset (TOOLS).
    return send(res, 200, { jsonrpc: "2.0", id: body.id, result: { tools: getHypherMcpToolDescriptors() } });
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

void parseHandoffProposal;

// ---------------------------------------------------------------- one-click connect

const startHistory = new Map();

function deviceStart(req, res, body) {
  const ip = req.socket.remoteAddress ?? "unknown";
  const limited = allowWithinWindow(startHistory.get(ip) ?? [], Date.now(), DEVICE_START_LIMIT);
  startHistory.set(ip, limited.history);
  if (!limited.allowed) return send(res, 429, { error: "slow_down", error_description: "Too many connection requests. Wait a few minutes." });
  const parsed = parseDeviceStart(body);
  if (!parsed.ok) return send(res, 400, { error: "invalid_request", error_description: parsed.error });
  let requestedByUserId;
  if (parsed.value.purpose === "link") {
    const key = keyFor(req);
    if (!key) return send(res, 401, { error: "invalid_client", error_description: "Linking needs this computer's key. Run hypher init." });
    requestedByUserId = key.userId;
  }
  const now = Date.now();
  const userCode = generateUserCode((size) => randomBytes(size));
  const deviceCode = generateDeviceCode((size) => randomBytes(size));
  state.grants.push({
    ...parsed.value,
    userCode,
    deviceCodeHash: sha256(deviceCode),
    requestedByUserId,
    requestedAt: now,
    expiresAt: now + DEVICE_CODE_TTL_MS,
    requestIp: ip,
    status: "pending",
  });
  save();
  const base = `http://127.0.0.1:${server.address().port}`;
  return send(res, 200, {
    deviceCode, userCode, verificationUri: `${base}/connect`, verificationUriComplete: `${base}/connect?code=${userCode}`,
    expiresIn: DEVICE_CODE_TTL_MS / 1000, interval: 1,
  });
}

function devicePoll(req, res, body) {
  const grant = state.grants.find((item) => item.deviceCodeHash === sha256(String(body.deviceCode ?? ""))) ?? null;
  const now = Date.now();
  const outcome = pollDecision(grant, now, 1_000);
  if (grant) grant.lastPolledAt = now;
  if (outcome.kind === "error") {
    save();
    return send(res, 400, { error: outcome.error });
  }
  grant.status = "consumed";
  const link = grant.projectId ? { repository: grant.repository, projectId: grant.projectId, projectName: grant.projectName } : undefined;
  if (grant.purpose === "link") {
    save();
    return send(res, 200, { status: "approved", link });
  }
  const apiKey = `hyp_${randomBytes(32).toString("hex")}`;
  const keyId = `k_${randomBytes(6).toString("hex")}`;
  const keyName = keyNameFor(grant.machineName);
  state.keys.push({ id: keyId, name: keyName, userId: grant.userId, hash: sha256(apiKey), createdAt: now });
  save();
  return send(res, 200, { status: "approved", apiKey, keyId, keyName, link });
}

// Mirrors convex/handoffCheckpoints.ts: the latest per project and branch, never the note.
function recordCheckpoint(req, res, body) {
  const key = keyFor(req);
  if (!key) return send(res, 401, { ok: false, error: "unauthorized" });
  const parsed = parseCheckpoint(body, Date.now());
  if (!parsed.ok) return send(res, 400, { ok: false, code: "invalid", error: parsed.error });
  const project = projectForRepo(parsed.value.repository);
  if (!project || project.userId !== key.userId) return send(res, 400, { ok: false, code: "unmatched", error: "not linked" });
  const index = state.checkpoints.findIndex((item) => item.projectId === project.id && item.branch === parsed.value.branch);
  const current = index >= 0 ? state.checkpoints[index] : null;
  if (isNewerCheckpoint(parsed.value, current)) {
    const row = { projectId: project.id, ...parsed.value, receivedAt: Date.now() };
    if (index >= 0) state.checkpoints[index] = row;
    else state.checkpoints.push(row);
  }
  save();
  return send(res, 200, { ok: true, code: "recorded" });
}

function latestCheckpoint(req, res, url) {
  const key = keyFor(req);
  if (!key) return send(res, 401, { ok: false, error: "unauthorized" });
  const project = projectForRepo(url.searchParams.get("repository") ?? "");
  if (!project || project.userId !== key.userId) return send(res, 400, { ok: false, code: "unmatched", error: "not linked" });
  const row = state.checkpoints.find((item) => item.projectId === project.id && item.branch === url.searchParams.get("branch")) ?? null;
  const { projectId: _projectId, receivedAt: _receivedAt, ...checkpoint } = row ?? {};
  return send(res, 200, { ok: true, checkpoint: row ? checkpoint : null });
}

function revokeKey(req, res) {
  const key = keyFor(req);
  if (!key) return send(res, 401, { error: "unauthorized" });
  key.revokedAt = Date.now();
  save();
  return send(res, 200, { ok: true, revoked: key.id });
}

const ADMIN = {
  state: () => state,
  addProject(body) {
    if (!state.projects.some((project) => project.id === body.id)) state.projects.push({ userId: USER, ...body });
    return { ok: true };
  },
  /** A handoff from a newer Hypher: stored as given, and later saves for that repository may carry the fields named in `fields`. */
  seedFuture(body) {
    const repository = body.proposal.repo.repository;
    state.futureFields = { ...state.futureFields, [repository]: body.fields };
    const head = headFor(body.projectId);
    const revision = (head?.revision ?? 0) + 1;
    state.handoffs.push({ projectId: body.projectId, revision, idempotencyKey: `seed-${revision}`, proposal: body.proposal, source: "codex",
      savedAt: Date.now(), fingerprint: `seed-${revision}` });
    return { ok: true, revision };
  },
  relink(body) {
    const project = state.projects.find((item) => item.id === body.projectId);
    project.githubRepo = body.githubRepo;
    return { ok: true };
  },
  /** The simulated browser click: the signed-in builder approves the code on /connect. */
  approve(body) {
    const code = normalizeUserCode(body.userCode);
    const grant = state.grants.find((item) => item.userCode === code) ?? null;
    const linked = grant?.repository ? projectForRepo(grant.repository) : null;
    const picked = !linked && body.projectId ? state.projects.find((project) => project.id === body.projectId) ?? null : null;
    const decision = approvalDecision(grant, { userId: USER, now: Date.now(), project: linked ?? picked, needsProject: Boolean(grant?.repository) });
    if (!decision.ok) return { ok: false, error: decision.error };
    const project = linked ?? picked;
    if (project && !project.githubRepo) project.githubRepo = grant.repository;
    Object.assign(grant, { status: "approved", userId: USER, approvedAt: Date.now(),
      ...(project ? { projectId: project.id, projectName: project.name } : {}) });
    return { ok: true };
  },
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
      if (url.pathname === "/api/cli/device" && req.method === "POST") return deviceStart(req, res, body);
      if (url.pathname === "/api/cli/device/token" && req.method === "POST") return devicePoll(req, res, body);
      if (url.pathname === "/api/cli/key" && req.method === "DELETE") return revokeKey(req, res);
      if (url.pathname === "/api/cli/checkpoints" && req.method === "POST") return recordCheckpoint(req, res, body);
      if (url.pathname === "/api/cli/checkpoints" && req.method === "GET") return latestCheckpoint(req, res, url);
      return send(res, 404, { error: "not found" });
    } catch (error) {
      return send(res, 500, { error: error instanceof Error ? error.message : String(error) });
    }
  });
});

// The rehearsal reuses connections across long gaps; do not close them under it.
server.keepAliveTimeout = 120_000;
server.headersTimeout = 125_000;

server.listen(Number(values.port ?? 0), "127.0.0.1", () => {
  save();
  process.stdout.write(`stub listening http://127.0.0.1:${server.address().port}\n`);
});
process.on("SIGTERM", () => server.close(() => process.exit(0)));
