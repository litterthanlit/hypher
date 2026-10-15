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

Built and unit-tested; not run on any deployment, and nothing reads the ledger unless a project is set to `on` (next section). Production Convex is deployed by Vercel's production build when this merges to `main` (`hypher-web/vercel.json`); do not deploy it by hand. The functions are internal, so the owner runs them with `npx convex run` (add `--prod` for production), using `userId` and the project's `_id` from its row in the `objects` table. The backfill folds the saved handoffs oldest first and keeps the project's mode; `setMode` to `shadow` makes every accepted v1 save also fold into the ledger and be compared (`on` is the next section); `status` is the comparison. `behindBy: 0`, `failed: 0`, and `diffCount: 0` on the latest checks is a zero shadow diff. `expected` lists differences the design chose (a constraint a snapshot left out, an approval whose capture is no longer pinned) and does not count. A `failed` check names the revision the ledger could not fold and is retried on the next save; the v1 save is never affected. Since slice 4a the fold continues from a stored checkpoint, so `status` also reports `checkpoint` (`current: true` means the next save replays nothing; a ledger folded by an older version replays once, on its next save or backfill, and `backfillProject` reports that as `replayed`), and only the latest 200 revisions' checks are kept, so `checked` counts at most 200.

```sh
npx convex run ledger:backfillProject '{"userId":"user_…","projectId":"…"}'   # run it again: up-to-date
npx convex run ledger:setMode '{"userId":"user_…","projectId":"…","mode":"shadow"}'   # "off" stops it
npx convex run ledger:status '{"userId":"user_…","projectId":"…"}'
```

## Decision ledger mode `on` (M2 slice 4b, owner steps)

Built and unit-tested; not deployed, not run on any project, not recorded. In mode `on` the ledger is the truth for a project: a v1 save (an installed CLI, `post_agent_event`) is diffed against the saved row it was based on, merged onto the ledger in the same transaction, and stored as the ledger's window of the writer's branch (at most 8 decisions and 8 constraints, that branch's workstream); a resume (`prepare_handoff`, `hypher resume`) serves the window of the caller's branch, or of the most recently active workstream, labeled with its branch, when the caller's branch has none. Installed CLIs need no change. A stale save that merges cleanly succeeds instead of the 409, a constraint left out of a snapshot is kept, and a real conflict is the same 409 as before. If the ledger cannot take a save, the save is refused with a plain error and nothing is written; it is never written around the ledger. Receipts and acknowledgements are unchanged.

Switch one project at a time, starting with `hypher-demo`. After the change that adds this is merged and Vercel's build has deployed Convex (do not deploy by hand):

```sh
npx convex run --prod ledger:status '{"userId":"user_…","projectId":"…"}'   # mode shadow, behindBy 0, failed 0, differs 0
npx convex run --prod ledger:setMode '{"userId":"user_…","projectId":"…","mode":"on"}'
# In the project's checkout: hypher resume, then hypher seal --next "Check mode on"
npx convex run --prod ledger:status '{"userId":"user_…","projectId":"…"}'   # mode on, revision == headRevision
```

`setMode` to `on` is refused, with every reason in the answer, while the ledger is behind or ahead of the saved handoffs, one of the newest 20 shadow checks failed or differs, no shadow check exists for a project that has saves, or the ledger cannot take a call. Fix what it names (usually: `setMode` to `shadow`, `backfillProject`, read `status`) and run it again. Saves made in `on` write no shadow checks; `status` still shows `revision`, `headRevision`, and the checkpoint.

To go back, run `setMode` to `shadow` (the ledger keeps following saves) or `off` (it stops). Both always work, and the answer's `note` says what a v1 reader now sees: the rows saved in `on` are windows of the writer's branch, so a v1 reader, and `hypher resume` while the mode is not `on`, sees the last writer's window (at most 8 decisions and 8 constraints, that branch's workstream only), which parses as any handoff does. Everything else stays in the ledger and in no row. Do not clear a ledger that was in `on` and fold its rows again: they are windows, not snapshots, and the backfill refuses a project in `on`. To go to `on` again after saves made in `off`, set `shadow` or run `backfillProject` first.

A refused save or resume in `on` carries a `code`: `ledger-out-of-step` (the ledger and the saved rows are at different revisions), `corrupt-log`, `ledger-full` (a replay of more than 4,000 ops), `too-large`, `ops-refused`, `fold-failed`, or `window-invalid`. Read the error, then `status`, and set `shadow` if the project must keep saving while it is looked at.
