"use client";

import type { Project } from "@/types";
import type { SetupStatusRow } from "@/lib/agentCliSetup";
import { SettingsHubLinks } from "./SettingsHubLinks";
import { SetupStatusSummary } from "./SetupStatusSummary";

interface Props {
  /** `undefined` while the project list loads, so an empty state never flashes. */
  projects: Project[] | undefined;
  /** `undefined` while the setup queries load. */
  setupRows: SetupStatusRow[] | undefined;
  onAddContext: () => void;
  onSelectProject: (id: string) => void;
}

function timeAgo(ts: number): string {
  const diff = Date.now() - ts;
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return "Yesterday";
  if (days < 7) return `${days} days ago`;
  if (days < 30) return `${Math.floor(days / 7)}w ago`;
  return new Date(ts).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

/**
 * The app's landing page: every project, where setup stands, and the way into
 * Settings. A list and states, never metrics. Adding context is one step away.
 */
export function Overview({ projects, setupRows, onAddContext, onSelectProject }: Props) {
  const sorted = projects
    ? [...projects].sort((a, b) => (b.lastActivity ?? b.modifiedAt) - (a.lastActivity ?? a.modifiedAt))
    : undefined;

  return (
    <div className="dashboard overview">
      <header className="overview-header">
        <h2 className="dashboard-title">Overview</h2>
        <button
          type="button"
          className="project-pulse-btn project-pulse-btn--primary"
          onClick={onAddContext}
          title="Add context (⌘N)"
        >
          Add context
        </button>
      </header>

      <section className="overview-section" aria-labelledby="overview-projects-heading">
        <h3 id="overview-projects-heading" className="integrations-section-title">
          Projects
        </h3>
        {sorted === undefined ? (
          <p className="api-keys-desc" role="status">Loading…</p>
        ) : sorted.length === 0 ? (
          <p className="api-keys-desc">
            No projects yet. Add context and put it on a project; it shows up here, ready to bind to its repo.
          </p>
        ) : (
          <div className="dashboard-grid">
            {sorted.map((project) => (
              <article key={project.id} className="dashboard-card">
                <div className="dashboard-card-top">
                  <button
                    type="button"
                    className="dashboard-card-name dashboard-card-name-btn"
                    onClick={() => onSelectProject(project.id)}
                  >
                    {project.name}
                  </button>
                </div>
                <div className="dashboard-card-bottom">
                  {project.githubRepo ? (
                    <code className="integrations-repo-badge">{project.githubRepo}</code>
                  ) : (
                    <span className="dashboard-card-count">No repo bound</span>
                  )}
                  <span className="dashboard-card-activity">
                    {timeAgo(project.lastActivity ?? project.modifiedAt)}
                  </span>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      <div className="overview-columns">
        <SetupStatusSummary rows={setupRows} variant="overview" />
        <section className="overview-section" aria-labelledby="overview-settings-heading">
          <h3 id="overview-settings-heading" className="integrations-section-title">
            Settings
          </h3>
          <SettingsHubLinks />
        </section>
      </div>
    </div>
  );
}
