# Engineering backlog & open owner steps

Product direction and milestone order live in [`docs/PRODUCT.md`](../docs/PRODUCT.md) and [`docs/PLAN.md`](../docs/PLAN.md). Completed plans 001–016 (PRs #145–#156) are archived in git history; below are only the remaining manual owner actions, unscheduled audit items, and open owner questions.

## Open manual owner steps (from completed plans)

- **GitHub branch protection (Plan 001):** Require the `checks` CI job on `main` in GitHub Settings → Branches / Rulesets.
- **First real harness run (Plan 006):** Run `npm run baton:harness` locally with `ANTHROPIC_API_KEY` to capture baseline agent failures.
- **Default new projects to ledger `on` (Plan 011):** Set `HYPHER_NEW_PROJECT_LEDGER_MODE=on` in the production Convex dashboard (test on one new owner project first).
- **Inspect pilot truth-check verdicts (Plan 014):** Query `handoffVerdicts:countsForUser` after pilot resumes and ask pilots about any stops (never publish raw stop share as true false-alarm rate).

## Unscheduled engineering backlog

- **Shallow-clone false stop (Decision 5):** Needed before offering the cloud door beyond the owner (wire format change is permanent for installed CLIs).
- **M3b intent capture:** Needs implementation after evidence capture (`docs/planning/M3b-Intent-Design.md`).
- **Audit findings not yet planned** (`read` = confirmed in code; `reported` = needs code read before planning):
  - **#12 (bug, read):** Unchecked capture `kind` / shared key-prefix rate bucket / dropped checkpoint returning `"recorded"` / growing `+manual` suffix (`convex/http.ts`, `convex/apiKeys.ts`, `convex/handoffCheckpoints.ts`, `convex/agentEvents.ts`).
  - **#13 (bug, read):** Agent event and memory receipt written in two separate mutations (`convex/agentEvents.ts`).
  - **#14 (bug, reported):** Memory synthesis read-then-overwrite race (`convex/projectMemoryActions.ts`).
  - **#15 (perf, read):** MCP calls load all user objects; `apiKeys`/`oauth` queries scan tables (`oauthAccessTokens` needs a `by_user` index if touched).
  - **#16 (tech-debt, read):** Unused deps (`framer-motion`, `resend`, `svix`, `idb`, `remotion`) and broken `remotion:*` scripts in `hypher-web/package.json`.
  - **#17 (dx, read):** `.env.example` documents only 3 of ~24 env vars.
  - **#18–#19 (security, reported):** Device-flow approval limit in Next route only (`convex/cliDevice.ts`); `/api/capture-tokens` origin reflection on session path.
  - **#22 (bug, reported):** Outbox/worktree state read-modify-write without locking (`packages/hypher-cli/src/{outbox,state}.mjs`).
  - **#24 (tech-debt, reported):** Dead CSS for refused features in `hypher-web/src/app/globals.css`.
- **Known flaky-test watch:** `packages/hypher-cli/test/coldStart.test.mjs` uses real timers (observed once under concurrent load).

## Open owner questions

- **`machineName` on connect:** Mention computer hostname in `docs/PRODUCT.md`'s one-sentence privacy promise, or stop sending it by default?
- **Unresolvable SSH host alias:** Add to `truthCorpus.mjs` (making 2/59 known false alarms) or keep the 58-scenario baseline?
- **Unaudited areas:** Swift app (`Hypher/`), UI accessibility audit, `npm audit`.
