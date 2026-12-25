// Public landing copy. Pilot messaging from docs/planning/Launch-Plan.md
// ("Before gate 4"). Do not switch to the launch line ("Pull the plug…")
// until the Baton proof is recorded. Every claim here must hold today, or say in the same breath that it is being built.
//
// Short on purpose. One idea a section, one sentence an idea. What the page no longer says is in docs/ and the README.

// The headline is where the product is going (docs/PRODUCT.md). It can't be installed yet, so the line under it says so first.
export const LANDING_HERO = {
  headline: "Your agents check each other’s work.",
  lede: "We’re building it now. Today, Hypher carries your decisions between Claude Code and Codex.",
  primaryCta: "Join the pilot",
  secondaryCta: "Open Hypher",
} as const;

// What the hero's picture shows: agents checking each other's work. It can't be installed yet, so it is only ever shown with the note.
export const LANDING_NEXT = {
  steps: { build: "One builds", check: "Another checks", fix: "The first fixes", decide: "You decide" },
  note: "Coming next",
  description:
    "Illustration of what we are building next. Not a recording. One agent builds. Another checks. The first one fixes what it found. " +
    "The fix is checked again. Then you decide.",
} as const;

// Every heading has a quieter half, `soft`, set in grey: the page speaks in two tones.

// Three steps, each with a picture: what you do, and what it puts in the note. The lines are the sample note's (marketingVisuals.ts).
export const LANDING_LOOP = {
  heading: "Git keeps the code. Hypher keeps the why.",
  soft: "Git keeps the code.",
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
  soft: "take your code.",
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
// on them (docs/PLAN.md, "Recorded runs"). "Not tested" means the tool takes local MCP servers, and nobody has yet resumed and saved in it
// (docs/doors/README.md, the compatibility matrix).
export const LANDING_WORKS = {
  heading: "Where it works so far.",
  soft: "so far.",
  lede: "We recorded the switch on Claude Code 2.1.294, Codex CLI 0.161.0 and hypher-cli 0.1.2. No other versions yet.",
  items: [
    { name: "Cursor", body: "Add a token once. The plugin loads and saves for you.", status: "Supported" },
    { name: "Claude Code", body: "You run /hypher-save and /hypher-resume.", status: "Pilot" },
    { name: "Codex CLI", body: "You run $hypher-save and $hypher-resume.", status: "Pilot" },
    { name: "Muse Code", body: "Add Hypher as an MCP server.", status: "Not tested" },
    { name: "Grok Build", body: "Add Hypher as an MCP server.", status: "Not tested" },
    { name: "Gemini CLI", body: "Add Hypher as an MCP server.", status: "Not tested" },
    { name: "Copilot CLI", body: "Add Hypher as an MCP server.", status: "Not tested" },
    { name: "Windsurf", body: "Now called Devin Desktop. Add Hypher as an MCP server.", status: "Not tested" },
    { name: "Any other agent", body: "Connect it through MCP or the CLI.", status: "Not tested" },
  ],
} as const;

// The questions a visitor asks before they join, answered in a breath each. The first answer to "today" is what is not ready.
export const LANDING_FAQ = {
  heading: "Good questions. Honest answers.",
  soft: "Honest answers.",
  items: [
    { q: "What is Hypher, really?", a: "One shared note for your project. You add to it. Your agents read it, and write back when you save." },
    { q: "Can I use it today?", a: "Yes, in the pilot. You save in one agent and resume in the other. The loop at the top of this page is still being built." },
    { q: "Do you see my code?", a: "The CLI never sends source code or diffs. If you paste something into Hypher yourself, we store it with your project." },
    { q: "Why not keep a file in the repo?", a: "You can. But a file won’t tell you which decision replaced which, who approved it, or whether the tests were run or only claimed." },
    { q: "Does Hypher run my agents?", a: "No. They run where they run now. Hypher keeps the note they share." },
  ],
} as const;

// Who the pilot is for (docs/PRODUCT.md): builders who already ask a second agent to review their work.
export const LANDING_CTA = {
  heading: "Already asking one agent to check another?",
  lede: "Then you’re who we’re building this for.",
} as const;
