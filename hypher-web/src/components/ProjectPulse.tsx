"use client";

import { useMemo, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { toast } from "sonner";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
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
import { NEWER_CONTEXT_LABELS, compileProjectContextWithMeta } from "@/lib/projectContext";
import { PACKET_AGENT_EVENT_FETCH_LIMIT } from "../../shared/projectMemoryGenerate";
import {
  BUILDER_BRIEF_COPY_ERROR_TOAST,
  BUILDER_BRIEF_COPY_LABEL,
  BUILDER_BRIEF_COPY_SUCCESS_TOAST,
  BUILDER_BRIEF_NOTHING_RECORDED_NOTE,
  BUILDER_BRIEF_NOT_RECORDED_TOAST,
  BUILDER_BRIEF_RECORDED_NOTE,
  agentEventNeedsHumanAccept,
  copyBriefThenRecord,
  buildProjectContextInput,
  buildProjectPulseModel,
  builderBriefFields,
  livePulseBriefPacket,
  sourceKindLabel,
  structuredNoteView,
  type StructuredNoteView,
} from "@/lib/projectPulse";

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
      <div className="structured-note-tree">
        <p className="structured-note-tree-id">
          <span>{note.repo.repository ?? "repository unknown"}</span>
          <span aria-hidden>·</span>
          <span>{note.repo.branch}</span>
          <span aria-hidden>·</span>
          <span>{note.repo.commit}</span>
          <span aria-hidden>·</span>
          <span>
            {note.repo.dirty
              ? note.repo.fingerprinted ? "uncommitted edits, fingerprinted" : "uncommitted edits, not fingerprinted"
              : "clean tree"}
          </span>
        </p>
        <p className="project-pulse-muted">
          Memory does not carry code or uncommitted files. The next agent checks its own working tree against this.
        </p>
      </div>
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
  const [packetBusy, setPacketBusy] = useState(false);
  const [latestPacket, setLatestPacket] = useState("");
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

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const dismissAgentEvent = useMutation((api as any).agentEvents.dismiss);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const acceptAgentEvent = useMutation((api as any).agentEvents.accept);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const createHandoff = useMutation((api as any).handoffs.create);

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

  const livePacket = useMemo(
    () => livePulseBriefPacket({
      project,
      model,
      actionQueue,
      agentEvents: agentEvents ?? [],
      handoffs: handoffs ?? [],
    }),
    [project, model, actionQueue, agentEvents, handoffs]
  );

  const lastBrief = latestPacket
    ? { packet: latestPacket, generatedAt: null as number | null }
    : { packet: livePacket, generatedAt: null as number | null };
  const structuredNote = useMemo(
    () => structuredNoteView(handoffs ?? [], agentEvents ?? [], model.projectCaptures),
    [handoffs, agentEvents, model.projectCaptures]
  );
  const brief = builderBriefFields(memory ?? null, {
    actions: projectActions ?? [],
    captures: model.latestCaptures,
    agentEvents: agentEvents ?? [],
  });

  const handleGenerateHandoff = async () => {
    if (packetBusy) return;
    setPacketBusy(true);
    try {
      const compiled = compileProjectContextWithMeta({
        ...buildProjectContextInput({
          project,
          model,
          actionQueue,
          agentEvents: agentEvents ?? [],
        }),
        handoffs: handoffs ?? [],
        generatedAt: Date.now(),
      });
      // Copy first, while the click still counts as a user gesture; record only what was copied.
      const outcome = await copyBriefThenRecord(compiled.packet, {
        writeClipboard: (text) => navigator.clipboard.writeText(text),
        record: async () => {
          const handoffId = await createHandoff({
            projectId: project.id as Id<"objects">,
            generatedAt: compiled.generatedAt,
            targetTool: compiled.targetTool,
            packetContent: compiled.packet,
            sourceCaptures: compiled.sourceCaptureIds,
            requestedTask: compiled.requestedTask,
            status: "pending",
          });
          // The handoff is recorded once it exists; a capture that fails to link keeps the rest.
          for (const captureId of compiled.sourceCaptureIds) {
            try {
              await onUpdateCapture(captureId, { linkedHandoffId: String(handoffId) });
            } catch (err) {
              console.error("[ProjectPulse] link capture to handoff", err);
            }
          }
        },
      });
      if (outcome === "not-copied") {
        toast.error(BUILDER_BRIEF_COPY_ERROR_TOAST, { description: BUILDER_BRIEF_NOTHING_RECORDED_NOTE });
        return;
      }
      setLatestPacket(compiled.packet);
      if (outcome === "copied") {
        toast.success(BUILDER_BRIEF_COPY_SUCCESS_TOAST, { description: BUILDER_BRIEF_RECORDED_NOTE });
      } else {
        toast.warning(BUILDER_BRIEF_NOT_RECORDED_TOAST, { description: "Paste it anyway; Hypher has no record of this copy." });
      }
    } catch (err) {
      console.error("[ProjectPulse] generate handoff", err);
      toast.error(BUILDER_BRIEF_COPY_ERROR_TOAST, { description: BUILDER_BRIEF_NOTHING_RECORDED_NOTE });
    } finally {
      setPacketBusy(false);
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
          <button type="button" className="project-pulse-btn project-pulse-btn--primary" disabled={packetBusy} onClick={() => void handleGenerateHandoff()}>
            {packetBusy ? "Copying…" : BUILDER_BRIEF_COPY_LABEL}
          </button>
        </div>
      </header>

      <div className="project-pulse-grid">
        <section className="project-pulse-panel">
          <div className="project-pulse-panel-head">
            <span className="panel-index" aria-hidden>01</span>
            <h2>Latest</h2>
            <span>{model.latestCaptures.length}</span>
          </div>
          {model.latestCaptures.length > 0 ? (
            <div className="project-pulse-list">
              {model.latestCaptures.map((item) => (
                <div key={item.id} className="project-pulse-list-row project-pulse-list-row--static">
                  <span>
                    <strong>{getDisplayName(item)}</strong>
                    <small>{item.captureType?.replace("_", " ") ?? itemKindLabel(item)}</small>
                  </span>
                  <em>{timeAgo(item.modifiedAt)}</em>
                </div>
              ))}
            </div>
          ) : (
            <p className="project-pulse-muted">Nothing in yet. Add context from home.</p>
          )}
        </section>

        <section className="project-pulse-panel project-pulse-panel--handoffs">
          <div className="project-pulse-panel-head">
            <span className="panel-index" aria-hidden>02</span>
            <h2>The brief</h2>
          </div>
          {structuredNote ? (
            <StructuredNote note={structuredNote} />
          ) : brief.empty ? (
            <div className="project-brief-skeleton">
              <p className="project-pulse-muted">No summary captured yet.</p>
              <p className="project-pulse-muted">
                Give it the current goal, or start a session and we&apos;ll catch the first handoff.
                Then this fills in.
              </p>
            </div>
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
          {lastBrief ? (
            <details className="handoff-preview">
              <summary>
                Packet{lastBrief.generatedAt ? ` · ${timeAgo(lastBrief.generatedAt)}` : ""}
              </summary>
              <textarea readOnly value={lastBrief.packet} />
            </details>
          ) : null}
        </section>

        <section className="project-pulse-panel project-pulse-panel--agent">
          <div className="project-pulse-panel-head">
            <span className="panel-index" aria-hidden>03</span>
            <h2>Wrote back</h2>
            <span>{agentEvents?.length ?? 0}</span>
          </div>
          {agentEvents?.length ? (
            <div className="agent-updates-list">
              {agentEvents.map((event) => (
                <article key={event.id} className="agent-update-row">
                  <div className="agent-event-meta">
                    <span>{event.source}</span>
                    <span>{event.kind.replace("_", " ")}</span>
                    <span>{timeAgo(event.createdAt)}</span>
                  </div>
                  <h3>{event.title}</h3>
                  <p>{event.body}</p>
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
              ))}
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
