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

## Automated gates (verify CI ran these; don't re-audit by hand)

- **Repo rules & claims/refused surfaces/styling/test hygiene:** `npm run lint:rules` (`script/lint-repo-rules.mjs`)
- **Convex caller auth, server secrets, ledger boundaries & refused tables:** `hypher-web/convex/policy.test.ts`
- **Public `/api/*` self-auth, GET mutations & OAuth redirect allowlist:** `hypher-web/src/lib/publicRoutes.test.ts`
- **Note prefixes, budget, frame/ANSI/bidi sanitization & standing:** `hypher-web/shared/noteContract.test.ts`
- **MCP instructions ↔ descriptors ↔ route alignment:** `hypher-web/src/lib/mcpTools.test.ts`
- **CLI outbound privacy & secret scrubbing:** `packages/hypher-cli/test/whatLeaves.test.mjs`, `hypher-web/sentry.shared.test.ts`, `hypher-web/shared/secretScan.test.ts`
- **Vendor parity, truth-check corpus & ledger mode parity:** `sync-hypher-{git,shared}.mjs --check`, `npm run baton:false-alarms`, `convex/ledgerModeParity.test.ts`

## Human-judgment checklist (what automation cannot catch)

| # | When the diff touches | Ask |
|---|---|---|
| 1 | Convex function `returns:` validator or handler return paths | Does `returns:` allow every field on every branch? (#126) |
| 2 | Convex row reads/writes | Is every row's owner (`userId`) verified, and are rate limits applied per-caller after auth? |
| 3 | `hypher-web/convex/schema.ts` | Is the change strictly additive? Convex deploys seconds before the new web build. |
| 4 | `hypher-web/shared/*` or CLI wire payloads | Can older installed CLIs (which never self-update) still talk to the server, and vice versa? |
| 5 | Note wording or first-reply lines | Was it run against a real agent/harness, or does the PR honestly say it was not? |
| 6 | Golden fixtures or check files (`VERIFY.md` rule 5) | Was changing the fixture/check the stated goal, disclosed at the top of the PR, with nothing loosened? |
| 7 | `init`/`uninstall`/`manifest.mjs`/`fsutil.mjs` | Could it lose a builder's own edits, unparseable files, symlinks, or permissions? Do tests use a temp `HOME`? (#148) |
| 8 | New tests | Free of real timers, real network, and the real `HOME`? |

## Keeping this list honest

Add an item only after the same mistake escapes twice (cite PRs). Prune items once automated or stale. **Read this file from `main`** — a PR cannot relax the rules that judge it.
