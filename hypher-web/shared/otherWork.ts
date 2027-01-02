/**
 * What the ledger note says about other agents at work in the same project, from what Hypher already
 * holds: each branch's last save, its newest checkpoint, and who loaded a handoff. It informs and never
 * blocks. Hypher records an agent's name and not its session, so two sessions of one agent on one branch
 * cannot be told apart, and an agent that never reached Hypher is not here at all. Pure TypeScript with
 * no database, network, or Node.
 */
import { formatAge, noteText } from "./handoffNote";
import type { LedgerWorkstream } from "./ledgerFold";

/** After this long with no sign of an agent, its branch leaves the list. */
export const OTHER_WORK_MS = 24 * 60 * 60_000;
/** Shorter on the reader's own branch, where the usual reason for another agent's name is a finished handoff. */
export const SAME_BRANCH_MS = 2 * 60 * 60_000;
export const SAME_BRANCH_PREFIX = "Same branch: ";
export const OTHER_WORK_PREFIX = "Other work: ";

/** Saving is itself a command followed by a turn end, so only activity this long after a save shows the agent went on. */
export const AFTER_SAVE_MS = 2 * 60_000;

export const MAX_BRANCHES = 5;
const MAX_FILES = 3;
const MAX_CLAIMS = 3;
/** What git reports for a checkout that is on no branch. Several can exist at once, so it is never "the same branch". */
const DETACHED = "HEAD";

/**
 * `saved`: a handoff was written then. `left`: the agent's session ended then. Neither is set for any other activity.
 * `held`: the files the agent had then are known, and they are the reader's.
 */
export type AgentSighting = { branch: string; agent: string; at: number; files?: string[]; saved?: true; left?: true; held?: true };

export type OtherBranch = {
  branch: string;
  /** Newest first. */
  agents: Array<{ agent: string; at: number }>;
  /** More than one of either when writers disagreed and nobody has settled it. */
  goals: string[];
  next: string[];
  /** Only for a branch with no saved goal, where file names are the one clue to the job. */
  files: string[];
};

export type OtherWork = {
  /** Seen on the reader's branch and not known to have stopped: a possible conflict. `maybeReader`: the reader gave no name, so it can be this one. */
  active: Array<{ agent: string; at: number; maybeReader?: true }>;
  /** Saved on the reader's branch and did nothing since, or ended its session there: an ordinary handoff. Not one whose files the reader has. */
  handedOff: Array<{ agent: string; at: number; left?: true }>;
  branches: OtherBranch[];
};

type SavedWork = Pick<LedgerWorkstream, "branch" | "goals" | "nextActions" | "lastSealAt">;

/** The writers that are not agents: a person on the web, and an internal call that names nobody. */
export const NOT_AGENTS = new Set(["human", "ledger"]);

/** What a hosted client is stored as when it does not give its name. It can be anyone, the reader included. */
const isUnnamed = (agent: string) => ["", "agent"].includes(agent.trim().toLowerCase());
const sameAgent = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const newestOf = <T extends { seq: number }>(claims: T[]) => claims.reduce<T | undefined>((best, claim) => (!best || claim.seq > best.seq ? claim : best), undefined);

export function findOtherWork(input: {
  reader: { branch: string; agent: string };
  saved: SavedWork[];
  sightings: AgentSighting[];
  now: number;
}): OtherWork {
  const { reader, now } = input;
  // Only a changed goal or next action moves `lastSealAt`. The sightings hold the newest saves of any kind; this covers older ones.
  const saves = input.saved.flatMap((work): AgentSighting[] => {
    const agent = newestOf(work.nextActions)?.by ?? "agent";
    return work.lastSealAt === null || NOT_AGENTS.has(agent) ? [] : [{ branch: work.branch, agent, at: work.lastSealAt, saved: true }];
  });
  // One without a name, seen on the reader's branch, may be the reader.
  const isReader = (seen: AgentSighting) => seen.branch === reader.branch && (sameAgent(seen.agent, reader.agent) || isUnnamed(seen.agent));

  const byBranch = new Map<string, AgentSighting[]>();
  for (const seen of [...input.sightings, ...saves].sort((a, b) => b.at - a.at)) {
    if (now - seen.at >= OTHER_WORK_MS || isReader(seen)) continue;
    byBranch.set(seen.branch, [...(byBranch.get(seen.branch) ?? []), seen]);
  }

  const agentsIn = (seen: AgentSighting[]) =>
    seen.filter((item, index) => seen.findIndex((other) => sameAgent(other.agent, item.agent)) === index).map(({ agent, at }) => ({ agent, at }));
  const here = (reader.branch === DETACHED ? [] : byBranch.get(reader.branch) ?? []).filter((seen) => now - seen.at < SAME_BRANCH_MS);
  const active: OtherWork["active"] = [];
  const handedOff: OtherWork["handedOff"] = [];
  for (const { agent, at } of agentsIn(here)) {
    const seen = here.filter((item) => sameAgent(item.agent, agent));
    const save = seen.find((item) => item.saved);
    if (!seen[0].left && (!save || at - save.at >= AFTER_SAVE_MS)) active.push({ agent, at, ...(isUnnamed(reader.agent) ? { maybeReader: true as const } : {}) });
    else if (!save) handedOff.push({ agent, at, left: true });
    // It can have committed and pushed after its save, so there is nothing to fetch only if the reader has those files too.
    else if (!seen.slice(0, seen.indexOf(save) + 1).every((item) => item.held)) handedOff.push({ agent, at: save.at });
  }
  const branches = [...byBranch].filter(([branch]) => branch === DETACHED || branch !== reader.branch).map(([branch, seen]): OtherBranch => {
    const work = input.saved.find((item) => item.branch === branch);
    const goals = (work?.goals ?? []).map((claim) => claim.text);
    const next = (work?.nextActions ?? []).map((claim) => claim.text);
    return { branch, agents: agentsIn(seen), goals, next, files: goals.length ? [] : seen.find((item) => item.files?.length)?.files ?? [] };
  });
  return { active, handedOff, branches };
}

/** What a branch's checkpoints leave behind when the next one replaces them. */
export type BranchTrail = { agents: Array<{ agent: string; at: number; left?: true }>; files: Array<{ file: string; at: number }> };

type TrailSource = { source: string; event: string; capturedAt: number; changedFiles: string[] };

/** When the files of a checkpoint were last seen, also by a session that changed nothing (`afterCheckpoint`). */
export function lastSeenAt(row: { capturedAt: number; recent?: BranchTrail }): number {
  return Math.max(row.capturedAt, ...(row.recent?.agents ?? []).map((seen) => seen.at));
}

const MAX_TRAIL_AGENTS = 10;
const MAX_TRAIL_FILES = 200;

/**
 * One checkpoint row is kept per branch, and its file names come from uncommitted changes. So a second agent's
 * checkpoint hides the first agent, and a commit empties the list minutes after the edit. The trail keeps both
 * for as long as they are used here. A late upload adds to it without becoming the newest checkpoint.
 */
export function leaveTrail(before: (TrailSource & { recent?: BranchTrail }) | null, next: TrailSource, now: number): BranchTrail {
  const stamp = (row: TrailSource): BranchTrail => {
    const at = Math.min(row.capturedAt, now);
    return { agents: [{ agent: row.source, at, ...(row.event === "SessionEnd" ? { left: true as const } : {}) }], files: row.changedFiles.map((file) => ({ file, at })) };
  };
  const trails = [stamp(next), ...(before ? [before.recent ?? stamp(before)] : [])];
  const newestFirst = <T extends { at: number }>(items: T[], keyOf: (item: T) => string, keep: (item: T, index: number) => boolean, max: number): T[] => {
    const seen = new Set<string>();
    return items
      .sort((a, b) => b.at - a.at)
      .filter(keep)
      .filter((item) => !seen.has(keyOf(item)) && seen.add(keyOf(item)))
      .slice(0, max);
  };
  return {
    // The newest stays however old it is, because `lastSeenAt` tells a late upload by it.
    agents: newestFirst(trails.flatMap((trail) => trail.agents), (item) => item.agent.trim().toLowerCase(), (item, index) => index === 0 || now - item.at < OTHER_WORK_MS, MAX_TRAIL_AGENTS),
    files: newestFirst(trails.flatMap((trail) => trail.files), (item) => item.file, (item) => now - item.at < SAME_BRANCH_MS, MAX_TRAIL_FILES),
  };
}

const ago = (agents: OtherBranch["agents"], verb: "seen" | "saved" | "left", now: number) =>
  agents.map(({ agent, at }) => `${isUnnamed(agent) ? "an agent" : noteText(agent, 40)} ${verb} ${formatAge(now - at)} ago`).join(", ");

/** Every claim that stands, because picking one of several would hide the job the reader may be about to repeat. */
const claimed = (name: string, texts: string[], max: number) => {
  const quoted = texts.slice(0, MAX_CLAIMS).map((text) => `"${noteText(text, max)}"`).join(", ");
  return texts.length === 1 ? `${name} ${quoted}` : `${texts.length} ${name === "next" ? "next actions" : `${name}s`}, not settled: ${quoted}${texts.length > MAX_CLAIMS ? `, and ${texts.length - MAX_CLAIMS} more` : ""}`;
};

function describeBranch(work: OtherBranch, now: number, max: number): string {
  const job = work.goals.length
    ? `${claimed("goal", work.goals, Math.min(max, 160))}${work.next.length ? `, ${claimed("next", work.next, Math.min(max, 120))}` : ""}`
    : work.files.length
      ? `no goal saved, changed ${work.files.slice(0, MAX_FILES).map((file) => noteText(file, 80)).join(", ")}${work.files.length > MAX_FILES ? `, and ${work.files.length - MAX_FILES} more` : ""}`
      : "no goal saved";
  return `${work.branch === DETACHED ? "a checkout on no branch" : noteText(work.branch, 120)} (${ago(work.agents, "seen", now)}): ${job}`;
}

/**
 * The lines for the note; none when nobody else was seen. `shownJob` is the branch whose goal and next
 * action the note shows, which is another branch's when the reader's has no save yet.
 */
export function describeOtherWork(work: OtherWork, options: { now: number; max: number; listLimit: number; shownJob?: string; branches?: number }): string[] {
  const { now, max } = options;
  const lines: string[] = [];
  if (work.active.length) {
    lines.push(`${SAME_BRANCH_PREFIX}${ago(work.active, "seen", now)} and may still be working.${work.active[0].maybeReader ? " This may be your own earlier session." : ""} Before you edit or push, fetch and read the newest commits. Mention this to the user only if they already do your job.`);
  } else if (work.handedOff.length) {
    lines.push(`${SAME_BRANCH_PREFIX}${work.handedOff.map((item) => ago([item], item.left ? "left" : "saved", now)).join(", ")}. Fetch before you push. No need to mention this.`);
  }
  if (work.branches.length) {
    const shown = work.branches.slice(0, Math.min(options.branches ?? MAX_BRANCHES, options.listLimit));
    const more = work.branches.length - shown.length;
    const borrowed = work.branches.some((item) => item.branch === options.shownJob && item.branch !== DETACHED)
      ? ` The Goal and Next below belong to ${noteText(options.shownJob, 120)}: leave them unless the user asks for them.`
      : "";
    lines.push(`${OTHER_WORK_PREFIX}${shown.map((item) => describeBranch(item, now, max)).join("; ")}${more ? `; and ${more} more` : ""}.${borrowed} Mention this to the user only if your task overlaps one of these. One may be your own earlier session. Agents that do not use Hypher are not listed.`);
  }
  return lines;
}
