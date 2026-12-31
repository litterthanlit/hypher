"use client";

import Link from "next/link";
import { HYPHER_INSTALL_COMMAND } from "@/lib/agentCliSetup";
import { Snippet, useCopySnippet } from "./AgentCliSetupSection";

/** What a person with no projects sees: the one command that connects their agents and makes the first project. */
export function FirstProjectSetup() {
  const { copied, copy } = useCopySnippet();
  return (
    <div className="first-project-setup">
      <h3>Connect your agents</h3>
      <p>
        Run this in the folder of a GitHub project, then click Approve in the browser. That makes your first project
        here, and Claude Code and Codex load its note when they start. Codex asks
        you once to trust the hooks: run <code>/hooks</code> in Codex and approve Hypher.
      </p>
      <Snippet id="installer" label="Terminal" text={HYPHER_INSTALL_COMMAND} copied={copied} onCopy={copy} />
      <p className="first-project-setup__more">
        Using Cursor or another agent? <Link href="/app/settings/integrations">See the other ways to connect</Link>.
        You can also save something above and put it on a project.
      </p>
      <span className="sr-only" aria-live="polite">{copied ? "Installer command copied" : ""}</span>
    </div>
  );
}
