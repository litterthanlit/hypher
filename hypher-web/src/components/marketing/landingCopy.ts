// Public landing copy. Pilot messaging from docs/planning/Launch-Plan.md
// ("Before gate 4"). Do not switch to the launch line ("Pull the plug…")
// until the Baton proof is recorded. Every claim here must hold today.
//
// Short on purpose. One idea a section, one sentence an idea. What the page no longer says is in docs/ and the README.

export const LANDING_HERO = {
  headline: "Stop re-explaining your project to every agent.",
  lede: "Save in Claude Code. Resume in Codex. Your decisions and next step carry over.",
  primaryCta: "Join the pilot",
  secondaryCta: "Open Hypher",
} as const;

// One note, line by line: who puts each line in it, and how. The lines themselves are the sample note's (marketingVisuals.ts).
export const LANDING_LOOP = {
  heading: "One note carries over.",
  lede: "What was decided, why, and what comes next. One per project.",
  beats: [
    { line: "constraint", title: "You add a constraint.", body: "Capture it raw: rants, screenshots, chat exports. No filing." },
    { line: "decision", title: "A decision changes in Claude Code.", body: "You run /hypher-save. It writes back what changed, and why." },
    { line: "next", title: "Codex CLI starts at the next step.", body: "You run $hypher-resume. It reads the note and checks the working tree." },
  ],
} as const;

export const LANDING_TRUST = {
  heading: "Your code never leaves your machine.",
  lede: "So the next agent checks the working tree itself, and says what differs.",
  leaves: {
    title: "Leaves the machine",
    items: [
      "Decisions and constraints",
      "Branch and commit IDs",
      "File names, dirty state, and allowlisted check commands",
      "The handoff you save",
    ],
  },
  stays: {
    title: "Never leaves",
    items: ["Source code", "Diffs and uncommitted edits", "Transcripts and hidden reasoning", "Secrets"],
  },
} as const;

// What works, and how sure we are of it. The recorded versions come first: the Codex ↔ Claude Code switch may be claimed only
// on them (docs/PLAN.md, "Recorded runs").
export const LANDING_WORKS = {
  heading: "What works today.",
  lede: "The switch is recorded on Claude Code 2.1.294 and Codex CLI 0.161.0, and on nothing else yet.",
  items: [
    { name: "Cursor", body: "The plugin loads and saves for you, once you add a token.", status: "Supported" },
    { name: "Claude Code", body: "You run /hypher-save and /hypher-resume.", status: "Pilot" },
    { name: "Codex CLI", body: "You run $hypher-save and $hypher-resume.", status: "Pilot" },
    { name: "Any other agent", body: "Through MCP or the CLI.", status: "Not tested" },
  ],
} as const;

export const LANDING_CTA = {
  heading: "Start the next session where the last one stopped.",
  lede: "Small cohorts, onboarded by hand.",
} as const;
