/**
 * Versioned handoff proposal for an explicit agent switch.
 * Hypher validates and stores the note. It does not transfer files.
 */
import { noteText } from "./handoffNote";
import { findSecretInValue } from "./secretScan";

export const HANDOFF_PROPOSAL_SCHEMA_VERSION = 1 as const;

const MAX_ITEMS = 8;
const MAX_SHORT = 280;
const MAX_GOAL = 600;
const MAX_KEY = 200;
const MAX_BRANCH = 200;
const MAX_COMMIT = 80;
const MAX_DESTINATION = 80;
const MAX_REASON = 500;
const MAX_COMMAND = 300;

const PROPOSAL_KEYS = new Set([
  "schemaVersion",
  "goal",
  "constraints",
  "decisions",
  "completed",
  "unverified",
  "blockers",
  "nextAction",
  "sources",
  "repo",
  "evidence",
]);

const EVIDENCE_KEYS = new Set(["command", "exitCode", "tree", "capturedBy", "capturedAt"]);

export type RepoSnapshot = {
  repository?: string;
  branch: string;
  commit: string;
  dirty: boolean;
  worktreePath?: string;
  dirtyFingerprint?: string;
};

/**
 * A note without an active Git baseline, including initial web context and a project
 * whose branches have all been closed. Never treated as a real branch or commit SHA.
 */
export const UNOBSERVED_GIT_REF = "unobserved" as const;

export function isUnobservedRepoSnapshot(
  repo: Pick<RepoSnapshot, "branch" | "commit"> | null | undefined
): boolean {
  if (!repo) return true;
  const commit = typeof repo.commit === "string" ? repo.commit.trim().toLowerCase() : "";
  return !commit || commit === UNOBSERVED_GIT_REF || /^0{7,64}$/.test(commit);
}

export type HandoffDecision = {
  decision: string;
  reason: string;
  status?: "reported" | "approved";
  sourceRefs?: string[];
  supersedes?: string;
};

export type HandoffSource = {
  ref: string;
  label?: string;
  kind?: "agent_report" | "capture" | "agent_event";
  sourceId?: string;
};

/**
 * A check an agent reports it ran: the command text and its exit code, bound
 * to the working-tree hash at the save. Never output, never file contents. An
 * agent report, not a captured result: Hypher does not run the command.
 */
export type HandoffEvidence = {
  command: string;
  exitCode: number;
  /** The working-tree hash (40 or 64 lowercase hex) at the save. */
  tree: string;
  /** `hook` is reserved for Baton M3 and refused until then: only `agent` is accepted. */
  capturedBy: "agent" | "hook";
  /** Milliseconds since the epoch. */
  capturedAt: number;
};

export type HandoffProposalV1 = {
  schemaVersion: typeof HANDOFF_PROPOSAL_SCHEMA_VERSION;
  goal: string;
  constraints: string[];
  decisions: HandoffDecision[];
  completed: string[];
  unverified: string[];
  blockers: string[];
  nextAction: string;
  sources: HandoffSource[];
  repo: RepoSnapshot;
  /** Optional, newest first, at most 8. Absent on handoffs saved before evidence existed. */
  evidence?: HandoffEvidence[];
};

export type StructuredHandoffHead = {
  projectId: string;
  revision: number;
  idempotencyKey: string;
  proposal: HandoffProposalV1;
  source: string;
  savedAt: number;
};

export type HandoffDeliveryReceipt = {
  projectId: string;
  revision: number;
  destination: string;
  result: "prepared" | "failed";
  reason?: string;
  repoWarning?: string;
  createdAt: number;
};

type Fail = {
  ok: false;
  status: 400 | 409;
  code: "invalid" | "duplicate" | "stale-revision" | "wrong-project" | "failed-delivery" | "no-handoff";
  error: string;
};

export const HANDOFF_PROPOSAL_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [
    "schemaVersion",
    "goal",
    "constraints",
    "decisions",
    "completed",
    "unverified",
    "blockers",
    "nextAction",
    "sources",
    "repo",
  ],
  properties: {
    schemaVersion: { type: "integer", const: 1 },
    goal: { type: "string" },
    constraints: { type: "array", items: { type: "string" } },
    decisions: {
      type: "array",
      minItems: 1,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["decision", "reason"],
        properties: {
          decision: { type: "string" },
          reason: { type: "string" },
          status: { type: "string", enum: ["reported", "approved"] },
          sourceRefs: { type: "array", minItems: 1, items: { type: "string" } },
          supersedes: { type: "string" },
        },
      },
    },
    completed: { type: "array", items: { type: "string" } },
    unverified: { type: "array", items: { type: "string" } },
    blockers: { type: "array", items: { type: "string" } },
    nextAction: { type: "string" },
    sources: {
      type: "array",
      minItems: 1,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["ref"],
        properties: {
          ref: { type: "string" },
          label: { type: "string" },
          kind: { type: "string", enum: ["agent_report", "capture", "agent_event"] },
          sourceId: { type: "string" },
        },
      },
    },
    repo: {
      type: "object",
      additionalProperties: false,
      required: ["branch", "commit", "dirty"],
      properties: {
        repository: { type: "string" },
        branch: { type: "string" },
        commit: { type: "string" },
        dirty: { type: "boolean" },
        worktreePath: { type: "string" },
        dirtyFingerprint: { type: "string" },
      },
      description: "Working-tree metadata. This snapshot does not include file contents.",
    },
    evidence: {
      type: "array",
      maxItems: MAX_ITEMS,
      description: "Optional. Checks you ran, newest first: the command text and its exit code, bound to the working-tree hash at the save. An agent report; Hypher does not run it. Never include output or file contents.",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["command", "exitCode", "tree", "capturedBy", "capturedAt"],
        properties: {
          command: { type: "string", maxLength: MAX_COMMAND, description: "One line." },
          exitCode: { type: "integer", minimum: 0, maximum: 255 },
          tree: { type: "string", pattern: "^([0-9a-f]{40}|[0-9a-f]{64})$", description: "Working-tree hash at the save: the same hash as repo.dirtyFingerprint, without the tree: prefix, and also when the tree is clean." },
          capturedBy: { type: "string", enum: ["agent"] },
          capturedAt: { type: "integer", minimum: 1, description: "Milliseconds since the epoch." },
        },
      },
    },
  },
} as const;

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function unknownKey(value: Record<string, unknown>, allowed: Set<string>): string | null {
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) return key;
  }
  return null;
}

function shortText(
  value: unknown,
  field: string,
  max: number
): { ok: true; value: string } | { ok: false; error: string } {
  if (typeof value !== "string") return { ok: false, error: `${field} must be a string` };
  const cleaned = value.trim();
  if (!cleaned) return { ok: false, error: `${field} is required` };
  if (cleaned.length > max) return { ok: false, error: `${field} is too long` };
  return { ok: true, value: cleaned };
}

function stringList(
  value: unknown,
  field: string,
  min: number
): { ok: true; value: string[] } | { ok: false; error: string } {
  if (!Array.isArray(value)) return { ok: false, error: `${field} must be an array` };
  if (value.length > MAX_ITEMS) return { ok: false, error: `${field} has too many items` };
  if (value.length < min) return { ok: false, error: `${field} is required` };
  const items: string[] = [];
  for (const item of value) {
    const parsed = shortText(item, field, MAX_SHORT);
    if (!parsed.ok) return parsed;
    items.push(parsed.value);
  }
  return { ok: true, value: items };
}

/**
 * A repository as an agent names it, without a login or query, which can hold a token. `git@` alone is a
 * plain SSH user and stays, so an ordinary address, owner/repo, or a bare name comes back unchanged.
 */
export function withoutRepoLogin(repository: string): string {
  return repository.trim()
    .replace(/(^|[a-z][a-z0-9+.-]*:\/\/)(?!git@[^@/?#]*(?:[/?#]|$))[^/?#]*@/gi, "$1")
    .replace(/^([^?#]*\/[^?#]*)[?#][\s\S]*$/, "$1");
}

/** For a snapshot saved before logins were dropped on the way in, wherever it is shown or saved again. */
export function snapshotWithoutLogin<T extends { repository?: string }>(repo: T): T {
  return repo.repository ? { ...repo, repository: withoutRepoLogin(repo.repository) } : repo;
}

export function parseRepoSnapshot(
  value: unknown
): { ok: true; value: RepoSnapshot } | { ok: false; error: string } {
  if (!isObject(value)) return { ok: false, error: "repo must be an object" };
  const extra = unknownKey(value, new Set(["repository", "branch", "commit", "dirty", "worktreePath", "dirtyFingerprint"]));
  if (extra) return { ok: false, error: `repo.${extra} is not allowed` };
  const branch = shortText(value.branch, "repo.branch", MAX_BRANCH);
  if (!branch.ok) return branch;
  const commit = shortText(value.commit, "repo.commit", MAX_COMMIT);
  if (!commit.ok) return commit;
  if (typeof value.dirty !== "boolean") return { ok: false, error: "repo.dirty must be a boolean" };
  const result: RepoSnapshot = { branch: branch.value, commit: commit.value, dirty: value.dirty };
  for (const field of ["repository", "worktreePath", "dirtyFingerprint"] as const) {
    if (value[field] === undefined) continue;
    const parsed = shortText(value[field], `repo.${field}`, field === "worktreePath" ? 1_000 : MAX_SHORT);
    if (!parsed.ok) return parsed;
    result[field] = field === "repository" ? withoutRepoLogin(parsed.value) : parsed.value;
  }
  return { ok: true, value: result };
}

const TREE_HASH = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

export function parseEvidence(
  value: unknown
): { ok: true; value: HandoffEvidence[] } | { ok: false; error: string } {
  if (!Array.isArray(value)) return { ok: false, error: "evidence must be an array" };
  if (value.length > MAX_ITEMS) return { ok: false, error: "evidence has too many items" };
  const items: HandoffEvidence[] = [];
  for (const item of value) {
    if (!isObject(item)) return { ok: false, error: "evidence must be objects" };
    const extra = unknownKey(item, EVIDENCE_KEYS);
    if (extra) return { ok: false, error: `evidence.${extra} is not allowed` };
    const command = shortText(item.command, "evidence.command", MAX_COMMAND);
    if (!command.ok) return command;
    if (/[\r\n\u2028\u2029]/.test(command.value)) return { ok: false, error: "evidence.command must be one line" };
    if (typeof item.exitCode !== "number" || !Number.isInteger(item.exitCode) || item.exitCode < 0 || item.exitCode > 255) {
      return { ok: false, error: "evidence.exitCode must be a whole number from 0 to 255" };
    }
    if (typeof item.tree !== "string" || !TREE_HASH.test(item.tree)) {
      return { ok: false, error: "evidence.tree must be a 40 or 64 character lowercase hex hash" };
    }
    if (item.capturedBy !== "agent" && item.capturedBy !== "hook") {
      return { ok: false, error: "evidence.capturedBy must be agent or hook" };
    }
    if (typeof item.capturedAt !== "number" || !Number.isInteger(item.capturedAt) || item.capturedAt < 1) {
      return { ok: false, error: "evidence.capturedAt must be a positive whole number of milliseconds" };
    }
    items.push({ command: command.value, exitCode: item.exitCode, tree: item.tree, capturedBy: item.capturedBy, capturedAt: item.capturedAt });
  }
  return { ok: true, value: items };
}

const PLACEHOLDER_PREFIX = "FILL:";

function isPlaceholder(value: string | undefined): boolean {
  return typeof value === "string" && value.trim().startsWith(PLACEHOLDER_PREFIX);
}

/** First field of a parsed proposal that still holds a template `FILL:` placeholder. */
export function findHandoffPlaceholder(proposal: HandoffProposalV1): string | null {
  if (isPlaceholder(proposal.goal)) return "goal";
  for (const field of ["constraints", "completed", "unverified", "blockers"] as const) {
    if (proposal[field].some(isPlaceholder)) return field;
  }
  for (const item of proposal.decisions) {
    if (isPlaceholder(item.decision)) return "decisions.decision";
    if (isPlaceholder(item.reason)) return "decisions.reason";
    if (isPlaceholder(item.supersedes)) return "decisions.supersedes";
    if (item.sourceRefs?.some(isPlaceholder)) return "decisions.sourceRefs";
  }
  if (isPlaceholder(proposal.nextAction)) return "nextAction";
  for (const item of proposal.sources) {
    if (isPlaceholder(item.ref)) return "sources.ref";
    if (isPlaceholder(item.label)) return "sources.label";
    if (isPlaceholder(item.sourceId)) return "sources.sourceId";
  }
  for (const field of ["repository", "branch", "commit", "worktreePath", "dirtyFingerprint"] as const) {
    if (isPlaceholder(proposal.repo[field])) return `repo.${field}`;
  }
  if (proposal.evidence?.some((item) => isPlaceholder(item.command))) return "evidence.command";
  return null;
}

/**
 * Validate a proposal. New writes reject template `FILL:` placeholders; pass
 * `allowPlaceholders` only to re-read rows stored before that guard existed.
 */
export function parseHandoffProposal(
  value: unknown,
  options: { allowPlaceholders?: boolean } = {}
): { ok: true; value: HandoffProposalV1 } | { ok: false; error: string } {
  if (!isObject(value)) return { ok: false, error: "proposal must be an object" };
  const extra = unknownKey(value, PROPOSAL_KEYS);
  if (extra) return { ok: false, error: `proposal.${extra} is not allowed` };
  if (value.schemaVersion !== HANDOFF_PROPOSAL_SCHEMA_VERSION) {
    return { ok: false, error: "proposal.schemaVersion must be 1" };
  }
  const goal = shortText(value.goal, "goal", MAX_GOAL);
  if (!goal.ok) return goal;
  const constraints = stringList(value.constraints, "constraints", 0);
  if (!constraints.ok) return constraints;
  const completed = stringList(value.completed, "completed", 0);
  if (!completed.ok) return completed;
  const unverified = stringList(value.unverified, "unverified", 0);
  if (!unverified.ok) return unverified;
  const blockers = stringList(value.blockers, "blockers", 0);
  if (!blockers.ok) return blockers;
  const nextAction = shortText(value.nextAction, "nextAction", MAX_SHORT);
  if (!nextAction.ok) return nextAction;
  if (!Array.isArray(value.decisions)) return { ok: false, error: "decisions must be an array" };
  if (value.decisions.length === 0) return { ok: false, error: "decisions is required" };
  if (value.decisions.length > MAX_ITEMS) {
    return {
      ok: false,
      error: `A handoff keeps at most ${MAX_ITEMS} decisions; this one has ${value.decisions.length}. Replace an old one (name it in supersedes) or leave one out. The decision ledger comes in M2.`,
    };
  }
  const decisions: HandoffDecision[] = [];
  for (const item of value.decisions) {
    if (!isObject(item)) return { ok: false, error: "decisions must be objects" };
    const decisionExtra = unknownKey(item, new Set(["decision", "reason", "status", "sourceRefs", "supersedes"]));
    if (decisionExtra) return { ok: false, error: `decisions.${decisionExtra} is not allowed` };
    const decision = shortText(item.decision, "decisions.decision", MAX_SHORT);
    if (!decision.ok) return decision;
    const reason = shortText(item.reason, "decisions.reason", MAX_SHORT);
    if (!reason.ok) return reason;
    const entry: HandoffDecision = { decision: decision.value, reason: reason.value };
    if (item.status !== undefined) {
      if (item.status !== "reported" && item.status !== "approved") return { ok: false, error: "decisions.status is invalid" };
      entry.status = item.status;
    }
    if (item.sourceRefs !== undefined) {
      const sourceRefs = stringList(item.sourceRefs, "decisions.sourceRefs", 1);
      if (!sourceRefs.ok) return sourceRefs;
      entry.sourceRefs = sourceRefs.value;
    }
    if (item.supersedes !== undefined) {
      const supersedes = shortText(item.supersedes, "decisions.supersedes", MAX_SHORT);
      if (!supersedes.ok) return supersedes;
      entry.supersedes = supersedes.value;
    }
    decisions.push(entry);
  }
  if (new Set(decisions.map((item) => item.decision.toLowerCase())).size !== decisions.length) {
    return { ok: false, error: "decisions.decision must be unique" };
  }
  if (!Array.isArray(value.sources)) return { ok: false, error: "sources must be an array" };
  if (value.sources.length === 0) return { ok: false, error: "sources is required" };
  if (value.sources.length > MAX_ITEMS) return { ok: false, error: "sources has too many items" };
  const sources: HandoffSource[] = [];
  for (const item of value.sources) {
    if (!isObject(item)) return { ok: false, error: "sources must be objects" };
    const sourceExtra = unknownKey(item, new Set(["ref", "label", "kind", "sourceId"]));
    if (sourceExtra) return { ok: false, error: `sources.${sourceExtra} is not allowed` };
    const ref = shortText(item.ref, "sources.ref", MAX_SHORT);
    if (!ref.ok) return ref;
    const source: HandoffSource = { ref: ref.value };
    if (item.label !== undefined) {
      const label = shortText(item.label, "sources.label", MAX_SHORT);
      if (!label.ok) return label;
      source.label = label.value;
    }
    if (item.kind !== undefined) {
      if (item.kind !== "agent_report" && item.kind !== "capture" && item.kind !== "agent_event") {
        return { ok: false, error: "sources.kind is invalid" };
      }
      source.kind = item.kind;
    }
    if (item.sourceId !== undefined) {
      const sourceId = shortText(item.sourceId, "sources.sourceId", MAX_SHORT);
      if (!sourceId.ok) return sourceId;
      source.sourceId = sourceId.value;
    }
    if ((source.kind === "capture" || source.kind === "agent_event") !== Boolean(source.sourceId)) {
      return { ok: false, error: "Stored sources require a sourceId; agent reports cannot have one" };
    }
    sources.push(source);
  }
  const refs = new Set(sources.map((source) => source.ref));
  if (refs.size !== sources.length) return { ok: false, error: "sources.ref must be unique" };
  for (const decision of decisions) {
    if (decision.sourceRefs?.some((ref) => !refs.has(ref))) {
      return { ok: false, error: "decisions.sourceRefs must refer to proposal sources" };
    }
  }
  const repo = parseRepoSnapshot(value.repo);
  if (!repo.ok) return repo;
  let evidence: HandoffEvidence[] | undefined;
  if (value.evidence !== undefined) {
    const parsedEvidence = parseEvidence(value.evidence);
    if (!parsedEvidence.ok) return parsedEvidence;
    evidence = parsedEvidence.value;
  }
  const proposal: HandoffProposalV1 = {
    schemaVersion: 1,
    goal: goal.value,
    constraints: constraints.value,
    decisions,
    completed: completed.value,
    unverified: unverified.value,
    blockers: blockers.value,
    nextAction: nextAction.value,
    sources,
    repo: repo.value,
    ...(evidence !== undefined ? { evidence } : {}),
  };
  if (!options.allowPlaceholders) {
    const placeholder = findHandoffPlaceholder(proposal);
    if (placeholder) return { ok: false, error: `${placeholder} still contains a FILL: placeholder` };
    // Saved text reaches every later session, so a secret is refused, never stored.
    const secret = findSecretInValue(proposal);
    if (secret) return { ok: false, error: `${secret.field} looks like ${secret.shape}. Remove it; Hypher never stores secrets.` };
  }
  return { ok: true, value: proposal };
}

/**
 * A handoff as a reader sees it. Reading checks the shape and types of the fields this code
 * knows, so a renderer can rely on them, and nothing else: caps, minimum counts, uniqueness,
 * cross-references, the `FILL:` guard, and the secret scan are write rules. A field this code does
 * not know stays on the object where it was found (the top level, a decision, a source, an
 * evidence item) and rides along at runtime; the type shows only the known fields. Reach the
 * unknown ones only through `knownFieldsV1` and `reattachUnknownFields`. Fields inside `repo` are
 * not kept: `repo` describes the tree now and is replaced at every save.
 */
export type HandoffProposalRead = Omit<HandoffProposalV1, "schemaVersion"> & {
  /** 1, or higher when a newer Hypher wrote it (see `readOnly` on the parse result). */
  schemaVersion: number;
};

const DECISION_KEYS = new Set(["decision", "reason", "status", "sourceRefs", "supersedes"]);
const SOURCE_KEYS = new Set(["ref", "label", "kind", "sourceId"]);
const REPO_KEYS = new Set(["repository", "branch", "commit", "dirty", "worktreePath", "dirtyFingerprint"]);

type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

/** Required text, trimmed, with no length cap. */
function readText(value: unknown, field: string): Parsed<string> {
  return shortText(value, field, Number.POSITIVE_INFINITY);
}

function readTextList(value: unknown, field: string): Parsed<string[]> {
  if (!Array.isArray(value)) return { ok: false, error: `${field} must be an array` };
  const items: string[] = [];
  for (const item of value) {
    const parsed = readText(item, field);
    if (!parsed.ok) return parsed;
    items.push(parsed.value);
  }
  return { ok: true, value: items };
}

/** The own fields of `value` that are not in `known`, in their original order. */
function unknownFieldsOf(value: Record<string, unknown>, known: Set<string>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(value).filter(([key]) => !known.has(key)));
}

function knownFieldsOnly(value: object, known: Set<string>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(value).filter(([key]) => known.has(key)));
}

function readRepo(value: unknown): Parsed<RepoSnapshot> {
  if (!isObject(value)) return { ok: false, error: "repo must be an object" };
  const branch = readText(value.branch, "repo.branch");
  if (!branch.ok) return branch;
  const commit = readText(value.commit, "repo.commit");
  if (!commit.ok) return commit;
  if (typeof value.dirty !== "boolean") return { ok: false, error: "repo.dirty must be a boolean" };
  const result: RepoSnapshot = { branch: branch.value, commit: commit.value, dirty: value.dirty };
  for (const field of ["repository", "worktreePath", "dirtyFingerprint"] as const) {
    if (value[field] === undefined) continue;
    const parsed = readText(value[field], `repo.${field}`);
    if (!parsed.ok) return parsed;
    result[field] = field === "repository" ? withoutRepoLogin(parsed.value) : parsed.value;
  }
  return { ok: true, value: result };
}

function readEvidence(value: unknown): Parsed<HandoffEvidence[]> {
  if (!Array.isArray(value)) return { ok: false, error: "evidence must be an array" };
  const items: HandoffEvidence[] = [];
  for (const item of value) {
    if (!isObject(item)) return { ok: false, error: "evidence must be objects" };
    const command = readText(item.command, "evidence.command");
    if (!command.ok) return command;
    if (typeof item.exitCode !== "number" || !Number.isFinite(item.exitCode)) {
      return { ok: false, error: "evidence.exitCode must be a number" };
    }
    const tree = readText(item.tree, "evidence.tree");
    if (!tree.ok) return tree;
    if (item.capturedBy !== "agent" && item.capturedBy !== "hook") {
      return { ok: false, error: "evidence.capturedBy must be agent or hook" };
    }
    if (typeof item.capturedAt !== "number" || !Number.isFinite(item.capturedAt)) {
      return { ok: false, error: "evidence.capturedAt must be a number" };
    }
    items.push({
      command: command.value,
      exitCode: item.exitCode,
      tree: tree.value,
      capturedBy: item.capturedBy,
      capturedAt: item.capturedAt,
      ...unknownFieldsOf(item, EVIDENCE_KEYS),
    });
  }
  return { ok: true, value: items };
}

/**
 * Read a handoff leniently: the reader of a stored handoff, which must not refuse a note because
 * a newer Hypher wrote a field, a longer list, or a longer line than this code would. For any
 * input `parseHandoffProposal` accepts, the known fields come out equal. A `schemaVersion` above 1
 * parses but is flagged `readOnly`: the meaning may have changed, so a writer must not save over
 * it. A missing, non-integer, or below-1 `schemaVersion` is an error.
 */
export function parseHandoffProposalLenient(
  value: unknown
): { ok: true; value: HandoffProposalRead; readOnly: boolean } | { ok: false; error: string } {
  if (!isObject(value)) return { ok: false, error: "proposal must be an object" };
  const schemaVersion = value.schemaVersion;
  if (typeof schemaVersion !== "number" || !Number.isInteger(schemaVersion) || schemaVersion < 1) {
    return { ok: false, error: "proposal.schemaVersion must be a whole number, 1 or higher" };
  }
  const goal = readText(value.goal, "goal");
  if (!goal.ok) return goal;
  const constraints = readTextList(value.constraints, "constraints");
  if (!constraints.ok) return constraints;
  const completed = readTextList(value.completed, "completed");
  if (!completed.ok) return completed;
  const unverified = readTextList(value.unverified, "unverified");
  if (!unverified.ok) return unverified;
  const blockers = readTextList(value.blockers, "blockers");
  if (!blockers.ok) return blockers;
  const nextAction = readText(value.nextAction, "nextAction");
  if (!nextAction.ok) return nextAction;
  if (!Array.isArray(value.decisions)) return { ok: false, error: "decisions must be an array" };
  const decisions: HandoffDecision[] = [];
  for (const item of value.decisions) {
    if (!isObject(item)) return { ok: false, error: "decisions must be objects" };
    const decision = readText(item.decision, "decisions.decision");
    if (!decision.ok) return decision;
    const reason = readText(item.reason, "decisions.reason");
    if (!reason.ok) return reason;
    const entry: HandoffDecision = { decision: decision.value, reason: reason.value };
    if (item.status !== undefined) {
      if (item.status !== "reported" && item.status !== "approved") return { ok: false, error: "decisions.status is invalid" };
      entry.status = item.status;
    }
    if (item.sourceRefs !== undefined) {
      const sourceRefs = readTextList(item.sourceRefs, "decisions.sourceRefs");
      if (!sourceRefs.ok) return sourceRefs;
      entry.sourceRefs = sourceRefs.value;
    }
    if (item.supersedes !== undefined) {
      const supersedes = readText(item.supersedes, "decisions.supersedes");
      if (!supersedes.ok) return supersedes;
      entry.supersedes = supersedes.value;
    }
    decisions.push({ ...entry, ...unknownFieldsOf(item, DECISION_KEYS) });
  }
  if (!Array.isArray(value.sources)) return { ok: false, error: "sources must be an array" };
  const sources: HandoffSource[] = [];
  for (const item of value.sources) {
    if (!isObject(item)) return { ok: false, error: "sources must be objects" };
    const ref = readText(item.ref, "sources.ref");
    if (!ref.ok) return ref;
    const source: HandoffSource = { ref: ref.value };
    if (item.label !== undefined) {
      const label = readText(item.label, "sources.label");
      if (!label.ok) return label;
      source.label = label.value;
    }
    if (item.kind !== undefined) {
      if (item.kind !== "agent_report" && item.kind !== "capture" && item.kind !== "agent_event") {
        return { ok: false, error: "sources.kind is invalid" };
      }
      source.kind = item.kind;
    }
    if (item.sourceId !== undefined) {
      const sourceId = readText(item.sourceId, "sources.sourceId");
      if (!sourceId.ok) return sourceId;
      source.sourceId = sourceId.value;
    }
    sources.push({ ...source, ...unknownFieldsOf(item, SOURCE_KEYS) });
  }
  const repo = readRepo(value.repo);
  if (!repo.ok) return repo;
  let evidence: HandoffEvidence[] | undefined;
  if (value.evidence !== undefined) {
    const read = readEvidence(value.evidence);
    if (!read.ok) return read;
    evidence = read.value;
  }
  const proposal: HandoffProposalRead = {
    schemaVersion,
    goal: goal.value,
    constraints: constraints.value,
    decisions,
    completed: completed.value,
    unverified: unverified.value,
    blockers: blockers.value,
    nextAction: nextAction.value,
    sources,
    repo: repo.value,
    ...(evidence !== undefined ? { evidence } : {}),
    ...unknownFieldsOf(value, PROPOSAL_KEYS),
  };
  return { ok: true, value: proposal, readOnly: schemaVersion > HANDOFF_PROPOSAL_SCHEMA_VERSION };
}

/**
 * A read handoff as version 1 with only the fields this code knows: unknown fields are dropped at
 * the top level and on each decision, source, and evidence item. Null above version 1, whose known
 * fields may no longer mean what they meant. What a writer sends to be checked by the strict parser.
 */
export function knownFieldsV1(read: HandoffProposalRead): HandoffProposalV1 | null {
  if (read.schemaVersion !== HANDOFF_PROPOSAL_SCHEMA_VERSION) return null;
  return {
    schemaVersion: HANDOFF_PROPOSAL_SCHEMA_VERSION,
    goal: read.goal,
    constraints: read.constraints,
    decisions: read.decisions.map((item) => knownFieldsOnly(item, DECISION_KEYS) as HandoffDecision),
    completed: read.completed,
    unverified: read.unverified,
    blockers: read.blockers,
    nextAction: read.nextAction,
    sources: read.sources.map((item) => knownFieldsOnly(item, SOURCE_KEYS) as HandoffSource),
    repo: knownFieldsOnly(read.repo, REPO_KEYS) as RepoSnapshot,
    ...(read.evidence ? { evidence: read.evidence.map((item) => knownFieldsOnly(item, EVIDENCE_KEYS) as HandoffEvidence) } : {}),
  };
}

/**
 * Put back, unchanged, the unknown fields `carrier` held: the top-level ones, and those of each
 * decision, source, and evidence item. `known` must be what a parse of `knownFieldsV1(carrier)`
 * returns, or any list built from it, with the same items in the same order: the fields go back
 * by position. Nothing is invented or edited.
 */
export function reattachUnknownFields<T extends HandoffProposalRead>(known: T, carrier: HandoffProposalRead): T {
  const back = <Item extends object>(items: Item[], from: object[] | undefined, keys: Set<string>): Item[] =>
    items.map((item, index) => {
      const owner = from?.[index];
      return isObject(owner) ? { ...item, ...unknownFieldsOf(owner, keys) } : item;
    });
  return {
    ...known,
    ...unknownFieldsOf(carrier as Record<string, unknown>, PROPOSAL_KEYS),
    decisions: back(known.decisions, carrier.decisions, DECISION_KEYS),
    sources: back(known.sources, carrier.sources, SOURCE_KEYS),
    ...(known.evidence ? { evidence: back(known.evidence, carrier.evidence, EVIDENCE_KEYS) } : {}),
  };
}

export function renderHandoffPacket(proposal: HandoffProposalV1): string {
  // Each field stays on its own line: a line break inside agent text must not start a line of Hypher's own.
  const say = (value: unknown) => noteText(value, 1000);
  const list = (values: string[]) => values.map(say).join("; ");
  const lines = [
    `Goal: ${say(proposal.goal)}`,
    proposal.constraints.length ? `Constraints: ${list(proposal.constraints)}` : "Constraints: none",
    "Decisions:",
    ...proposal.decisions.map((item) => `- ${item.status === "approved" ? "Approved" : "Agent-reported"}: ${say(item.decision)} — ${say(item.reason)}${item.sourceRefs?.length ? ` [${item.sourceRefs.map(say).join(", ")}]` : ""}${item.supersedes ? ` (supersedes: ${say(item.supersedes)})` : ""}`),
    proposal.completed.length ? `Agent-reported completed work: ${list(proposal.completed)}` : "Agent-reported completed work: none",
    proposal.unverified.length ? `Unverified: ${list(proposal.unverified)}` : "Unverified: none",
    proposal.blockers.length ? `Blockers: ${list(proposal.blockers)}` : "Blockers: none",
    ...(proposal.evidence?.length
      ? [`Evidence (agent reports against the tree at the save; Hypher did not run them): ${proposal.evidence.map((item) => `${say(item.command)} exited ${item.exitCode}`).join("; ")}`]
      : []),
    `Next action: ${say(proposal.nextAction)}`,
    "Sources:",
    ...proposal.sources.map((item) => `- ${item.kind === "capture" ? "Project capture" : item.kind === "agent_event" ? "Stored agent report" : "Agent-reported"}: ${item.label ? `${say(item.label)}: ` : ""}${say(item.ref)}`),
    `Repo: ${say(proposal.repo.repository ?? "identity unavailable")}, branch ${say(proposal.repo.branch)}, commit ${say(proposal.repo.commit)}, dirty ${proposal.repo.dirty}`,
    "Memory does not transfer code or uncommitted files.",
  ];
  return lines.join("\n");
}

export function compareRepoSnapshot(
  saved: RepoSnapshot,
  current: RepoSnapshot
): { match: boolean; warning?: string } {
  if (isUnobservedRepoSnapshot(saved)) {
    if (!saved.repository || !current.repository || saved.repository.toLowerCase() !== current.repository.toLowerCase()) {
      return {
        match: false,
        warning: `Supplied repository metadata does not establish the same working tree (repository is ${current.repository ?? "unknown"}; handoff recorded ${saved.repository ?? "unknown"}). Memory did not transfer code or uncommitted files. Compare the tree yourself before continuing.`,
      };
    }
    return {
      match: true,
      warning: "No Git baseline was recorded yet for this note. Inspect the local working tree before continuing.",
    };
  }
  const parts: string[] = [];
  if (!saved.repository || !current.repository || saved.repository !== current.repository) {
    parts.push(`repository is ${current.repository ?? "unknown"}; handoff recorded ${saved.repository ?? "unknown"}`);
  }
  if (saved.branch !== current.branch) {
    parts.push(`branch is ${current.branch}; handoff recorded ${saved.branch}`);
  }
  if (saved.commit !== current.commit) {
    parts.push(`commit is ${current.commit}; handoff recorded ${saved.commit}`);
  }
  if (saved.dirty !== current.dirty) {
    parts.push(`dirty is ${String(current.dirty)}; handoff recorded ${String(saved.dirty)}`);
  }
  if (saved.worktreePath && current.worktreePath && saved.worktreePath !== current.worktreePath) {
    parts.push("local worktree path differs");
  }
  if (saved.dirty && (!saved.dirtyFingerprint || !current.dirtyFingerprint || saved.dirtyFingerprint !== current.dirtyFingerprint)) {
    parts.push("dirty file contents were not verified as the same");
  }
  if (parts.length === 0) return { match: true, warning: "Supplied repository metadata matches. Inspect the local working tree before continuing; Hypher did not verify file contents." };
  return {
    match: false,
    warning: `Supplied repository metadata does not establish the same working tree (${parts.join("; ")}). Memory did not transfer code or uncommitted files. Compare the tree yourself before continuing.`,
  };
}

function integerRevision(value: unknown): { ok: true; value: number } | { ok: false; error: string } {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 1_000_000) {
    return { ok: false, error: "expectedBaseRevision must be a non-negative integer" };
  }
  return { ok: true, value };
}

export function commitStructuredHandoff(input: {
  projectId: string;
  headRevision: number;
  existingKeyRevision: number | null;
  expectedBaseRevision: number;
  idempotencyKey: string;
  proposal: HandoffProposalV1;
  source: string;
  savedAt: number;
}):
  | { ok: true; head: StructuredHandoffHead }
  | (Fail & { headRevision: number; revision?: number }) {
  const key = input.idempotencyKey.trim();
  if (!key || key.length > MAX_KEY) {
    return {
      ok: false,
      status: 400,
      code: "invalid",
      error: "idempotencyKey is required",
      headRevision: input.headRevision,
    };
  }
  if (input.existingKeyRevision !== null) {
    return {
      ok: false,
      status: 409,
      code: "duplicate",
      error: `Duplicate handoff write. Idempotency key already stored at revision ${input.existingKeyRevision}.`,
      headRevision: input.headRevision,
      revision: input.existingKeyRevision,
    };
  }
  if (input.expectedBaseRevision !== input.headRevision) {
    return {
      ok: false,
      status: 409,
      code: "stale-revision",
      error: `Stale handoff revision. Expected base ${input.expectedBaseRevision}, current revision is ${input.headRevision}.`,
      headRevision: input.headRevision,
    };
  }
  const revision = input.headRevision + 1;
  return {
    ok: true,
    head: {
      projectId: input.projectId,
      revision,
      idempotencyKey: key,
      proposal: input.proposal,
      source: input.source,
      savedAt: input.savedAt,
    },
  };
}

const flat = (text: string) => text.replace(/\s+/g, " ").trim();
const bare = (text: string) => flat(text).replace(/^decision:\s*/i, "");

/**
 * Equal for two texts with the same words, apart from case, spacing, a "Decision:" label, and a final full
 * stop. Never "close enough": "use Postgres" is inside "do not use Postgres".
 */
export function wordsKey(text: string): string {
  return bare(text).replace(/\.$/, "").toLowerCase();
}

/** Whether a decision says what a person pinned: the same words, also after the cut a long pin gets in a note. */
export function saysTheSame(decision: string, pinned: string): boolean {
  const cut = (text: string) => text.length <= MAX_SHORT ? text : `${text.slice(0, MAX_SHORT - 1).trimEnd()}…`;
  const said = wordsKey(decision);
  return said !== "" && [pinned, cut(flat(pinned)), cut(bare(pinned))].some((words) => wordsKey(words) === said);
}

/**
 * A revision is a full current snapshot; prior decisions need an explicit sourced retirement.
 * `pinnedWords` holds what each source a person pinned as a decision says, by its ref.
 */
export function validateDecisionTransition(
  previous: HandoffProposalV1 | null,
  next: HandoffProposalV1,
  pinnedWords: ReadonlyMap<string, string>,
  settledPins?: ReadonlySet<string>
): string | null {
  const prior = new Map((previous?.decisions ?? []).map((item) => [item.decision.toLowerCase(), item]));
  const current = new Set(next.decisions.map((item) => item.decision.toLowerCase()));
  const superseded = new Set<string>();
  for (const item of next.decisions) {
    const oldDecision = prior.get(item.decision.toLowerCase());
    if (oldDecision?.status === "approved" && item.status !== "approved") {
      return `Approved decision cannot be downgraded: ${item.decision}`;
    }
    const pins = item.sourceRefs?.filter((ref) => pinnedWords.has(ref)) ?? [];
    if (item.status === "approved" && !pins.length) {
      return `Approved decision requires a linked, project-owned pinned decision capture: ${item.decision}`;
    }
    // Off the ledger, a settled pin can carry the same approval, never authorize a new
    // one. Compare capture IDs: the labels belong to the writer and can be reassigned.
    const carried = oldDecision?.status === "approved" &&
      (!item.supersedes || item.supersedes.toLowerCase() === oldDecision.supersedes?.toLowerCase()) &&
      pins.some((ref) => {
        const id = next.sources.find((source) => source.ref === ref && source.kind === "capture")?.sourceId;
        return id && previous?.sources.some((source) =>
          source.kind === "capture" && source.sourceId === id && oldDecision.sourceRefs?.includes(source.ref));
      });
    const linkedApproval = carried || pins.some((ref) =>
      !settledPins?.has(ref) && saysTheSame(item.decision, pinnedWords.get(ref) ?? "")
    );
    if (item.status === "approved" && !linkedApproval && pins.some((ref) => settledPins?.has(ref))) {
      return `This pin has already been used. Ask the owner to pin the decision again: ${item.decision}`;
    }
    if (item.status === "approved" && !linkedApproval) {
      return `Approved decision does not match the pinned decision it cites: ${item.decision}. Use the pinned words, or save it as reported and ask the user to approve it.`;
    }
    if (!item.supersedes) continue;
    const old = item.supersedes.toLowerCase();
    // Carried forward with the same supersession: that was checked when it was recorded.
    if (oldDecision && oldDecision.supersedes?.toLowerCase() === old) {
      if (current.has(old)) return `Invalid decision supersession: ${item.supersedes}`;
      continue;
    }
    const retired = prior.get(old);
    if (!retired || current.has(old) || superseded.has(old)) {
      return `Invalid decision supersession: ${item.supersedes}`;
    }
    if (retired.status === "approved" && (item.status !== "approved" || !linkedApproval)) {
      return `Approved decision supersession requires an approved, sourced decision: ${item.decision}`;
    }
    if (!item.sourceRefs?.length) {
      return `Decision supersession requires a linked source: ${item.decision}`;
    }
    superseded.add(old);
  }
  for (const item of previous?.decisions ?? []) {
    const key = item.decision.toLowerCase();
    if (!current.has(key) && !superseded.has(key)) {
      return `Decision cannot disappear without sourced supersession: ${item.decision}`;
    }
  }
  return null;
}

export function planHandoffDelivery(input: {
  handoffProjectId: string;
  head: StructuredHandoffHead | null;
  destinationProjectId: string;
  destination: string;
  currentRepo: RepoSnapshot;
  result: "prepared" | "failed";
  reason?: string;
  createdAt: number;
}):
  | {
      ok: true;
      status: 200;
      code: "prepared";
      revision: number;
      proposal: HandoffProposalV1;
      repoSnapshot: RepoSnapshot;
      repoMatch: boolean;
      warning?: string;
      transfersCode: false;
      checksOut: false;
      receipt: HandoffDeliveryReceipt;
    }
  | (Fail & {
      headRevision?: number;
      preservedRevision?: number;
      proposal?: HandoffProposalV1;
      repoSnapshot?: RepoSnapshot;
      repoMatch?: boolean;
      warning?: string;
      transfersCode?: false;
      checksOut?: false;
      receipt?: HandoffDeliveryReceipt;
    }) {
  if (input.destinationProjectId !== input.handoffProjectId) {
    return {
      ok: false,
      status: 400,
      code: "wrong-project",
      error: "Destination project does not match the handoff project.",
    };
  }
  const destination = input.destination.trim();
  if (!destination || destination.length > MAX_DESTINATION) {
    return { ok: false, status: 400, code: "invalid", error: "destination is required" };
  }
  if (!input.head) {
    return {
      ok: false,
      status: 400,
      code: "no-handoff",
      error: "No structured handoff is stored for this project.",
    };
  }
  const comparison = compareRepoSnapshot(input.head.proposal.repo, input.currentRepo);
  const reason = input.reason?.trim();
  if (reason && reason.length > MAX_REASON) {
    return { ok: false, status: 400, code: "invalid", error: "reason is too long" };
  }
  const receipt: HandoffDeliveryReceipt = {
    projectId: input.handoffProjectId,
    revision: input.head.revision,
    destination,
    result: input.result,
    reason: reason || undefined,
    repoWarning: comparison.warning,
    createdAt: input.createdAt,
  };
  if (input.result === "failed") {
    return {
      ok: false,
      status: 409,
      code: "failed-delivery",
      error: reason || "Handoff delivery failed. The last valid handoff was preserved.",
      preservedRevision: input.head.revision,
      proposal: input.head.proposal,
      repoSnapshot: input.head.proposal.repo,
      repoMatch: comparison.match,
      warning: comparison.warning,
      transfersCode: false,
      checksOut: false,
      receipt,
    };
  }
  return {
    ok: true,
    status: 200,
    code: "prepared",
    revision: input.head.revision,
    proposal: input.head.proposal,
    repoSnapshot: input.head.proposal.repo,
    repoMatch: comparison.match,
    warning: comparison.warning,
    transfersCode: false,
    checksOut: false,
    receipt,
  };
}

/** The stored fields `headFromRow` reads; a Convex `handoffs` row has them. */
export type StoredHandoffRow = {
  proposal?: unknown;
  revision?: number;
  idempotencyKey?: string;
  sourceAgent?: string;
  generatedAt: number;
};

/**
 * What the newest stored row means for a project. `none`: no structured handoff yet (a row from
 * before revisions counts as none). `unreadable`: a structured revision exists and this code
 * cannot read it, so a resume must say that, not "no handoff", and a save must not write
 * revision 1 over it. The proposal is read leniently and comes back as known version 1 fields.
 */
export type HeadOutcome =
  | { kind: "none" }
  | { kind: "head"; head: StructuredHandoffHead }
  | { kind: "unreadable"; revision: number; error: string };

export function headFromRow(projectId: string, row: StoredHandoffRow | null | undefined): HeadOutcome {
  if (!row || typeof row.revision !== "number") return { kind: "none" };
  const unreadable = (error: string): HeadOutcome => ({ kind: "unreadable", revision: row.revision as number, error });
  if (!row.proposal || !row.idempotencyKey || !row.sourceAgent) return unreadable("the stored row is incomplete");
  const parsed = parseHandoffProposalLenient(row.proposal);
  if (!parsed.ok) return unreadable(parsed.error);
  const proposal = knownFieldsV1(parsed.value);
  if (!proposal) return unreadable(`it is format version ${parsed.value.schemaVersion}, newer than this server reads`);
  return {
    kind: "head",
    head: {
      projectId,
      revision: row.revision,
      idempotencyKey: row.idempotencyKey,
      proposal,
      source: row.sourceAgent,
      savedAt: row.generatedAt,
    },
  };
}

export type StructuredHandoffCommand =
  | {
      type: "save";
      projectId?: string;
      /** Omitted: the revision this caller was last handed (its latest receipt), or 0 before any handoff. */
      expectedBaseRevision?: number;
      /** Omitted: a hash of the base revision plus the full request, so a retry dedupes. */
      idempotencyKey?: string;
      proposal: HandoffProposalV1;
      eventDefaults: { title: string; body: string; kind: "handoff" };
    }
  | {
      type: "resume";
      projectId?: string;
      destination: string;
      destinationProjectId?: string;
      currentRepo: RepoSnapshot;
      result: "prepared" | "failed";
      reason?: string;
    }
  | {
      type: "acknowledge";
      projectId?: string;
      receiptId: string;
      revision: number;
      destination: string;
    };

export function readHandoffCommand(
  value: unknown
): { ok: true; command: StructuredHandoffCommand | null } | { ok: false; error: string } {
  if (!isObject(value)) return { ok: true, command: null };
  const hasSave = "proposal" in value || "expectedBaseRevision" in value || "idempotencyKey" in value;
  const hasResume = "resume" in value && value.resume !== undefined;
  const hasAcknowledge = "acknowledge" in value && value.acknowledge !== undefined;
  if (Number(hasSave) + Number(hasResume) + Number(hasAcknowledge) > 1) {
    return { ok: false, error: "Send one handoff save, resume, or acknowledgment." };
  }
  if (!hasSave && !hasResume && !hasAcknowledge) return { ok: true, command: null };
  const projectId = typeof value.projectId === "string" && value.projectId.trim()
    ? value.projectId.trim()
    : undefined;
  if (hasAcknowledge) {
    if (!isObject(value.acknowledge)) return { ok: false, error: "acknowledge must be an object" };
    const extra = unknownKey(value.acknowledge, new Set(["receiptId", "revision", "destination"]));
    if (extra) return { ok: false, error: `acknowledge.${extra} is not allowed` };
    const receiptId = shortText(value.acknowledge.receiptId, "acknowledge.receiptId", MAX_KEY);
    if (!receiptId.ok) return receiptId;
    const destination = shortText(value.acknowledge.destination, "acknowledge.destination", MAX_DESTINATION);
    if (!destination.ok) return destination;
    const revision = integerRevision(value.acknowledge.revision);
    if (!revision.ok || revision.value < 1) return { ok: false, error: "acknowledge.revision must be positive" };
    return { ok: true, command: { type: "acknowledge", projectId, receiptId: receiptId.value,
      revision: revision.value, destination: destination.value } };
  }
  if (hasResume) {
    if (!isObject(value.resume)) return { ok: false, error: "resume must be an object" };
    const extra = unknownKey(
      value.resume,
      new Set(["destination", "destinationProjectId", "currentRepo", "result", "reason"])
    );
    if (extra) return { ok: false, error: `resume.${extra} is not allowed` };
    const destination = shortText(value.resume.destination, "destination", MAX_DESTINATION);
    if (!destination.ok) return destination;
    const currentRepo = parseRepoSnapshot(value.resume.currentRepo);
    if (!currentRepo.ok) return currentRepo;
    let result: "prepared" | "failed" = "prepared";
    if (value.resume.result !== undefined) {
      if (value.resume.result !== "delivered" && value.resume.result !== "prepared" && value.resume.result !== "failed") {
        return { ok: false, error: "resume.result must be prepared or failed" };
      }
      result = value.resume.result === "delivered" ? "prepared" : value.resume.result;
    }
    let reason: string | undefined;
    if (value.resume.reason !== undefined) {
      const parsedReason = shortText(value.resume.reason, "reason", MAX_REASON);
      if (!parsedReason.ok) return parsedReason;
      reason = parsedReason.value;
    }
    let destinationProjectId: string | undefined;
    if (value.resume.destinationProjectId !== undefined) {
      if (typeof value.resume.destinationProjectId !== "string" || !value.resume.destinationProjectId.trim()) {
        return { ok: false, error: "destinationProjectId must be a string" };
      }
      destinationProjectId = value.resume.destinationProjectId.trim();
    }
    return {
      ok: true,
      command: {
        type: "resume",
        projectId,
        destination: destination.value,
        destinationProjectId,
        currentRepo: currentRepo.value,
        result,
        reason,
      },
    };
  }
  if (!("proposal" in value)) {
    return { ok: false, error: "Structured handoff save requires a proposal." };
  }
  const proposal = parseHandoffProposal(value.proposal);
  if (!proposal.ok) return proposal;
  let expectedBaseRevision: number | undefined;
  if (value.expectedBaseRevision !== undefined) {
    const parsedBase = integerRevision(value.expectedBaseRevision);
    if (!parsedBase.ok) return parsedBase;
    expectedBaseRevision = parsedBase.value;
  }
  let idempotencyKey: string | undefined;
  if (value.idempotencyKey !== undefined) {
    const parsedKey = shortText(value.idempotencyKey, "idempotencyKey", MAX_KEY);
    if (!parsedKey.ok) return parsedKey;
    idempotencyKey = parsedKey.value;
  }
  if (value.kind !== undefined && value.kind !== "handoff") {
    return { ok: false, error: "Structured handoff save requires kind handoff." };
  }
  return {
    ok: true,
    command: {
      type: "save",
      projectId,
      ...(expectedBaseRevision !== undefined ? { expectedBaseRevision } : {}),
      ...(idempotencyKey !== undefined ? { idempotencyKey } : {}),
      proposal: proposal.value,
      eventDefaults: {
        kind: "handoff",
        title: `Handoff: ${proposal.value.goal}`.slice(0, 200),
        body: renderHandoffPacket(proposal.value).slice(0, 9_000),
      },
    },
  };
}

export function parseResumeCall(args: {
  projectId: string;
  destination: unknown;
  destinationProjectId?: unknown;
  currentRepo: unknown;
  deliveryResult?: unknown;
  reason?: unknown;
}):
  | {
      ok: true;
      value: {
        projectId: string;
        destinationProjectId: string;
        destination: string;
        currentRepo: RepoSnapshot;
        result: "prepared" | "failed";
        reason?: string;
      };
    }
  | { ok: false; error: string } {
  const destination = shortText(args.destination, "destination", MAX_DESTINATION);
  if (!destination.ok) return destination;
  const currentRepo = parseRepoSnapshot(args.currentRepo);
  if (!currentRepo.ok) return currentRepo;
  let result: "prepared" | "failed" = "prepared";
  if (args.deliveryResult !== undefined) {
    if (args.deliveryResult !== "delivered" && args.deliveryResult !== "prepared" && args.deliveryResult !== "failed") {
      return { ok: false, error: "deliveryResult must be prepared or failed" };
    }
    result = args.deliveryResult === "delivered" ? "prepared" : args.deliveryResult;
  }
  let reason: string | undefined;
  if (args.reason !== undefined) {
    const parsed = shortText(args.reason, "reason", MAX_REASON);
    if (!parsed.ok) return parsed;
    reason = parsed.value;
  }
  let destinationProjectId = args.projectId;
  if (args.destinationProjectId !== undefined) {
    if (typeof args.destinationProjectId !== "string" || !args.destinationProjectId.trim()) {
      return { ok: false, error: "destinationProjectId must be a string" };
    }
    destinationProjectId = args.destinationProjectId.trim();
  }
  return {
    ok: true,
    value: {
      projectId: args.projectId,
      destinationProjectId,
      destination: destination.value,
      currentRepo: currentRepo.value,
      result,
      reason,
    },
  };
}

/**
 * The base revision for a save that did not name one: the revision this
 * caller was last handed (its latest prepared receipt), never whatever is
 * newest now, so a stale save is still rejected. Null means resume first.
 */
export function baseRevisionForSave(input: {
  expectedBaseRevision?: number;
  headRevision: number;
  lastHandedRevision: number | null;
}): { ok: true; value: number } | { ok: false; error: string } {
  if (input.expectedBaseRevision !== undefined) return { ok: true, value: input.expectedBaseRevision };
  if (input.lastHandedRevision !== null) return { ok: true, value: input.lastHandedRevision };
  if (input.headRevision === 0) return { ok: true, value: 0 };
  return {
    ok: false,
    error: `A handoff (revision ${input.headRevision}) exists that this session has not read. Resume first (prepare_handoff with currentRepo), then save.`,
  };
}

/** Stable JSON: keys sorted, undefined dropped. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort().filter((key) => record[key] !== undefined)
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

/** SHA-256 hex in plain JavaScript, so Convex queries, mutations, and Node agree. */
export function sha256Hex(text: string): string {
  const bytes = new TextEncoder().encode(text);
  const K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]);
  const H = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const length = bytes.length;
  const padded = new Uint8Array(((length + 9 + 63) >> 6) << 6);
  padded.set(bytes);
  padded[length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 8, Math.floor(length / 0x20000000));
  view.setUint32(padded.length - 4, (length << 3) >>> 0);
  const W = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  for (let offset = 0; offset < padded.length; offset += 64) {
    for (let t = 0; t < 16; t += 1) W[t] = view.getUint32(offset + t * 4);
    for (let t = 16; t < 64; t += 1) {
      const s0 = rotr(W[t - 15], 7) ^ rotr(W[t - 15], 18) ^ (W[t - 15] >>> 3);
      const s1 = rotr(W[t - 2], 17) ^ rotr(W[t - 2], 19) ^ (W[t - 2] >>> 10);
      W[t] = (W[t - 16] + s0 + W[t - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let t = 0; t < 64; t += 1) {
      const t1 = (h + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K[t] + W[t]) >>> 0;
      const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0; H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
    H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0; H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
  }
  return Array.from(H, (word) => word.toString(16).padStart(8, "0")).join("");
}

/**
 * The key for a save that did not name one: the base revision plus the full
 * request. A retry dedupes; a change that returns to earlier content has a
 * newer base, so it is not mistaken for a duplicate.
 */
export function defaultIdempotencyKey(baseRevision: number, request: unknown): string {
  return `auto-${sha256Hex(`${baseRevision}\n${canonicalJson(request)}`).slice(0, 48)}`;
}
