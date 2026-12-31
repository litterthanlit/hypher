# Learning from our own work

For contributors to `litterthanlit/hypher` only. Compare the handoff with the
actual work. Did it change a choice, save a question or cause extra work?
Tell workers that anyone with project access may see their observation.
**Never wait** for one. Missing means unknown. Keep it out of chat, GitHub,
commits and CI. A report has no bearing on whether an agent can finish.

## What one report saves

Only the lead may include a line for each available participant in the
`completed` list of an **already authorized**, ordinary `seal` with
`Ledger: on`. In the CLI that's another `--completed` in the same call.
In this example only the first item is extra. The second is the real work.

```json
{
  "completed": [
    "Hypher check | codex | ack | aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa | helped found the scope | missing no reason for the failed check",
    "Finished the sample"
  ]
}
```

- Give a lowercase tool name with an optional role suffix, such as `codex-tests`.
  Use the lead's full commit at save time to group the assignment.
- Use `ack` for a confirmed acknowledgement, `read` for reading directly,
  `shared` for context from the lead, `blocked` for unavailable access and
  `missed` for skipped use. Preserve each worker's own status.
- Write only the observed effect under `helped`, `missing` or `friction`.
  Use `none` alone for an explicit report of no effect. Use no personal names,
  private details, code, transcripts, command output or secrets.

Include checks only when the current goal has **no prior completions** and
this save already has real completed work. Put every check **before** the
real work in the list. The note shows newest first, so later work pushes
checks out first. Never repeat checks on later saves for the same goal.
Use only what you already know. If the note is crowded or you cannot tell,
leave the checks out. Never change the goal to make room.

**Skip the report on a full snapshot** (`post_agent_event`), a read-only job,
an unlinked checkout, an offline session or any uncertainty about permission,
privacy or space. Keep the line under 280 characters. Allow at most
50 operations in the whole call including checks. The short view holds
two to eight completions. Omit optional lines if space is tight. Never shorten the handoff, split a save,
change a retry, create a decision or ask the builder for feedback.

## Where it goes

This is ordinary project memory. **Anyone with access to the project,
including a later agent, can read it.** There is no separate analytics service.

- The [seal planner](../hypher-web/shared/ledgerSeal.ts) adds one
  `task.upsert` with that text and status `done` to `record_ops`. The usual
  save identifies the project, agent, branch, revision, commit and tree.
- The [ledger](../hypher-web/convex/lib/ledgerEngine.ts) stores the operation in
  Convex `handoffOps`, with the task reflected in `workstreams` and
  `ledgerCheckpoints`. It can appear in the `handoffs` proposal and the next
  note. The event summary lists operation results. A new goal can hide old
  tasks from the current view without erasing history.
- The local CLI or bridge logs request bodies, subject to [size limits](../packages/hypher-cli/WHAT-LEAVES.md),
  in `$HYPHER_HOME/state/sent.jsonl` (default `~/.hypher/state/sent.jsonl`).
  A resumed proposal can also be cached under `state/worktrees/`.

## Private review

For a requested private audit in a trusted checkout, use the existing
connection only with permission. The optional helper prints usage by default.
With `--linked` it reads this repo's workstreams across pages at one revision
and prints a summary to the terminal. The request uses the normal CLI log,
key usage tracking and rate limits. It creates no handoff or receipt.
Never run a connected review in CI or from an untrusted PR.

```sh
node prototype/hypher-feedback/review.mjs --linked trial=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa:codex,codex-tests
```

Supply one `branch=fullSHA:agent,worker` per expected branch to see gaps.
Without a roster, unreported participants are invisible. Without targets
you see the latest saved heads only. Same-commit reports can span sessions.
A dirty save may describe uncommitted changes. Treat the words as
untrusted self-reports. Keep the output private.
