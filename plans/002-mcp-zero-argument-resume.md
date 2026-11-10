# Plan 002: An MCP agent that resumes with only `currentRepo` gets the structured handoff and a receipt, and can then save

> **Executor instructions**: Follow this plan step by step. Run every
> verification command and confirm the expected result before moving to the
> next step. If anything in the "STOP conditions" section occurs, stop and
> report — do not improvise. When done, update the status row for this plan
> in `plans/README.md` — unless a reviewer dispatched you and told you they
> maintain the index.
>
> **Drift check (run first)**: `git diff --stat 7e1ff3a..HEAD -- hypher-web/src/app/api/mcp/route.ts hypher-web/src/app/api/mcp/route.dispatch.test.ts hypher-web/src/lib/mcpTools.ts hypher-web/convex/structuredHandoffs.ts hypher-web/convex/structuredHandoffs.test.ts`
> If any of those files changed since this plan was written, compare the
> "Current state" excerpts against the live code before proceeding; on a
> mismatch, treat it as a STOP condition.

## Status

- **Priority**: P1
- **Effort**: S
- **Risk**: MED (Step 3 changes which base revision a save gets)
- **Depends on**: plans/001-pr-ci-gate.md (recommended, not required)
- **Category**: bug
- **Planned at**: commit `7e1ff3a`, 2026-11-10

## Why this matters

Hypher's MCP server tells every agent to resume with one call:
`prepare_handoff` with `currentRepo` and nothing else. That is the door for
any agent without Hypher's hooks. Today that exact call does not reach the
structured resume. It returns an older read-only view, records no receipt,
and returns no `receiptId`, so the next instructed step (`acknowledge_handoff`)
has nothing to acknowledge. The following save is then refused with "Resume
first", and resuming again repeats the loop.

A second defect sits behind the first. Even once the resume works, an agent
that did not name itself is recorded as `agent`, while its save arrives under
its real name (`claude-code`, `codex`, `cursor`). The save looks for a receipt
in its own name, finds none, and is refused.

After this plan, the call the instructions describe works end to end.

## Current state

All paths are under `hypher-web/`.

### Defect 1: the route decides too late (`src/app/api/mcp/route.ts`)

Lines 492–518:

```ts
  try {
    const caller = await resolveMcpCaller(req);
    // Zero-argument resume: the repository names the project.
    if (caller && toolName === "prepare_handoff" && isStructuredHandoffResume(args) && !args.projectId) {
      const listing = await loadMcpContext(caller);
      if (!listing) {
        return jsonRpcError(body.id, -32001, "unauth", 401, { "WWW-Authenticate": authChallenge(req) });
      }
      const resolved = resolveZeroArgumentProject(args, listing.projects);
      if (!resolved.ok) return jsonRpc(body.id, formatUnmatchedRepositoryResult(resolved.repository));
      args = resolved.args;
    }
    ...
    const tool = MCP_TOOL_HANDLERS.get(toolName);
    if (tool && (!tool.when || tool.when(args))) {
      return jsonRpc(body.id, await tool.handle(args, caller, context, { userAgent: req.headers.get("user-agent") ?? undefined }));
    }
    if (isMcpWriteTool(toolName)) {
      throw new Error("unknown-tool");
    }

    return jsonRpc(body.id, buildMcpToolResult(toolName, args, context));
```

The `prepare_handoff` handler is registered with `when: isStructuredHandoffResume`
(same file, line 359). That predicate is in `src/lib/mcpTools.ts`, lines 163–168:

```ts
export function isStructuredHandoffResume(args: JsonObject): boolean {
  if (typeof args.destination === "string" && args.destination.trim().length > 0) return true;
  // Zero-argument resume: currentRepo alone.
  const hasProject = typeof args.projectId === "string" && args.projectId.trim().length > 0;
  return !hasProject && Boolean(args.currentRepo) && typeof args.currentRepo === "object";
}
```

The sequence for `{ currentRepo }` alone:

1. `isStructuredHandoffResume(args)` is true (no `projectId`, has `currentRepo`).
2. `resolveZeroArgumentProject` returns `{ ...args, projectId }` and `args` is replaced.
3. `tool.when(args)` is now **false**: there is a `projectId` and no `destination`.
4. The call falls through to `buildMcpToolResult`, the read-only note view.

`isStructuredHandoffResume` is correct as written and has a test that pins
`{ projectId, currentRepo }` to `false` (`src/lib/mcpTools.test.ts:966`): a
call with only a project id is meant to get the concise note. **Do not change
that function.** The bug is that the route asks the question again after it
has changed the arguments.

Existing tests miss this because every one of them sends `destination`
(for example `route.dispatch.test.ts:73` and `route.ledger.test.ts:358`).

### Defect 2: the unnamed agent's receipt is never matched

`src/lib/mcpTools.ts:741`, inside `parseHandoffResumeArgs`: a resume without
`destination` is recorded for `"agent"`.

```ts
    destination: args.destination ?? "agent",
```

`convex/structuredHandoffs.ts`, lines 179–195: a save that names no base
revision looks only for a receipt whose destination equals the save's source.

```ts
/** The revision last handed to this agent for this project: its newest receipt. */
async function lastHandedRevision(
  ctx: MutationCtx,
  userId: string,
  projectId: Id<"objects">,
  destination: string
): Promise<number | null> {
  const receipts = await ctx.db
    .query("handoffDeliveries")
    .withIndex("by_user_project", (q) => q.eq("userId", userId).eq("projectId", projectId))
    .collect();
  const mine = receipts
    .filter((row) => row.destination === destination && (row.result === "prepared" || row.result === "acknowledged"))
    .sort((a, b) => b.createdAt - a.createdAt)[0];
  return mine ? mine.revision : null;
}
```

When it returns `null` and a handoff already exists, `baseRevisionForSave`
(`shared/structuredHandoff.ts:1195-1207`) refuses with
`... Resume first (prepare_handoff with currentRepo), then save.`

The server instructions (`src/lib/mcpTools.ts`, `HYPHER_MCP_INSTRUCTIONS`)
promise the opposite: "No project id, base revision, or idempotency key is
needed: Hypher bases the save on the revision you resumed".

### Decision taken in this plan (the owner may overrule it)

A receipt in the agent's own name still wins. Only when there is none does a
receipt for the unnamed agent (`"agent"`) count as "the revision this agent
was handed". The stale-save guard is unchanged: if the handoff has moved on
since that receipt, the save is still refused.

The alternative was to change the instruction and tool-description wording so
agents always name themselves on resume. That was not chosen here because it
changes model-facing text, which `docs/PLAN.md` (gap 6, milestone M3c) says
should be tested by a harness that does not exist yet. The weakness of the
chosen approach is recorded under Maintenance notes.

### Conventions to match

- Convex handler tests call the handler directly on a fake database. Exemplar:
  `convex/structuredHandoffs.test.ts`, lines 1–9 and 200–232:

  ```ts
  const commit = (commitForUser as unknown as { _handler: TestHandler })._handler;
  const deliver = (deliverForUser as unknown as { _handler: TestHandler })._handler;
  ...
  it("bases a save on the revision this agent was handed, and a retry dedupes", async () => {
    const db = fakeDb();
    expect(await commit({ db } as any, zeroArgs(proposal(), "codex") as any)).toMatchObject({ ok: true, revision: 1 });
    await deliver({ db } as any, { userId: "u1", projectId: "p1", destinationProjectId: "p1", destination: "claude-code",
      currentRepo: repo, result: "prepared", now: 101 } as any);
    const next = proposal({ nextAction: "Ship it" });
    const saved = await commit({ db } as any, zeroArgs(next) as any);
    expect(saved).toMatchObject({ ok: true, code: "saved", revision: 2 });
  ```

  `zeroArgs(next, source = "claude-code")` builds a save with no base revision
  and no idempotency key.
- Route tests mock `convex/nextjs` and assert which action was reached.
  Exemplar: `src/app/api/mcp/route.dispatch.test.ts` (helpers `setCaller`,
  `toolCall`, and the `beforeEach` that mocks `fetchQuery`).
- Comments in this codebase are plain sentences that state the reason. Test
  names are full sentences describing behaviour.

## Commands you will need

| Purpose | Command (from the repository root) | Expected on success |
|---|---|---|
| Install | `npm ci --ignore-scripts --no-audit --no-fund` | exit 0 |
| One test file | `cd hypher-web && npx vitest run <path relative to hypher-web>` | all pass |
| All web tests | `npm run test:web` | exit 0 |
| Typecheck | `npm run typecheck:web` | exit 0 |
| Vendor drift | `node script/sync-hypher-shared.mjs --check` | exit 0 |

## Scope

**In scope** (the only files you may modify):

- `hypher-web/src/app/api/mcp/route.ts`
- `hypher-web/src/app/api/mcp/route.dispatch.test.ts`
- `hypher-web/convex/structuredHandoffs.ts`
- `hypher-web/convex/structuredHandoffs.test.ts`
- `plans/README.md` (status row only)

**Out of scope** (do NOT touch):

- `hypher-web/src/lib/mcpTools.ts` — `isStructuredHandoffResume`, the
  `"agent"` default, the tool descriptions and `HYPHER_MCP_INSTRUCTIONS` all
  stay exactly as they are. Wording changes need the owner.
- `hypher-web/shared/structuredHandoff.ts` — it is copied into
  `packages/hypher-cli/vendor/` and pinned by golden fixtures. Any edit forces
  a vendor sync and a fixture update.
- `packages/hypher-cli/**` — the CLI always sends `projectId`, `destination`
  and an explicit base revision, so it is not affected.
- The unbounded `.collect()` in `lastHandedRevision`. It is a separate finding
  (performance); do not add an index here.

## Git workflow

- Branch: `advisor/002-mcp-zero-argument-resume`, or the branch your operator named.
- Two commits, one per defect. Message style is a plain sentence, for example
  `Fix resume through post_agent_event: its return validator was narrower than the answer`.
- Do NOT push or open a pull request unless the operator instructed it.

## Steps

### Step 1: Write the failing route test

In `hypher-web/src/app/api/mcp/route.dispatch.test.ts`, inside the existing
`describe("MCP tools/call caller dispatch", ...)`, add this test after the
`for (const tool of tools)` loop. Adjust mock details only if the harness
requires it; the assertions must stay.

```ts
  it("prepare_handoff with currentRepo alone reaches the structured resume, not the read-only note", async () => {
    await setCaller("apiKey");
    const { fetchAction, fetchQuery } = await import("convex/nextjs");
    vi.mocked(fetchQuery).mockImplementation((async (ref: unknown) => {
      if (ref === "mcpApiKey.dataForApiKey") {
        return { projects: [{ id: "p1", name: "Hypher", kind: "project", githubRepo: "acme/checkout" }], projectContext: null };
      }
      return [];
    }) as never);
    vi.mocked(fetchAction).mockResolvedValue(
      { ok: true, status: 200, code: "prepared", revision: 2, receiptId: "r1", destination: "agent" } as never
    );
    const { POST } = await import("./route");

    const response = await POST(toolCall("apiKey", "prepare_handoff", {
      currentRepo: { repository: "acme/checkout", branch: "main", commit: "abc123", dirty: false },
    }));

    expect(response.status).toBe(200);
    expect(fetchAction).toHaveBeenCalledTimes(1);
    const [ref, actionArgs] = vi.mocked(fetchAction).mock.calls[0] as unknown as [string, Record<string, unknown>];
    expect(ref).toBe("structuredHandoffs.resumeFromApiRequest");
    expect(actionArgs).toMatchObject({ projectId: "p1", destination: "agent", result: "prepared" });
    const body = await response.json() as { result?: { structuredContent?: { receiptId?: string } } };
    expect(body.result?.structuredContent?.receiptId).toBe("r1");
  });
```

**Verify**: `cd hypher-web && npx vitest run src/app/api/mcp/route.dispatch.test.ts`
→ exactly one failure, the new test, failing on
`expect(fetchAction).toHaveBeenCalledTimes(1)` (it was called 0 times). If it
fails for a different reason, fix the test's mocks, not the route. If it
passes before any route change, STOP.

### Step 2: Decide once, before the arguments change

In `hypher-web/src/app/api/mcp/route.ts`, change the block shown under
"Defect 1" to this shape (two edits: compute `structuredResume` once, and use
it at dispatch):

```ts
    const caller = await resolveMcpCaller(req);
    // Decided once, here. Filling in the project id below makes the same
    // arguments read as a request for the plain note (isStructuredHandoffResume).
    const structuredResume = toolName === "prepare_handoff" && isStructuredHandoffResume(args);
    // Zero-argument resume: the repository names the project.
    if (caller && structuredResume && !args.projectId) {
      ...unchanged...
    }
    ...unchanged...
    const tool = MCP_TOOL_HANDLERS.get(toolName);
    if (tool && (structuredResume || !tool.when || tool.when(args))) {
```

Change nothing else in the file.

**Verify**:
- `cd hypher-web && npx vitest run src/app/api/mcp` → all pass, including the new test.
- `cd hypher-web && npx vitest run src/lib/mcpTools.test.ts` → all pass (the
  predicate itself is unchanged).

Commit: `Fix MCP resume with currentRepo alone: decide it is a structured resume before the project id is filled in`

### Step 3: Write the failing save tests

In `hypher-web/convex/structuredHandoffs.test.ts`, next to the test
`"asks an agent that never resumed to resume first once a handoff exists"`,
add three tests. Use the existing `fakeDb`, `commit`, `deliver`, `zeroArgs`,
`proposal` and `repo` helpers.

```ts
  it("bases a named save on a resume made without a name", async () => {
    const db = fakeDb();
    await commit({ db } as any, zeroArgs(proposal(), "codex") as any);
    // An MCP agent resumed with currentRepo alone: the receipt is for "agent".
    await deliver({ db } as any, { userId: "u1", projectId: "p1", destinationProjectId: "p1", destination: "agent",
      currentRepo: repo, result: "prepared", now: 101 } as any);
    expect(await commit({ db } as any, zeroArgs(proposal({ nextAction: "Named save" }), "claude-code") as any))
      .toMatchObject({ ok: true, code: "saved", revision: 2 });
  });

  it("still rejects a named save when the unnamed resume is older than the newest handoff", async () => {
    const db = fakeDb();
    await commit({ db } as any, zeroArgs(proposal(), "codex") as any);
    await deliver({ db } as any, { userId: "u1", projectId: "p1", destinationProjectId: "p1", destination: "agent",
      currentRepo: repo, result: "prepared", now: 101 } as any);
    await deliver({ db } as any, { userId: "u1", projectId: "p1", destinationProjectId: "p1", destination: "codex",
      currentRepo: repo, result: "prepared", now: 102 } as any);
    expect(await commit({ db } as any, zeroArgs(proposal({ nextAction: "Codex move" }), "codex") as any)).toMatchObject({ ok: true, revision: 2 });
    expect(await commit({ db } as any, zeroArgs(proposal({ nextAction: "Late save" }), "claude-code") as any))
      .toMatchObject({ ok: false, code: "stale-revision" });
  });

  it("prefers the agent's own receipt over a newer unnamed one", async () => {
    const db = fakeDb();
    await commit({ db } as any, zeroArgs(proposal(), "codex") as any);
    await deliver({ db } as any, { userId: "u1", projectId: "p1", destinationProjectId: "p1", destination: "claude-code",
      currentRepo: repo, result: "prepared", now: 101 } as any);
    await deliver({ db } as any, { userId: "u1", projectId: "p1", destinationProjectId: "p1", destination: "codex",
      currentRepo: repo, result: "prepared", now: 102 } as any);
    expect(await commit({ db } as any, zeroArgs(proposal({ nextAction: "Codex move" }), "codex") as any)).toMatchObject({ ok: true, revision: 2 });
    // Someone else resumed revision 2 without a name. Claude Code only ever read revision 1.
    await deliver({ db } as any, { userId: "u1", projectId: "p1", destinationProjectId: "p1", destination: "agent",
      currentRepo: repo, result: "prepared", now: 104 } as any);
    expect(await commit({ db } as any, zeroArgs(proposal({ nextAction: "Claude move" }), "claude-code") as any))
      .toMatchObject({ ok: false, code: "stale-revision" });
  });
```

**Verify**: `cd hypher-web && npx vitest run convex/structuredHandoffs.test.ts`
→ exactly one new failure: the first test (`"bases a named save on a resume
made without a name"`), refused with `stale-revision`. The other two new
tests pass already; they exist to keep the guard in place after Step 4.

### Step 4: Let the unnamed receipt stand in when there is no named one

In `hypher-web/convex/structuredHandoffs.ts`, replace `lastHandedRevision`
with this shape:

```ts
/**
 * What the MCP layer records for an agent that resumed without naming itself
 * (parseHandoffResumeArgs in src/lib/mcpTools.ts).
 */
const UNNAMED_DESTINATION = "agent";

/**
 * The revision last handed to this agent for this project: its newest
 * receipt. An agent that resumed without a name has no receipt of its own, so
 * the newest unnamed receipt stands in. A receipt in the agent's own name
 * always wins, and a stale base is still refused by the caller.
 */
async function lastHandedRevision(
  ctx: MutationCtx,
  userId: string,
  projectId: Id<"objects">,
  destination: string
): Promise<number | null> {
  const receipts = await ctx.db
    .query("handoffDeliveries")
    .withIndex("by_user_project", (q) => q.eq("userId", userId).eq("projectId", projectId))
    .collect();
  const read = receipts.filter((row) => row.result === "prepared" || row.result === "acknowledged");
  const newestFor = (name: string) =>
    read.filter((row) => row.destination === name).sort((a, b) => b.createdAt - a.createdAt)[0];
  const mine = newestFor(destination) ?? newestFor(UNNAMED_DESTINATION);
  return mine ? mine.revision : null;
}
```

**Verify**:
- `cd hypher-web && npx vitest run convex/structuredHandoffs.test.ts` → all pass.
- `npm run test:web` (from the repository root) → exit 0.
- `npm run typecheck:web` → exit 0.

Commit: `A save from a named agent is based on its unnamed resume when it has no receipt of its own`

## Test plan

- `route.dispatch.test.ts`: one new test (Step 1), the regression for defect 1.
- `structuredHandoffs.test.ts`: three new tests (Step 3) — the fix, the stale
  guard, and own-receipt precedence.
- The existing test
  `"asks an agent that never resumed to resume first once a handoff exists"`
  must still pass unchanged: with no receipt of any kind, the save is refused.
- Full run: `npm run test:web` → exit 0.

## Done criteria

- [ ] `cd hypher-web && npx vitest run src/app/api/mcp convex/structuredHandoffs.test.ts src/lib/mcpTools.test.ts` → all pass, 4 new tests among them
- [ ] `npm run test:web` exits 0
- [ ] `npm run typecheck:web` exits 0
- [ ] `git diff 7e1ff3a..HEAD --stat -- hypher-web/src/lib/mcpTools.ts hypher-web/shared packages` prints nothing
- [ ] `node script/sync-hypher-shared.mjs --check` exits 0
- [ ] Only the in-scope files are modified (`git status --short`, `git show --stat`)
- [ ] `plans/README.md` status row updated

## STOP conditions

- The new route test passes before Step 2, or the new save test passes before
  Step 4. The defect is not where this plan says it is.
- `deliver` refuses `destination: "agent"` in the tests (a validator rejects
  the name). The "agent" default would then never produce a receipt, and
  defect 2 needs a different fix.
- Any existing test in `structuredHandoffs.test.ts`, `route.ledger.test.ts`,
  `route.ledgerSeal.test.ts` or a `ledger*.test.ts` file fails after Step 4.
  Those encode the recorded M2 behaviour; do not edit them to pass.
- Making a test pass appears to need a change to `src/lib/mcpTools.ts` or
  anything under `shared/`.

## Maintenance notes

- **Known weakness of the Step 4 decision.** Two agents that both resume
  without a name share the `agent` receipt. If one resumes a newer revision,
  the other's save is then based on a revision it never read. The same
  weakness already exists for two sessions of one named tool (two Claude Code
  sessions share `claude-code`); the decision ledger, not this guard, is what
  protects parallel sessions. A full fix is a per-session receipt id returned
  by resume and sent back on save.
- **Follow-up for the owner (wording).** The `destination` description in
  `prepare_handoff` could ask agents to send the same name they will use as
  `source`. That is a model-facing wording change and belongs with the M3c
  harness.
- **Related, not fixed here.** A save that omits `source` is recorded as
  `cursor` (`src/lib/mcpTools.ts:688`, `convex/agentEvents.ts:381-383`).
- **Reviewer focus.** Confirm `isStructuredHandoffResume` is untouched, and
  that the third new test (own receipt wins) is present: it is what stops this
  change from weakening the guard for agents that do name themselves.
