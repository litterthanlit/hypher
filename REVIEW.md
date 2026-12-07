# What a reviewer looks for

Read [`VERIFY.md`](VERIFY.md) first. Always review the exact commit given — never an earlier one.

## How to review

1. **Re-run the author's checks.** Do not take `Verified:` on trust.
2. **Check scope.** Every changed file should belong to the stated change.
3. **Counterfactual test check.** Read each new test: would it fail if the fix were removed?
4. **Grade every finding:**
   - **Important:** wrong behavior, lost data, security/privacy hole, or claim unsupported by recordings.
   - **Nit:** naming, style, comments.
   - **Pre-existing:** existed before this diff — report it without blocking the author.

Do not ask for refused features (`docs/PRODUCT.md`) or re-litigate decided tradeoffs (`docs/PLAN.md`).

## Automated CI gates (confirm green, then still review security paths below)

- **Repo rules, claims, refused surfaces/deps, styling, test hygiene, committed secrets:** `npm run lint:rules` (`script/lint-repo-rules.mjs`)
- **Convex policy & credential-rejection tests:** `hypher-web/convex/policy.test.ts`
- **Public route auth & GET-mutation tests:** `hypher-web/src/lib/publicRoutes.test.ts`
- **Note prefixes, budget, frame/ANSI/bidi sanitization & standing:** `hypher-web/shared/noteContract.test.ts`
- **MCP instructions ↔ descriptors ↔ route alignment:** `hypher-web/src/lib/mcpTools.test.ts`
- **CLI outbound privacy & secret scrubbing:** `packages/hypher-cli/test/whatLeaves.test.mjs`, `hypher-web/sentry.shared.test.ts`, `hypher-web/shared/secretScan.test.ts`
- **Vendor parity, truth-check corpus & ledger mode parity:** `sync-hypher-{git,shared}.mjs --check`, `npm run baton:false-alarms`, `convex/ledgerModeParity.test.ts`

## Manual review checklist

| # | When the diff touches | Ask |
|---|---|---|
| 1 | A public Convex function (`query`, `mutation`, `action` in `hypher-web/convex/`) | Does it learn the caller from the session, API key, or server secret — never from caller-supplied `userId`, `tokenHash`, `codeHash`, or `now`? Does missing/invalid auth actually reject before protected operations run? Is every row read/written checked for its owner (`userId`), with per-caller rate limits after auth? (#147, #151) |
| 2 | A Convex function's `returns:` validator or handler return paths | Does `returns:` allow every field on every branch? (#126) |
| 3 | A route under `hypher-web/src/app/api/` or `publicRoutes.ts` | Is every CLI/webhook route listed in `publicRoutes.ts`, and does it actually reject missing/invalid keys, tokens, or signatures before touching state? (#128) |
| 4 | A redirect, `redirect_uri`, or `GET` handler (including helpers it calls) | Does every redirect go only to an allowlisted/registered destination? Does a `GET` handler (or any helper it delegates to) mutate state? (#149) |
| 5 | `hypher-web/convex/schema.ts` | Is the change strictly additive? Convex deploys seconds before the new web build. |
| 6 | `hypher-web/shared/*` or CLI wire payloads | Can older installed CLIs (which never self-update) still talk to the server, and vice versa? |
| 7 | Note wording or first-reply lines | Was it run against a real agent/harness, or does the PR honestly say it was not? |
| 8 | Golden fixtures or check files (`VERIFY.md` rule 5) | Was changing the fixture/check the stated goal, disclosed at the top of the PR, with nothing loosened? |
| 9 | `init`/`uninstall`/`manifest.mjs`/`fsutil.mjs` | Could it lose a builder's own edits, unparseable files, symlinks, or permissions? Do tests use a temp `HOME`? (#148) |
| 10 | New tests | Would each test fail without the fix? Free of real timers, real network, and the real `HOME`? |

## Keeping this list honest

Add an item only after the same mistake escapes twice (cite PRs). Prune items once proven obsolete. **Read this file from `main`** — a PR cannot relax the rules that judge it.
