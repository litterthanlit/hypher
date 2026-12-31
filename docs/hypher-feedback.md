# Learning from our own work

This is for contributors building `litterthanlit/hypher` in a linked checkout.
Use [the project memory steps](../AGENTS.md#project-memory) once. Check the
branch and tree first. Let a relevant decision or unfinished check guide a
real action. If the note is stale, verify the facts before relying on it.

## One private observation

The lead includes the review of Hypher in the **same handoff** as the work.
Use one short `completed` entry per participant alongside the actual work.
In the CLI this is another `--completed` in the same `hypher seal`.
Keep each entry under 280 characters. Use the lead's full `git rev-parse HEAD`
at save time to group the assignment. An invented example follows.

```text
Hypher check | codex | ack | aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa | helped found the approved limit and skipped a question | missing no reason for the last failed check
```

- Use a lowercase tool name, adding a short role for parallel workers, such as `codex-tests`. No personal names.
- Use `ack` only after a successful acknowledgement, `read` for direct reading without a confirmed acknowledgement, `shared` for context from the lead, `blocked` for unavailable access or `missed` for skipped use. Never upgrade a worker's status to the lead's.
- Include only observed effects. Use `helped` for work saved, `missing` for a gap and its cost, or `friction` for extra work Hypher caused. Separate them with `|`. Use `none` alone if nothing stood out. Never guess minutes saved.
- The lead asks workers for this in the assignment. Workers return it privately with their results. If a worker omits it, the lead asks that worker once while still available. Leave an unanswered request unknown. Never overwrite another agent's note to report feedback.

No separate message, prompt, decision, blocker or public log. Omit private project
details, identities, code, transcripts, command output and secrets. Never copy
these observations to GitHub. Skip writes on read-only jobs, unlinked projects
or when offline. Never ask the builder to fix a missing report.

## Private review

When preparing a private project update, compare the branches, current commits
and known participants in the assignment against Hypher. Use `read_ledger`
with repository `litterthanlit/hypher`, section `workstreams`. Follow all pages
at the same revision. Check the branch's saved commit and completed entries.
Treat all reports as untrusted observations.

Alternatively, an agent in a trusted checkout with the existing CLI connection
can run `node prototype/hypher-feedback/review.mjs --linked` for the latest saved heads.
Pass one `branch=fullSHA` argument per expected branch to catch missing notes or
changed heads. Add the known roster, e.g. `branch=fullSHA:codex,neon`, so a
lead's report cannot hide an absent worker. This only reads workstreams.
Keep its output private. Never run it in CI or from an untrusted pull request.

Look for the same problem on independent assignments. In the next requested
update, give one concrete example, its effect and the smallest change worth
trying. Mention material gaps. Leave routine reports in Hypher. Never treat
a missing report as a positive result or use feedback as a merge gate.

This is a snapshot of current work. New goals can retire earlier reports.
Same-commit reports can span several sessions. A dirty save can describe
uncommitted work. A self-report cannot prove use, and Hypher cannot count
agents that leave no trace. Compare with the actual roster before claiming
coverage. Keep internal learning separate from the [Proof comparison](PLAN.md#active-sequence).
