# What a reviewer looks for

For an agent or a person reviewing a change to this repository. Read
[`VERIFY.md`](VERIFY.md) first: the author should already have run the checks
it names, and the commit should say so on a `Verified:` line.

Review the commit you were given. A review of a commit that has since
changed says nothing about the new one.

## How to review

1. **Re-run the author's checks.** Do not take the `Verified:` line on trust.
2. **Check the scope.** Every changed file should be explained by what the
   change says it does.
3. **Read the new tests.** Would each one fail if the fix were taken out?
   A test that passes either way proves nothing.
4. **Go through the checklist below.** Read the diff, pick the items whose
   trigger matches, and check only those. Usually that is three to eight.
5. **Say how sure you are and how much it matters.** Tag each finding:
   - **Important**: wrong behaviour, lost data, a security or privacy hole, a
     claim the recordings do not support.
   - **Nit**: style, naming, a comment.
   - **Pre-existing**: a problem that was there before this change. Report
     it; do not hold the author to it.

Do not ask for features `docs/PRODUCT.md` refuses, and do not flag a
tradeoff a planning doc records as decided.

## The checklist

Each item has a trigger you can read from the diff, the question to ask, and
where it came from.

| # | When the diff touches | Ask | Came from |
|---|---|---|---|
| 1 | A public Convex function (`query(`, `mutation(`, `action(` in `hypher-web/convex/`) | Does it learn who the caller is from the session, an API key, or the server secret, and never from an argument such as `userId`, `tokenHash`, or `now`? Is every row it reads or writes checked for its owner? | Plans 003 and 008 (#147, #151): the code exchange and the token lookups trusted their arguments |
| 2 | A Convex function's `returns:` validator, or what its handler returns | Does the validator allow every field the handler can return, on every path? | #126: resume through `post_agent_event` failed because the validator was narrower than the answer |
| 3 | A new route under `hypher-web/src/app/api/cli/`, or any route the CLI or a webhook calls without a session | Is it listed in `hypher-web/src/lib/publicRoutes.ts`? Does it do its own key, token, or signature check? | #128: the CLI could not reach `/api/cli/ledger` |
| 4 | `hypher-web/shared/*` or `packages/hypher-git/index.mjs` | Were the vendored copies written by the sync script, not by hand? Does the change still read what an older installed CLI sends, and can an older CLI still read what the server now sends? | Installed CLIs never update themselves (`packages/hypher-cli/RELEASING.md`); M2 slice 1 |
| 5 | Anything the CLI sends: `packages/hypher-cli/src/api.mjs`, a checkpoint or seal body, a hook | Does only what `packages/hypher-cli/WHAT-LEAVES.md` lists leave the machine: hashes, file names, repository and commit identity, and the handoff text the agent writes? Never code, a diff, a transcript, or a tool's input. Does the rehearsal's `privacy` check still cover it? | `docs/PRODUCT.md`, "Product boundaries"; `packages/hypher-cli/WHAT-LEAVES.md` |
| 6 | The note's wording, the first-reply line, `handoffNote.ts`, `ledgerNote.ts`, `ledgerNoteLocal.ts` | Was it run against an agent, or does the commit say it was not? Are the line prefixes `Goal:`, `Tree:`, `Last checkpoint:`, `Next:` unchanged? Installed CLIs and the hook's summary read them | Every recorded failure was the agent's behaviour, fixed by rewording with no test (`git show 9296093:docs/PLAN.md`, review of November 12, 2026) |
| 7 | A golden fixture (`hypher-web/shared/fixtures/`, `packages/hypher-cli/test/fixtures/`) | Is changing recorded behaviour the point of this change? Does the pull request say so? A fixture updated to make a test pass hides the regression it was there to catch | `VERIFY.md`, rule 5 |
| 8 | MCP tool descriptors, `HYPHER_MCP_INSTRUCTIONS`, or `hypher-web/src/app/api/mcp/route.ts` | Does the call the instructions describe, with only the arguments they name, reach the handler they mean? Is there a test for that exact call? | Plan 002 (#146): resume with `currentRepo` alone fell through to the read-only view |
| 9 | The truth check (`truthCheck`, `handoffEditsKept`, remote parsing in `packages/hypher-git/`) | Does `npm run baton:false-alarms` still show one false alarm, no missed alarm, and no missed edit? Does a new git situation have a scenario? | M1; `docs/planning/Truth-Check-Corpus.md` |
| 10 | `init`, `uninstall`, `manifest.mjs`, `fsutil.mjs`, anything that writes outside `~/.hypher` | Can it lose something the builder wrote: an edit made since install, a file it could not parse, a symlink, a file's permissions? Do the tests run in a temp `HOME`? | Plan 004 (#148) |
| 11 | A redirect, a `redirect_uri`, or a `GET` handler | Does a redirect go only to an address checked against a list? Does a `GET` change anything? | Plan 005 (#149) |
| 12 | A log line, an error message, a Sentry field, or new text that is stored and replayed | Could it carry a key, a token, or the server secret? Does stored text pass the secret scan? | Plans 003 and 008; `hypher-web/shared/secretScan.ts` |
| 13 | A rate limit, or a key that identifies a caller | Is the bucket per caller, and checked after the caller is known to be allowed to spend it? | Audit finding 12; plan 008 |
| 14 | `hypher-web/convex/schema.ts` | Is the change additive: a new optional field, a new table, a new index? Convex deploys before the new web build is live, so for a few seconds the old web code meets the new schema | `packages/hypher-cli/RELEASING.md`, "Each release"; the hand deploy of October 14, 2026 |
| 15 | A project's ledger mode, `setMode`, or how a save chooses its path | Does a project with no ledger row still behave exactly as before the ledger existed? The parity test and its fixture say so | M2 design, slice 4b |
| 16 | A new test | Does it fail without the change? Is it free of real timers, real network, and the real `HOME`? | `VERIFY.md`, rule 2 |
| 17 | `README.md`, the landing page, a door page, or any sentence about what works | Does it claim only what `docs/EVIDENCE.md` lists as recorded, on the recorded versions? "Built" and "tested" are not "recorded" | `docs/EVIDENCE.md`, "Recorded runs" |
| 18 | A new feature or surface | Is it in the active sequence in `docs/PLAN.md`, and not on the refused list in `docs/PRODUCT.md`? | `docs/PRODUCT.md`, "What we refuse" |
| 19 | A check itself: any file `VERIFY.md` rule 5 lists | Does the pull request say so at the top, with the reason? Was a check loosened to let the change through? | `VERIFY.md`, rule 5 |

## Keeping this list honest

- **Add an item** when the same kind of mistake has got past review twice,
  and a reviewer could have seen it from the diff. Name the pull requests.
- **Remove an item** that has not matched a real finding in a long time, and
  say why in the commit. A list nobody finishes reading catches nothing.
- **This file is read from `main`.** A change cannot relax the rules that
  judge it: an edit here takes effect for the changes after it.
