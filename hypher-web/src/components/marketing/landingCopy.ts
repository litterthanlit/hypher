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

export const LANDING_LOOP = {
  eyebrow: "How it works",
  heading: "Capture, the note, writeback.",
  lede: "Hypher sits under your agents. It is not another place to write code.",
  beats: [
    { title: "Capture", body: "Paste the mess: rants, screenshots, chat exports. No filing." },
    { title: "The note", body: "One short note per project. What was decided, why, and what comes next." },
    { title: "Writeback", body: "An agent stops and writes back what changed. The next one starts from there." },
  ],
} as const;

export const LANDING_TRUST = {
  eyebrow: "Checked, not trusted",
  heading: "Your code never leaves your machine.",
  lede: "Memory does not move code. The next agent checks the working tree itself and says what differs.",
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

// What works, and how sure we are of it. The recorded versions sit under the list: the Codex ↔ Claude Code switch may be claimed only
// on them (docs/PLAN.md, "Recorded runs").
export const LANDING_WORKS = {
  eyebrow: "Where it works",
  heading: "What works today.",
  items: [
    { name: "Cursor", body: "The plugin loads and saves for you, once you add a token.", status: "Supported", tone: "live" },
    { name: "Claude Code", body: "You run /hypher-save and /hypher-resume.", status: "Pilot", tone: "pilot" },
    { name: "Codex CLI", body: "You run $hypher-save and $hypher-resume.", status: "Pilot", tone: "pilot" },
    { name: "Any other agent", body: "Through MCP or the CLI.", status: "Not tested", tone: "pilot" },
  ],
  footnote: "The switch is recorded on Claude Code 2.1.294 and Codex CLI 0.161.0, and on nothing else yet.",
} as const;

export const LANDING_CTA = {
  eyebrow: "Pilot",
  heading: "Start the next session where the last one stopped.",
  lede: "Small cohorts, onboarded by hand.",
} as const;

export const LANDING_FOOTER_NOTE = "Capture your project. They read one note. They write back.";
