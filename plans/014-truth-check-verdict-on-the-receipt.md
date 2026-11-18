# Plan 014: Every resume records what the truth check found, so pilots produce a real false-alarm rate

> **Executor instructions**: Follow this plan step by step. Run every
> verification command and confirm the expected result before moving to the
> next step. If anything in the "STOP conditions" section occurs, stop and
> report — do not improvise. When done, update the status row for this plan
> in `plans/README.md` — unless a reviewer dispatched you and told you they
> maintain the index. Read `VERIFY.md` and `REVIEW.md` at the repository root first.
>
> **Drift check (run first)**: `git diff --stat 9419b4e..HEAD -- packages/hypher-cli/src/session.mjs packages/hypher-cli/src/hooks/index.mjs packages/hypher-cli/src/outbox.mjs packages/hypher-cli/src/cloud.mjs hypher-web/convex/structuredHandoffs.ts hypher-web/convex/handoffCheckpoints.ts hypher-web/convex/schema.ts hypher-web/src/app/api/cli hypher-web/src/lib/publicRoutes.ts script/baton/stub.mjs`
> If any of those changed since this plan was written, compare the
> "Current state" excerpts against the live code before proceeding; on a
> mismatch, treat it as a STOP condition.

## Status

- **Priority**: P2
- **Effort**: M
- **Risk**: LOW (additive on the server; best-effort on the builder's machine)
- **Depends on**: none
- **Category**: direction
- **Planned at**: commit `9419b4e`, 2026-11-18

## Why this matters

When a session resumes, the CLI compares the handoff with the files on disk
and reaches a verdict: the tree is identical, or edited since, or behind, and
so on. Three verdicts tell the agent to stop. A stop that was not needed is a
false alarm, and `docs/PRODUCT.md` sets a target: "repository false alarms
under five percent".

Nobody can measure that today. The verdict is computed on the builder's
machine, shown in the note, and thrown away. The only number that exists is
1 in 57 over a hand-chosen set of scenarios, and `AGENTS.md` says of it: "The
rate on real resumes is not measured." The review of November 12, 2026
(`docs/PLAN.md`, finding 11) asked for the verdict to be stored before
pilots start, so that pilots produce the number.

After this plan, each resume that reaches a verdict reports it, and the
server keeps it on that resume's receipt.

## Current state

### Where the verdict is computed (`packages/hypher-cli/src/session.mjs`)

In `resumeHere`, after the handoff is loaded:

```js
  const proposal = parsed.value;
  const verdict = truthCheck(snapshot.root, proposal.repo);
```

and the function ends, for a loaded handoff, with:

```js
  return {
    status: "ready",
    note,
    verdict,
    revision: prepared.revision,
    receiptId: prepared.receiptId,
    projectId: link.projectId,
    checkpoint: shownCheckpoint,
    snapshot,
```

`verdict` has this shape (`packages/hypher-git/index.mjs`):

```js
 * @typedef {"identical" | "committed-since" | "ahead" | "edited-since" | "rewritten" | "behind" | "diverged" | "wrong-repository"} VerdictKind
 * @typedef {object} TruthVerdict
 * @property {VerdictKind} kind
 * @property {boolean} stop Only behind, diverged, and wrong-repository stop the agent.
 * @property {number} [ahead]
 * @property {number} [behind]
 * @property {string[]} [files] Paths changed since the handoff tree.
 * @property {boolean} [filesUnavailable] The handoff tree is not on this machine.
 * @property {boolean} [commitMissing] The handoff commit is not in this clone.
 * @property {boolean} [shallow] This clone is shallow, so the commit may be beyond its history.
```

`prepared.receiptId` is the id of the receipt the server wrote for this
resume.

### The receipt (`hypher-web/convex/schema.ts`, lines 310–323)

```ts
  handoffDeliveries: defineTable({
    userId: v.string(),
    projectId: v.id("objects"),
    handoffId: v.id("handoffs"),
    revision: v.number(),
    destination: v.string(),
    result: v.union(v.literal("prepared"), v.literal("acknowledged"), v.literal("delivered"), v.literal("failed")),
    acknowledgedAt: v.optional(v.number()),
    reason: v.optional(v.string()),
    repoWarning: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index("by_user_project", ["userId", "projectId"])
    .index("by_handoff", ["handoffId"]),
```

A receipt is acknowledged by `acknowledgeForUser` in
`hypher-web/convex/structuredHandoffs.ts` (line 600 onward). It is the model
for an owner check on a receipt:

```ts
    const receipt = await ctx.db.get(args.receiptId);
    if (!receipt || receipt.userId !== args.userId || receipt.projectId !== args.projectId
      || receipt.revision !== args.revision || receipt.destination !== args.destination) {
      return { ok: false, status: 400, code: "invalid", error: "Receipt does not match this handoff." };
    }
```

The acknowledgement is sent by the agent. It cannot carry the verdict
reliably: a stop verdict is exactly when an agent may stop without
acknowledging, so the stops would be the reports that go missing.

### The model for a CLI route and its action

`hypher-web/src/app/api/cli/checkpoints/route.ts`:

```ts
export async function POST(req: NextRequest) {
  const apiKey = bearerApiKey(req);
  if (!apiKey) return reply({ ok: false, status: 401, error: "unauthorized" });
  let checkpoint: unknown;
  try {
    checkpoint = await readJsonWithLimit(req, 40_000);
  } catch (error) {
    return reply({ ok: false, status: isRequestBodyTooLarge(error) ? 413 : 400, error: "invalid body" });
  }
  return reply(await fetchAction(api.handoffCheckpoints.recordFromApiRequest, { apiKey, checkpoint }));
}
```

`hypher-web/convex/handoffCheckpoints.ts`:

```ts
const CHECKPOINT_LIMIT = { bucket: "handoff-checkpoint", requests: 240, window: "1h" };
...
export const recordFromApiRequest = action({
  args: { apiKey: v.string(), checkpoint: v.any() },
  handler: async (ctx, args): Promise<CheckpointWire> => await runAsApiKeyUser(
    ctx,
    { apiKey: args.apiKey, rateLimit: CHECKPOINT_LIMIT, touchWhen: touchOnOk },
    async (userId): Promise<CheckpointWire> => {
      const parsed = parseCheckpoint(args.checkpoint, Date.now());
      if (!parsed.ok) return { ok: false, status: 400, code: "invalid", error: parsed.error };
      ...
```

Every route under `hypher-web/src/app/api/cli/` must be listed in
`hypher-web/src/lib/publicRoutes.ts` (lines 22–26), or the session middleware
answers 404 before the route runs. `src/lib/publicRoutes.test.ts` walks the
folder and fails when one is missing (`REVIEW.md`, item 3).

### How the CLI uploads without slowing a session

`packages/hypher-cli/src/outbox.mjs` is a durable queue of checkpoints. It is
flushed in three places in `packages/hypher-cli/src/hooks/index.mjs`:

```js
// stop()
  if (cloud) {
    await uploadNow(env, snapshot, { always: true, now });
  } else if (shouldFlush(env, now)) {
    await flushOutbox(createClient({ env, timeoutMs: HOOK_TIMEOUT_MS }), { env, now }).catch(() => null);
  }

// checkpointAndUpload(), used for PreCompact and SessionEnd
  if (cloudMode(env)) await uploadNow(env, found.snapshot, { always: true, now });
  else await flushOutbox(createClient({ env, timeoutMs: HOOK_TIMEOUT_MS }), { env, now }).catch(() => null);
```

and once more, forced, at the start of `resumeHere`.

**Do not put verdicts in that outbox.** `hypher status` prints
`listOutbox(env).length` as "checkpoint(s) waiting", `hypher doctor` counts
the same list, a session start reports "Hypher unavailable" when a forced
flush fails, and many tests read every outbox item as a checkpoint
(`const events = (env) => listOutbox(env).map((entry) => entry.item.body.event)`
in `test/flightRecorder.test.mjs`). A second kind of item there would change
all of those.

The rehearsal's stub of Hypher answers 404 for a route it does not know
(`script/baton/stub.mjs`, line 652): `return send(res, 404, { error: "not found" });`

### Conventions

- CLI: plain `.mjs`, no dependencies, `node:test`, a temp `HOME` in tests.
  Files Hypher keeps are written with `writeJson(file, value, { mode: 0o600 })`
  from `src/fsutil.mjs`; state lives under `paths(env).stateDir`.
- Convex handler tests call the handler on a fake database; see
  `hypher-web/convex/structuredHandoffs.test.ts` (`fakeDb`, `commit`,
  `deliver`, `acknowledge`).
- Product rule (`docs/PRODUCT.md`, `REVIEW.md` item 5): only hashes, file
  names, repository and commit identity, and the handoff text the agent
  writes leave the machine.

## Design decisions (made in this plan)

1. **The CLI reports the verdict itself.** No agent is involved, so a stop
   verdict is reported as surely as any other.
2. **Its own small queue, flushed where checkpoints already are.** A file per
   receipt under `~/.hypher/state/verdicts/`. It is flushed after the
   existing flush at `Stop`, `PreCompact`, and `SessionEnd`, and never at
   session start, so a resume is not slowed and never reads as "unavailable"
   because of a verdict. A session that is killed reports at the next
   session's first `Stop`.
3. **Best effort.** At most 5 reports per flush, at most 50 kept (oldest
   dropped), each dropped after 5 failed tries or 7 days. A failure is
   silent. Measurement must never cost the builder anything.
4. **Counts, not names.** The report carries the verdict kind, whether it
   stopped the agent, the ahead and behind counts, how many files changed
   since, and three flags. It carries no file name and no repository name:
   the receipt already says which project.
5. **First report wins.** A receipt's verdict is written once. A second
   report for the same receipt is accepted and changes nothing.
6. **An older server** has no such route and answers 404. The CLI drops that
   report and carries on.

## Commands you will need

| Purpose | Command (from the repository root) | Expected on success |
|---|---|---|
| Install | `npm ci --ignore-scripts --no-audit --no-fund` | exit 0 |
| One web test file | `cd hypher-web && npx vitest run <path relative to hypher-web>` | all pass |
| Web tests, typecheck | `npm run test:web`, `npm run typecheck` | exit 0 |
| CLI tests | `npm run test:cli` | exit 0 |
| Rehearsal | `npm run baton:rehearse` | exit 0, `18 passed, 0 failed` |
| Harness tests | `npm run test:harness` | exit 0 |

Run each command on its own; do not chain commands.

## Scope

**In scope**:

- `hypher-web/convex/schema.ts` — one optional field on `handoffDeliveries`
- `hypher-web/shared/handoffVerdict.ts` (create) — the report's shape and parser
- `hypher-web/shared/handoffVerdict.test.ts` (create)
- `hypher-web/convex/handoffVerdicts.ts` (create) — the mutation, the action, and a count query
- `hypher-web/convex/handoffVerdicts.test.ts` (create)
- `hypher-web/src/app/api/cli/verdicts/route.ts` (create)
- `hypher-web/src/lib/publicRoutes.ts` — one line
- `packages/hypher-cli/src/verdictReports.mjs` (create)
- `packages/hypher-cli/src/session.mjs` — one call, in `resumeHere`
- `packages/hypher-cli/src/hooks/index.mjs` — the flush after the three existing flushes
- `packages/hypher-cli/test/verdictReports.test.mjs` (create)
- `packages/hypher-cli/WHAT-LEAVES.md`, **only if it exists** (plan 015): a section for `/api/cli/verdicts` with its fields. That plan's test fails until the page lists the new route
- `plans/README.md` (status row only)

**Out of scope** (do NOT touch):

- `packages/hypher-cli/src/outbox.mjs`, `src/commands/status.mjs`,
  `src/commands/doctor.mjs`. The verdict queue is separate from the outbox.
- `hypher-web/shared/structuredHandoff.ts` and anything else copied into the
  CLI. `shared/handoffVerdict.ts` is new and is **not** added to
  `script/sync-hypher-shared.mjs`: the CLI builds the report in its own
  module, and the server validates it.
- `acknowledgeForUser` and the MCP tools. No tool gains an argument.
- `script/baton/stub.mjs` and `script/baton/checks.mjs`. The stub's 404 is
  the "older server" case, and the rehearsal must pass unchanged.
- A screen that shows the numbers. `docs/PRODUCT.md` refuses new Pulse panels.
- `packages/hypher-cli/package.json` (no version bump).

## Git workflow

- Branch: `advisor/014-truth-check-verdict-on-the-receipt`, or the branch your operator named.
- Two commits: the server, then the CLI. Plain-sentence messages, each
  ending with a `Verified:` line.
- Do NOT push or open a pull request unless the operator instructed it.

## Steps

### Step 1: Baseline

Install. Run `npm run test:web`, `npm run typecheck`, `npm run test:cli`,
`npm run baton:rehearse`.

**Verify**: all exit 0. Note the counts. If not, STOP.

### Step 2: The report's shape (server side, test first)

Create `hypher-web/shared/handoffVerdict.test.ts`, then
`hypher-web/shared/handoffVerdict.ts`:

```ts
/**
 * What the CLI reports about one resume: what its truth check found. Counts and flags only.
 * No file name, no repository name, no text an agent wrote.
 */
export const VERDICT_KINDS = ["identical", "committed-since", "ahead", "edited-since", "rewritten", "behind", "diverged", "wrong-repository"] as const;
export type VerdictKind = (typeof VERDICT_KINDS)[number];

export type VerdictReport = {
  kind: VerdictKind;
  stop: boolean;
  ahead?: number;
  behind?: number;
  filesChanged?: number;
  filesUnavailable?: boolean;
  commitMissing?: boolean;
  shallow?: boolean;
};

export function parseVerdictReport(value: unknown): { ok: true; value: VerdictReport } | { ok: false; error: string } { ... }
```

`parseVerdictReport` must:

- require an object with `kind` in `VERDICT_KINDS` and a boolean `stop`;
- accept `ahead`, `behind`, `filesChanged` only as whole numbers from 0 to
  1,000,000, and the three flags only as booleans;
- **refuse any other key**, by name (`"files is not allowed"`), so a client
  that sends file names is told, not silently trimmed;
- return a value holding only the keys that were present.

Tests to write: each of the eight kinds is accepted; an unknown kind, a
missing `stop`, a negative or fractional count, and a string flag are each
refused; an extra key (`files`, `repository`, `note`) is refused and the
error names it; the returned value has no key that was not sent.

**Verify**: the tests fail at import, then pass once the file exists.

### Step 3: Store it (test first)

In `hypher-web/convex/schema.ts`, add to `handoffDeliveries`, after
`repoWarning`:

```ts
    /** What the destination's truth check found, reported by the CLI. Counts and flags; never file names. Written once. */
    verdict: v.optional(v.object({
      kind: v.string(),
      stop: v.boolean(),
      ahead: v.optional(v.number()),
      behind: v.optional(v.number()),
      filesChanged: v.optional(v.number()),
      filesUnavailable: v.optional(v.boolean()),
      commitMissing: v.optional(v.boolean()),
      shallow: v.optional(v.boolean()),
      reportedAt: v.number(),
    })),
```

`kind` is `v.string()` on purpose: the M2 design (section I) records why op
types are not closed Convex literals, and the same holds here. The parser,
not the schema, says which kinds are known.

Create `hypher-web/convex/handoffVerdicts.ts` with:

- `recordForUser`, an `internalMutation` taking
  `{ userId, receiptId, report, now }`. It loads the receipt, answers
  `{ ok: false, status: 404, code: "not-found" }` when it is missing or
  belongs to another user (the same answer for both, so nothing is learned
  about another user's receipts), answers
  `{ ok: true, status: 200, code: "already-recorded" }` when the receipt
  already has a verdict, and otherwise patches
  `verdict: { ...report, reportedAt: now }` and answers
  `{ ok: true, status: 200, code: "recorded" }`.
- `recordFromApiRequest`, an `action` taking `{ apiKey, receiptId, report }`,
  built exactly as `handoffCheckpoints.recordFromApiRequest` is: through
  `runAsApiKeyUser` with its own limit
  `{ bucket: "handoff-verdict", requests: 240, window: "1h" }` and
  `touchWhen: touchOnOk`. It parses `report` with `parseVerdictReport` and
  answers `{ ok: false, status: 400, code: "invalid", error }` on a bad one.
- `countsForUser`, an `internalQuery` taking `{ userId, limit? }`. It reads
  that user's newest receipts (at most `limit`, default 500, never more than
  2,000) and returns
  `{ resumes, reported, stops, byKind: Record<string, number> }`. This is
  how the owner reads the rate, from the Convex dashboard. It is internal:
  no client can call it.

For the receipt id, follow what `acknowledgeFromApiRequest` and
`acknowledgeForAuthenticatedUser` in `convex/structuredHandoffs.ts` already
do to turn the string a client sends into a receipt the mutation can load,
and do the same. If a string that is not a receipt id makes the mutation
throw, catch that in the action and answer the same 404.

Tests in `hypher-web/convex/handoffVerdicts.test.ts`, on a fake database in
the style of `convex/structuredHandoffs.test.ts`:

- a report for the user's own receipt is stored with `reportedAt`;
- a second report for the same receipt changes nothing and answers `already-recorded`;
- a report for another user's receipt, and for an id that does not exist,
  both answer 404 with the same body, and nothing is written;
- `countsForUser` counts resumes, reports, stops, and kinds, and counts only
  that user's receipts.

**Verify**: `cd hypher-web && npx vitest run convex/handoffVerdicts.test.ts shared/handoffVerdict.test.ts` → all pass.

### Step 4: The route

Create `hypher-web/src/app/api/cli/verdicts/route.ts`, modelled line for
line on `src/app/api/cli/checkpoints/route.ts`, with `POST` only. The body
is `{ receiptId: string, verdict: object }`, read with
`readJsonWithLimit(req, 4_000)`. A body without a string `receiptId` answers
`{ ok: false, status: 400, error: "invalid body" }`.

Add `"/api/cli/verdicts",` to `hypher-web/src/lib/publicRoutes.ts`, after
`"/api/cli/checkpoints",`.

**Verify**:
- `cd hypher-web && npx vitest run src/lib/publicRoutes.test.ts` → pass. (Run
  it once before adding the line to see it fail: that test is the check.)
- `npm run test:web` → exit 0. `npm run typecheck` → exit 0.

Commit (the server).

### Step 5: The CLI's queue (test first)

Create `packages/hypher-cli/test/verdictReports.test.mjs`, then
`packages/hypher-cli/src/verdictReports.mjs`, exporting:

```js
/** The report for one verdict: counts and flags, never a file name. */
export function verdictReport(verdict) { ... }

/** Keep a report until it can be sent. Never throws. */
export function queueVerdict(env, { receiptId, verdict, now = Date.now() }) { ... }

/** Send what is waiting, a few at a time. Never throws, and returns nothing a caller must act on. */
export async function flushVerdicts(client, { env, now = Date.now(), limit = 5 } = {}) { ... }
```

Rules:

- `verdictReport` returns `{ kind, stop }` plus `ahead` and `behind` when
  they are numbers, `filesChanged: verdict.files.length` when `files` is an
  array, and each of `filesUnavailable`, `commitMissing`, `shallow` only
  when it is `true`. Nothing else. `null` for a verdict without a `kind`.
- `queueVerdict` does nothing without a string `receiptId` or a report. It
  writes `<stateDir>/verdicts/<sha256(receiptId) first 20 hex>.json` holding
  `{ receiptId, report, queuedAt, attempts: 0 }`, mode `0o600`. If more than
  50 files are there, it removes the oldest.
- `flushVerdicts` sends up to `limit` files, oldest first, with
  `client.send("POST", "/api/cli/verdicts", { body: { receiptId, verdict: report } })`.
  It removes a file when the answer is `ok`, or is any 4xx other than 401
  and 429 (a 404 is an older server, or a receipt that is gone). On any
  other answer or a thrown error it stops, adds one to `attempts`, and
  removes the file once `attempts` reaches 5 or it is older than 7 days.
- Every function catches everything. A full disk or an unreadable file must
  not reach the caller.

Tests (temp `HOME`, and a small local HTTP server as
`test/flightRecorder.test.mjs`'s `fakeHypher` does; copy the few lines you
need, do not import from another test file):

- `verdictReport` turns `files: ["a", "b"]` into `filesChanged: 2` and the
  result has no `files` key; a canary file name appears nowhere in the
  report or in the queued file;
- a queued report is sent to `/api/cli/verdicts` with the expected body, and
  the file is gone afterwards;
- a 404 removes the file; a 500 keeps it and counts an attempt; the fifth
  failure removes it;
- with the server down, `flushVerdicts` resolves without throwing;
- more than 50 queued keeps the newest 50;
- at most `limit` are sent in one flush.

**Verify**: `node --test packages/hypher-cli/test/verdictReports.test.mjs` → all pass.

### Step 6: Wire it in

1. `packages/hypher-cli/src/session.mjs`, in `resumeHere`, directly before
   the final `return { status: "ready", ...` :

   ```js
  // What the truth check found goes to Hypher later, as counts, so the false-alarm rate can be measured.
  // Queued here and sent when a turn ends: a resume is never slowed or failed by it.
  queueVerdict(env, { receiptId: prepared.receiptId, verdict, now });
   ```

   Confirm that `now` and `env` are the names in scope there; use the ones
   that are.

2. `packages/hypher-cli/src/hooks/index.mjs`: after each of the three
   existing flushes shown under "Current state" (in `stop`, and both branches
   of `checkpointAndUpload`), add a best-effort
   `await flushVerdicts(createClient({ env, timeoutMs: HOOK_TIMEOUT_MS }), { env, now });`.
   In `stop`, do it whether or not `shouldFlush` was true. Do not add a
   flush to `sessionStart` or to `postToolUse`.

Add one end-to-end test to `verdictReports.test.mjs`: a session start that
loads a handoff leaves exactly one file under `state/verdicts/` and sends no
request to `/api/cli/verdicts`; the `Stop` hook that follows sends one, and
the file is gone.

**Verify**:
- `npm run test:cli` → exit 0; no existing test edited.
- `npm run baton:rehearse` → exit 0, `18 passed, 0 failed`. The stub answers
  404 to the new route, which is the older-server case.
- `npm run test:harness` → exit 0.
- `git status --short` → only in-scope files.

Commit (the CLI).

## Operator step (the owner, after merge, deploy, and a CLI release)

To read the numbers, in the Convex dashboard run the internal function
`handoffVerdicts:countsForUser` with a `userId`. `stops ÷ reported` is the
share of resumes that told the agent to stop. A stop is only a false alarm
if the builder says the work was in fact there; ask pilots about each stop.

## Test plan

- Server: the parser (kinds, counts, flags, refused extra keys); the
  mutation (own receipt, repeat, another user's, missing); the counts query;
  the public-route test.
- CLI: the report has counts and no names; queue, send, 404, 500 and retry
  limit, server down, the cap of 50, the per-flush limit; one end-to-end
  test through the real hooks.
- Unchanged and passing: `npm run baton:rehearse`, `npm run test:harness`.

## Done criteria

- [ ] `npm run test:web`, `npm run typecheck`, `npm run test:cli` exit 0
- [ ] `npm run baton:rehearse` exits 0 with `18 passed, 0 failed`
- [ ] `grep -rn "files" packages/hypher-cli/src/verdictReports.mjs` shows `files` used only to count
- [ ] `git diff 9419b4e..HEAD --stat -- packages/hypher-cli/src/outbox.mjs packages/hypher-cli/src/commands packages/hypher-cli/vendor hypher-web/shared/structuredHandoff.ts script` prints nothing
- [ ] No existing test file is modified
- [ ] Only the in-scope files are modified; each commit ends with a `Verified:` line
- [ ] `plans/README.md` status row updated

## STOP conditions

- An existing CLI test or a rehearsal check fails after Step 6. Something
  reads `state/` more broadly than this plan assumed; report which.
- The schema change is refused by an existing test that pins the
  `handoffDeliveries` shape.
- Loading a receipt from the string the client sends cannot be done the way
  `acknowledge` does it.
- Reporting seems to need a file name, a repository name, or a new MCP tool
  argument.

## Maintenance notes

- **What the number is.** It is the share of resumes that stopped the agent,
  from CLIs new enough to report. Whether a stop was a false alarm still
  needs the builder's word. Do not publish it as a false-alarm rate.
- **A killed session reports late**, at the next session's first `Stop`. A
  machine that never runs another session never reports.
- **Agents that reach Hypher without the CLI** (the MCP server alone) run no
  truth check and report nothing.
- **Needs a release.** Installed CLIs do not report until they are updated.
- **Reviewer focus:** `REVIEW.md` items 1, 3, 5, 14, and 16. The report
  holds no names; the route is in the public list; a receipt's owner is
  checked; the schema change is one optional field.
