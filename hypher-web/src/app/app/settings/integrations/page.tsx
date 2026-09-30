"use client";

import { useState, useCallback, useMemo } from "react";
import Link from "next/link";
import { useQuery, useAction, useConvexAuth } from "convex/react";
import { toast } from "sonner";
import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import {
  buildCursorMcpInstallDeeplink,
  cursorConnectionStatus,
} from "@/lib/cursorPlugin";
import { getSettingsAccessState } from "@/lib/settingsAccess";
import { AgentCliSetupSection } from "@/components/AgentCliSetupSection";
import { SetupStatusSummary } from "@/components/SetupStatusSummary";
import {
  AGENT_CLI_DOORS,
  HYPHER_CLI_PUBLISHED,
  agentConnectionStatus,
  bindRepositoriesCliHint,
  cursorHookKeyNote,
  setupStatusRows,
  signedInLabel,
} from "@/lib/agentCliSetup";

const bindCliHint = bindRepositoriesCliHint(HYPHER_CLI_PUBLISHED);

export default function IntegrationsPage() {
  const { isLoading, isAuthenticated } = useConvexAuth();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const gateState = useQuery((api as any).beta.getGateState, isAuthenticated ? {} : "skip") as
    | { hasAccess: boolean; isAdmin: boolean }
    | undefined;
  const accessState = getSettingsAccessState({
    isLoading: isLoading || (isAuthenticated && gateState === undefined),
    isAuthenticated,
    hasBetaAccess: gateState?.hasAccess,
    isAdmin: gateState?.isAdmin,
  });
  const canQuery = accessState === "settings";

  const connectRepo = useAction(api.githubIntegrations.connectRepoToProject);
  const oauthConnections = useQuery(api.oauth.listConnections, canQuery ? {} : "skip");

  const cursorStatusLabel = useMemo(() => {
    const now = Date.now();
    return signedInLabel(cursorConnectionStatus(oauthConnections ?? [], now), now);
  }, [oauthConnections]);
  const cursorDeeplink = buildCursorMcpInstallDeeplink();

  const projects = useQuery(api.objects.list, canQuery ? {} : "skip");
  const projectList = useMemo(
    () => projects?.filter((o) => o.kind === "project") ?? [],
    [projects]
  );
  const apiKeys = useQuery(api.apiKeys.list, canQuery ? {} : "skip");

  const statusRows = useMemo(() => {
    if (oauthConnections === undefined || projects === undefined || apiKeys === undefined) return undefined;
    const now = Date.now();
    return setupStatusRows({
      published: HYPHER_CLI_PUBLISHED,
      signedIn: [
        ...AGENT_CLI_DOORS.map((door) => ({ name: door.name, ...agentConnectionStatus(door.id, oauthConnections, now) })),
        { name: "Cursor", ...cursorConnectionStatus(oauthConnections, now) },
      ],
      keys: apiKeys,
      projects: projectList,
      now,
    });
  }, [oauthConnections, projects, apiKeys, projectList]);

  const [repoByProject, setRepoByProject] = useState<Record<string, string>>({});
  const [connectingId, setConnectingId] = useState<string | null>(null);

  const handleConnectRepo = useCallback(
    async (projectId: string) => {
      const input = repoByProject[projectId]?.trim() ?? "";
      if (!input) {
        toast.error("Enter a repository URL or owner/name.");
        return;
      }
      setConnectingId(projectId);
      try {
        const result = await connectRepo({
          projectId: projectId as Id<"objects">,
          repoInput: input,
        });
        if (result.ok) {
          toast.success(`Bound ${result.repo}.`);
          setRepoByProject((prev) => ({ ...prev, [projectId]: "" }));
        } else {
          toast.error(result.error);
        }
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Could not bind repository.");
      } finally {
        setConnectingId(null);
      }
    },
    [connectRepo, repoByProject]
  );

  return (
    <div className="settings-api-keys-page">
      <div className="modal api-keys-panel api-keys-panel--page integrations-page">
        <div className="project-settings-header">
          <h3>Integrations</h3>
          <Link href="/app" className="api-keys-back-link">
            ← Back to app
          </Link>
        </div>

        {!canQuery ? (
          <div className="api-keys-auth-required">
            <p>{accessState === "loading" ? "Checking sign-in..." : accessState === "beta_required" ? "Beta access is required to manage integrations." : "Sign in to manage integrations."}</p>
            {accessState === "sign_in_required" ? (
              <Link href="/sign-in?redirect_url=/app/settings/integrations" className="settings-github-connect">
                Sign in
              </Link>
            ) : null}
          </div>
        ) : (
          <>
            <SetupStatusSummary rows={statusRows} />

            <AgentCliSetupSection connections={oauthConnections} />

            <section className="integrations-section" aria-labelledby="bind-heading">
              <h4 id="bind-heading" className="integrations-section-title">Bind repositories</h4>
              <p className="api-keys-desc">
                A project is a name and a GitHub repo, bound by a human. Paste{" "}
                <code>owner/name</code> or a GitHub URL and Bind. That is enough for handoffs and writebacks to match.
                Unbound repositories never create a project.
                {bindCliHint ? ` ${bindCliHint}` : null}
              </p>
              <div className="integrations-project-list">
                {projects !== undefined && projectList.length === 0 ? (
                  <div className="integrations-empty">
                    <p className="api-keys-empty">No projects yet. Create one, then bind its repo here.</p>
                    <Link href="/app?new=project&return=integrations" className="settings-github-connect">
                      Create a project
                    </Link>
                  </div>
                ) : null}
                {projectList.map((p) => {
                  const inputId = `bind-repo-${p._id}`;
                  return (
                    <div key={p._id} className="integrations-project-row">
                      <div className="integrations-project-name">
                        <span>{p.name}</span>
                        {p.githubRepo ? (
                          <code className="integrations-repo-badge">{p.githubRepo}</code>
                        ) : (
                          <span className="integrations-repo-unbound">Not bound</span>
                        )}
                      </div>
                      <div className="integrations-repo-form">
                        <label htmlFor={inputId} className="sr-only">
                          {p.githubRepo ? `Change the repository for ${p.name}` : `Repository for ${p.name}`}
                        </label>
                        <input
                          id={inputId}
                          type="text"
                          value={repoByProject[p._id] ?? ""}
                          onChange={(e) =>
                            setRepoByProject((prev) => ({
                              ...prev,
                              [p._id]: e.target.value,
                            }))
                          }
                          onKeyDown={(e) => {
                            if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                              e.preventDefault();
                              void handleConnectRepo(p._id);
                            }
                          }}
                          placeholder="litterthanlit/hypher or https://github.com/owner/repo"
                          autoComplete="off"
                          spellCheck={false}
                          className="settings-github-input"
                        />
                        <button
                          type="button"
                          className="settings-github-connect"
                          disabled={connectingId === p._id}
                          onClick={() => void handleConnectRepo(p._id)}
                          aria-label={`Bind the repository for ${p.name}`}
                        >
                          {connectingId === p._id ? "Binding…" : "Bind"}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>

            <section className="integrations-section" aria-labelledby="cursor-heading">
              <h4 id="cursor-heading" className="integrations-section-title">Cursor</h4>
              <p className="integrations-status">
                Status:{" "}
                <strong>
                  {oauthConnections === undefined ? "…" : cursorStatusLabel}
                </strong>
              </p>
              <p className="api-keys-desc">
                Install the Hypher plugin in Cursor, then authorize with your Hypher account. Opening a bound repo
                loads the project note; <code>/hypher-handoff</code> writes back when you stop. Hooks do not run on
                Cursor cloud agents — those load the note through MCP.
              </p>
              <p className="api-keys-desc">{cursorHookKeyNote(HYPHER_CLI_PUBLISHED)}</p>
              <div className="integrations-pat-form">
                <a href={cursorDeeplink} className="settings-github-connect">
                  Add to Cursor
                </a>
                <a
                  href="https://github.com/litterthanlit/hypher/tree/main/extensions/cursor"
                  target="_blank"
                  rel="noreferrer"
                  className="integrations-docs-link"
                >
                  Local install docs
                </a>
              </div>
            </section>
          </>
        )}
      </div>
    </div>
  );
}
