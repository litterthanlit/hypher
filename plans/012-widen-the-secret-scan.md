# Plan 012: The secret scan knows the common token shapes, and a save's own title and body are scanned too

> **Executor instructions**: Follow this plan step by step. Run every
> verification command and confirm the expected result before moving to the
> next step. If anything in the "STOP conditions" section occurs, stop and
> report — do not improvise. When done, update the status row for this plan
> in `plans/README.md` — unless a reviewer dispatched you and told you they
> maintain the index. Read `VERIFY.md` at the repository root first.
>
> **Drift check (run first)**: `git diff --stat 1222ff2..HEAD -- hypher-web/shared/secretScan.ts hypher-web/shared/secretScan.test.ts hypher-web/convex/structuredHandoffs.ts packages/hypher-cli/vendor/secretScan.mjs script/sync-hypher-shared.mjs`
> If any of those changed since this plan was written, compare the
> "Current state" excerpts against the live code before proceeding; on a
> mismatch, treat it as a STOP condition.

## Status

- **Priority**: P1
- **Effort**: S
- **Risk**: MED (a pattern that is too broad refuses honest saves and hides honest file names)
- **Depends on**: none
- **Category**: security
- **Planned at**: commit `1222ff2`, 2026-11-18

## Why this matters

Text an agent saves to Hypher is shown to every later session. So a secret
in that text is refused before it is stored, on the builder's machine by the
CLI and again by the server. The file that does this says so:

> Common secret shapes, refused in agent-written handoff text. The CLI scans
> before upload and the server scans again on every structured save, because
> saved text reaches every later session.

The scan knows five shapes. It misses several that developers handle every
day, including Hypher's own other credentials. And one path into storage is
not scanned at all: a structured save may carry its own `title` and `body`,
which are stored beside the handoff unscanned.

This matters more now. On November 18, 2026 the owner decided that Hypher
will record the commands an agent runs (`docs/PLAN.md`, decision 7). Command
lines hold keys more often than prose does, so the scan is widened first.

## Current state

### The scan: `hypher-web/shared/secretScan.ts`, lines 7–24

```ts
export type SecretShape = { name: string; pattern: RegExp };

export const SECRET_SHAPES: SecretShape[] = [
  { name: "a Hypher API key (hyp_…)", pattern: /\bhyp_[A-Za-z0-9]{16,}/ },
  { name: "an API secret key (sk-…)", pattern: /\bsk-(?:[A-Za-z]+-)?[A-Za-z0-9_-]{16,}/ },
  { name: "a GitHub token (ghp_…)", pattern: /\bgh[pousr]_[A-Za-z0-9]{20,}/ },
  { name: "an AWS access key", pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/ },
  { name: "a private key (PEM)", pattern: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/ },
];

/** The first secret shape in text, or null. */
export function findSecret(text: string): SecretShape | null {
  for (const shape of SECRET_SHAPES) {
    if (shape.pattern.test(text)) return shape;
  }
  return null;
}
```

`findSecretInValue(value, field)` in the same file walks any JSON-like value
and returns `{ field, shape }` for the first string that matches.

### Where it is used

| Place | What it does on a match |
|---|---|
| `hypher-web/shared/structuredHandoff.ts:455` | Refuses the save: `` `${secret.field} looks like ${secret.shape}. Remove it; Hypher never stores secrets.` `` |
| `hypher-web/shared/ledgerOps.ts:381,414` | Refuses the op |
| `hypher-web/shared/handoffCheckpoint.ts:51` | Refuses a checkpoint whose file name matches: `"a file name looks like a secret; it was not stored"` |
| `packages/hypher-cli/src/hooks/index.mjs:52` | Replaces a matching file name with `[file name withheld]` before upload |
| `packages/hypher-cli/src/session.mjs:231` | Refuses a seal before it leaves the machine |

**The scan runs on file names too.** A new pattern must not match an
ordinary file name or an ordinary sentence. That is the main risk here.

### The copy in the CLI

`node script/sync-hypher-shared.mjs` writes
`packages/hypher-cli/vendor/secretScan.mjs` from the TypeScript source. With
`--check` it exits 1 when the copy is stale, and CI runs that. Never edit the
copy by hand. The sync script needs dependencies installed (it loads
`typescript` from `hypher-web/node_modules`).

### The unscanned path: `hypher-web/convex/structuredHandoffs.ts`

`commitForUser` takes `title` and `body` as arguments (lines 350–351):

```ts
    title: v.string(),
    body: v.string(),
```

parses and scans only the proposal (line 362, through `parseHandoffProposal`),
and later stores `title` and `body` on the event row (lines 461–462, and
313–314 on the ledger path):

```ts
      title: args.title,
      body: args.body,
```

When the caller does not send them, they are rendered from the scanned
proposal. When the caller does send them (`hypher-web/convex/agentEvents.ts`,
lines 373–379), they go in as given.

### The tests: `hypher-web/shared/secretScan.test.ts`, lines 5–28

```ts
// Built at runtime so this file itself never holds a secret-shaped string.
const SECRETS: Record<string, string> = {
  hyp_: `hyp_${"a1b2c3d4".repeat(8)}`,
  "sk-": `sk-${"Q9x".repeat(10)}`,
  ghp_: `ghp_${"Zk4".repeat(12)}`,
  aws: `AKIA${"ABCDEFGHJKLMNPQR"}`,
  pem: ["-----BEGIN", "OPENSSH PRIVATE KEY-----"].join(" "),
};
...
describe("secret scan", () => {
  it.each(Object.entries(SECRETS))("finds %s", (_shape, secret) => {
    expect(findSecret(`deploy with ${secret} now`)).not.toBeNull();
  });

  it("leaves ordinary text alone", () => {
```

**Keep that convention.** Every secret-shaped string in a test is assembled
at runtime from harmless pieces, so no file in the repository contains one.
Never paste a real token, even a revoked one, into any file.

Convex handler tests call the handler directly on a fake database; see
`convex/structuredHandoffs.test.ts` (`commit`, `fakeDb`, `saveArgs`,
`proposal`).

## Design decisions (made in this plan)

1. **Only shapes with a fixed prefix and a minimum length.** No "looks
   random" rule, no generic `password=` rule. Those refuse honest text, and a
   refused save is a broken handoff.
2. **Each new shape has a test that it is found and a test that its nearest
   ordinary look-alike is not.**
3. **`title` and `body` are scanned on the server, where they are stored.**
   The answer is the same refusal the proposal gets.

## Commands you will need

| Purpose | Command (from the repository root) | Expected on success |
|---|---|---|
| Install | `npm ci --ignore-scripts --no-audit --no-fund` | exit 0 |
| One test file | `cd hypher-web && npx vitest run <path relative to hypher-web>` | all pass |
| Write the CLI's copy | `node script/sync-hypher-shared.mjs` | exit 0 |
| Check the copies | `node script/sync-hypher-shared.mjs --check` | exit 0 |
| Web tests, typecheck | `npm run test:web`, `npm run typecheck` | exit 0 |
| CLI tests | `npm run test:cli` | exit 0 |
| Rehearsal | `npm run baton:rehearse` | exit 0, `18 passed, 0 failed` |

Run each command on its own; do not chain commands.

## Scope

**In scope**:

- `hypher-web/shared/secretScan.ts`
- `hypher-web/shared/secretScan.test.ts`
- `packages/hypher-cli/vendor/secretScan.mjs` — only by running the sync script
- `hypher-web/convex/structuredHandoffs.ts` — only the scan of `title` and `body` in `commitForUser`
- `hypher-web/convex/structuredHandoffs.test.ts` — new tests only
- `plans/README.md` (status row only)

**Out of scope** (do NOT touch):

- `hypher-web/sentry.shared.ts`. Its scrubbing gaps are a separate finding.
- Any golden fixture. If one changes, STOP.
- `packages/hypher-cli/package.json` (no version bump).
- Scanning in new places (captures, memory synthesis). Only the two listed.
- `findSecret`'s and `findSecretInValue`'s signatures.

## Git workflow

- Branch: `advisor/012-widen-the-secret-scan`, or the branch your operator named.
- Two commits: the shapes, then the title and body scan. Plain-sentence
  messages, each ending with a `Verified:` line as `VERIFY.md` asks.
- Do NOT push or open a pull request unless the operator instructed it.

## Steps

### Step 1: Baseline

Install. Run `npm run test:web`, `npm run test:cli`, and
`node script/sync-hypher-shared.mjs --check`.

**Verify**: all exit 0. Note the counts. If not, STOP.

### Step 2: Tests for the new shapes (they fail first)

In `hypher-web/shared/secretScan.test.ts`, add entries to `SECRETS`, each
assembled at runtime in the file's existing style:

| Key | Build it as | Shape |
|---|---|---|
| `stripe_live` | `` `sk_${"live"}_${"Ab3".repeat(8)}` `` | Stripe secret key |
| `stripe_restricted` | `` `rk_${"live"}_${"Ab3".repeat(8)}` `` | Stripe restricted key |
| `github_pat` | `` `github_${"pat"}_${"Zk4".repeat(10)}` `` | GitHub fine-grained token |
| `hct_` | `` `hct_${"a1b2c3d4".repeat(4)}` `` | Hypher capture token |
| `hya_` | `` `hya_${"a1b2c3d4".repeat(4)}` `` | Hypher OAuth access token |
| `hdc_` | `` `hdc_${"a1b2c3d4".repeat(4)}` `` | Hypher device code |
| `slack` | `` `xox${"b"}-${"1234567890"}-${"Ab3".repeat(6)}` `` | Slack token |
| `google` | `` `AIza${"Sy"}${"Ab3_".repeat(8)}x` `` | Google API key (39 characters in all) |
| `jwt` | three base64url parts joined with dots, the first starting `eyJ`: `` [`eyJ${"hbGci".repeat(3)}`, `eyJ${"zdWIi".repeat(3)}`, "Ab3_".repeat(6)].join(".") `` | JSON web token |

The existing `it.each(Object.entries(SECRETS))("finds %s", ...)` then covers
them. Add one test that the look-alikes are left alone:

```ts
  it("leaves the nearest ordinary look-alikes alone, in prose and as file names", () => {
    const ordinary = [
      "sk_live", "use sk_test_ keys in staging", "rk_live_", "github_pat_", "hct_", "hya_token", "hdc_",
      "xoxb-", "AIza", "eyJ", "eyJhbGciOiJIUzI1NiJ9", "a.b.c", "v1.2.3",
      "src/auth/jwt.verify.test.ts", "docs/stripe-keys.md", "scripts/slack_notify.sh", "hypher-web/src/lib/googleApiKey.ts",
      "skeleton_live_reload.ts", "risk_live_dashboard.tsx",
      "The token is read from HYPHER_API_KEY and never logged.",
      "Rotate the Stripe key (sk_live_…) before Friday.",
    ];
    for (const text of ordinary) expect(findSecret(text), text).toBeNull();
  });
```

**Verify**: `cd hypher-web && npx vitest run shared/secretScan.test.ts`
→ the nine new "finds" cases fail; the look-alike test and every existing
test pass.

### Step 3: The shapes

In `hypher-web/shared/secretScan.ts`, add to `SECRET_SHAPES`, after the
existing five and in this order:

```ts
  { name: "a Stripe key (sk_live_…)", pattern: /\b[sr]k_(?:live|test)_[A-Za-z0-9]{16,}/ },
  { name: "a GitHub token (github_pat_…)", pattern: /\bgithub_pat_[A-Za-z0-9_]{22,}/ },
  { name: "a Hypher token (hct_, hya_, hdc_…)", pattern: /\bh(?:ct|ya|dc)_[A-Za-z0-9_-]{16,}/ },
  { name: "a Slack token (xox…)", pattern: /\bxox[abprs]-[A-Za-z0-9-]{10,}/ },
  { name: "a Google API key (AIza…)", pattern: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  { name: "a JSON web token", pattern: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/ },
```

Then run `node script/sync-hypher-shared.mjs` to write the CLI's copy.

If a "finds" case still fails, fix the test's built string to be a valid
example of the shape; do not loosen the pattern. If a look-alike is now
matched, tighten the pattern; do not delete the look-alike.

**Verify**:
- `cd hypher-web && npx vitest run shared/secretScan.test.ts` → all pass.
- `node script/sync-hypher-shared.mjs --check` → exit 0.
- `git status --short` → `secretScan.ts`, its test, and
  `packages/hypher-cli/vendor/secretScan.mjs` only.
- `npm run test:web` → exit 0. `npm run test:cli` → exit 0.
- `npm run baton:rehearse` → exit 0, `18 passed, 0 failed`. Its `privacy`
  check plants secrets and must still see them refused.
- `npm run baton:false-alarms` → exit 0 (file names in the corpus must not
  be withheld).

Commit.

### Step 4: Scan the save's own title and body (test first)

In `hypher-web/convex/structuredHandoffs.test.ts`, add:

```ts
  it("refuses a save whose own title or body holds a secret, and stores nothing", async () => {
    const secret = `hya_${"a1b2c3d4".repeat(4)}`;
    for (const extra of [{ title: `Deploy with ${secret}` }, { body: `The token is ${secret}` }]) {
      const db = fakeDb();
      const result = await commit({ db } as any, { ...saveArgs(proposal()), ...extra } as any);
      expect(result).toMatchObject({ ok: false, status: 400, code: "invalid" });
      expect(result.error).toMatch(/looks like a Hypher token/);
      expect(result.error).not.toContain(secret);
      expect([...db.rows.keys()].some((id) => id.startsWith("handoffs-") || id.startsWith("agentEvents-"))).toBe(false);
    }
  });
```

Check `saveArgs` and the fake database's row-id convention in that file
first, and adapt the last assertion to how the file already checks that
nothing was written.

**Verify**: the test fails (the save succeeds).

Then, in `commitForUser`'s handler in `hypher-web/convex/structuredHandoffs.ts`,
directly after the proposal is parsed and before anything is read or written:

```ts
    // The title and body are stored beside the handoff and shown to later sessions too, so they get the same scan.
    const loose = findSecretInValue({ title: args.title, body: args.body });
    if (loose) {
      return { ok: false, status: 400, code: "invalid", error: `${loose.field} looks like ${loose.shape}. Remove it; Hypher never stores secrets.` };
    }
```

and import `findSecretInValue` from `../shared/secretScan`.

**Verify**:
- `cd hypher-web && npx vitest run convex/structuredHandoffs.test.ts` → all pass.
- `npm run test:web` → exit 0, with 11 more passing tests than the baseline
  (nine shapes, the look-alikes, the title and body test).
- `npm run typecheck` → exit 0.
- `git status --short hypher-web/shared/fixtures packages/hypher-cli/test/fixtures` → nothing.

Commit.

## Done criteria

- [ ] `npm run test:web`, `npm run typecheck`, `npm run test:cli` exit 0
- [ ] `node script/sync-hypher-shared.mjs --check` exits 0
- [ ] `npm run baton:rehearse` exits 0 with `18 passed, 0 failed`; `npm run baton:false-alarms` exits 0
- [ ] No file in the diff contains a complete secret-shaped string: `git diff 1222ff2..HEAD | grep -nE "sk_live_[A-Za-z0-9]{16}|github_pat_[A-Za-z0-9_]{22}|xox[abprs]-[A-Za-z0-9-]{10}"` prints nothing
- [ ] No golden fixture changed
- [ ] Only the in-scope files are modified
- [ ] Each commit ends with a `Verified:` line
- [ ] `plans/README.md` status row updated

## STOP conditions

- An existing test fails because ordinary text or an ordinary file name in
  it now matches. Report the text and the pattern; do not edit the test.
- A golden fixture changes.
- The rehearsal's `privacy` or `hand-edit` check fails.
- You are about to write a real token, or a string copied from a real one,
  into any file.

## Maintenance notes

- **Installed CLIs keep their old list** until they are updated; the server
  scans with the new one either way.
- **A refused save is the cost of a false match.** If a pilot reports an
  honest save refused, find the text, add it to the look-alike test, and
  tighten the pattern.
- **Still open:** Sentry scrubbing (`hypher-web/sentry.shared.ts`) has its
  own list and its own gaps. Captures and memory synthesis are not scanned.
- **Reviewer focus:** `REVIEW.md` items 5, 7, 12, and 16. Every test string
  is assembled at runtime.
