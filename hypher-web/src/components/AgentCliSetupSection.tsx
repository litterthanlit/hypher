"use client";

import { useCallback, useMemo, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import {
  AGENT_CLI_DOORS,
  AGENT_CLI_PILOT_NOTE,
  agentConnectionStatus,
  formatLastUsed,
  type OAuthConnectionRow,
} from "@/lib/agentCliSetup";

const HANDOFF_DOCS_URL =
  "https://github.com/litterthanlit/hypher/blob/main/hypher-web/docs/codex-claude-handoff.md";

export function AgentCliSetupSection({ connections }: { connections: OAuthConnectionRow[] | undefined }) {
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

  return (
    <section className="integrations-section" aria-labelledby="agent-cli-heading">
      <h4 id="agent-cli-heading" className="integrations-section-title">
        Claude Code and Codex
      </h4>
      <p className="api-keys-desc">
        Connect once on this computer and it works in every repository, in the terminal and the desktop apps.
        Sign in with your Hypher account; there is no API key. The agent that stops saves a structured handoff;
        the agent that starts resumes it and checks branch, commit, and dirty state itself. Memory never moves
        code. Bind the repository below so handoffs find their project.
      </p>

      <div className="integrations-cli-grid">
        {AGENT_CLI_DOORS.map((door) => {
          const status = statuses?.[door.id];
          return (
            <article key={door.id} className="integrations-cli-card" aria-labelledby={`cli-${door.id}`}>
              <header className="integrations-cli-head">
                <h5 id={`cli-${door.id}`}>{door.name}</h5>
                <span className="integrations-cli-status" data-connected={status ? "true" : "false"}>
                  {statuses === undefined ? "Checking…" : status ?? "Not connected"}
                </span>
              </header>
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
      </div>
      <span className="sr-only" aria-live="polite">
        {copied ? `${AGENT_CLI_DOORS.find((door) => door.id === copied)?.name} command copied` : ""}
      </span>

      <p className="api-keys-desc integrations-cli-note">
        {AGENT_CLI_PILOT_NOTE} Headless or cloud sessions cannot open a browser; use a key from{" "}
        <Link href="/app/settings/api-keys" className="integrations-docs-link">
          Settings → API keys
        </Link>{" "}
        there.{" "}
        <a href={HANDOFF_DOCS_URL} target="_blank" rel="noreferrer" className="integrations-docs-link">
          Handoff run path
        </a>
      </p>
    </section>
  );
}
