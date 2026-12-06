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

Healthy shadow state: `behindBy: 0`, `failed: 0`, `diffCount: 0`.

## Switching a project to ledger mode `on`

Switch one project at a time after `ledger:status` is clean in `shadow`:

```sh
npx convex run --prod ledger:status '{"userId":"user_…","projectId":"…"}'
npx convex run --prod ledger:setMode '{"userId":"user_…","projectId":"…","mode":"on"}'
# In the project's checkout: hypher resume, then hypher seal --next "Check mode on"
npx convex run --prod ledger:status '{"userId":"user_…","projectId":"…"}'   # mode on, revision == headRevision
```

To roll back, call `setMode` with `"shadow"` or `"off"`. Never clear a ledger that ran in `on` and backfill from its window rows.

## Post-merge smoke & concurrency check

With `$HYPHER_API_KEY` set for the project owner (never paste keys in chat or commits):

```sh
curl -sS "https://www.hypher.app/api/cli/ledger?repository=litterthanlit/hypher-demo&branch=main" \
  -H "Authorization: Bearer $HYPHER_API_KEY"

# Dry run by default; pass --execute to send two simultaneous record_ops calls (cleans up unless --keep):
node script/ledger-concurrency-check.mjs
```
