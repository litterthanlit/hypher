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

const MAX_BRANCHES = 5;
const MAX_FILES = 3;
/** What git reports for a checkout that is on no branch. Several can exist at once, so it is never "the same branch". */
const DETACHED = "HEAD";

export type AgentSighting = { branch: string; agent: string; at: number; files?: string[] };

export type OtherBranch = {
  branch: string;
  /** Newest first. */
  agents: Array<{ agent: string; at: number }>;
  goal?: string;
  next?: string;
  /** Only for a branch with no saved goal, where file names are the one clue to the job. */
  files: string[];
};

export type OtherWork = { sameBranch: Array<{ agent: string; at: number }>; branches: OtherBranch[] };

type SavedWork = Pick<LedgerWorkstream, "branch" | "goals" | "nextActions" | "lastSealAt">;

const sameAgent = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const newestOf = <T extends { seq: number }>(claims: T[]) => claims.reduce<T | undefined>((best, claim) => (!best || claim.seq > best.seq ? claim : best), undefined);

export function findOtherWork(input: {
  reader: { branch: string; agent: string };
  saved: SavedWork[];
  sightings: AgentSighting[];
  now: number;
}): OtherWork {
  const { reader, now } = input;
  const saves = input.saved.flatMap((work): AgentSighting[] =>
    work.lastSealAt === null ? [] : [{ branch: work.branch, agent: newestOf(work.nextActions)?.by ?? "an agent", at: work.lastSealAt }]);
  const isReader = (seen: AgentSighting) => seen.branch === reader.branch && sameAgent(seen.agent, reader.agent);

  const byBranch = new Map<string, AgentSighting[]>();
  for (const seen of [...saves, ...input.sightings].sort((a, b) => b.at - a.at)) {
    if (now - seen.at >= OTHER_WORK_MS || isReader(seen)) continue;
    byBranch.set(seen.branch, [...(byBranch.get(seen.branch) ?? []), seen]);
  }

  const agentsIn = (seen: AgentSighting[]) =>
    seen.filter((item, index) => seen.findIndex((other) => sameAgent(other.agent, item.agent)) === index).map(({ agent, at }) => ({ agent, at }));
  const here = reader.branch === DETACHED ? [] : byBranch.get(reader.branch) ?? [];
  const branches = [...byBranch].filter(([branch]) => branch === DETACHED || branch !== reader.branch).map(([branch, seen]): OtherBranch => {
    const work = input.saved.find((item) => item.branch === branch);
    const goal = newestOf(work?.goals ?? [])?.text;
    const next = newestOf(work?.nextActions ?? [])?.text;
    return { branch, agents: agentsIn(seen), goal, next, files: goal ? [] : seen.find((item) => item.files?.length)?.files ?? [] };
  });
  return { sameBranch: agentsIn(here.filter((seen) => now - seen.at < SAME_BRANCH_MS)), branches };
}

const seenAgo = (agents: OtherBranch["agents"], now: number) =>
  agents.map(({ agent, at }) => `${noteText(agent, 40)} seen ${formatAge(now - at)} ago`).join(", ");

function describeBranch(work: OtherBranch, now: number, max: number): string {
  const job = work.goal
    ? `goal "${noteText(work.goal, Math.min(max, 160))}"${work.next ? `, next "${noteText(work.next, Math.min(max, 120))}"` : ""}`
    : work.files.length
      ? `no goal saved, changed ${work.files.slice(0, MAX_FILES).map((file) => noteText(file, 80)).join(", ")}${work.files.length > MAX_FILES ? `, and ${work.files.length - MAX_FILES} more` : ""}`
      : "no goal saved";
  return `${work.branch === DETACHED ? "a checkout on no branch" : noteText(work.branch, 120)} (${seenAgo(work.agents, now)}): ${job}`;
}

/**
 * The lines for the note; none when nobody else was seen. `shownJob` is the branch whose goal and next
 * action the note shows, which is another branch's when the reader's has no save yet.
 */
export function describeOtherWork(work: OtherWork, options: { now: number; max: number; listLimit: number; shownJob?: string }): string[] {
  const { now, max } = options;
  const lines: string[] = [];
  if (work.sameBranch.length) {
    lines.push(`${SAME_BRANCH_PREFIX}${seenAgo(work.sameBranch, now)} on this branch and may still be working. Before you edit or push, fetch and read the newest commits, and tell the user if you would be doing the same job. If the user moved the job to you, carry on.`);
  }
  if (work.branches.length) {
    const shown = work.branches.slice(0, Math.min(MAX_BRANCHES, options.listLimit));
    const more = work.branches.length - shown.length;
    const borrowed = work.branches.some((item) => item.branch === options.shownJob && item.branch !== DETACHED)
      ? ` The Goal and Next below belong to ${noteText(options.shownJob, 120)}: ask the user before you take them on.`
      : "";
    lines.push(`${OTHER_WORK_PREFIX}${shown.map((item) => describeBranch(item, now, max)).join("; ")}${more ? `; and ${more} more` : ""}.${borrowed} If your task overlaps one of these, tell the user before you start. One may be your own earlier session. Agents that do not use Hypher are not listed.`);
  }
  return lines;
}
