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
import { AgentMark } from "@/components/marketing/agentLogos";
import { HYPHER_CLI_PUBLISHED, bindRepositoriesCliHint, cursorHookKeyNote } from "@/lib/agentCliSetup";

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
  const apiKeys = useQuery(api.apiKeys.list, canQuery ? {} : "skip");

  const cursorStatus = useMemo(
    () => cursorConnectionStatus(oauthConnections ?? [], Date.now()),
    [oauthConnections]
  );
  const cursorDeeplink = buildCursorMcpInstallDeeplink();

  const projects = useQuery(api.objects.list, canQuery ? {} : "skip");
  const projectList =
    projects?.filter((o) => o.kind === "project") ?? [];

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
            <section className="integrations-section">
              <div className="integrations-cli-head">
                <div className="integrations-cli-title">
                  <AgentMark name="Cursor" className="integrations-agent-mark" />
                  <h4 className="integrations-section-title">Cursor</h4>
                </div>
                <span
                  className="integrations-cli-status"
                  data-connected={oauthConnections !== undefined && cursorStatus.connected ? "true" : "false"}
                >
                  {oauthConnections === undefined ? "Checking…" : cursorStatus.connected ? "Connected" : "Not connected"}
                </span>
              </div>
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

            <AgentCliSetupSection connections={oauthConnections} apiKeys={apiKeys} />

            <section className="integrations-section">
              <h4 className="integrations-section-title">Bind repositories</h4>
              <p className="api-keys-desc">
                A project is a name and a GitHub repo, bound by a human. Paste{" "}
                <code>owner/name</code> or a GitHub URL and Bind. That is enough for handoffs and writebacks to match.
                Unbound repositories never create a project.
                {bindCliHint ? ` ${bindCliHint}` : null}
              </p>
              <div className="integrations-project-list">
                {projectList.length === 0 && (
                  <p className="api-keys-empty">No projects yet — create one in the app first.</p>
                )}
                {projectList.map((p) => (
                  <div key={p._id} className="integrations-project-row">
                    <div className="integrations-project-name">
                      <span>{p.name}</span>
                      {p.githubRepo && (
                        <code className="integrations-repo-badge">{p.githubRepo}</code>
                      )}
                    </div>
                    <div className="integrations-repo-form">
                      <input
                        type="text"
                        value={repoByProject[p._id] ?? ""}
                        onChange={(e) =>
                          setRepoByProject((prev) => ({
                            ...prev,
                            [p._id]: e.target.value,
                          }))
                        }
                        placeholder="litterthanlit/hypher or https://github.com/owner/repo"
                        className="settings-github-input"
                      />
                      <button
                        type="button"
                        className="settings-github-connect"
                        disabled={connectingId === p._id}
                        onClick={() => void handleConnectRepo(p._id)}
                      >
                        {connectingId === p._id ? "Binding…" : "Bind"}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          </>
        )}
      </div>
    </div>
  );
}
