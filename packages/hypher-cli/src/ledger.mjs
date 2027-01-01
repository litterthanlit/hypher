/**
 * Reading the decision ledger (M2 slice 6): `GET /api/cli/ledger`, the one route that lists every
 * item, dispute, and workstream of a project whose ledger is on. `hypher resume --full` prints what it
 * returns, `seal` reads the active decisions once when a decision is replaced by its words, and `Stop` looks here
 * before it asks for a save. For a project whose ledger is not on, the route says so.
 */
import { HypherUnavailable } from "./api.mjs";
import { NOTE_FRAME_CLOSE, NOTE_FRAME_OPEN, NOTE_PREAMBLE, noteText } from "../vendor/handoffNote.mjs";

export const LEDGER_PAGE_LIMIT = 100;
/** Pages read for one list before `--full` stops and says so. A page is 100 rows. */
export const MAX_FULL_PAGES = 20;

/** The route for one page. `projectId` is the one a human linked; `branch` puts the reader's workstream first. */
export function ledgerRoute({ projectId, branch, section, kind, includeRetired, cursor, limit = LEDGER_PAGE_LIMIT }) {
  const params = new URLSearchParams();
  params.set("section", section);
  if (kind) params.set("kind", kind);
  if (includeRetired) params.set("includeRetired", "true");
  params.set("limit", String(limit));
  if (cursor) params.set("cursor", cursor);
  params.set("projectId", projectId);
  if (branch) params.set("branch", branch);
  return `/api/cli/ledger?${params.toString()}`;
}

function refusal(answer) {
  const json = answer.json ?? {};
  if (answer.status === 401) return "Hypher did not accept this computer's key. Run `hypher init` again.";
  if (json.ok === true && json.ledgerOn === false) return json.message ?? "This project's decision ledger is not on.";
  return typeof json.error === "string" ? json.error : `Hypher answered ${answer.status}`;
}

/**
 * The active decisions or constraints, newest first, for finding the ID of one a seal names by its words. One page of
 * 100. Throws `HypherUnavailable` when Hypher cannot be reached.
 * @returns {Promise<{ ok: true, items: Array<{ id: string, text: string }>, complete: boolean } | { ok: false, error: string }>}
 */
export async function readActiveItems(client, { projectId, branch, kind }) {
  const answer = await client.send("GET", ledgerRoute({ projectId, branch, section: "items", kind }));
  const page = answer.json?.items;
  if (!answer.ok || answer.json?.ok !== true || answer.json.ledgerOn !== true || !page || !Array.isArray(page.list)) {
    return { ok: false, error: refusal(answer) };
  }
  return {
    ok: true,
    items: page.list.filter((item) => typeof item?.id === "string" && typeof item.text === "string").map((item) => ({ id: item.id, text: item.text })),
    complete: page.next === null || page.next === undefined,
  };
}

/**
 * Whether these exact files were already saved on this branch through any door: Hypher's hosted tools, another computer,
 * or another checkout. Those saves never touch this computer's state. With `unreachable` or `refused` (the key), a save
 * would fail now. A project whose ledger is off, or an older server, cannot say, so it answers `unsaved`.
 * @returns {Promise<"saved" | "unsaved" | "unreachable" | "refused">}
 */
export async function savedElsewhere(client, { projectId, snapshot }) {
  try {
    const answer = await client.send("GET", ledgerRoute({ projectId, branch: snapshot.branch, section: "workstreams", limit: 1 }));
    if (answer.status === 401) return "refused";
    if (answer.status === 429 || answer.status >= 500) return "unreachable";
    // Not the workstream's own files: those also move when an agent only records a check.
    const save = answer.json?.lastSave;
    if (save?.branch !== snapshot.branch) return "unsaved";
    const { commit, dirty, dirtyFingerprint } = save;
    const same = dirtyFingerprint ? dirtyFingerprint === `tree:${snapshot.tree}` : dirty === false && !snapshot.dirty && commit === snapshot.commit;
    return same ? "saved" : "unsaved";
  } catch (error) {
    if (error instanceof HypherUnavailable) return "unreachable";
    throw error;
  }
}

/**
 * Whether a branch has a save of its own. The server lists the reader's branch first. Throws `HypherUnavailable`
 * when Hypher cannot be reached.
 * @returns {Promise<{ ok: true, saved: boolean } | { ok: false, error: string }>}
 */
export async function branchHasSave(client, { projectId, branch }) {
  const answer = await client.send("GET", ledgerRoute({ projectId, branch, section: "workstreams", limit: 1 }));
  const list = answer.json?.workstreams?.list;
  // A ledger that is off has one note for every branch, and the save that follows says so.
  if (answer.ok && answer.json?.ok === true && answer.json.ledgerOn === false) return { ok: true, saved: false };
  if (!answer.ok || answer.json?.ok !== true || !Array.isArray(list)) return { ok: false, error: refusal(answer) };
  return { ok: true, saved: list.some((ws) => ws?.branch === branch) };
}

/** Every page of one list, newest first, until `next` is null or the cap. */
async function readList(client, query) {
  const { section } = query;
  const rows = [];
  let cursor;
  let total = 0;
  for (let page = 0; page < MAX_FULL_PAGES; page += 1) {
    const answer = await client.send("GET", ledgerRoute({ ...query, cursor }));
    const body = answer.json;
    const list = body?.[section];
    if (!answer.ok || body?.ok !== true || body.ledgerOn !== true || !list || !Array.isArray(list.list)) {
      return { ok: false, error: refusal(answer) };
    }
    rows.push(...list.list);
    total = typeof list.total === "number" ? list.total : rows.length;
    cursor = list.next ?? undefined;
    if (!cursor) return { ok: true, rows, total, cut: false, revision: body.revision, branch: body.branch, counts: body.counts };
  }
  return { ok: true, rows, total, cut: true };
}

/**
 * Everything the ledger holds for a project in mode `on`: the active items, the decisions the user turned
 * down, disputes, and workstreams, read in pages of 100 until each list ends (at most 20 pages a list).
 * Other retired items are left out. Never throws for Hypher being down; says so.
 * @returns {Promise<{ ok: true, revision: number, branch: string, counts: object, items: any[], rejected: any[], disputes: any[], workstreams: any[], cut: string[] } | { ok: false, error: string }>}
 */
export async function readWholeLedger(client, { projectId, branch }) {
  try {
    const out = { ok: true, revision: 0, branch: branch ?? "", counts: {}, items: [], rejected: [], disputes: [], workstreams: [], cut: [] };
    for (const section of ["items", "disputes", "workstreams"]) {
      const query = { projectId, branch, section };
      let list = await readList(client, { ...query, includeRetired: section === "items" });
      if (section === "items" && list.ok) {
        // The server says which ones the user turned down. An older one does not, and then none are listed.
        out.rejected = list.rows.filter((item) => item.rejected);
        const active = list.rows.filter((item) => item.status !== "retired");
        // Retired items can fill the pages that active ones need. Then the active ones are read alone.
        const crowded = list.cut && active.length < list.rows.length;
        if (crowded) out.cut.push("retired items");
        list = crowded ? await readList(client, query) : { ...list, rows: active };
      }
      if (!list.ok) return list;
      out[section] = list.rows;
      if (list.cut) out.cut.push(section);
      if (typeof list.revision === "number") {
        out.revision = list.revision;
        out.branch = list.branch ?? out.branch;
        out.counts = list.counts ?? out.counts;
      }
    }
    return out;
  } catch (error) {
    if (error instanceof HypherUnavailable) return { ok: false, error: "Hypher unavailable. Run `hypher doctor`." };
    throw error;
  }
}

const line = (text, max = 400) => noteText(text, max);

function itemLine(item) {
  const standing = item.status === "approved" ? "approved" : item.origin === "human" ? `${item.status}, human-sourced` : item.status;
  const reason = item.reason ? `, because ${line(item.reason)}` : "";
  const replaces = item.supersedes ? ` Replaces ${line(item.supersedes, 20)}.` : "";
  const disputed = Array.isArray(item.disputedWith) && item.disputedWith.length ? ` Disputed with ${item.disputedWith.map((id) => line(id, 20)).join(", ")}.` : "";
  return `- ${line(item.id, 20)} [${line(standing, 40)}] ${line(item.text)}${reason}${replaces}${disputed}`;
}

function workstreamLines(ws) {
  const goal = ws.goal ?? (Array.isArray(ws.goals) && ws.goals.length ? ws.goals.map((claim) => claim.text).join(" | ") : "none recorded");
  const next = Array.isArray(ws.nextActions) && ws.nextActions.length ? ws.nextActions.map((claim) => claim.text).join(" | ") : "none recorded";
  const tasks = Array.isArray(ws.tasks) ? ws.tasks : [];
  const blockers = Array.isArray(ws.blockers) ? ws.blockers : [];
  const evidence = Array.isArray(ws.evidence) ? ws.evidence : [];
  return [
    `- ${line(ws.branch, 120)}${ws.current ? " (this branch)" : ""}: goal ${line(goal, 300)}; next ${line(next, 300)}; ${tasks.length} task${tasks.length === 1 ? "" : "s"}, ${blockers.length} blocker${blockers.length === 1 ? "" : "s"}, ${evidence.length} check${evidence.length === 1 ? "" : "s"}`,
    ...tasks.map((task) => `  - ${line(task.id, 20)} [${line(task.status, 20)}] ${line(task.text)}`),
    ...blockers.map((blocker) => `  - ${line(blocker.id, 20)} [blocker] ${line(blocker.text)}`),
    ...evidence.map((item) => `  - check ${JSON.stringify(line(item.command, 200))} exit ${item.exitCode}`),
  ];
}

/** The lists `hypher resume --full` prints after the note: one line for each item, dispute, and workstream. */
export function describeWholeLedger(ledger) {
  const out = [];
  out.push(`Decisions and constraints (${ledger.items.length}, retired ones left out):`);
  out.push(...(ledger.items.length ? ledger.items.map(itemLine) : ["- none"]));
  if (ledger.rejected?.length) {
    out.push("", `Rejected or retired by the user (${ledger.rejected.length}; do not propose or build these again unless the user asks):`);
    out.push(...ledger.rejected.map(({ id, text, rejected }) => `- ${line(id, 20)} ${line(text)}${rejected.reason ? `, because ${line(rejected.reason)}` : " (no reason given)"}`));
  }
  out.push("", `Disputes (${ledger.disputes.length}):`);
  out.push(...(ledger.disputes.length ? ledger.disputes.map((dispute) => `- ${line(dispute.subject, 40)}: ${line(dispute.ask, 700)}`) : ["- none"]));
  out.push("", `Workstreams (${ledger.workstreams.length}):`);
  out.push(...(ledger.workstreams.length ? ledger.workstreams.flatMap(workstreamLines) : ["- none"]));
  if (ledger.cut.length) {
    out.push("", `Hypher: stopped after ${MAX_FULL_PAGES} pages of ${ledger.cut.join(" and ")}. Name an ID, or ask for a list with the \`read_ledger\` tool.`);
  }
  // Agents wrote these lines too, so they are framed as data like the note they follow.
  return [NOTE_FRAME_OPEN, NOTE_PREAMBLE, ...out, NOTE_FRAME_CLOSE].join("\n");
}
