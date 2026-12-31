"use client";

import Link from "next/link";
import { HYPHER_INSTALL_COMMAND } from "@/lib/agentCliSetup";
import { Snippet, useCopySnippet } from "./AgentCliSetupSection";

/** What a person with no projects sees: the one command that connects their agents and makes the first project. */
export function FirstProjectSetup() {
  const { copied, copy } = useCopySnippet();
  return (
    <section className="first-project-setup" aria-labelledby="first-project-setup-title">
      <p className="home-hero-eyebrow">Pilot</p>
      <h1 id="first-project-setup-title" className="home-hero-title-mock">Connect your agents</h1>
      <p>
        Run this in the folder of a GitHub project, then click Approve in the browser. That makes your first project
        here, and Claude Code and Codex load its note when they start.
      </p>
      <Snippet id="installer" label="Terminal" text={HYPHER_INSTALL_COMMAND} copied={copied} onCopy={copy} />
      <div className="first-project-setup__more">
        <p>
          Codex asks you once to trust the hooks: run <code>/hooks</code> in Codex and approve Hypher.
        </p>
        <p>
          Using Cursor or another agent? <Link href="/app/settings/integrations">See the other ways to connect</Link>.
        </p>
      </div>
      <span className="sr-only" aria-live="polite">{copied ? "Installer command copied" : ""}</span>
    </section>
  );
}
