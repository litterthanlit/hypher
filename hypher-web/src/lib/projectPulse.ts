import type { ActivityEntry, AgentEvent, AnyObject, Handoff, Project, ProjectAction, ProjectMemory } from "@/types";
import {
  compileBuilderBrief,
  newerContextSince,
  selectCompiledConstraints,
  selectCompiledDecisions,
  selectCompiledIdentity,
  selectCompiledNextAction,
  structuredRevisionDiff,
  type NewerContextItem,
} from "./projectContext";
import {
  agentEventNeedsHumanAccept,
  isSkeletonSummary,
} from "../../shared/projectMemoryGenerate";

export { agentEventNeedsHumanAccept };

export const BUILDER_BRIEF_COPY_LABEL = "Copy brief";
export const BUILDER_BRIEF_COPY_SUCCESS_TOAST = "Brief copied";
export const BUILDER_BRIEF_COPY_ERROR_TOAST = "Could not copy brief";
/** What else "Copy brief" does, said where the builder sees the result. */
export const BUILDER_BRIEF_RECORDED_NOTE = "Also recorded as a handoff on this project.";
export const BUILDER_BRIEF_NOTHING_RECORDED_NOTE = "Nothing was recorded.";
export const BUILDER_BRIEF_NOT_RECORDED_TOAST = "Brief copied, but not recorded";

export type BriefCopyOutcome = "copied" | "copied-not-recorded" | "not-copied";

/**
 * "Copy brief" copies first. Only a brief that reached the clipboard is
 * recorded as a handoff, so a failed copy leaves nothing behind; a failed
 * record after a good copy says so instead of claiming either.
 */
export async function copyBriefThenRecord(
  packet: string,
  deps: { writeClipboard: (text: string) => Promise<void>; record: () => Promise<void> }
): Promise<BriefCopyOutcome> {
  try {
    await deps.writeClipboard(packet);
  } catch {
    return "not-copied";
  }
  try {
    await deps.record();
    return "copied";
  } catch {
    return "copied-not-recorded";
  }
}

export function isEmptyBuilderBrief(memory: ProjectMemory | null | undefined): boolean {
  if (!memory) return true;
  return isSkeletonSummary(memory.summary);
}

export function builderBriefFields(
  memory: ProjectMemory | null | undefined,
  extras: { actions?: ProjectAction[]; captures?: AnyObject[]; agentEvents?: AgentEvent[] } = {}
) {
  const identity = selectCompiledIdentity({
    memory: memory ?? null,
    captures: extras.captures ?? [],
    agentEvents: extras.agentEvents ?? [],
  });
  const next = selectCompiledNextAction({
    memory: memory ?? null,
    actions: extras.actions ?? [],
    captures: extras.captures ?? [],
    agentEvents: extras.agentEvents ?? [],
  });
  return {
    empty: isEmptyBuilderBrief(memory),
    summary: identity.summary || "",
    direction: identity.currentDirection,
    decisions: selectCompiledDecisions({
      memory: memory ?? null,
      captures: extras.captures ?? [],
      agentEvents: extras.agentEvents ?? [],
    }),
    constraints: selectCompiledConstraints({
      memory: memory ?? null,
      captures: extras.captures ?? [],
      agentEvents: extras.agentEvents ?? [],
    }),
    questions: memory?.openQuestions ?? [],
    nextMove: next?.title ?? "",
  };
}

export type StructuredNoteDecision = {
  decision: string;
  reason: string;
  /** Approved only through a pinned decision capture; everything else is an agent report. */
  approved: boolean;
  supersedes?: string;
};

export type StructuredNoteSource = {
  label: string;
  kind: "capture" | "agent_event" | "agent_report";
};

export type StructuredNoteView = {
  revision: number;
  savedBy: string;
  savedAt: number;
  goal: string;
  constraints: string[];
  decisions: StructuredNoteDecision[];
  completed: string[];
  unverified: string[];
  blockers: string[];
  nextAction: string;
  sources: StructuredNoteSource[];
  repo: {
    repository: string | null;
    branch: string;
    commit: string;
    dirty: boolean;
    fingerprinted: boolean;
  };
  previousRevision: number | null;
  changes: string[];
  /** Added after this revision and not cited by it; empty when the revision is current. */
  newerContext: NewerContextItem[];
};

const SHORT_COMMIT_LENGTH = 7;

/**
 * The note as agents receive it: the latest structured handoff revision, in the
 * handoff shape from docs/PRODUCT.md. Null when no structured revision exists,
 * so Pulse falls back to the compiled memory fields.
 */
export function structuredNoteView(
  handoffs: Handoff[],
  agentEvents: AgentEvent[] = [],
  captures: AnyObject[] = []
): StructuredNoteView | null {
  const revisions = handoffs
    .filter((handoff) => handoff.proposal && typeof handoff.revision === "number")
    .sort((a, b) => (b.revision ?? 0) - (a.revision ?? 0));
  const latest = revisions[0];
  if (!latest?.proposal || typeof latest.revision !== "number") return null;
  const proposal = latest.proposal;
  const previous = revisions.find((handoff) => (handoff.revision ?? 0) < (latest.revision ?? 0)) ?? null;
  const changes = previous?.proposal
    ? structuredRevisionDiff(previous.proposal, proposal).map((line) => line.replace(/^- /, ""))
    : [];
  const commit = proposal.repo.commit.trim();
  return {
    revision: latest.revision,
    savedBy: latest.sourceAgent?.trim() || "agent",
    savedAt: latest.generatedAt,
    goal: proposal.goal,
    constraints: proposal.constraints,
    decisions: proposal.decisions.map((item) => ({
      decision: item.decision,
      reason: item.reason,
      approved: item.status === "approved",
      ...(item.supersedes ? { supersedes: item.supersedes } : {}),
    })),
    completed: proposal.completed,
    unverified: proposal.unverified,
    blockers: proposal.blockers,
    nextAction: proposal.nextAction,
    sources: proposal.sources.map((item) => ({
      label: item.label ? `${item.label}: ${item.ref}` : item.ref,
      kind: item.kind ?? "agent_report",
    })),
    repo: {
      repository: proposal.repo.repository ?? null,
      branch: proposal.repo.branch,
      commit: /^[0-9a-f]{8,}$/i.test(commit) ? commit.slice(0, SHORT_COMMIT_LENGTH) : commit,
      dirty: proposal.repo.dirty,
      fingerprinted: Boolean(proposal.repo.dirtyFingerprint),
    },
    previousRevision: previous?.revision ?? null,
    changes,
    newerContext: newerContextSince(latest, { captures, agentEvents }),
  };
}

export function sourceKindLabel(kind: StructuredNoteSource["kind"]): string {
  if (kind === "capture") return "Capture";
  if (kind === "agent_event") return "Writeback";
  return "Agent report";
}

export function livePulseBriefPacket(params: {
  project: Project;
  model: ReturnType<typeof buildProjectPulseModel>;
  actionQueue: ProjectAction[];
  agentEvents: AgentEvent[];
  handoffs?: Handoff[];
}): string {
  return compileBuilderBrief({
    ...buildProjectContextInput({
      project: params.project,
      model: params.model,
      actionQueue: params.actionQueue,
      agentEvents: params.agentEvents,
    }),
    handoffs: params.handoffs ?? [],
  });
}

export function buildProjectPulseModel(params: {
  project: Project;
  allObjects: AnyObject[];
  activity: ActivityEntry[];
  memories?: ProjectMemory[];
  actions?: ProjectAction[];
  agentEvents?: AgentEvent[];
}) {
  const projectCaptures = params.allObjects
    .filter((obj) => obj.kind !== "project" && obj.projectId === params.project.id)
    .sort((a, b) => (b.modifiedAt ?? 0) - (a.modifiedAt ?? 0));
  const latestCaptures = projectCaptures
    .filter((obj) => obj.captureStatus !== "archived")
    .slice(0, 5);

  const recentActivity = params.activity
    .filter((entry) => entry.projectId === params.project.id)
    .sort((a, b) => b.timestamp - a.timestamp)
    .slice(0, 5);

  const memory = params.memories?.find((item) => item.projectId === params.project.id) ?? null;

  return {
    projectCaptures,
    latestCaptures,
    recentActivity,
    memory,
    primaryNextAction: selectCompiledNextAction({
      memory,
      captures: latestCaptures,
      actions: params.actions ?? [],
      agentEvents: params.agentEvents ?? [],
    }),
  };
}

export function buildProjectContextInput(params: {
  project: Project;
  model: ReturnType<typeof buildProjectPulseModel>;
  actionQueue: ProjectAction[];
  agentEvents: AgentEvent[];
}) {
  return {
    project: params.project,
    memory: params.model.memory,
    captures: params.model.latestCaptures,
    sourceAuditCaptures: params.model.projectCaptures,
    activity: params.model.recentActivity,
    actions: params.actionQueue,
    agentEvents: params.agentEvents,
  };
}
