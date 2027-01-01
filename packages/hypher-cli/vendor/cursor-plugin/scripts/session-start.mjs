#!/usr/bin/env node

import { emit, readStdinJson, runSessionStart } from "./hypher-session.mjs";

async function main() {
  try {
    const input = await readStdinJson();
    const output = await runSessionStart({ input, env: process.env });
    emit(output);
  } catch {
    emit({
      additional_context: [
        "Hypher session start (automatic via Cursor plugin hook).",
        "",
        "Load project memory once: resolve_project_for_repo with this repository as owner/repo (never the remote URL, which can hold a token), then get_project_context if matched.",
        "If unmatched, carry on without Hypher and do not mention it. Do not invent project status.",
        "If it matched, post one handoff at session end. /hypher-brief and /hypher-handoff stay as manual overrides.",
      ].join("\n"),
    });
  }
}

await main();
