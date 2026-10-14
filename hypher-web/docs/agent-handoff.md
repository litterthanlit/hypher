# Agent Handoff

CLI for posting a structured agent update into Hypher. Product direction: [`docs/PRODUCT.md`](../../docs/PRODUCT.md).

Use `tools/hypher-handoff.mjs` to send a structured agent update into Hypher.

```bash
HYPHER_API_KEY=hyp_... node tools/hypher-handoff.mjs \
  --source openclaw \
  --project Hypher \
  --repo litterthanlit/hypher \
  --kind handoff \
  --title "Agent Events v0 shipped" \
  --body "Added agent event ingestion, inbox, project matching, and Project Pulse updates." \
  --action "Draft OpenClaw handoff skill" \
  --action "Add first-class next actions"
```

Dry-run without sending:

```bash
node tools/hypher-handoff.mjs --dry-run \
  --source codex \
  --project Hypher \
  --repo litterthanlit/hypher \
  --title "Smoke payload" \
  --body "Testing payload shape." \
  --action "Verify matched Project Pulse entry"
```

Environment variables:

- `HYPHER_API_KEY`: Hypher API key.
- `HYPHER_ENDPOINT`: Optional endpoint override. Defaults to `https://hypher.app/api/agent/events`.

Do not send secrets, env values, tokens, private keys, or full logs.

Structured save and resume for a Codex CLI ↔ Claude Code switch is a separate payload on the same event path: `proposal`, `expectedBaseRevision`, and `idempotencyKey` on a `handoff`, or a `resume` object. See [`codex-claude-handoff.md`](./codex-claude-handoff.md). That note does not mean the live CLI round trip has been recorded.

## Decision ledger shadow mode (M2 slice 3, owner steps)

Built and unit-tested; not run on any deployment, and nothing reads the ledger yet. Production Convex is deployed by Vercel's production build when this merges to `main` (`hypher-web/vercel.json`); do not deploy it by hand. The functions are internal, so the owner runs them with `npx convex run` (add `--prod` for production), using `userId` and the project's `_id` from its row in the `objects` table. The backfill folds the saved handoffs oldest first and keeps the project's mode; `setMode` to `shadow` makes every accepted v1 save also fold into the ledger and be compared (`on` acts like `shadow` for now); `status` is the comparison. `behindBy: 0`, `failed: 0`, and `diffCount: 0` on the latest checks is a zero shadow diff. `expected` lists differences the design chose (a constraint a snapshot left out, an approval whose capture is no longer pinned) and does not count. A `failed` check names the revision the ledger could not fold and is retried on the next save; the v1 save is never affected. Since slice 4a the fold continues from a stored checkpoint, so `status` also reports `checkpoint` (`current: true` means the next save replays nothing; a ledger folded by an older version replays once, on its next save or backfill, and `backfillProject` reports that as `replayed`), and only the latest 200 revisions' checks are kept, so `checked` counts at most 200.

```sh
npx convex run ledger:backfillProject '{"userId":"user_…","projectId":"…"}'   # run it again: up-to-date
npx convex run ledger:setMode '{"userId":"user_…","projectId":"…","mode":"shadow"}'   # "off" stops it
npx convex run ledger:status '{"userId":"user_…","projectId":"…"}'
```
