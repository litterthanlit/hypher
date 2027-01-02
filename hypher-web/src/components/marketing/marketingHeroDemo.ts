// The sample project behind the landing page's note. It is not a recording of either
// CLI, and nothing on this page talks to Hypher.

const FALLBACK_NOTE = "Don’t widen OAuth.";

export type AgentId = "claude-code" | "codex";

export const AGENTS: Record<AgentId, { name: string; save: string; resume: string }> = {
  "claude-code": { name: "Claude Code", save: "/hypher-save", resume: "/hypher-resume" },
  codex: { name: "Codex CLI", save: "$hypher-save", resume: "$hypher-resume" },
};

export const DEMO_TREE = {
  repository: "acme/checkout",
  branch: "token-gate",
  commit: "3f2a91c",
  dirty: "2 files",
} as const;

export type DemoNote = {
  goal: string;
  constraints: string[];
  decision: { now: string; replaces: string };
  done: string;
  unverified: string;
  next: string;
};

export function compileDemoNote(captured: string): DemoNote {
  const constraint = firstLine(captured);
  return {
    goal: "Gate agent writes behind a hashed token.",
    constraints: [constraint, "No code or diffs leave the machine."],
    decision: {
      now: "Hash tokens at rest.",
      replaces: "Keep the session cookie.",
    },
    done: "Token swap and three tests.",
    unverified: "Expired-token test was never run.",
    next: "Run the expired-token test, then open the PR.",
  };
}

function firstLine(note: string): string {
  const line = note.trim() || FALLBACK_NOTE;
  return line.split("\n")[0]?.slice(0, 72) ?? FALLBACK_NOTE;
}
