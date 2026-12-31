"use client";

import { useCallback, useMemo, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import {
  AGENT_CLI_DOORS,
  AGENT_CLI_PILOT_NOTE,
  ANY_AGENT_DOOR,
  HYPHER_CLI_PUBLISHED,
  HYPHER_INSTALL_COMMAND,
  INSTALLER_DOOR,
  agentConnectionStatus,
  cliInstallerStatus,
  formatLastUsed,
  installerConnected,
  type ApiKeyConnectionRow,
  type OAuthConnectionRow,
} from "@/lib/agentCliSetup";

const COPY_LABELS: Record<string, string> = {
  installer: "Installer command",
  "any-mcp": "MCP entry",
  "any-shell": "Shell commands",
};

export function Snippet({
  id,
  label,
  text,
  copied,
  onCopy,
}: {
  id: string;
  label: string;
  text: string;
  copied: string | null;
  onCopy: (id: string, text: string) => void;
}) {
  return (
    <div className="integrations-snippet">
      <div className="integrations-snippet-bar">
        <span>{label}</span>
        <button
          type="button"
          className="integrations-snippet-copy"
          onClick={() => onCopy(id, text)}
          aria-label={`Copy the ${COPY_LABELS[id] ?? label}`}
        >
          {copied === id ? "Copied" : "Copy"}
        </button>
      </div>
      <pre tabIndex={0} aria-label={COPY_LABELS[id] ?? label}>
        <code>{text}</code>
      </pre>
    </div>
  );
}

/** Copy to the clipboard, and say which snippet was copied for a moment. */
export function useCopySnippet() {
  const [copied, setCopied] = useState<string | null>(null);
  const copy = useCallback(async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(id);
      window.setTimeout(() => setCopied((current) => (current === id ? null : current)), 1600);
    } catch {
      toast.error("Could not copy. Select the text instead.");
    }
  }, []);
  return { copied, copy };
}

export function AgentCliSetupSection({
  connections,
  apiKeys,
  published = HYPHER_CLI_PUBLISHED,
}: {
  connections: OAuthConnectionRow[] | undefined;
  apiKeys?: ApiKeyConnectionRow[] | undefined;
  /** Whether `@litterthanlit/hypher-cli` is on npm. Until it is, nothing here offers a `hypher` command to run. */
  published?: boolean;
}) {
  const { copied, copy } = useCopySnippet();

  // Recomputed whenever the connection list changes, so "last used" stays current enough.
  const statuses = useMemo(() => {
    if (connections === undefined) return undefined;
    const now = Date.now();
    return Object.fromEntries(
      AGENT_CLI_DOORS.map((door) => {
        const status = agentConnectionStatus(door.id, connections, now);
        return [door.id, status.connected ? `Connected · ${formatLastUsed(status.lastUsedAt, now)}` : null];
      })
    ) as Record<string, string | null>;
  }, [connections]);

  const installerStatus = useMemo(() => {
    const status = cliInstallerStatus(apiKeys);
    if (!status.connected) return null;
    const now = Date.now();
    return `Connected · ${status.count} ${status.count === 1 ? "key" : "keys"} · ${formatLastUsed(status.lastUsedAt, now)}`;
  }, [apiKeys]);

  return (
    <section className="integrations-section" aria-labelledby="agent-cli-heading">
      <h4 id="agent-cli-heading" className="integrations-section-title">
        Claude Code and Codex
      </h4>
      <p className="api-keys-desc">
        Connect once on this computer. The setup is per user, not per repository, and you sign in with your
        Hypher account instead of an API key. The agent that stops saves a structured handoff;
        the agent that starts resumes it and checks branch, commit, and dirty state itself. Memory never moves
        code. Bind the repository below so handoffs find their project.
      </p>

      <div className="integrations-cli-grid">
        <article className="integrations-cli-card" data-wide="true" aria-labelledby="cli-installer">
          <header className="integrations-cli-head">
            <h5 id="cli-installer">{INSTALLER_DOOR.title}</h5>
            <span className="integrations-cli-status" data-connected={published && installerStatus ? "true" : "false"}>
              {published ? installerStatus ?? "Optional · Pilot" : "Not on npm yet"}
            </span>
          </header>
          <p className="integrations-cli-summary">{INSTALLER_DOOR.summary}</p>
          {published ? (
            <Snippet id="installer" label="Terminal, in a git repository" text={HYPHER_INSTALL_COMMAND} copied={copied} onCopy={copy} />
          ) : (
            <p className="integrations-cli-summary">{INSTALLER_DOOR.unpublished}</p>
          )}
          <ul className="integrations-cli-steps">
            {INSTALLER_DOOR.steps.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ul>
        </article>
        {AGENT_CLI_DOORS.map((door) => {
          const status = statuses?.[door.id];
          // The page can't see which agents the installer found, so it says how to check instead of "Connected".
          const viaInstaller = published && !status && installerConnected(apiKeys);
          const setup = (
            <>
              <ol className="integrations-cli-steps">
                <li>Run this once in Terminal.</li>
                <li>{door.signIn}</li>
              </ol>
              <div className="integrations-snippet">
                <div className="integrations-snippet-bar">
                  <span>Terminal</span>
                  <button
                    type="button"
                    className="integrations-snippet-copy"
                    onClick={() => void copy(door.id, door.connect)}
                    aria-label={`Copy the ${door.name} setup command`}
                  >
                    {copied === door.id ? "Copied" : "Copy"}
                  </button>
                </div>
                <pre tabIndex={0} aria-label={`${door.name} setup command`}>
                  <code>{door.connect}</code>
                </pre>
              </div>
            </>
          );
          return (
            <article key={door.id} className="integrations-cli-card" aria-labelledby={`cli-${door.id}`}>
              <header className="integrations-cli-head">
                <h5 id={`cli-${door.id}`}>{door.name}</h5>
                <span className="integrations-cli-status" data-connected={status ? "true" : "false"}>
                  {statuses === undefined ? "Checking…" : status ?? (viaInstaller ? "Through the installer" : "Not connected")}
                </span>
              </header>
              {viaInstaller ? (
                <>
                  <p className="integrations-cli-summary">
                    Nothing to paste. The installer adds Hypher to {door.name} when it finds it on your computer. If you
                    added {door.name} later, run the installer again. To check, run hypher doctor.
                  </p>
                  <details className="integrations-cli-summary">
                    <summary>Connect {door.name} without the installer</summary>
                    {setup}
                  </details>
                </>
              ) : (
                setup
              )}
              <dl className="integrations-cli-commands">
                <div>
                  <dt>When you stop, say</dt>
                  <dd>{door.save}</dd>
                </div>
                <div>
                  <dt>When you start, say</dt>
                  <dd>{door.resume}</dd>
                </div>
              </dl>
            </article>
          );
        })}
        <article className="integrations-cli-card" data-wide="true" aria-labelledby="cli-any-agent">
          <header className="integrations-cli-head">
            <h5 id="cli-any-agent">{ANY_AGENT_DOOR.title}</h5>
            <span className="integrations-cli-status" data-connected="false">
              Standard MCP or a shell
            </span>
          </header>
          {published ? (
            <>
              <p className="integrations-cli-summary">{ANY_AGENT_DOOR.summary}</p>
              <div className="integrations-cli-pair">
                <Snippet id="any-mcp" label="MCP entry" text={ANY_AGENT_DOOR.mcpEntry} copied={copied} onCopy={copy} />
                <Snippet id="any-shell" label="Shell" text={ANY_AGENT_DOOR.shell} copied={copied} onCopy={copy} />
              </div>
            </>
          ) : (
            <p className="integrations-cli-summary">{ANY_AGENT_DOOR.unpublished}</p>
          )}
          <p className="integrations-cli-summary">{ANY_AGENT_DOOR.tested}</p>
        </article>
      </div>
      <span className="sr-only" aria-live="polite">
        {copied
          ? `${COPY_LABELS[copied] ?? `${AGENT_CLI_DOORS.find((door) => door.id === copied)?.name} command`} copied`
          : ""}
      </span>

      <p className="api-keys-desc integrations-cli-note">
        {AGENT_CLI_PILOT_NOTE} Headless or cloud sessions cannot open a browser; use a key from{" "}
        <Link href="/app/settings/api-keys" className="integrations-docs-link">
          Settings → API keys
        </Link>{" "}
        there.
      </p>
    </section>
  );
}
