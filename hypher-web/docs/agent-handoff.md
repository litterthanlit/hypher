# Decision ledger & handoff operator runbook

Wire schemas and behavior live in code (`hypher-web/convex/ledger.ts`, `convex/ledgerApi.ts`, `shared/ledger*.ts`, `src/lib/mcpTools.ts`, `tools/hypher-handoff.mjs`). This file holds the manual owner runbooks referenced by `convex/ledger.ts`.

Merging to `main` deploys Convex and the web app together (`hypher-web/vercel.json`). **Never run `npx convex deploy` by hand or from a cloud agent.**

## Shadow backfill & status (`npx convex run`)

Functions are internal; run with `--prod` for production using `userId` and the project's `_id` from `objects`:

```sh
npx convex run --prod ledger:backfillProject '{"userId":"user_…","projectId":"…"}'
npx convex run --prod ledger:setMode '{"userId":"user_…","projectId":"…","mode":"shadow"}'   # "off" stops it
npx convex run --prod ledger:status '{"userId":"user_…","projectId":"…"}'
```

Healthy shadow state: `behindBy: 0`, `failed: 0`, `diffCount: 0` (expected differences such as a kept constraint or unpinned approval do not count as diffs).

## Switching a project to ledger mode `on`

Switch one project at a time after `ledger:status` is clean in `shadow`:

```sh
npx convex run --prod ledger:status '{"userId":"user_…","projectId":"…"}'   # confirm mode shadow, behindBy 0, failed 0, differs 0
npx convex run --prod ledger:setMode '{"userId":"user_…","projectId":"…","mode":"on"}'
# Confirm setMode succeeded before running the smoke save below:
# In the project's checkout: hypher resume, then hypher seal --next "Check mode on"
npx convex run --prod ledger:status '{"userId":"user_…","projectId":"…"}'   # mode on, revision == headRevision
```

`setMode` to `on` is refused (with every reason in the answer) if the ledger is behind or ahead of saved handoffs, any of the newest 20 shadow checks failed or differed, no shadow check exists for a project with saves, or the ledger cannot accept a call. Fix what it names before retrying.

## Rollback & re-enabling after `off`

- **Rollback:** Call `setMode` with `"shadow"` (ledger keeps following saves) or `"off"` (stops following). Never clear a ledger that ran in `on` and backfill from its window rows (`backfillProject` refuses a project in `on`).
- **Re-enabling `on` after saves made in `off`:** Because saves made while `off` leave the ledger behind, catch it up first:
  1. Run `npx convex run --prod ledger:setMode '{"userId":"user_…","projectId":"…","mode":"shadow"}'`
  2. Run `npx convex run --prod ledger:backfillProject '{"userId":"user_…","projectId":"…"}'`
  3. Run `npx convex run --prod ledger:status '{"userId":"user_…","projectId":"…"}'` and confirm `behindBy: 0`, `failed: 0`, `diffCount: 0`.
  4. Run `setMode` to `"on"`, confirm it succeeded, and then run the smoke save.
- **Refusal error codes in `on`:** `ledger-out-of-step`, `corrupt-log`, `ledger-full` (>4,000 ops), `too-large`, `ops-refused`, `fold-failed`, `window-invalid`. Read the error and `ledger:status`, and switch to `"shadow"` if the project must keep saving while investigating.

## Post-merge smoke & concurrency check

With `$HYPHER_API_KEY` set for the project owner (never paste keys in chat or commits):

```sh
curl -sS "https://www.hypher.app/api/cli/ledger?repository=litterthanlit/hypher-demo&branch=main" \
  -H "Authorization: Bearer $HYPHER_API_KEY"

# Dry run by default; pass --execute to send two simultaneous record_ops calls (cleans up unless --keep):
node script/ledger-concurrency-check.mjs
```
