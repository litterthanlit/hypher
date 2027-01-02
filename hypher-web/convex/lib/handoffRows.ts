import { type Infer } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { handoffProposalValidator } from "./structuredHandoffValidators";
import { normalizeGitHubRepo } from "../../shared/githubRepo";
import { checksOf } from "../../shared/handoffCheckpoint";
import type { BranchSave } from "../../shared/ledgerNote";
import { LEDGER_MAX_OPS_PER_CALL } from "../../shared/ledgerOps";
import { v1CallKey, WEB_NOTES_KEY } from "../../shared/ledgerSync";
import { lastSeenAt } from "../../shared/otherWork";
import { findSecretInValue } from "../../shared/secretScan";
import { renderHandoffPacket, snapshotWithoutLogin, withoutRepoLogin, type HandoffProposalV1 } from "../../shared/structuredHandoff";

/** What storage and the wire validators hold. */
export type StoredProposal = Infer<typeof handoffProposalValidator>;

function isStorable(proposal: HandoffProposalV1): proposal is StoredProposal {
  return !proposal.evidence?.some((item) => item.capturedBy !== "agent" && item.capturedBy !== "hook");
}

/** Narrows a parsed proposal to the stored type, and fails loudly if an unknown capturedBy ever got past the parser. */
export function storable(proposal: HandoffProposalV1): StoredProposal {
  if (!isStorable(proposal)) throw new Error("evidence.capturedBy must be agent or hook");
  return proposal;
}

/** Whether a repository a caller names is the one a human linked to the project. Case-insensitive; a missing side never matches. */
export function sameLinkedRepo(linked: string | undefined, supplied: string | undefined): boolean {
  const expected = linked && normalizeGitHubRepo(linked);
  const actual = supplied && normalizeGitHubRepo(supplied);
  return Boolean(expected && actual && expected.toLowerCase() === actual.toLowerCase());
}

/** The repository kept with a save: owner/repo, or for one outside GitHub the name as sent, without a login. */
export function storedRepo(supplied: string | undefined): { repo?: string } {
  const repo = supplied && (normalizeGitHubRepo(supplied) ?? withoutRepoLogin(supplied));
  return repo ? { repo } : {};
}

/**
 * A stored handoff as a page or an agent gets it. What only the server uses stays here: the writer's own
 * copy, for its next diff, and the request text, to recognize a retry. An older row can hold a login in
 * its repository address, so that is dropped too.
 */
export function clientHandoff(doc: any) {
  const { _id, _creationTime, submitted: _submitted, requestFingerprint: _request, ...rest } = doc;
  const address = rest.proposal?.repo?.repository;
  if (address) {
    rest.proposal = { ...rest.proposal, repo: snapshotWithoutLogin(rest.proposal.repo) };
    rest.packetContent = rest.packetContent?.replaceAll(address, rest.proposal.repo.repository);
  }
  return { ...rest, id: String(_id) };
}

export function targetToolForSource(source: string) {
  const value = source.toLowerCase();
  if (value.includes("claude")) return "Claude" as const;
  if (value.includes("cursor")) return "Cursor" as const;
  return "MCP tool" as const;
}

/** Only an accepted change to the agent's note counts. A check or human approval is activity. */
export function savesAgentWork(op: Pick<Doc<"handoffOps">, "origin" | "type" | "outcome" | "idempotencyKey">): boolean {
  const status = op.outcome?.status;
  return op.origin === "agent" && op.idempotencyKey !== WEB_NOTES_KEY
    && op.type !== "evidence.record" && op.type !== "decision.approve" && op.type !== "decision.unapprove"
    && (status === "applied" || status === "merged" || status === "disputed");
}

/** Web actions use "human". An internal append with no actor uses "ledger". */
function hasAgent(source: string | undefined): boolean {
  return !!source?.trim() && source !== "human" && source !== "ledger";
}

/** The files and the checks a save speaks for. */
export function coveredBy({ repo, evidence }: Pick<HandoffProposalV1, "repo" | "evidence">): BranchSave["covers"] {
  const tree = /^tree:([0-9a-f]+)$/i.exec(repo.dirtyFingerprint?.trim() ?? "")?.[1].toLowerCase();
  return { commit: repo.commit, ...(tree ? { tree } : {}), checks: evidence ?? [] };
}

/**
 * Whether a checkpoint holds work that the branch's last save does not: edits, a commit, or a check. A branch with no
 * save of its own is compared with the files of the one it is shown.
 */
export function checkpointAfterSave(checkpoint: Doc<"handoffCheckpoints">, save: BranchSave | null, shown = save): boolean {
  const savedAt = save?.at ?? save?.possibleAt ?? 0;
  const covers = (save ?? shown)?.covers;
  // Use server arrival time. Allow five minutes of clock skew, but not a late upload from an offline machine.
  if (savedAt && !(checkpoint.receivedAt > savedAt && lastSeenAt(checkpoint) > savedAt - 5 * 60_000)) return false;
  const saved = (check: { command: string; exitCode: number; tree: string }) => covers?.checks.some((item) =>
    item.command === check.command && item.exitCode === check.exitCode && item.tree === check.tree);
  if (checksOf(checkpoint).some((check) => check.capturedAt > savedAt && !saved(check))) return true;
  // A clean folder holds no work of its own at the saved commit, or when a session had only just opened it.
  const clean = !checkpoint.dirty && !checkpoint.changedFiles.length;
  if (clean && (checkpoint.commit === covers?.commit || checkpoint.event === "SessionStart")) return false;
  return covers?.tree !== checkpoint.treeHash;
}

/**
 * Find the last save on the branch shown, in revision order even if two writes share a timestamp.
 * The handoff survives checkpoint rebuilds and exists even for a v1 save that emitted no ops.
 */
export async function lastAgentSave(
  ctx: Pick<QueryCtx, "db">,
  userId: string,
  projectId: Id<"objects">,
  branch: string,
  revision: number
): Promise<BranchSave | null> {
  const rows = (marker: true | undefined, after: number, before: number) => ctx.db
    .query("handoffs")
    .withIndex("by_user_project_branch_save", (q) => q.eq("userId", userId).eq("projectId", projectId)
      .eq("proposal.repo.branch", branch).eq("agentSave", marker).gt("revision", after).lt("revision", before))
    .order("desc");
  const opsOf = (idempotencyKey: string) => ctx.db.query("handoffOps").withIndex("by_user_project_idempotency", (q) =>
    q.eq("userId", userId).eq("projectId", projectId).eq("idempotencyKey", idempotencyKey));

  const saveBefore = async (before: number): Promise<Doc<"handoffs"> | { possibleAt: number } | null> => {
    const marked = await rows(true, 0, before).first();
    if (marked?.revision === before - 1) return marked;

    // Older rows and v1 saves in off/shadow have no marker. Look only on this branch, bounded
    // even for old projects with many human edits. If the history is unclear, omit the date.
    let scanned = 0;
    for await (const row of rows(undefined, marked?.revision ?? 0, before)) {
      // The first unclassified row bounds older saves. Only checkpoints after it are certainly newer.
      if (++scanned > 20) return { possibleAt: row.generatedAt };
      if (!hasAgent(row.sourceAgent)) continue;
      const key = row.idempotencyKey;
      if (!row.submitted && key) {
        const ops = await opsOf(key).take(LEDGER_MAX_OPS_PER_CALL);
        if (ops.some((op) => op.revision === row.revision) && !ops.some(savesAgentWork)) continue;
      }
      return row;
    }
    return marked;
  };

  /**
   * The save's revision and the one its writer had read. Only an op keeps the second. A v1 save that changed nothing
   * leaves none, so the save before it counts. A save from before the ledger was on had to start from the newest.
   */
  const callOf = async (save: Doc<"handoffs">, more = 5): Promise<BranchSave["call"]> => {
    const at = save.revision ?? 0;
    // The ops of a v1 save have a key the server made.
    const op = await opsOf(save.submitted || !save.idempotencyKey ? v1CallKey(at) : save.idempotencyKey).first();
    if (op?.revision === at) return { revision: at, baseRevision: op.baseRevision };
    const before = save.agentSave && more ? await saveBefore(at) : null;
    return before && !("possibleAt" in before) ? callOf(before, more - 1) : { revision: at, baseRevision: at };
  };

  const last = await saveBefore(revision + 1);
  if (!last || "possibleAt" in last) return last;
  const agent = last.sourceAgent;
  return {
    ...(agent && !findSecretInValue(agent) ? { agent } : {}), at: last.generatedAt, call: await callOf(last),
    ...(last.proposal ? { covers: coveredBy(last.proposal) } : {}),
  };
}

/**
 * The `handoffs` row a mode `on` project stores for an accepted call (slice 4b): the v1 window of the
 * writer's branch as `proposal`, which is what every v1 reader reads. A v1 save also keeps the
 * snapshot as the writer sent it as `submitted`: the view a writer that does not re-read after saving
 * still holds, which its next save is diffed against (see `chooseShownView` in ledgerEngine.ts).
 */
export function windowRowDoc(input: {
  userId: string;
  projectId: Id<"objects">;
  now: number;
  window: HandoffProposalV1;
  source: string;
  agentSave: boolean;
  revision: number;
  idempotencyKey: string;
  requestFingerprint: string;
  sealFingerprint?: string;
  submitted?: HandoffProposalV1;
}): Omit<Doc<"handoffs">, "_id" | "_creationTime"> {
  const { window } = input;
  return {
    userId: input.userId,
    projectId: input.projectId,
    generatedAt: input.now,
    targetTool: targetToolForSource(input.source),
    packetContent: renderHandoffPacket(window),
    sourceCaptures: window.sources.map((item) => (item.label ? `${item.label}: ${item.ref}` : item.ref)),
    requestedTask: window.nextAction,
    status: "pending",
    schemaVersion: 1,
    revision: input.revision,
    idempotencyKey: input.idempotencyKey,
    requestFingerprint: input.requestFingerprint,
    ...(input.sealFingerprint ? { sealFingerprint: input.sealFingerprint } : {}),
    sourceAgent: input.source,
    agentSave: input.agentSave && hasAgent(input.source),
    proposal: storable(window),
    ...(input.submitted ? { submitted: storable(input.submitted) } : {}),
  };
}
