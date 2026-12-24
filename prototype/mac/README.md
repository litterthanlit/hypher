# Hypher Pilot for Mac

Private build of the [local review](../pr-review/README.md). One active assignment, one fresh read-only Codex reviewer, optional recheck. **Review only** is the default. Choose [Codex + Neon](#astra-and-neon) if you want to send findings back to the original local Neon. An agent on this Mac can also [ask for the review](#let-your-agent-ask) and hear the answer itself. If you allow it, Hypher [wakes the Claude Code chat that asked](#wake-claude-code). Hypher never merges or releases.

## Build locally

Use a trusted copy on macOS 14 or newer with Xcode command line tools, Git, Node 22, GitHub CLI and Codex CLI. The app looks for tools in `~/.local/bin`, `/opt/homebrew/bin`, `/usr/local/bin`, `/usr/bin` and `/bin`. Check `gh auth status` and `codex login status` first. Use an existing ChatGPT sign-in. No API key, Hypher account or background service is required.

From this repository’s root run the following commands. The first is only needed if the locked dependencies are missing.

```sh
npm ci --ignore-scripts --no-audit --no-fund
bash prototype/mac/build.sh
```

Open `prototype/mac/dist/Hypher Pilot.app` on the Mac that built it. Look for the stacked squares in the menu bar. This ad hoc signed development build targets that Mac’s architecture. It has no installer, notarization, login item or automatic startup. Use non-sensitive examples only and follow the [pilot access rules](../../docs/PLAN.md#private-pilot).

## Astra and Neon

Use your own trusted, non-sensitive PR with the Mac awake, Hypher open and Antigravity running. Choose the same checkout Neon used to open the PR. It must still be on the published PR branch with no tracked edits. Leave that local Neon idle.

### Let Neon prepare the review

1. On the first screen choose **Copy for Neon**. Give the instructions once to your local Neon or save them with its project instructions. Repeat if you move the app. You can turn on notifications for review requests and results.
2. After opening a PR, Neon runs the bundled `ask.mjs neon` command with the PR address, your request and any limits. It then ends its turn. The command checks the scope and leaves a private draft on this Mac. No chat history or code goes into that draft. Nothing goes to the reviewer yet.
3. Check the draft in Hypher. Correct the request if needed. If prompted, choose **Add Neon helper** and turn on **Hypher Pilot** in Antigravity → **Automations**. Choose **Preview access** once Neon is idle. Hypher verifies the checkout, matches the original chat independently and shows you the reviewer, PR, revision and files. If the PR or draft changes, get a new preview. Use **Not now** to dismiss the draft.
4. Choose **Start review** to share the approved scope with Codex. Only **Send & allow one push** sends findings to Neon. Hypher watches for the push and recheck. Read the result in Hypher.

The draft covers the full eligible change, up to 32 files. For a smaller selection start manually. The draft expires after a day and is removed when used. It cannot deliver findings through the waiting command used by other agents.

### Start manually

1. **Choose folder** → select the PR → **Codex + Neon**. Once per installation, choose **Add Neon helper**. In Antigravity → **Automations**, enable **Hypher Pilot**. The panel updates when the helper connects.
2. Describe what should work. Limits are optional. Select up to 32 changed files, including relevant tests. Without a selected test file Neon is asked to run existing checks. **Preview access** shows the scope, commits, chat suffix and model. Hypher prefers Astra, including a versioned Astra. If unavailable, it offers your visible Codex default. Confirm the model before choosing **Start review**. A change requires a new preview.
3. You have 30 minutes from starting the review to approve a message. If the reviewer finds a problem, choose **Review message to Neon**. Check the recipient, paths, findings and limits. A location marked **(before)** refers to a removed line. **Send & allow one push** asks Neon to confirm, fix, test and push once. Choose **Stop** to decline. Antigravity may ask for permission.
4. Approval to send starts a fresh 30 minutes for the push and recheck, including delivery time. Hypher must start sending within 45 seconds. It asks Neon to push within 25 minutes of receipt to leave time for the recheck. The same reviewer checks the original findings on one eligible direct child commit. Read the result in Hypher. Check GitHub failures and conflicts separately. A recheck can miss a new bug. No automatic second repair or final message to Neon.

Neon keeps its own tools, permissions and usage limits. The selected files limit what Hypher will recheck. Neon can still make other changes. A push can trigger CI or deployment. Stop cannot withdraw a message Antigravity already accepted. If delivery is uncertain, check the chat before asking again.

Hypher looks for a single idle local Neon that pushed the PR branch and opened the PR together or in two consecutive successful commands. A push of `HEAD` needs Git output identifying the branch. See [matching rules](../pr-review/README.md#ask-the-original-neon). Use **Review only** for cloud chats or an uncertain match. Only the displayed request goes to the matched chat. After a restart, stop any saved unsent review and start a new one. History cannot authorize a send.

The helper at `~/.gemini/config/sidecars/hypher-pilot-neon/sidecar.json` points to your app and Node installation. If either moves or setup stops partway through, turn off **Hypher Pilot** in Antigravity → **Automations**. Choose **Repair helper**, then enable it again, or choose **Remove helper**. If only an empty folder or Finder metadata remains, use **Add Neon helper**. New installations keep a local checksum next to the file. Only a matching file or the original packaged manifest format qualifies. Hypher leaves conflicting files, Finder metadata and Antigravity's main settings alone.

## Let your agent ask

This is the shortest path. Your agent asks for a second opinion on its own pull request, you click once, and the findings and the recheck go back to the agent.

1. For the [original Neon](#let-neon-prepare-the-review), choose **Copy for Neon** instead. For an agent that will wait for the review, choose **Copy for other agents**. Paste the instructions once into your agent or its instructions file. They name this copy of the app, so paste them again if you move it. For Claude Code, open **Claude Code settings** and turn on **Wake Claude Code when there’s an answer**.
2. When the agent has pushed a finished change, it runs the command from the repository folder. Hypher checks access and scope first. A closed PR, a possible secret or an oversized change goes back to the agent without bothering you.
3. The menu bar icon fills in. The panel shows who asked, the PR, the request in the agent's words and one line on what is shared. **Details** has the folder, the commits, the files and the limits. Correct the request if it isn't what you asked for. The agent is told when you do. **Approve** starts one review. **Not now** tells the agent to leave it.
4. Codex reviews. The waiting command prints the findings with the rules for a fix. The agent confirms each one, changes only files already in the PR and pushes once. It has 60 minutes from your approval.
5. Hypher rechecks that push, waits for the GitHub checks and shows the result to you and the agent.

The panel says when the agent has its findings. If nobody collects them within 90 seconds, it says so and alerts once if alerts are on. Open the agent's app. If nothing happens, tell the agent to check Hypher, or use **Copy Findings**. If the agent decides that no finding is real, it pushes nothing and tells you why. Use **Stop** to end the wait.

### Wake Claude Code

An agent that waits inside its own app stops waiting when that app closes. On the [first live agent run](../../docs/EVIDENCE.md#agent-requested-live-run) the review was approved seven minutes after the app had quit, and nobody collected the finding.

With the switch on, Claude Code runs [pickup.mjs](pickup.mjs) through its own [hooks](https://code.claude.com/docs/en/hooks) when a turn ends and when a chat is reopened. If that chat asked for a review, the script waits for the answer and wakes the chat with the command to run. The findings still come only from that command, which records that they were collected. Each step wakes the chat once, and once more after it was closed. A chat that asked for nothing is left alone at once. Your own **Not now**, **Stop** and **Delete** never wake a chat.

The switch adds two entries to `~/.claude/settings.json` and keeps everything else in that file. Turning it off removes them. It does nothing for other agents, for a chat that is still closed or for one that runs elsewhere. The agent names its chat through `CLAUDE_CODE_SESSION_ID`. If you tell a different chat to check Hypher, later news goes there.

**Follow the work in Hypher.** Conductor 0.107.2 neither shows nor saves a turn that a hook starts, so its chat looks idle while Claude Code works. The panel says who has the findings, when a fix arrives and whether the agent has the result. Claude Code's own session keeps the whole conversation.

**Limits.** The agent has to run on this Mac with Hypher open. An agent in the cloud cannot reach it. A sandboxed agent needs permission for the network and `~/.hypher`. A fix that adds a file, such as a new test, cannot be rechecked and pauses the review. Approval is a step in the app, not a security wall. Any program that already runs as you could bypass it. The agent names itself, so check the folder and PR.

A request keeps the brief, the PR address, the folder path, the Claude Code chat ID and the list of changed files under `~/.hypher/pilot-requests`. One that you decline, or do not answer within a day, is deleted the next time Hypher looks. **Delete** on a review removes its request too.

## Review by hand

1. **Choose folder** lists up to 50 open PRs and excludes forks. Choose a trusted checkout with the matching GitHub origin. Preview fetches missing commits by ID. SSH origins can use an SSH agent available to the app through `SSH_AUTH_SOCK`. Avoid checking out the proposed branch or running scripts from it.
2. Select the PR. Enter the goal. The agent label and limits are optional. Leave out secrets, code and chat history. Enable **Watch for one fix** only if you accept a persistent session, GitHub polling and fetching the new commit.
3. **Preview access** shows the scope, page count, bytes and plan usage above the scrollable list of branches, commits and files. OpenAI receives your brief and both versions of the listed files when they fit within six 32,000-byte pages. Otherwise the preview tells you when only changed lines and nearby context will be shared. A watched fix shares the full current text of those files. Preview estimates the recheck from the current revision. The recheck receipt shows the size actually reviewed. Check the [scope limits](../pr-review/README.md#scope-and-limits) before approving. The author’s conversation and dirty work are excluded. Reviews use your plan allowance. Alerts are optional and use generic text.
4. Keep this Mac awake. **Start review** allows one ephemeral turn in three minutes, or up to two turns in 15 minutes with watch. A changed assignment requires a fresh preview. Read the finding count, owner and next step. Choose **View evidence** for references and limitations. In watch mode an eligible push can trigger one [automatic recheck](../pr-review/README.md#watch-one-fix). When nothing is left to fix, Watch keeps the result open until GitHub's checks finish, then alerts once. **Stop** ends that wait and keeps the result. If GitHub cannot be reached, Watch says so and keeps trying until its deadline. **Copy Findings** returns once GitHub answers.
5. **Copy Findings** puts the PR, exact revision, unresolved findings, reproduction steps and review limits on this Mac’s clipboard. While Watch waits for a fix, copying is available only until its deadline. If Watch is interrupted or **Stop** or **Check PR** fails, Hypher clears the copy confirmation and withholds the button. After a recheck, fixed items drop out and earlier citations are marked historical. Clean, stale, unverified, interrupted or unsafe results have no copy action. The button skips the private brief and session metadata, but reviewer wording can still contain sensitive details. Inspect it before pasting. Local clipboard managers may retain it. Nothing is sent or marked delivered.
6. Results describe the revision at the last check. Use **Check PR** to refresh a finished result. After a Watch it also reads the GitHub checks again. Stale or unverified results cannot clear the current PR. A static finding and a sampled GitHub check each have their own limits. Tests, delivery, merge and release may remain unknown.

## Stop, disconnect and uninstall

If you added the [Neon helper](#astra-and-neon), disable and remove it before deleting the app. Disconnecting a folder leaves the helper installed.

**Stop** cancels pending work once the review is registered. **Disconnect** also forgets the selected folder and draft after stopping. Wait for confirmation. A submitted request can still consume usage. The app never edits account settings or signs you out. It changes your Claude Code settings only through the [wake switch](#wake-claude-code). After interruption, open **Saved reviews** offline. Inspect Codex for unconfirmed work and stop a pending record before deletion. Nothing resumes automatically.

Use **Delete** and confirm for each local review you want to remove. Turn off the wake switch, quit and move the built app to Trash. An entry left behind does nothing once the app is gone. Private records under `~/.hypher/pilot-reviews` are separate from terminal reviews. Do not remove the whole `~/.hypher` directory. Deletion leaves Git objects, provider history, existing credentials and other sessions alone. A watched thread may retain source. A hard crash can leave a private temporary snapshot as described in the [command guide](../pr-review/README.md#scope-and-limits).

## Check without launching the menu

```sh
node --test prototype/mac/*.test.mjs prototype/pr-review/*.test.mjs
bash prototype/mac/build.sh
bash prototype/mac/smoke.sh
```

The smoke check uses an isolated home, disposable Git repositories, fake GitHub and Codex commands, a real local snapshot reader and the Swift controller. A local SSH stub checks that the bridge forwards the fixture socket name and fetches missing commits without changing refs. A small edit in a large file must allow one-time review and block Watch before model selection. The real agent command asks twice in its own process. The first request is declined. The second is corrected, approved once and its findings reach the agent. The wake switch must add its entries to a fixture settings file and restore that file exactly. It tests Copy Findings with a simulated clipboard, including failed writes, valid findings, clean and cancelled reviews, interruptions, failed Stop and Check PR requests, and clicks immediately before, at and after the Watch deadline. It checks notification requests without displaying a system notification. It cannot establish visual quality, host access, reliability during sleep or first-use comprehension.

The [Neon smoke test](NeonSmoke.swift) uses a second disposable home and the bundled helper. It exercises setup, recovery after the app moves, both approvals, a simulated original Neon push, automatic Astra recheck, failed checks, merge conflicts and removal. The real Antigravity app and your chats are untouched.

**What counts as a successful reply?** The bridge must receive a final reply and a successful exit. The check runs two helpers at a time for 120 short requests. It must accept all 40 complete replies, reject the 40 followed by a failed exit and reject the 40 missing replies. Every case runs once.

**What counts as stopped?** Start with a live fake reviewer. Exercise **Stop** and **Disconnect** separately. In each case the controller must return to idle with that process gone within two seconds of the request. Reopen history through a fresh helper and require the same review ID to be cancelled. Stop keeps the checkout. Disconnect clears it. The two seconds allow several local half-second cancellation polls. The fixture's own ten-second timeout always fails the check. These timings say nothing about provider usage. The fixture is a single process. An npm install of Codex runs the real program behind a launcher, so [codex.test.mjs](../pr-review/codex.test.mjs) checks that Stop ends both.

**Test the check.** In a disposable copy only, omit the `stop()` inside the 500 ms interval in [codex.mjs](../pr-review/codex.mjs). Leave the cleanup handlers intact. Build that copy and run its smoke check. It must fail specifically because the reviewer outlives Stop. An unrelated error or the 60-second alarm is inconclusive for this control. Use the last `CHECK` line to locate a stall.
