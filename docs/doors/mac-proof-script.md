# Mac proof script (owner)

**Historical continuity checklist.** The steps below describe the original Mac recording plan. See [recorded results](../EVIDENCE.md#recorded-runs) for what passed, [current memory setup](README.md) for supported clients and [the active sequence](../PLAN.md#active-sequence) for engineering work. This checklist grants no access or permission to run a trial.

## 0. Before you start

- [ ] `main` deployed to Convex and Vercel together, with the same `HYPHER_CLI_DEVICE_SECRET` set in both (or the existing `HYPHER_OAUTH_CONSENT_SECRET`). Check: `curl -s -w ' %{http_code}\n' -X POST https://www.hypher.app/api/cli/device/token -H 'content-type: application/json' -d '{"deviceCode":"hdc_0000000000000000000000000000000000000000000000000000000000000000"}'` prints `{"error":"invalid_grant"} 400`. `404` means the route is not deployed; `500` most often means the secret is missing on either side, differs between them, or Convex is behind; any other server error also shows as `500`, so check the Vercel logs if the secrets look right. Do not probe `/api/cli/device` instead: it starts a real connection and uses one of the ten starts per 10 minutes that `init` needs.
- [ ] `@litterthanlit/hypher-cli` on npm (record `npm view @litterthanlit/hypher-cli version`), or use the checkout: replace `npx @litterthanlit/hypher-cli` below with `node <checkout>/packages/hypher-cli/bin/hypher.mjs`.
- [ ] Claude Code and Codex installed. Record `claude --version` and `codex --version`.
- [ ] A test repository with a GitHub remote, linked to a Hypher project or ready to link. Commit or stash your own work there.
- [ ] Screen recording on, of the entire screen (⌘⇧5, then Record Entire Screen), not one window: closing a Terminal tab must not end it. Terminal font large enough to read.

## 1. Install (time it)

1. In the test repository: `npx @litterthanlit/hypher-cli init`. Start a stopwatch.
2. The browser opens "Connect this computer". Check that the code matches the terminal, pick the project if asked (or choose "A new project…" and name it), click Approve. If macOS asks about the keychain, click Always Allow.
3. Stop the stopwatch when the terminal says "Done in … s". Record both numbers.
4. Read the "Changed" list: `~/.claude/settings.json`, `~/.codex/config.toml` (unless you had M0a's sign-in), `~/.codex/hooks.json`, `~/.codex/AGENTS.md`, `./AGENTS.md`, `~/.hypher/bin/hypher`, and your shell's startup file (`~/.zshenv` for zsh, the macOS default), which now puts `hypher` on PATH. Open a new terminal tab so `hypher` runs by name.
5. Open Codex in the repository, run `/hooks`, and approve Hypher's two hooks. Quit Codex.
6. `hypher doctor` in that terminal, not inside Codex: every line ✓, including "Codex … (trusted)". Screenshot it. (Inside Codex's sandbox the Keychain and the network are blocked; `doctor` says so there instead of reporting a broken setup.)
7. Run `npx @litterthanlit/hypher-cli init` again: it must say "Already set up. Nothing changed."

## 2. The M0 switch: Codex → Claude Code → Codex

1. Codex: give it a small task with a decision. Before it finishes, say "save to Hypher" (or let the Stop hook ask). Quit.
2. Claude Code: type "continue". Its first answer must name the goal, the decision and its status, what is unverified, and the next action, with no recap from you. Change the decision and let it save. Quit.
3. Codex: "continue". It must name the changed decision and that it replaced the old one.

## 3. Pull the plug

Kill by tab, not by hunting process numbers: `pgrep claude` also lists every Claude desktop helper, and other Claude Code or Codex sessions on the Mac look the same. Before you start an agent, run this in its tab; it prints the exact command that kills only that agent:

```sh
echo "pkill -9 -f -t $(basename "$(tty)") claude"   # for Codex, end the line with codex instead of claude
```

1. Copy the printed line into a second tab now, without pressing Enter (the agent's screen will cover it). Start Claude Code in the first tab and give it a change that edits two files. While it is still working (or at an approval prompt), press Enter in the second tab. The agent's tab shows `zsh: killed`. No save, no exit. Do not close the agent's tab to end it: Terminal's Terminate lets Claude Code run its `SessionEnd` hook (seen October 9, 2026). Press Enter on the printed `pkill` line, then close the tab.
2. Close the agent's tab (⌘W) and open a new one (⌘T) in the repository. After `kill -9`, Claude Code leaves mouse reporting on, so the old tab types escape codes whenever the mouse moves, and `reset` did not clear it on October 9, 2026.
3. Edit one tracked file by hand: `echo "Edited by hand." >> CONTRIBUTING.md`, or any tracked file.
4. Codex: type "continue". Its first answer must name the workstream, the changed decision and who approved it, the tree line ("edited since: <file>", your hand edit), the last checkpoint and its age, and the next action; if the next action is to ask you something, it asks and waits.
5. Let it finish. Then reverse: print Codex's `pkill` line before starting it, kill it mid-change (an approval prompt is a reliable moment), new tab, hand edit, open Claude Code, "continue".

Expected gaps until later milestones: nobody can approve a decision yet (one-tap approval is M5), so "who approved it" reads as an agent report; and work the killed agent never saved reaches the destination only through the working tree, since destination distillation of checkpoints is M4.

## 4. Within one tool

- Claude Code → Claude Code after quitting, and after `/clear`.
- A Claude Code session across its own compaction (`/compact`).
- Codex → Codex after quitting.
- Two parallel Claude Code sessions in two worktrees of the same repository: neither overwrites the other's handoff. In a project whose decision ledger is on (CLI 0.2.0), each branch keeps its own next action, a decision both save is one item, and a real conflict shows as disputed and the second session is told to ask you; this is the design's section F row 15, and `npm run baton:rehearse` plays it only on a stub. In a project that is not on, they still share the zero-argument save base; write down what happens.

## 5. One more tool

Paste the entry `init` printed into one agentic tool other than Claude Code, Codex, and Cursor. Do one resume and one save. Then add its row to [the matrix](README.md#compatibility-matrix): name, version, date, tier reached, what failed.

## 6. Undo

`hypher uninstall`, then check `~/.claude/settings.json`, `~/.codex/config.toml`, and `./AGENTS.md` (`git diff`): your own entries are there, Hypher's are gone, and the key no longer appears in Settings → API keys.

## 7. Write it down

In the brief's Progress list: versions, install time (target under 2 minutes for a pilot), each step's pass or fail, and the failure you show. Only then may copy say what was recorded, on those versions.
