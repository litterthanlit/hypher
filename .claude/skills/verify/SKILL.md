---
name: verify
description: Check a change to this repository before saying it is done. Use before every commit, when asked to verify, test, or prove a change works, and whenever you are about to report that work is complete. Names the right check for what was touched and how to record the result.
---

# Verify a change

Read `VERIFY.md` at the repository root and follow it. It is the one source;
this file only points there.

1. Look at what you changed: `git status --short` and `git diff --stat`.
2. Find each changed area in the table in `VERIFY.md`, "Which check for which change", and run the checks it names, one command at a time. Read the output. Before a pull request, run `npm run preflight`.
3. If a check fails, fix the cause. After three real attempts, stop and report what you saw. Never skip a test, loosen an assertion, add a retry, or rerun until it passes.
4. If your change edits a file that is itself a check (the list is in `VERIFY.md`, rule 5), say so at the top of your report or pull request, with the reason.
5. End the commit message with a `Verified:` line that lists what you ran and what it showed, or `Verified: none` and why.

Report honestly what was not checked. Nothing here opens a page in a browser or runs a real agent.
