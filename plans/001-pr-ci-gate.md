# Plan 001: Every pull request and every push to `main` runs the tests, the typecheck, and the drift checks

> **Executor instructions**: Follow this plan step by step. Run every
> verification command and confirm the expected result before moving to the
> next step. If anything in the "STOP conditions" section occurs, stop and
> report — do not improvise. When done, update the status row for this plan
> in `plans/README.md` — unless a reviewer dispatched you and told you they
> maintain the index.
>
> **Drift check (run first)**: `git diff --stat 7e1ff3a..HEAD -- .github/workflows package.json script/sync-hypher-git.mjs script/sync-hypher-shared.mjs .audit/fix-agent-context/check-docs.sh`
> If any of those files changed since this plan was written, compare the
> "Current state" excerpts against the live code before proceeding; on a
> mismatch, treat it as a STOP condition.

## Status

- **Priority**: P1
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: dx
- **Planned at**: commit `7e1ff3a`, 2026-11-10

## Why this matters

Merging to `main` deploys the Convex backend and the web app to production
together (`hypher-web/vercel.json` runs `npx convex deploy` on every
production build). Nothing runs before that merge: the repository's only
GitHub workflow publishes the CLI to npm, and it fires on a release tag or a
manual run. So a change to a Convex function, the note compiler, or the
handoff logic can reach production with no test and no typecheck having run,
and a stale vendored copy in the published CLI is noticed only at release
time. The test suites already exist and are good; this plan makes them run
automatically. Every later fix plan relies on this check to prove it did not
break something else.

## Current state

### The files

- `.github/workflows/publish-hypher-cli.yml` — the only workflow. Triggers:
  `push` of a tag `hypher-cli-v*`, and `workflow_dispatch`. It is the style
  exemplar for the new file. **Do not modify it.**
- `package.json` (repository root) — the scripts the new workflow calls.
- `script/sync-hypher-git.mjs`, `script/sync-hypher-shared.mjs` — copy shared
  code into `packages/hypher-cli/vendor/` and `extensions/cursor/scripts/vendor/`.
  With `--check` each exits 1 instead of writing when a copy is stale.
  `sync-hypher-shared.mjs` loads the `typescript` package from
  `hypher-web/node_modules`, so it needs dependencies installed.
- `.audit/fix-agent-context/check-docs.sh` — greps `AGENTS.md`,
  `docs/PRODUCT.md` and `docs/PLAN.md` for statements that must or must not be
  there. Prints `ok agent-facing docs match shipped loop` and exits 0 when the
  docs are consistent. Needs no dependencies.
- `hypher-web/vercel.json` — why this matters; **do not modify it**:

  ```json
  "buildCommand": "if [ \"$VERCEL_ENV\" = \"production\" ]; then npx convex deploy --cmd 'npm run build'; else npm run build; fi",
  "git": { "deploymentEnabled": { "**": false, "main": true } }
  ```

### Root `package.json` scripts (lines 4–21)

```json
"build": "npm run build:web && npm run build:extension && npm run build:core",
"test": "npm run test:web && npm run test:extension && npm run test:core && npm run test:git && npm run test:cli && npm run test:cursor",
"test:core": "npm --prefix packages/core test",
"test:extension": "npm --prefix extensions/chrome test",
"test:git": "npm --prefix packages/hypher-git test",
"test:web": "npm --prefix hypher-web test",
"typecheck": "npm run typecheck:web && npm run typecheck:extension && npm run typecheck:core",
"test:cli": "npm --prefix packages/hypher-cli test",
"test:cursor": "node --test extensions/cursor/scripts/hypher-session.test.mjs",
"baton:rehearse": "node script/baton-rehearse.mjs",
"baton:false-alarms": "node script/baton-false-alarms.mjs"
```

Note that `npm test` chains with `&&`: the first failing suite hides the
result of every suite after it. The new workflow therefore runs each suite as
its own step.

The workspaces are `hypher-web`, `extensions/chrome`, `packages/core`. One
`npm ci` at the repository root installs all three. `packages/hypher-cli`,
`packages/hypher-git` and `extensions/cursor` have no dependencies.

### What the existing workflow already runs (lines 84–101)

```yaml
      # Install scripts stay off: this job can get a credential that stages releases.
      - name: Install workspace dependencies
        run: npm ci --ignore-scripts --no-audit --no-fund

      - name: Check vendored copies are in sync
        run: |
          node script/sync-hypher-git.mjs --check
          node script/sync-hypher-shared.mjs --check

      - name: Unit tests
        run: |
          npm run test:git
          npm run test:cli

      # Runs the `npm pack` copy of the CLI, the same bytes this job publishes,
      # against a stub of the Hypher API. Claude Code and Codex are shims here.
      - name: Baton rehearsal
        run: npm run baton:rehearse
```

It never runs `test:web`, `test:extension`, `test:core`, `test:cursor`, any
`typecheck`, or `check-docs.sh`.

### Conventions to match (from `publish-hypher-cli.yml`)

- A plain-sentence comment block at the top of the file saying what the
  workflow does and what it cannot do.
- `actions/checkout@v5` with `persist-credentials: false`, and
  `actions/setup-node@v5` with `node-version: 24`.
- Top-level `permissions: contents: read`.
- `timeout-minutes: 20` on the job.
- Step names are short plain phrases; comments explain the reason, not the
  mechanics.

### Facts measured when this plan was written (commit `7e1ff3a`)

With no dependencies installed, on Node 22:

- `bash .audit/fix-agent-context/check-docs.sh` → exit 0, prints `ok agent-facing docs match shipped loop`
- `node script/sync-hypher-git.mjs --check` → exit 0, no output
- `npm run test:cli` → 192 of 192 pass, about 32 s
- `npm run test:git` → 17 of 17 pass, about 5 s
- `npm run test:cursor` → 23 of 23 pass, under 1 s

**Not measured** (dependencies were not installed): `npm run test:web`,
`npm run test:extension`, `npm run test:core`, `npm run typecheck`,
`node script/sync-hypher-shared.mjs --check`, `npm run baton:rehearse`,
`npm run baton:false-alarms`. Step 1 measures them. Whether they pass at this
commit is the main unknown in this plan.

## Commands you will need

Run all of them from the repository root.

| Purpose | Command | Expected on success |
|---|---|---|
| Install | `npm ci --ignore-scripts --no-audit --no-fund` | exit 0 |
| Vendor drift (git) | `node script/sync-hypher-git.mjs --check` | exit 0, no output |
| Vendor drift (shared) | `node script/sync-hypher-shared.mjs --check` | exit 0 |
| Docs check | `bash .audit/fix-agent-context/check-docs.sh` | exit 0, prints `ok agent-facing docs match shipped loop` |
| Typecheck | `npm run typecheck` | exit 0 |
| Web tests | `npm run test:web` | exit 0 |
| Extension tests | `npm run test:extension` | exit 0 |
| Core tests | `npm run test:core` | exit 0 |
| Git helper tests | `npm run test:git` | exit 0, 17 pass |
| CLI tests | `npm run test:cli` | exit 0, 192 pass |
| Cursor tests | `npm run test:cursor` | exit 0, 23 pass |
| Truth-check corpus | `npm run baton:false-alarms` | exit 0 |
| Baton rehearsal | `npm run baton:rehearse` | exit 0 |

## Scope

**In scope** (the only files you may create or modify):

- `.github/workflows/ci.yml` (create)
- `plans/README.md` (status row only)

**Out of scope** (do NOT touch, even though they look related):

- `.github/workflows/publish-hypher-cli.yml` — the release path, bound to an
  npm trusted-publisher entry that names this exact file. Any edit risks the
  release.
- `package.json`, any `package-lock.json`, any `tsconfig.json`, any test
  file, any source file. If a suite or the typecheck fails at this commit,
  that is a separate fix; see STOP conditions.
- `hypher-web/vercel.json` — deployment settings belong to the owner.
- GitHub branch-protection settings. Marking the new check as required is a
  repository setting only the owner can change; see "Operator step" below.
- A `next build` step. The web build needs Clerk and Convex environment
  variables that this job must not hold. Deferred; see Maintenance notes.

## Git workflow

- Branch: `advisor/001-pr-ci-gate`, or the branch your operator named.
- One commit. Message style in this repository is a plain sentence, no
  prefix, for example:
  `Cut function storage: drop unused sharp builds, deploy only main`
  Suggested: `CI: run tests, typecheck, and drift checks on every pull request and push to main`
- Do NOT push or open a pull request unless the operator instructed it.

## Steps

### Step 1: Measure the baseline before writing anything

The workflow is only useful if it is green on the commit it lands on. Install
dependencies, then run every command in the table above, in table order,
and record the exit code of each. Do not stop at the first failure: run all
of them so the report is complete.

```bash
npm ci --ignore-scripts --no-audit --no-fund
```

Three outcomes:

1. **Everything exits 0.** Continue to Step 2.
2. **A suite fails with an error about a missing native binary or a missing
   install artifact** (the message names a package and a file under
   `node_modules` that does not exist, or says a postinstall step did not
   run). Delete `node_modules`, `hypher-web/node_modules`,
   `extensions/chrome/node_modules` and `packages/core/node_modules`, run
   `npm ci --no-audit --no-fund` (without `--ignore-scripts`), and run the
   whole table again. If everything now exits 0, continue to Step 2 and use
   `npm ci --no-audit --no-fund` in the workflow's install step, replacing the
   comment above it with: `# Install scripts are on: a test dependency needs
   one. This job holds no secrets and a read-only token.`
3. **Anything else fails** (a test assertion, a type error, a stale vendored
   copy, a failed docs check). STOP. Report the command, its exit code, and
   the names of the failing tests or the first 30 lines of the error. Do not
   edit code, do not skip the suite, and do not write the workflow with that
   suite left out or marked `continue-on-error`.

**Verify**: `git status --short` → prints nothing (the installs and test runs
must not have changed any tracked file; `node_modules` is ignored).

### Step 2: Create `.github/workflows/ci.yml`

Create the file with exactly this content. The only permitted deviation is
the install line and its comment, as decided in Step 1 outcome 2.

```yaml
# Checks every pull request and every push to main: vendored copies, agent
# docs, typecheck, and every test suite.
# Merging to main deploys Convex and the web app together
# (hypher-web/vercel.json), so this is the gate before that.
#
# This job holds no secrets and its token can only read the repository.
# It does not build the web app: `next build` needs Clerk and Convex
# environment variables, which do not belong here.
#
# A workflow cannot make itself required. To block a merge on a red run, the
# owner adds the "checks" job as a required status check for main
# (GitHub → Settings → Branches or Rulesets).
name: CI

on:
  pull_request:
  push:
    branches:
      - main

permissions:
  contents: read

concurrency:
  group: ci-${{ github.ref }}
  # A newer push to a pull request replaces the older run. Runs on main all finish.
  cancel-in-progress: ${{ github.event_name == 'pull_request' }}

jobs:
  checks:
    name: checks
    runs-on: ubuntu-latest
    timeout-minutes: 20
    defaults:
      run:
        shell: bash
    steps:
      - uses: actions/checkout@v5
        with:
          persist-credentials: false

      - uses: actions/setup-node@v5
        with:
          node-version: 24
          cache: npm

      # Install scripts stay off, as in publish-hypher-cli.yml: no test needs one.
      - name: Install workspace dependencies
        id: install
        run: npm ci --ignore-scripts --no-audit --no-fund

      # Every step below runs even when an earlier one failed, so one red
      # suite does not hide another. Nothing runs when the install failed.
      - name: Vendored copies are in sync
        if: ${{ !cancelled() && steps.install.outcome == 'success' }}
        run: |
          node script/sync-hypher-git.mjs --check
          node script/sync-hypher-shared.mjs --check

      - name: Agent-facing docs match the shipped loop
        if: ${{ !cancelled() && steps.install.outcome == 'success' }}
        run: bash .audit/fix-agent-context/check-docs.sh

      - name: Typecheck
        if: ${{ !cancelled() && steps.install.outcome == 'success' }}
        run: npm run typecheck

      - name: Web and Convex tests
        if: ${{ !cancelled() && steps.install.outcome == 'success' }}
        run: npm run test:web

      - name: Chrome extension tests
        if: ${{ !cancelled() && steps.install.outcome == 'success' }}
        run: npm run test:extension

      - name: Core package tests
        if: ${{ !cancelled() && steps.install.outcome == 'success' }}
        run: npm run test:core

      - name: Git helper tests
        if: ${{ !cancelled() && steps.install.outcome == 'success' }}
        run: npm run test:git

      - name: CLI tests
        if: ${{ !cancelled() && steps.install.outcome == 'success' }}
        run: npm run test:cli

      - name: Cursor plugin tests
        if: ${{ !cancelled() && steps.install.outcome == 'success' }}
        run: npm run test:cursor

      # Exits 1 when false alarms reach 5%, or any alarm or hand edit is missed.
      - name: Truth-check corpus
        if: ${{ !cancelled() && steps.install.outcome == 'success' }}
        run: npm run baton:false-alarms

      # The `npm pack` copy of the CLI against a stub of the Hypher API.
      # It proves the code, not the switch.
      - name: Baton rehearsal
        if: ${{ !cancelled() && steps.install.outcome == 'success' }}
        run: npm run baton:rehearse
```

**Verify** (all four must hold):

- `test -f .github/workflows/ci.yml && echo present` → `present`
- `grep -c "steps.install.outcome == 'success'" .github/workflows/ci.yml` → `11`
- `grep -n "secrets\.\|continue-on-error\|id-token" .github/workflows/ci.yml` → no output
- `grep -P "\t" .github/workflows/ci.yml` → no output (YAML must be indented with spaces)

If `python3 -c "import yaml"` exits 0 on your machine, also run
`python3 -c "import yaml,sys; d=yaml.safe_load(open('.github/workflows/ci.yml')); print(len(d['jobs']['checks']['steps']))"`
→ `14`. Skip this check if PyYAML is not installed; do not install it.

### Step 3: Confirm every command in the workflow is one you ran green

Each `run:` line in the file must be a command that exited 0 in Step 1.

**Verify**: `grep -n "run: \|^          node \|^          npm " .github/workflows/ci.yml`
→ every command listed appears in the "Commands you will need" table, and you
recorded exit 0 for each in Step 1.

### Step 4: Commit

Stage only the new workflow and the plans index.

```bash
git add .github/workflows/ci.yml plans/README.md
git commit -m "CI: run tests, typecheck, and drift checks on every pull request and push to main"
```

**Verify**: `git show --stat --format=%s HEAD` → the subject line above, and
exactly the files `.github/workflows/ci.yml` and `plans/README.md`.

## Operator step (a person, after the executor is done)

The executor cannot do these; list them in your report so they are not lost.

1. Push the branch and open a pull request. The run named **CI / checks**
   must appear on it and finish green. This is the first real proof: the
   local runs in Step 1 were on your machine's Node, and the workflow uses
   Node 24.
2. In GitHub → Settings → Branches (or Rulesets), require the status check
   `checks` before merging into `main`. Until this is done the workflow
   reports but does not block, and a red pull request can still be merged and
   deployed.

## Test plan

No new test files. This plan adds no behaviour; it runs the existing suites.
The proof is:

- Locally: every command in the table exits 0 (Step 1).
- On GitHub: the pull request's **CI / checks** run is green (Operator step 1).
- Optional negative proof, on a throwaway branch that is never merged: change
  one byte in `packages/hypher-cli/vendor/hypher-git.mjs`, push, and confirm
  the "Vendored copies are in sync" step turns red while the test steps after
  it still run.

## Done criteria

Machine-checkable. ALL must hold:

- [ ] `.github/workflows/ci.yml` exists and matches Step 2
- [ ] Every command in "Commands you will need" exits 0 at your commit
- [ ] `grep -n "secrets\.\|continue-on-error" .github/workflows/ci.yml` prints nothing
- [ ] `git status --short` prints nothing, and `git show --stat --format= HEAD` lists only `.github/workflows/ci.yml` and `plans/README.md` (no file outside the in-scope list is modified)
- [ ] `git diff 7e1ff3a..HEAD -- .github/workflows/publish-hypher-cli.yml` prints nothing
- [ ] `plans/README.md` status row for 001 updated
- [ ] Your report lists the two operator steps as still open

## STOP conditions

Stop and report back (do not improvise) if:

- Any test suite, the typecheck, a vendor `--check`, or the docs check fails
  at this commit for a reason other than Step 1 outcome 2. The fix is a
  separate decision for the owner. Never make CI green by removing a step,
  adding `continue-on-error`, skipping a test, or editing a test.
- `npm ci` itself fails (a lockfile out of step with a `package.json` is a
  finding, not something to regenerate here).
- A suite passes on one run and fails on the next with no change. Report it
  as flaky, with the test name; do not add retries.
- `.github/workflows/` already contains a workflow that triggers on
  `pull_request` (someone added CI since this plan was written).
- Any run takes longer than 15 minutes locally; the 20-minute job timeout
  would be too tight and the job needs splitting, which is a design change.

## Maintenance notes

- **New test suites.** A new package with tests, or a new root script, must be
  added as its own step here. The workflow calls each suite by name on purpose
  (so failures do not hide each other), which means nothing picks up a new
  suite automatically.
- **`hypher-web/tools/*.test.mjs`** are vitest files and run inside
  `npm run test:web` through vitest's default include pattern. They include
  a second vendored-copy check (`hypher-shared-vendor.test.mjs`). If vitest's
  `include` is ever narrowed in `hypher-web/vitest.config.ts`, those tests
  stop running silently.
- **The release workflow still runs a smaller set** (git and CLI tests plus
  the rehearsal). That is acceptable once this check is required on `main`,
  because the release workflow already refuses a tag that is not on `main`.
- **Deferred: building the web app in CI.** `hypher-web/vercel.json` disables
  preview deployments for every branch except `main`, so a change that breaks
  `next build` is found only when production tries to deploy. Adding a build
  step needs placeholder or real Clerk and Convex variables and is the
  owner's call.
- **Deferred: Node version.** The repository has no `.nvmrc` and no root
  `engines` field; this workflow and the release workflow use Node 24, and
  local machines may differ.
- **What a reviewer should check:** the file holds no secrets and no write
  permissions; no step is marked `continue-on-error`; the release workflow is
  untouched.
