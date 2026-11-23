"use client";

import { useState } from "react";
import Link from "next/link";
import type { Project, AnyObject } from "@/types";
import { CreateForm } from "./CreateForm";
import { AgentInboxIcon, CaptureIcon, FolderIcon, PlusIcon, ProjectsIcon, SettingsIcon, UserIcon } from "./Icons";
import { HypherMark } from "./HypherMark";

interface Props {
  projects: Project[];
  selectedProjectId: string | null;
  onSelectProject: (id: string) => void;
  onAdd: (obj: AnyObject) => void;
  onGoHome: () => void;
  onDashboard: () => void;
  agentInboxCount?: number;
  onAgentInbox?: () => void;
  showBetaAdmin?: boolean;
  /** Which primary destination is current (workspace only). */
  activeSection?: "projects" | "agent" | "project";
  /** Merged onto `<aside>` (e.g. `sidebar--drawer-open` on narrow screens). */
  className?: string;
  /** Called after a navigation action so mobile drawer can close. */
  onMobileSidebarClose?: () => void;
}

export function Sidebar({
  projects, selectedProjectId,
  onSelectProject, onAdd, onGoHome, onDashboard,
  agentInboxCount = 0,
  onAgentInbox,
  showBetaAdmin,
  activeSection,
  className,
  onMobileSidebarClose,
}: Props) {
  const [showForm, setShowForm] = useState<"project" | "note" | "artifact" | null>(null);
  const closeMobile = () => { onMobileSidebarClose?.(); };

  return (
    <aside className={["sidebar", className].filter(Boolean).join(" ")}>
      <div className="sidebar-header">
        <button className="logo-btn" onClick={() => { closeMobile(); onGoHome(); }} title="Home">
          <span className="logo logo--with-mark">
            <HypherMark className="hypher-signal-mark--sidebar" />
            hypher
          </span>
        </button>
        <button className="btn-icon" onClick={() => setShowForm("project")} title="Create" aria-label="Create project">
          <PlusIcon />
        </button>
      </div>

      <nav className="sidebar-nav">
        <div className="sidebar-primary" aria-label="Workspace">
          <button
            type="button"
            className="sidebar-primary-link"
            onClick={() => { closeMobile(); onGoHome(); }}
          >
            <CaptureIcon />
            Capture
          </button>
          <button
            type="button"
            className={`sidebar-primary-link${activeSection === "projects" ? " is-active" : ""}`}
            onClick={() => { closeMobile(); onDashboard(); }}
            aria-current={activeSection === "projects" ? "page" : undefined}
          >
            <ProjectsIcon />
            All projects
          </button>
          {agentInboxCount > 0 && onAgentInbox ? (
            <button
              type="button"
              className={`sidebar-primary-link sidebar-primary-link--count${activeSection === "agent" ? " is-active" : ""}`}
              onClick={() => { closeMobile(); onAgentInbox(); }}
              aria-current={activeSection === "agent" ? "page" : undefined}
            >
              <AgentInboxIcon />
              Agent inbox
              <span className="count inbox-count" aria-label={`${agentInboxCount} to review`}>{agentInboxCount}</span>
            </button>
          ) : null}
        </div>
        <div className="section">
          <div className="section-title-row">
            <h2 className="section-title">
              Projects <span className="count">{projects.length}</span>
            </h2>
          </div>
          <ul>
            {projects.map((p) => (
              <li
                key={p.id}
                className={`sidebar-item ${selectedProjectId === p.id ? "selected" : ""}`}
                onClick={() => { closeMobile(); onSelectProject(p.id); }}
              >
                <FolderIcon className="kind-icon" />
                <div className="item-text">
                  <span className="item-name">{p.name}</span>
                  {p.githubRepo ? <span className="item-sub">{p.githubRepo}</span> : null}
                </div>
              </li>
            ))}
            {projects.length === 0 && <li className="empty-hint">No projects yet</li>}
          </ul>
        </div>

        <div className="section sidebar-footer-section">
          <Link href="/app/settings" className="sidebar-digest-btn sidebar-settings-link" onClick={closeMobile}>
            <SettingsIcon />
            Settings
          </Link>
          {showBetaAdmin ? (
            <Link href="/app/settings/beta" className="sidebar-digest-btn sidebar-settings-link" onClick={closeMobile}>
              <UserIcon />
              Pilot admin
            </Link>
          ) : null}
        </div>
      </nav>

      {showForm && (
        <CreateForm
          kind={showForm}
          onSubmit={(obj) => { closeMobile(); onAdd(obj); setShowForm(null); }}
          onCancel={() => setShowForm(null)}
        />
      )}
    </aside>
  );
}
