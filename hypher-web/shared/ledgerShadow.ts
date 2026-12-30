/**
 * The shadow comparison (M2 slice 3): the v1 snapshot an agent saved against the v1 window the ledger
 * shows for the same branch. Pure TypeScript with no database, network, Node, Convex, or Next.js.
 *
 * Shadow mode exists to find out, before any v1 save goes through the ledger (slice 4), where the two
 * disagree. A difference is a `diff` unless it is one the design chose on purpose; those are listed as
 * `expected`, so they stay visible and do not hide a real one:
 *
 * - a check the snapshot left out, because evidence only accumulates, and a constraint it left out that
 *   the ledger keeps, because a person wrote it or it was past the window the writer was shown;
 * - a source a later snapshot stopped citing for a decision it carries, because sources only accumulate;
 * - an approval whose capture is not pinned now, which the ledger keeps as an agent report;
 * - the ledger remembering which decision a replacement replaced after the snapshot stopped saying so.
 *
 * Lists compare as sets of lines, case-insensitively, because the window is ordered by recency and a
 * v1 snapshot is not. `sources` and `repo` are not compared: the window rebuilds the sources from what
 * the decisions cite, and cites are compared on the decisions.
 */
import type { HandoffDecision, HandoffEvidence, HandoffProposalV1 } from "./structuredHandoff";
import { NO_DECISION_YET } from "./ledgerV1";

/** Lines kept per list; the counts say how many there were. */
export const SHADOW_MAX_LINES = 20;
const QUOTE_MAX = 70;

export type ShadowComparison = {
  /** Differences nobody chose. A clean save has none. */
  diffs: string[];
  diffCount: number;
  /** Differences the design chose on purpose. */
  expected: string[];
  expectedCount: number;
};

function key(text: string): string {
  return text.trim().toLowerCase();
}

function quote(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return `"${flat.length > QUOTE_MAX ? `${flat.slice(0, QUOTE_MAX - 1)}…` : flat}"`;
}

/** The sources a decision cites, in the ledger's form: a stored source by its ID, an agent report by its label. */
function citedRefs(proposal: HandoffProposalV1, decision: HandoffDecision): string[] {
  const refs = new Set<string>();
  for (const ref of decision.sourceRefs ?? []) {
    const source = proposal.sources.find((item) => item.ref === ref);
    refs.add(source && (source.kind === "capture" || source.kind === "agent_event") && source.sourceId ? source.sourceId : ref);
  }
  return [...refs].sort();
}

function evidenceNewest(list: readonly HandoffEvidence[] | undefined): Map<string, HandoffEvidence> {
  const newest = new Map<string, HandoffEvidence>();
  for (const item of list ?? []) {
    if (item.capturedBy !== "agent") continue;
    const current = newest.get(item.command);
    if (!current || item.capturedAt > current.capturedAt || (item.capturedAt === current.capturedAt && item.tree > current.tree)) {
      newest.set(item.command, item);
    }
  }
  return newest;
}

/**
 * Compare a saved v1 snapshot with the ledger's window for its branch.
 * `downgraded` holds the lowercased decisions whose approval could not be verified and was recorded as
 * an agent report; the snapshot says approved there, the window cannot.
 */
export function compareShadow(input: {
  snapshot: HandoffProposalV1;
  window: HandoffProposalV1;
  downgraded?: ReadonlySet<string>;
  /** Every source the ledger holds for a decision, by its lowercased words. The window has room for eight in all. */
  heldRefs?: ReadonlyMap<string, readonly string[]>;
}): ShadowComparison {
  const { snapshot, window } = input;
  const downgraded = input.downgraded ?? new Set<string>();
  const diffs: string[] = [];
  const expected: string[] = [];

  if (window.goal !== snapshot.goal) diffs.push(`goal: ledger ${quote(window.goal)}, saved ${quote(snapshot.goal)}`);
  if (window.nextAction !== snapshot.nextAction) {
    diffs.push(`next action: ledger ${quote(window.nextAction)}, saved ${quote(snapshot.nextAction)}`);
  }

  // Lines both sides should hold. `kept` says what a line the snapshot lacks and the ledger holds is.
  const lines = (label: string, saved: readonly string[], shown: readonly string[], kept?: string) => {
    const savedKeys = new Map(saved.map((text) => [key(text), text]));
    const shownKeys = new Map(shown.map((text) => [key(text), text]));
    for (const [id, text] of savedKeys) if (!shownKeys.has(id)) diffs.push(`${label} saved but not in the ledger: ${quote(text)}`);
    for (const [id, text] of shownKeys) {
      if (savedKeys.has(id)) continue;
      if (kept) expected.push(`${label} ${kept}: ${quote(text)}`);
      else diffs.push(`${label} in the ledger but not in the saved snapshot: ${quote(text)}`);
    }
  };
  lines("constraint", snapshot.constraints, window.constraints, "left out of the snapshot and kept by the ledger");
  // A line listed as both done and open counts as done, the way the diff reads it.
  const savedDone = new Set(snapshot.completed.map(key));
  lines("completed", snapshot.completed, window.completed);
  lines("unverified", snapshot.unverified.filter((text) => !savedDone.has(key(text))), window.unverified);
  lines("blocker", snapshot.blockers, window.blockers);

  const savedDecisions = snapshot.decisions.filter((item) => item.decision !== NO_DECISION_YET);
  const shownDecisions = new Map(window.decisions.filter((item) => item.decision !== NO_DECISION_YET).map((item) => [key(item.decision), item]));
  const seen = new Set<string>();
  for (const saved of savedDecisions) {
    const id = key(saved.decision);
    seen.add(id);
    const shown = shownDecisions.get(id);
    const name = quote(saved.decision);
    if (!shown) {
      diffs.push(`decision saved but not in the ledger window: ${name}`);
      continue;
    }
    if (shown.reason !== saved.reason) diffs.push(`decision ${name}: reason differs (ledger ${quote(shown.reason)}, saved ${quote(saved.reason)})`);
    const savedApproved = saved.status === "approved";
    const shownApproved = shown.status === "approved";
    if (savedApproved && !shownApproved) {
      if (downgraded.has(id)) expected.push(`decision ${name}: approval not verified (no pinned, project-owned capture), kept as an agent report`);
      else diffs.push(`decision ${name}: saved as approved, the ledger does not show it approved`);
    } else if (!savedApproved && shownApproved) {
      diffs.push(`decision ${name}: the ledger shows it approved, the saved snapshot does not`);
    }
    if (saved.supersedes) {
      if (!shown.supersedes || key(shown.supersedes) !== key(saved.supersedes)) {
        diffs.push(`decision ${name}: saved as replacing ${quote(saved.supersedes)}, the ledger shows ${shown.supersedes ? quote(shown.supersedes) : "no replacement"}`);
      }
    } else if (shown.supersedes) {
      expected.push(`decision ${name}: the ledger remembers it replaced ${quote(shown.supersedes)}; the saved snapshot no longer says so`);
    }
    const savedRefs = citedRefs(snapshot, saved);
    const shownRefs = citedRefs(window, shown);
    if (savedRefs.join("\n") !== shownRefs.join("\n")) {
      const held = new Set([...shownRefs, ...(input.heldRefs?.get(id) ?? [])]);
      if (savedRefs.every((ref) => held.has(ref))) expected.push(`decision ${name}: the ledger keeps a source the saved snapshot no longer cites`);
      else diffs.push(`decision ${name}: sources differ (ledger ${shownRefs.length}, saved ${savedRefs.length})`);
    }
  }
  for (const [id, shown] of shownDecisions) {
    if (!seen.has(id)) diffs.push(`decision in the ledger window but not saved: ${quote(shown.decision)}`);
  }

  // Evidence: the newest check per command, as the ledger keeps it.
  const savedEvidence = evidenceNewest(snapshot.evidence);
  const shownEvidence = evidenceNewest(window.evidence);
  for (const [command, saved] of savedEvidence) {
    const shown = shownEvidence.get(command);
    if (!shown) diffs.push(`check saved but not in the ledger: ${quote(command)}`);
    else if (shown.exitCode !== saved.exitCode || shown.tree !== saved.tree || shown.capturedAt !== saved.capturedAt) {
      diffs.push(`check ${quote(command)}: ledger and saved snapshot hold different records`);
    }
  }
  for (const command of shownEvidence.keys()) {
    if (!savedEvidence.has(command)) expected.push(`check left out of the snapshot and kept by the ledger: ${quote(command)}`);
  }

  return {
    diffs: diffs.slice(0, SHADOW_MAX_LINES),
    diffCount: diffs.length,
    expected: expected.slice(0, SHADOW_MAX_LINES),
    expectedCount: expected.length,
  };
}
