# Plan 011: A new project's first save starts it on the decision ledger, once the owner turns that on

> **Executor instructions**: Follow this plan step by step. Run every
> verification command and confirm the expected result before moving to the
> next step. If anything in the "STOP conditions" section occurs, stop and
> report — do not improvise. When done, update the status row for this plan
> in `plans/README.md` — unless a reviewer dispatched you and told you they
> maintain the index.
>
> **Drift check (run first)**: `git diff --stat 0164f33..HEAD -- hypher-web/convex/structuredHandoffs.ts hypher-web/convex/ledger.ts hypher-web/convex/lib/ledgerEngine.ts hypher-web/shared/ledgerStore.ts hypher-web/shared/ledgerWorld.ts hypher-web/convex/ledgerOn.test.ts hypher-web/convex/ledgerModeParity.test.ts`
> If any of those changed since this plan was written, compare the
> "Current state" excerpts against the live code before proceeding; on a
> mismatch, treat it as a STOP condition.

## Status

- **Priority**: P1
- **Effort**: M
- **Risk**: MED (it changes how a save is stored; it ships switched off)
- **Depends on**: none
- **Category**: direction
- **Planned at**: commit `0164f33`, 2026-11-14

## Why this matters

Hypher has two ways to store a project's handoff. The older one keeps a
single snapshot that every agent rewrites whole. It holds at most eight
decisions, a ninth is refused, and a constraint an agent leaves out
disappears with no warning. The newer one, the decision ledger, keeps every
decision and constraint with a permanent number, merges changes from two
agents, and marks real disagreements as disputed. The ledger is built,
deployed, and recorded working (M2, November 1, 2026).

It is used by exactly one project. A project has a `mode` (`off`, `shadow`,
or `on`), a project with no ledger row is `off`, and only an internal
function the owner runs by hand can change it. So a pilot who installs
Hypher today gets the older store and would hit the eight-decision cap and
the silent constraint loss the ledger was built to remove.

The owner decided on November 12, 2026 that the ledger is on by default for
new projects before any pilot (`docs/PLAN.md`, "Review of November 12,
2026", decision 4). This plan builds that, behind one switch the owner
flips, so the code can merge without changing anything until they do.

## Current state

All paths are under `hypher-web/`.

### The mode, and where a save branches on it

`shared/ledgerStore.ts`, lines 25–31:

```ts
export function parseLedgerMode(value: unknown): LedgerMode {
  return typeof value === "string" && (LEDGER_MODES as readonly string[]).includes(value) ? (value as LedgerMode) : "off";
}

export function ledgerModeOf(row: { mode?: unknown } | null | undefined): LedgerMode {
  return parseLedgerMode(row?.mode);
}
```

`convex/structuredHandoffs.ts`, inside `commitForUser`'s handler. Earlier in
the handler (line 369 onward):

```ts
    const found = await loadHead(ctx, args.userId, args.projectId);
    if (found.kind === "unreadable") {
      return unreadableHead(found, "Nothing was saved, so nothing is written over it. The builder needs to look at this project's stored handoff.");
    }
    const loaded = found.kind === "head" ? found : null;
```

`loaded` is `null` exactly when the project has no saved handoff yet. Then,
after the idempotency check (about line 402):

```ts
    // The project's mode decides how the rest of the save goes. `on`: the ledger takes it (below).
    // `off` and `shadow`: as it always was, and the row read here is handed to the follow-up scheduler.
    const ledger = await readLedgerRow(ctx, args.userId, args.projectId);
    if (ledger?.row && ledgerModeOf(ledger.row) === "on") {
      return await commitThroughLedger(ctx, {
        args, project, proposal: parsed.value, ledger: ledger.row, loaded,
        expectedBaseRevision, fingerprint,
        idempotencyKey, existingKeyRevision: typeof existing?.revision === "number" ? existing.revision : null,
      });
    }
```

`readLedgerRow` (same file, lines 166–177) returns `{ row }`, where `row` is
the ledger row or `null`, or `undefined` if the row could not be read at all:

```ts
async function readLedgerRow(ctx, userId, projectId): Promise<{ row: Awaited<ReturnType<typeof loadLedgerRow>> } | undefined> {
  try {
    return { row: await loadLedgerRow(ctx, userId, projectId) };
  } catch (error) {
    console.error("The ledger row could not be read; the call goes on without the ledger.", ...);
    return undefined;
  }
}
```

### How a ledger row is created today

`convex/ledger.ts`, `setMode` (an `internalMutation`, lines 53–82):

```ts
    if (ledger) {
      await ctx.db.patch(ledger._id, { mode: args.mode, updatedAt: now });
    } else {
      await ctx.db.insert("projectLedger", {
        userId: args.userId,
        projectId: args.projectId,
        mode: args.mode,
        revision: 0,
        opSeq: 0,
        counters: { d: 1, c: 1, t: 1, b: 1 },
        foldVersion: LEDGER_FOLD_VERSION,
        updatedAt: now,
      });
    }
```

Switching to `on` is refused unless the ledger is level with the saved
handoffs and its shadow checks are clean (`reasonsNotToSwitchOn` in
`convex/lib/ledgerEngine.ts`, line 1248). For a project with no saved
handoff, both sides are at revision 0 and no check is required, so `on` is
allowed. The M2 design records this rule (slice 4b, decision 6).

### What "mode on" does (from the M2 design, slice 4b)

> Saves for this project now go through the ledger: a v1 save is diffed
> against the saved row it was based on, merged onto the ledger in the same
> transaction, and stored as the window of the writer's branch.

A resume in mode `on` answers with a `ledgerNote` field, and that field is
how an installed CLI (0.2.0 and later) learns the project uses the ledger.
Older CLIs and other MCP clients keep working: they are served a window of
at most eight decisions that the old parser accepts.

### Tests

- `shared/ledgerWorld.ts` builds a test world on an in-memory Convex. Its
  `world()` returns helpers including:

  ```ts
    save(next: HandoffProposalV1, options: SaveOptions = {})   // a v1 save through the real commitForUser
    resume(options = {})                                        // a resume through the real deliverForUser
    setMode: (value: "off" | "shadow" | "on") => ...
    status: () => ...
    ledgerRow: () => fake.rows("projectLedger")[0],
    handoffs: () => ...
  ```

  and `proposal(overrides)` builds a valid handoff.
- `convex/ledgerOn.test.ts` is the exemplar for mode-`on` behaviour. Its
  setup:

  ```ts
  /** A project that saved once in shadow, was caught up and clean, and was then switched to `on`. */
  async function onProject(first = proposal({ constraints: ["No new payment provider"] })) {
    const w = await world();
    await w.setMode("shadow");
    expect(await w.save(first, { source: "codex", base: 0, key: "k-1" })).toMatchObject({ ok: true, revision: 1 });
    await w.drain();
    ...
  ```

  Every project in that file reaches `on` after a first save in `shadow`.
  **No existing test starts a project in `on` with no saved handoff.** That
  is the path this plan adds, and Step 2 finds out whether it works.
- `convex/ledgerModeParity.test.ts` runs 26 v1 calls "in a project with no
  ledger row and in one set to `shadow`" and compares every answer and every
  stored row with `shared/fixtures/v1-modes.golden.json`. It encodes the rule
  that a project with no ledger row behaves exactly as before the ledger
  existed. **It must pass unedited**, and the fixture must not change.

### Conventions

- Convex functions read deployment settings from `process.env` (for example
  `convex/beta.ts:48`: `return process.env.BETA_INVITE_GATE_ENABLED === "true";`).
- Comments give the reason in a plain sentence. Test names are full sentences.
- Product vocabulary: "decision ledger", "mode", "window", "workstream".

## Design decisions (made in this plan)

1. **The switch is a deployment setting, off unless set.** A Convex
   environment variable, `HYPHER_NEW_PROJECT_LEDGER_MODE`. Only the exact
   value `on` turns the behaviour on. Unset, or any other value, every
   project starts as it always did. So merging this plan changes nothing,
   the parity test and its fixture are untouched, and the owner can turn the
   default on, or back off, from the Convex dashboard without a deploy.
2. **"New project" means no saved handoff and no ledger row.** The decision
   is made at the project's first save, in the one place every save passes.
   A project that already has a saved handoff is never switched by this: its
   history would first have to be folded and compared (shadow, then
   `setMode`), which stays the owner's manual step.
3. **An explicit row always wins.** A project the owner set to `off` or
   `shadow` has a row, so it is left exactly as set.
4. **Creating the row uses the same shape as `setMode`.** One small exported
   helper builds the row, and `setMode` uses it too, so the two cannot drift.

## Commands you will need

| Purpose | Command (from the repository root) | Expected on success |
|---|---|---|
| Install | `npm ci --ignore-scripts --no-audit --no-fund` | exit 0 |
| One test file | `cd hypher-web && npx vitest run <path relative to hypher-web>` | all pass |
| All web tests | `npm run test:web` | exit 0; 1517 tests in 114 files at planning time |
| Typecheck | `npm run typecheck:web` | exit 0 |
| Vendored copies | `node script/sync-hypher-shared.mjs --check` | exit 0 |
| Rehearsal | `npm run baton:rehearse` | exit 0, `18 passed, 0 failed` |

Run each command on its own; do not chain commands with `&&` or `;`.

## Scope

**In scope**:

- `hypher-web/convex/lib/ledgerDefaults.ts` (create)
- `hypher-web/convex/structuredHandoffs.ts` — only the block shown under
  "Current state" in `commitForUser`
- `hypher-web/convex/ledger.ts` — only `setMode`'s insert, to use the helper
- `hypher-web/convex/ledgerDefaultOn.test.ts` (create)
- `plans/README.md` (status row only)

**Out of scope** (do NOT touch):

- `hypher-web/shared/**`. Everything there is copied into the published CLI
  or pinned by fixtures. In particular `ledgerStore.ts`: a missing row must
  keep reading as `off`.
- `shared/fixtures/v1-modes.golden.json` and `convex/ledgerModeParity.test.ts`.
- `convex/lib/ledgerEngine.ts`, including `reasonsNotToSwitchOn`,
  `planV1Commit`, and `commitThroughLedger`'s internals. If the first save
  in mode `on` does not work as it is, that is a STOP, not something to
  patch here.
- `convex/ledgerApi.ts` (`record_ops`, `read_ledger`). A first `record_ops`
  call on a project with no row keeps its current answer.
- `deliverForUser` (resume). A project with no handoff has nothing to resume.
- `convex/schema.ts`. No schema change is needed.
- `packages/**`. No CLI change is needed.
- Setting the environment variable anywhere. That is the owner's step.

## Git workflow

- Branch: `advisor/011-new-projects-start-on-the-ledger`, or the branch your operator named.
- One commit. Plain-sentence message, for example:
  `A new project's first save starts it on the ledger when the deployment says so`
- Do NOT push or open a pull request unless the operator instructed it.

## Steps

### Step 1: Baseline

Install, then run `npm run test:web` and `npm run typecheck:web`.

**Verify**: both exit 0. Note the test count. If not green, STOP.

### Step 2: Find out whether a first save in mode `on` works today

This is the plan's one real unknown, so it comes before any code. Create
`hypher-web/convex/ledgerDefaultOn.test.ts` with only this test for now:

```ts
/**
 * A new project's first save starts it on the decision ledger when the deployment says new projects do
 * (HYPHER_NEW_PROJECT_LEDGER_MODE=on). Through the real handlers on the in-memory Convex.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { proposal, world } from "../shared/ledgerWorld";

let saved: string | undefined;
beforeEach(() => {
  saved = process.env.HYPHER_NEW_PROJECT_LEDGER_MODE;
  delete process.env.HYPHER_NEW_PROJECT_LEDGER_MODE;
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  if (saved === undefined) delete process.env.HYPHER_NEW_PROJECT_LEDGER_MODE;
  else process.env.HYPHER_NEW_PROJECT_LEDGER_MODE = saved;
  vi.restoreAllMocks();
});

describe("a project set to on before its first save (what the default relies on)", () => {
  it("takes its first save through the ledger and serves it back with a ledger note", async () => {
    const w = await world();
    expect(await w.setMode("on")).toMatchObject({ ok: true, mode: "on" });
    const first = await w.save(proposal({ constraints: ["No new payment provider"] }), { source: "codex", base: 0, key: "k-1" });
    expect(first).toMatchObject({ ok: true, revision: 1 });
    const resumed = await w.resume({ destination: "claude-code" });
    expect(resumed).toMatchObject({ ok: true, revision: 1 });
    expect(typeof resumed.ledgerNote).toBe("string");
    expect(resumed.ledgerNote).toContain("No new payment provider");
    expect((await w.status()).mode).toBe("on");
  });
});
```

**Verify**: `cd hypher-web && npx vitest run convex/ledgerDefaultOn.test.ts`.

- If it **passes**: the existing mode-`on` path accepts a first save.
  Continue. (The advisor ran this check, and the assumptions the Step 3 tests
  rest on, in a disposable worktree at commit `0164f33`: all held. Run it
  anyway; the code may have moved.)
- If it **fails**: STOP and report the full failure. The ledger cannot yet
  take a project's first save, and making it do so is a change inside the
  ledger engine that this plan does not cover.

Field names such as `resumed.ledgerNote` and `status().mode` follow
`convex/structuredHandoffs.ts` and `convex/ledger.ts`. If a name differs,
correct the test to the real name and say so in your report; that is not a
failure of the path.

### Step 3: The tests for the default

Add a second `describe` to the same file:

```ts
describe("new projects start on the ledger when the deployment says so", () => {
  const first = () => proposal({ constraints: ["No new payment provider"] });

  it("does nothing while the setting is unset: the first save is stored as it always was", async () => {
    const w = await world();
    expect(await w.save(first(), { source: "codex", base: 0, key: "k-1" })).toMatchObject({ ok: true, revision: 1 });
    expect(w.ledgerRow()).toBeUndefined();
    expect((await w.status()).mode).toBe("off");
  });

  it("does nothing for any value other than on", async () => {
    for (const value of ["off", "shadow", "ON", "true", "1", ""]) {
      process.env.HYPHER_NEW_PROJECT_LEDGER_MODE = value;
      const w = await world();
      expect(await w.save(first(), { source: "codex", base: 0, key: "k-1" })).toMatchObject({ ok: true, revision: 1 });
      expect(w.ledgerRow(), `value ${JSON.stringify(value)}`).toBeUndefined();
    }
  });

  it("starts a project with no saved handoff on the ledger at its first save", async () => {
    process.env.HYPHER_NEW_PROJECT_LEDGER_MODE = "on";
    const w = await world();
    expect(await w.save(first(), { source: "codex", base: 0, key: "k-1" })).toMatchObject({ ok: true, revision: 1 });
    expect((await w.status()).mode).toBe("on");
    const resumed = await w.resume({ destination: "claude-code" });
    expect(resumed).toMatchObject({ ok: true, revision: 1 });
    expect(resumed.ledgerNote).toContain("No new payment provider");
  });

  it("keeps a constraint that a later save leaves out, which is what the ledger is for", async () => {
    process.env.HYPHER_NEW_PROJECT_LEDGER_MODE = "on";
    const w = await world();
    await w.save(first(), { source: "codex", base: 0, key: "k-1" });
    const second = await w.save(proposal({ constraints: [], nextAction: "Ship it" }), { source: "codex", base: 1, key: "k-2" });
    expect(second).toMatchObject({ ok: true, revision: 2 });
    const resumed = await w.resume({ destination: "claude-code" });
    expect(resumed.ledgerNote).toContain("No new payment provider");
  });

  it("leaves a project that already has a saved handoff exactly as it was", async () => {
    const w = await world();
    await w.save(first(), { source: "codex", base: 0, key: "k-1" });
    process.env.HYPHER_NEW_PROJECT_LEDGER_MODE = "on";
    expect(await w.save(proposal({ nextAction: "Ship it" }), { source: "codex", base: 1, key: "k-2" })).toMatchObject({ ok: true, revision: 2 });
    expect(w.ledgerRow()).toBeUndefined();
    expect((await w.status()).mode).toBe("off");
  });

  it("leaves a project the owner set to off or shadow as the owner set it", async () => {
    process.env.HYPHER_NEW_PROJECT_LEDGER_MODE = "on";
    for (const mode of ["off", "shadow"] as const) {
      const w = await world();
      await w.setMode(mode);
      expect(await w.save(first(), { source: "codex", base: 0, key: "k-1" })).toMatchObject({ ok: true, revision: 1 });
      expect((await w.status()).mode).toBe(mode);
    }
  });

  it("a retry of the first save returns the same revision and creates no second row", async () => {
    process.env.HYPHER_NEW_PROJECT_LEDGER_MODE = "on";
    const w = await world();
    const args = [first(), { source: "codex", base: 0, key: "k-1" }] as const;
    expect(await w.save(...args)).toMatchObject({ ok: true, revision: 1 });
    expect(await w.save(...args)).toMatchObject({ ok: true, revision: 1 });
    expect(w.fake.rows("projectLedger").length).toBe(1);
  });
});
```

**Verify**: `cd hypher-web && npx vitest run convex/ledgerDefaultOn.test.ts`
→ the three tests that set the variable to `on` and expect mode `on` fail
(the project stays `off`); the others pass.

### Step 4: The code

1. Create `hypher-web/convex/lib/ledgerDefaults.ts`:

   ```ts
   import type { Id } from "../_generated/dataModel";
   import { LEDGER_FOLD_VERSION } from "../../shared/ledgerFold";
   import type { LedgerMode } from "../../shared/ledgerStore";

   /**
    * Whether a project's first save starts it on the decision ledger. The owner turns this on for the
    * whole deployment with the Convex environment variable HYPHER_NEW_PROJECT_LEDGER_MODE=on, and off
    * again by clearing it. Unset, or any other value, every project starts as it always did: no row, mode off.
    */
   export function newProjectsStartOnLedger(): boolean {
     return process.env.HYPHER_NEW_PROJECT_LEDGER_MODE === "on";
   }

   /** A project's ledger row before anything has been folded into it. */
   export function emptyLedgerRow(input: { userId: string; projectId: Id<"objects">; mode: LedgerMode; now: number }) {
     return {
       userId: input.userId,
       projectId: input.projectId,
       mode: input.mode,
       revision: 0,
       opSeq: 0,
       counters: { d: 1, c: 1, t: 1, b: 1 },
       foldVersion: LEDGER_FOLD_VERSION,
       updatedAt: input.now,
     };
   }
   ```

   Check the import paths and the `LedgerMode` export against the real files
   (`grep -n "export type LedgerMode\|export const LEDGER_FOLD_VERSION" hypher-web/shared/*.ts`)
   and adjust the import lines to match.

2. In `hypher-web/convex/ledger.ts`, `setMode`: replace the object literal
   passed to `ctx.db.insert("projectLedger", {...})` with
   `emptyLedgerRow({ userId: args.userId, projectId: args.projectId, mode: args.mode, now })`
   and import `emptyLedgerRow` from `./lib/ledgerDefaults`. Change nothing
   else in `setMode`.

3. In `hypher-web/convex/structuredHandoffs.ts`, in `commitForUser`, change
   the block shown under "Current state" to:

   ```ts
    // The project's mode decides how the rest of the save goes. `on`: the ledger takes it (below).
    // `off` and `shadow`: as it always was, and the row read here is handed to the follow-up scheduler.
    let ledger = await readLedgerRow(ctx, args.userId, args.projectId);
    // A project's first save, with no ledger row: it starts on the ledger when this deployment says new
    // projects do. A project that already has a saved handoff is never switched here; its history would
    // have to be folded and compared first, which is the owner's step (shadow, then setMode).
    if (ledger && !ledger.row && !loaded && newProjectsStartOnLedger()) {
      await ctx.db.insert("projectLedger", emptyLedgerRow({ userId: args.userId, projectId: args.projectId, mode: "on", now: args.now }));
      ledger = await readLedgerRow(ctx, args.userId, args.projectId);
    }
    if (ledger?.row && ledgerModeOf(ledger.row) === "on") {
   ```

   and import `emptyLedgerRow` and `newProjectsStartOnLedger` from
   `./lib/ledgerDefaults`. Change nothing else.

   Note the `ledger &&` at the start of the condition: when the row could not
   be read at all (`ledger` is `undefined`), nothing is created and the save
   goes on as before.

**Verify**:
- `cd hypher-web && npx vitest run convex/ledgerDefaultOn.test.ts` → all pass (8).
- `cd hypher-web && npx vitest run convex/ledgerModeParity.test.ts convex/ledgerOn.test.ts convex/ledger.test.ts convex/ledgerCheckpoint.test.ts`
  → all pass, and `git status --short hypher-web/shared` prints nothing (the
  golden fixture was not rewritten).
- `npm run test:web` → exit 0, with 8 more passing tests than the Step 1 count.
- `npm run typecheck:web` → exit 0.
- `node script/sync-hypher-shared.mjs --check` → exit 0.
- `npm run baton:rehearse` → exit 0, `18 passed, 0 failed`.

Commit.

## Operator step (the owner, after merge and deploy)

Merging this changes nothing. To turn the default on:

1. In the Convex dashboard for the production deployment, under Settings →
   Environment Variables, add `HYPHER_NEW_PROJECT_LEDGER_MODE` with the value
   `on`. It takes effect at once, with no deploy.
2. Check it with a brand-new project: link a repository that has never been
   saved, save once, resume, and look for `Ledger: on for this project.` in
   the note (`hypher resume`).
3. To turn it off again, delete the variable. Projects that already started
   on the ledger stay on it; only later new projects are affected.

Existing projects are not changed by this. `litterthanlit/hypher-demo` is
already `on`. Any other project with saved handoffs stays `off` until it is
moved by hand (shadow, a clean comparison, then `setMode`).

## Test plan

New file `convex/ledgerDefaultOn.test.ts`, eight tests:

- a project set to `on` before any save takes its first save (the path the
  default relies on);
- unset, and any value other than `on`, change nothing;
- with `on`, a first save starts the project on the ledger and a resume
  carries a ledger note;
- a constraint left out of a later save is kept;
- a project with a saved handoff is not switched;
- a project explicitly set to `off` or `shadow` is left as set;
- a retried first save creates no second row.

No existing test is edited, and the parity fixture is untouched.

## Done criteria

- [ ] `npm run test:web` exits 0 with 8 more passing tests than the baseline
- [ ] `npm run typecheck:web` exits 0
- [ ] `git diff 0164f33..HEAD --stat -- hypher-web/shared packages hypher-web/convex/schema.ts hypher-web/convex/lib/ledgerEngine.ts hypher-web/convex/ledgerApi.ts` prints nothing
- [ ] `git diff 0164f33..HEAD -- hypher-web/convex/ledgerModeParity.test.ts hypher-web/convex/ledgerOn.test.ts` prints nothing
- [ ] `grep -rn "HYPHER_NEW_PROJECT_LEDGER_MODE" hypher-web/convex hypher-web/src --include=*.ts | grep -v "test.ts"` → matches only in `convex/lib/ledgerDefaults.ts`
- [ ] `npm run baton:rehearse` exits 0 with `18 passed, 0 failed`
- [ ] Only the in-scope files are modified
- [ ] `plans/README.md` status row updated

## STOP conditions

- Step 2's test fails: a project in mode `on` cannot take its first save.
- `convex/ledgerModeParity.test.ts` fails, or anything under
  `hypher-web/shared/fixtures/` shows as modified.
- An existing ledger test fails after `setMode` starts using
  `emptyLedgerRow` (the row shape differs from what a test expects).
- The retry test fails because the second identical save creates a second
  row or a second revision. The idempotency check runs before the block this
  plan edits, so that would mean the order in the handler is not what this
  plan shows.
- Making a test pass seems to need a change under `hypher-web/shared/` or in
  `convex/lib/ledgerEngine.ts`.

## Maintenance notes

- **This is a rollout switch, not a migration.** It never touches a project
  with history. If the owner later wants every existing project on the
  ledger, that is a separate job with its own plan: fold each project's
  history in `shadow`, compare, then switch.
- **`record_ops` and `read_ledger` on a brand-new project** still answer
  that the ledger is off until the project's first save creates the row. An
  installed CLI only calls them after a resume tells it the ledger is on, so
  it is not affected. An MCP client that calls `record_ops` first on a
  project with nothing saved gets the existing refusal.
- **Mode `on` was first run in production on one project.** The M2 design
  notes which parts had not been exercised there when it was written. Turn
  the default on for the owner's own new project first, before a pilot's.
- **Older CLIs** (before 0.2.0) keep working against a project that is `on`:
  they are served a window of at most eight decisions. They do not see the
  rest of the ledger.
- **The variable is read on every first save.** There is no cache to clear.
- **Reviewer focus:** the new block runs only when there is no row, no saved
  handoff, and the variable is exactly `on`; the parity test and its fixture
  are untouched; `setMode`'s insert is the same shape as before.
