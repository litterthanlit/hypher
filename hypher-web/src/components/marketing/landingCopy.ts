// Public landing copy. Pilot messaging from docs/planning/Launch-Plan.md
// ("Before gate 4"). Do not switch to the launch line ("Pull the plug…")
// until the Baton proof is recorded. Every claim here must hold today.
//
// Short on purpose. One idea a section, one sentence an idea. What the page no longer says is in docs/ and the README.

export const LANDING_HERO = {
  headline: "Switch agents. Don’t start over.",
  lede: "Hypher carries your decisions, the reasons and the next step between Claude Code and Codex.",
  primaryCta: "Join the pilot",
  secondaryCta: "Open Hypher",
} as const;

// What the hero's picture shows: agents checking each other's work. It can't be installed yet, so it is only ever shown with the note.
export const LANDING_NEXT = {
  who: {
    first: { name: "One agent", steps: { build: "Builds", fix: "Fixes" } },
    you: { name: "You", steps: { decide: "Decide" } },
    second: { name: "Another", steps: { find: "Finds problems", check: "Checks again" } },
  },
  note: "Agents checking each other’s work. We’re building this now.",
  description:
    "Illustration of what we are building next. Not a recording. One agent builds. Another finds the problems. The first one fixes them. " +
    "The fix is checked again. Then you decide.",
} as const;

// One note, line by line: who puts each line in it, and how. The lines themselves are the sample note's (marketingVisuals.ts).
export const LANDING_LOOP = {
  heading: "Git keeps the code. Hypher keeps the why.",
  lede: "One note per project. What you decided, why, and what comes next.",
  beats: [
    { line: "constraint", title: "You set a rule.", body: "Capture it in Hypher. One line, a screenshot or a whole chat." },
    { line: "decision", title: "You change your mind in Claude Code.", body: "You run /hypher-save. It saves what changed, and why." },
    { line: "next", title: "Codex picks up from there.", body: "You run $hypher-resume. It reads the note, then checks it against your files." },
  ],
} as const;

// A promise about Hypher and no more: Claude Code and Codex send code to their own providers, whatever Hypher does. Both lists are the
// CLI's, from packages/hypher-cli/WHAT-LEAVES.md, and its log (`hypher status --last`) covers the CLI's own requests only.
export const LANDING_TRUST = {
  heading: "Hypher doesn’t take your code.",
  lede: "The CLI sends notes, not files. Run hypher status --last to read the last thing it sent.",
  leaves: {
    title: "It sends",
    items: [
      "What you capture, and the note you save",
      "Repo, branch, commit and a hash of your files",
      "Changed file names, check commands and whether they passed",
      "Agent name, times and your computer’s name",
    ],
  },
  stays: {
    title: "It never sends",
    items: ["Source code", "Diffs and uncommitted edits", "Transcripts, reasoning and command output", "Secrets. Every save is scanned for them."],
  },
} as const;

// What works, and how sure we are of it. The recorded versions come first: the Codex ↔ Claude Code switch may be claimed only
// on them (docs/PLAN.md, "Recorded runs").
export const LANDING_WORKS = {
  heading: "Where it works so far.",
  lede: "We recorded the switch on Claude Code 2.1.294, Codex CLI 0.161.0 and hypher-cli 0.1.2. No other versions yet.",
  items: [
    { name: "Cursor", body: "Add a token once. The plugin loads and saves for you.", status: "Supported" },
    { name: "Claude Code", body: "You run /hypher-save and /hypher-resume.", status: "Pilot" },
    { name: "Codex CLI", body: "You run $hypher-save and $hypher-resume.", status: "Pilot" },
    { name: "Any other agent", body: "Connect it through MCP or the CLI.", status: "Not tested" },
  ],
} as const;

// Where the product is going (docs/PRODUCT.md), said as that: it cannot be installed yet, so it says "Next" and "We’re building this now".
export const LANDING_CTA = {
  heading: "Next, your agents check each other’s work.",
  steps: ["One agent builds it.", "Another finds the problems.", "The first one fixes them.", "It’s checked again. You decide."],
  lede: "You hear back when it’s really done. We’re building this now.",
} as const;
