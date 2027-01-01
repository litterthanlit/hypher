# Engineering roadmap

[Hypher](PRODUCT.md) should let a builder connect once and open another
supported agent without repeating the project history. The agent should act
on the right decision, notice changed files and pick up the right task.
A decision takes one yes. Keep routine bookkeeping out of chat.

## Active sequence

**Next · Check the contributor logbook in [#276](https://github.com/litterthanlit/hypher/pull/276).**
Use the existing PR. Make clear what a report saves and who can read it.
A missing report must never delay work, block a save or prompt the builder.

| Order | Work | How to tell it worked |
|---|---|---|
| 1 | Set the direction | The product and this queue describe shared memory. The separate proof product is dropped. |
| 2 | Contributor logbook | A synthetic example identifies the saved fields and storage. Private reports stay out of chat, Git and CI. |
| 3 | Two sessions in one folder | Write the design in the PR first. Have both sessions edit. Saving either leaves the other's work outstanding, including when both use the same tool. |
| 4 | Age of a branch note | Store the time and agent of its last actual save. Another branch, a checkpoint or a human approval can't change that attribution. Leave missing history unknown. |
| 5 | Finished branches | Close one explicitly. Fresh agents stop receiving its old goals. Active branches, history and shared decisions survive. |
| 6 | New project defaults | Trace creation, separate branch notes and one-yes approval in the code. Document what the owner must check in production. Leave behavior and settings alone. |
| 7 | First run | On a clean local copy, install, connect, save, resume in a fresh session and approve. Fix concrete failures and confusing steps. Record what was simulated. |

Work in order. [#274](https://github.com/litterthanlit/hypher/pull/274) is on main,
so steps 3–6 can use its shared code. Safety and correctness fixes on
supported paths can continue outside this queue. The startup notice in
[#267](https://github.com/litterthanlit/hypher/pull/267) informs agents and
never blocks work. Extending it needs separate approval.

Keep each change small and independently reviewable. Follow
[VERIFY.md](../VERIFY.md) and [REVIEW.md](../REVIEW.md). Reproduce bugs with
a failing test before fixing them. Check the final version and address review
findings. Advance the queue when the owner accepts the work.

## What counts as a handoff

- **Same project, right branch.** A new session gets the approved rule and
  reason, open questions and a next step. It compares the note with Git.
  A matching tree doesn't prove that a second agent saved its reasoning.
- **No invented certainty.** Test simultaneous saves, a stale revision,
  a rejected or interrupted save, an unknown author and a branch without
  history. Preserve conflicting work. A checkpoint records file activity.
  Only an accepted save can establish that a note was saved.
- **One human decision.** A proposal remains a proposal until a person
  approves those words for that scope. Check replacement and rejection as
  well as acceptance. Ask about unresolved judgment, never for a recap.
- **Quiet by default.** Count prompts, manual relays and missing context.
  Test offline and unlinked behavior. Be honest about [differences between
  clients](doors/README.md#compatibility-matrix).

## Private pilot

Start with the [installed candidate](EVIDENCE.md#installed-candidate) on a
non-sensitive demo. Verify the exact client, server revision, project mode,
permissions, data sent, recovery, isolation, removal and revocation. Check the
[first action](EVIDENCE.md#continuity-checklist) in a real session before
calling the switch automatic. Keep failures and assisted steps visible.
The [recorded runs](EVIDENCE.md#recorded-runs) cover only their named setups.

Get informed consent and separate authorization before outreach, access,
live trials, production changes, publication or spending. Keep participant
information private. Stop on unintended disclosure, unsafe recovery or an
action without authority. No permission follows from a past trial or this plan.

<a id="known-gaps"></a>**Pilot limits still apply.** Keep a guided first trial
on one Mac and one branch. Step 3 addresses part of [items 09–10](EVIDENCE.md#known-gaps)
(retry and recovery). Verify both before unassisted use. Steps 4–5 address
part of items 11–12 (branch selection across readers). Verify both before
a multi-branch trial. Local tests alone clear none of these gates.

## Release checks

Check a clean install, upgrade, older clients and uninstall. Verify setup,
privacy, rollback and the exact release with the owner. Passing CI doesn't
exercise production. Merging to main can deploy the [web app and Convex](../hypher-web/vercel.json).
[CLI publication](../packages/hypher-cli/RELEASING.md) is a separate action.
Both require an owner's decision.

## Parked work

<a id="first-council"></a>**Council** stays parked. The [guest-access rehearsal](../prototype/council/README.md)
is for reference. The [old trial conditions](https://github.com/litterthanlit/hypher/blob/577bfdc5f5ad38795e62b9eef0155ce073ee4d5b/docs/PLAN.md#first-council)
still apply before any live run. Keep [#251](https://github.com/litterthanlit/hypher/pull/251),
[#252](https://github.com/litterthanlit/hypher/pull/252) and [#253](https://github.com/litterthanlit/hypher/pull/253)
open and unmerged. They change the Convex schema, which deploys on merge to main.

## Parked PR experiments

The separate proof product and its comparison are off the roadmap.
The [old plan](https://github.com/litterthanlit/hypher/blob/577bfdc5f5ad38795e62b9eef0155ce073ee4d5b/docs/PLAN.md)
preserves the experiments and their safeguards. Leave practice PRs and
the private Mac pilot alone. No review, repair or trial is scheduled here.

- <a id="first-change"></a><a id="cloud-baseline"></a>[Practice #221 and acceptance cases](https://github.com/litterthanlit/hypher/blob/577bfdc5f5ad38795e62b9eef0155ce073ee4d5b/docs/PLAN.md#first-change) and the [offline replay](EVIDENCE.md#cloud-review-replay).
- <a id="cloud-trial"></a><a id="practice-brief"></a><a id="proposed-approval-card"></a><a id="stop-and-fallback"></a>[Archived trial, practice brief, permissions and stop procedure](https://github.com/litterthanlit/hypher/blob/577bfdc5f5ad38795e62b9eef0155ce073ee4d5b/docs/PLAN.md#cloud-trial).
- [Past runs, known gaps and developer checks](EVIDENCE.md) remain available for investigation.
