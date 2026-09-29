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
import {
  LOCAL_AGENT_SETUPS,
  formatLastUsed,
  localAgentConnectionStatus,
  type LocalAgentSetup,
} from "@/lib/localAgentSetup";
import { getSettingsAccessState } from "@/lib/settingsAccess";

function LocalAgentCard({
  setup,
  status,
  now,
}: {
  setup: LocalAgentSetup;
  status: { connected: boolean; lastUsedAt?: number } | undefined;
  now: number;
}) {
  const [copied, setCopied] = useState(false);
  const headingId = `integrations-agent-${setup.kind}`;

  const copy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(setup.command);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error("Could not copy. Select the command and copy it.");
    }
  }, [setup.command]);

  const statusText =
    status === undefined
      ? "Checking…"
      : status.connected
        ? `Connected · ${formatLastUsed(status.lastUsedAt, now)}`
        : "Not connected";

  return (
    <article className="integrations-agent-card" aria-labelledby={headingId}>
      <div className="integrations-agent-head">
        <h5 id={headingId} className="integrations-agent-name">{setup.name}</h5>
        <p className="integrations-agent-status" data-connected={status?.connected ? "true" : "false"}>
          <span className="integrations-agent-dot" aria-hidden="true" />
          {statusText}
        </p>
      </div>
      <ol className="integrations-agent-steps">
        <li>
          Paste this in Terminal:
          <div className="api-key-revealed-value integrations-agent-command">
            <code>{setup.command}</code>
            <button
              type="button"
              className="api-key-copy-btn"
              onClick={() => void copy()}
              aria-label={`Copy the ${setup.name} setup command`}
            >
              {copied ? "Copied" : "Copy"}
            </button>
          </div>
        </li>
        <li>{setup.signIn}</li>
        <li>{setup.use}</li>
      </ol>
      <span className="sr-only" aria-live="polite">{copied ? `${setup.name} command copied` : ""}</span>
    </article>
  );
}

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

  const cursorStatus = useMemo(
    () => cursorConnectionStatus(oauthConnections ?? [], Date.now()),
    [oauthConnections]
  );
  const cursorDeeplink = buildCursorMcpInstallDeeplink();
  const statusNow = useMemo(() => Date.now(), [oauthConnections]);
  const agentStatuses = useMemo(
    () =>
      oauthConnections === undefined
        ? undefined
        : Object.fromEntries(
            LOCAL_AGENT_SETUPS.map((setup) => [
              setup.kind,
              localAgentConnectionStatus(setup.kind, oauthConnections, statusNow),
            ])
          ),
    [oauthConnections, statusNow]
  );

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
            <section className="integrations-section" aria-labelledby="integrations-local-agents">
              <h4 id="integrations-local-agents" className="integrations-section-title">Claude Code and Codex</h4>
              <p className="api-keys-desc">
                Connect once on this computer and it works in every repository, in the terminal and the desktop
                apps. Sign in with your Hypher account; there is no API key to copy. Hypher stores the handoff note.
                Your code stays on your machine. Bind each repository below so handoffs find their project.
              </p>
              <div className="integrations-agent-grid">
                {LOCAL_AGENT_SETUPS.map((setup) => (
                  <LocalAgentCard
                    key={setup.kind}
                    setup={setup}
                    status={agentStatuses?.[setup.kind]}
                    now={statusNow}
                  />
                ))}
              </div>
            </section>

            <section className="integrations-section">
              <h4 className="integrations-section-title">Cursor</h4>
              <p className="integrations-status">
                Status:{" "}
                <strong>
                  {oauthConnections === undefined ? "…" : cursorStatus.connected ? "Connected" : "Not connected"}
                </strong>
              </p>
              <p className="api-keys-desc">
                Install the Hypher plugin in Cursor, then authorize with your Hypher account. Opening a bound repo
                loads the Builder Brief; `/hypher-handoff` writes back to Agent Inbox.
              </p>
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

            <section className="integrations-section">
              <h4 className="integrations-section-title">Bind repositories</h4>
              <p className="api-keys-desc">
                A project is a name and a GitHub repo, bound by a human. Paste{" "}
                <code>owner/name</code> or a GitHub URL and Bind. That is enough for writebacks to match.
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
