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

## New-project defaults

Separate branch notes and one-yes approval depend on the project's decision
ledger being **on**. The [connection flow](../convex/cliDevice.ts) can create
and link a project before it has a ledger. The [first structured save](../convex/structuredHandoffs.ts)
or a [qualifying human entry](../convex/lib/captureLedgerBridge.ts) checks
the [Convex default](../convex/lib/ledgerDefaults.ts) when there is no ledger
row. A structured save checks for an earlier
[handoff with a revision](../shared/structuredHandoff.ts). A human entry counts
any handoff row, including a [Copy brief](../convex/handoffs.ts) without a revision.

| Starting state | What happens |
|---|---|
| No history or mode, default exactly `on` | Starts a ledger. Saved branches have their own goals and next steps. Project decisions and rules are shared. |
| No history or mode, default missing or any other value | Stays off. Agents get one project handoff without the ledger approval link. |
| Only older briefs without revisions, no mode, default exactly `on` | A human entry leaves the ledger off. The first structured save can still turn it on. |
| Existing structured handoff or explicit mode | Keeps the existing behavior. Changing the default leaves these projects alone. In `shadow`, writes are compared while readers still get the single handoff. |

A project that starts a ledger behaves as `on` before its first save. A resume
answers at revision 0 with the ledger's note, and `record_ops` and `read_ledger`
work, so the first save can do what every later one can. Until an agent saves,
the note also holds the goal, rules, decisions, tasks, and blockers in what the
person [wrote on the web](../convex/lib/webNotes.ts), read fresh on every resume,
the newest first. A line that ends in a question mark is no decision, and no task
unless the person labelled it `TODO` or `Next`. What GitHub sync reported on the
project is left out, because it stops being true. So is a line the ledger refuses,
such as one that starts with `FILL:`. Whatever the ledger already holds
of those notes appears only as the ledger's own item, and words the person retired
there stay hidden. If an item left only because its note changed or left, another note
that says the same is still shown. The first agent's save stores all of them in the
ledger beside its own changes, also the ones a long note only counts, and also when it
is a whole-note save (`post_agent_event`) that leaves some out. Decisions the person
pinned stay approved, and the rest are kept as reports.

A rule or decision taken from web notes names the ones that say it. It is retired once
none of them does, because the person reworded, excluded, archived, moved, or deleted
them. New words for a decision replace it even while another note has the old ones. A
decision the ledger already held at the first save does not name a note that repeats it
in an ordinary sentence. A task, a blocker, the goal, and the next step name no note, so
they stay until somebody closes or replaces them.

On a [branch without a saved note](../shared/ledgerNote.ts), the agent can
see the most recently active work, labeled with its branch. After both
branches save, each should get its own next step.

An eligible reported decision can return an [approval link](../shared/decisionApproval.ts)
on the first save. Opening it changes nothing. Only the signed-in project
owner can answer. **Yes, approve** covers the exact words shown. The
[answer handler](../convex/ledgerHuman.ts) refuses a changed choice.
Connecting the CLI grants no decision approval.

### Read-only production checks

1. Inspect `HYPHER_NEW_PROJECT_LEDGER_MODE` on the **production Convex deployment**
   serving the site. Check the literal value. The [readiness screen](../convex/launchReadiness.ts)
   checks only for a nonempty value. Both `ON` and `true` can look ready and still leave the default off.
2. On an existing, authorized test project first saved under that setting,
   inspect the [`ledger:status` query](../convex/ledger.ts). Expect `mode` to
   be `on`, `revision` to match `headRevision` and `behindBy` to be zero.
   A single project's mode cannot establish the deployment default.
3. Check existing test records for two distinct branch next steps and an
   approval backed by the owner's pinned decision. If those records are
   missing, leave the live behavior unverified. A fresh save or approval
   is a separate live test.

For steps 1 and 2, run only these reads from `hypher-web/` after confirming
the linked project's default production deployment serves the site. Replace
the placeholders with the owner's user ID and the existing test project's ID.
Keep the results private.

```sh
npx convex env get HYPHER_NEW_PROJECT_LEDGER_MODE --prod
npx convex run --prod ledger:status '{"userId":"user_…","projectId":"…"}'
```

The maintenance procedures below include writes. They are outside this check.

## Decision ledger shadow mode (M2 slice 3, owner steps)

Built and unit-tested; not run on any deployment, and nothing reads the ledger unless a project is set to `on` (next section). Production Convex is deployed by Vercel's production build when this merges to `main` (`hypher-web/vercel.json`); do not deploy it by hand. The functions are internal, so the owner runs them with `npx convex run` (add `--prod` for production), using `userId` and the project's `_id` from its row in the `objects` table. The backfill folds the saved handoffs oldest first and keeps the project's mode; `setMode` to `shadow` makes every accepted v1 save also fold into the ledger and be compared (`on` is the next section); `status` is the comparison. `behindBy: 0`, `failed: 0`, and `diffCount: 0` on the latest checks is a zero shadow diff. `expected` lists differences the design chose (a person's constraint a snapshot left out, a source it stopped citing, an approval whose capture is no longer pinned) and does not count. A constraint an agent reported and a later save left out is retired, because agents stopped seeing it with that save; in mode `on` an omission retires nothing. A `failed` check names the revision the ledger could not fold and is retried on the next save; the v1 save is never affected. Since slice 4a the fold continues from a stored checkpoint, so `status` also reports `checkpoint` (`current: true` means the next save replays nothing; a ledger folded by an older version replays once, on its next save or backfill, and `backfillProject` reports that as `replayed`), and only the latest 200 revisions' checks are kept, so `checked` counts at most 200.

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

`setMode` to `on` is refused, with every reason in the answer, while the ledger is behind or ahead of the saved handoffs, one of the newest 20 shadow checks failed or differs, no shadow check exists for a project that has saves, the ledger cannot take a call, the ledger does not hold the approval of a decision a person pinned (resume and save once), or a ledger folded by older code would bring back constraints a later save left out (run `rebuildProject`, below). Fix what it names (usually: `setMode` to `shadow`, `backfillProject`, read `status`) and run it again. Saves made in `on` write no shadow checks; `status` still shows `revision`, `headRevision`, and the checkpoint.

If older code folded a saved revision wrong, `backfillProject` does not go back to it. With the mode `off`, `npx convex run --prod ledger:rebuildProject '{"userId":"user_…","projectId":"…"}'` deletes the project's ledger rows and folds its saved handoffs again from the first. The handoffs are untouched. It refuses before deleting anything if a revision is missing or unreadable, a save in mode `on` contains data the snapshots cannot restore, or the project exceeds 500 saved handoffs or 4,000 ledger operations. If a constraint is absent from the latest save and these limits prevent verifying why, the switch stays off until the history can be checked.

To go back, run `setMode` to `shadow` (the ledger keeps following saves) or `off` (it stops). Both always work, and the answer's `note` says what a v1 reader now sees: the rows saved in `on` are windows of the writer's branch, so a v1 reader, and `hypher resume` while the mode is not `on`, sees the last writer's window (at most 8 decisions and 8 constraints, that branch's workstream only), which parses as any handoff does. Everything else stays in the ledger and in no row. Do not clear a ledger that was in `on` and fold its rows again: they are windows, not snapshots, and the backfill refuses a project in `on`. To go to `on` again after saves made in `off`, set `shadow` or run `backfillProject` first.

A refused save or resume in `on` carries a `code`: `ledger-out-of-step` (the ledger and the saved rows are at different revisions), `corrupt-log`, `ledger-full` (a replay of more than 4,000 ops), `too-large`, `ops-refused`, `fold-failed`, or `window-invalid`. Read the error, then `status`, and set `shadow` if the project must keep saving while it is looked at.

### Other agents at work

An experiment, built and tested offline only. In mode `on`, the note a resume serves can hold two more lines, written by `shared/otherWork.ts`:

- `Same branch:` another agent was seen on the reader's branch in the last 2 hours. If it saved and then stopped, or its session ended (with a save or without one), that is an ordinary handoff: the line only says to fetch before a push. Nothing is said when the reader already has the files of that save and of every later sign of that agent, because then there is nothing to fetch. If Hypher does not know which files a later sign had, the line stays. If it was active 2 minutes or more after its save, or never saved, it may still be working: the line asks the reader to read the newest commits first.
- `Other work:` up to five other branches where an agent was seen in the last 24 hours, newest first, each with its saved goal and next action. If writers disagreed and nobody has settled it, the line says so and names up to three of each. A branch nobody saved shows up to three changed file names instead. If the Goal and Next in the note belong to one of those branches, the line says so.

Both lines are for the agent. They tell it to raise the matter with the user only when the work really overlaps. They get the room that rules, disputes, and decisions leave, so in a full note fewer branches are listed, or none. Only the line about an agent that may still be working on the branch always stays.

An agent is seen when it saves, when its hooks send a checkpoint, or when it loads a handoff. Every accepted write counts as a save, also one that keeps the goal and next action; the resume reads the newest 20, and a person's approval is not an agent. A receipt in mode `on` now keeps the branch, which every resume already sent. A checkpoint row now carries `recent`: which agents wrote to that branch in the 24 hours before its last checkpoint arrived, and which files they named in the 2 hours before it. The lists stay until that branch's next checkpoint arrives. Without them, one agent's checkpoint would hide the other's. The note still drops an agent 24 hours after it was seen. No new data leaves the computer. A branch or agent name that looks like a secret is never shown to another agent. Entries leave the list by age alone, so a merged branch can stay for up to a day.

The lines inform and never block. They cannot help an agent that is already running, because it reads the note only when it starts or resumes. An agent that does not use Hypher is never listed. A client that gives no name is stored as `agent`, which can be the reader itself, so it is left out on the reader's branch and shown as "an agent" elsewhere. A reader that gives no name is told about named agents on its branch, with a note that one may be its own earlier session. Hypher records an agent's name and not its session, so it cannot show two sessions of the same agent on one branch, and an entry can be the reader's own earlier session.

### Work nobody saved

A resume adds `Last checkpoint: … not sealed` when the branch's checkpoint is newer than its last save and holds something the save does not: other files, a commit, or a check (`checkpointAfterSave` in `convex/lib/handoffRows.ts`). A save names uncommitted files by the hash of all files, and committed ones by the commit. A branch with no save of its own is compared with the save it is shown.

The server keeps one checkpoint per branch. A session that changes nothing does not take the place of the one that did, so the note still says which agent left the files, when, and which check was failing (`afterCheckpoint` in `shared/handoffCheckpoint.ts`). That also holds when a session opens the same files at a new commit, because it did not make that commit. The results of both sessions are kept. The note shows the last result of each command, failures first, and a pass only for the files it ran on (`checksOf`).

Two limits:

- The server cannot tell commits a session pulled from commits it made. So after a pull, a session that does nothing and ends is reported too, as a checkpoint with no uncommitted changes.
- A check carries the time of the computer that ran it. If that clock is slow, a check run soon after a save can look older than the save, and is not reported.

## Decision ledger: `record_ops` and `read_ledger` (M2 slice 5)

Built and unit-tested through the real route handlers and the real Convex handlers on the strict in-memory database; not deployed, not run on `hypher-demo`, not recorded. Both work only for a project whose ledger mode is `on` (see the section above). Everything an agent does today is unchanged: it still resumes with `prepare_handoff` and saves with `post_agent_event` (a proposal) or `hypher seal`. The CLI moves to `record_ops` in slice 6.

**Who may use them.** The same callers as every agent write: an API key (`Authorization: Bearer hyp_…`), an OAuth token, or a signed-in session, on the project the caller owns and the repository a person linked to it. Both are rate limited (`record_ops` 60 an hour, like a save; `read_ledger` 120 an hour). An agent learns they apply from the note: a project whose ledger is on has the line `Ledger: on for this project.` in its handoff note and Builder Brief, and the tool descriptions and the MCP instructions say to ignore the two tools otherwise. A project whose first save will start a ledger counts as `on` ([New-project defaults](#new-project-defaults)): its handoff note has that line at once, and its Builder Brief has it as soon as the ledger holds something. Called on a project in `off` or `shadow`, `record_ops` writes nothing and answers `ledger-not-on` with a plain message, and `read_ledger` answers `ledgerOn: false`.

### `record_ops`

One call, up to 50 ops, applied together in one transaction. On the hosted MCP server it is the tool `record_ops`; over HTTP it is `POST /api/agent/events` with the call nested under `recordOps` (the event's own `repo` is a string, which is why):

```sh
curl -sS https://www.hypher.app/api/agent/events \
  -H "Authorization: Bearer $HYPHER_API_KEY" -H "Content-Type: application/json" \
  -d '{
    "source": "claude-code",
    "recordOps": {
      "baseRevision": 16,
      "repo": { "repository": "litterthanlit/hypher-demo", "branch": "main", "commit": "<git rev-parse HEAD>", "dirty": false },
      "ops": [
        { "type": "decision.add", "text": "Use the hosted ledger for saves", "reason": "Two agents can write at once" },
        { "type": "seal", "nextAction": "Read the ledger back" }
      ]
    }
  }'
```

- Input (the tool takes these at the top level): `source` (the writing agent, required), `baseRevision` (the revision you last read; it may be behind the head, never ahead), `repo` (a fresh `currentRepo` of your branch), `ops`, and optionally `projectId` (by default the project linked to `repo.repository`) and `idempotencyKey` (by default a hash of the base, the branch, and the ops). Ops are the section E list of the design: `decision.add`, `decision.supersede`, `decision.retire`, `decision.amend`, `decision.approve`, `constraint.add`, `constraint.retire`, `task.upsert`, `task.drop`, `blocker.add`, `blocker.resolve`, `evidence.record`, `seal`. Text is at most 280 characters; a secret or a `FILL:` placeholder refuses the call; a malformed known op refuses the whole call; an op type the server does not know is kept in the log and not applied.
- Answer: `{ ok, code: "recorded" | "already-recorded", replay, revision, headRevision, idempotencyKey, matchedProjectId, matchedProjectName, branch, handoffId, eventId, results, counts, ask }`. `revision` is the base for your next call. `results` has one entry per op, in order: `{ index, type, status, id?, subject?, note?, reason?, ask? }` with `status` one of `applied`, `merged` (the same text was already there; `id` names it), `noop` (nothing changed, or what you wrote is not in force; `note` says why, for example a replacement for a decision the user already retired), `disputed` (`subject` is the item in dispute and `ask` is what to ask the user; an op that leaves its own claim contested is `disputed` to the writer who made it, not only to a later reader), `refused` (`reason`), or `unsupported`. `counts` totals the six; `ask` lists each question once. A refusal is `{ ok: false, code, error }` with `invalid`, `key-reuse`, `wrong-project`, `unmatched`, `ledger-not-on`, `ledger-out-of-step`, `ledger-full`, `too-large`, `corrupt-log`, `fold-failed`, `pending-replacement`, or `window-invalid`, and nothing was written. `pending-replacement` means a decision the owner approved or wrote already has a waiting replacement that this call would lose; the error says what to do.
- Each accepted call is one revision: a log row per op, the folded rows, the checkpoint, the ledger row, the `handoffs` row of that revision (the window of the call's branch, which an installed CLI reads and a v1 save is based on), and one writeback in Pulse. An identical retry (same key, same body) returns the original answer and writes nothing; the same key with another body is refused.
- **Origin and approval are the server's.** Every op is an agent report: a request that names `origin`, `status`, `approved`, `approvedBy`, `approval`, `human`, `standing`, or `verifiedCaptureRef` is refused with the reason, and so is any other field the request or an op does not define (`actor` included: the log records the agent from `source` and the client from the user agent). `decision.approve` is applied only when the capture it cites is the user's, filed into this project, not archived, stale, or kept out of packets, pinned as a decision by a person in the web app, and says what the decision says (the rule a v1 save uses for a newly approved decision). Case, spacing, a `Decision:` label and a final full stop may differ. Otherwise the op is `refused` and says why. No tool and no route lets an agent pin a capture.
- **One yes.** When a call records decisions that wait for the user, `ask` also holds a link to `/approve/<projectId>/<ids>`, one link per ten decisions. The page shows the exact words, the reason, what they replace and which agent suggested them. The signed-in owner presses Yes or No once for all of them. Opening the page changes nothing, no API key can answer it, and an answer to words that have since changed is refused. A yes pins the words and approves them. A no retires the suggestion and leaves an approved or human-sourced decision it would replace in force. It can carry a reason, typed in an optional box beside the button, and [the note gives both to the next agent](#what-changes-in-the-note-and-the-brief-mode-on-only). A reason that looks like it holds a secret is refused and nothing is saved. An unapproved suggestion it replaced was already out of use and stays out. When two suggestions would replace the same decision, the page asks which one, and a yes to one drops the other. The link needs mode `on`. A replaced or retired pin cannot approve another suggestion, even alongside an unrelated current pin. The ledger refuses `decision.approve` and treats those words in a v1 save as a suggestion. In `off` or `shadow`, a save can carry a settled approval but must use a fresh pin to bring back a replaced decision. Its old capture stays pinned for historical replay. Earlier captures replaced before the server tracked pin use can lack that history. An agent that controls the owner's signed-in browser could still press the button.
- Size: the MCP route takes bodies up to 25,000 bytes and `/api/agent/events` up to 50,000; keep a call under that (fifty ops of full-length text will not fit the MCP route).

### `read_ledger` and `GET /api/cli/ledger`

The same answer on the MCP server (all three callers) and over HTTP for the CLI (an API key):

```sh
curl -sS "https://www.hypher.app/api/cli/ledger?repository=litterthanlit/hypher-demo&branch=main" -H "Authorization: Bearer $HYPHER_API_KEY"
curl -sS "https://www.hypher.app/api/cli/ledger?repository=litterthanlit/hypher-demo&section=items&limit=50&cursor=s:17" -H "Authorization: Bearer $HYPHER_API_KEY"
```

- Query: `repository` (owner/repo) or `projectId`; `branch` (your branch: its workstream is listed first and the note is written for it; by default the most recently active workstream); `section` (`all`, `items`, `disputes`, `workstreams`); `kind` (`decision`, `constraint`, items only); `includeRetired` (items only); `cursor` and `limit` (a page of one list; `limit` is at most 100, 25 for workstreams).
- Answer for a project in mode `on`: `{ ok, ledgerOn: true, mode: "on", revision, branch, counts, note?, items?, disputes?, workstreams? }`. `section: all` (the default) returns the budgeted note (`note`: constraints first, open disputes, decisions the user approved or wrote, what they turned down, then decisions agents reported, the latest of each first, with `N more` lines that name this route) and the first page of each list. Each list is `{ total, returned, next, list }`; a `next` value continues that list with `section` and `cursor`. Items are newest first by position in the log, so a cursor (`s:<seq>`) keeps its place when new items arrive; disputes and workstreams use an offset cursor (`o:<n>`). Retired items are left out unless asked for; nothing is dropped to make room, only paged. With `includeRetired`, a decision the user turned down has `rejected`, holding their `reason` when they gave one.
- Answer for any other project: `{ ok: true, ledgerOn: false, mode, message }` and no lists. If the ledger and the saved rows are apart, or the ledger cannot be folded, the answer is a refusal (`ledger-out-of-step`, `corrupt-log`, …) and says so: it never answers from the last window.

### What changes in the note and the Brief (mode `on` only)

`get_project_context`, `prepare_handoff` without a destination, and `GET /api/projects/<id>/agent-context` show the ledger's budgeted note in place of the last window's packet, for the most recently active workstream, and leave out the revision diff (consecutive rows may be different branches' windows). `prepare_handoff` with a destination (a resume) shows the same note for the caller's branch; the structured result is still the v1 window an installed CLI parses. If the ledger is on and cannot be read, the Brief says so, keeps the window, and labels it as a window. Every other project's Brief, note, and tool text is byte-identical to before (`src/lib/ledgerBriefParity.test.ts` against `shared/fixtures/mcp-text-modes.golden.json`, recorded before this slice).

**What the user turned down.** After the decisions the note lists up to ten suggestions that the user rejected or retired, the ones with a reason first, then the newest, and counts the rest:

```text
Rejected or retired by the user (do not propose or build these again unless the user asks): "Refill with setInterval", because Leaks a timer per key. "Keep a sliding log" (no reason given).
```

A reason is one the user wrote, or one they read and confirmed in the browser after `hypher retire --reason`. What Hypher records for a press without one is never shown as theirs. The list leaves out what an agent retired, what another decision replaced, rules, a decision the user had approved or written and then ended for any reason, and a retirement that only follows an edit, a move or a deletion of the capture behind it. An idea leaves the list once the user stands behind the same words, as a decision or a rule. It comes back only for a no given after they stopped. When several entries have the same words, the last answer counts. If an agent records the same words again, that item says `the user rejected or retired this before`. Only the same words match. Case, spacing, a `Decision:` label and a final full stop may differ. Rejections saved before this existed are listed too. An idea never makes the note shorten a rule, a task or a decision.

**What is new to your branch.** The note marks what the user decided without the last agent on your branch knowing, because the code there may not follow it yet:

```text
d-2: Store lower case (approved; pinned decision; new to this branch, from feat/store), because Cheaper to match.
d-1: Search by phrase (approved; pinned decision; approved since this branch's last save), because Users ask for it.
```

The first is from another branch. The second is your own branch's suggestion, approved after its last save. A decision or constraint the user wrote has the first mark without a branch name, and so does an idea they turned down. An agent report has none. The marks count from what the last agent had read before it saved (`baseRevision`), so a decision approved while it worked is marked too. They go once an agent that has read them saves a change on the branch. A v1 save that changes nothing clears none, because nothing records what its writer had read. A branch with no workstream of its own yet has no marks, even if an agent recorded a decision there. A decision approved before this existed counts as old as its words, so a mark can be missing.

### Owner steps after the merge

Vercel's production build deploys Convex and then the site from the merge commit; do not deploy by hand. `hypher-demo` is already in mode `on`. With `$HYPHER_API_KEY` set to a key for the project's owner (a placeholder here; never paste it into a chat or a commit):

```sh
# 1. The read route: ledgerOn true, the revision equal to headRevision, a note that says "Ledger: on for this project."
curl -sS "https://www.hypher.app/api/cli/ledger?repository=litterthanlit/hypher-demo&branch=main" -H "Authorization: Bearer $HYPHER_API_KEY"
# 2. One record_ops call (the curl above, with baseRevision set to the revision step 1 gave): expect code "recorded", revision + 1, each result "applied".
# 3. The Brief: the same note, with the new item in it. Through an agent, get_project_context; or as a signed-in user, GET /api/projects/<projectId>/agent-context.
# 4. Section F row 14: two simultaneous calls on one project lose no op (see below).
```

### Section F row 14: two simultaneous HTTP calls (owner script)

`script/ledger-concurrency-check.mjs` reads the ledger, refuses to go on unless the project's mode is `on`, fires two `record_ops` calls at the same moment (each adds one open task to your branch's workstream, both based on the revision it read), reads the ledger back, and checks that both tasks are there and that the two calls got two new, different revisions. Then it drops the two tasks (`--keep` leaves them). It is a dry run unless you pass `--execute`: the dry run makes one read and prints the two calls. The key comes from an environment variable and is never printed. Run it from a checkout of the project's repository, on a Convex dev deployment or on `hypher-demo`; not from a cloud agent.

```sh
export HYPHER_API_KEY=hyp_…   # a key for the project's owner
node script/ledger-concurrency-check.mjs --repo litterthanlit/hypher-demo                      # dry run: reads, prints the two calls
node script/ledger-concurrency-check.mjs --repo litterthanlit/hypher-demo --execute            # fires them
node script/ledger-concurrency-check.mjs --repo litterthanlit/hypher-demo --base-url https://<dev-site> --execute
```

It exits 0 with `PASS: both ops landed, as revisions N and N+1`, 1 with `FAIL` naming the op that did not land, and 2 when it refused to run (mode not on, no key, bad arguments, no answer). Its unit tests run it against a local fake server and against the real route handlers on the in-memory database; neither is the row 14 proof, which needs a real deployment.

## Decision ledger: the CLI (M2 slice 6, `@litterthanlit/hypher-cli` 0.2.0)

Built and rehearsed (`npm run baton:rehearse`, check `parallel`, on a stub made from the same shared code); not released, not run on `hypher-demo`, not recorded. M2's proof (section F row 15, two real sessions) is not met.

**What the server adds.** One field. In the structured answer of `prepare_handoff` (the MCP tool, which is what the CLI calls), `ledgerNote` is the ledger's budgeted note for the caller's branch, present only for a project in mode `on`. The text already carried that note; the field is the signal, because an installed CLI never updates itself and must not learn that the ledger is on by reading prose (an agent's own text can say anything). Every other project's answer is as it was: the key is absent, and `shared/fixtures/v1-modes.golden.json` and `mcp-text-modes.golden.json` pass unedited.

**What the CLI does with it.** `typeof ledgerNote === "string" && ledgerNote !== ""` and nothing else. The resume keeps `state.ledger = { on, labeledBranch, branch }` beside `baseRevision` in the worktree state (unset in every other mode, so that file is byte for byte what 0.1.8 wrote), shows the note with its own changes (the server's "Tree: not checked here" line becomes the local truth check; the tools line says how to acknowledge, names `seal` instead of `record_ops`, and says once how to read what was cut, instead of an HTTP route on every cut list; the checkpoint line goes before `Next:`), and asks Hypher for nothing extra at session start. Up to CLI 0.6.1 the acknowledge hint is at the end of `Next:` and `hypher resume --full` is on the tools line. A project that starts a ledger sends the field at revision 0, so its first save goes through `record_ops` too. Any other project with no handoff saves its first one the v1 way.

**`hypher seal` becomes one `record_ops` call**, `{ source, projectId, baseRevision, repo, ops }` with no key (the server derives one from the base, the branch, and the ops; the session label and the checks' times are stamped to the minute, so an identical retry within the minute replays). The ops, in the order of the v1 diff: `decision.add` or `decision.supersede` (the session is the source), `constraint.add`, then `seal` (`goal` only when given, or the goal of the workstream the note showed when this branch had none yet; `nextAction`), then `task.upsert` for `open`, `unverified` (`completed` wins over both for the same words), `blocker.add`, `evidence.record`, then any raw `ops`. Checked on this computer first with the ledger's own `parseLedgerCall`: secrets, `FILL:`, lengths, 50 ops, and the request's size (25,000 bytes); a refusal is in plain words, names the item, and sends nothing.

- **Lists are additive.** Leaving a line out of `completed`, `unverified`, `open`, or `blockers` removes nothing. A task is closed by listing it under `completed`; a decision is replaced by `replaces` (a `d-3` ID, used as is, or its words, resolved with one `GET /api/cli/ledger?section=items&kind=decision&limit=100` only when needed; `D1` numbers are refused with a hint); a new goal moves the branch's old lists out of the note. Anything else is a raw op.
- **`open`** lists tasks that are still open. **`ops`** is a list of raw ledger ops (`decision.retire`, `decision.amend`, `decision.approve`, `constraint.retire`, `task.drop`, `blocker.resolve`, and any type a later server adds). Both are refused with a plain line, and nothing sent, for a project whose ledger is not on.
- **The answer** starts `Saved ledger revision N for "name" (branch B): 3 applied, 1 merged, 1 disputed. Memory did not transfer code.`, then one line for each op that was not simply applied (unknown statuses are printed as they come), then any dispute as `Ask the user: …`. An approval link has its own line. Share it once if the user made the choice in chat or needs to decide. Keep implementation details you chose quiet. The CLI adds a line when other changes landed (`revision > base + 1`). It exits 0 for an accepted call. The question comes from the answer itself: the second of two sessions that replace the same decision, or that retire one and replace it, is told `disputed` with the question to ask, because the server answers `disputed` for any op whose result leaves its replacement, or the subject it claims on, contested (the first writer is still `applied`). The CLI reads nothing after a save.
- **Falling back.** If the answer is `code: "ledger-not-on"`, or a JSON-RPC unknown-tool error, the same seal is a v1 save with the stored window as the base. If an ops save already moved this session on (`state.ledger.windowStale`), it says to resume first instead. Hypher being down and a refusal by the ledger (`ledger-out-of-step` and the rest) are final: nothing was saved, and Hypher never writes around the ledger.
- **`hypher resume --full`.** In a project whose ledger is on: the note, then the active items, the decisions the user turned down with their reasons (after 0.6.1; `includeRetired=true`), disputes, and workstreams in pages of 100 (`GET /api/cli/ledger?section=…&limit=100&cursor=…`, up to 20 pages a list), one line each; `--json` adds `ledger`. In any other project: the same requests as `hypher resume`, with the note uncut.

**Off and shadow are unchanged,** and that is a recording, not a claim: `packages/hypher-cli/test/fixtures/cli-0.1.8-v1.golden.json` was recorded by `test/v1Parity.mjs` on the tree before this slice (its header names the commit) and covers resume (none, ready, rejected, unavailable, read-only, a cut note), seal (first, replaces, evidence, stale, a secret, an old server refusing evidence), the hooks, `resume --json`, and the bridge. `test/v1Parity.test.mjs` plays it again and compares every request's route and body, all printed text, and the state file. The one declared difference: a cut list in the note says `(N more: run \`hypher resume --full\`)` where it said `run \`hypher resume\`` (that command printed the same cut note). The Hypher server's own text keeps its old words. `--help` and the bridge's `tools/list` schema are not compared; they only grew.

**Release order.** Merging deploys the field with Convex and the site; release 0.2.0 after the production deployment is Ready (`packages/hypher-cli/RELEASING.md`). A 0.2.0 that runs against a server without the field saves the v1 way, which works and does not use the ledger.
