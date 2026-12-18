# Review one small PR

This [private trial](../../docs/PLAN.md#2-review-one-selected-pr) asks a fresh Codex reviewer to check a change against your original brief. Optionally have the same reviewer check a later fix. You get a local answer and decide what to share. Nothing is posted to GitHub or sent to the implementer.

## Try it

Use a **trusted checkout** on an awake Mac with Git, Node 22, the repo dependencies, GitHub CLI signed in and Codex CLI signed in with ChatGPT. Tested on Codex CLI 0.161.0. Use a trusted copy of this command even when reviewing a change to Hypher itself. Never switch to the proposed branch to run it.

From the repo root, install the locked dependencies if needed with `npm ci --ignore-scripts --no-audit --no-fund`. For an offline check, run `node --test prototype/pr-review/*.test.mjs`.

For a live review, use an open, same-repo GitHub PR with a matching HTTPS or SSH origin. Fetch the branches with Git first if their history is missing. From that trusted checkout, use the absolute path to this script if it lives elsewhere.

```sh
node prototype/pr-review/cli.mjs start --pr https://github.com/OWNER/REPO/pull/NUMBER
```

1. Enter one line each for the original request, constraints (including relevant approved decisions), and a local label for the implementer. Leave out secrets, source and author explanations. Stop if requirements are missing.
2. Check both commits, the files, and what the provider will see. Type `review` once to approve one static review. Anything else stops before dispatch.
3. Save the printed review ID. Inspect the cited changes and limitations. **Assisted** means the builder owns the next step. The label cannot address a session or prove a receipt. Share only a summary and references you approve, and count that relay.

```sh
node prototype/pr-review/cli.mjs status REVIEW_ID
node prototype/pr-review/cli.mjs cancel REVIEW_ID
node prototype/pr-review/cli.mjs delete REVIEW_ID
```

Status checks GitHub again for a completed assessment. A changed or unavailable PR makes the answer historical. Cancel from a second terminal to stop pending work. A late answer cannot replace a cancellation. Already submitted usage or data cannot be recalled. Delete removes a finished, paused or cancelled local record.

## Watch one fix

```sh
node prototype/pr-review/cli.mjs start --pr https://github.com/OWNER/REPO/pull/NUMBER --watch
```

**Only approve non-sensitive work.** This option binds a persistent Codex thread. Codex retains the session, including the source it reads. Deleting the Hypher record does not delete the Codex session. Check the displayed model and files before confirming. The grant lasts 15 minutes and allows the initial review and at most one recheck. Keep the terminal and Mac awake.

If the initial review finds issues, the process checks GitHub about every 15 seconds. Push a normal descendant commit on the same PR, keeping changes inside the original files. The helper can fetch that exact commit into the local Git object database without switching branches. It checks GitHub checks and statuses for the commit before each review. These are point-in-time observations. Actual test execution, merge, delivery and release remain separate and unverified.

On the next eligible push, the original findings become historical. The same Codex thread checks each issue against the new source. Look for each original ID with **fixed**, **open** or **unclear**. A fix needs a reference to the current file. Restored lines still count, even when the file disappears from the PR diff. A removed file with no current reference stays unclear. A clean first review stops immediately. New issues and later pushes need a new assignment.

If interrupted, run `status REVIEW_ID` first. It also compares recorded turn IDs with Codex. Only a **waiting** review can resume polling with `node prototype/pr-review/cli.mjs continue REVIEW_ID`. A waiting record alone cannot tell you whether the process is alive. After an uncertain dispatch, inspect the assigned thread and cancel pending work. No automatic retry or replacement reviewer. A changed base, force push, expanded scope, inaccessible PR, expired grant or conflicting session stops the loop.

## Rehearse one repair offline

Run `node prototype/pr-review/repair-demo.mjs` from the repo root in an interactive terminal. No arguments, sign-ins or API keys. The command creates a temporary local Git repository with two checkout problems. The PR, editor and reviewer are simulated. No source from your checkout is used.

1. Read the proposed change, commit IDs, file, check, roles, deadline and limits. Press Enter to decline. To test approval, type the displayed phrase for **F1**.
2. The helper spends the single attempt before asking the fixture editor to enable guest checkout. The editor can propose just that setting. Only the helper can update the temporary branch. It checks the resulting commit and verifies both branch tips in one Git transaction.
3. Step 3 rechecks both original issues against the new commit. Expect **F1 fixed** and **F2 open** because the expiry was outside the grant. The helper stops and removes the temporary project and private records on normal exit.

This tests local enforcement only. The prompt does not authenticate a person or establish a live host's permissions. **Automatic repair on live PRs is unsupported.** Keep using `--watch` with an ordinary fix from the implementer while [connected verification](../../docs/PLAN.md#4-allow-one-bounded-repair) remains open.

## Scope and limits

- Only small, non-sensitive text changes. Git reads committed blobs between the merge base and PR head. No checkout, tests, builds, PR body, previous verdicts, uncommitted changes or startup handoffs. The whole review stops on unsupported input, including binary files, links, submodules, unsupported names, mode-only changes, more than 20 files, over 200 KiB of blobs, or over 32,000 bytes of numbered JSON. Supply any necessary requirements yourself. There is no base-document discovery.
- The default is one ephemeral Codex session. The signed-in provider processes the brief and both versions of the listed files via one local read-only MCP tool. This consumes plan allowance. No new keys, hosted Hypher project, settings changes, GUI or listening port. Review turns request read-only access and disable user configuration, hooks, shell, web search, apps, plugins and delegation. The trial trusts the installed tools and host policies. Unexpected tool activity, partial reads or incomplete replies invalidate the result.
- Each finding references a requirement and a changed line. IDs belong to this assignment only. References are checked mechanically. A human must still check meaning. A clean static review says nothing about tests, CI or deployment.
- Private records under `~/.hypher/reviews` contain the brief, assignment metadata, timestamps, state and bounded findings. Source and raw event streams are excluded. Secret screening and quotation filters are best effort. Use non-sensitive inputs only. Temporary source copies are removed on normal exit. A hard crash can leave a private `hypher-read-*` directory in the system temp folder. Local deletion cannot change provider retention.
- The default one-off grant expires after three minutes. A hard crash during a record update can leave a lock. A busy or ambiguous record requires local inspection. Neither mode sends a handoff, makes a fix or merges.
