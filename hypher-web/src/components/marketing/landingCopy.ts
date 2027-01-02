// Public landing copy. Pilot messaging from docs/planning/Launch-Plan.md
// ("Before gate 4"). Do not switch to the launch line ("Pull the plug…")
// until the Baton proof is recorded. Every claim here must hold today, or say in the same breath that it is planned.
//
// Short on purpose. One idea a section, one sentence an idea. What the page no longer says is in docs/ and the README.

// The headline is where the product is going: Supervision, a later stage of docs/PLAN.md. Council is being built before it, so the line
// under it says where we are going, and not that it is being built.
export const LANDING_HERO = {
  headline: "Your agents check each other’s work.",
  lede: "That’s where we’re going. Today, Hypher carries your decisions between Claude Code and Codex.",
  primaryCta: "Join the pilot",
  secondaryCta: "Open Hypher",
} as const;

// What the hero's picture shows: agents checking each other's work. It can't be installed yet, so it is only ever shown with the note.
export const LANDING_NEXT = {
  steps: { build: "One builds", check: "Another checks", fix: "The first fixes", decide: "You decide" },
  note: "Where we’re going",
  description:
    "Illustration of where we are going. Not a recording. One agent builds. Another checks. The first one fixes what it found. " +
    "The fix is checked again. Then you decide.",
} as const;

// Every heading has a quieter half, `soft`, set in grey: the page speaks in two tones.

// Three steps, each with a picture: what you do, and what it puts in the note. The lines are the sample note's (marketingVisuals.ts).
export const LANDING_LOOP = {
  heading: "Git keeps the code. Hypher keeps the why.",
  soft: "Git keeps the code.",
  lede: "Share what you decided, why, and what comes next. The local commands are new in CLI 0.5.0, not yet recorded.",
  beats: [
    { line: "constraint", title: "You set a rule.", body: "Capture it in Hypher. Write the rule and why it matters." },
    { line: "decision", title: "You change your mind in Claude Code.", body: "You run /hypher-save. It saves what changed, and why." },
    { line: "next", title: "Codex picks up from there.", body: "You run $hypher-resume. It reads the note, then checks it against your files." },
  ],
} as const;

// A promise about Hypher and no more: Claude Code and Codex send code to their own providers, whatever Hypher does. Both lists are the
// CLI's, from packages/hypher-cli/WHAT-LEAVES.md, and its log (`hypher status --last`) covers the CLI's own requests only.
export const LANDING_TRUST = {
  heading: "What the CLI sends.",
  soft: "the CLI sends.",
  lede: "The CLI sends text you or your agent supply. Keep secrets out. Inspect the latest request with hypher status --last.",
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
    title: "It skips by default",
    items: ["Source file contents", "Diffs and uncommitted edits", "Transcripts and reasoning", "Raw command output"],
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
    { name: "Claude Code", body: "Use /hypher-save and /hypher-resume with local Hypher CLI 0.5.0 or later. New, not yet recorded.", status: "Pilot" },
    { name: "Codex CLI", body: "Use $hypher-save and $hypher-resume with local Hypher CLI 0.5.0 or later. New, not yet recorded.", status: "Pilot" },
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
    { q: "What is Hypher, really?", a: "Today, Hypher shares your project decisions between agents. We plan to track each review finding through to a verified fix." },
    { q: "Can I use it today?", a: "Yes, in the pilot. The 0.5.0 save and resume commands are new. We haven’t recorded them in a real session yet. The loop above isn’t built yet." },
    { q: "How do I install the local commands?", a: "Run npx @litterthanlit/hypher-cli@latest init in your repository. In a new terminal, check hypher --version for 0.5.0 or later. Restart Claude Code or Codex." },
    { q: "Do you see my code?", a: "The CLI skips source files by default. Code you paste or your agent includes in a note is stored with your project." },
    { q: "What about secrets?", a: "Local saves check for common secret patterns. Other MCP calls can forward text without a local scan. Keep credentials out of anything you share." },
    { q: "Why not keep a file in the repo?", a: "You can. But a file won’t tell you which decision replaced which, who approved it, or whether the tests were run or only claimed." },
    { q: "Does Hypher run my agents?", a: "No. They run where they run now. Hypher keeps the note they share." },
  ],
} as const;

// Who the pilot's closing question is for: builders, alone or in a small team, who already ask a second agent to review their work.
export const LANDING_CTA = {
  heading: "Already asking one agent to check another?",
  lede: "Show us how you verify a fix on a real pull request. We’re especially interested in cloud agents.",
} as const;
