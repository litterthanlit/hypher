// What /connect says when a code cannot be approved, and the one thing to do
// next. Each problem gets its own recovery: retype, run the command again, or
// switch account. Pure, so the wording is tested without Clerk or Convex.

import { HYPHER_INSTALL_COMMAND } from "./agentCliSetup";

export type ConnectPurpose = "connect" | "link";

export interface ConnectRequestState {
  found: boolean;
  purpose?: ConnectPurpose;
  status?: "pending" | "approved" | "denied" | "consumed";
  expired?: boolean;
  otherAccount?: boolean;
}

export type ConnectProblem =
  /** Show the code field again so the builder can retype it. */
  | { kind: "invalid"; message: string }
  /** The terminal has to start over: name the command. */
  | { kind: "expired" | "cancelled"; message: string; rerun: string }
  /** Already approved: the terminal finishes on its own; Settings shows the computer. */
  | { kind: "used"; message: string; rerun: string }
  /** Signed in as someone else: sign out and back in as the account that asked. */
  | { kind: "other-account"; message: string };

/** The command that asked for this code, so "run it again" names something runnable. */
export function rerunCommand(purpose: ConnectPurpose | undefined): string {
  return purpose === "link"
    ? "run hypher link again in that repository for a new code."
    : `run hypher init again in your terminal (or ${HYPHER_INSTALL_COMMAND}, if that is what you ran) for a new code.`;
}

function sentence(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function connectProblem(request: ConnectRequestState): ConnectProblem | null {
  if (!request.found) {
    return { kind: "invalid", message: "That code is not valid. Check it against your terminal and type it again." };
  }
  if (request.otherAccount) {
    return {
      kind: "other-account",
      message: "This request came from a computer connected to another Hypher account. Sign in with that account to approve it.",
    };
  }
  if (request.status === "approved" || request.status === "consumed") {
    return {
      kind: "used",
      message: "That code was already approved. Your terminal finishes on its own.",
      rerun: `If it stopped without connecting, ${rerunCommand(request.purpose)}`,
    };
  }
  if (request.status === "denied") {
    return { kind: "cancelled", message: "That request was cancelled, so nothing was connected.", rerun: sentence(rerunCommand(request.purpose)) };
  }
  if (request.expired) {
    return { kind: "expired", message: "That code expired. Codes last 10 minutes.", rerun: sentence(rerunCommand(request.purpose)) };
  }
  return null;
}

/** After Approve: what was authorized, and what still happens on the computer. */
export function approvedSummary(request: {
  purpose: ConnectPurpose;
  machineName: string;
  repository: string | null;
  projectName: string | null;
  keyName: string;
}): { authorized: { label: string; value: string }[]; next: string[] } {
  const authorized = [{ label: "Computer", value: request.machineName }];
  if (request.purpose === "connect") authorized.push({ label: "API key", value: request.keyName });
  if (request.repository) {
    authorized.push({
      label: "Repository",
      value: request.projectName ? `${request.repository} → project “${request.projectName}”` : request.repository,
    });
  }
  const next = request.purpose === "link"
    ? ["Your terminal finishes linking on its own. Nothing else is installed."]
    : [
        "Your terminal receives the key and finishes setup on its own. It lists every file it changes.",
        "Using Codex: run /hooks in Codex once and approve Hypher, or its hooks stay off.",
        "Approving connects the computer. It does not check that the hooks run; hypher doctor on that computer does.",
      ];
  return { authorized, next };
}
