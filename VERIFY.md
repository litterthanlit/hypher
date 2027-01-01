# Checking your own work

For any agent, or person, changing this repository. A change is not done
when the code is written. It is done when you have run the check that would
catch it being wrong, seen the result, and said what you ran.

This file says which check fits which change. [`REVIEW.md`](REVIEW.md) says
what a reviewer looks for afterwards.

## The rules

1. **Run the check for what you touched before you say it is done.** The
   table below names it. Read the output; do not assume.
2. **See a new test fail first.** A test written after the fix proves little.
   Write it, watch it fail for the reason you expect, then make it pass. For
   a fix already written, put the old code back for one run and confirm the
   test catches it.
3. **Three tries, then stop.** If a check still fails after three real
   attempts to fix the cause, stop and tell the person what you saw. Do not
   keep going.
4. **Never make a check pass by weakening it.** Do not skip a test, add a
   retry or a sleep, loosen an assertion, or rerun until it is green. A test
   that fails some of the time is a bug: find the cause, or report it.
5. **A change must not rewrite the thing that judges it.** These files are
   checks. If your change needs to edit one, say so at the top of the pull
   request, with the reason, so a person looks at it:
   - `.github/workflows/ci.yml`, `script/preflight.mjs`, `script/preflight.test.mjs`
   - `script/lint-repo-rules.mjs`, `script/lint-repo-rules.test.mjs`
   - `hypher-web/convex/policy.test.ts`, `hypher-web/shared/noteContract.test.ts`, `hypher-web/src/lib/publicRoutes.test.ts`, `hypher-web/sentry.shared.test.ts`
   - `script/baton/checks.mjs`, `script/baton-rehearse.mjs`, `script/baton/harness.mjs`
   - anything under `hypher-web/shared/fixtures/` or `packages/hypher-cli/test/fixtures/` (golden files; `UPDATE_GOLDEN=1` rewrites them)
   - `packages/hypher-cli/test/truthCorpus.mjs`
   - `.audit/fix-agent-context/check-docs.sh`, `script/check-docs.mjs`, `script/check-docs.test.mjs`
   - the `test:`, `lint:`, `typecheck` and `baton:` scripts in any package manifest (preflight does not list these)
   - `VERIFY.md` and `REVIEW.md`
6. **Say how it was verified, every time.** End the commit message with a
   line that starts `Verified:` and lists what you ran and what it showed.
   If nothing could be run, write `Verified: none` and why. An honest "none"
   is worth more than a guess.

   ```
   Verified: npm run test:cli (207 pass); npm run baton:rehearse (18 passed, 0 failed)
   Verified: none. Landing page copy only; no check renders the page.
   ```

## Which check for which change

Run commands from the repository root, one at a time. Times are from a
laptop-class machine in November 2026.

`npm ci --ignore-scripts --no-audit --no-fund` is needed once for anything
marked †. The CLI, git helper, and Cursor suites need no install.

| You changed | Run while you work | Run before you finish | The check on the real thing |
|---|---|---|---|
| `prototype/mac/` or the PR reviewer it bundles | `node --test prototype/mac/*.test.mjs prototype/pr-review/*.test.mjs` | On a Mac, † `bash prototype/mac/build.sh`, then `bash prototype/mac/smoke.sh`. A timeout is a failure. | [Stop and Disconnect](prototype/mac/README.md#check-without-launching-the-menu) must end the local fixture process and preserve the matching cancellation. The headless check uses fake hosts. Report live behavior separately. |
| `hypher-web/convex/`, `hypher-web/shared/`, `hypher-web/src/lib/`, an API route | † `cd hypher-web && npx vitest run <the test file>` | † `npm run test:web` (about 25 s) and † `npm run typecheck` (about 10 s) | None runs the deployed app. Say so |
| The decision ledger (`convex/ledger*`, `convex/lib/ledgerEngine.ts`, `shared/ledger*`) | † `cd hypher-web && npx vitest run convex/ledgerOn.test.ts convex/ledgerModeParity.test.ts` | † `npm run test:web` | The parity test compares 26 calls with a recorded fixture. The fixture must not change unless that is the point of your change |
| A file under `hypher-web/shared/` that the CLI carries a copy of | † `node script/sync-hypher-shared.mjs`, then the same with `--check` | `npm run test:cli` and † `npm run test:web` | † `npm run baton:rehearse` |
| `packages/hypher-git/index.mjs` | `npm run test:git` (about 6 s) | `node script/sync-hypher-git.mjs`, then `--check`; `npm run test:cli`; `npm run test:cursor` | `npm run baton:false-alarms` (about 20 s) runs the truth check over 61 scenarios. One false alarm is known. A second or any missed alarm fails the CLI test. |
| `packages/hypher-cli/` | `node --test packages/hypher-cli/test/<file>.test.mjs` | `npm run test:cli` (about 40 s) | † `npm run baton:rehearse` (about 2 min): packs the CLI as `init` installs it and runs it against a stub of Hypher |
| The note's wording, the first-reply line, or what a hook prints | The unit test beside it | † `npm run test:harness` (about 20 s) | `npm run baton:harness` runs a real agent. It needs an Anthropic API key and is the owner's to run. Say it was not run |
| `extensions/cursor/` | `npm run test:cursor` | The same | None |
| `extensions/chrome/`, `packages/core/` | † `npm run test:extension`, † `npm run test:core` | The same | None |
| Any tracked Markdown, or an agent skill or command | `node script/check-docs.mjs` | The same | None. It checks links and structure, not whether an agent follows the text |
| `script/lint-repo-rules.mjs`, `script/check-docs.mjs`, `script/preflight.mjs`, the workflow | † `npm run test:rules` | † `npm run preflight` | Break the thing the check guards, in a disposable checkout, and see it fail |
| A page or component (`hypher-web/src/app`, `src/components`) | † `npm run typecheck` | † `npm run test:web` | **Nothing here opens the page.** The app needs Clerk and Convex settings an agent does not have. Write `Verified: none` for how it looks, and ask the person to look |

Before a pull request, run † `npm run preflight` (about four minutes, or
under three with `-- --jobs 3`). It reads the steps from `.github/workflows/ci.yml`, runs
every one even when an earlier one fails, and names any protected file you
changed. It uses your Node version and does not repeat CI's Node 20 and 22 jobs.

## What these checks do not prove

- **The rehearsal runs no agent.** It proves the CLI, the hooks, and the
  server logic. It does not prove an agent reads the note and acts on it.
  Only a harness run or a real session shows that.
- **The truth-check corpus is chosen, not sampled.** Its rate is a rate over
  61 scenarios. The real-world rate is unknown.
- **Nothing here is a recording.** `AGENTS.md` says what may be claimed in
  public. A green suite never widens that.
- **No check runs the deployed site.** Merging to `main` deploys Convex and
  the web app together. A change that passes here can still fail there.

## When a check keeps catching the same mistake

Write the lesson down where the next agent will meet it: a rule in
`REVIEW.md` with the pull request it came from, or a test. Do not add a
sentence to `AGENTS.md` for it; every session pays to read that file.

When a check stops earning its place (it never fails, or it fails for
reasons nobody acts on), remove it and say why. Checks that only grow stop
being read.
