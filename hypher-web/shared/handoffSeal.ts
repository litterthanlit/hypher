/**
 * Zero-argument save: build a full version 1 proposal from what an agent
 * actually knows at the end of a session (changed decisions and why, and the
 * next action). The bridge carries forward the resumed decisions and sources,
 * adds a source for this session, and maps short decision references ("D2",
 * or a unique part of the text) to the exact prior text for `supersedes`.
 */
import {
  HANDOFF_PROPOSAL_SCHEMA_VERSION,
  parseHandoffProposal,
  type HandoffDecision,
  type HandoffProposalV1,
  type HandoffSource,
  type RepoSnapshot,
} from "./structuredHandoff";

export const MAX_HANDOFF_ITEMS = 8;

export type SealDecisionInput = { decision: string; why: string; replaces?: string };

export type SealInput = {
  goal?: string;
  nextAction: string;
  decisions?: SealDecisionInput[];
  constraints?: string[];
  completed?: string[];
  unverified?: string[];
  blockers?: string[];
};

type Result = { ok: true; proposal: HandoffProposalV1 } | { ok: false; error: string };

function clean(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function cleanList(values: unknown): string[] | undefined {
  if (!Array.isArray(values)) return undefined;
  return values.map(clean).filter(Boolean);
}

/** The prior decisions, numbered the way the note and error messages show them. */
export function listDecisions(decisions: HandoffDecision[]): string {
  return decisions.map((item, index) => `D${index + 1} "${item.decision}"`).join(", ");
}

/**
 * Resolve a short reference to one prior decision: "D2", the exact text, or a
 * unique case-insensitive part of it.
 */
export function resolveDecisionReference(
  decisions: HandoffDecision[],
  reference: string
): { ok: true; index: number } | { ok: false; error: string } {
  const ref = reference.trim();
  const numbered = ref.match(/^D(\d+)$/i);
  if (numbered) {
    const index = Number(numbered[1]) - 1;
    if (index >= 0 && index < decisions.length) return { ok: true, index };
  }
  const lower = ref.toLowerCase();
  const exact = decisions.findIndex((item) => item.decision.toLowerCase() === lower);
  if (exact >= 0) return { ok: true, index: exact };
  const partial = decisions.map((item, index) => ({ item, index }))
    .filter(({ item }) => lower.length >= 3 && item.decision.toLowerCase().includes(lower));
  if (partial.length === 1) return { ok: true, index: partial[0].index };
  const known = decisions.length ? ` Decisions: ${listDecisions(decisions)}.` : " There are no earlier decisions to replace.";
  return {
    ok: false,
    error: partial.length > 1
      ? `"${ref}" matches ${partial.length} earlier decisions; use its number.${known}`
      : `No earlier decision matches "${ref}".${known}`,
  };
}

function mergeUnique(prior: string[], added: string[] | undefined): string[] {
  const seen = new Set(prior.map((item) => item.toLowerCase()));
  const merged = [...prior];
  for (const item of added ?? []) {
    if (seen.has(item.toLowerCase())) continue;
    seen.add(item.toLowerCase());
    merged.push(item);
  }
  return merged;
}

function tooMany(field: string, count: number, hint: string): string {
  return `A handoff keeps at most ${MAX_HANDOFF_ITEMS} ${field}; this one would have ${count}. ${hint}`;
}

/**
 * @param prior the proposal this session resumed from (null for the first handoff)
 * @param sessionRef a unique label for this session, used as its source
 */
export function buildSealProposal(input: {
  prior: HandoffProposalV1 | null;
  seal: SealInput;
  repo: RepoSnapshot;
  sessionRef: string;
}): Result {
  const { prior, seal } = input;
  const nextAction = clean(seal.nextAction);
  if (!nextAction) return { ok: false, error: "The next action is required: nextAction (in a shell, --next \"…\")." };
  const newGoal = clean(seal.goal);
  const goal = newGoal || prior?.goal || "";
  if (!goal) return { ok: false, error: "The first handoff in this repository needs a goal: one sentence on what the work is for. Pass goal (in a shell, --goal \"…\") and save again." };

  const sessionSource: HandoffSource = { ref: clean(input.sessionRef).slice(0, 280), kind: "agent_report" };
  const decisions: HandoffDecision[] = (prior?.decisions ?? []).map((item) => ({ ...item }));
  const retired = new Set<number>();
  const added: HandoffDecision[] = [];
  for (const raw of seal.decisions ?? []) {
    const decision = clean(raw.decision);
    const reason = clean(raw.why);
    if (!decision) continue;
    if (!reason) return { ok: false, error: `Say why for "${decision}" (--why "…" right after --decision).` };
    const entry: HandoffDecision = { decision, reason, sourceRefs: [sessionSource.ref] };
    if (clean(raw.replaces)) {
      const found = resolveDecisionReference(decisions, clean(raw.replaces));
      if (!found.ok) return found;
      if (retired.has(found.index)) return { ok: false, error: `"${decisions[found.index].decision}" is replaced twice.` };
      retired.add(found.index);
      entry.supersedes = decisions[found.index].decision;
    } else if (decisions.some((item) => item.decision.toLowerCase() === decision.toLowerCase())) {
      continue; // Already recorded: a restatement changes nothing.
    }
    added.push(entry);
  }
  const nextDecisions = [...decisions.filter((_, index) => !retired.has(index)), ...added];
  if (nextDecisions.length === 0) {
    return { ok: false, error: "The first handoff needs at least one decision (--decision \"…\" --why \"…\")." };
  }
  if (nextDecisions.length > MAX_HANDOFF_ITEMS) {
    return { ok: false, error: tooMany("decisions", nextDecisions.length,
      `Replace an old one instead (--replaces "D1"), or leave one out. Decisions: ${listDecisions(decisions)}. The full decision ledger comes in M2.`) };
  }

  // Sources: every ref a decision cites, the prior sources, then this session.
  const referenced = new Set(nextDecisions.flatMap((item) => item.sourceRefs ?? []));
  const priorSources = (prior?.sources ?? []).filter((item) => item.ref !== sessionSource.ref);
  let sources = [...priorSources, sessionSource];
  while (sources.length > MAX_HANDOFF_ITEMS) {
    const drop = sources.findIndex((item) => item !== sessionSource && item.kind !== "capture" && !referenced.has(item.ref));
    if (drop < 0) break;
    sources = sources.filter((_, index) => index !== drop);
  }
  if (sources.length > MAX_HANDOFF_ITEMS) {
    return { ok: false, error: tooMany("sources", sources.length, "Replace an older decision so its source can go.") };
  }

  const constraints = mergeUnique(prior?.constraints ?? [], cleanList(seal.constraints));
  if (constraints.length > MAX_HANDOFF_ITEMS) {
    return { ok: false, error: tooMany("constraints", constraints.length, "Constraints are only added here; ask the builder which one to retire.") };
  }
  // A new goal is new work: the old goal's completed, unverified, and blocker lines do not
  // carry over unless this save restates them (first Mac re-run, October 8, 2026: a CHANGELOG
  // save kept "finish CONTRIBUTING.md" and its stale lines). Decisions and constraints still carry.
  const goalChanged = Boolean(prior && newGoal && newGoal !== prior.goal);
  const listOrPrior = (value: unknown, fallback: string[]) => cleanList(value) ?? (goalChanged ? [] : fallback);
  const proposal = {
    schemaVersion: HANDOFF_PROPOSAL_SCHEMA_VERSION,
    goal,
    constraints,
    decisions: nextDecisions,
    completed: listOrPrior(seal.completed, prior?.completed ?? []),
    unverified: listOrPrior(seal.unverified, prior?.unverified ?? []),
    blockers: listOrPrior(seal.blockers, prior?.blockers ?? []),
    nextAction,
    sources,
    repo: input.repo,
  };
  for (const field of ["completed", "unverified", "blockers"] as const) {
    if (proposal[field].length > MAX_HANDOFF_ITEMS) {
      return { ok: false, error: tooMany(field, proposal[field].length, "Keep the ones the next agent needs.") };
    }
  }
  const parsed = parseHandoffProposal(proposal);
  if (!parsed.ok) return parsed;
  return { ok: true, proposal: parsed.value };
}
