# M2 design: the decision ledger and ops API v2

October 9, 2026 · **Approved by the owner on October 13, 2026, with all five questions in section J answered as recommended.** Nothing is built or deployed yet. · [Baton plan](Baton-Implementation-Plan.md) · [Gap analysis](Handoff-Gap-Analysis.md) · [Just-works brief](Baton-Just-Works-Goal.md)

[`docs/PRODUCT.md`](../PRODUCT.md) and [`docs/PLAN.md`](../PLAN.md) win. Nothing here is built, deployed, recorded, or proven. No code was written for this page. Statements about code were read at `8089fa7`. The one probe I ran (section C) used a scratch script that is not committed. "Recorded finding" means the owner's Mac runs as written up in the just-works brief, which an agent read from frames.

## A. In plain words

1. Today the note is one snapshot that every agent rewrites whole. It holds eight decisions. A ninth is refused, so the oldest has to go.
2. M2 gives every decision and rule a permanent number (`d-7`, `c-3`). Agents send small changes ("add this", "retire `d-7` because…"). Hypher merges them.
3. Two agents can write at the same time and both changes survive. If they truly disagree, the note says "disputed" and shows both.
4. Nothing is deleted to make room. A long list is shortened in the note, with a line that says how many more there are.
5. An agent can never loosen a rule you set, and can never approve anything. One-tap approval is M5; M2 only adds the place where approval is stored.
6. Each branch gets its own next action and task list, so two sessions on two branches stop overwriting each other.
7. Tools already installed keep working. The first step is small: the CLI learns to read a handoff from a newer Hypher without refusing it.

## B. The problem, with evidence

| Failure | Where it was recorded | What the design does |
|---|---|---|
| The eight-item cap dropped the oldest decision. Claude Code said "the MIT decision took the slot of the old 'changelog has a Support entry' decision" | Just-works brief, "Pull the plug, first recording (0.1.5)", step 1 and item 4 (recorded finding) | No count cap on write. The ledger keeps every item. The note is budgeted, not truncated by deletion (D) |
| A ninth decision is refused with "The decision ledger comes in M2"; a decision cannot be retired without a replacement | Gap analysis gap 2; I reproduced the refusal with a scratch probe (C) | `decision.retire(id, reason)` and no cap (E) |
| Rewording a decision counts as deleting it; `supersedes` must repeat the old text exactly | Gap analysis gap 3 | Server-assigned IDs; `supersede(d-7)` |
| A save can drop a constraint and nobody is told | Gap analysis gap 4 (probe 4: accepted, no check) | Constraint IDs; an omission is not a retirement; only an explicit, allowed `constraint.retire` removes one (E) |
| Two parallel sessions of one tool share one save base; one head per project | Just-works brief, "Known limits" in both final reports; `docs/doors/mac-proof-script.md:50`; PLAN.md "Parallel sessions" row | A workstream per branch; each op rebases on the current state (D, E) |
| The second writer gets a 409 and must redo its work by hand | Gap analysis gap 3 ("Reconcile a stale write has no algorithm"); `session.mjs:240` | Ops that commute merge automatically; true conflicts become `disputed` (E) |
| Carried-forward lines outlived the facts ("CONTRIBUTING.md is untracked") | Just-works brief, second Mac run, finding 1: "retiring stale lines belongs to the M2 ledger" | Tasks and blockers have IDs and a status; a new goal moves the old lists to `stale` instead of carrying them (E) |
| 0.1.6 and older cannot read a handoff that carries `evidence` | `packages/hypher-cli/RELEASING.md`, "Each release"; probe 1 in C | Slice 1 for the next field. Not fixable for what is already installed (C) |
| An unreadable stored handoff reads as "no handoff", and the next save starts at revision 1 | Read from `convex/structuredHandoffs.ts:160-164` and `shared/structuredHandoff.ts` `planHandoffDelivery`. Not run, not seen in a recording | Slice 1: unreadable says "unreadable" (C) |
| The note says "(N more: run `hypher resume`)", and `hypher resume` prints the same shortened note | Read from `shared/handoffNote.ts` `more()` and `commands/resume.mjs` | A real "show everything" read (G, slices 5 and 6) |

## C. Slice 1: read leniently, write strictly

### What I ran

A scratch script (not committed) loaded the vendored parser from `b1fda8d` (0.1.6) and from the tree (0.1.7), and fed them a minimal valid handoff with one change each.

| Probe | Result |
|---|---|
| 0.1.6 parser, handoff with `evidence` | refused: `proposal.evidence is not allowed` |
| 0.1.7 parser, same handoff | accepted |
| 0.1.7 parser, invented top-level field | refused: `proposal.ledgerRefs is not allowed` |
| 0.1.7 parser, invented field inside a decision, inside `repo` | refused the same way |
| 0.1.7 parser, `schemaVersion: 2` | refused |
| 0.1.7 parser, nine decisions | refused: "A handoff keeps at most 8 decisions" (the cap runs on read as well as write) |

So a pinned CLI refuses a handoff for any new field, any new version, and any list longer than eight. That is three ways for M2 to brick installed CLIs. Slice 1 closes all three for CLIs released after it.

### Which readers become lenient

| Reader | Where | Today | Slice 1 |
|---|---|---|---|
| CLI resume | `packages/hypher-cli/src/session.mjs:107`, vendored parser | Any unknown key: "cannot read. Update with `hypher init`" | Lenient. The note is shown |
| CLI seal base | `session.mjs:177`, parses the saved local copy | Same parser | Lenient. Unknown fields kept for the re-save |
| MCP text of `prepare_handoff` | `hypher-web/src/lib/mcpTools.ts:783` (`handoffPacketText`) | A parse failure returns an empty string: receipt, no handoff text, no error | Lenient |
| Server head loader | `hypher-web/convex/structuredHandoffs.ts:150-176` (`loadHead`, parse at 163) | A parse failure returns null: resume says "no handoff", save sees revision 0 | Lenient. If still unreadable, say "unreadable head" on resume and refuse to save |
| Note renderer | `hypher-web/shared/handoffNote.ts` | Reads named fields from an already parsed proposal | No change. A test proves it ignores extras |
| Builder Brief compiler | `hypher-web/src/lib/projectContext.ts:910` | Reads stored rows without re-parsing | No change. Same test |
| MCP `structuredContent` | `formatHandoffResumeResult` | Passes the stored proposal through closed Convex validators | No change. A stored row cannot hold an unknown field while the table validator is closed, and slice 1 does not open it |

Lenient means: check shape and types, keep every unknown field where it was found, do not enforce size caps. Caps are write rules. The note renderer already bounds its own output.

### Which writers stay strict

- The server save (`commitForUser`, `readHandoffCommand`), the published JSON schema (`additionalProperties: false`), and the Convex validators. A typo, or a field that tries to smuggle file contents, is refused by name.
- The CLI seal builds only from its named input fields, then parses the result strictly.
- Secret scan, `FILL:` rejection, and the decision-continuity check are unchanged.

### The tension, and the answer

A lenient reader that rebuilds a handoff and saves it would silently drop what it did not understand. I recommend one rule, **carry what you were handed, unchanged**: a writer sends what it knows, plus the unknown fields it read, byte for byte, attached to the object that owned them. It never invents or edits a field it does not understand.

| Where the unknown field sat | On re-save |
|---|---|
| Top level of the handoff | Re-attached unchanged |
| On a decision, source, or evidence item | Travels with the item while it is carried forward. Leaves with it when the item is replaced or dropped, because its owner was removed on purpose |
| Inside `repo` | Not carried. `repo` describes the tree now and is replaced at every save |
| `schemaVersion` above 1 | Read-only. The note is shown, the save is refused, nothing is sent. A new version means the meaning changed, not just the shape |

The server stays the backstop. It is at least as new as any CLI that carries a field, so its strict parse accepts a carried field it wrote. If carrying ever produces something invalid, the server refuses it by name and the CLI prints one plain line. Nothing is dropped quietly.

Why not the other two options. *Refuse to save on top of unknown fields* turns a reading problem into a lost-save problem; the Stop hook asks for a seal at every stop. *A reader-version floor* needs the server to know what each client can read and to merge for it. The server cannot do that before the fold (slice 4). Once the fold exists the floor is not needed: the server diffs a v1 save against the view that caller was shown, so what the caller was not shown is never at risk (E). Slice 1 keeps both out and says so. Refusal is kept only where the meaning may have changed: a higher `schemaVersion`.

Rules for every future snapshot field, so that carrying stays safe: optional; meaningful on its own (evidence carries its own tree hash, so it stays correct when other lines change); never removed or renamed, only ignored; same `schemaVersion`. A breaking change gets a new version and a downgraded view for old readers.

### How this differs for `evidence` (0.1.7)

- Evidence is a field 0.1.7 already knows. The lenient reader matters for the next field, not this one.
- CLIs at 0.1.6 and older cannot be fixed. `hypher init` copies the running package to `~/.hypher/lib/cli-<version>` and points the shim there; nothing updates itself. An installed copy that runs `hypher init` (what its own error line says) finds itself already at that path and leaves the same version in place (`installPinnedCopy` in `commands/init.mjs`; read, not run). The command that updates is `npx @litterthanlit/hypher-cli@latest init`.
- What can be done now without new CLI behavior: fix the wording in `RELEASING.md` (docs only); update every machine you own to 0.1.7 before the server that accepts evidence is deployed; treat 0.1.8 as the oldest supported CLI before any further snapshot field ships. The CLI's own error line changes in 0.1.8, with slice 1.
- What could be done on the server, and I recommend against (question 4): read the CLI version from the `user-agent: hypher-cli/<version>` header the CLI has sent since commit `18af641`, hide `evidence` from older CLIs, and keep it on their behalf when they re-save. `api/mcp/route.ts` does not read that header today.
- Direct MCP models are not strict parsers and read extra JSON fine. A model that saves by rebuilding the snapshot from the note text can still drop a field. Only the server-side fold (slice 4) ends that.

### What proves slice 1

Unit tests, no Mac. A fixture handoff "from the future" with: an unknown top-level field, an unknown field on a decision, on a source, and on an evidence item, one in `repo`, nine decisions, and an over-long goal.

1. The CLI parses it and the note renders every known line with no error and none of the unknown fields.
2. `sealHere` against a test server whose parser knows the fixture's extra fields sends a body whose top-level field is byte-equal, whose carried decision and evidence item keep theirs, whose replaced decision's field is gone, and whose `repo` extra is not carried. The server accepts.
3. A `schemaVersion: 2` fixture: `resume` shows the note and says read-only, `seal` sends nothing, and the message names `npx @litterthanlit/hypher-cli@latest init`.
4. A typo in seal input is still refused (writers strict).
5. `handoffPacketText` returns text for an unknown-field handoff. `deliverForUser` on an unreadable head answers "unreadable head" and `commitForUser` writes no revision 1 over it.
6. The 0.1.6 parser, kept as a test fixture, still refuses a handoff with evidence. That test records the limit we cannot fix.

`npm run baton:rehearse` gains one check for the same fixture. The rehearsal is not a recording and claims nothing.

## D. Data model

New tables in the existing Convex app, all additive. No second storage stack.

| Table | Holds |
|---|---|
| `projectLedger` | One row per project: `revision`, `opSeq`, the next number for each kind (`d-`, `c-`, `t-`, `b-`), `mode` (`off`, `shadow`, `on`). A missing row means `off`. Every write reads and bumps this row; that is what serializes writes per project |
| `handoffOps` | Append-only log. `seq`, `type`, `payload`, `origin`, `actor` (agent name, client, client version from the user-agent, session), `baseRevision`, `idempotencyKey`, `contentHash`, `outcome` |
| `ledgerItems` | `displayId` (`d-7`), `kind` (decision, constraint), `text`, `reason`, `status`, `origin`, `sourceRefs`, `supersedes`, `supersededBy`, `retiredReason`, `approvedVia`, `branch` it was recorded on |
| `workstreams` | One per project and branch: goal, next action, tasks, blockers, evidence (newest per command), repo identity, `lastSealAt`, workstream revision |
| `ledgerDisputes` | A subject (`d-7` or a branch's next action), the competing claims with their ops, open or resolved |

**Status.** `reported`, `approved`, `disputed`, `retired`. Retired keeps its reason and what replaced it. IDs are never reused.

**Provenance.** `origin` is `human` or `agent`. `human` is set by the server, never by the writer, and only in two ways: the item cites a project-owned capture the person pinned as a decision (the existing pin, which is a signed-in web mutation, `objects.patchCaptureMetadata`; I found no API-key or MCP path that sets it), or it was written in a signed-in session (reserved; no UI writes ops in M2). Everything else is `agent`. A model never sets `approved` or `human`.

**Log is truth.** The folded tables are a cache. The fold is a pure function of the log with a `foldVersion`. A fixed fold is replayed, not patched.

**Revisions.** `revision` stays one project-wide integer that goes up once per accepted call, v1 or v2. Each accepted call still writes a `handoffs` row holding the v1 snapshot view of the writer's branch plus the ledger window. So receipts (`handoffId`), `expectedBaseRevision`, the revision diff in the Brief, and `get_project_context` keep working. A v2 caller never needs a revision to match; it needs one to rebase from.

**Existing v1 rows.** They are never rewritten. A backfill (slice 3) folds a project's rows in revision order into the ledger. It reads them leniently, which is why slice 1 comes first. The oldest decision becomes `d-1`. Projects with `mode` `off` behave as today.

**The v1 view is a window.** An installed CLI refuses more than eight items, so the view holds at most eight decisions and eight constraints: human-sourced constraints, approved and disputed decisions first, then newest. Items outside the window are untouched when an old caller re-saves (E). Old CLIs are not told about the rest. That is the cost of a pinned reader; it is not a loss, and slice 6 ends it.

**More than eight in the note.** Order: constraints (human first), open disputes, approved decisions, then active reported decisions newest first, until the existing 9,000-character budget is used. The last line says "N more active decisions (`d-3`, `d-5`, …)" and names the real read route. Retired items appear only as "Replaces d-7". A sanity limit (I suggest 1,000 active items) answers with a loud rejection, never a silent drop.

**Workstream on a branch with none.** `resume` shows the ledger and the most recently active workstream, labeled with its branch (question 5).

## E. Ops API v2

One call: `record_ops` on the hosted MCP server and `POST /api/agent/events`, with `baseRevision`, an optional `idempotencyKey`, the writer's `repo`, and up to 50 ops. Text limits match v1 (280 characters). Secret scan and `FILL:` rejection apply to every op.

| Op | Effect |
|---|---|
| `decision.add` text, reason, sourceRefs | New `d-N`, `reported`. Same text (case-insensitive) as an active item: merged, and the reply names the existing ID |
| `decision.supersede` id, text, reason, sourceRefs | New decision links to `id`; `id` becomes `retired`, replaced by it. Needs standing over `id` (see Precedence) |
| `decision.retire` id, reason | `retired`, reason kept. Same standing rule |
| `decision.approve` id, captureRef | `approved` only if the capture is project-owned, active, and pinned by a human; otherwise refused with the reason. An agent can carry the op, not the authority |
| `constraint.add` text, sourceRefs | New `c-N` |
| `constraint.retire` id, reason | Removes an agent-sourced constraint. Against a human-sourced one it becomes a dispute |
| `task.upsert` id?, text, status (`open`, `unverified`, `done`) | Workstream task |
| `blocker.add` text, `blocker.resolve` id | Workstream blocker |
| `evidence.record` command, exitCode, tree, capturedAt | Agent report, bound to the tree, as in M1. `hook` stays refused until M3 |
| `seal` goal?, nextAction | Sets the workstream's next action. A changed goal moves its old tasks, blockers, and evidence to `stale`: hidden from the note, kept in the log |

`decision.add`, `decision.supersede`, `decision.retire`, `constraint.add`, `task.upsert`, `blocker.add`, `evidence.record`, and `seal` are the Baton plan's list. `decision.approve`, `constraint.retire`, and `blocker.resolve` come from the Gap analysis list (mismatch 2). An op type the server does not know is stored in the log as `unsupported` and not applied; the reply says so. A call with a malformed op is refused whole. Merges and disputes are not failures.

**Idempotency.** The key defaults to a hash of `baseRevision` and the ops, as the CLI does today. An identical retry returns the original revision and per-op results. The same key with a different body is refused.

**What commutes (merges with no human).** Adds of different items; the same add twice; the same retire twice; tasks and blockers on different IDs; evidence; anything on different branches; a change to a field the other writer did not touch.

**What is not automatic.**

| Race | Result, the same in either arrival order |
|---|---|
| Two agents supersede the same decision | The old one is retired. Both replacements stay, both `disputed`, each pointing at the other |
| One retires `d-7`, another supersedes it | `d-7` is inactive. The replacement is active and `disputed` ("retired by A, replaced by B") |
| Two agents set `nextAction` on the same branch from the same base (v2 callers; a v1 caller gets the 409 it gets today) | Both are shown as "two next actions", in a fixed order. The next seal based on that revision settles it |
| An agent changes a human-sourced or approved item | The item does not change. A dispute holds the proposal and is shown first in the note |
| Approval against an agent's retire | The approved item stays active; the retire is recorded as refused |

**Precedence.** Standing runs approved, then human-sourced, then agent report. An op may change an item of equal or lower standing. A lower-standing op against a higher one files a dispute and changes nothing. An agent report can never relax a human-sourced constraint. A dispute on a decision or constraint is resolved by a human (approve one claim, or a human-origin retire); M2 gives no button for it. A dispute never stops an agent: the note shows it first and tells the agent to ask the user before acting on the disputed item (question 3).

**How a v1 snapshot becomes ops.** Three sides: the base view (the `handoffs` row at the caller's `expectedBaseRevision`, which is exactly what the caller was shown), the snapshot, and the current state. The server diffs snapshot against base and rebases the result onto the current state.

- A decision in the snapshot and not in the base: `decision.add`, or `supersede` when `supersedes` names a base decision.
- A decision in the base and not in the snapshot, with no supersession: refused, as today.
- Items the caller was never shown (outside the window) are not touched.
- A constraint missing from the snapshot is kept. A v1 snapshot has no way to say "retire", so an omission is not one. This is a deliberate change from today.
- Task, unverified, and blocker lists: items the caller saw and removed are removed; items others added meanwhile stay.
- Goal and next action apply to the writer's branch. If a newer revision changed the same field, the save gets the 409 it gets today.
- A stale v1 save whose diff merges cleanly succeeds. If it touches something newer revisions changed, it gets the same 409 as today.

Two of these change v1 behavior: the kept constraint and the clean stale save (question 2). Everything else is the v1 rule as it stands.

**Approval in M2.** Status and route only. The route: a person pins a capture as a decision in the web app (exists today); an agent posts `decision.approve(d-7, <capture>)`; the server checks the pin. No new UI, no Pulse panel, no `hypher approve`.

## F. Test matrix

A call is one Convex transaction (Convex retries when two touch the same rows; documented behavior, not tested here). So "at once" is tested as every ordering of whole calls. "Same result" means the same items, statuses, and links; two new IDs handed out in arrival order may swap.

| # | Fixture | Expected | Where |
|---|---|---|---|
| 1 | Two agents add different decisions, both orders | Both present, same set | Unit (fold, then handlers) |
| 2 | Two agents add the same text | One item; the second reply names it | Unit |
| 3 | Same decision superseded by two agents, both orders | Old retired; two `disputed` replacements linked | Unit |
| 4 | Retire against supersede, both orders | Identical state; replacement `disputed` | Unit |
| 5 | Agent tries to relax a human-sourced constraint: `constraint.retire`, a v1 snapshot without it, a v1 reword | Constraint stays active; dispute filed; shown first in the note | Unit |
| 6 | Agent retires or supersedes an approved decision; approve against retire, both orders | Approved stays active; dispute or refusal recorded | Unit |
| 7 | Ninth, then thirtieth decision | Accepted; the note fits the budget and says "N more"; the v1 view has at most eight and parses with the 0.1.7 parser; an old caller's re-save retires nothing hidden | Unit |
| 8 | v1 save during v2 writes: clean merge; conflicting | Clean one succeeds and keeps every v2 change; conflicting one gets 409 | Unit |
| 9 | Stale base: v2 rebases; `baseRevision` above head is refused; v1 stale as in 8 | As stated | Unit |
| 10 | Idempotent retry; same key with a different body | Same revision, no duplicates; refusal | Unit |
| 11 | Two branches both set `nextAction`; one branch, two v2 agents both set it | Different branches: each keeps its own. Same branch: both shown, fixed order, a later seal settles it | Unit |
| 12 | Backfill a recorded-shape chain (decision replaced twice) | Ledger view equals the last snapshot; shadow diff is zero | Unit |
| 13 | Existing v1 tests in `structuredHandoff.test.ts` and `convex/structuredHandoffs.test.ts`, including the stale and blind-save cases | Pass with no edit. If one must change, that PR names it and says why | Unit |
| 14 | Two simultaneous HTTP calls on one project | No lost op | Owner, on a Convex dev deployment. Not a cloud agent |
| 15 | Two parallel sessions of one tool on two branches, saving within a minute (PLAN.md "Parallel sessions") | Neither overwrites the other's next action; shared decisions merge; a real conflict shows as disputed | Mac, recorded by the owner. M2 is not done until this is recorded |

The rehearsal (`npm run baton:rehearse`) gets a parallel-sessions check on the stub. It is hermetic and is not a recording.

## G. Slices

One PR and one commit each, in order. Do not start a slice before the previous one's proof exists.

| # | Work | Convex | Vercel | CLI | Ends in |
|---|---|---|---|---|---|
| 1 | Lenient read, strict write (C). Regenerate the vendored copies. Fix the update wording in `RELEASING.md` and the CLI error line | **Yes, function code only** (`loadHead`). No schema | **Yes** (`mcpTools.ts`) | **0.1.8** | The six unit proofs in C; one rehearsal check |
| 2 | Pure code, nothing wired: op types, validation, fold, v1 diff, v1 window, note budget rendering | No | No | No (vendored later, in 6) | Tests 1-7, 9-11 on the pure fold |
| 3 | Tables, `mode`, append and fold in one transaction, backfill. Shadow compare runs as a scheduled follow-up mutation, so it cannot fail or slow a v1 save | **Yes, schema** | No | No | Tests 10, 12 through handlers; shadow diff zero on a dev project |
| 4 | v1 saves go through diff and rebase when `mode` is `on`; per-branch workstreams; the window write | **Yes** | **Yes** (shared code is bundled in both) | No | Tests 8, 13 through handlers |
| 5 | `record_ops` (MCP and HTTP), `decision.approve` check, ledger read route, budgeted note in `projectContext.ts` and the shared renderer | **Yes** | **Yes** | No | Tests 1-11 through the route handlers; the note with 30 decisions |
| 6 | CLI sends ops when the server lists `record_ops`, else v1; `hypher resume --full`; fix the "N more" hint; vendored copies regenerated | No | No | **0.2.0** | Rehearsal parallel check; test 15 recorded by the owner |

**Ordering for every slice that touches Convex (1, 3, 4, 5):** deploy Convex, then Vercel where marked, then release the CLI where marked. Merging to `main` does the first two: Vercel's production build pushes Convex from the same commit before the new site goes live (`hypher-web/vercel.json`). Nobody deploys Convex by hand. This is what 0.1.7 taught: a CLI that ships before the server that accepts its field saves without it, and says so (`RELEASING.md`). Slice 1 only adds tolerance, so a different order would not break it; follow the rule anyway. Also: schema changes are additive only, readers go out before writers, and `mode` is flipped one project at a time, starting with a demo project. Nothing is deployed from a cloud agent (`PLAN.md`).

Slice 2 is the riskiest logic with no deploy, so it is reviewed as plain code and tests. Slices 1 and 6 change shared files copied into the CLI. The copy check must pass in the same PR (`script/sync-hypher-shared.mjs --check`).

## H. Boundaries

M2 is the data model and the merge. It adds no Pulse panel, no canvas, no local SQLite, no second storage stack, no orchestration, no pricing change. M3 and later are untouched. Approval has a status and the pin route, nothing else.

Deliberately deferred from the Baton plan:

| Deferred | To |
|---|---|
| One-tap approval, `hypher approve`, elicitation, the Pulse handoff card and dispute resolution UI | M5 |
| Hook-captured evidence and checkpoints as ops | M3 |
| Destination distillation of unsealed checkpoints | M4 |
| A separate `evidence` table; evidence stays on the workstream and in the log | When hooks make volume |
| `idea.defer` (PRODUCT.md lists deferred ideas in the ledger) | After M2 |
| `handoffDeliveries` extras (`sessionId`, `client`, `verdict`) and `model` on ops | After M2 |
| Cursor plugin moving to ops | After M3 |
| A hosted `seal` or `resume` tool (those exist only in the local bridge) | Not planned |
| Git as the sync layer, publishing the format | After pilots, with local Core |

## I. Risks and the long-term shape

What I would regret in a year if slices 1 and 2 are wrong:

- A snapshot that cannot gain a field without a CLI release. Installed CLIs never update themselves, so every refusal is permanent. Slice 1 is the repair.
- Op types and statuses as closed Convex literals. Adding one would need a schema deploy and would break older writers. Store `type` as a string, validate in shared code, log unknown types as `unsupported` and replay them once the fold learns them.
- State that cannot be recomputed. If the folded tables are the only copy, a fold bug is permanent. Keep the log as truth.
- Reusing or renumbering IDs, or keying IDs to branch. Numbers are per project and never freed.
- Writing the v1 view forever. Record the client version on every write so the day it can stop is a measurement, not a guess.
- `human` origin inferred loosely. Keep it to the two server-checked routes.
- Convex and Vercel deploy from the same commit in one build, but a hand deploy from an old folder can still put them out of step (October 14, 2026), and the CLI ships on its own schedule. Both ship the same shared parser, so skew is real: readers lenient, schema additive.

**Long-term shape.** The server owns the state. Clients send small ops and read a server-rendered view, and they never round-trip data they do not understand. The log is the truth; the fold, the v1 snapshot, and the note are caches that can be recomputed. A client gets only a shape it can parse, chosen by which tool it calls, not by a version handshake. The v1 snapshot stays as a frozen compatibility view until the recorded client versions say it can go.

## J. Questions for the owner (answered October 13, 2026)

The owner agreed with every recommendation below. On question 4 the count of installs older than 0.1.7 was not given, so there is no slice 1b; revisit it if pilots turn out to run older CLIs. Questions 1 to 3 and 5 stand as written and gate slices 2, 4, and 5 as noted.

1. **What counts as human-sourced for constraints?** Recommend: only a capture you pinned as a decision (the existing action) or a signed-in session write. An unpinned dump does not count. Blocks the precedence rules in slice 2.
2. **Two deliberate v1 changes: a stale save that merges cleanly succeeds instead of 409, and a constraint left out of a snapshot is kept.** Recommend: accept both, per project behind `mode`. The second ends silent constraint loss, which M2's proof requires. Blocks slice 4.
3. **Does a dispute stop the agent?** Recommend: no. The note shows it first and tells the agent to ask you before acting on the disputed item. Only the truth check's three Stop verdicts (behind, diverged, wrong repository) stop an agent today. Blocks the note wording in slices 2 and 5.
4. **Spend server code to make CLIs at 0.1.6 and older readable again?** Recommend: no. Update installs with `npx @litterthanlit/hypher-cli@latest init` and fix the wrong wording now. How many installs besides your Mac are older than 0.1.7? If it is more than a few pilots, say so and I will add a small slice 1b. Blocks nothing.
5. **What should `resume` show on a branch with no workstream yet?** Recommend: the ledger plus the most recently active workstream, labeled with its branch, so a new branch starts warm. The alternative is the ledger only. Blocks slice 4.

## Mismatches found

1. The CLI's error line (`session.mjs:108`) and `RELEASING.md` say to update with `hypher init`. Run from an installed copy, that leaves the same version in place. The updating command is `npx @litterthanlit/hypher-cli@latest init`. Read from `installPinnedCopy`; not run.
2. The Baton plan's op list has no approval or constraint retirement. The Gap analysis list has `decision.approve` and `constraint.retire`, and the PLAN.md M2 row names "approve". Its section 6 puts approval in M5. I followed PLAN.md and the Gap analysis list and kept approval to a stored status.
3. The Baton plan's data model has a separate `evidence` table. M1 shipped evidence inside the snapshot (`proposal.evidence`, at most eight). I keep it on the workstream and in the log.
4. The Baton plan's code map names hosted tools `record_ops`, `seal`, `resume`, `approve`. The hosted server has `prepare_handoff`, `post_agent_event`, and `acknowledge_handoff`; `seal`, `resume`, and `acknowledge` exist only in the local bridge. I propose `record_ops` only.
5. PLAN.md's M2 row does not mention precedence or the shadow brief; the Baton plan's M2 row does. I included both.
6. The Gap analysis's "today" claims are partly stale: `MAX_ITEMS` is at `structuredHandoff.ts:9` and the continuity check near `:575`, not the cited lines, and several gaps (handoff text in results, the `FILL:` guard, the tree hash) were fixed in M0 (`PLAN.md`). I used the code.
7. (Resolved October 13, 2026.) When this was written, `PLAN.md` said evidence was "not deployed, not recorded". It now says the server side is deployed and 0.1.7 is on npm (checked October 9, 2026), with no live end-to-end run and no recording.
8. The note's "(N more: run `hypher resume`)" points at a command that prints the same shortened note (B).

## Slice 2 decisions (October 13, 2026)

Slice 2 is pure code in `hypher-web/shared/ledger*.ts`; nothing is wired. Where section E was silent, it decided:

1. `task.drop {id}` is an op. A v1 save that removes a task it was shown needs one; blockers already had `blocker.resolve`.
2. `decision.approve` may name `$n`: the item an earlier op of the same call created. A v1 save can then add and approve in one call. It never reaches another call.
3. Standing is the literal ladder: approved (3), human-sourced (2), agent report (1). A human-origin retire of an approved decision files a dispute too; an approved decision is displaced only by approving its replacement.
4. A held supersede still creates its replacement, as `disputed`, replacing nothing yet. Approving one claim retires the competing ones; a human-origin retire of a replacement lets the other stand. Older CLIs' windows do not show held candidates.
5. In the v1 window, open tasks appear under "Unverified", because v1 has no other place for work that is not done. A v1 re-save keeps them open.
6. Several unsettled next actions on one branch are listed in the ledger note and combined into one line in the v1 window. A later seal settles them.

Known limits, for slice 4 when workstream writes are wired: two concurrent goal changes on one branch leave the last one in the log in force (the other stays in the log); a human add of text an agent already added, raced against an agent retire of it, depends on arrival order. Neither is in section E's race table. The 1,000-item sanity limit (D) is not built yet.

## Slice 3 decisions and findings (October 13, 2026)

Slice 3 adds the tables, the per-project mode, append and fold in one transaction, the shadow follow-up, and the backfill. All functions are internal; nothing reads the ledger yet. It decided:

1. A sixth table, `ledgerShadowChecks`: one row per compared revision (`clean`, `differs`, or `failed`), so the shadow comparison and its failures are readable without rewriting `projectLedger` on every save.
2. The only change to the v1 save is one guarded call, last in `commitForUser`. Mode `off` (the default, and a missing row) costs one indexed read and schedules nothing. Anything the call throws is caught; the follow-up runs in its own mutation.
3. The follow-up diffs each saved revision against the one before it, which v1 guarantees by requiring `expectedBaseRevision` to equal the head. When the branch changes between two saves, the earlier save's branch-scoped parts (goal, next action, tasks, blockers, evidence) are replaced with the new branch's ledger window before the diff.
4. Everything is `agent` origin. A backfilled or shadowed decision stays approved only if a cited capture passes the pin check; otherwise it is an agent report, and the shadow comparison lists it as an expected difference. So no human-sourced constraint exists yet.
5. Tests follow the repository's convention of a hand-written database fake (no `convex-test` dependency), made stricter: documents are checked against the real table validators, only real indexes are allowed, a throw rolls back, and Convex's per-mutation limits are counted.

Findings, for slice 4:

- The fold has no checkpoint: every call reads the whole log and folds it again. The log is capped at 4,000 entries (refused with `ledger-full` past it, never trimmed). That is reached after a few hundred to about a thousand saves, so a checkpointed fold is needed before mode `on` is real.
- v1 lets a save edit a carried decision's reason in place; the ledger has no op for it, so the shadow comparison shows it as a real difference.
- A clean stale v1 merge (question 2) will need the base revision stored on the row; slice 3 assumes the previous revision.
- `ledgerShadowChecks` gains a row per save in shadow mode and is never pruned. A ledger with more than eight kept constraints shows a snapshot line outside the window as a difference. Ledger rows are not removed when a project is deleted, as `handoffs` rows are not today.

Proof, October 14, 2026: on `litterthanlit/hypher-demo` in production, the backfill folded 13 saved revisions (80 ops) and every comparison was clean; a live save in shadow mode (revision 14, which changed nothing, so 0 ops) was folded and compared clean. 14 checked, 0 differences, 0 failures, nothing behind. The live path has not yet folded a save that changes something.

## Slice 4 is split in two (October 14, 2026)

Slice 3's findings come first, so mode `on` builds on a ledger that can carry it.

- **4a, hardening; no save's answer changes.** A checkpointed fold: a call folds only the ops after the cached state, and the whole log is replayed only when the fold version changes. `decision.amend {id, reason}` for a reason edited in place, under the same standing rules as a supersede. Two concurrent goal changes on one branch are held like next actions until a seal settles them. `ledgerShadowChecks` keeps only the latest rows per project. Proof: tests, then the shadow comparison on `hypher-demo` stays clean.
- **4b, mode `on`.** A v1 save of a project in mode `on` goes through the v1 diff and rebase (a clean stale save succeeds and an omitted constraint is kept, per question 2), each accepted call writes the v1 window of the writer's branch as its `handoffs` row, and resume serves the caller's branch (question 5). Proof: section F rows 8 and 13 through the handlers, then `hypher-demo` in mode `on`.
