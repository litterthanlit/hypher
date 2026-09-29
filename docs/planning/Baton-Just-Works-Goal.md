# Baton, just works: goal brief

September 29, 2026 · Goal brief · [Baton plan](Baton-Implementation-Plan.md) · [Gap analysis](Handoff-Gap-Analysis.md) · [Launch plan](Launch-Plan.md)

[`docs/PRODUCT.md`](../PRODUCT.md) and [`docs/PLAN.md`](../PLAN.md) still win. This file is the brief for one long-running `/goal` session in Claude Code or Codex. Nothing here is shipped. Running the goal records two owner decisions: build a thin slice of Baton M1, M3, and M5 before the M0 Mac recording, and serve any agentic developer tool through open standards instead of per-tool plugins. Stage 0 writes both into `PRODUCT.md`, `PLAN.md`, and `AGENTS.md`. A finished goal proves the code and a hermetic rehearsal. It does not prove the switch. The recording still decides what we can claim.

## The goal

Paste it from the repository root, on a branch that has this file. It is under 4,000 characters, the limit in both tools.

```text
/goal Make Hypher Baton plug and build. One command and one browser click install it for Claude Code and Codex in any git repository. Any other agentic developer tool plugs in through open standards (one MCP server, an AGENTS.md block, or the hypher CLI in a shell) with nothing tool-specific to build. After that, every new session starts already knowing the last handoff and the state of the working tree: no save or resume command in Claude Code or Codex, no recap, and no IDs to fill in anywhere. Read docs/PRODUCT.md, then follow docs/planning/Baton-Just-Works-Goal.md stage by stage. If it is missing, stop and say so. Commit each stage when its tests pass, and tick it in the brief's Progress list.

Owner decisions: build this slice of Baton M1, M3 and M5 before the M0 Mac recording, and serve any agentic tool through those standards. Stage 0 records both in PRODUCT.md, PLAN.md and AGENTS.md. All other rules there still hold.

Hard rules:
- Never run init, uninstall, hooks or the rehearsal against the real HOME, ~/.claude or ~/.codex. Point HOME, CLAUDE_CONFIG_DIR, CODEX_HOME and the XDG dirs at temp directories.
- Never upload code, diffs, transcripts or secrets. Only hashes, file names, repository and commit identity, and agent-written handoff text leave the machine.
- No npm publish, no deploy, no production writes, no real API keys, no merge to main. Work on a branch (baton/just-works if you start on main), and push only that branch.
- Claim nothing. Labels stay "Pilot · not yet recorded", and a tool is listed as supported only after it is tested. No tool-specific plugins or installers beyond Claude Code, Codex and Cursor. No project auto-minting, orchestration, hypher switch, new Pulse panels or pricing changes.
- Cursor, v1 MCP callers and the explicit M0 path keep working.
- A human step (browser approval, Codex /hooks trust, a keychain prompt) is one clear line in the product. Simulate it only in the rehearsal, and list it in the report.

Done only when the final turn shows fresh output, from commands run in that turn, of:
1. npm run baton:rehearse exiting 0 with a PASS line for every check, none skipped: install (one command plus one simulated approval; idempotent; lists every change; leaves existing config alone), doctor (all green; with Hypher down it says "Hypher unavailable" and gives the fix), claude-start (SessionStart startup, resume, clear and compact inject the note as additionalContext, under 10,000 characters), claude-stop (asks once for decisions and the next action, only when the tree changed), kill-9 (with no seal, the next session names the last checkpoint and its age), hand-edit (resume names the file edited since the handoff), verdicts (all seven), codex (no project id, revision, idempotency key or FILL: value), any-tool (a standard MCP client given only the printed snippet, and a plain shell, each resume and save with no IDs; the AGENTS.md block is in place), privacy (canaries in code and transcript never leave; a planted secret is refused) and uninstall (removes only what init added; untouched files come back byte for byte; later edits survive). The rehearsal runs the real CLI, hooks and bridge. Only the Hypher HTTP API is stubbed, and the stub reuses the hypher-web/shared validators.
2. npm test, npm run typecheck and bash .audit/fix-agent-context/check-docs.sh exiting 0.
3. The final report, also written into the brief: changed paths, what the stub fakes, known limits, and the human-only steps left (npm name and publish, deploy, a real Mac install, one more tool tried by hand, the recordings).

A check weakened to pass does not count. If 60 turns pass without meeting this, stop and report what remains and why.
```

How to run it:

| Tool | Before you paste | While it runs |
|---|---|---|
| Claude Code | Trust the folder. Switch to auto mode so goal turns run unattended. | `/goal` shows the condition, turns, tokens, and the evaluator's last reason. `/goal clear` stops it. |
| Codex CLI | If `/goal` is missing, add `goals = true` under `[features]` in `~/.codex/config.toml`. | `/goal` shows status; `/goal pause`, `/goal resume`, `/goal clear`. Codex marks the goal done itself, so the goal text asks for fresh evidence first. |

In Claude Code a small model judges the goal against the transcript after every turn. It cannot read files, which is why the goal names each check and asks for fresh output in the final turn.

It runs locally or in a cloud session. Nothing in the definition of done needs access to hypher.app.

## What "just works" means

The builder's whole experience:

1. Settings → Integrations shows one line: `npx @hypher/cli init`. They copy it and paste it in any git repository.
2. The CLI finds Claude Code, Codex, and Cursor. It opens the browser once, on "Connect this computer," and the builder clicks Approve. If the repository is not linked, the same page asks them to pick its project. Hypher never creates one on its own.
3. The CLI prints every file it changed, the one MCP entry for any other agent, and how to undo it.
4. The builder works. Claude Code quits, crashes, hits a limit, compacts, or gets `/clear`. Nobody types save.
5. The builder opens Codex, or Claude Code again, and types "continue." Its first answer names the goal, the changed decision and its status, what is unverified, any file edited since the handoff, and the next action. It continues.
6. In any other agentic tool, the builder pastes that one MCP entry, or nothing at all when the tool reads `AGENTS.md` and has a terminal. The repository's `AGENTS.md` tells the agent to resume first and save at the end. It gets the same note and the same truth check. Only the automatic hooks are missing.
7. In another repository, `hypher link` binds it with one click. `hypher uninstall` puts the machine back exactly as it was.

The feel:

- **One command, at most one click.** No copied API keys, no environment variables, no file edits, no IDs.
- **Standards first.** Every tool reaches the same note through MCP, `AGENTS.md`, or a shell command. Only Claude Code, Codex, and Cursor get hooks, so only they are automatic.
- **Silent when it works.** One plain line when it does not, with the fix: "Hypher unavailable; starting without it. Run `hypher doctor`."
- **Fast.** Session start adds well under a second when Hypher is reachable. A timeout never blocks a session.
- **Honest.** Labels stay "Pilot · not yet recorded." Every line in the note says how it is known. A tool is listed as supported only after someone has tried it.

`init`, roughly:

```text
Hypher · Baton

  ✓ Claude Code 2.1.x      found
  ✓ Codex 0.153.x          found
  – Cursor                 not found

  Connect this computer → hypher.app/connect   code KQ7-M2P
  ✓ Approved · key "Hypher CLI · studio-mbp" (revoke in Settings → API keys)
  ✓ acme/checkout → project "Checkout"

  Changed
    ~/.hypher/bin/hypher         installed 0.1.0
    ~/.claude.json               + MCP server hypher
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
Next: fix rounding in src/cart/totals.ts.
```

## Where it stands

Verified at `b238357`. Re-check each row before building on it.

| Friction | Evidence | Stage |
|---|---|---|
| `npx hypher` runs someone else's package. `hypher` on npm is a hyphenation library (0.2.5). `@hypher/cli` and `hypher-cli` are unpublished, and this repo already uses the `@hypher/` prefix (`packages/core`). | `npm view hypher` | 1 |
| Setup is manual per repository: create a key, export `HYPHER_API_KEY`, copy `.mcp.json` or `.codex/config.toml`, trust the folder. | `hypher-web/src/lib/agentCliSetup.ts` | 8 |
| The save and resume commands shell out to `node hypher-web/tools/codex-claude-handoff.mjs`, which exists only in this repository. | `.claude/commands/*.md`, `.agents/skills/*/SKILL.md` | 4, 7 |
| Saving takes `FILL:` values, a base revision, a new idempotency key, a project id, and a full snapshot with exact-text `supersedes`. | `hypher-web/tools/codex-claude-handoff.mjs`, `hypher-web/shared/structuredHandoff.ts` | 4 |
| Resume needs `projectId` plus an equal `destinationProjectId`, then a separate acknowledgment. Codex asks for approval on `prepare_handoff` and `post_agent_event`. | `hypher-web/convex/structuredHandoffs.ts`, `.codex/config.toml` | 4, 6 |
| Tools other than Claude Code, Codex, and Cursor have no path. There is no shell resume or save, and the hosted endpoint's OAuth admits only the Cursor and Grok redirects, so any other MCP client needs a pasted key. | `hypher-web/src/lib/oauthBridge.ts` | 7 |
| OAuth cannot serve a CLI. Dynamic registration accepts only the Cursor and Grok redirect allowlist, only `authorization_code` is granted, and tokens expire after 30 days with no refresh. | `hypher-web/src/lib/oauthBridge.ts`, `hypher-web/src/app/oauth/token/route.ts`, `hypher-web/convex/oauth.ts` | 3 |
| API keys reach the whole account. A CLI key should carry its machine's name so it can be revoked on its own. Project scope is M5 and out of scope here. | `hypher-web/convex/apiKeys.ts` | 3 |
| Hooks have no credential of their own. The Cursor hooks need `HYPHER_API_KEY` or `HYPHER_ACCESS_TOKEN` in the hook process. | `extensions/cursor/scripts/hypher-session.mjs` | 1, 8 |
| MCP `initialize` answers protocol `2024-11-05` with no `instructions`. | `hypher-web/src/app/api/mcp/route.ts` | 4 |
| Resume compares commits as strings. The ancestry helpers exist but are not wired in. | `packages/hypher-git/index.mjs` (`commitRelation`) | 2 |
| The tree hash starts from `read-tree HEAD` in an empty throwaway index, so `add -A` re-hashes every file. That is too slow for every session start on a large repository. | `packages/hypher-git/index.mjs` (`worktreeTreeHash`) | 2 |
| Nothing is automatic: no session-start delivery, no checkpoint, no seal. The hook stub only prints a reminder. | `.claude/settings.hooks.stub.json` | 5, 6 |
| Each list in a handoff holds at most eight items, so a ninth decision is rejected. | `hypher-web/shared/structuredHandoff.ts` (`MAX_ITEMS`) | Out of scope (M2). Fail with one actionable line. |

Already done. Do not rebuild: handoff text in tool results, `FILL:` rejection, the throwaway-index tree hash, any `owner/repo` in the helper, hook receipts ignored for staleness, the revision diff in the note, `CLAUDE.md` importing `AGENTS.md`, the shared `packages/hypher-git` module, and the Cursor hooks and MCP path.

Baseline at `b238357`: `npm test` (478 tests across four suites), `npm run typecheck`, and the docs gate pass. If `npm ci` fails in the `onnxruntime-node` postinstall, a binary download, use `npm ci --ignore-scripts`. The tests do not need it.

## Client facts

From vendor docs on September 29, 2026. Re-verify on the installed versions and record them in the compatibility matrix.

**Claude Code**

- User-scope MCP: `claude mcp add --scope user hypher -- <command>`, removed with `claude mcp remove hypher`.
- User-level hooks live in `~/.claude/settings.json`. No CLI adds hooks, so merge the JSON without touching the builder's own entries, and back it up. A plugin (`claude plugin marketplace add <dir>`, then `claude plugin install <name>@<marketplace> --scope user`) can bundle hooks, MCP, and commands instead. Pick one and write down why.
- `SessionStart` sources: `startup`, `resume`, `clear`, `compact`, `fork`. Inject with `{"hookSpecificOutput":{"hookEventName":"SessionStart","additionalContext":"…"}}`. Each string is capped at 10,000 characters; longer output is swapped for a file path and a preview.
- `Stop` fires at every turn end and blocks with top-level `{"decision":"block","reason":"…"}`. Never block twice in a row: use `stop_hook_active` when the version sends it, else local state.
- `PreCompact` and `SessionEnd` exist for checkpoints. Set short, explicit hook timeouts.
- The docs do not say MCP server `instructions` reach the model. Hooks and tool-result text are the channels to rely on.
- Check what runs before a folder is trusted (permissions docs, "what runs before you trust a folder").
- Claude Code reads `CLAUDE.md`, not `AGENTS.md`, so the `AGENTS.md` block does not reach it. Its hooks do.
- Cloud sessions run repository hooks, not user-level ones. The cloud kit is a later goal.

**Codex CLI** (0.153.x at the time of writing)

- MCP: `codex mcp add hypher -- <command>`.
- Lifecycle hooks exist (`SessionStart`, `Stop`, `PreCompact`, `PostCompact`, `SessionEnd`, `UserPromptSubmit`, `PostToolUse`, and more) in `~/.codex/hooks.json` or inline `[[hooks.<Event>]]` tables in `~/.codex/config.toml`, in the same JSON shape as Claude Code. Verify which outputs inject context on the installed version.
- `SessionStart` can run before MCP servers are ready, so hooks call the Hypher API through the CLI, not through MCP.
- Hooks need one manual trust approval (`/hooks` in an interactive session). `codex exec` skips untrusted `SessionStart` hooks ([openai/codex#46210](https://github.com/openai/codex/issues/46210)). The installer never bypasses trust. It prints the one line, and `doctor` checks it.
- Fallback when hooks are untrusted or unsupported: a marked block in `~/.codex/AGENTS.md` telling Codex to resume first and seal at the end through the bridge.

**Any other agentic tool**

- Most agentic developer tools run a stdio MCP server from an entry with `command` and `args`, but each keeps that entry in its own file and format. Writing those files would be a per-tool installer, which `PRODUCT.md` refuses, so `init` prints the entry instead.
- Many agents read `AGENTS.md` at the repository root. Codex does. Check any other tool before listing it.
- MCP tools with plain-text results work in every client. Prompts and resources do not, so the instruction to resume and save lives in the `AGENTS.md` block and in the tool descriptions, not only in prompts.
- An agent without MCP can still run `hypher resume` and `hypher seal` in its terminal.

## Rules for this run

Everything in `AGENTS.md` and `PRODUCT.md` holds. In addition:

- **Never touch the real agent config.** Run `init`, `uninstall`, hooks, and the rehearsal with `HOME`, `CLAUDE_CONFIG_DIR`, `CODEX_HOME`, `XDG_CONFIG_HOME`, and `XDG_STATE_HOME` in temp directories. Your own session runs on the real config.
- **Only what the product allows leaves the machine:** hashes, file names, commit ids, repository identity, and agent-written handoff text. Scan for secrets before upload. The server rejects them too.
- **No outward actions.** No `npm publish`, no Vercel or Convex deploy, no production writes, no real API keys, no merge to `main`. Commit each stage on a branch (`baton/just-works` if you start on `main`) and push only that branch.
- **Existing doors keep working.** The Cursor plugin, v1 MCP callers, and the explicit M0 path (`hypher-web/tools/codex-claude-handoff.mjs`, `hypher-web/docs/codex-claude-handoff.md`) keep their behavior and their tests. The new install is additive.
- **No claims.** Door labels stay "Pilot · not yet recorded." No README, landing, or docs copy says Baton works. The compatibility matrix lists a tool as supported only after someone has tried it.
- **Scope.** No tool-specific plugins or installers beyond Claude Code, Codex, and Cursor; every other tool uses the standard door. A human binds a repository; nothing mints a project. No orchestration and no `hypher switch`. No new Pulse panels, no pricing. The outbox is a queue, not a second store: it uploads checkpoints to existing tables, for example as the receipt-style event the Cursor session-end hook already posts, and drops them once accepted. Checkpoints never show as Pulse writebacks and never rewrite the note.
- **People stay in the loop.** A browser approval, a trust prompt, or a keychain unlock is one clear line in the product. The rehearsal may simulate it. The final report lists it.
- **Small and fast.** The CLI runs on Node 20+ and uses built-ins where it can. Nothing calls `npx` at session start: `init` installs a pinned copy under `~/.hypher/`, and every config points at its absolute path.
- **UI follows `hypher-web/STYLING.md`** (app pages use the semantic classes and tokens, not Tailwind). The connect page is one heading, the machine name, the code to compare, Approve and Cancel. Approve is never auto-focused. Keyboard-first, visible focus, and status never shown by color alone.

## Stages

Each stage ends with its tests green, one commit, and its box ticked in Progress. "Turns green" names the rehearsal checks the stage should pass.

0. **Baseline and decisions.** Run the baseline. Record both owner decisions, one dated line in each file: in `PRODUCT.md`, under "What Baton may add," the any-tool door (a tool without a Hypher kit plugs in through the `hypher` MCP server, an `AGENTS.md` block, or `hypher resume` and `hypher seal` in a shell; it gets the same note and truth check; only Claude Code, Codex, and Cursor get hooks; a tool is listed as supported only after it is tested; the refusal of other plugins and installers stays). In `PLAN.md`, under "Baton, in order," and in `AGENTS.md`, after the open-slice sentence: the owner approved this brief's slice ahead of the M0 recording; it claims nothing until recorded; M2, the recorded M4 proof, and M6 stay in order. Keep the docs gate green.
1. **Skeleton and scoreboard.** `packages/hypher-cli` (package `@hypher/cli`, bin `hypher`): `init`, `link`, `uninstall`, `doctor`, `status`, `resume`, `seal`, `mcp` (a stdio MCP server that proxies `/api/mcp` with the stored credential), `hook <event>`, and `token`. Credential store: macOS Keychain through `security`, libsecret where present, else a `0600` file, selectable by an environment variable for tests. With no store at all, as in a container, read `HYPHER_API_KEY`. The secret never appears in a process argument list, where `ps` can read it. An install manifest, so uninstall removes exactly what `init` added: a file nothing else touched returns to its original bytes, and a file changed since keeps those changes and loses only Hypher's entries. Never restore a backup over later edits. A durable outbox with retries. Reuse `packages/hypher-git`. Add `npm run baton:rehearse` now, with all eleven checks listed and failing, and wire the package's unit tests into `npm test`.
2. **Truth check.** Local verdicts: identical, committed since, ahead by N, edited since (file names), behind, diverged, wrong repository. Keep the handoff tree reachable through a local `refs/hypher/…` ref so "edited since" can name files. Only behind, diverged, and wrong repository stop the agent. Seed the throwaway index from a copy of the real index so git reuses its stat cache, with a parity test against today's hash. Turns green: `verdicts`.
3. **Connect in one click.** A device-style flow ([RFC 8628](https://www.rfc-editor.org/rfc/rfc8628)): `init` gets a short code and opens `/connect?code=…`. The signed-in builder compares the code and approves, and the CLI receives a named, revocable API key once. Codes expire in 10 minutes, work once, and are rate-limited. The page cannot be framed, and approval is a POST from the signed-in session. When `resolve_project_for_repo` misses, the same page asks the builder to pick or create the project; `hypher link` reuses that page for any later repository. Additive Convex tables only. Tests: expiry, replay, wrong user, rate limit, and the key listed in Settings → API keys with its last use. Unit tests only; `install` turns green in stage 8.
4. **Zero-argument save and resume.** The server resolves the project from `currentRepo`. `prepare_handoff` accepts `currentRepo` alone, and acknowledgment stays a separate call. The bridge fills repository identity, the base revision, and an idempotency key derived from the content. It also maps short decision references to the exact prior text. Negotiate a current MCP protocol version, keep `2024-11-05` clients working, and add server `instructions`. A ninth decision fails with one actionable line. v1 callers are unchanged. Unit tests only.
5. **Claude Code door.** `init` adds the MCP server and hooks. `SessionStart` (`startup`, `resume`, `clear`, `compact`) injects the note and the truth-check verdict. In a repository that is not linked yet, it injects one line pointing at `hypher link`. Every `Stop`, `PreCompact`, and `SessionEnd` records a deterministic checkpoint (tree hash, branch, commit, changed file names) in the outbox. The outbox uploads at `PreCompact` and `SessionEnd`, whenever its oldest entry is five minutes old, and first thing at the next `SessionStart`, so a killed session's last checkpoint still arrives. `Stop` also asks once for changed decisions and the next action, only when the tree changed since the last seal and no seal happened in the last 15 minutes. Unreachable Hypher prints one line and never blocks. Turns green: `claude-start`, `claude-stop`, `kill-9`, `hand-edit`, `privacy`.
6. **Codex door.** `init` adds the MCP server and, where the version supports them, `SessionStart` and `Stop` hooks, plus the marked `~/.codex/AGENTS.md` fallback. Resume and acknowledge never prompt. Saves are auto-approved only because the bridge scans them and never sends code, and `hypher status --last` shows exactly what was sent. Turns green: `codex`.
7. **Any-tool door.** `hypher mcp` exposes `resume` and `seal` with plain-text results and descriptions that say when to call them, plus MCP prompts and a handoff resource for clients that use them. `hypher resume` prints the same note in a shell, and `hypher seal` takes the same fields as flags, JSON, or stdin. `init` and `link` add a marked Hypher block to the repository's `AGENTS.md`, creating the file if needed. The block tells an agent to resume first and save at the end, and to skip silently when Hypher is not installed, so teammates without it are not blocked. `init` prints one MCP entry with the bridge's absolute path for any other tool and writes no other tool's config. Turns green: `any-tool`.
8. **Install polish and web.** `init` is idempotent ("already set up"), supports `--yes` and `--json`, prints every change, and finishes in under 30 seconds excluding the approval. `uninstall` follows the manifest rule from stage 1. Settings → Integrations leads with the one command, adds an "Any other agent" card with the MCP entry and the shell commands, and keeps the manual snippets below. The Cursor hooks also read the stored credential; nothing else changes there. Turns green: `install`, `doctor`, `uninstall`.
9. **Docs and report.** One page per door, including "any other agent." A compatibility matrix: tool, version, tier (automatic through hooks, or instructed through `AGENTS.md` with MCP or a shell), limits, and "tested: no" until someone tries it. A step-by-step Mac proof script for the owner. Replace `npx hypher init` with `npx @hypher/cli init` in `PLAN.md` and the planning docs. Run the full definition of done in one turn and write the final report under Progress.

## Definition of done

`npm run baton:rehearse` prints one PASS line per check, none skipped, and exits 0. It uses a temp `HOME`, temp git repositories with a GitHub remote, the real CLI, hooks, and bridge, and a local stub of the Hypher HTTP API that reuses `hypher-web/shared` validators and renderers so the contract cannot drift. It uses real `claude` and `codex` binaries when present and shims otherwise, and prints which.

| Check | Passes when |
|---|---|
| `install` | The temp `HOME` is pre-seeded with the builder's own Claude Code hooks and MCP servers for both tools. `hypher init --yes` plus one simulated approval configures both tools and the repository's `AGENTS.md` block in under 30 seconds, prints every changed path, and prints the MCP entry for other tools. The pre-seeded entries are untouched. A second run prints "already set up" and changes nothing. |
| `doctor` | Reports each tool, the credential, the repository link, and reachability, all green. With the stub stopped, it prints "Hypher unavailable" and the fix and exits non-zero. The `SessionStart` hook then injects that one line and exits 0 within its timeout. |
| `claude-start` | `SessionStart` payloads with sources `startup`, `resume`, `clear`, and `compact` each return valid JSON whose `additionalContext` holds the note, framed as project memory, constraints first and next action last, under 10,000 characters, in under a second against the stub. |
| `claude-stop` | Every `Stop` records a checkpoint. `Stop` returns `{"decision":"block"}` with the seal request only when the tree changed since the last seal and no seal happened in the last 15 minutes. A repeat stop or an unchanged tree passes through. |
| `kill-9` | A source session is cut off after at least one turn-end checkpoint, with no seal and no `SessionEnd`. The next session's note names that checkpoint, its age, and its changed files. |
| `hand-edit` | After the handoff, a tracked file is edited outside any agent. The next session's note says "edited since" and names exactly that file. |
| `verdicts` | Fixture repositories produce all seven verdicts, and only behind, diverged, and wrong repository tell the agent to stop. |
| `codex` | The Codex config points at the bridge, with hooks or the `AGENTS.md` fallback in place. Save and resume through the bridge need no project id, base revision, idempotency key, or `FILL:` value, and resume runs without an approval prompt. |
| `any-tool` | A standard MCP client that is neither Claude Code nor Codex (the official MCP SDK client), configured with only the entry `init` printed, lists `resume` and `seal`, gets the note as text from `resume`, and saves with no project id, revision, idempotency key, or `FILL:` value. In a plain shell with no MCP, `hypher resume` and `hypher seal` do the same. The repository's `AGENTS.md` carries the marked block. |
| `privacy` | Canary strings planted in a tracked file, an untracked file, and the session transcript never appear in any request the stub logs. A `hyp_`-shaped secret planted in a handoff field is refused before upload. |
| `uninstall` | `hypher uninstall --yes` removes every entry `init` added, including the `AGENTS.md` block, and deletes the credential. Files nothing else touched match the pre-install snapshot byte for byte. A change made after install, such as a second MCP server the builder added to `~/.codex/config.toml`, survives, and only Hypher's entry is gone. The pre-seeded config survives. |

`npm test`, `npm run typecheck`, and `bash .audit/fix-agent-context/check-docs.sh` also exit 0.

A check weakened to pass does not count. The report says what the stub fakes and what the rehearsal simulates, such as the browser click and the killed session.

## Human-only steps

The goal cannot do these and must not claim them. The final report lists them in this order:

1. Choose and claim the npm name (the `@hypher` scope is suggested), then publish.
2. Deploy Convex and Vercel together from `main`. The new tables and routes do nothing until then.
3. On a Mac: run `init` for real, approve in the browser and any keychain prompt, and run `/hooks` once in Codex.
4. Paste the printed MCP entry into one agentic tool other than Claude Code, Codex, and Cursor, and do one resume and one save. Only then list it as tested.
5. Record the M0 switch and the "Pull the plug" demo on named versions, with one honest failure.
6. Time a pilot installing on their own repository. The target is under 2 minutes.

Copy that says Baton works waits for step 5. Copy that names another tool waits for step 4 on that tool.

## Out of scope for this run

The decision ledger and ops API v2 (M2), disputes, one-tap approval, the Pulse handoff card, `hypher switch`, `hypher init --repo` for cloud sessions, project-scoped keys for cloud environments, the evaluation harness (M6), recording task lists and command outcomes beyond the checkpoint above, writing MCP config for tools other than Claude Code, Codex, and Cursor, OAuth for arbitrary MCP clients on the hosted endpoint (loopback redirects and refresh tokens), and any pricing or landing copy.

## Progress

The goal session updates this list after each stage commit, so the run survives compaction.

- [ ] 0. Baseline and decisions
- [ ] 1. Skeleton and scoreboard
- [ ] 2. Truth check
- [ ] 3. Connect in one click
- [ ] 4. Zero-argument save and resume
- [ ] 5. Claude Code door
- [ ] 6. Codex door
- [ ] 7. Any-tool door
- [ ] 8. Install polish and web
- [ ] 9. Docs and report

Final report: not written yet.

## In plain words

Today, moving work between Claude Code and Codex means setup in every project, a pasted key, and a save ritual with IDs to fill in. This goal asks one long agent session to build the version where you paste one command and click Approve once. After that, every new session already knows what the last one decided and what is left, checks it against your files, and tells you if you changed something in between. Claude Code and Codex do it automatically. Any other coding agent gets the same memory by plugging in one standard connection, or just by reading the project's `AGENTS.md` and running one command. The session builds and tests all of it without touching your real setup. It stops before anything only you can do: publishing, deploying, trying another tool by hand, and recording the real demo.

## Best long-term direction

Make the install and the handoff boring standards. Ship one `@hypher/cli` package, with a documented, versioned handoff format and hook contract. Keep compatibility fixtures per client version, so a vendor release that changes a hook payload shows up as a failing fixture rather than a broken pilot. Open the hosted MCP endpoint to any standard MCP client through OAuth with loopback redirects and refresh tokens, after a security review, so tools that cannot run a local command can plug in by URL. Then publish the format with the reference bridge, as the Baton plan proposes, so other tools can read and write handoffs natively and Hypher stays the neutral place where continuity is verified.
