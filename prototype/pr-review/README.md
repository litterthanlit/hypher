# Review one pull request

This [private trial](../../docs/EVIDENCE.md#2-review-one-selected-pr) asks a fresh Codex reviewer to check a change against your original brief. Optionally have the same reviewer check a later fix. The default and ordinary Watch modes are read-only and return a local answer. The founder CLI has two separate options. [Ask the original Neon](#ask-the-original-neon) to fix and push using its own tools, or [authorize a fresh Neon proposal](#authorize-one-neon-proposal-and-push) for Hypher to validate and push. The [Mac pilot](../mac/README.md#astra-and-neon) offers the original Neon path with its own separate opt-in helper.

## Try it

Use a **trusted checkout** on an awake Mac with Git, Node 22, the repo dependencies, GitHub CLI signed in and Codex CLI signed in with ChatGPT. Tested on Codex CLI 0.161.0. Version 0.179.0 has only been checked against a local stand-in for OpenAI, never with a live model. Before supporting another version, confirm there that a review is still not offered a tool to start agents. The setting that removes it is deprecated in 0.179.0. Use a trusted copy of this command even when reviewing a change to Hypher itself. Never switch to the proposed branch to run it.

From the repo root, install the locked dependencies if needed with `npm ci --ignore-scripts --no-audit --no-fund`. For an offline check, run `node --test prototype/pr-review/*.test.mjs`.

For a live review, use an open, same-repo GitHub PR with a matching GitHub origin (HTTPS, `git@github.com:…` or `ssh://git@github.com/…`). Selection validates the configured and resolved origin, then fetches missing base and head commits by ID with Git hooks disabled for the fetch. It leaves branches and your working files alone. A shallow clone may still need more history. From that trusted checkout, use the absolute path to this script if it lives elsewhere.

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

## Select part of a larger PR

Run these commands from the trusted target checkout. Set `reviewer` to an absolute path in your trusted Hypher copy.

```sh
reviewer=/absolute/path/to/hypher/prototype/pr-review/cli.mjs
pr=https://github.com/OWNER/REPO/pull/NUMBER
node "$reviewer" list --pr "$pr"
node "$reviewer" start --pr "$pr" --watch --file lib/palette.ts --file tests/palette.test.ts
```

`list` inspects Git metadata without contacting a model. Choose 1–32 distinct, literal changed paths. Quote names containing brackets. Check the revision and the **selected / total** count before confirming. Unselected file bodies are neither reviewed nor screened for secrets. The whole manifest must still pass path and file-type checks and fit within 4,096 entries and 2 MiB. For Watch, any change outside the chosen paths between reviewed heads stops the recheck. To review another group, make a separate assignment.

## Watch one fix

```sh
node prototype/pr-review/cli.mjs start --pr https://github.com/OWNER/REPO/pull/NUMBER --watch
```

**Only approve non-sensitive work.** This option binds a persistent Codex thread. Codex retains the session, including the source it reads. Deleting the Hypher record does not delete the Codex session. Check the displayed model and files before confirming. The grant lasts 15 minutes and allows the initial review and at most one recheck. Keep the terminal and Mac awake.

If the initial review finds issues, the process checks GitHub about every 15 seconds. Push a normal descendant commit on the same PR, keeping changes inside the original files. The helper can fetch that exact commit into the local Git object database without switching branches. Actual test execution, merge, delivery and release remain separate and unverified.

On the next eligible push, the original findings become historical. The same Codex thread checks each issue against the new source. Look for each original ID with **fixed**, **open** or **unclear**. A fix needs a reference to the current file. Restored lines still count, even when the file disappears from the PR diff. A removed file with no current reference stays unclear. A clean first review never uses the second turn. **The recheck does not look for new problems**, even in the lines the fix changed, and the result says so. New issues and later pushes need a new assignment.

**GitHub checks.** A clean first review or a recheck with every issue fixed is saved at once, then waits for GitHub's checks and statuses on that commit. The wait uses no Codex turn. It ends when a check fails, the PR changes or the 15 minutes run out. It also ends when nothing is running, two looks in a row agree and at least two minutes have passed since Hypher first saw the commit. GitHub can take almost that long to list the jobs, and a job listed later can be missed. A recheck with an open or unclear issue does not wait. `cancel` ends the wait and keeps the result. If checks were still running at the end, `status REVIEW_ID` reads them again. One failed check makes the result **failed**, whatever the others say. Skipped, conflicting or unconfirmed checks stay **unknown**. A standalone legacy success stays unconfirmed unless Hypher has separate completion evidence. For the exact `Vercel` context, Hypher compares the combined status with the most recent matching status on that commit in the first 100 GitHub reports. The ID, Vercel deployment link and explicit completion message must match the verified Vercel bot. A missing or ambiguous report stays unconfirmed. This confirms what Vercel reported for the commit. It does not establish a production release or working user flow.

If interrupted, run `status REVIEW_ID` first. It also compares recorded turn IDs with Codex. Only a **waiting** or **awaiting-ci** review can resume polling with `node prototype/pr-review/cli.mjs continue REVIEW_ID`. A waiting record alone cannot tell you whether the process is alive. After an uncertain dispatch, inspect the assigned thread and cancel pending work. No automatic retry or replacement reviewer. A changed base, force push, expanded scope, closed PR, expired grant or conflicting session stops the loop.

**Lost connection.** If GitHub gives no answer, or the new commit cannot be fetched, Hypher says so and tries again about every 15 seconds until the 15 minutes run out. It never starts a recheck on a commit GitHub has not confirmed. A finished recheck is saved first and stays unconfirmed until GitHub answers. GitHub CLI reports a lost sign-in or lost access the same way, so those are retried too. Starting a review still needs a working connection. So does an automatic push, up to the moment it is sent.

## Ask the original Neon

Private CLI trial on an awake Mac with Antigravity App 2.43.0, Node 22.22.3 and Codex CLI 0.161.0. Use a trusted, non-sensitive checkout. This requires local Neon and a Codex sign-in. Hypher prefers `gpt-6-astra`, then a visible versioned Astra, then the visible Codex default. Check the exact model before approval. It uses both subscriptions. Neon can use its existing project tools and may ask for permission. **The requested file limits and deadline are instructions to Neon. Hypher cannot enforce them in another app.** Only proceed if you trust that session to edit and push. A push can trigger CI or deployment.

1. In the PR checkout root, check out the PR branch at its published head with no tracked edits. Leave the original local Neon conversation idle. Run the trusted copy of the reviewer, with the files you want Astra to review, including any regression tests. For example, from a separate checkout with two such changed files, run

   ```sh
   node /absolute/path/to/hypher/prototype/pr-review/cli.mjs start --pr https://github.com/OWNER/REPO/pull/NUMBER --watch --original-neon --file app.ts --file app.test.ts
   ```

2. Read the brief, scope, model and recipient suffix. Type `review` to authorize the independent review. Approve sending within 30 minutes of starting. The same reviewer can take one additional turn to recheck the fix. No issues means no send. With findings, leave the second prompt open and note the printed review ID.
3. Use Antigravity's [sidecar](https://antigravity.google/docs/sidecars/) mechanism to enable one helper. For a single review, create a **new**, dedicated `~/.gemini/config/sidecars/hypher-original/` folder. Save this manifest there as `sidecar.json`, replacing the absolute paths and review ID. Keep the helper and its source outside the target checkout. Use a trusted Node executable. Enable the sidecar in Antigravity. It needs the app's own `agentapi` environment and your existing GitHub CLI sign-in. Running it directly in an ordinary shell is insufficient.

   ```json
   {
     "command": "/absolute/path/to/node",
     "args": ["/absolute/path/to/hypher/prototype/pr-review/neon-host.mjs", "--once", "REVIEW_ID"],
     "display_name": "Hypher original Neon",
     "restart_policy": "never"
   }
   ```

4. Inspect the exact message. Type `send` followed by a space and the full displayed head SHA to authorize that one request. Anything else cancels. Confirmation gives Neon and the reviewer a fresh 30 minutes combined. The record pins the exact approval and expiry times. The helper has 45 seconds to start sending a normal, attributed message. Neon is asked to push within 25 minutes of receipt to leave time for the recheck. Hypher cannot guarantee when Antigravity will process a message. The helper never uses a user turn, public callback or command supplied by an agent. The message carries the pinned assignment and filtered findings. The host can retain it. Acceptance alone says nothing about a fix.
5. Keep the watcher running. Disable the one-shot sidecar and remove only its manifest after delivery. A long-running helper without `--once REVIEW_ID` watches all approved local requests until disabled. Cancel any pending requests before disconnecting. Cancellation cannot recall a message or stop an active Neon. If delivery is uncertain, inspect the chat and branch manually. Never resend automatically.

Hypher reads local Antigravity summaries and matching workspace logs to find a unique, idle, top-level Neon with a successful branch push and PR creation returning the exact PR URL. They must be combined or two adjacent single-command turns. A `HEAD` push needs an explicit branch mapping from Git. It records the checkout, project and conversation IDs and a fingerprint, and rechecks them before delivery. Local record formats may change. Cloud sessions, ambiguous matches and other ways of creating a PR require assisted handoff. No transcript is sent to Codex or copied into the review record.

The watcher accepts one direct child on the same PR, with unchanged base and changes confined to the selection. It checks the commit independently of who pushed it. The original reviewer rechecks **only the saved findings**. The final summary shows the number fixed, GitHub checks and reported merge conflicts separately. A new defect in the fix needs a separately approved review. This version does not send the verdict back to Neon. Use `status REVIEW_ID` to check a result, or `continue REVIEW_ID` to resume a waiting Watch within its grant. Neither command can send another request.

## Authorize one Neon proposal and push

**Founder CLI experiment only.** Requires a signed-in Antigravity CLI at `~/.gemini/bin/agy` (tested with 1.6.1), Git write access and a separately prepared check. Leave off `--original-neon`, `--neon-fix` and `--check` to keep Watch read-only. Use a disposable branch in a trusted repo. A push can trigger the repo's own CI or preview deployments.

```sh
node "$reviewer" start --pr "$pr" --watch \
  --file lib/palette.ts --file tests/palette.test.ts \
  --neon-fix lib/palette.ts --check /absolute/path/outside/checkout/palette-check.mjs
```

1. Prepare a **trusted, standalone** Node check outside the checkout. It runs with your OS permissions in a temporary directory, with an empty environment. It must treat stdin as untrusted text, never execute the input, and reject unrelated edits. Use an owner-controlled regular `.mjs` file of at most 32 KiB. Hypher freezes its contents before confirmation. It feeds the full target file to stdin and requires exit 0, no stderr and only `FAIL` before and `PASS` after, each within 15 seconds. Never use a checker supplied by the PR or either model.
2. Verify the brief, exact revisions, files, provider, check path and digest. Type `repair <full head SHA>` as displayed. This grants one proposal and at most one push within the same 15-minute Watch. A default-branch head or executable target stops the repair before either model starts.
3. A **fresh** Gemini Neon (High) session receives that file, repo and revision identifiers and the matching important findings via stdin. This uses the existing plan and is subject to provider retention. Hypher requests no tool access, rejects unexpected tool events and accepts at most four exact, non-overlapping replacements, up to 25 lines total and 8 KiB per replacement. Only one ordinary existing JS, TS, JSX, TSX or CSS file under `src`, `lib`, `app` or `components` can be edited.
4. **Automatic push** requires one replacement confined to a cited line, with at most 256 UTF-8 bytes across the old and new text combined. Hypher screens the result, requires the before/after check and prints the exact change before it pushes. It does not wait for an answer. A small edit can still change behavior beyond the finding. Review the change before merging.
5. **Wider changes** within the hard limits require a second approval. Read every removed and added line in the terminal. Lines are JSON-escaped to make whitespace and control characters visible. Type the displayed `approve <code>` only if you accept that exact diff. The code binds this request, revision, path and both file versions. Declining, losing the grant or running without an interactive terminal stops the push. Start a new assignment to try again. Approval cannot override a failed check or authorize another file.
6. Hypher builds a direct child in a temporary Git index, verifies the entire change, rechecks GitHub and pushes just that child if the PR branch still points to the approved head. It leaves the checkout and your index alone. GitHub's PR state and base can still change between lookup and push. The head lease only protects the branch tip.
7. **The record keeps the exact change.** Hypher saves the removed and added lines before the push starts, so an interrupted or unconfirmed push still shows what was sent. Run `status REVIEW_ID` to read them again. A proposal that is declined, fails a check or is never sent is not saved.
8. Only the confirmed child may trigger the original Codex reviewer's recheck. Inspect the new commit and every issue. The local check proves only what it tested. No automatic retry, merge, or delivery back to an existing Neon chat. `cancel` cannot recall an in-flight push. If interrupted or unconfirmed, check the branch before doing anything else. `continue` can only resume polling after a confirmed push.

## Rehearse one repair offline

Run `node prototype/pr-review/repair-demo.mjs` from the repo root in an interactive terminal. No arguments, sign-ins or API keys. The command creates a temporary local Git repository with two checkout problems. The PR, editor and reviewer are simulated. No source from your checkout is used.

1. Read the proposed change, commit IDs, file, check, roles, deadline and limits. Press Enter to decline. To test approval, type the displayed phrase for **F1**.
2. The helper spends the single attempt before asking the fixture editor to enable guest checkout. The editor can propose just that setting. Only the helper can update the temporary branch. It checks the resulting commit and verifies both branch tips in one Git transaction.
3. Step 3 rechecks both original issues against the new commit. Expect **F1 fixed** and **F2 open** because the expiry was outside the grant. The helper stops and removes the temporary project and private records on normal exit.

This tests local enforcement only. The prompt does not authenticate a person or establish a live host's permissions. See the [separate live experiment and remaining gaps](../../docs/EVIDENCE.md#4-allow-one-bounded-repair).

## Scope and limits

- Local inspection reads both versions between the merge base and PR head. Limits are 32 paths, 512 KiB per version and 2 MiB combined. Binary files, symlinks, submodules, unsupported names, permission-only changes, long lines and possible secrets stop the review. Secret screening includes text outside the previewed excerpts. A block identifies the rule and safe location without printing the matching content. Names that trigger the scanner remain hidden. Supply the requirements yourself. No checkout, PR code execution, PR body, dirty files or startup handoffs.
- The preview states what the provider will receive. The reviewer gets both versions of every listed file when the numbered text fits within six 32,000-byte pages. A file can continue on another page. Only lines marked `*` can support a finding. If both versions together exceed the limit, the reviewer gets every changed line with up to three lines of nearby context, preserving original file and line numbers. The preview flags these omissions. Gaps can hide relevant behavior. If even the excerpts exceed the limit, split the PR. The reader checks the edit positions and unchanged gaps against both Git versions. It rejects ambiguous line separators and inconsistent patches. Empty files and missing final newlines are flagged separately from citable lines. A recheck needs the entire current text of the approved files. The Watch preview estimates the page and byte count from today’s files. A later fix can change both. If the current files already exceed the budget, use a one-time review.
- Each turn allows at most six pages of 32,000 bytes each through one local read-only MCP tool. The helper requires an exact tool result for every page before accepting the answer. This checks data delivery only. The default is one ephemeral Codex session using plan allowance. No new keys, hosted Hypher project, settings changes, GUI or listening port. Review turns disable user configuration, hooks, shell, web search, local images, apps, plugins and delegation. Unexpected tool activity or incomplete replies invalidate the result. Warnings and reconnects do not, because only a completed turn counts. Newer Codex versions also print the tool search or script step that reaches the approved reader. Those two are allowed.
- Each finding references a requirement and a changed line. IDs belong to this assignment only. References are checked mechanically. A finding that fails a check is dropped and counted as unreadable. The rest are kept, up to 50. If none can be read, the review pauses instead of looking clean. A human must still check meaning. A clean static review says nothing about tests, CI or deployment.
- Private records under `~/.hypher/reviews` contain the brief, assignment metadata, timestamps, state and bounded findings. Raw event streams and source are excluded, except the lines changed by an attempted Neon push. `delete REVIEW_ID` removes those with the record. Secret screening and quotation filters are best effort. Use non-sensitive inputs only. Temporary source copies are removed on normal exit. A hard crash can leave a private `hypher-read-*` directory in the system temp folder. Local deletion cannot change provider retention.
- If Codex is missing, signed out, over its usage limit, busy or offline, the saved reason says so. A usage limit includes the reset time when Codex gives one. Hypher writes these sentences itself, because an error from Codex can repeat server text.
- The default one-off grant expires after three minutes. If Hypher dies while saving a review, the next change to it clears the leftover lock and any half-saved copy. You can then cancel or delete it. Hypher never takes a lock from a program that is still running, so a review that stays busy is open somewhere else. An ambiguous record requires local inspection. No mode merges.

## Replay the pilot sample

From a full Hypher clone with the locked dependencies, run `node prototype/pr-review/sample.mjs`. On a Mac, build the pilot and add `--bundled` to exercise the packaged reader. The script uses the 15 merge commits ending at `bda11144` plus the original heads of #181 and #195. If these two commits are missing, fetch them first with `git fetch --no-tags --no-write-fetch-head origin refs/pull/181/head refs/pull/195/head`.

The replay reads local Git objects and compares every eligible page with the MCP response in a disposable directory. It checks every marked addition and deletion against an independent Git diff with file, side, line number and text. For full reviews it also checks every unchanged line against the Git snapshot. It checks page limits, the expected excerpt and blocked PRs, and replays the full current files for Watch where they fit. It never switches branches, executes PR code or calls a model. Missing history and reader failures abort the run. Eligibility says nothing about review accuracy.
