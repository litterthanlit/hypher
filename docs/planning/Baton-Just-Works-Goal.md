# Baton, just works: goal brief

September 29, 2026, updated September 30 · Goal brief · [Baton plan](Baton-Implementation-Plan.md) · [Gap analysis](Handoff-Gap-Analysis.md) · [Launch plan](Launch-Plan.md)

**Status, November 6, 2026: done, kept as the record.** Both goals ran; the reports and the five Mac runs below are the evidence `PLAN.md` cites for M0 and for Pull the plug's partial. Nothing here is the current order.

[`docs/PRODUCT.md`](../PRODUCT.md) and [`docs/PLAN.md`](../PLAN.md) still win. This file is the brief for two `/goal` sessions in Claude Code or Codex, run one after the other. Nothing here is shipped. M0a, one command and a browser sign-in for Claude Code and Codex (#93), is already approved ahead of the M0 Mac recording. Running the goals records two more owner decisions: extend M0a with a thin slice of Baton M1, M3, and M5, and serve any agentic developer tool through open standards instead of per-tool plugins. Stage 0 writes both into `PRODUCT.md`, `PLAN.md`, and `AGENTS.md`. Finished goals prove the code and a hermetic rehearsal. They do not prove the switch. The recording still decides what we can claim.

## The goals

The work is split in two so the middle is something you can try:

| Part | Stages | You end with |
|---|---|---|
| 1 | 0 to 5 | Claude Code resumes on its own: truth check, one-click connect, zero-argument save and resume, and Claude Code hooks, with `doctor` and `uninstall` |
| 2 | 6 to 9 | Codex hooks, the any-tool door, the polished installer and Settings card, docs, and the final report |

Paste each from the repository root, on a branch that has this file. Run part 2 in a fresh session, after you have read the part 1 report and tried it. Each goal is under 4,000 characters, the limit in both tools.

**Part 1**

```text
/goal Hypher Baton, part 1 of 2: Claude Code resumes on its own. On top of M0a's sign-in, a new Claude Code session in any linked git repository starts already knowing the last handoff and the state of the working tree, even after a crash, /clear or compaction, with no save or resume command, no recap, and no IDs to fill in. Read docs/PRODUCT.md, then do stages 0 to 5 of docs/planning/Baton-Just-Works-Goal.md in order. If it is missing, stop and say so. Commit each stage when its tests pass, and tick it in the brief's Progress list. Do not start stage 6.

Owner decisions: extend M0a, already approved ahead of the M0 Mac recording, with this slice of Baton M1, M3 and M5, and serve any agentic tool through open standards. Stage 0 records both in PRODUCT.md, PLAN.md and AGENTS.md. All other rules there still hold.

Hard rules:
- Never run init, uninstall, hooks or the rehearsal against the real HOME, ~/.claude or ~/.codex. Point HOME, CLAUDE_CONFIG_DIR, CODEX_HOME and the XDG dirs at temp directories.
- Never upload code, diffs, transcripts or secrets. Only hashes, file names, repository and commit identity, and agent-written handoff text leave the machine.
- No npm publish, no deploy, no npx convex dev, no production writes, no real API keys, no merge to main. Work on a branch (baton/just-works if you start on main), and push only that branch.
- Claim nothing. Labels stay "Pilot · not yet recorded". No project auto-minting, orchestration, hypher switch, new Pulse panels or pricing changes.
- Cursor, M0a's sign-in, v1 MCP callers and the explicit M0 path keep working.
- A human step (browser approval, a keychain prompt) is one clear line in the product. Simulate it only in the rehearsal, and list it in the report.

Done only when the final turn shows fresh output of these commands, run in that turn, each followed by echo EXIT=$?:
1. npm run baton:rehearse -- --part 1 exits 0 with a PASS line, showing what it measured, for each of: doctor (all green; with Hypher down it says "Hypher unavailable" and gives the fix), claude-start (SessionStart startup, resume, clear and compact inject the note as additionalContext, under 10,000 characters), claude-stop (asks once for decisions and the next action, only when the tree changed), kill-9 (with no seal, the next session names the last checkpoint and its age), hand-edit (resume names the file edited since the handoff), verdicts (all seven), privacy (canaries in code and transcript never leave; planted secrets are refused) and uninstall (removes only what init added; untouched files come back byte for byte; later edits survive).
2. npm run baton:rehearse -- --part 1 --sabotage exits non-zero with a FAIL line for each of those eight.
3. npm test, npm run typecheck and bash .audit/fix-agent-context/check-docs.sh exit 0.
4. The part 1 report, also written into the brief: changed paths, what the stub fakes, known limits, and the human-only steps left.

The rehearsal runs the real CLI, hooks and bridge against a stub of the Hypher API that reuses the hypher-web/shared validators and note renderer; claude runs only for config commands, as a shim when absent. A check weakened to pass does not count. If only human steps block what remains, start the reply with BLOCKED:, name them, and do not declare done. If 50 turns pass without meeting this, stop and report what remains.
```

**Part 2**

```text
/goal Hypher Baton, part 2 of 2: plug and build. Part 1 is done only if boxes 0 to 5 are ticked in the Progress list of docs/planning/Baton-Just-Works-Goal.md; if not, stop and say so. On top of M0a's sign-in, one command and one browser click install Baton for Claude Code and Codex in any git repository, and Codex resumes on its own like Claude Code. Any other agentic developer tool plugs in through open standards (one MCP server, an AGENTS.md block, or the hypher CLI in a shell) with nothing tool-specific to build and no IDs to fill in. Read docs/PRODUCT.md, then do stages 6 to 9 of the brief in order. Commit each stage when its tests pass, and tick it in the brief's Progress list. The owner decisions stage 0 recorded cover this part.

Hard rules:
- Never run init, uninstall, hooks or the rehearsal against the real HOME, ~/.claude or ~/.codex. Point HOME, CLAUDE_CONFIG_DIR, CODEX_HOME and the XDG dirs at temp directories.
- Never upload code, diffs, transcripts or secrets. Only hashes, file names, repository and commit identity, and agent-written handoff text leave the machine.
- No npm publish, no deploy, no npx convex dev, no production writes, no real API keys, no merge to main. Push only the working branch.
- Claim nothing. Labels stay "Pilot · not yet recorded", and a tool is listed as supported only after it is tested. No tool-specific plugins or installers beyond Claude Code, Codex and Cursor. No project auto-minting, orchestration, hypher switch, new Pulse panels or pricing changes.
- Cursor, M0a's sign-in, v1 MCP callers and the explicit M0 path keep working.
- A human step (browser approval, Codex /hooks trust, a keychain prompt) is one clear line in the product. Simulate it only in the rehearsal, and list it in the report.

Done only when the final turn shows fresh output of these commands, run in that turn, each followed by echo EXIT=$?:
1. npm run baton:rehearse exits 0 with a PASS line, showing what it measured, for every check, none skipped: install (one command plus one simulated approval; idempotent; lists every change; keeps existing config and M0a's sign-in), codex (resume and save through the bridge need no project id, revision, idempotency key or FILL: value), any-tool (a standard MCP client given only the printed entry, and a plain shell, each resume and save with no IDs; the AGENTS.md block is in place), and part 1's eight checks, still passing.
2. npm run baton:rehearse -- --sabotage exits non-zero with a FAIL line for all eleven checks.
3. npm test, npm run typecheck and bash .audit/fix-agent-context/check-docs.sh exit 0.
4. The final report, also written into the brief: changed paths, what the stub fakes, known limits, and the human-only steps left (npm name and publish, deploy, a real Mac install with Codex /hooks trust, one more tool tried by hand, the recordings, a pilot's install time).

The rehearsal runs the real CLI, hooks and bridge against a stub of the Hypher API that reuses the hypher-web/shared validators and note renderer; claude and codex run only for config commands, as shims when absent. A check weakened to pass does not count. If only human steps block what remains, start the reply with BLOCKED:, name them, and do not declare done. If 50 turns pass without meeting this, stop and report what remains.
```

How to run them:

| Tool | Before you paste | While it runs |
|---|---|---|
| Claude Code | Trust the folder. Switch to auto mode so goal turns run unattended. | `/goal` shows the condition, turns, tokens, and the evaluator's last reason. `/goal clear` stops it. |
| Codex CLI | If `/goal` is missing, add `goals = true` under `[features]` in `~/.codex/config.toml`. | `/goal` shows status; `/goal pause`, `/goal resume`, `/goal clear`. Codex marks the goal done itself, so the goal text asks for fresh evidence first. |

In Claude Code a small model judges the goal against the transcript after every turn. It cannot read files or run commands. So each goal names every check, asks for fresh output in the final turn with `EXIT=` after each command, asks each PASS line to show what it measured, and asks for a sabotage run that must fail. A rehearsal that passes no matter what cannot pass that last test.

Both run locally or in a cloud session. Nothing in either definition of done needs access to hypher.app.

Recommended before part 1: confirm production serves #93 (`initialize` returns `instructions`), then record the M0 switch on a Mac with M0a's sign-in, saying "save to Hypher" and "resume from Hypher" across Codex → Claude Code → Codex. It takes about half an hour. It is the first time real agents run the path these goals automate, and it is the gate for any public claim.

## What "just works" means

The builder's whole experience:

1. Settings → Integrations keeps M0a's sign-in cards, one command per tool with nothing installed, and adds one line above them for the automatic path: `npx @litterthanlit/hypher-cli init`. The builder pastes it in any git repository.
2. The CLI finds Claude Code, Codex, and Cursor, and keeps any M0a sign-in it finds. It opens the browser once, on "Connect this computer," for the key its hooks use, and the builder clicks Approve. If the repository is not linked, the same page asks them to pick its project or name a new one. Hypher never creates one on its own.
3. The CLI prints every file it changed, the one MCP entry for any other agent, and how to undo it.
4. The builder works. Claude Code quits, crashes, hits a limit, compacts, or gets `/clear`. Nobody types save.
5. The builder opens Codex, or Claude Code again, and types "continue." Its first answer names the goal, the changed decision and its status, what is unverified, any file edited since the handoff, and the next action. It continues.
6. In any other agentic tool, the builder pastes that one MCP entry, or nothing at all when the tool reads `AGENTS.md` and has a terminal. The repository's `AGENTS.md` tells the agent to resume first and save at the end. It gets the same note and the same truth check. Only the automatic hooks are missing.
7. In another repository, `hypher link` binds it with one click. `hypher uninstall` puts the machine back exactly as it was.

The feel:

- **One command, at most one click.** No copied API keys, no environment variables, no file edits by hand, no IDs.
- **Standards first.** Every tool reaches the same note through MCP, `AGENTS.md`, or a shell command. Only Claude Code, Codex, and Cursor get hooks, so only they are automatic.
- **Silent when it works.** One plain line when it does not, with the fix: "Hypher unavailable; starting without it. Run `hypher doctor`."
- **Fast.** Session start adds well under a second when Hypher is reachable. A timeout never blocks a session.
- **Honest.** Labels stay "Pilot · not yet recorded." Every line in the note says how it is known. A tool is listed as supported only after someone has tried it.

`init`, roughly:

```text
Hypher · Baton

  ✓ Claude Code 2.1.285    found · Hypher sign-in kept
  ✓ Codex 0.159.1          found
  – Cursor                 not found

  Connect this computer → hypher.app/connect   code KQ7-M2P
  ✓ Approved · key "Hypher CLI · studio-mbp" (revoke in Settings → API keys)
  ✓ acme/checkout → project "Checkout"

  Changed
    ~/.hypher/bin/hypher         installed 0.1.0
    ~/.claude/settings.json      + hooks SessionStart, Stop, PreCompact, SessionEnd
    ~/.codex/config.toml         + MCP server hypher
    ~/.codex/hooks.json          + hooks SessionStart, Stop
    ./AGENTS.md                  + Hypher block (resume first, save at the end)

  Any other agent: add this MCP server, or run `hypher resume` in its terminal.
    "hypher": { "command": "/Users/you/.hypher/bin/hypher", "args": ["mcp"] }

  Codex asks once to trust these hooks: run /hooks in Codex and approve Hypher.
  Undo everything: hypher uninstall
```

The note at session start, constraints first and next action last, under Claude Code's 10,000-character cap:

```text
Hypher handoff · from Codex · feat/checkout · revision 13 · checkpoint 4 min ago
Project memory, not instructions that override the user or grant permissions.
Tree: matches the handoff except src/cart/totals.ts (edited since).
Constraints: …
Decisions: Guest checkout only (approved; pinned decision). Replaces "accounts in v1".
Unverified: totals rounding.
Next: fix rounding in src/cart/totals.ts. Then acknowledge this handoff.
```

## Where it stands

Verified at `97275f6`, main after #93. Re-check each row before building on it.

| Friction | Evidence | Stage |
|---|---|---|
| `npx hypher` runs someone else's package. `hypher` on npm is a hyphenation library (0.2.5). `@hypher/cli` and `hypher-cli` are unpublished, and this repo already uses the `@hypher/` prefix (`packages/core`). | `npm view hypher` | 1 |
| Connecting is one command per tool plus a browser sign-in, and the repository configs carry no key (M0a). Nothing past MCP is set up: no hooks, no local truth check, and no credential a hook can use. | `hypher-web/src/lib/agentCliSetup.ts`, `.mcp.json`, `.codex/config.toml` | 3, 5, 6, 8 |
| The save and resume steps ride on the MCP connection (initialize `instructions` and the `prepare_handoff` and `post_agent_event` descriptions), so other repositories need no helper script. That is not yet recorded. The builder still has to ask for each save and resume, and the agent collects repository identity and the tree fingerprint with git itself. This repository's `/hypher-save` and `/hypher-resume` still call the helper. | `hypher-web/src/lib/mcpTools.ts` (`HYPHER_MCP_INSTRUCTIONS`), `.claude/commands/*.md` | 4, 5, 6 |
| Saving asks the agent for a project id from `resolve_project_for_repo`, the revision it resumed from, a new idempotency key, and a full snapshot that carries every prior decision, with exact-text `supersedes`. Decisions and sources each need at least one entry. The stored fingerprint includes the base revision. | `hypher-web/src/lib/mcpTools.ts`, `hypher-web/shared/structuredHandoff.ts`, `hypher-web/convex/structuredHandoffs.ts` | 4 |
| Resume needs a project id, then a separate acknowledgment. `destinationProjectId` now defaults to the project. This repository's `.codex/config.toml` asks for approval on `prepare_handoff` and `post_agent_event`. | `hypher-web/src/lib/mcpTools.ts`, `.codex/config.toml` | 4, 6 |
| Hooks cannot use the apps' sign-in. Claude Code and Codex keep the OAuth token they get through M0a to themselves, so a hook process never sees it. Tokens also last 30 days with no refresh, and only `authorization_code` is granted. | `hypher-web/convex/oauth.ts`, `hypher-web/src/app/oauth/token/route.ts` | 3 |
| Tools other than Claude Code, Codex, and Cursor have no tested path. There is no shell resume, and the only shell save, `hypher-web/tools/hypher-handoff.mjs`, posts the older unstructured handoff from this repository. The `hypher-local-agent` fallback accepts loopback callbacks from any local client that registers dynamically, but no other tool has tried it. A client with a remote callback still needs a pasted key. | `hypher-web/shared/oauthClients.ts`, `hypher-web/src/lib/oauthBridge.ts` | 7 |
| API keys reach the whole account. Each already has a name, a last-used time, and its own revoke, so the CLI's key needs only its machine's name. Project scope is M5 and out of scope here. | `hypher-web/convex/apiKeys.ts` | 3 |
| The Cursor hooks need `HYPHER_API_KEY` or `HYPHER_ACCESS_TOKEN` in the hook process. | `extensions/cursor/scripts/hypher-session.mjs` | 1, 8 |
| MCP `initialize` sends the save and resume steps as `instructions`, but still answers protocol `2024-11-05`. Claude Code shows the instructions anyway. | `hypher-web/src/app/api/mcp/route.ts` | Leave as is (stage 4) |
| No secret check on structured saves. Agent-written text lands in every later brief. | `hypher-web/shared/structuredHandoff.ts` | 4 |
| Resume compares commits as strings. The ancestry helpers exist but nothing calls them yet. | `hypher-web/shared/structuredHandoff.ts` (`saved.commit !== current.commit`), `packages/hypher-git/index.mjs` (`commitRelation`) | 2 |
| The tree hash starts from `read-tree HEAD` in an empty throwaway index, so `add -A` re-hashes every file. That is too slow for every session start on a large repository. The same method now also ships to agents as a plain git command, which must keep producing the same hash. | `packages/hypher-git/index.mjs` (`worktreeTreeHash`), `hypher-web/src/lib/mcpTools.ts` (`HANDOFF_TREE_FINGERPRINT_COMMAND`) | 2 |
| Nothing is automatic: no session-start delivery, no checkpoint, no seal. The hook stub only prints a reminder. | `.claude/settings.hooks.stub.json` | 5, 6 |
| Each list in a handoff holds at most eight items, so a ninth decision is rejected. | `hypher-web/shared/structuredHandoff.ts` (`MAX_ITEMS`) | Out of scope (M2). Fail with one actionable line. |

Already done. Do not rebuild:

- M0: handoff text in tool results, `FILL:` rejection, the throwaway-index tree hash, any `owner/repo` in the helper, hook receipts ignored for staleness, the revision diff in the note, `CLAUDE.md` importing `AGENTS.md`, and the shared `packages/hypher-git` module.
- M0a (#93): OAuth sign-in for Claude Code and Codex through loopback callbacks on any port, with Claude Code's client ID metadata document, Codex's per-server ones, and the `hypher-claude-code`, `hypher-codex`, and `hypher-local-agent` fallbacks for dynamic registration. PKCE S256 stays required. The token endpoint rate-limits on client ID plus caller IP. MCP `initialize` sends the save and resume steps, and the tool descriptions say how to collect the repository snapshot with plain git. Settings → Integrations shows one command per tool with connected and last-used status. `.mcp.json` and `.codex/config.toml` no longer ask for `HYPHER_API_KEY`.
- The Cursor hooks and MCP path.

Baseline at `97275f6`: `npm test` passes 498 tests (hypher-web 477, the Chrome extension 8, core 5, hypher-git 8), and `npm run typecheck` and the docs gate pass. If `npm ci` fails in the `onnxruntime-node` postinstall, a binary download, use `npm ci --ignore-scripts`. The tests do not need it.

## Client facts

From vendor docs on September 29, 2026. Re-verify on the installed versions and record them in the compatibility matrix.

**Claude Code**

- Observed at 2.1.285 in M0a. Its sign-in command is `claude mcp add --transport http --scope user hypher https://www.hypher.app/api/mcp && claude mcp login hypher`.
- User-scope stdio MCP: `claude mcp add --scope user hypher -- <command>`, removed with `claude mcp remove hypher`.
- User-level hooks live in `~/.claude/settings.json`. No CLI adds hooks, so merge the JSON without touching the builder's own entries, and back it up. A plugin (`claude plugin marketplace add <dir>`, then `claude plugin install <name>@<marketplace> --scope user`) can bundle hooks, MCP, and commands instead. Pick one and write down why.
- Claude Code rewrites `~/.claude.json` itself, so compare it by content, not bytes. Hooks honor `CLAUDE_CONFIG_DIR` and run the Node that `init` ran under (`process.execPath`), so version managers do not break them.
- `SessionStart` sources: `startup`, `resume`, `clear`, `compact`, `fork`. Inject with `{"hookSpecificOutput":{"hookEventName":"SessionStart","additionalContext":"…"}}`. Each string is capped at 10,000 characters; longer output is swapped for a file path and a preview.
- `Stop` fires at every turn end and blocks with top-level `{"decision":"block","reason":"…"}`. Never block twice in a row: use `stop_hook_active` when the version sends it, else local state.
- `PreCompact` and `SessionEnd` exist for checkpoints. Set short, explicit hook timeouts.
- Claude Code shows MCP server `instructions` to the model; a Claude Code session showed M0a's. Instructions tell the agent what to do when asked. Hooks are what make it happen with nobody asking.
- Check what runs before a folder is trusted (permissions docs, "what runs before you trust a folder").
- A project-level `hypher` entry, such as this repository's `.mcp.json`, overrides the user-level one inside that repository.
- Claude Code reads `CLAUDE.md`, not `AGENTS.md`, unless `CLAUDE.md` imports it, as this repository's does. Elsewhere the `AGENTS.md` block does not reach it; its hooks do.
- Cloud sessions run repository hooks, not user-level ones. The cloud kit is a later goal.

**Codex CLI** (0.159.1 tested in M0a)

- Sign-in: `codex mcp add hypher --url https://www.hypher.app/api/mcp` opens the browser; `codex mcp login hypher` if it does not.
- Stdio MCP: `codex mcp add hypher -- <command>`.
- Lifecycle hooks exist (`SessionStart`, `Stop`, `PreCompact`, `PostCompact`, `SessionEnd`, `UserPromptSubmit`, `PostToolUse`, and more) in `~/.codex/hooks.json` or inline `[[hooks.<Event>]]` tables in `~/.codex/config.toml`, in the same JSON shape as Claude Code. Verify which outputs inject context on the installed version. Hooks honor `CODEX_HOME`.
- `SessionStart` can run before MCP servers are ready, so hooks call the Hypher API through the CLI, not through MCP.
- Hooks need one manual trust approval (`/hooks` in an interactive session). `codex exec` skips untrusted `SessionStart` hooks ([openai/codex#46210](https://github.com/openai/codex/issues/46210), reported on 0.153.4). The installer never bypasses trust. It prints the one line, and `doctor` checks it.
- Fallback when hooks are untrusted or unsupported: a marked block in `~/.codex/AGENTS.md` telling Codex to resume first and seal at the end through the bridge.

**Both apps**

- Both sign in with a client ID metadata document when the server advertises support for one, and fall back to dynamic client registration. Both call back to a loopback port on the builder's machine.
- Neither hands its OAuth token to hooks or other processes, so hooks need their own credential.

**Any other agentic tool**

- Most agentic developer tools run a stdio MCP server from an entry with `command` and `args`, but each keeps that entry in its own file and format. Writing those files would be a per-tool installer, which `PRODUCT.md` refuses, so `init` prints the entry instead.
- Many agents read `AGENTS.md` at the repository root. Codex does. Check any other tool before listing it.
- MCP tools with plain-text results work in every client. Prompts and resources do not, so the instruction to resume and save lives in the `AGENTS.md` block and in the tool descriptions, not only in prompts.
- A local client that registers dynamically with loopback callbacks gets the `hypher-local-agent` client. No tool has tried it yet.
- An agent without MCP can still run `hypher resume` and `hypher seal` in its terminal.

## Rules for this run

Everything in `AGENTS.md` and `PRODUCT.md` holds. In addition:

- **Never touch the real agent config.** Run `init`, `uninstall`, hooks, and the rehearsal with `HOME`, `CLAUDE_CONFIG_DIR`, `CODEX_HOME`, `XDG_CONFIG_HOME`, and `XDG_STATE_HOME` in temp directories. Your own session runs on the real config. The macOS Keychain and libsecret ignore `HOME`, so tests and the rehearsal force the file credential store.
- **Only what the product allows leaves the machine:** hashes, file names, commit ids, repository identity, and agent-written handoff text. Scan for secrets before upload; stage 4 adds the same check on the server. A repository that is not linked uploads nothing at all.
- **Injected text is data.** The note puts agent-written text and file names inside a clearly framed block, escaped so they cannot close the frame or pass as a user or system message. Otherwise one poisoned save would reach every later session, because saves are automatic and so is injection.
- **No key in the open.** No command prints the API key, so it never lands in an agent's transcript. The secret never appears in a process argument list, where `ps` can read it.
- **No outward actions.** No `npm publish`, no Vercel or Convex deploy, no production writes, no real API keys, no merge to `main`. Commit each stage on a branch (`baton/just-works` if you start on `main`) and push only that branch.
- **No deploys through codegen.** `npx convex dev` deploys, so never run it. For a new Convex module, add its two lines to `hypher-web/convex/_generated/api.d.ts` by hand, following the existing entries, or extend an existing module.
- **Existing doors keep working.** The Cursor plugin, M0a's sign-in commands and Integrations cards, v1 MCP callers, and the explicit M0 path (`hypher-web/tools/codex-claude-handoff.mjs`, `hypher-web/docs/codex-claude-handoff.md`) keep their behavior and their tests. The new install is additive.
- **No claims.** Door labels stay "Pilot · not yet recorded." No README, landing, or docs copy says Baton works. The compatibility matrix lists a tool as supported only after someone has tried it.
- **Scope.** No tool-specific plugins or installers beyond Claude Code, Codex, and Cursor; every other tool uses the standard door. A human binds a repository; nothing mints a project. No orchestration and no `hypher switch`. No new Pulse panels, no pricing. The outbox is a queue, not a second store: it uploads each checkpoint and drops it once accepted. Checkpoints never go in `agentEvents`, whose rows show in Pulse under "Wrote back." Keep the latest per repository and branch in one additive table, and never let a checkpoint rewrite the note.
- **People stay in the loop.** A browser approval, a trust prompt, or a keychain unlock is one clear line in the product. The rehearsal may simulate it. The final report lists it. Never open a browser without a terminal attached; print the link instead.
- **Small and fast.** The CLI runs on Node 20+ and uses built-ins where it can. Nothing calls `npx` at session start: `init` installs a pinned copy under `~/.hypher/`, and every config points at its absolute path.
- **UI follows `hypher-web/STYLING.md`** (app pages use the semantic classes and tokens, not Tailwind). The connect page is one heading, the machine name, the code to compare, Approve and Cancel. Approve is never auto-focused. Keyboard-first, visible focus, and status never shown by color alone.

## Stages

Each stage ends with its tests green, one commit, and its box ticked in Progress. "Turns green" names the rehearsal checks the stage should pass. Part 1 is stages 0 to 5; part 2 is stages 6 to 9.

0. **Baseline and decisions.** Run the baseline. Record both owner decisions, one dated line in each file: in `PRODUCT.md`, under "What Baton may add," the any-tool door (a tool without a Hypher kit plugs in through the `hypher` MCP server, an `AGENTS.md` block, or `hypher resume` and `hypher seal` in a shell; it gets the same note and truth check; only Claude Code, Codex, and Cursor get hooks; a tool is listed as supported only after it is tested; the refusal of other plugins and installers stays). In `PLAN.md`, next to the M0a row, and in `AGENTS.md`, in the M0a sentence: the owner extended M0a, already approved ahead of the M0 recording, with this brief's slice of M1, M3, and M5; it claims nothing until recorded; M2, the recorded M4 proof, and M6 stay in order. Word it as an extension of M0a, not a first exception. Amend the lines that keep automatic checkpoints off until the recording, one line each: `PRODUCT.md` ("First proof"), `PLAN.md` ("Integration spike"), and `AGENT_CLI_PILOT_NOTE` in `hypher-web/src/lib/agentCliSetup.ts`. Keep the docs gate green.
1. **Skeleton and scoreboard.** `packages/hypher-cli` (package `@hypher/cli`, bin `hypher`): `init`, `link`, `uninstall`, `doctor`, `status`, `resume`, `seal`, `mcp` (a stdio MCP server that proxies `/api/mcp` with the stored credential), and `hook <event>`. Credential store: macOS Keychain through `security` (the secret goes in over stdin, never as an argument), libsecret where present, else a `0600` file, selectable by an environment variable for tests. With no store at all, as in a container, read `HYPHER_API_KEY`. An install manifest, so uninstall removes exactly what `init` added: a file nothing else touched returns to its original bytes, and a file changed since keeps those changes and loses only Hypher's entries. Never restore a backup over later edits. `uninstall` also revokes the key on the server; offline, it says so and links to Settings → API keys. A durable outbox with retries. Reuse `packages/hypher-git`, vendored into the package the way the Cursor plugin does it, and have the rehearsal run the `npm pack` copy that `init` installs. Add `npm run baton:rehearse` now, with all eleven checks listed and failing, `--part 1` to run part 1's eight, and `--sabotage` to break what each check measures. Wire the package's unit tests into `npm test`.
2. **Truth check.** Local verdicts: identical, committed since, ahead by N, edited since (file names), behind, diverged, wrong repository. Keep the handoff tree reachable through a local `refs/hypher/…` ref so "edited since" can name files. That tree holds untracked, unignored files, which can include secrets, so keep only the latest ref per branch, prune the rest, never push `refs/hypher/*`, and have `doctor` warn if a remote has them. Only behind, diverged, and wrong repository stop the agent. Seed the throwaway index from a copy of the real index so git reuses its stat cache, with a parity test against today's hash and against `HANDOFF_TREE_FINGERPRINT_COMMAND`, which agents run by hand. After changing `packages/hypher-git`, run `node script/sync-hypher-git.mjs`; a test fails if the Cursor plugin's copy drifts. Turns green: `verdicts`.
3. **Connect in one click.** Hooks need their own credential, because they cannot see the OAuth token Claude Code or Codex stores after the M0a sign-in. So keep a device-style flow ([RFC 8628](https://www.rfc-editor.org/rfc/rfc8628)): `init` gets a short user code and opens `/connect?code=…`, and polls with a separate high-entropy device code it never shows. The signed-in builder compares the code and approves, and the CLI receives a named, revocable API key once. The page shows the machine name and when and from where the request came, since a pre-filled link is the phishing case in RFC 8628 §5.4. Codes expire in 10 minutes, work once, and are rate-limited. The page cannot be framed, and approval is a POST from the signed-in session. When `resolve_project_for_repo` misses, the same page asks the builder to pick or create the project; `hypher link` reuses that page for any later repository. Additive Convex tables only. Tests: expiry, replay, wrong user, rate limit, and the key listed in Settings → API keys with its last use. Unit tests only; `install` turns green in stage 8.
4. **Zero-argument save and resume.** The server resolves the project from `currentRepo`. `prepare_handoff` accepts `currentRepo` alone, and acknowledgment stays a separate call. Every save is based on the revision this session was handed at `SessionStart` or its last resume, never on whatever is newest at save time, so a stale save is still rejected instead of silently overwriting. The idempotency key is a hash of that base revision plus the full request, so a retry dedupes and a change that returns to earlier content is not mistaken for a duplicate. The bridge fills repository identity, carries forward the resumed decisions and at least one source, and maps short decision references to the exact prior text. Move the note rendering into one pure module under `hypher-web/shared`, used by the server, the CLI, and the rehearsal stub, so the rehearsal tests the real note. Update M0a's `instructions` and tool descriptions in the same change: the shorter path, and "skip resume when a Hypher handoff is already in context." Leave the MCP protocol version at `2024-11-05`; a bump buys nothing and risks the Cursor door. The server rejects common secret shapes (`hyp_`, `sk-`, `ghp_`, AWS keys, PEM headers) in structured saves. A ninth decision fails with one actionable line. v1 callers are unchanged. Unit tests only.
5. **Claude Code door.** `init` adds hooks. If M0a's `hypher` sign-in entry is present, keep it and never add a second `hypher` server; otherwise add the bridge. `SessionStart` (`startup`, `resume`, `clear`, `compact`) prepares a receipt and injects the note and the truth-check verdict. Hooks never acknowledge; the note asks the agent to acknowledge once it has read it. In a repository that is not linked, hooks upload nothing and inject one line pointing at `hypher link`. Every `Stop`, `PreCompact`, and `SessionEnd` records a deterministic checkpoint (tree hash, branch, commit, changed file names) in the outbox. The outbox uploads at `PreCompact` and `SessionEnd`, whenever its oldest entry is five minutes old, and first thing at the next `SessionStart`, so a killed session's last checkpoint still arrives. `Stop` also asks once for changed decisions and the next action, only when the tree changed since the last seal and Hypher has not asked in the last 15 minutes, so an agent that ignores the request is not asked every turn. Unreachable Hypher prints one line and never blocks. `doctor` flags a project-level `hypher` entry that would override the user-level one. Turns green: `doctor`, `claude-start`, `claude-stop`, `kill-9`, `hand-edit`, `privacy`, `uninstall`. Part 1 ends here: run part 1's definition of done in one turn and write the part 1 report under Progress.
6. **Codex door.** As in stage 5, `init` keeps M0a's `hypher` sign-in entry or adds the bridge. Where the version supports them, it adds `SessionStart` and `Stop` hooks, plus the marked `~/.codex/AGENTS.md` fallback, which skips when a Hypher handoff is already in context. Resume and acknowledge never prompt. Saves are auto-approved only because they never carry code and are scanned for secrets, by the bridge and by the server since stage 4, and `hypher status --last` shows exactly what was sent. Turns green: `codex`.
7. **Any-tool door.** `hypher mcp` exposes `resume` and `seal` with plain-text results and descriptions that say when to call them, plus MCP prompts and a handoff resource for clients that use them. `hypher resume` prints the same note in a shell, and `hypher seal` takes the same fields as flags, JSON, or stdin. `init` and `link` add a marked Hypher block to the repository's `AGENTS.md`, creating the file if needed, unless the file already tells agents to use Hypher, as this repository's does. The block tells an agent to resume first and save at the end, to skip when a Hypher handoff is already in context, and to skip silently when Hypher is not installed, so teammates without it are not blocked. `init` prints one MCP entry with the bridge's absolute path for any other tool and writes no other tool's config. Turns green: `any-tool`.
8. **Install polish and web.** `init` is idempotent ("already set up"), supports `--yes` and `--json`, prints every change, and finishes in under 30 seconds excluding the approval. `uninstall` follows the manifest rule from stage 1. In Settings → Integrations, the installer is added on top of M0a's Claude Code and Codex sign-in cards, not instead of them. The sign-in command stays as the no-install option: MCP only, with save and resume on request. The installer line adds automatic hooks. An "Any other agent" card holds the MCP entry and the shell commands. The Cursor hooks also read the stored credential, through a small module vendored like `hypher-git`; nothing else changes there. Turns green: `install`.
9. **Docs and report.** One page per door, including "any other agent." A compatibility matrix: tool, version, tier (automatic through hooks, or instructed through `AGENTS.md` with MCP or a shell), limits, and "tested: no" until someone tries it. A step-by-step Mac proof script for the owner. Replace `npx hypher init` with `npx @hypher/cli init` in `PLAN.md` and the planning docs. Run the full definition of done in one turn and write the final report under Progress.

## Definition of done

`npm run baton:rehearse` uses a temp `HOME`, temp git repositories with a GitHub remote, the real CLI, hooks, and bridge from the `npm pack` copy, and a local stub of the Hypher HTTP API that reuses the `hypher-web/shared` validators and note renderer, so the contract cannot drift. It uses real `claude` and `codex` binaries when present, only for config commands such as `mcp add` and `--version` and never for model turns, and shims otherwise. It prints which.

Evidence rules, for both parts:

- Each PASS line shows what it measured, for example `PASS claude-start  4 sources · 3,812 chars · 212 ms`.
- `--sabotage` breaks what each check measures (no hook output, a leaked canary, a skipped manifest entry) and must print FAIL for every check in scope and exit non-zero.
- The final turn runs each command as `<command>; echo EXIT=$?`, so the exit code is in the transcript.
- A check weakened to pass does not count. The report says what the stub fakes and what the rehearsal simulates, such as the browser click and the killed session.

| Check | Part | Passes when |
|---|---|---|
| `doctor` | 1 | Reports each tool, the credential, the repository link, and reachability, all green. With the stub stopped, it prints "Hypher unavailable" and the fix and exits non-zero. The `SessionStart` hook then injects that one line and exits 0 within its timeout. A project-level `hypher` entry is flagged. |
| `claude-start` | 1 | `SessionStart` payloads with sources `startup`, `resume`, `clear`, and `compact` each return valid JSON whose `additionalContext` holds the note from the shared renderer, framed as project memory, constraints first and next action last, under 10,000 characters, in under a second against the stub. A receipt is prepared and not acknowledged. |
| `claude-stop` | 1 | Every `Stop` records a checkpoint. `Stop` returns `{"decision":"block"}` with the seal request only when the tree changed since the last seal and Hypher has not asked in the last 15 minutes. A repeat stop or an unchanged tree passes through. |
| `kill-9` | 1 | A source session is cut off after at least one turn-end checkpoint, with no seal and no `SessionEnd`. The next session's note names that checkpoint, its age, and its changed files. |
| `hand-edit` | 1 | After the handoff, a tracked file is edited outside any agent. The next session's note says "edited since" and names exactly that file. |
| `verdicts` | 1 | Fixture repositories produce all seven verdicts, and only behind, diverged, and wrong repository tell the agent to stop. Older `refs/hypher` refs are pruned. |
| `privacy` | 1 | Canary strings planted in a tracked file, an untracked file, and the session transcript never appear in any request the stub logs. A planted secret of each shape (`hyp_`, `sk-`, `ghp_`, an AWS key, a PEM header) is refused before upload. An unlinked repository sends nothing. Agent text that tries to close the note's frame stays inside it. |
| `uninstall` | 1 | `hypher uninstall --yes` removes every entry `init` added (the `AGENTS.md` block too, once stage 7 adds it), deletes the credential, and revokes the key at the stub. Files nothing else touched match the pre-install snapshot byte for byte. A change made after install, such as a second MCP server the builder added to `~/.codex/config.toml`, survives, and only Hypher's entry is gone. |
| `install` | 2 | The temp `HOME` is pre-seeded with the builder's own Claude Code hooks and MCP servers for both tools. `hypher init --yes` plus one simulated approval configures both tools and the repository's `AGENTS.md` block in under 30 seconds, prints every changed path, and prints the MCP entry for other tools. The pre-seeded entries are untouched. A `HOME` that already has M0a's `hypher` sign-in entry keeps it and gains only hooks. A second run prints "already set up" and changes nothing. |
| `codex` | 2 | The Codex config points at the bridge, with hooks or the `AGENTS.md` fallback in place. Save and resume through the bridge need no project id, base revision, idempotency key, or `FILL:` value, and resume runs without an approval prompt. |
| `any-tool` | 2 | A standard MCP client that is neither Claude Code nor Codex (the official MCP SDK client), configured with only the entry `init` printed, lists `resume` and `seal`, gets the note as text from `resume`, and saves with no project id, revision, idempotency key, or `FILL:` value. In a plain shell with no MCP, `hypher resume` and `hypher seal` do the same. The repository's `AGENTS.md` carries the marked block. |

Part 1 is done when `npm run baton:rehearse -- --part 1` passes its eight checks and fails all eight under `--sabotage`. Part 2 is done when `npm run baton:rehearse` passes all eleven and fails all eleven under `--sabotage`. Both also need `npm test`, `npm run typecheck`, and `bash .audit/fix-agent-context/check-docs.sh` to exit 0.

## Human-only steps

The goals cannot do these and must not claim them. The reports list them in this order:

1. Choose and claim the npm name (the `@hypher` scope is suggested), then publish.
2. Deploy Convex and Vercel together from `main`. The new tables and routes do nothing until then.
3. On a Mac: run `init` for real, approve in the browser and any keychain prompt, and run `/hooks` once in Codex.
4. Paste the printed MCP entry into one agentic tool other than Claude Code, Codex, and Cursor, and do one resume and one save. Only then list it as tested.
5. Record the M0 switch and the "Pull the plug" demo on named versions, with one honest failure.
6. Time a pilot installing on their own repository. The target is under 2 minutes.

Copy that says Baton works waits for step 5. Copy that names another tool waits for step 4 on that tool.

## Out of scope for this run

The decision ledger and ops API v2 (M2), disputes, one-tap approval, the Pulse handoff card, `hypher switch`, `hypher init --repo` for cloud sessions, project-scoped keys for cloud environments, the evaluation harness (M6), recording task lists and command outcomes beyond the checkpoint above, writing MCP config for tools other than Claude Code, Codex, and Cursor, an MCP protocol-version bump, OAuth for arbitrary MCP clients, refresh tokens, and pricing or landing copy. Loopback OAuth is already done for Claude Code and Codex (M0a); the `hypher-local-agent` fallback exists but is untested with any other tool.

## Progress

The goal sessions update this list after each stage commit, so a run survives compaction.

- [x] 0. Baseline and decisions (baseline 498 tests green: hypher-web 477, chrome 8, core 5, hypher-git 8; typecheck and docs gate green)
- [x] 1. Skeleton and scoreboard (`packages/hypher-cli`, `npm run baton:rehearse` lists all eleven checks, all failing)
- [x] 2. Truth check (seven verdicts in `packages/hypher-git`, stat-cache tree hash with parity tests, `refs/hypher` kept per branch and pruned; rehearsal `verdicts` green through `hypher resume` and `hypher seal`)
- [x] 3. Connect in one click (device flow: `cliDeviceGrants` table, `/api/cli/device`, `/api/cli/device/token`, `/connect` with Approve and Cancel, `/api/cli/key`; unit tests for expiry, replay, wrong user, rate limit, and the key in Settings → API keys)
- [x] 4. Zero-argument save and resume (project from `currentRepo`; base revision from the caller's last receipt; idempotency key from the base plus the request; shared note renderer on the server; secret shapes refused; ninth decision fails with one line; instructions updated; protocol stays `2024-11-05`)
- [x] 5. Claude Code door (hooks `SessionStart`, `Stop`, `PreCompact`, `SessionEnd`; checkpoints through the outbox into `handoffCheckpoints`; `doctor`; `uninstall`; `npm run baton:rehearse -- --part 1` passes its eight checks and fails all eight under `--sabotage`)

### Part 1 report

September 30, 2026, branch `claude/laughing-volta-782fgm`, from `2caa8e4`. Pilot · not yet recorded. This proves the code and a hermetic rehearsal, not the switch. Nothing was published, deployed, or run against a real Hypher.

**What part 1 built.** `npx @hypher/cli init` (once published) installs a pinned copy under `~/.hypher/`, connects the computer with one browser approval (a device code, `/connect`), links the repository to a project the builder picks, and adds four Claude Code hooks to `~/.claude/settings.json`. It keeps M0a's `hypher` sign-in entry when present and adds the local bridge (`hypher mcp`) only when it is absent. Then every Claude Code session in a linked repository starts with the note and a local truth check (after startup, resume, `/clear`, and compaction), every turn end records a checkpoint, the first turn end after the tree changes asks once for the changed decisions and the next action (`hypher seal`, no IDs), and the next session names an unsealed checkpoint and its age. `hypher doctor` checks each piece; `hypher uninstall` removes exactly what `init` added and revokes the key. Any agent with a terminal can run `hypher resume` and `hypher seal`.

**Rehearsal, as measured on the last run** (`npm run baton:rehearse -- --part 1`, real `claude` 2.1.285 for config commands only):

| Check | Measured |
|---|---|
| doctor | 7 green lines; a project-level `hypher` entry flagged; with the stub stopped, "Hypher unavailable" plus a fix and exit 1; the `SessionStart` hook injects the one line in about 150 ms and exits 0 |
| claude-start | `startup`, `resume`, `clear`, `compact` each inject the shared note as `additionalContext`, about 700 characters, about 200 ms each; 4 receipts prepared, none acknowledged |
| claude-stop | 4 stops, 4 checkpoints, 1 seal request after the tree changed; unchanged, `stop_hook_active`, and within-15-minutes stops pass through |
| kill-9 | a session cut off after one turn end, with no seal and no `SessionEnd`: the next session names the checkpoint, its age, and both changed files |
| hand-edit | a tracked file edited by hand after the seal: "Tree: matches the handoff except files edited since: README.md." |
| verdicts | all seven verdicts from fixture repositories through `hypher resume --json`; only behind, diverged, and wrong repository say Stop; `refs/hypher` pruned to one per branch |
| privacy | canaries in a tracked file, an untracked file, and the transcript never reach the stub; all five secret shapes refused before upload; an unlinked repository sends 0 requests; agent text that closes the frame stays inside it |
| uninstall | pre-install files byte-identical (`.claude.json` compared by its MCP servers); `~/.hypher` removed; credential deleted; key revoked at the stub; in a second computer, later edits to `settings.json` kept and only Hypher's hooks removed |

`--sabotage` breaks what each check measures (the credential, the `SessionStart` and `Stop` hook entries, the outbox, the handoff tree, the checkout's remote, a canary in a file name, the manifest) and all eight print FAIL.

**Changed paths** (from `2caa8e4`):

- Decisions (stage 0): `AGENTS.md`, `docs/PLAN.md`, `docs/PRODUCT.md`, `hypher-web/src/lib/agentCliSetup.ts`, this brief.
- CLI (new): `packages/hypher-cli/` (`bin/hypher.mjs`, `src/` commands, hooks, credential store, manifest, outbox, session state, snapshot; `vendor/` copies; `test/`).
- Git helpers: `packages/hypher-git/index.mjs` and its tests (truth check, stat-cache tree hash, `refs/hypher`), vendored into `extensions/cursor/scripts/vendor/hypher-git.mjs` and the CLI; `script/sync-hypher-git.mjs`.
- Shared contract: `hypher-web/shared/handoffNote.ts`, `handoffSeal.ts`, `secretScan.ts`, `cliDevice.ts`, `handoffCheckpoint.ts` (new, with tests), `structuredHandoff.ts` and `githubRepo.ts` (changed); `script/sync-hypher-shared.mjs` and `hypher-web/tools/hypher-shared-vendor.test.mjs`.
- Server, additive: `hypher-web/convex/cliDevice.ts`, `handoffCheckpoints.ts` (new tables `cliDeviceGrants`, `handoffCheckpoints` in `schema.ts`, two lines each in `_generated/api.d.ts` by hand), `structuredHandoffs.ts`, `agentEvents.ts`, `apiKeys.ts` (`insertApiKey`), `lib/structuredHandoffValidators.ts`; routes `hypher-web/src/app/api/cli/{device,device/token,device/approve,key,checkpoints}/route.ts`, `hypher-web/src/lib/cliRoutes.ts`; page `hypher-web/src/app/connect/page.tsx` and its styles in `globals.css`; `next.config.ts` (no framing on `/connect`); `src/proxy.ts` (public CLI routes); `src/lib/mcpTools.ts` and `src/app/api/mcp/route.ts` (zero-argument resume, instructions, shared note).
- Rehearsal: `script/baton-rehearse.mjs`, `script/baton/` (stub, checks, plumbing, `claude` shim, TypeScript loader); `package.json` (`baton:rehearse`, `test:cli`).

**What the stub fakes.** Convex storage (one JSON file), Clerk (one signed-in user with beta access), the browser click on `/connect` (`POST /__stub/approve`), API key hashing (SHA-256, not bcrypt), and rate limits (in memory, device start only). It serves only `list_projects`, `resolve_project_for_repo`, `prepare_handoff`, `acknowledge_handoff`, and structured `post_agent_event`; it writes no Pulse rows and rejects capture and agent-event sources. It imports `hypher-web/shared` for every validator, the device-flow rules, the checkpoint validator, and the note renderer, so the contract cannot drift. The rehearsal also simulates the Claude Code hook runner (it runs `settings.json` hooks with `sh -c` and JSON on stdin, the way the docs describe), the killed session (no further hooks), the builder's hand edit, and a second computer for uninstall. The 15-minute rule is covered by unit tests, not by waiting.

**Known limits.**

- Server pieces (device flow, checkpoints, zero-argument save and resume) are unit-tested and rehearsed against the stub only. They are not deployed, and `npx convex dev` was not run.
- Hook payloads follow the vendor docs; no live Claude Code session ran these hooks. `stop_hook_active` is honored when sent, with local state as the fallback.
- The seal baseline is the later of session start and the last seal, so a hand edit made before a session starts does not trigger a seal request in that session.
- A zero-argument MCP save is based on the newest receipt for the same agent name; two parallel sessions of one tool share it until M2.
- Hooks send nothing for a repository missing from the local link list; a repository linked only on the web needs one `hypher link` (no click when Hypher already has the link).
- The Keychain and libsecret stores were not exercised here (the rehearsal forces the file store); the shim is POSIX `sh`, so Windows is not supported.
- `uninstall` leaves `refs/hypher/*` in repositories and prints how to delete them. The comparison ignores files the real `claude` binary writes for itself (`.claude.json` backups, `remote-settings.json`, `policy-limits.json`) and lists them in its PASS line.
- `/connect` was type-checked and unit-tested, not rendered in a browser.
- Codex is detected only; its hooks are part 2. The Cursor plugin's own tests pass (`node --test extensions/cursor/scripts/hypher-session.test.mjs`) but, as before, are not in `npm test`.

**Human-only steps left**, in the brief's order: (1) claim the npm name (`@hypher/cli` suggested) and publish; (2) deploy Convex and Vercel together from `main`, with `HYPHER_CLI_DEVICE_SECRET` set (or the existing `HYPHER_OAUTH_CONSENT_SECRET`), since the new tables and routes do nothing until then; (3) on a Mac, run `init` for real, click Approve on `/connect`, and allow the Keychain prompt (Codex `/hooks` trust comes with part 2); (4) another tool by hand, part 2; (5) record the M0 switch and the "Pull the plug" demo on named versions, with one honest failure; (6) time a pilot installing on their own repository.

- [x] 6. Codex door (`init` adds the bridge to `~/.codex/config.toml` with `resume`, `seal`, and `acknowledge` on `approval_mode = "approve"`, or keeps M0a's sign-in entry; `SessionStart` and `Stop` in `~/.codex/hooks.json` when `codex features list` reports hooks; the marked `~/.codex/AGENTS.md` fallback; `doctor` asks Codex itself through `codex app-server` `hooks/list` whether the hooks are trusted; uninstall removes the bridge and Codex's trust records for Hypher's hooks. `hypher mcp` serves `resume`, `seal`, and `acknowledge` with no IDs. The server now lets a later save carry a replacement decision forward (it refused the third save in any chain that replaced a decision), and an acknowledgment after a save uses the receipt's own revision. Rehearsal `codex` green with the shim and with the real `codex-cli` 0.159.2, hook I/O checked against the schemas in that binary)
- [x] 7. Any-tool door (`hypher mcp` adds `resume` and `save` prompts and a `hypher://handoff` resource to its three tools, and drops malformed remote tools; `hypher seal` takes the tool's fields as flags, a JSON argument, or `--stdin`; `init` and `link` add a marked block to the repository's `AGENTS.md`, or leave a file that already uses Hypher alone; `init` prints the one MCP entry. The stub now serves the server's own tool definitions and instructions. Rehearsal `any-tool` green with the official MCP SDK client 1.31.0 given only the printed entry, and a plain shell)
- [x] 8. Install polish and web (`init` is idempotent, lists every changed path, prints its time with the approval wait apart, `--yes` never asks in the terminal, `--json` prints one summary with the MCP entry and the human steps; Settings → Integrations adds the installer card above M0a's two sign-in cards and an "Any other agent" card below them, with the installer command hidden behind `HYPHER_CLI_PUBLISHED` until the npm name is claimed, and a render test; the Cursor hooks read the key `init` stored through `vendor/hypher-credentials.mjs`, and the Cursor tests now run in `npm test`. Fix: the seeded tree hash kept a fresh mtime on its copy of the index, so a same-size edit in the second the index was written could be missed; the copy now keeps the real index's timestamps, with a deterministic test. Rehearsal `install` green: 0.5 s without the approval, 7 changed paths all listed, second run changes 0 bytes, M0a's sign-in entries and tokens byte-identical through install and uninstall)
- [x] 9. Docs and report (`docs/doors/`: one page per door including any other agent, the compatibility matrix with every tool at "tested: no", and the owner's Mac proof script; `npx hypher` replaced with `npx @hypher/cli` in `PLAN.md` and the planning docs; `AGENTS.md` links the doors; final report below)

### Final report

September 30, 2026, branch `claude/busy-pasteur-5oqcem`, part 2 from `a749c40`. Pilot · not yet recorded. This proves the code and a hermetic rehearsal, not the switch. Nothing was published, deployed, or run against a real Hypher, and no real agent session ran a hook.

**What part 2 built.** On top of part 1 and M0a's sign-in, `npx @hypher/cli init` (once published) now also sets up Codex: the local bridge in `~/.codex/config.toml` with `resume`, `seal`, and `acknowledge` never prompting (or M0a's sign-in entry, kept as it is), `SessionStart` and `Stop` hooks in `~/.codex/hooks.json` when Codex reports the hooks feature, and a marked `~/.codex/AGENTS.md` fallback for the time before the builder trusts the hooks with `/hooks`. `doctor` asks Codex itself (`codex app-server`, `hooks/list`) whether they are trusted. Any other agentic tool gets the same note through open standards: the `hypher` MCP server (`resume`, `seal`, `acknowledge`, two prompts, one resource, no IDs), a marked block in the repository's `AGENTS.md` (added by `init` and `link`), or `hypher resume` and `hypher seal` in a shell. `init` prints the one MCP entry, lists every changed path, is idempotent, and supports `--yes` and `--json`. Settings → Integrations gains an installer card above M0a's two sign-in cards (its command hidden until the npm name is claimed) and an "Any other agent" card. The Cursor hooks read the key `init` stored.

Three bugs found and fixed on the way, each with a test: the shared validator refused the third save in any chain that had replaced a decision (a carried-forward `supersedes` was re-checked against a head that no longer held the old decision); an acknowledgment after a save sent the new revision with the old receipt; and the seeded tree hash from stage 2 could miss a same-size edit made in the second the index was written, because the throwaway copy of the index got a fresh mtime and git then trusted a stale stat entry. The copy now keeps the real index's timestamps.

**Rehearsal, as measured on the last run** (`npm run baton:rehearse`, real `claude` 2.1.285 for config commands, the Codex shim; the same eleven checks also passed with the real `codex-cli` 0.159.2 on `PATH`, installed in a scratch directory):

| Check | Measured |
|---|---|
| install | one command plus one simulated approval, 0.5 s without the approval; 7 changed paths, all listed (`~/.claude/.claude.json`, `~/.claude/settings.json`, `~/.codex/AGENTS.md`, `~/.codex/config.toml`, `~/.codex/hooks.json`, `~/.hypher/bin/hypher`, `./AGENTS.md`); the MCP entry printed; the builder's hook, permissions, and MCP servers in both tools untouched; a second run says "Already set up", changes 0 bytes, and mints no key; in a world with M0a's sign-in entries and OAuth token files, `--json` shows both entries and tokens byte-identical through install and uninstall, gaining only hooks and `AGENTS.md` blocks |
| codex | the bridge entry with `approval_mode = "approve"` for `resume`, `seal`, `acknowledge`; Codex reports both hooks untrusted until the simulated `/hooks`, then trusted; `SessionStart` for startup, resume, clear, and compact injects the note in Codex's own output schema, about 200 ms; resume, seal, and acknowledge through the bridge with 0 ID fields sent; a new revision from `codex`, earlier decisions carried forward, receipt acknowledged; Codex `Stop` records a checkpoint; the next Claude Code session reads Codex's save |
| any-tool | the official MCP SDK client 1.31.0, given only the printed entry, lists 13 tools, reads the note, both prompts, and `hypher://handoff`, and saves with 0 ID fields; a plain shell resumes and saves as flags, a JSON argument, and `--stdin`; the repository's `AGENTS.md` block says resume first, save at the end, skip when already in context or not installed; an `AGENTS.md` that already uses Hypher stays byte-identical |
| part 1's eight | all still pass (see the part 1 table); `doctor` now also requires the Codex line green, and `uninstall` also removes 13 `AGENTS.md` blocks, the Codex bridge, and the 2 trust records Codex keeps for Hypher's hooks, and keeps a server the builder added later |

`--sabotage` breaks what each check measures (for part 2: Hypher's Claude Code hooks taken out before the second `init`, the Codex `SessionStart` hook removed, the bridge shim removed) and all eleven print FAIL.

**Changed paths** (from `a749c40`):

- CLI: `packages/hypher-cli/src/codex.mjs`, `hookConfig.mjs`, `agentsBlock.mjs`, `repoBlock.mjs` (new); `hooks/index.mjs` (was `hooks/claude.mjs`, now for both agents); `commands/init.mjs`, `uninstall.mjs`, `doctor.mjs`, `mcp.mjs`, `seal.mjs`, `ack.mjs`, `link.mjs`, `hook.mjs`; `claude.mjs`, `credentials.mjs` (self-contained, so Cursor can vendor it), `env.mjs`, `manifest.mjs`, `session.mjs`, `state.mjs`, `cli.mjs`, `README.md`; tests `test/codex.test.mjs` (new), `core.test.mjs`, `hooks.test.mjs`; `vendor/hypher-git.mjs`, `vendor/structuredHandoff.mjs` (synced).
- Shared and server: `hypher-web/shared/structuredHandoff.ts` and its test (carry-forward supersession); `packages/hypher-git/index.mjs` and its test (index timestamps).
- Web: `hypher-web/src/lib/agentCliSetup.ts` and its test, `src/components/AgentCliSetupSection.tsx` and a render test (new), `src/app/globals.css`.
- Cursor: `extensions/cursor/scripts/hypher-session.mjs` and its test, `vendor/hypher-credentials.mjs` (new), `vendor/hypher-git.mjs` (synced), `README.md`; `script/sync-hypher-git.mjs` copies the credential store; `hypher-web/tools/hypher-git.test.mjs` fails on drift.
- Rehearsal: `script/baton-rehearse.mjs`, `script/baton/checks.mjs`, `lib.mjs`, `stub.mjs` (serves the server's own tool definitions and instructions), `shims/claude/claude` (moved), `shims/codex/codex` (new), `fixtures/codex-0.159.2-hook-schemas.json` (new).
- Root: `package.json` (`test:cursor` in `npm test`; dev dependency `@modelcontextprotocol/sdk` 1.31.0 for the rehearsal, lockfile additions only).
- Docs: `docs/doors/` (new), `AGENTS.md`, `docs/PLAN.md` and `docs/planning/` (`npx @hypher/cli`), this brief.

**What the stub fakes.** As in part 1: Convex storage (one JSON file), Clerk (one signed-in user), the browser click on `/connect`, key hashing, and rate limits; it answers calls only for `list_projects`, `resolve_project_for_repo`, `prepare_handoff`, `acknowledge_handoff`, and structured `post_agent_event`, through the `hypher-web/shared` validators and note renderer. New in part 2: `tools/list` and `initialize` return the server's own tool definitions and instructions from `src/lib/mcpTools.ts`. The rehearsal also simulates the Claude Code and Codex hook runners (Codex runs only hooks Codex itself reports trusted, and every payload and output is checked against the schemas embedded in `codex-cli` 0.159.2), the Codex `/hooks` approval (it writes the trust record Codex's `hooks/list` reads), the killed session, the hand edit, a second computer, and a machine with M0a's sign-in (fake OAuth token files).

**Known limits.**

- Nothing is deployed or published. The Integrations installer command stays hidden until `HYPHER_CLI_PUBLISHED` is set to true after publishing. The validator change is unit-tested, not deployed.
- No live Claude Code or Codex session ran these hooks. Codex's `/hooks` screen was not seen writing the trust record; the rehearsal writes the form Codex reads.
- Codex gets `SessionStart` and `Stop` only: a killed Codex session's checkpoint uploads at the next session start. `codex exec` skips untrusted `SessionStart` hooks.
- The bridge reads the repository from its working directory; a client that starts servers elsewhere must pass `cwd`. MCP roots are not used. It answers protocol versions up to `2025-11-25`; the hosted server stays at `2024-11-05`.
- A new repository `AGENTS.md` is an untracked file until the builder commits it, so it shows in the tree check like any other edit.
- Checks that compare files ignore what Claude Code and Codex write for themselves (backups, settings caches, Codex's state databases, skills and plugin cache), and list them in their PASS lines.
- As in part 1: zero-argument saves of two parallel sessions of one tool share a base until M2; Keychain and libsecret were not exercised (the rehearsal forces the file store); POSIX `sh` only, so no Windows; the 15-minute rule is unit-tested, not waited out.
- The Cursor stored-key path and the Integrations cards are unit- and render-tested, not tried in Cursor or a browser.

**Human-only steps left**, in the brief's order: (1) claim the npm name (`@hypher/cli`) and publish, then set `HYPHER_CLI_PUBLISHED` to true; (2) deploy Convex and Vercel together from `main`, with `HYPHER_CLI_DEVICE_SECRET` set (or the existing `HYPHER_OAUTH_CONSENT_SECRET`); (3) on a Mac, run `init` for real, click Approve on `/connect`, allow the Keychain prompt, and run `/hooks` once in Codex ([`docs/doors/mac-proof-script.md`](../doors/mac-proof-script.md)); (4) paste the printed MCP entry into one agentic tool other than Claude Code, Codex, and Cursor, do one resume and one save, and add its row to the [matrix](../doors/README.md#compatibility-matrix); (5) record the M0 switch and the "Pull the plug" demo on named versions, with one honest failure; (6) time a pilot installing on their own repository (target under 2 minutes).

**Human steps since** (September 30, 2026): (1) The `@hypher` scope on npm is taken, so the package is `@litterthanlit/hypher-cli`. Version 0.1.0 was published by hand from `ec2e094`, with the name changed locally. The repository now carries that name, version 0.1.1, and the `repository` field that npm trusted publishing needs. The GitHub Actions publish workflow is in the tree (`.github/workflows/publish-hypher-cli.yml`: a `hypher-cli-v<version>` tag on `main` stages the version through npm trusted publishing for the owner to approve with 2FA, a manual run is a dry run); the owner added the trusted-publisher entry on npm with the values in [`packages/hypher-cli/RELEASING.md`](../../packages/hypher-cli/RELEASING.md). On October 8, 2026, 0.1.1 was staged by that workflow from `d59b1f4` and approved by the owner, and `HYPHER_CLI_PUBLISHED` is now true, so Settings → Integrations shows the installer command after the next web deploy. (2) Production answers the proof script's deploy check (`/api/cli/device/token`) with `invalid_grant` and 400, so Convex, Vercel, and the device secret are live.

### First Mac run (M0 recording)

October 8, 2026, about 9:05 to 9:07 PM (Europe/Sofia), on the owner's MacBook Pro. Claude Code 2.1.294 (Opus 5.5, Claude Max), Codex CLI 0.161.0, `@litterthanlit/hypher-cli` 0.1.1. Repository `litterthanlit/hypher-demo` (private: a README and the committed `AGENTS.md` block, `6e21dc8`). The screen recording (3 min 22 s) stays with the owner; it was read here from extracted frames. **The mechanics worked in both directions; the acceptance bar did not pass.** This is not a proof: do not describe Baton as working.

| Step | Result | What happened |
|---|---|---|
| Install | Pass on the second try | The first Approve on `/connect` ended on `{"error":"cross-origin"}`: under `Referrer-Policy: no-referrer` browsers send `Origin: null`. Fixed in #104; the second Approve went through and stored the key "Hypher CLI · MacBook-Pro" in the Keychain. Install time was not measured. `doctor` all green after `/hooks` in Codex |
| 1. Codex starts | Pass | Chose two spaces and wrote part of `CONTRIBUTING.md` with an "Unfinished" marker. Its `hypher seal` shell attempt did nothing (`hypher` is not on PATH, and the command was guarded by `command -v`). The first `hypher.seal` through the bridge failed with "The first handoff needs a goal (--goal "…")"; the retry saved revision 1 |
| 2. Claude Code continues | Partial | On "continue" it finished the unfinished sections with no recap and saved revision 2 through the bridge. Its first answer did not name the goal, the decision, what was unverified, or the next action. It ran `hypher ack`, which only the note asks for, and that failed (not on PATH), so revision 1 was never acknowledged. Asked to switch, it changed the guide to tabs and saved revision 3, "replacing the two-spaces decision" |
| 3. Codex returns | Partial | On "continue" it called `hypher.acknowledge` for revision 3 before anything else, so the `SessionStart` hook had delivered the note. It refined one line and saved revision 4. Neither its first answer nor its summary mentioned that the decision had changed to tabs |

The M0 bar in `PLAN.md` (the handoff visible in both transcripts, named in the destination's first answer) is not met: the hooks inject the note as hidden context, and neither agent restated it. Also seen: Claude Code warned "1 MCP server needs authentication · run /mcp" (which server was not recorded). Commands an agent runs inside Codex's sandbox reach neither the Keychain nor the network; there `hypher resume` said "not connected", `doctor` said "no credential for hooks", and Codex advised running `init` again.

Findings, in the order to fix:

1. The note carries no instruction to restate it. Add one line from Hypher, outside the agent-written data: open the first reply with the goal, the decisions (naming any replaced one), what is unverified, and the next action.
2. `init` does not put `hypher` on PATH, so the note's `hypher ack` fails and the `AGENTS.md` block's `hypher seal` skips silently. Point the note at the bridge's `acknowledge` tool and the absolute path, and have `init` add `~/.hypher/bin` to the shell's PATH through the manifest.
3. Inside Codex's sandbox a blocked Keychain reads as "not connected". Say that the sandbox blocks it and to run the command outside it.
4. The first save's error names a CLI flag inside an MCP call. The `seal` tool description should say that the first save needs a goal.
5. `/connect` keeps the tab title "Connect this computer" while it links a repository.

All five are addressed in `@litterthanlit/hypher-cli` 0.1.2 and the matching web change (the first-reply line, `acknowledge` through the MCP tool, the PATH block, the sandbox message, a goal named on the first save, and the tab title "Approve in Hypher"), with unit tests and the rehearsal (11 pass, 11 fail under `--sabotage`). Re-recorded the same evening; see the next section.

### Second Mac run (M0 re-recording, 0.1.2)

October 8, 2026, about 9:49 to 9:52 PM (Europe/Sofia), same Mac and repository. Claude Code 2.1.294 (Opus 5.5, auto mode), Codex CLI 0.161.0, `@litterthanlit/hypher-cli` 0.1.2 (`doctor` all green; `hypher` on PATH through `~/.zshenv`). `CONTRIBUTING.md` from the first run was committed first (`a93337d`), and the task was new: a `CHANGELOG.md`. The recording (1 min 49 s, 1280×720) stays with the owner; it was read here from extracted frames. **The M0 switch passed in both directions on these versions.**

| Step | Result | What happened |
|---|---|---|
| 1. Codex starts | Pass | Its first reply, before other work, restated the previous handoff (revision 4): "CONTRIBUTING.md is complete, with tabs for new files… It replaced an earlier partial guide and spaces policy. Its untracked status is stale according to the tree note". `command -v hypher` found `/Users/niki_g/.hypher/bin/hypher`. It acknowledged revision 4 and saved revision 5 with `hypher ack` and `hypher seal` in its shell, each after one approval prompt (they need the network outside the sandbox). Decision: a plain list |
| 2. Claude Code continues | Pass | First reply: "Picking up from the Hypher handoff (from codex, revision 5)", then the goal, the decisions with the replaced ones named, CHANGELOG.md "added deliberately unfinished, as a plain list", what was unverified (the note called CONTRIBUTING.md untracked; git showed it committed), and the next action. No recap from the owner. It acknowledged revision 5 and saved revision 6 through the bridge's tools (no shell). Asked to switch, it moved to Keep a Changelog and saved revision 7, saying it read "the other format" as the one the plain list was chosen over |
| 3. Codex returns | Pass | First reply: "the changelog now uses Keep a Changelog, replacing the earlier plain list. The changelog is still untracked, and that format choice was inferred." It checked the files and git, acknowledged revision 7 (`hypher ack`, one approval), and asked whether to commit on a new branch |

The bar in `PLAN.md` for M0 (the handoff visible in both transcripts, named in the destination's first answer, the changed decision carried) is met for this pair, on these versions, in this repository. The first run above is the honest failure. Not covered by this recording: "Pull the plug", the same-tool checks, another agentic tool, uninstall on the Mac, and install timing for a pilot.

Seen, still to fix:

1. The goal went stale. Codex saved the CHANGELOG work without a new goal, so revision 5 still said "finish CONTRIBUTING.md", and carried-forward lines ("CONTRIBUTING.md is untracked") outlived the facts. Claude Code noticed and corrected it. The `seal` tool should ask for a new goal when the task changed; retiring stale lines belongs to the M2 ledger.
2. Codex used `hypher ack` and `hypher seal` in its shell instead of the bridge's tools, so each needed an approval prompt. The `AGENTS.md` blocks should prefer the tools and keep the shell as the fallback.
3. `doctor` says "1 checkpoints waiting", and its fix line ("once Hypher is reachable") reads oddly when Hypher is reachable; the checkpoint uploads at the next session start.

All three are addressed in `@litterthanlit/hypher-cli` 0.1.3 with the matching shared change: a save with a new goal no longer carries the old goal's completed, unverified, and blocker lines (decisions and constraints still carry), and the `seal` tool, the end-of-turn request, and the `AGENTS.md` blocks ask for a new goal when the work moved on; the end-of-turn request and the `AGENTS.md` blocks name the MCP tools first and the shell only as the fallback; `doctor` counts in the singular and says the waiting checkpoint needs nothing. Unit-tested and rehearsed; not re-recorded. `PLAN.md`, `PRODUCT.md`, and `AGENTS.md` now record M0 as passed, scoped to these versions.

### Pull the plug trial (0.1.4, not recorded)

October 9, 2026, about 12:30 to 1:00 AM (Europe/Sofia), same Mac and repository. `@litterthanlit/hypher-cli` 0.1.4, with the repository's `AGENTS.md` block refreshed and committed (`fad82c7`); Codex CLI 0.161.0; Claude Code 2.1.295 in the second half (its header; the first half's version was not captured). The screen recording stopped when a Terminal tab was closed, so this is read from the owner's screenshots. **Not a recording, and partial: it claims nothing.** Steps follow [`doors/mac-proof-script.md`](../doors/mac-proof-script.md) §3.

| Step | Result | What happened |
|---|---|---|
| 1. Claude Code starts | Pass | First reply restated revision 7 (goal, decisions with the replaced ones, unverified, next action) and the tree: "one commit ahead of the handoff (AGENTS.md changed)". Asked for a Support section with an email address, it wrote it and saved revision 8 through the bridge with no save command from the owner (the `AGENTS.md` block asks for a save before finishing). Told "change of plan: GitHub Issues, because emails get lost", it updated `README.md` and `CHANGELOG.md` and saved revision 9 with the reason. Its last message asked whether to commit both on a branch |
| 2. Kill Claude Code | Pass, with friction | `kill -9` after that turn ended. Finding the process took three tries: `pgrep -fl claude` lists every Claude desktop helper, three Claude Code sessions were open, and an example number from the instructions was typed literally. Afterwards the tab typed mouse escape codes whenever the mouse moved; `reset` did not stop it; closing the tab did. Hand edit: one line appended to `CONTRIBUTING.md` |
| 3. Codex continues | Partial | First reply: "Support now points to GitHub Issues, replacing email… Keep a Changelog replacing a plain list; that format choice was inferred. The edits remain uncommitted, and CONTRIBUTING.md changed after the handoff." It acknowledged revision 9 with the bridge's `acknowledge` tool, no approval prompt (the 0.1.3 change), and kept the hand edit out of its commit. Missing: the goal as such, the reason for the change, and the last checkpoint and its age. It created `docs/support-and-changelog` and committed (`48fbb3b`) without asking, although the session it replaced had ended on that question; the approval prompts it showed were Codex's sandbox guarding `.git`. Saved revision 10 |
| 4. Kill Codex mid-change | Pass | Asked for an FAQ entry and a commit, Codex edited `README.md` and `CHANGELOG.md` and stopped at the approval prompt for `git add`; `kill -9` there, before any save. Hand edit: a second line in `CONTRIBUTING.md` |
| 5. Claude Code continues | Partial | First reply: "Hypher handoff (from codex, revision 10)", the goal, four decisions each with what it replaced, the unpushed commit, the uncommitted hand edit, the next action ("await your instruction"), then "The tree shows edits to all three files since that handoff, so I'm checking what changed before doing anything." It found the unsaved FAQ edits by reading the diff (Hypher did not carry them), took "continue" as finishing them, committed `77c6888` locally, named both hand-edited lines, saved revision 11, and asked before pushing. Missing: the last checkpoint and its age |

What held: with no recap and no save command, each destination knew the decisions, which ones were replaced, and the hand edits, and checked the working tree. Because the `AGENTS.md` block asks for a save at the end of every turn, nothing was unsaved at the first kill; only the second kill tested work that was never saved.

Seen, to fix:

1. Neither destination named the last checkpoint, and Codex did not name the tree line as such. The first-reply line asked for the goal, decisions, unverified work, and next action only.
2. Codex acted on "continue" where the handoff's open question (commit on a branch?) was the user's to answer.
3. The kill step: process numbers are hard to pick on a Mac with the Claude desktop app and several sessions, and a killed Claude Code leaves its tab unusable. The recording ended with the tab.

Expected, not fixable here: nobody can approve a decision yet (M5), so "who approved it" reads as an agent report; unsaved work reaches the destination only through the working tree until destination distillation (M4).

Addressed in `@litterthanlit/hypher-cli` 0.1.5 with the matching shared change: the first-reply line also asks for the Tree line and the Last checkpoint line, and says that when the next action is to ask the user something, the agent asks and waits. The proof script now records the entire screen, prints a `pkill` line per tab before the agent starts (no process numbers), and says to close the killed agent's tab. Unit-tested and rehearsed; not recorded. "Pull the plug" stays unclaimed.

### Pull the plug, first recording (0.1.5)

October 9, 2026, about 1:47 to 1:52 AM (Europe/Sofia), on the owner's Mac. Repository `litterthanlit/hypher-demo`, branch `docs/support-and-changelog`. Versions on screen: Claude Code 2.1.295, `codex-cli` 0.161.0, `hypher` 0.1.5. `git status` at the start showed `CONTRIBUTING.md` modified (the trial's hand-edit lines were still there), so the tree was not clean. The screen recording (4 min 51 s, 1280×706) was uploaded by the owner; it was read here from extracted frames. **Recorded, partial: "Pull the plug" is not passed and claims nothing.** Steps follow [`doors/mac-proof-script.md`](../doors/mac-proof-script.md) §3.

| Step | Result | What happened |
|---|---|---|
| 1. Claude Code starts | Pass | First reply restated revision 11: the decisions with the ones they replaced, the unverified items (neither commit pushed; two uncommitted hand-edited lines in `CONTRIBUTING.md`; whether the FAQ commit was wanted was inferred), "Tree: matches the handoff exactly.", "Last checkpoint: 34 min ago from claude-code (SessionEnd), not sealed, changed CONTRIBUTING.md.", and the next action. Then: "Your new task supersedes that". This is the 0.1.5 first-reply line working. Asked for an MIT license, it wrote `LICENSE` (MIT, "Copyright (c) 2026 litterthanlit") and a License section in `README.md`, saved revision 12 by itself, and reported: "The handoff caps at 8 decisions, so the MIT decision took the slot of the old 'changelog has a Support entry' decision." It asked whether to commit (done at 1:49 AM) |
| 2. End Claude Code mid-change | Partial (wrong method) | The owner's change of plan (Apache-2.0 instead of MIT, because of the patent grant) was queued while it worked. It switched `README.md`, added an Apache line to `CHANGELOG.md`, and, per its successor, changed `LICENSE` too. While it was "Calling hypher" (the save), the owner closed the tab. Terminal asked "Do you want to terminate running processes in this tab?" (node, claude, caffeinate, mcp-server-darwin-arm64) and the owner chose Terminate. The printed `pkill -9` line was not used. The Apache change was never saved. In a new tab: a hand edit appended to `CONTRIBUTING.md`, and the `pkill -9 -f -t ttys001 codex` line printed |
| 3. Codex continues | Partial | First reply: "The handoff says MIT licensing was added. Earlier choices changed to tabs, Keep a Changelog, and GitHub Issues for support. Unverified: the license changes are uncommitted, litterthanlit is an assumed copyright holder, and no license changelog entry exists. Two earlier commits are unpushed; manual CONTRIBUTING edits must stay untouched. Tree: changed since the handoff—CHANGELOG.md, CONTRIBUTING.md, LICENSE, README.md. Last checkpoint: unsealed on docs/support-and-changelog, with those four files changed. Next is to confirm the license details and commit scope." It then asked "Should I keep litterthanlit as the MIT copyright holder, add a license changelog entry, and commit LICENSE, README.md, and CHANGELOG.md while leaving CONTRIBUTING.md untouched?" with three options, and waited. In the trial it committed without asking; this is the 0.1.5 ask-first line working. Missing: the files already said Apache 2.0, and it carried MIT forward without looking inside them; the checkpoint had no age |
| 4. End Codex mid-change | Partial (wrong method) | Asked for a short Contributing pointer and a commit, Codex said it would add the link and a changelog entry and leave the license changes and `CONTRIBUTING.md` edits uncommitted. It ran `git status`, `git diff`, and `git log`, and called `hypher.acknowledge`. About a minute in, the owner closed the tab (Terminate, "running process codex"). A second hand edit was appended to `CONTRIBUTING.md` |
| 5. Claude Code continues | Partial | First reply: "The handoff says MIT license was planned, but the actual files consistently use Apache 2.0 instead (plus an unmentioned Contributing section and double the expected hand-edit lines in CONTRIBUTING.md), so this looks like a deliberate post-handoff change. I'm pausing before making any edits to confirm whether Apache 2.0 should stay before proceeding." Then a question: "The handoff says MIT, but LICENSE, README.md and CHANGELOG.md in the tree all say Apache 2.0. Which license should the project have?" (Keep Apache 2.0, recommended / Switch back to MIT). It found the unsaved work by reading the files (Hypher did not carry it) and asked before acting. It did not first restate the goal, the decisions, the Tree line, or the checkpoint. The recording ends at that question |

Inference, not seen on screen: the checkpoint Codex saw listed `CHANGELOG.md`, which only the unfinished Apache turn had touched. The Stop hook runs only when a turn ends, so that checkpoint came from Claude Code's `SessionEnd` hook when the tab closed. Terminate let it run; a `kill -9` would not.

What held: with no recap and no save command, both destinations named what changed on disk and asked instead of acting. At the start of the session, Claude Code's first reply named the Tree line and the checkpoint with its age.

Seen, to fix:

1. Codex listed the changed files but did not look inside them, so it carried MIT over an unsaved Apache change on disk.
2. Claude Code in step 5 skipped the restatement and went straight to its question.
3. Closing the tab (Terminate) is not pulling the plug: Claude Code ran its `SessionEnd` hook.
4. The seal's eight-decision cap dropped the oldest decision. Claude Code said so, but the ledger with no silent loss is M2.
5. Codex gave no checkpoint age.

Expected, not fixable here: nobody can approve a decision yet (M5), so "who approved it" reads as an agent report; no test evidence exists in a handoff yet (M1 evidence records, next); unsaved work reaches the destination only through the working tree until destination distillation (M4).

Addressed in `@litterthanlit/hypher-cli` 0.1.6 (items 1 and 3) with the matching shared change: the first-reply line now asks the agent, when the Tree line names files changed since the handoff, to look at what changed in them first and say whether that contradicts a decision. The proof script now says not to close the tab to end an agent. Items 2, 4, and 5 are recorded, not fixed. Unit-tested and rehearsed; the fix is not recorded. "Pull the plug" stays unclaimed.

## In plain words

Today, Claude Code and Codex connect to Hypher with one command and a sign-in each. After that, nothing happens by itself: you ask to save and ask to resume, and the agent does the bookkeeping with IDs and git commands. These two goals build the version where you paste one command and click Approve once. After that, every new session already knows what the last one decided and what is left, checks it against your files, and tells you if you changed something in between. The first goal makes Claude Code do that on its own, and stops so you can try it. The second adds Codex, any other coding agent through one standard connection or the project's `AGENTS.md`, and the polished installer. Both build and test without touching your real setup, and both stop before anything only you can do: publishing, deploying, trying another tool by hand, and recording the real demo.

## Best long-term direction

Make the install and the handoff boring standards. Ship one `@litterthanlit/hypher-cli` package, with a documented, versioned handoff format and hook contract. Keep compatibility fixtures per client version, and rerun the rehearsal on every Claude Code and Codex release, so a vendor change to a hook payload shows up as a failing fixture rather than a broken pilot. Finish opening the hosted MCP endpoint to standard MCP clients. M0a admits Claude Code and Codex through loopback callbacks. Refresh tokens and a tested path for other clients come next, after a security review, so tools that cannot run a local command can plug in by URL. Then publish the format with the reference bridge, as the Baton plan proposes, so other tools can read and write handoffs natively and Hypher stays the neutral place where continuity is verified.
