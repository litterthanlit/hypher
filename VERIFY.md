# Checking your own work

A change is done only when you have run the checks that would catch it being wrong, read the output, and recorded what you ran. See [`REVIEW.md`](REVIEW.md) for what reviewers check afterwards.

## The rules

1. **Run the checks for what you touched and read the output.** Do not assume green.
2. **See a new test fail first.** Write the test, confirm it fails for the expected reason, then make it pass.
3. **Three tries, then stop.** If a check still fails after three real attempts to fix the cause, stop and report what you saw.
4. **Never weaken a check to pass.** No `.skip`/`.only` (enforced by `npm run lint:rules`), no retries/sleeps, no loosened assertions.
5. **Call out check-file edits at the top of the report/PR with the reason:**
   - `.github/workflows/ci.yml`
   - `script/lint-repo-rules.mjs`, `script/baton/checks.mjs`, `script/baton-rehearse.mjs`, `script/baton/harness.mjs`
   - `hypher-web/shared/fixtures/*`, `packages/hypher-cli/test/fixtures/*`, `packages/hypher-cli/test/truthCorpus.mjs`
   - `.audit/fix-agent-context/check-docs.sh`, `VERIFY.md`, `REVIEW.md`
6. **End every commit message with `Verified:`** listing commands and results (or `Verified: none` and why).

## Checks by area

Run from repo root (`npm ci --ignore-scripts --no-audit --no-fund` needed once for †).

| Area changed | Command(s) |
|---|---|
| Any change (policy, deps, claims, styling, hygiene) | `npm run lint:rules` and `npm run test:rules` |
| `hypher-web/` (Convex, shared, API, UI) | † `npm run typecheck` and † `npm run test:web` |
| `hypher-web/shared/*` vendored to CLI | † `node script/sync-hypher-shared.mjs --check`, `npm run test:cli`, † `npm run test:web`, † `npm run baton:rehearse` |
| `packages/hypher-git/index.mjs` | `npm run test:git`, `node script/sync-hypher-git.mjs --check`, `npm run test:cli`, `npm run test:cursor`, `npm run baton:false-alarms` |
| `packages/hypher-cli/` | `npm run test:cli`, † `npm run baton:rehearse` |
| Note wording or hook output | Unit tests + † `npm run test:harness` (note `baton:harness` is owner-run with API key) |
| `extensions/cursor/`, `extensions/chrome/`, `packages/core/` | `npm run test:cursor`, † `npm run test:extension`, † `npm run test:core` |
| `AGENTS.md`, `docs/PRODUCT.md`, `docs/PLAN.md` | `bash .audit/fix-agent-context/check-docs.sh` and `npm run lint:rules` |

Before a PR, run the full `.github/workflows/ci.yml` sequence.

## What these checks do not prove

- **No real agent runs in CI.** `baton:rehearse` stubs Hypher and never runs an LLM; only `baton:harness` or a real session proves agent behavior.
- **The truth-check corpus is chosen (58 scenarios), not sampled from real resumes.**
- **Green tests are not recordings.** Never widen public claims from test passes.
- **No check opens a browser or deploys.** Say `Verified: none` for visual/deployed behavior and ask a person to inspect.

Keep `AGENTS.md` lean: turn repeat mistakes into a test/lint or a `REVIEW.md` item, and prune checks that stop earning their place.
