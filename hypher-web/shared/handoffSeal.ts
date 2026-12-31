/**
 * Zero-argument save: build a full version 1 proposal from what an agent
 * actually knows at the end of a session (changed decisions and why, and the
 * next action). The bridge carries forward the resumed decisions and sources,
 * adds a source for this session, and maps short decision references ("D2",
 * or a unique part of the text) to the exact prior text for `supersedes`.
 */
import {
  HANDOFF_PROPOSAL_SCHEMA_VERSION,
  knownFieldsV1,
  parseHandoffProposal,
  reattachUnknownFields,
  type HandoffDecision,
  type HandoffEvidence,
  type HandoffProposalRead,
  type HandoffProposalV1,
  type HandoffSource,
  type RepoSnapshot,
} from "./structuredHandoff";
import { noteText } from "./handoffNote";
import { labelBranchRules } from "./branchRule";
import { isCheckCommand } from "./checkCommand";

export const MAX_HANDOFF_ITEMS = 8;

/**
 * What an installed copy runs to update itself. `hypher init` from an installed copy finds itself
 * already at its own path and keeps the same version; the `@latest` fetch is what updates.
 */
export const CLI_UPDATE_COMMAND = "npx @litterthanlit/hypher-cli@latest init";

/** Why a save on top of a newer-format handoff is refused. One line; nothing was sent. */
export function readOnlyHandoffMessage(version: number): string {
  return `This handoff is format version ${version}, newer than this copy of Hypher can save over, so nothing was sent. Update with \`${CLI_UPDATE_COMMAND}\` in a terminal, then save again.`;
}

export type SealDecisionInput = { decision: string; why: string; replaces?: string };

/** A rule that no longer holds: its number (C2), its words, or a unique part of them, and why it goes. */
export type SealRetireInput = { constraint: string; why: string };

/** A check the agent ran: only the command text and its exit code, never output. */
export type SealEvidenceInput = { command: string; exitCode: number };

export type SealInput = {
  goal?: string;
  nextAction: string;
  decisions?: SealDecisionInput[];
  constraints?: string[];
  /** Rules for this branch's job only. Saved as constraints labeled with the branch. */
  branchRules?: string[];
  retireConstraints?: SealRetireInput[];
  completed?: string[];
  unverified?: string[];
  blockers?: string[];
  evidence?: SealEvidenceInput[];
};

type Result = { ok: true; proposal: HandoffProposalV1; retired: SealRetireInput[] } | { ok: false; error: string };

function clean(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function cleanList(values: unknown): string[] | undefined {
  if (!Array.isArray(values)) return undefined;
  return values.map(clean).filter(Boolean);
}

function numbered(letter: "C" | "D", texts: string[]): string {
  return texts.map((text, index) => `${letter}${index + 1} "${text}"`).join(", ");
}

/** The prior decisions, numbered the way the note and error messages show them. */
export function listDecisions(decisions: HandoffDecision[]): string {
  return numbered("D", decisions.map((item) => item.decision));
}

type Reference = { ok: true; index: number } | { ok: false; error: string };

/**
 * Resolve a short reference to one prior decision: "D2", the exact text, or a
 * unique case-insensitive part of it.
 */
export function resolveDecisionReference(
  decisions: HandoffDecision[],
  reference: string
): Reference {
  return resolveReference("D", decisions.map((item) => item.decision), reference, {
    one: "earlier decision", list: "Decisions", none: "There are no earlier decisions to replace.",
  });
}

function resolveReference(
  letter: "C" | "D",
  texts: string[],
  reference: string,
  words: { one: string; list: string; none: string }
): Reference {
  const ref = reference.trim();
  const byNumber = ref.match(/^([CD])(\d+)$/i);
  if (byNumber && byNumber[1].toUpperCase() === letter) {
    const index = Number(byNumber[2]) - 1;
    if (index >= 0 && index < texts.length) return { ok: true, index };
  }
  const lower = ref.toLowerCase();
  const exact = texts.findIndex((text) => text.toLowerCase() === lower);
  if (exact >= 0) return { ok: true, index: exact };
  const partial = texts.flatMap((text, index) => (lower.length >= 3 && text.toLowerCase().includes(lower) ? [index] : []));
  if (partial.length === 1) return { ok: true, index: partial[0] };
  const known = texts.length ? ` ${words.list}: ${numbered(letter, texts)}.` : ` ${words.none}`;
  return {
    ok: false,
    error: partial.length > 1
      ? `"${ref}" matches ${partial.length} ${words.one}s; use its number.${known}`
      : `No ${words.one} matches "${ref}".${known}`,
  };
}

/** The prior constraints without the ones this save retires. */
function withoutRetired(prior: string[], retire: SealRetireInput[]): { ok: true; constraints: string[]; retired: SealRetireInput[] } | { ok: false; error: string } {
  const retired = new Map<number, string>();
  for (const raw of retire) {
    const reference = clean(raw?.constraint);
    if (!reference) {
      if (clean(raw?.why)) return { ok: false, error: namelessRetirement(clean(raw.why)) };
      continue;
    }
    if (!clean(raw.why)) return { ok: false, error: whyRetire(reference) };
    const found = resolveReference("C", prior, reference, { one: "constraint", list: "Constraints", none: "There are no constraints to retire." });
    if (!found.ok) return found;
    if (retired.has(found.index)) return { ok: false, error: `"${prior[found.index]}" is retired twice.` };
    retired.set(found.index, clean(raw.why));
  }
  return {
    ok: true,
    constraints: prior.filter((_, index) => !retired.has(index)),
    retired: [...retired].map(([index, why]) => ({ constraint: prior[index], why })),
  };
}

/** (Exported so the ledger seal asks in the same words.) */
export function whyRetire(reference: string): string {
  return `Say why "${reference}" no longer holds (--why "…" right after --retire-constraint).`;
}

/**
 * The decisions, and the rules to retire, as an agent sends them in JSON or as tool arguments. `record_ops`
 * calls the same things `text`, `reason` and `id`, so those names are read too: an entry under the
 * other tool's names was once dropped while the save said "Saved".
 */
export function sealDecisions(value: unknown): Array<{ decision: string; why: string; replaces?: string }> {
  return (Array.isArray(value) ? value : []).map((item) => ({
    decision: clean(item?.decision) || clean(item?.text),
    why: clean(item?.why) || clean(item?.reason),
    ...(clean(item?.replaces) ? { replaces: clean(item.replaces) } : {}),
  }));
}

export function sealRetirements(value: unknown): SealRetireInput[] | undefined {
  return Array.isArray(value) ? value.map((item) => ({
    constraint: clean(item?.constraint) || clean(item?.id) || clean(item?.text),
    why: clean(item?.why) || clean(item?.reason),
  })) : undefined;
}

/** An entry with a reason and no words is a decision the agent thinks it saved. Say so; never drop it. */
export function namelessDecision(hint: string): string {
  return `A decision has no words (its reason is "${noteText(hint, 80)}"). Send it as { "decision": "…", "why": "…" } (in a shell, --decision "…" --why "…"). Nothing was saved.`;
}

export function namelessRetirement(why: string): string {
  return `A rule to retire is not named (its reason is "${noteText(why, 80)}"). Send it as { "constraint": "c-3, or its words", "why": "…" } (in a shell, --retire-constraint "…" --why "…"). Nothing was saved.`;
}

/**
 * The words saved with a handoff that retired rules. The proposal holds only the rules that still stand, so
 * this is where what went and why is kept. Undefined when nothing was retired, and the server writes its own.
 */
export function retiredRulesBody(nextAction: string, retired: SealRetireInput[]): string | undefined {
  if (!retired.length) return undefined;
  return [`Next: ${nextAction}`, ...retired.map((rule) => `Retired rule: "${rule.constraint}". Why: ${rule.why}`)].join("\n");
}

/** Said to the agent after a save, so a rule named by a few words is seen in full. Empty when nothing was retired. */
export function describeRetired(retired: SealRetireInput[]): string {
  return retired.length ? `Retired: ${retired.map((rule) => `"${noteText(rule.constraint, 280)}"`).join(", ")}.` : "";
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

const MAX_EVIDENCE_COMMAND = 300;
const TREE_HASH = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/**
 * The checks this save reports, bound to the tree at the save, as agent
 * reports. The order given is kept; a command listed twice keeps its last entry.
 * (Exported so the ledger seal checks them the same way.)
 */
export function evidenceFromSeal(
  raw: unknown,
  tree: string | null | undefined,
  now: number
): { ok: true; items: HandoffEvidence[] } | { ok: false; error: string } {
  if (raw === undefined || raw === null) return { ok: true, items: [] };
  if (!Array.isArray(raw)) return { ok: false, error: "evidence must be a list of { command, exitCode }." };
  const reported: Array<{ command: string; exitCode: number }> = [];
  for (const item of raw) {
    const entry = (item ?? {}) as { command?: unknown; exitCode?: unknown };
    const command = clean(entry.command);
    if (!command) return { ok: false, error: "Each evidence entry needs a command (in a shell, --evidence \"<command>=<exit code>\")." };
    if (/[\r\n\u2028\u2029]/.test(command)) return { ok: false, error: `Evidence command "${command.replace(/\s+/g, " ").slice(0, 40)}…" must be one line.` };
    if (command.length > MAX_EVIDENCE_COMMAND) {
      return { ok: false, error: `Evidence command "${command.slice(0, 40)}…" is ${command.length} characters; the limit is ${MAX_EVIDENCE_COMMAND}.` };
    }
    const exitCode = entry.exitCode;
    if (typeof exitCode !== "number" || !Number.isInteger(exitCode) || exitCode < 0 || exitCode > 255) {
      return { ok: false, error: `The exit code for evidence "${command}" must be a whole number from 0 to 255.` };
    }
    reported.push({ command, exitCode });
  }
  if (reported.length === 0) return { ok: true, items: [] };
  if (!tree || !TREE_HASH.test(tree)) {
    return { ok: false, error: "Hypher could not read the working tree, so it cannot record the checks against it." };
  }
  const seen = new Set<string>();
  const latest = [...reported].reverse().filter((item) => !seen.has(item.command) && seen.add(item.command)).reverse();
  return {
    ok: true,
    items: latest.map((item) => ({ command: item.command, exitCode: item.exitCode, tree, capturedBy: "agent" as const, capturedAt: now })),
  };
}

function tooMany(field: string, count: number, hint: string): string {
  return `A handoff keeps at most ${MAX_HANDOFF_ITEMS} ${field}; this one would have ${count}. ${hint}`;
}

/**
 * Carry rule: a save sends what it knows plus what it was handed, unchanged. Fields of the prior
 * handoff that this code does not know are re-attached as they were: the top-level ones always,
 * and those on a decision, source, or evidence item for as long as that item is carried forward.
 * They leave with the item when it is replaced or dropped, because its owner was removed on
 * purpose. Nothing this code did not read is invented or edited, and `repo` is replaced. The
 * known fields are built only from the seal input and checked by the strict parser; the carried
 * ones are not checked here, and the server refuses by name what it does not accept. A prior
 * newer than version 1 is read-only: the save is refused.
 *
 * @param prior the proposal this session resumed from (null for the first handoff)
 * @param sessionRef a unique label for this session, used as its source
 */
export function buildSealProposal(input: {
  prior: HandoffProposalRead | null;
  seal: SealInput;
  repo: RepoSnapshot;
  sessionRef: string;
  /** The plain working-tree hash at the save. `repo.dirtyFingerprint` carries it only when dirty. */
  tree?: string | null;
  /** The save time, stamped on evidence. Defaults to now. */
  now?: number;
  /** Hook-captured checks from the local evidence buffer (never from agent input). */
  hookEvidence?: HandoffEvidence[];
}): Result {
  const { prior, seal } = input;
  if (prior && prior.schemaVersion !== HANDOFF_PROPOSAL_SCHEMA_VERSION) {
    return { ok: false, error: readOnlyHandoffMessage(prior.schemaVersion) };
  }
  const nextAction = clean(seal.nextAction);
  if (!nextAction) return { ok: false, error: "The next action is required: nextAction (in a shell, --next \"…\")." };
  const newGoal = clean(seal.goal);
  const goal = newGoal || prior?.goal || "";
  if (!goal) return { ok: false, error: "The first handoff in this repository needs a goal: one sentence on what the work is for. Pass goal (in a shell, --goal \"…\") and save again." };

  const sessionSource: HandoffSource = { ref: clean(input.sessionRef).slice(0, 280), kind: "agent_report" };
  const PLACEHOLDER_DECISION = "No decision recorded in the ledger yet.";
  const decisions: HandoffDecision[] = (prior?.decisions ?? []).map((item) => ({ ...item }));
  const retired = new Set<number>();
  const added: HandoffDecision[] = [];
  for (const raw of seal.decisions ?? []) {
    const decision = clean(raw.decision);
    const reason = clean(raw.why);
    if (!decision) {
      if (reason || clean(raw.replaces)) return { ok: false, error: namelessDecision(reason || clean(raw.replaces)) };
      continue;
    }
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
  const carriedDecisions = decisions.filter(
    (item, index) => !retired.has(index) && !(added.length > 0 && item.decision === PLACEHOLDER_DECISION),
  );
  const nextDecisions = [...carriedDecisions, ...added];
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
    if (drop < 0) {
      // A progress-only save can keep a full set of protected sources. A
      // new decision must still cite this session and cannot use this fallback.
      if (!referenced.has(sessionSource.ref)) sources = priorSources;
      break;
    }
    sources = sources.filter((_, index) => index !== drop);
  }
  if (sources.length > MAX_HANDOFF_ITEMS) {
    return { ok: false, error: tooMany("sources", sources.length, "Replace an older decision so its source can go.") };
  }

  const standing = withoutRetired(prior?.constraints ?? [], seal.retireConstraints ?? []);
  if (!standing.ok) return standing;
  const branchRules = labelBranchRules(cleanList(seal.branchRules) ?? [], input.repo.branch);
  if (!branchRules.ok) return branchRules;
  const constraints = mergeUnique(standing.constraints, [...(cleanList(seal.constraints) ?? []), ...branchRules.constraints]);
  const kept = new Set(constraints.map((text) => text.toLowerCase()));
  const conflict = standing.retired.find((item) => kept.has(item.constraint.toLowerCase()));
  if (conflict) return { ok: false, error: `Cannot retire and keep "${conflict.constraint}" in the same save.` };
  if (constraints.length > MAX_HANDOFF_ITEMS) {
    return { ok: false, error: tooMany("constraints", constraints.length,
      `Retire one that no longer holds (--retire-constraint "C1" --why "…"), or ask the builder which one can go. Constraints: ${numbered("C", standing.constraints)}.`) };
  }
  // A new goal is new work: the old goal's completed, unverified, and blocker lines do not
  // carry over unless this save restates them (first Mac re-run, October 8, 2026: a CHANGELOG
  // save kept "finish CONTRIBUTING.md" and its stale lines). Decisions and constraints still carry.
  const goalChanged = Boolean(prior && newGoal && newGoal !== prior.goal);
  const listOrPrior = (value: unknown, fallback: string[]) => cleanList(value) ?? (goalChanged ? [] : fallback);
  // Evidence follows the goal rule: kept while the goal holds, dropped when it changes. Hook-captured
  // entries take precedence over duplicate agent reports for the same command; this save's entries come
  // first, then earlier ones, so the list runs newest first; beyond eight, the oldest go.
  const reported = evidenceFromSeal(seal.evidence, input.tree, input.now ?? Date.now());
  if (!reported.ok) return reported;
  if (reported.items.length > MAX_HANDOFF_ITEMS) {
    return { ok: false, error: tooMany("evidence entries", reported.items.length, "Report the checks the next agent needs.") };
  }
  const hooked = (input.hookEvidence ?? []).filter((item) => item.capturedBy === "hook");
  const seenCommands = new Set<string>();
  const fresh: HandoffEvidence[] = [];
  // The hook's record wins over an agent's report of the same check, but only about the same files.
  const rerun = new Set(reported.items.map((item) => item.command));
  for (const item of [...hooked, ...reported.items]) {
    if (seenCommands.has(item.command)) continue;
    if (item.capturedBy === "hook" && rerun.has(item.command) && input.tree && item.tree !== input.tree) continue;
    seenCommands.add(item.command);
    fresh.push(item);
  }
  // A prior handoff may contain hooks accepted by an older client. Never re-send those
  // outside the current allowlist, even when the goal and repository are unchanged.
  const carried = goalChanged ? [] : (prior?.evidence ?? []).filter((item) =>
    !seenCommands.has(item.command) && (item.capturedBy !== "hook" || isCheckCommand(item.command))
  );
  const evidence = [...fresh, ...carried].slice(0, MAX_HANDOFF_ITEMS);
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
    ...(evidence.length ? { evidence } : {}),
  };
  for (const field of ["completed", "unverified", "blockers"] as const) {
    if (proposal[field].length > MAX_HANDOFF_ITEMS) {
      return { ok: false, error: tooMany(field, proposal[field].length, "Keep the ones the next agent needs.") };
    }
  }
  // The strict parser sees only the fields this code knows; the carried ones go back afterwards.
  const sendable = knownFieldsV1(proposal);
  if (!sendable) return { ok: false, error: readOnlyHandoffMessage(proposal.schemaVersion) };
  const parsed = parseHandoffProposal(sendable);
  if (!parsed.ok) return parsed;
  return { ok: true, proposal: reattachUnknownFields(parsed.value, { ...prior, ...proposal }), retired: standing.retired };
}
