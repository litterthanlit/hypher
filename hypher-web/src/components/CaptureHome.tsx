"use client";

import { useState, useRef, useEffect, useCallback, useMemo } from "react";
import { UserButton } from "@clerk/nextjs";
import Link from "next/link";
import type { CaptureResult, Project, ProjectSuggestion, AnyObject } from "@/types";
import { getDisplayName } from "@/types";
import { mergeCaptureDraft } from "@/lib/fileIngest";
import { mayFocusNote } from "@/lib/noteFocus";
import { FirstProjectSetup } from "./FirstProjectSetup";
import { HypherMark } from "./HypherMark";
import { ProjectAssignPopup } from "./ProjectAssignPopup";

interface Props {
  projects: Project[];
  /** False until the first project list arrives, so a returning person never sees the first-run setup flash by. */
  projectsLoaded: boolean;
  allObjects: AnyObject[];
  targetProject?: Project | null;
  onClearTargetProject?: () => void;
  stagedDraft?: { text: string; nonce: number } | null;
  onStagedDraftApplied?: () => void;
  onCapture: (text: string, projectId?: string | null) => Promise<CaptureResult>;
  onAssignCaptured: (noteId: string, projectId: string) => Promise<void>;
  onKeepInInbox: (noteId: string) => Promise<void>;
  onArchiveCapture?: (noteId: string) => Promise<void>;
  onCreateProjectAndCapture: (projectName: string, noteId: string) => Promise<void>;
  onNavigateToWorkspace: () => void;
  onCreateProject?: () => void;
  onProjectClick: (projectId: string) => void;
  onClipboardCapture?: () => void;
  onSearchClick?: () => void;
  onAddFiles?: (files: File[]) => void | Promise<void>;
}

type CaptureStep = "idle" | "assigning";

function formatRelative(ms: number): string {
  const s = Math.floor((Date.now() - ms) / 1000);
  if (s < 60) return "just now";
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  if (d === 1) return "yesterday";
  if (d < 7) return `${d}d ago`;
  const w = Math.floor(d / 7);
  if (w < 5) return `${w}w ago`;
  return `${Math.floor(d / 30)}mo ago`;
}

export function CaptureHome({
  projects,
  projectsLoaded,
  allObjects,
  targetProject,
  onClearTargetProject,
  stagedDraft,
  onStagedDraftApplied,
  onCapture,
  onAssignCaptured,
  onKeepInInbox,
  onArchiveCapture,
  onCreateProjectAndCapture,
  onNavigateToWorkspace,
  onCreateProject,
  onProjectClick,
  onClipboardCapture,
  onSearchClick,
  onAddFiles,
}: Props) {
  const [text, setText] = useState("");
  const [step, setStep] = useState<CaptureStep>("idle");
  const [aiSuggestions, setAiSuggestions] = useState<ProjectSuggestion[]>([]);
  const [capturedText, setCapturedText] = useState("");
  const [capturedNoteId, setCapturedNoteId] = useState<string | null>(null);
  const [isDragNear, setIsDragNear] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const appliedDraftNonceRef = useRef<number | null>(null);
  const noteSavedRef = useRef(false);

  const firstRun = projectsLoaded && projects.length === 0;
  const HeroTitle = firstRun ? "h2" : "h1";

  const sortedProjects = useMemo(
    () => [...projects].sort((a, b) => b.modifiedAt - a.modifiedAt),
    [projects]
  );

  const inboxItems = useMemo(
    () =>
      allObjects
        .filter((o) => o.kind !== "project" && !o.projectId && o.captureStatus !== "archived")
        .sort((a, b) => b.modifiedAt - a.modifiedAt),
    [allObjects]
  );

  useEffect(() => {
    if (!stagedDraft?.text || appliedDraftNonceRef.current === stagedDraft.nonce) return;
    appliedDraftNonceRef.current = stagedDraft.nonce;
    setText((prev) => mergeCaptureDraft(prev, [stagedDraft.text]));
    onStagedDraftApplied?.();
    inputRef.current?.focus();
  }, [stagedDraft, onStagedDraftApplied]);

  useEffect(() => {
    const onDragEnter = (e: DragEvent) => {
      if (e.dataTransfer?.types.includes("Files")) setIsDragNear(true);
    };
    const onDragLeave = (e: DragEvent) => {
      if (e.relatedTarget === null) setIsDragNear(false);
    };
    const onDrop = () => setIsDragNear(false);
    window.addEventListener("dragenter", onDragEnter);
    window.addEventListener("dragleave", onDragLeave);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("dragenter", onDragEnter);
      window.removeEventListener("dragleave", onDragLeave);
      window.removeEventListener("drop", onDrop);
    };
  }, []);

  useEffect(() => {
    const active = document.activeElement;
    const focusElsewhere = active !== null && active !== document.body && active !== inputRef.current;
    const choosingProject = step !== "idle";
    if (mayFocusNote({ choosingProject, firstRun, projectsLoaded, noteSaved: noteSavedRef.current, focusElsewhere })) {
      inputRef.current?.focus();
    }
  }, [firstRun, projectsLoaded, step]);

  const handleSubmit = useCallback(async () => {
    const trimmed = text.trim();
    if (!trimmed) return;
    if (targetProject) {
      await onCapture(trimmed, targetProject.id);
      setText("");
      return;
    }
    setCapturedText(trimmed);
    const result = await onCapture(trimmed, null);
    setCapturedNoteId(result.noteId);
    setAiSuggestions(result.suggestions);
    noteSavedRef.current = true;
    setStep("assigning");
    setText("");
  }, [onCapture, targetProject, text]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      void handleSubmit();
    }
  };

  const resetAssignState = () => {
    setStep("idle");
    setCapturedText("");
    setCapturedNoteId(null);
    setAiSuggestions([]);
  };

  const handleAssign = async (projectId: string) => {
    if (!capturedNoteId) return;
    await onAssignCaptured(capturedNoteId, projectId);
    resetAssignState();
  };

  const handleInbox = async () => {
    if (capturedNoteId) await onKeepInInbox(capturedNoteId);
    resetAssignState();
  };

  const handleDismiss = () => {
    resetAssignState();
  };

  const handleNewProject = async (name: string) => {
    if (!capturedNoteId) return;
    await onCreateProjectAndCapture(name, capturedNoteId);
    resetAssignState();
  };

  const itemCount = (pid: string) =>
    allObjects.filter((o) => o.projectId === pid && o.kind !== "project").length;

  return (
    <div className="capture-home capture-home-mock">
      <input
        ref={fileRef}
        type="file"
        hidden
        multiple
        aria-hidden
        tabIndex={-1}
        onChange={(e) => {
          const list = e.target.files;
          if (list?.length && onAddFiles) {
            void onAddFiles(Array.from(list));
          }
          e.target.value = "";
        }}
      />

      <header className="capture-chrome-mock">
        <div className="capture-chrome-mock__inner">
          <div className="capture-chrome-mock__left">
            <span className="capture-chrome-brand">
              <HypherMark />
              <span className="capture-wordmark-mock">hypher</span>
            </span>
          </div>
          <div className="capture-chrome-mock__right">
            {projects.length > 0 ? (
              <button
                type="button"
                className="capture-text-btn"
                onClick={onNavigateToWorkspace}
              >
                Projects
              </button>
            ) : null}
            {onSearchClick ? (
              <button type="button" className="capture-icon-btn" aria-label="Search" title="Search (⌘K)" onClick={onSearchClick}>
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden>
                  <circle cx="7" cy="7" r="5" />
                  <line x1="11" y1="11" x2="14" y2="14" />
                </svg>
              </button>
            ) : null}
            <Link href="/app/settings" className="capture-text-btn">
              Settings
            </Link>
            <span className="capture-user-wrap" title="Signed in">
              <UserButton />
            </span>
          </div>
        </div>
      </header>

      <main className="capture-home-mock__main">
        {firstRun ? <FirstProjectSetup /> : null}

        <section className="home-hero-mock">
          <p className="home-hero-eyebrow">
            {targetProject ? (
              <>
                Adding to {targetProject.name}{" "}
                {onClearTargetProject ? (
                  <button type="button" className="capture-text-btn" onClick={onClearTargetProject}>
                    (change)
                  </button>
                ) : null}
              </>
            ) : (
              "Dump"
            )}
          </p>
          <HeroTitle className="home-hero-title-mock">Give them the context they don&apos;t have.</HeroTitle>
          <p className="home-hero-subtitle-mock">A decision, a don&apos;t, a rant, a next move. Hypher turns it into the brief they read.</p>
          <div className="home-hero-glass">
          <div className={`home-input-shell-mock ${isDragNear ? "is-drag" : ""}`}>
            <textarea
              ref={inputRef}
              className="home-input-mock home-input-mock--area"
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={handleKeyDown}
              rows={3}
              placeholder="Don’t widen OAuth. Pulse stays three panels…"
              disabled={step === "assigning"}
            />
            <button
              type="button"
              className="home-input-submit-mock"
              aria-label="Save context"
              title="Save (⌘↵)"
              disabled={step === "assigning" || !text.trim()}
              onClick={() => void handleSubmit()}
            >
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d="M3 8h10M9 4l4 4-4 4" />
              </svg>
            </button>
          </div>

          {step === "idle" && (
            <div className="home-quick-row-mock">
              {onClipboardCapture ? (
                <button type="button" className="home-quick-mock" onClick={onClipboardCapture}>
                  Paste
                </button>
              ) : null}
              {onAddFiles ? (
                <button type="button" className="home-quick-mock" onClick={() => fileRef.current?.click()}>
                  File
                </button>
              ) : null}
              <span className="home-quick-hint">⌘↵ to save</span>
            </div>
          )}
          </div>

          {step === "assigning" && (
            <ProjectAssignPopup
              text={capturedText}
              projects={projects}
              aiSuggestions={aiSuggestions}
              onAssign={handleAssign}
              onInbox={handleInbox}
              onNewProject={handleNewProject}
              onDismiss={handleDismiss}
            />
          )}
        </section>

        <section className="home-projects-section-mock">
          <div className="home-projects-head-mock">
            <h2 className="home-projects-title-mock">Projects</h2>
            {onCreateProject ? (
              <button type="button" className="home-projects-add" onClick={onCreateProject}>
                New
              </button>
            ) : null}
          </div>

          {projects.length === 0 && step === "idle" ? (
            <div className="capture-clusters-empty">
              <p className="capture-clusters-empty-sub">
                Save something above, then put it on a project. The brief fills from there.
              </p>
            </div>
          ) : (
            <ul className="home-project-list">
              {sortedProjects.map((p, index) => (
                <li key={p.id}>
                  <button
                    type="button"
                    className="home-project-row"
                    onClick={() => onProjectClick(p.id)}
                  >
                    <span className="home-project-name-mock">
                      <span className="row-index" aria-hidden>{String(index + 1).padStart(2, "0")}</span>
                      {p.name}
                      <span className="row-arrow" aria-hidden>→</span>
                    </span>
                    <span className="home-project-foot-mock">
                      {itemCount(p.id) ? `${itemCount(p.id)}` : "—"}
                      <span aria-hidden>·</span>
                      {formatRelative(p.modifiedAt)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        {inboxItems.length > 0 ? (
          <details className="home-inbox-section">
            <summary className="home-inbox-summary">
              <span>Inbox</span>
              <span className="home-inbox-count">{inboxItems.length}</span>
            </summary>
            <ul className="home-inbox-list">
              {inboxItems.slice(0, 12).map((item) => (
                <li key={item.id} className="home-inbox-row">
                  <div className="home-inbox-text">
                    <strong>{getDisplayName(item)}</strong>
                    <small>{formatRelative(item.modifiedAt)}</small>
                  </div>
                  <div className="home-inbox-actions">
                    {sortedProjects.length > 0 ? (
                      <select
                        aria-label={`Assign ${getDisplayName(item)} to project`}
                        defaultValue=""
                        onChange={(e) => {
                          const target = e.target.value;
                          if (target) void onAssignCaptured(item.id, target);
                        }}
                      >
                        <option value="">Assign…</option>
                        {sortedProjects.map((p) => (
                          <option key={p.id} value={p.id}>{p.name}</option>
                        ))}
                      </select>
                    ) : null}
                    {onArchiveCapture ? (
                      <button
                        type="button"
                        className="project-pulse-inline-btn"
                        onClick={() => void onArchiveCapture(item.id)}
                      >
                        Archive
                      </button>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          </details>
        ) : null}
      </main>
    </div>
  );
}
