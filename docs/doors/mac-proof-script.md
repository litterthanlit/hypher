# Mac proof script (owner)

Pilot · not yet recorded until this script has been run and recorded. It is the first time real agents run the automatic path; the rehearsal only simulates the sessions. Write down every version, time, and failure. One honest failure goes in the recording.

## 0. Before you start

- [ ] `main` deployed to Convex and Vercel together, with the same `HYPHER_CLI_DEVICE_SECRET` set in both (or the existing `HYPHER_OAUTH_CONSENT_SECRET`). Check: `curl -s -w ' %{http_code}\n' -X POST https://www.hypher.app/api/cli/device/token -H 'content-type: application/json' -d '{"deviceCode":"hdc_0000000000000000000000000000000000000000000000000000000000000000"}'` prints `{"error":"invalid_grant"} 400`. `404` means the route is not deployed; `500` most often means the secret is missing on either side, differs between them, or Convex is behind; any other server error also shows as `500`, so check the Vercel logs if the secrets look right. Do not probe `/api/cli/device` instead: it starts a real connection and uses one of the ten starts per 10 minutes that `init` needs.
- [ ] `@litterthanlit/hypher-cli` on npm (record `npm view @litterthanlit/hypher-cli version`), or use the checkout: replace `npx @litterthanlit/hypher-cli` below with `node <checkout>/packages/hypher-cli/bin/hypher.mjs`.
- [ ] Claude Code and Codex installed. Record `claude --version` and `codex --version`.
- [ ] A test repository with a GitHub remote, linked to a Hypher project or ready to link. Commit or stash your own work there.
- [ ] Screen recording on. Terminal font large enough to read.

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

1. Claude Code: start a change that edits two files. After one turn ends, kill that one process with no save and no exit: find its PID with `pgrep -fl claude` (not the Claude desktop app), then `kill -9 <pid>`.
2. Edit one tracked file by hand in your editor.
3. Codex: type "continue". Its first answer must name the workstream, the changed decision and who approved it, the last checkpoint and its age, and your hand edit ("edited since: <file>").
4. Let it finish. Then reverse: kill Codex mid-change, open Claude Code, "continue".

## 4. Within one tool

- Claude Code → Claude Code after quitting, and after `/clear`.
- A Claude Code session across its own compaction (`/compact`).
- Codex → Codex after quitting.
- Two parallel Claude Code sessions in two worktrees of the same repository: neither overwrites the other's handoff. Known limit: they share the zero-argument save base until M2; write down what happens.

## 5. One more tool

Paste the entry `init` printed into one agentic tool other than Claude Code, Codex, and Cursor. Do one resume and one save. Then add its row to [the matrix](README.md#compatibility-matrix): name, version, date, tier reached, what failed.

## 6. Undo

`hypher uninstall`, then check `~/.claude/settings.json`, `~/.codex/config.toml`, and `./AGENTS.md` (`git diff`): your own entries are there, Hypher's are gone, and the key no longer appears in Settings → API keys.

## 7. Write it down

In the brief's Progress list: versions, install time (target under 2 minutes for a pilot), each step's pass or fail, and the failure you show. Only then may copy say what was recorded, on those versions.
