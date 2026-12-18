# Review one small PR

This [Step 2 trial](../../docs/PLAN.md#2-review-one-selected-pr) asks a fresh Codex reviewer to check a change against your original brief. You get a local answer. You decide what to share. Nothing is posted to GitHub or sent to the implementer.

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

Status checks GitHub again for a completed assessment. A changed or unavailable PR makes the answer historical. Cancel from a second terminal to stop pending work. A late answer cannot replace a cancellation. Already submitted usage or data cannot be recalled. Delete removes a finished, paused or cancelled local record. After an interruption inspect status, cancel any pending record and make a fresh decision before spending another turn. No automatic retry.

## Scope and limits

- Only small, non-sensitive text changes. Git reads committed blobs between the merge base and PR head. No checkout, tests, builds, PR body, previous verdicts, uncommitted changes or startup handoffs. The whole review stops on unsupported input, including binary files, links, submodules, unsupported names, mode-only changes, more than 20 files, over 200 KiB of blobs, or over 32,000 bytes of numbered JSON. Supply any necessary requirements yourself. There is no base-document discovery.
- One private temporary directory and one ephemeral Codex process. The signed-in provider processes the brief and both versions of the listed files via one local read-only MCP tool. This consumes plan allowance. No new keys, hosted Hypher project, settings changes, GUI or listening port. The trial requests read-only access and disables user configuration, hooks, shell, web search, apps, plugins and delegation. It trusts the installed tools and host policies. Unexpected tool activity, partial reads or incomplete replies invalidate the result.
- Each finding references a requirement and a changed line. IDs belong to this assessment only. References are checked mechanically. A human must still check meaning. A clean static review says nothing about tests, CI or deployment.
- Private records under `~/.hypher/reviews` contain the brief, assignment metadata, timestamps, state and bounded findings. Source and raw event streams are excluded. Secret screening and quotation filters are best effort. Use non-sensitive inputs only. Temporary source copies are removed on normal exit. A hard crash can leave a private `hypher-read-*` directory in the system temp folder. Local deletion cannot change provider retention.
- The grant expires after three minutes. A hard crash during a record update can leave a lock. A busy or ambiguous record requires local inspection. There is no watcher, persistent reviewer, automatic handoff, fix or merge in this command.
