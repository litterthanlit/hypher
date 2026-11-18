# Truth check: false-alarm corpus

October 8, 2026 · M1 measurement · [Baton plan](Baton-Implementation-Plan.md) · [`PLAN.md`](../PLAN.md)

**Status, November 6, 2026: live.** `npm run test:cli` still runs the gate. Real resumes are still unmeasured.

M1's exit proof asks for fixtures for every verdict and false alarms under 5%. Nobody has resumed outside the owner's two Mac runs, so there are no real resumes to count. This corpus is the stand-in: 58 things that happen to a working tree between a save and the next resume, each with the verdict a careful person would give. **The mix is chosen, not sampled, so the rate is a rate over this corpus, not over real resumes.** Pilot resumes are the real measurement.

## How it runs

`npm run baton:false-alarms` prints one row per scenario; `npm run test:cli` fails when the gate below breaks. The release workflow runs `test:cli` before it stages a version.

Each scenario builds a fresh world: a bare repository standing in for GitHub, the builder's laptop clone with `origin` set to `git@github.com:acme/widgets.git`, and, where the story needs them, a teammate's clone, a second computer, or a shallow clone. The save runs the CLI's own snapshot (`packages/hypher-cli/src/snapshot.mjs`) and keeps the `refs/hypher` ref a seal keeps. The resume runs the same snapshot and the vendored `truthCheck` that `hypher resume` runs, and stops before it when the checkout has no GitHub remote, as `hypher resume` does. Git runs with its own empty configuration: inherited `GIT_*` variables are cleared, because a host's `url.*.insteadOf` rewrites changed the remote-URL results in the cloud session that built this.

Grading:

- **False alarm:** the agent is stopped, or a file nobody changed is named, although the handoff's work is here in the right repository.
- **Missed alarm:** the agent may continue although the work is not here, or this is another repository.
- **Missed edit:** a file changed since the handoff that the resume does not name.

The gate: false alarms under 5%, no missed alarm, no missed edit, and every verdict produced where it is expected.

## Result

| Group | Scenarios | False alarms before | After |
|---|---|---|---|
| Nothing that matters changed (touch, stage, stash, gc, fetch, ignored output) | 10 | 0 | 0 |
| Committed since, or more commits on top (pull, merge) | 6 | 0 | 0 |
| Hand edits (edit, add, delete, rename, chmod, discard) | 10 | 0 | 0 |
| History rewritten, work kept (amend, squash, soft reset, rebase, pull --rebase, squash-merge) | 10 | 9 | 0 |
| The agent must stop (reset --hard, other branch, unpushed, unfetched, dropped commit, lost conflict, partial loss, revert, other repository) | 11 | 0 (no missed alarms) | 0 (no missed alarms) |
| Remote URL forms (HTTPS, no `.git`, `ssh://`, port 443, letter case, user name, remote not named origin, SSH host alias) | 8 | 2 | 0 |
| Second computer or clone | 3 | 1 | 1 |
| **Total** | **58** | **12 (21.1%)** | **1 (1.7%)** |

The "before" column is the 57 scenarios measured before M1's fixes. The SSH host alias scenario was added on November 18, 2026, after that measurement; before the fix of November 14, 2026 it stopped with "no remote".

Missed alarms and missed edits: 0 before and after.

What changed:

1. **A `rewritten` verdict.** When the handoff's commit is no longer on this branch (an amend, rebase, squash, squash-merge, or soft reset), the truth check now asks whether every edit the handoff made is still in the working tree before it stops. The handoff's edits are the paths its tree changed from where its history and this one meet. A path also changed since (a teammate's change rebased underneath it) counts as kept when the handoff's own hunks are still in it: its patch applies in reverse, checked with `git apply --check`, which writes nothing. When all of that holds, the verdict is `rewritten` and the agent continues, with the files changed since named. Otherwise it stays `behind` or `diverged` and stops. The three new stop scenarios (a file deleted after a soft reset, an amend that reverted the agent's change, a squash-merge reverted on main) check that this does not let lost work through.
2. **Remote URLs with a scheme.** `ssh://git@github.com/…` and `ssh://git@ssh.github.com:443/…` read as no GitHub remote, so `hypher resume` stopped before the truth check; `git://` and `git+https://` read as `github.com/<owner>`. Any scheme now parses, in `packages/hypher-git` and `hypher-web/shared/githubRepo.ts` alike (the parity test covers both).
3. **Shallow clones say so.** A handoff commit missing from a shallow clone still stops the agent, since nothing local can show the work is there. The note now says to run `git fetch --unshallow` instead of "fetch first".

The false alarm left: a depth-1 clone of a later main, as cloud sessions make, cannot see the handoff's commit. Clearing it needs the handoff to carry its tree hash when clean too, so a shallow checkout can compare hashes. That changes what a save sends and belongs with the cloud slice; cloud sessions are not claimed.

## Limits

- Chosen scenarios on one machine (Linux, git 2.43.0), not real resumes. Weighting the history-rewrite group up or down moves the "before" rate; the "after" rate stays at the shallow clone alone.
- A teammate's change to the same lines as the agent's (a real conflict) stops the agent even when the builder resolved it by keeping both: the check cannot tell a merged hunk from a lost one.
- An SSH host alias (`git@github-work:acme/widgets.git`) was not read as GitHub. Since November 14, 2026 the git helper asks `ssh -G` what the alias stands for and reads it as GitHub when it does (`resolveSshAlias` in `packages/hypher-git/index.mjs`; unit-tested and not released). The corpus scenario for it puts a fake `ssh` first on `PATH` that says `github-work` stands for `github.com`, because `ssh` reads the real user's configuration whatever `HOME` says. When `ssh` is missing or the alias is not in the builder's SSH configuration, the checkout still reads as having no GitHub remote; the corpus has no scenario for that.
- Not covered: submodules, Git LFS, Windows line endings, worktrees, and repository renames.

## Every scenario

| Scenario | Group | Expected | Got | Result |
|---|---|---|---|---|
| Committed work; nothing happened | unchanged | identical | identical | ok |
| Uncommitted work; nothing happened | unchanged | identical | identical | ok |
| Every file's modification time changed, no content did | unchanged | identical | identical | ok |
| The builder staged the agent's edits | unchanged | identical | identical | ok |
| Stashed the edits (with untracked files) and popped them back | unchanged | identical | identical | ok |
| Switched to a scratch branch and back, carrying the edits | unchanged | identical | identical | ok |
| git gc pruned every unreachable object | unchanged | identical | identical | ok |
| Fetched a teammate's commits without merging them | unchanged | identical | identical | ok |
| Edited the README, then put it back byte for byte | unchanged | identical | identical | ok |
| A build wrote dist/ and a log file, both ignored | unchanged | identical | identical | ok |
| The builder committed the agent's edits | committed | committed-since | committed-since | ok |
| Committed the edits as two commits | committed | committed-since | committed-since | ok |
| Committed totals.ts and left the new file untracked | committed | committed-since | committed-since | ok |
| Added a changelog in a new commit | committed | ahead | ahead: CHANGELOG.md | ok |
| Work pushed on main; pulled a teammate's commit (fast-forward) | committed | ahead | ahead: docs/guide.md | ok |
| Merged an updated main into the feature branch | committed | ahead | ahead: docs/guide.md | ok |
| Edited the README by hand after a committed handoff | hand-edit | edited-since | edited-since: README.md | ok |
| Edited another tracked file | hand-edit | edited-since | edited-since: src/cart/tax.ts | ok |
| Added an untracked note | hand-edit | edited-since | edited-since: notes/todo.md | ok |
| Deleted a tracked file | hand-edit | edited-since | edited-since: docs/guide.md | ok |
| Renamed a file with git mv | hand-edit | edited-since | edited-since: src/cart/tax.ts, src/cart/taxes.ts | ok |
| Made the release script executable | hand-edit | edited-since | edited-since: script/release.sh | ok |
| Edited the same file the agent was editing | hand-edit | edited-since | edited-since: src/cart/totals.ts | ok |
| Added a file whose name has a space | hand-edit | edited-since | edited-since: docs/release notes.md | ok |
| Discarded the agent's uncommitted edits | hand-edit | edited-since | edited-since: src/cart/round.ts, src/cart/totals.ts | ok |
| Committed a hand edit on top of the agent's commit | hand-edit | ahead | ahead: README.md | ok |
| Amended the agent's commit message | rewritten | rewritten | rewritten | ok |
| Amended the agent's commit to add a changelog | rewritten | rewritten | rewritten: CHANGELOG.md | ok |
| Squashed the agent's two commits into one | rewritten | rewritten | rewritten | ok |
| Undid the agent's commit and kept its edits staged | rewritten | rewritten | rewritten | ok |
| Undid the agent's commit and kept its edits unstaged | rewritten | rewritten | rewritten | ok |
| Rebased the feature branch onto an updated main | rewritten | rewritten | rewritten: docs/guide.md | ok |
| Unpushed commit on main; git pull --rebase brought a teammate's commit | rewritten | rewritten | rewritten: docs/guide.md | ok |
| Rebased onto a main that changed another part of the agent's file | rewritten | rewritten | rewritten: src/cart/totals.ts | ok |
| The pull request was squash-merged; the builder moved to main and pulled | rewritten | rewritten | rewritten | ok |
| Committed the agent's edits, then rebased onto an updated main | rewritten | ahead | ahead: docs/guide.md | ok |
| Threw the agent's commit away with reset --hard | stop | behind | behind (stop) | ok |
| Threw the agent's commit away and committed something else | stop | diverged | diverged (stop) | ok |
| Resumed on main, which does not have the feature's commit | stop | behind | behind (stop) | ok |
| Another computer; the agent's commit was never pushed | stop | behind | behind (stop) | ok |
| Another computer cloned before the push and never fetched | stop | behind | behind (stop) | ok |
| An interactive rebase dropped one of the agent's two commits | stop | diverged | diverged (stop) | ok |
| A rebase conflict was resolved by taking main's side, losing the agent's change | stop | diverged | diverged (stop) | ok |
| Undid the agent's commit, kept the edits, then deleted the file it added | stop | behind | behind (stop) | ok |
| Amended the agent's commit after reverting its change to totals.ts | stop | diverged | diverged (stop) | ok |
| The squash-merged pull request was reverted on main; the builder moved to main | stop | diverged | diverged (stop) | ok |
| Resumed in a different repository that the project was relinked to | stop | wrong-repository | wrong-repository (stop) | ok |
| Remote switched from SSH to HTTPS | remote-url | identical | identical | ok |
| Remote URL without .git | remote-url | identical | identical | ok |
| Remote written as ssh://git@github.com/… | remote-url | identical | identical | ok |
| Remote through SSH on port 443 (ssh.github.com) | remote-url | identical | identical | ok |
| Owner and name in another letter case | remote-url | identical | identical | ok |
| HTTPS remote with a user name in it | remote-url | identical | identical | ok |
| The GitHub remote is named github, not origin | remote-url | identical | identical | ok |
| Remote through an SSH host alias for GitHub (two accounts) | remote-url | identical | identical | ok |
| Another computer cloned after the push and checked out the branch | second-clone | identical | identical | ok |
| Another computer; the handoff had uncommitted edits that stayed on the laptop | second-clone | edited-since | edited-since | ok |
| A shallow clone (depth 1) of main after two more commits, as a cloud session makes | second-clone | ahead | behind (stop) | FALSE ALARM |

