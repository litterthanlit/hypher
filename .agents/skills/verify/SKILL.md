---
name: verify
description: Check a change to this repository before saying it is done. Use before every commit, when asked to verify, test, or prove a change works, and whenever you are about to report that work is complete.
---
Follow `VERIFY.md` at the repository root: run the checks for every changed area (including `npm run lint:rules` and `npm run test:rules`), fail-first on new tests, never weaken checks, disclose check-file edits at the top of the report/PR, and end commits with `Verified:`. Report honestly what was not checked.
