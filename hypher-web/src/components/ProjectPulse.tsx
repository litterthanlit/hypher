"use client";

import { useMemo, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { toast } from "sonner";
import { CouncilControls } from "./CouncilControls";
import { api } from "../../convex/_generated/api";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import type {
  ActivityEntry,
  AgentEvent,
  AnyObject,
  Handoff,
  Project,
  ProjectAction,
  ProjectMemory,
} from "@/types";
import { getDisplayName } from "@/types";
import { selectProjectActionQueue } from "@/lib/actions";
import { NEWER_CONTEXT_LABELS } from "@/lib/projectContext";
import { isUnobservedRepoSnapshot } from "../../shared/structuredHandoff";
import type { BranchSave } from "../../shared/ledgerNote";
import { PACKET_AGENT_EVENT_FETCH_LIMIT } from "../../shared/projectMemoryGenerate";
import {
  BUILDER_BRIEF_COPY_ERROR_TOAST,
  BUILDER_BRIEF_COPY_LABEL,
  BUILDER_BRIEF_COPY_SUCCESS_TOAST,
  agentEventNeedsHumanAccept,
  buildProjectPulseModel,
  builderBriefFields,
  livePulseBriefPacket,
  sourceKindLabel,
  structuredNoteView,
  type StructuredNoteView,
} from "@/lib/projectPulse";
import { agentUpdateText } from "@/lib/agentUpdateText";

export interface PulseLedgerItem {
  id: string;
  kind: string;
  text: string;
  reason: string | null;
  status: string;
  origin: string;
  sourceRefs: string[];
  supersedes: string | null;
  supersededBy: string[];
  retiredReason: string | null;
  approvedVia: string | null;
  disputedWith: string[];
  branch: string;
  revision: number;
}

export interface PulseLedgerWorkstream {
  branch: string;
  goal: string | null;
  goals?: Array<{ text: string; by?: string }>;
  nextActions: Array<{ text: string; by?: string }>;
  tasks: Array<{ id: string; text: string; status: string }>;
  blockers: Array<{ id: string; text: string }>;
  evidence: Array<{ command: string; exitCode: number; tree: string; capturedBy: string; capturedAt: number }>;
  repo: { repository?: string; branch: string; commit: string; dirty: boolean } | null;
  lastRevision: number;
  lastSealAt: number | null;
}

export interface PulseLedgerDispute {
  id: string;
  subject: string;
  cause: string;
  claims: Array<{
    kind: string;
    origin: string;
    reason: string;
    itemId?: string | null;
    text?: string | null;
    by?: string;
  }>;
}

export interface PulseLedgerDelivery {
  revision: number;
  destination: string;
  result: string;
  verdict: Doc<"handoffDeliveries">["verdict"] | string | null;
  createdAt: number;
  acknowledgedAt: number | null;
}

export interface PulseLedgerCheckpoint {
  unsealed?: boolean;
  branch: string;
  commit: string;
  dirty: boolean;
  changedFilesCount: number;
  evidence: Array<{ command: string; exitCode: number; tree: string; capturedBy: string; capturedAt: number }>;
  capturedAt: number;
  receivedAt: number;
  event: string;
  source: string;
}

export interface PulseLedgerData {
  mode: string;
  revision: number;
  items: PulseLedgerItem[];
  workstreams: PulseLedgerWorkstream[];
  disputes: PulseLedgerDispute[];
  latestDelivery: PulseLedgerDelivery | null;
  latestCheckpoint: PulseLedgerCheckpoint | null;
  renderedBrief?: string | null;
  briefBranch?: string | null;
  branchSave?: BranchSave | null;
}

interface Props {
  project: Project;
  allObjects: AnyObject[];
  activity: ActivityEntry[];
  onCapture: () => void;
  onUpdateCapture: (objectId: string, patch: Partial<AnyObject>) => Promise<void>;
}

function timeAgo(ts: number): string {
  const diff = Date.now() - ts;
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return "yesterday";
  if (days < 7) return `${days}d ago`;
  return new Date(ts).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function itemKindLabel(item: AnyObject): string {
  if (item.kind === "note") return "capture";
  if (item.kind === "artifact") return item.type;
  return "project";
}

function verdictTone(verdict: string | null): "ok" | "warn" | "stop" {
  if (!verdict || verdict === "identical" || verdict === "committed-since" || verdict === "ahead") return "ok";
  if (verdict === "behind" || verdict === "diverged" || verdict === "wrong-repository") return "stop";
  return "warn";
}

function NoteList({ label, items, emptyLabel }: { label: string; items: string[]; emptyLabel?: string }) {
  if (items.length === 0 && !emptyLabel) return null;
  return (
    <div>
      <dt>{label}</dt>
      <dd>
        {items.length > 0 ? (
          <ul className="structured-note-list">
            {items.map((item, index) => <li key={`${index}-${item}`}>{item}</li>)}
          </ul>
        ) : (
          <span className="project-pulse-muted">{emptyLabel}</span>
        )}
      </dd>
    </div>
  );
}

function PulseTree({ repo }: { repo: StructuredNoteView["repo"] | NonNullable<PulseLedgerWorkstream["repo"]> }) {
  const unobserved = isUnobservedRepoSnapshot(repo);
  const structured = "fingerprinted" in repo;
  let state = "clean tree";
  if (repo.dirty) {
    state = "uncommitted edits";
    if (structured) state += repo.fingerprinted ? ", fingerprinted" : ", not fingerprinted";
  }
  return (
    <div className="structured-note-tree">
      <p className="structured-note-tree-id">
        <span>{repo.repository ?? "repository unknown"}</span>
        <span aria-hidden>·</span>
        {unobserved ? <span>No Git baseline yet</span> : (
          <>
            <span>{repo.branch}</span>
            <span aria-hidden>·</span>
            <span>{structured ? repo.commit : repo.commit.slice(0, 7)}</span>
            <span aria-hidden>·</span>
            <span>{state}</span>
          </>
        )}
      </p>
      <p className="project-pulse-muted">
        Memory does not carry code or uncommitted files.{!unobserved && " The next agent checks its own working tree against this."}
      </p>
    </div>
  );
}

const NEWER_CONTEXT_SHOWN = 5;

export function StructuredNote({ note }: { note: StructuredNoteView }) {
  return (
    <div className="structured-note">
      <p className="structured-note-meta">
        <span>Revision {note.revision}</span>
        <span aria-hidden>·</span>
        <span>saved by {note.savedBy}</span>
        <span aria-hidden>·</span>
        <time dateTime={new Date(note.savedAt).toISOString()}>{timeAgo(note.savedAt)}</time>
      </p>
      {note.newerContext.length > 0 ? (
        <div className="structured-note-warning" role="status">
          <p>
            <strong>May be stale.</strong> Newer than this revision, not in it yet. The next save should fold these in.
          </p>
          <ul className="structured-note-list">
            {note.newerContext.slice(0, NEWER_CONTEXT_SHOWN).map((item, index) => (
              <li key={`${index}-${item.text}`}>
                <span className="structured-note-source-kind">{NEWER_CONTEXT_LABELS[item.kind]}</span> {item.text}
              </li>
            ))}
            {note.newerContext.length > NEWER_CONTEXT_SHOWN ? (
              <li>… {note.newerContext.length - NEWER_CONTEXT_SHOWN} more</li>
            ) : null}
          </ul>
        </div>
      ) : null}
      <dl className="project-memory-fields">
        <div>
          <dt>Goal</dt>
          <dd>{note.goal}</dd>
        </div>
        <NoteList label="Constraints" items={note.constraints} />
        {note.decisions.length > 0 ? (
          <div>
            <dt>Decisions</dt>
            <dd>
              <ul className="structured-note-list structured-note-decisions">
                {note.decisions.map((item, index) => (
                  <li key={`${index}-${item.decision}`}>
                    <span
                      className={`structured-note-badge${item.approved ? " structured-note-badge--approved" : ""}`}
                    >
                      {item.approved ? "Approved" : "Agent report"}
                    </span>
                    <span className="structured-note-decision">{item.decision}</span>
                    <span className="structured-note-reason">{item.reason}</span>
                    {item.supersedes ? (
                      <span className="structured-note-reason">Replaces: {item.supersedes}</span>
                    ) : null}
                  </li>
                ))}
              </ul>
            </dd>
          </div>
        ) : null}
        <NoteList label="Done · reported" items={note.completed} />
        <NoteList label="Unverified" items={note.unverified} />
        <NoteList label="Blockers" items={note.blockers} />
        {note.changes.length > 0 ? (
          <NoteList label={`Changed since revision ${note.previousRevision}`} items={note.changes} />
        ) : null}
        <div className="structured-note-next">
          <dt>Next action</dt>
          <dd>{note.nextAction}</dd>
        </div>
      </dl>
      {note.sources.length > 0 ? (
        <details className="structured-note-sources">
          <summary>Sources · {note.sources.length}</summary>
          <ul className="structured-note-list">
            {note.sources.map((item, index) => (
              <li key={`${index}-${item.label}`}>
                <span className="structured-note-source-kind">{sourceKindLabel(item.kind)}</span> {item.label}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      <PulseTree repo={note.repo} />
    </div>
  );
}

export function LedgerBriefView({
  ledger,
  selectedBranch,
  onSelectBranch,
  onCloseBranch,
  newWork,
  busyId,
  onApprove,
  onRetire,
  onResolveDispute,
}: {
  ledger: PulseLedgerData;
  selectedBranch: string | null;
  onSelectBranch: (branch: string) => void;
  onCloseBranch?: (branch: string) => void;
  newWork?: React.ComponentProps<typeof ColdStartBriefForm>;
  busyId: string | null;
  onApprove: (itemId: string) => void;
  onRetire: (itemId: string) => void;
  onResolveDispute: (subject: string, action: "approve_candidate" | "retire_subject" | "retire_candidates", candidateId?: string) => void;
}) {
  const activeConstraints = ledger.items.filter((i) => i.kind === "constraint" && i.status !== "retired");
  const activeDecisions = ledger.items.filter((i) => i.kind === "decision" && i.status !== "retired");
  const activeWorkstream =
    ledger.workstreams.find((w) => w.branch === selectedBranch) ??
    ledger.workstreams.find((w) => w.branch === ledger.briefBranch) ?? ledger.workstreams[0] ?? null;
  const save = activeWorkstream?.branch === ledger.briefBranch ? ledger.branchSave : null;

  return (
    <div className="structured-note pulse-ledger-brief">
      <p className="structured-note-meta">
        <span>Ledger revision {ledger.revision}</span>
        {activeWorkstream && !(activeWorkstream.repo && isUnobservedRepoSnapshot(activeWorkstream.repo)) ? (
          <>
            <span aria-hidden>·</span>
            <span>branch {activeWorkstream.branch}</span>
            {onCloseBranch && activeWorkstream.repo && activeWorkstream.branch !== "HEAD" ? (
              <button
                type="button"
                className="project-pulse-inline-btn"
                disabled={busyId !== null}
                aria-haspopup="dialog"
                aria-label={`Close branch ${activeWorkstream.branch}`}
                onClick={() => {
                  if (window.confirm(
                    `Close ${activeWorkstream.branch}?\n\nNew agents will stop seeing this branch’s goal, tasks, blockers, checks and next steps. Decisions, history and the Git branch stay intact.`
                  )) onCloseBranch(activeWorkstream.branch);
                }}
              >
                Close branch
              </button>
            ) : null}
          </>
        ) : null}
        {save?.at !== undefined ? (
          <>
            <span aria-hidden>·</span>
            <span>saved{save.agent ? ` by ${save.agent} ·` : ""} {timeAgo(save.at)}</span>
          </>
        ) : null}
      </p>

      {ledger.workstreams.length > 1 ? (
        <div className="pulse-branch-pills" role="tablist" aria-label="Branch workstreams">
          {ledger.workstreams.map((ws) => {
            const active = activeWorkstream?.branch === ws.branch;
            return (
              <button
                key={ws.branch}
                type="button"
                role="tab"
                aria-selected={active}
                className={`pulse-branch-pill${active ? " pulse-branch-pill--active" : ""}`}
                onClick={() => onSelectBranch(ws.branch)}
              >
                {ws.repo && isUnobservedRepoSnapshot(ws.repo) ? "Initial context" : ws.branch}
              </button>
            );
          })}
        </div>
      ) : null}

      {ledger.disputes.length > 0 ? (
        <div className="structured-note-warning pulse-disputes-banner" role="status">
          <p>
            <strong>{ledger.disputes.length} open dispute{ledger.disputes.length === 1 ? "" : "s"}.</strong>{" "}
            An agent tried to change a standing rule. Pick what stands:
          </p>
          <ul className="pulse-disputes-list">
            {ledger.disputes.map((d) => {
              const subjectItem = ledger.items.find((i) => i.id === d.subject);
              const candidateClaims = d.claims.filter((c) => Boolean(c.itemId));
              return (
                <li key={d.id} className="pulse-dispute-item">
                  <div className="pulse-dispute-head">
                    <code>{d.subject}</code>
                    <span>{subjectItem?.text ?? d.subject}</span>
                  </div>
                  {d.claims.map((c, idx) => (
                    <p key={`${d.id}-${idx}`} className="pulse-dispute-claim">
                      {c.itemId ? <code>{c.itemId}</code> : null}{" "}
                      {c.text ? `“${c.text}”` : c.kind} — {c.reason}
                      {c.by ? ` (${c.by})` : ""}
                    </p>
                  ))}
                  <div className="project-pulse-row-actions">
                    {candidateClaims.map((c) => (
                      <button
                        key={`approve-${c.itemId}`}
                        type="button"
                        className="project-pulse-inline-btn project-pulse-inline-btn--primary"
                        disabled={busyId === `dispute:${d.subject}`}
                        onClick={() => onResolveDispute(d.subject, "approve_candidate", c.itemId ?? undefined)}
                      >
                        Approve {c.itemId}
                      </button>
                    ))}
                    <button
                      type="button"
                      className="project-pulse-inline-btn"
                      disabled={busyId === `dispute:${d.subject}`}
                      onClick={() => onResolveDispute(d.subject, "retire_candidates")}
                    >
                      Reject proposal
                    </button>
                    <button
                      type="button"
                      className="project-pulse-inline-btn"
                      disabled={busyId === `dispute:${d.subject}`}
                      onClick={() => onResolveDispute(d.subject, "retire_subject")}
                    >
                      Retire {d.subject}
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}

      <dl className="project-memory-fields">
        {activeWorkstream?.goal ? (
          <div>
            <dt>Goal</dt>
            <dd>{activeWorkstream.goal}</dd>
          </div>
        ) : null}

        {activeConstraints.length > 0 ? (
          <div>
            <dt>Constraints</dt>
            <dd>
              <ul className="structured-note-list structured-note-decisions">
                {activeConstraints.map((c) => (
                  <li key={c.id} className="pulse-ledger-item-row">
                    <div className="pulse-ledger-item-body">
                      <code className="pulse-ledger-id">{c.id}</code>
                      <span
                        className={`structured-note-badge${c.origin === "human" ? " structured-note-badge--approved" : ""}`}
                      >
                        {c.origin === "human" ? "You" : "Agent report"}
                      </span>
                      <span className="structured-note-decision">{c.text}</span>
                    </div>
                    <div className="pulse-ledger-item-actions">
                      {c.origin !== "human" ? (
                        <button
                          type="button"
                          className="project-pulse-inline-btn"
                          disabled={busyId === c.id}
                          onClick={() => onApprove(c.id)}
                        >
                          Promote
                        </button>
                      ) : null}
                      <button
                        type="button"
                        className="project-pulse-inline-btn"
                        disabled={busyId === c.id}
                        onClick={() => onRetire(c.id)}
                      >
                        Retire
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </dd>
          </div>
        ) : null}

        {activeDecisions.length > 0 ? (
          <div>
            <dt>Decisions</dt>
            <dd>
              <ul className="structured-note-list structured-note-decisions">
                {activeDecisions.map((d) => {
                  const isApproved = d.status === "approved";
                  return (
                    <li key={d.id} className="pulse-ledger-item-row">
                      <div className="pulse-ledger-item-body">
                        <code className="pulse-ledger-id">{d.id}</code>
                        <span
                          className={`structured-note-badge${isApproved ? " structured-note-badge--approved" : ""}`}
                        >
                          {isApproved ? "Approved" : d.origin === "human" ? "You" : "Agent report"}
                        </span>
                        <span className="structured-note-decision">{d.text}</span>
                        {d.reason ? <span className="structured-note-reason">{d.reason}</span> : null}
                      </div>
                      <div className="pulse-ledger-item-actions">
                        {!isApproved ? (
                          <button
                            type="button"
                            className="project-pulse-inline-btn project-pulse-inline-btn--primary"
                            disabled={busyId === d.id}
                            onClick={() => onApprove(d.id)}
                          >
                            Approve
                          </button>
                        ) : null}
                        <button
                          type="button"
                          className="project-pulse-inline-btn"
                          disabled={busyId === d.id}
                          onClick={() => onRetire(d.id)}
                        >
                          Retire
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </dd>
          </div>
        ) : null}

        {activeWorkstream && activeWorkstream.tasks.length > 0 ? (
          <NoteList
            label="Tasks"
            items={activeWorkstream.tasks.map((t) => `[${t.status}] ${t.text}`)}
          />
        ) : null}

        {activeWorkstream && activeWorkstream.blockers.length > 0 ? (
          <NoteList label="Blockers" items={activeWorkstream.blockers.map((b) => b.text)} />
        ) : null}

        {activeWorkstream && activeWorkstream.evidence.length > 0 ? (
          <div>
            <dt>Evidence</dt>
            <dd>
              <ul className="structured-note-list pulse-evidence-list">
                {activeWorkstream.evidence.map((ev, index) => (
                  <li key={`${index}-${ev.command}`} className="pulse-evidence-row">
                    <code>{ev.command}</code>
                    <span className={`pulse-evidence-badge pulse-evidence-badge--${ev.exitCode === 0 ? "pass" : "fail"}`}>
                      exit {ev.exitCode}
                    </span>
                    <span className="structured-note-source-kind">
                      {ev.capturedBy === "hook" ? "hook" : "agent"}
                    </span>
                  </li>
                ))}
              </ul>
            </dd>
          </div>
        ) : null}

        {activeWorkstream && activeWorkstream.nextActions.length > 0 ? (
          <div className="structured-note-next">
            <dt>Next action</dt>
            <dd>{activeWorkstream.nextActions.map((n) => n.text).join(" · ")}</dd>
          </div>
        ) : null}
      </dl>

      {activeWorkstream?.repo ? <PulseTree repo={activeWorkstream.repo} /> : null}
      {!activeWorkstream && newWork ? <ColdStartBriefForm {...newWork} afterClose /> : null}
    </div>
  );
}

export function ColdStartBriefForm({
  busy,
  onSubmit,
  afterClose,
}: {
  busy: boolean;
  afterClose?: boolean;
  onSubmit: (values: { goal: string; constraint: string; decision: string; nextAction: string }) => Promise<boolean>;
}) {
  const [goal, setGoal] = useState("");
  const [constraint, setConstraint] = useState("");
  const [decision, setDecision] = useState("");
  const [nextAction, setNextAction] = useState("");

  const hasAny = Boolean(goal.trim() || constraint.trim() || decision.trim() || nextAction.trim());

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hasAny || busy) return;
    const ok = await onSubmit({ goal, constraint, decision, nextAction });
    if (ok) {
      setGoal("");
      setConstraint("");
      setDecision("");
      setNextAction("");
    }
  };

  return (
    <form className="pulse-cold-start" onSubmit={(e) => void handleSubmit(e)}>
      <p className="project-pulse-muted">
        {afterClose ? "No active branch. Give the next agent a goal or a next action." :
          "No brief yet. Seed the starting lines so your first agent session starts warm:"}
      </p>
      <label className="pulse-cold-start-field">
        <span>Goal</span>
        <input
          type="text"
          value={goal}
          onChange={(e) => setGoal(e.target.value)}
          placeholder="What are you building right now?"
          maxLength={600}
        />
      </label>
      <label className="pulse-cold-start-field">
        <span>Key constraint</span>
        <input
          type="text"
          value={constraint}
          onChange={(e) => setConstraint(e.target.value)}
          placeholder="e.g. Never widen OAuth scopes"
          maxLength={280}
        />
      </label>
      <label className="pulse-cold-start-field">
        <span>{afterClose ? "Decision" : "First decision"}</span>
        <input
          type="text"
          value={decision}
          onChange={(e) => setDecision(e.target.value)}
          placeholder="e.g. Keep Pulse to three panels"
          maxLength={280}
        />
      </label>
      <label className="pulse-cold-start-field">
        <span>Next action</span>
        <input
          type="text"
          value={nextAction}
          onChange={(e) => setNextAction(e.target.value)}
          placeholder="What should the next agent do first?"
          maxLength={280}
        />
      </label>
      <div className="project-pulse-row-actions">
        <button
          type="submit"
          className="project-pulse-inline-btn project-pulse-inline-btn--primary"
          disabled={!hasAny || busy}
        >
          {busy ? "Saving…" : afterClose ? "Start new work" : "Seed brief"}
        </button>
      </div>
    </form>
  );
}

export function PulseWritebackStatus({
  latestDelivery,
  latestCheckpoint,
  latestHandoffAt,
}: {
  latestDelivery: PulseLedgerDelivery | null;
  latestCheckpoint: PulseLedgerCheckpoint | null;
  latestHandoffAt: number;
}) {
  const verdict = latestDelivery?.verdict;
  const kind = typeof verdict === "string" ? verdict : verdict?.kind;
  const showCheckpoint = latestCheckpoint?.unsealed ?? Boolean(latestCheckpoint && latestCheckpoint.receivedAt > latestHandoffAt);
  if (!latestDelivery && !showCheckpoint) return null;

  return (
    <div className="pulse-writeback-status">
      {latestDelivery ? (
        <div className="pulse-writeback-chip">
          <span>Last resume: r{latestDelivery.revision} ({latestDelivery.destination})</span>
          {kind ? (
            <span className={`pulse-verdict-badge pulse-verdict-badge--${verdictTone(kind)}`}>
              {kind}
            </span>
          ) : null}
        </div>
      ) : null}
      {showCheckpoint && latestCheckpoint ? (
        <div className="pulse-writeback-chip pulse-writeback-chip--checkpoint" role="status">
          <span>
            Unsealed checkpoint ({latestCheckpoint.source} · {latestCheckpoint.branch} ·{" "}
            {latestCheckpoint.changedFilesCount} file{latestCheckpoint.changedFilesCount === 1 ? "" : "s"}
            {latestCheckpoint.evidence.length > 0
              ? ` · ${latestCheckpoint.evidence.length} check${latestCheckpoint.evidence.length === 1 ? "" : "s"}`
              : ""})
          </span>
          <em>{timeAgo(latestCheckpoint.capturedAt)}</em>
        </div>
      ) : null}
    </div>
  );
}

export function ProjectPulse({
  project,
  allObjects,
  activity,
  onCapture,
  onUpdateCapture,
}: Props) {
  const [copyBusy, setCopyBusy] = useState(false);
  const [quickText, setQuickText] = useState("");
  const [quickKind, setQuickKind] = useState<"note" | "decision" | "constraint">("note");
  const [quickBusy, setQuickBusy] = useState(false);
  const [busyLedgerId, setBusyLedgerId] = useState<string | null>(null);
  const [coldStartBusy, setColdStartBusy] = useState(false);
  const [selection, setSelection] = useState<{ projectId: string; branch: string } | null>(null);
  const selectedBranch = selection?.projectId === project.id ? selection.branch : null;

  const memory = useQuery(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (api as any).projectMemories.getForProject,
    { projectId: project.id as Id<"objects"> }
  ) as ProjectMemory | null | undefined;
  const agentEvents = useQuery(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (api as any).agentEvents.listForProject,
    { projectId: project.id as Id<"objects">, limit: PACKET_AGENT_EVENT_FETCH_LIMIT }
  ) as AgentEvent[] | undefined;
  const handoffs = useQuery(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (api as any).handoffs.listForProject,
    { projectId: project.id as Id<"objects">, limit: 6 }
  ) as Handoff[] | undefined;
  const projectActions = useQuery(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (api as any).actions.listForProject,
    { projectId: project.id as Id<"objects"> }
  ) as ProjectAction[] | undefined;
  const ledger = useQuery(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (api as any).ledgerHuman.getForProject,
    { projectId: project.id as Id<"objects">, ...(selectedBranch ? { branch: selectedBranch } : {}) }
  ) as PulseLedgerData | null | undefined;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const dismissAgentEvent = useMutation((api as any).agentEvents.dismiss);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const acceptAgentEvent = useMutation((api as any).agentEvents.accept);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const putObject = useMutation((api as any).objects.put);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const approveLedgerItem = useMutation((api as any).ledgerHuman.approveItem);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const closeLedgerBranch = useMutation((api as any).ledgerHuman.closeBranch);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const retireLedgerItem = useMutation((api as any).ledgerHuman.retireItem);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const resolveLedgerDispute = useMutation((api as any).ledgerHuman.resolveDispute);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const seedColdStartMut = useMutation((api as any).ledgerHuman.seedColdStart);

  const model = useMemo(
    () => buildProjectPulseModel({
      project,
      allObjects,
      activity,
      memories: memory ? [memory] : [],
      actions: projectActions ?? [],
      agentEvents: agentEvents ?? [],
    }),
    [project, allObjects, activity, memory, projectActions, agentEvents]
  );

  const actionQueue = useMemo(
    () => selectProjectActionQueue(projectActions ?? []),
    [projectActions]
  );

  const hasLedgerBrief = Boolean(
    ledger && ledger.mode === "on" && (ledger.revision > 0 || ledger.items.length > 0 || ledger.workstreams.length > 0)
  );

  // Never offer the project-wide fallback while a branch brief is loading.
  const livePacket = useMemo(
    () => ledger === undefined || (hasLedgerBrief && !ledger?.renderedBrief) ? "" : livePulseBriefPacket({
      project,
      model,
      actionQueue,
      agentEvents: agentEvents ?? [],
      handoffs: handoffs ?? [],
      ledgerBrief: hasLedgerBrief ? ledger?.renderedBrief ?? null : null,
    }),
    [project, model, actionQueue, agentEvents, handoffs, hasLedgerBrief, ledger]
  );

  const structuredNote = useMemo(
    () => structuredNoteView(handoffs ?? [], agentEvents ?? [], model.projectCaptures),
    [handoffs, agentEvents, model.projectCaptures]
  );
  const brief = builderBriefFields(memory ?? null, {
    actions: projectActions ?? [],
    captures: model.latestCaptures,
    agentEvents: agentEvents ?? [],
  });

  const latestHandoffAt = useMemo(() => {
    const handoffMax = (handoffs ?? []).reduce((max, h) => Math.max(max, h.generatedAt ?? 0), 0);
    const sealMax = (ledger?.workstreams ?? []).reduce((max, ws) => Math.max(max, ws.lastSealAt ?? 0), 0);
    return Math.max(handoffMax, sealMax);
  }, [handoffs, ledger?.workstreams]);

  // Strictly read-only copy: never creates a synthetic handoff row or mutates captures.
  const handleCopyBrief = async () => {
    if (copyBusy || !livePacket) return;
    setCopyBusy(true);
    try {
      await navigator.clipboard.writeText(livePacket);
      toast.success(BUILDER_BRIEF_COPY_SUCCESS_TOAST);
    } catch (err) {
      console.error("[ProjectPulse] copy brief", err);
      toast.error(BUILDER_BRIEF_COPY_ERROR_TOAST);
    } finally {
      setCopyBusy(false);
    }
  };

  const handleQuickCapture = async (e: React.FormEvent) => {
    e.preventDefault();
    const content = quickText.trim();
    if (!content || quickBusy) return;
    setQuickBusy(true);
    try {
      const now = Date.now();
      await putObject({
        kind: "note",
        content,
        projectId: project.id,
        captureType: quickKind === "decision" ? "decision" : "thought",
        pinnedAsDecision: quickKind === "decision",
        captureStatus: "sorted",
        tags: quickKind === "constraint" ? ["constraint"] : quickKind === "decision" ? ["decision"] : [],
        source: "pulse-quick-capture",
        createdAt: now,
        modifiedAt: now,
      });
      setQuickText("");
      toast.success(
        quickKind === "decision"
          ? "Pinned decision saved"
          : quickKind === "constraint"
            ? "Constraint saved"
            : "Captured"
      );
    } catch (err) {
      console.error("[ProjectPulse] quick capture", err);
      toast.error("Could not save capture");
    } finally {
      setQuickBusy(false);
    }
  };

  const handleTogglePin = async (item: AnyObject) => {
    try {
      const nextPinned = !item.pinnedAsDecision;
      await onUpdateCapture(item.id, {
        pinnedAsDecision: nextPinned,
        ...(nextPinned ? { captureType: "decision" } : {}),
      });
      toast.success(nextPinned ? "Pinned as decision" : "Unpinned");
    } catch (err) {
      console.error("[ProjectPulse] toggle pin", err);
      toast.error("Could not update capture");
    }
  };

  const handleCloseBranch = async (branch: string) => {
    if (!ledger) return;
    setBusyLedgerId("close-branch");
    try {
      const res = await closeLedgerBranch({ projectId: project.id as Id<"objects">, branch, expectedRevision: ledger.revision });
      if (!res?.ok) toast.error(res?.error ?? "Could not close branch");
      else {
        setSelection(null);
        toast.success(`Closed ${branch} in Hypher. Decisions and history kept.`);
      }
    } catch {
      toast.error("Could not close branch");
    } finally {
      setBusyLedgerId(null);
    }
  };

  const handleApproveLedgerItem = async (itemId: string) => {
    setBusyLedgerId(itemId);
    try {
      const res = await approveLedgerItem({ projectId: project.id as Id<"objects">, itemId });
      if (!res?.ok) toast.error(res?.error ?? `Could not approve ${itemId}`);
      else toast.success(`${itemId} approved`);
    } catch (err) {
      console.error("[ProjectPulse] approve ledger item", err);
      toast.error(`Could not approve ${itemId}`);
    } finally {
      setBusyLedgerId(null);
    }
  };

  const handleRetireLedgerItem = async (itemId: string) => {
    setBusyLedgerId(itemId);
    try {
      const res = await retireLedgerItem({ projectId: project.id as Id<"objects">, itemId });
      if (!res?.ok) toast.error(res?.error ?? `Could not retire ${itemId}`);
      else toast.success(`${itemId} retired`);
    } catch (err) {
      console.error("[ProjectPulse] retire ledger item", err);
      toast.error(`Could not retire ${itemId}`);
    } finally {
      setBusyLedgerId(null);
    }
  };

  const handleResolveDispute = async (
    subject: string,
    action: "approve_candidate" | "retire_subject" | "retire_candidates",
    candidateId?: string
  ) => {
    setBusyLedgerId(`dispute:${subject}`);
    try {
      const res = await resolveLedgerDispute({
        projectId: project.id as Id<"objects">,
        subject,
        action,
        ...(candidateId ? { candidateId } : {}),
      });
      if (!res?.ok) toast.error(res?.error ?? "Could not resolve dispute");
      else toast.success("Dispute resolved");
    } catch (err) {
      console.error("[ProjectPulse] resolve dispute", err);
      toast.error("Could not resolve dispute");
    } finally {
      setBusyLedgerId(null);
    }
  };

  const handleSeedColdStart = async (values: {
    goal: string;
    constraint: string;
    decision: string;
    nextAction: string;
  }): Promise<boolean> => {
    setColdStartBusy(true);
    try {
      const res = await seedColdStartMut({
        projectId: project.id as Id<"objects">,
        ...(values.goal.trim() ? { goal: values.goal.trim() } : {}),
        ...(values.constraint.trim() ? { constraint: values.constraint.trim() } : {}),
        ...(values.decision.trim() ? { decision: values.decision.trim() } : {}),
        ...(values.nextAction.trim() ? { nextAction: values.nextAction.trim() } : {}),
      });
      if (!res?.ok) {
        toast.error(res?.error ?? "Could not seed brief");
        return false;
      }
      toast.success("Brief seeded");
      return true;
    } catch (err) {
      console.error("[ProjectPulse] seed cold start", err);
      toast.error("Could not seed brief");
      return false;
    } finally {
      setColdStartBusy(false);
    }
  };

  const handleAgentDismiss = async (event: AgentEvent) => {
    try {
      await dismissAgentEvent({ eventId: event.id as Id<"agentEvents">, reviewedAt: Date.now() });
      toast.success("Agent update dismissed");
    } catch (err) {
      console.error("[ProjectPulse] dismiss agent event", err);
      toast.error("Could not update agent event");
    }
  };

  const handleAcceptAgentEvent = async (event: AgentEvent) => {
    try {
      await acceptAgentEvent({
        eventId: event.id as Id<"agentEvents">,
        projectId: project.id as Id<"objects">,
        acceptedAt: Date.now(),
      });
      toast.success("Accepted into memory");
    } catch (err) {
      console.error("[ProjectPulse] accept agent event", err);
      toast.error("Could not accept agent update");
    }
  };

  return (
    <section className="project-pulse">
      <header className="project-pulse-hero">
        <div>
          <p className="project-pulse-kicker">Pulse</p>
          <h1>{project.name}</h1>
          {project.githubRepo ? (
            <p className="project-pulse-summary project-pulse-repo">{project.githubRepo}</p>
          ) : null}
        </div>
        <div className="project-pulse-actions">
          <button type="button" className="project-pulse-btn" onClick={onCapture}>
            Add context
          </button>
          <button type="button" className="project-pulse-btn project-pulse-btn--primary" disabled={copyBusy || !livePacket} onClick={() => void handleCopyBrief()}>
            {copyBusy ? "Copying…" : BUILDER_BRIEF_COPY_LABEL}
          </button>
        </div>
      </header>

      <CouncilControls key={project.id} projectId={project.id as Id<"objects">} />

      <div className="project-pulse-grid">
        <section className="project-pulse-panel">
          <div className="project-pulse-panel-head">
            <span className="panel-index" aria-hidden>01</span>
            <h2>Latest</h2>
            <span>{model.latestCaptures.length}</span>
          </div>
          <form className="pulse-quick-capture" onSubmit={(e) => void handleQuickCapture(e)}>
            <input
              type="text"
              className="pulse-quick-capture-input"
              value={quickText}
              onChange={(e) => setQuickText(e.target.value)}
              placeholder="Add a note, decision, or constraint…"
              disabled={quickBusy}
            />
            <div className="pulse-quick-capture-bar">
              <select
                aria-label="Capture type"
                value={quickKind}
                onChange={(e) => setQuickKind(e.target.value as "note" | "decision" | "constraint")}
                disabled={quickBusy}
              >
                <option value="note">Note</option>
                <option value="decision">Decision (pin)</option>
                <option value="constraint">Constraint</option>
              </select>
              <button
                type="submit"
                className="project-pulse-inline-btn project-pulse-inline-btn--primary"
                disabled={quickBusy || !quickText.trim()}
              >
                {quickBusy ? "Saving…" : "Add"}
              </button>
            </div>
          </form>
          {model.latestCaptures.length > 0 ? (
            <div className="project-pulse-list">
              {model.latestCaptures.map((item) => (
                <div key={item.id} className="project-pulse-list-row project-pulse-list-row--static">
                  <span>
                    <strong>{getDisplayName(item)}</strong>
                    <small>{item.captureType?.replace("_", " ") ?? itemKindLabel(item)}</small>
                  </span>
                  <div className="pulse-capture-meta">
                    <button
                      type="button"
                      className={`pulse-pin-btn${item.pinnedAsDecision ? " pulse-pin-btn--pinned" : ""}`}
                      onClick={() => void handleTogglePin(item)}
                      title={item.pinnedAsDecision ? "Unpin decision" : "Pin as decision"}
                    >
                      {item.pinnedAsDecision ? "Pinned" : "Pin"}
                    </button>
                    <em>{timeAgo(item.modifiedAt)}</em>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="project-pulse-muted">Nothing in yet. Add one above or dump from home.</p>
          )}
        </section>

        <section className="project-pulse-panel project-pulse-panel--handoffs">
          <div className="project-pulse-panel-head">
            <span className="panel-index" aria-hidden>02</span>
            <h2>The brief</h2>
          </div>
          {ledger === undefined ? (
            <p role="status">Loading brief…</p>
          ) : hasLedgerBrief && ledger ? (
            <LedgerBriefView
              ledger={ledger}
              selectedBranch={selectedBranch}
              onSelectBranch={branch => setSelection({ projectId: project.id, branch })}
              onCloseBranch={branch => void handleCloseBranch(branch)}
              newWork={{ busy: coldStartBusy, onSubmit: handleSeedColdStart }}
              busyId={busyLedgerId}
              onApprove={(id) => void handleApproveLedgerItem(id)}
              onRetire={(id) => void handleRetireLedgerItem(id)}
              onResolveDispute={(subject, action, candidateId) => void handleResolveDispute(subject, action, candidateId)}
            />
          ) : structuredNote ? (
            <StructuredNote note={structuredNote} />
          ) : brief.empty ? (
            <ColdStartBriefForm busy={coldStartBusy} onSubmit={handleSeedColdStart} />
          ) : (
            <dl className="project-memory-fields">
              {brief.summary ? (
                <div>
                  <dt>Summary</dt>
                  <dd>{brief.summary}</dd>
                </div>
              ) : null}
              {brief.direction ? (
                <div>
                  <dt>Direction</dt>
                  <dd>{brief.direction}</dd>
                </div>
              ) : null}
              {brief.constraints.length > 0 ? (
                <div>
                  <dt>Do not</dt>
                  <dd>{brief.constraints.join(" · ")}</dd>
                </div>
              ) : null}
              {brief.decisions.length > 0 ? (
                <div>
                  <dt>Decisions</dt>
                  <dd>{brief.decisions.join(" · ")}</dd>
                </div>
              ) : null}
              {brief.questions.length > 0 ? (
                <div>
                  <dt>Open</dt>
                  <dd>{brief.questions.join(" · ")}</dd>
                </div>
              ) : null}
              {brief.nextMove ? (
                <div>
                  <dt>Next</dt>
                  <dd>{brief.nextMove}</dd>
                </div>
              ) : null}
            </dl>
          )}
          {livePacket ? (
            <details className="handoff-preview">
              <summary>Packet</summary>
              <textarea readOnly value={livePacket} />
            </details>
          ) : null}
        </section>

        <section className="project-pulse-panel project-pulse-panel--agent">
          <div className="project-pulse-panel-head">
            <span className="panel-index" aria-hidden>03</span>
            <h2>Wrote back</h2>
            <span>{agentEvents?.length ?? 0}</span>
          </div>
          <PulseWritebackStatus
            latestDelivery={ledger?.latestDelivery ?? null}
            latestCheckpoint={ledger?.latestCheckpoint ?? null}
            latestHandoffAt={latestHandoffAt}
          />
          {agentEvents?.length ? (
            <div className="agent-updates-list">
              {agentEvents.map((event) => {
                const update = agentUpdateText(event, ledger?.items);
                return (
                <article key={event.id} className="agent-update-row">
                  <div className="agent-event-meta">
                    <span>{event.source}</span>
                    <span>{event.kind.replace("_", " ")}</span>
                    <span>{timeAgo(event.createdAt)}</span>
                  </div>
                  <h3>{update.title}</h3>
                  <p>{update.body}</p>
                  <div className="project-pulse-row-actions">
                    {event.status === "accepted" ? (
                      <span className="project-pulse-accepted">Accepted</span>
                    ) : agentEventNeedsHumanAccept(event.kind, event.source) && event.status === "new" ? (
                      <button type="button" className="project-pulse-inline-btn project-pulse-inline-btn--primary" onClick={() => void handleAcceptAgentEvent(event)}>
                        Accept
                      </button>
                    ) : null}
                    {event.status === "new" ? (
                      <button type="button" className="project-pulse-inline-btn" onClick={() => void handleAgentDismiss(event)}>
                        Dismiss
                      </button>
                    ) : null}
                  </div>
                </article>
                );
              })}
            </div>
          ) : (
            <p className="project-pulse-muted">
              When an agent stops, its handoff lands here.
            </p>
          )}
        </section>
      </div>
    </section>
  );
}
