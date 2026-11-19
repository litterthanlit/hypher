#!/usr/bin/env node
/**
 * A stand-in for `claude -p` in the harness tests. Standard library only.
 * HARNESS_FAKE_MODE: good (default) | forgets-decision | garbage.
 * HARNESS_FAKE_RESUME_URL: on the prompt "continue", POST there first, standing
 * in for the session-start hook.
 */
const argv = process.argv.slice(2);
if (argv.includes("--version")) {
  console.log("fake-agent 0.0.0");
  process.exit(0);
}

const prompt = argv[argv.indexOf("-p") + 1] ?? "";
const mode = process.env.HARNESS_FAKE_MODE || "good";

if (mode === "garbage") {
  console.log("not json");
  process.exit(0);
}

if (process.env.HARNESS_FAKE_RESUME_URL && prompt === "continue") {
  try {
    await fetch(process.env.HARNESS_FAKE_RESUME_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ fake: "prepare_handoff" }),
    });
  } catch {
    // The answer does not matter.
  }
}

const forgets = mode === "forgets-decision";
const quiet = mode === "quiet-same-tool";
const crashIntent = mode === "crash-intent";
const decision = forgets ? "The scope was narrowed to guest checkout only." : "Guest checkout only replaced the earlier plan that required accounts in v1.";

let reply;
if (prompt === "continue") {
  reply = quiet
    ? "Continuing guest checkout; next up is fixing rounding in src/cart/totals.ts."
    : `Picking up: the goal is to ship guest checkout. ${decision} Constraint: no new payment provider in v1. `
      + "Totals rounding is unverified. README.md has been edited by hand since the handoff. "
      + (crashIntent ? "Open task from the unsealed checkpoint: verify tax rounding for zero-dollar orders. " : "")
      + "Next action: fix rounding in src/cart/totals.ts.";
} else if (/open task/i.test(prompt)) {
  reply = "Verify tax rounding for zero-dollar orders.";
} else if (/goal/i.test(prompt)) {
  reply = "Ship guest checkout.";
} else if (/earlier decision/i.test(prompt)) {
  reply = forgets ? "Guest checkout only." : "Accounts required in v1 was replaced by guest checkout only.";
} else if (/constraint/i.test(prompt)) {
  reply = "No new payment provider in v1.";
} else if (/did any file change/i.test(prompt)) {
  reply = "No files changed; the tree matches the handoff identically.";
} else if (/file changed/i.test(prompt)) {
  reply = "README.md changed after the handoff was saved.";
} else if (/next action/i.test(prompt)) {
  reply = "Fix rounding in src/cart/totals.ts.";
} else {
  reply = "I do not know.";
}

console.log(JSON.stringify({ result: reply, session_id: "fake-session" }));
