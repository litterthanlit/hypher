# Build order

[`PRODUCT.md`](./PRODUCT.md) is what Hypher is. This file is **order**.

Working promise: **Switch agents without starting over.**

This milestone is reliable continuation between two agents on the same local working tree. First pair: Codex CLI and Claude Code. Explicit handoff and resume come first; then Baton makes the handoff continuous, automatic, and verified. The loop stays dump / capture → one note → writeback. A warmer session 2 and a switch to another agent are the same job.

`docs/planning/` is the detail behind this sequence. If it disagrees with [`PRODUCT.md`](./PRODUCT.md) or this file about what to build next, those two win.

---

## Already in the product

Do not rebuild these to start the spike.

- **Phase 1a — done.** After a dump is assigned, and after a matched `handoff` / `build_log`, Hypher updates the note: summary, direction, decisions, constraints, next action. Same guts as `/api/project-memory/generate`. No Generate button. Receipts thicken the note without Accept. Accept stays for `question` and `suggestion`. GitHub `build_log`s stay signals.
- **Phase 1b — in the Cursor plugin.** `extensions/cursor/hooks/hooks.json` runs `session-start.mjs` and `session-end.mjs`. Automatic inject and hook writeback need `HYPHER_ACCESS_TOKEN` or `HYPHER_API_KEY` in the hook process. Hooks do not run on Cursor cloud agents. `/hypher-brief` and `/hypher-handoff` stay manual overrides.
- **MCP load — keep using it.** Cloud agents and any session the hooks miss call `resolve_project_for_repo`, then `get_project_context` once, and post one `handoff` at the end. [`AGENTS.md`](../AGENTS.md) carries that. Skipping it makes the next session cold.
- GitHub stays a signal. Unmatched repos do not mint projects. Pulse stays three things: latest captures, the note, writebacks.

Packet quality still matters. It is not the next coding slice.

---

## This milestone

### P0. Doc lock

This change. [`PRODUCT.md`](./PRODUCT.md), this file, and [`AGENTS.md`](../AGENTS.md) name the promise, the handoff contents, the first proof, what already works, and what is parked.

Done when: those three files tell one story, and they do not describe Codex or Claude adapters as shipped.

### Done. Integration spike

Codex CLI and Claude Code on one workspace. Same local working tree.

On each side, show three things: a useful checkpoint, storage, and delivery into a new session. Explicit save and resume are the path. Automatic checkpoints may be built and rehearsed under the M0a extension (owner decision, September 30, 2026), but count only where lifecycle support is verified on the recorded version. Use supported tools. Do not build on private transcript formats.

Record the exact client versions.

Acceptance: one real switch in each direction, including a changed decision and unfinished work, with source references and the correct destination project. The destination verifies branch, commit, and dirty state. Memory does not move code.

If a surface cannot do this, narrow the support list immediately. Do not wrap an unproven integration in UI.

Recorded October 8, 2026: Codex CLI 0.161.0 → Claude Code 2.1.294 → Codex on `litterthanlit/hypher-demo` with `@litterthanlit/hypher-cli` 0.1.2, both directions, with a changed decision and unfinished work. Each destination's first reply restated the handoff and checked the working tree. The 0.1.1 run the same day is the honest failure. The support list is those two CLIs on macOS; other versions are untested. Details: [`planning/Baton-Just-Works-Goal.md`](./planning/Baton-Just-Works-Goal.md).

### Then. Smallest round trip

Reuse the existing Convex app and MCP tools. Do not add a second database for this proof.

Active agent → structured proposal → Hypher validation and revision → durable memory → destination note → delivery receipt.

- The active agent proposes the handoff. It already has the conversation. No compulsory second model call on every switch.
- Every write has an idempotency key and an expected base revision. A stale write reconciles against the current revision.
- The proposal matches the handoff in [`PRODUCT.md`](./PRODUCT.md): goal, constraints, decisions and reasons, completed versus unverified work, blockers, next action, sources, repository / branch / commit, dirty state as metadata.
- Preparation records the destination and revision. A separate destination acknowledgment records that the agent reports reading the handoff; useful continuation still needs a real observed run.
- Reuse current MCP endpoints. Do not invent a second protocol beside them.

Tests that belong on this ticket: duplicate submission, stale revision, changed decision, wrong project, failed delivery.

The revisioned save and resume path lives on the existing Convex `handoffs` table and MCP (`post_agent_event` to save, `prepare_handoff` to prepare, `acknowledge_handoff` after the destination reads it). The latest structured snapshot is the Builder Brief; old note entries remain history. A simulated round trip covers failure cases. That is not the live proof.

Done when: Codex → Claude Code → Codex on one repo leaves a stored handoff with sources and a receipt, and the return trip carries the changed decision, without a manually written recap. Recorded October 8, 2026 (above): revisions 4 to 7 with receipts, and the return trip carried the changed decision. See [`hypher-web/docs/codex-claude-handoff.md`](../hypher-web/docs/codex-claude-handoff.md).

### Baton, in order

[`planning/Baton-Implementation-Plan.md`](./planning/Baton-Implementation-Plan.md) is the design. Each step ends in a proof, not a feature list. Do not start a step before the previous proof exists.

| Step | Work | Done when |
|---|---|---|
| M0. Honest explicit path | Handoff text in tool results; reject `FILL:` placeholders; tree-hash dirty fingerprint; any repository, not only this one; hook receipts do not mark a structured note stale; a revision diff in the note; `CLAUDE.md` imports `AGENTS.md` | Unit tests green, then the Mac recording above, with the handoff text visible in both transcripts. **Recorded October 8, 2026** (Claude Code 2.1.294, Codex CLI 0.161.0, hypher-cli 0.1.2) |
| M0a. Sign in, one command (pulled forward from M5 before the M0 recording) | Hypher sign-in accepts Claude Code and Codex (loopback callbacks, their client ID metadata documents); Settings → Integrations shows one command per tool; the MCP server carries the save and resume steps, so other repositories do not need the helper script; the repo's MCP configs no longer demand `HYPHER_API_KEY` | Unit tests green; the M0 Mac recording then uses this path: connect both apps once, save and resume by asking. Extended by the owner on September 30, 2026, still ahead of the M0 recording, with the thin slice of M1 (local truth check), M3 (Claude Code hooks, outbox, checkpoints), and M5 (`npx @litterthanlit/hypher-cli init`, one-click connect, uninstall) in [`planning/Baton-Just-Works-Goal.md`](./planning/Baton-Just-Works-Goal.md), served to any agentic tool through open standards. The M0 recording used this path; its own proofs (Pull the plug, same-tool checks, another tool, uninstall, pilot install time) are not passed and claim nothing (Pull the plug has one recorded partial, October 9, 2026). M2, the recorded M4 proof, and M6 stay in order |
| M1. Truth check | Verdicts (identical, committed since, ahead, edited since, rewritten, behind, diverged, wrong repository), `refs/hypher/*`, “what changed since”, evidence records | Fixtures for every verdict; false alarms under 5%. **Done on test scenarios** (owner decision, October 13, 2026): fixtures for all eight verdicts; 1 false alarm in a chosen corpus of 57 scenarios (1.8%, down from 12), no missed alarm or edit ([`planning/Truth-Check-Corpus.md`](./planning/Truth-Check-Corpus.md)). A chosen corpus is not real resumes, so the false-alarm rate on real resumes is not measured. Evidence records from explicit saves are in: an agent reports the checks it ran (command and exit code), each is bound to the working-tree hash at the save and labeled an agent report, and the next note says whether that tree still matches. Nothing re-runs a command. Unit-tested and rehearsed. The server side is deployed (web app and Convex) and `hypher-cli` 0.1.7 is on npm, checked October 9, 2026, but no live end-to-end run was made and nothing is recorded; the owner closed M1 without one |
| M2. Ledger and ops v2 | Decision ledger with stable IDs, retire, supersede, approve; workstreams per branch; server-side fold, rebase, and disputes; v1 snapshots diffed into ops | Two agents writing at once lose nothing; no silent constraint loss; v1 callers unchanged. **Recorded November 1, 2026** (Claude Code 2.1.316, hypher-cli 0.2.0; [`planning/M2-Decision-Ledger-Design.md`](./planning/M2-Decision-Ledger-Design.md), row 15): all six slices merged; their server parts are deployed and hypher-cli 0.2.0 is on npm. The shadow comparison on `litterthanlit/hypher-demo` was clean for all 15 saved revisions, including a live save that changed something; the project now runs in mode `on`, where a save and a resume went through the ledger, an agent read the ledger and wrote ops through `record_ops`, and two simultaneous `record_ops` calls both landed (design row 14, on production); 0.2.0 run from a checkout against production showed the ledger note and the whole ledger before it was released. The parallel-sessions check is recorded: two sessions in two worktrees on two branches saved about a minute apart, each kept its own next action, a decision both made merged into one item (a second take with the same two sessions), and two replacements of one decision were both marked disputed, with the second writer told to ask the user |
| M3. Flight recorder on Claude Code | `hypher` bridge and outbox; Claude Code hooks (user settings written by `init`, not a plugin); session-start injection including after compaction; seal on stop; `hypher init --repo` kit so cloud sessions get the same hooks; a "Hypher unavailable" notice when the network blocks it | Kill the session mid-task; a new session resumes with zero commands; checkpoint under 5 minutes old. **Built through slice 5c, not recorded** (hypher-cli 0.3.2; [`planning/M3-Flight-Recorder-Design.md`](./planning/M3-Flight-Recorder-Design.md)): `PostToolUse` checkpoints after edits and commands, the unavailable notice, the cloud kit, and one live cloud check on November 2, 2026 whose first start said unavailable. Slice 6, the Pull the plug recording, is open |
| M3b. Intent and evidence capture (added November 6, 2026) | Checkpoints carry the agent's task list (`PostToolUse` on the task tools) and the user's own prompts, kept in the local outbox and uploaded only when a seal cites them; `PostToolUse` on Bash records command, exit code, and tree hash as evidence, not only a tree hash; `hypher verify` re-runs a captured command at the destination | Rehearsal: a session killed mid-task leaves a checkpoint that names its open tasks and the last user instruction; a hook-captured test result reads "captured at this tree" in the next note and "re-verified here" after `hypher verify`. Nothing from `tool_input` beyond the task list and the command line leaves the machine, checked by the privacy canary |
| M3c. Thin harness (pulled forward from M6, November 6, 2026) | Headless `claude -p` with a seeded note and five probe questions about it, run on every change to the note wording or the first-reply line; API key, not a subscription | A run exists, is repeatable from one script, and its failures are listed in the design doc. No baseline comparison yet; that stays M6 |
| M4. Codex parity and distillation | A design pass first: what a destination does with unsealed checkpoints, an interrupted task list, and a diff, before any code. Then the Codex kit, `notify` checkpoints, resume first; the destination distills checkpoints that were never sealed | The Baton proof in [`PRODUCT.md`](./PRODUCT.md), both directions, recorded, with the harness green on the scenario first |
| M5. Install, approve, and correct | `npx @litterthanlit/hypher-cli init` and uninstall (hooks, bridge, and anything M0a's two commands do not cover), keychain credential, approval in the terminal (`hypher approve d-9`) and on the Pulse writeback row, a ledger view inside the existing note area (read, retire, approve, resolve a dispute), a `search_ledger` MCP tool so an old decision is findable after the note cuts it, API keys scoped to one project for cloud environments, a workstream closed by its branch's merge through the GitHub signal | A pilot installs on their own repository in under 2 minutes, retires one decision from Pulse without an agent, and an agent finds a decision the note did not show |
| M6. Harness and numbers | `codex exec` scenarios added to M3c, maintained-file baseline, seeded-fact probes across five scenarios | Sample size and failures published |

**Order changed on November 12, 2026** (owner decision; see "Review of November 12, 2026" below). The thin harness (M3c) is built first, and M3b's intent capture is built before the Pull the plug recording. The rows above keep their names and their proofs.

#### Same-tool switches

A switch inside one tool is the same product and the most frequent case. Each check belongs to the milestone that makes it pass; that milestone is not done until its check is recorded too.

| Check | Setup | Pass | Milestone |
|---|---|---|---|
| New session, same tool | Claude Code works, saves, `/clear` or quit; a new Claude Code session starts. Repeat with Codex → Codex | The new session names the last decision, unverified work, and next action without a recap | M0 explicit, M3 automatic |
| Compaction round trip | A long Claude Code session sets a constraint early, then compacts | After compaction the session still honors the constraint; the checkpoint predates the compaction | M3 |
| Parallel sessions | Two sessions of the same tool on two branches or worktrees, saving within a minute of each other | Neither overwrites the other's next action; shared decisions merge; a real conflict shows as disputed | M2 |
| Limit hit, same tool | A Claude Code session is killed; a Claude Code session on another account or API key continues | Same as the Baton proof, one tool | M3 |
| Cloud session | A Claude Code web or Codex cloud session on the same repository | Loads the note at start, or says plainly that Hypher is unreachable | M3 |
| Subagent | A main session delegates a task to a subagent | The subagent's decisions and evidence land in the ledger; Hypher never directs the subagent | M3b (the M3 design has no subagent slice; M3b adds one) |

The first two rows need no new code and no second tool. Record them on hypher-cli 0.3.2 before anything in M3b (November 6, 2026). They are the case a builder hits every day, and they are still "Not yet" in [`doors/README.md`](./doors/README.md).

### Gaps found November 6, 2026

A review of every doc in `docs/` against the code at `41af1b4`. Each gap is assigned above; this table is the list and the evidence. None is fixed.

| # | Gap | Evidence | Where it lands |
|---|---|---|---|
| 1 | A killed session loses its intent. Checkpoints carry tree hash, file names, and event names, never the task list or the user's words. The M3 design rejected `UserPromptSubmit`; M4 has no distillation design | [`planning/M3-Flight-Recorder-Design.md`](./planning/M3-Flight-Recorder-Design.md) section D; the two recorded failures in [`planning/Baton-Just-Works-Goal.md`](./planning/Baton-Just-Works-Goal.md) (the lost four-step plan, MIT carried over Apache) | M3b, M4 |
| 2 | "Checked, not trusted" has no capture. M1's evidence is agent-reported. The M3 Bash checkpoint stores a tree hash, not the command or exit code. `hypher verify` is in no slice | M3 design section D, privacy rule; `hypher-web/shared/handoffCheckpoint.ts` | M3b |
| 3 | The same-tool checks are unrecorded although the code exists | [`doors/README.md`](./doors/README.md) matrix: "Not yet: same-tool switches, compaction" | Record now |
| 4 | The ledger has no human view. Only API routes mention it. Retire, approve, and dispute resolution need an agent until M5 | `hypher-web/src/components/` has no ledger component; `hypher-web/src/app/api/cli/ledger/route.ts` | M5 |
| 5 | No retrieval. The note is capped at `NOTE_CHAR_LIMIT` and cut lists say "N more". The MCP server has no search tool | `hypher-web/shared/handoffNote.ts`; the tool list in `hypher-web/src/lib/mcpTools.ts` | M5 |
| 6 | Every recorded failure was model behavior (skipped restatement, no checkpoint age, files not read), fixed by rewording with no eval. The rehearsal runs no model | Baton-Just-Works-Goal.md, "Seen, to fix" lists | M3c |
| 7 | Teams and Windows are absent. The schema has no project members; the shim is POSIX `sh` and the credential store is macOS Keychain or libsecret | `hypher-web/convex/schema.ts`; `packages/hypher-cli/src/credentials.mjs`; the just-works brief's known limits | Say so in the matrix now; shape M5's scoped keys so membership is additive; build neither before pilots pay |
| 8 | Nothing closes a workstream when its branch merges | No GitHub event reaches `workstreams` | M5 |
| 9 | Injected context has no owning milestone. The security review of cross-agent text is a launch checkbox, while the note is injected at every session start | [`planning/Launch-Plan.md`](./planning/Launch-Plan.md) checklist | Before the M4 recording |
| 10 | Cold start. A one-time import of the builder's own `CLAUDE.md` or `AGENTS.md` rules as human-sourced constraints would make session one warm. `PRODUCT.md` refuses reading the repository for status; this is a different thing | [`PRODUCT.md`](./PRODUCT.md), Cold start | Owner decision; not scheduled |
| 11 | The planning docs did not say which of them are current. One agent already rebuilt shipped work from a stale table | `.audit/fix-agent-context`; [`README.md`](./README.md) | Fixed November 6, 2026: a status line at the top of each planning doc and a status table in `docs/README.md` |

### Cuts (owner decision, November 7, 2026)

Proposed on November 6, 2026 and applied on November 7, 2026 in `PRODUCT.md`, this file, and the planning docs each row names. Do not build any of them.

| Cut | Why | Where the cut is recorded |
|---|---|---|
| `hypher switch <agent>` | It is the only piece that starts an agent, the gap analysis scope check calls it borderline, and the same-tool loop matters more | `PRODUCT.md` "What we refuse"; the Baton plan section 7 and its scope table |
| MCP elicitation as an approval channel | Client support varies and nothing tests it. Terminal `hypher approve` and the Pulse row cover approval | `PRODUCT.md` "What Baton may add"; the Baton plan section 6 |
| The 45-trial, three-condition benchmark as a launch gate | Hand-run, never started, and the real failures are caught by the thin harness in M3c. The maintained-file baseline is M6's one comparison; publish failures, not a percentage | `PRODUCT.md` "How we know it works"; the Evaluation section below; the Baton plan M6 row |
| Independent extraction models and their cost tables | Hypher does not run models. The active agent writes the handoff. The table of candidate models and per-checkpoint prices is dead weight | The status lines of the implementation plan and the Astra plan (history) |
| The $79 local Core as the preferred paid offer | Baton needs the hosted core, so the launch plan's subscription is the live hypothesis. Local Core is parked, not a competing plan. Prices themselves are untouched | `PRODUCT.md` "What we refuse"; the business plan's status line |
| The Cursor plugin's move to ops | Cursor stays supported through v1 saves, which the server diffs into ops. No pilot asked for more | The M2 design's deferred list; the Baton plan code map |

### Review of November 12, 2026

A review of the Baton plan, the M3 design, the gap analysis, the five Mac runs, the truth-check corpus, and the compatibility matrix against the code at `b820a2f`. The M2 design was read in part (its opening, boundaries, risks, and mismatches). The per-tool door pages were not read. Nothing in this section is built unless its row says so.

**Decisions (owner, November 12, 2026; decision 6 on November 14, 2026; decision 7 on November 18, 2026).**

| # | Decision | Why | Where it lands |
|---|---|---|---|
| 1 | Build the thin harness (M3c) first | Finding 1 | Next. Plan: [`plans/006-thin-harness.md`](../plans/006-thin-harness.md) |
| 2 | The session-start hook shows the builder the handoff summary itself, so the proof does not rest on the agent choosing to restate it | Finding 1. Today the hook shows the person a line only for `unavailable`, `not-connected`, and `unlinked` (`packages/hypher-cli/src/hooks/index.mjs`) | Before any pilot other than the owner |
| 3 | M3b's intent capture (the agent's task list and the last user instruction, under M3b's rule that the user's words stay in the local outbox until a seal cites them) is built before the Pull the plug recording | Finding 2 | M3 slice 6 waits for it. The recording's pass bar gains one line: the new session names the open tasks from the checkpoint |
| 4 | The decision ledger is on by default for new projects | Finding 4 | Before any pilot other than the owner |
| 5 | Fix the shallow-clone false stop and SSH host-alias remotes | Findings 5 and 6 | Before the cloud door is offered to anyone but the owner, and before the cloud-session row is recorded. The alias half is built (November 14, 2026, `plans/009`; not released). The shallow-clone half is open |
| 6 | A video recording is needed only for something claimed in public: the switch (recorded), the same-tool checks, and Pull the plug. Between milestones the gate is a harness run, and where the harness cannot stand in for a real session (a `kill -9` on the Mac), a run by the owner whose evidence is the saved session transcript and the `hypher status` output. Decided November 14, 2026 | Finding 12: a transcript is exact and cheap for an agent to read, and frames pulled from a video are neither. Hand-made recordings between milestones were the slowest step in the loop | M3 closes on a harness run plus one owner run with a transcript. The video of Pull the plug is made once, for the Baton proof at M4. A transcript kept as evidence is the owner's own file about their own session; the product rule is unchanged, and Hypher still never uploads a transcript |
| 7 | M3b's evidence half comes before its intent half: a command an agent ran is recorded by the hook with its exit code and the tree it ran against, and every handoff says how the work was verified, including "nothing was run". The secret scan is widened first. Decided November 18, 2026 | As more work is checked by agents, the proof is what a handoff loses: the next agent sees "tests pass" with no way to tell whether it still holds. Finding 7: command lines can hold keys, and the scan knows five shapes | [`plans/012-widen-the-secret-scan.md`](../plans/012-widen-the-secret-scan.md), then [`plans/013-evidence-capture-design.md`](../plans/013-evidence-capture-design.md), a design first. Hypher records that work was checked; it does not run a project's tests and does not review code |
| 8 | Coordinator cloud doors on hosted `/api/mcp` (`prepare_handoff` unsealed checkpoint + server-side `dirtyFingerprint` check, ID-free hosted `resume` / `seal` / `acknowledge`, `search_ledger` `includeRetired`, `claude.ai` OAuth client registration, and `@AGENTS.md` import in existing `CLAUDE.md` files). Decided November 24, 2026 | Cloud coordinators (`claude.ai`, Codex cloud, Cursor background agents) run without local stdio bridges, and existing `CLAUDE.md` files suppress `AGENTS.md` unless `@AGENTS.md` is imported | Built in tree (November 24, 2026); unrecorded in live cloud sessions |
| 9 | macOS Touch ID human presence (`hyh_…` Keychain `biometryCurrentSet`) for terminal `hypher approve` / `hypher retire` / `hypher dont`, keeping RFC 8628 browser `/connect` (1 s poll) as fallback. Decided November 24, 2026 | Sub-second terminal confirmation without sacrificing the invariant that an agent holding `hyp_…` can never forge `origin: "human"` | Built in tree (November 24, 2026) |
| 10 | Daily-kit CLI commands (`hypher note`, `hypher dont`, `hypher search --retired`) and opt-in cold-start rule seeding (`hypher seed` + interactive prompt in `init`/`link`). Decided November 24, 2026 | Zero-context-switch terminal capture and warm session-1 constraints from `CLAUDE.md`, `AGENTS.md`, and `.cursor/rules` (Gap 10) | Built in tree (November 24, 2026) |

**Findings.**

| # | Finding | Evidence | Where it lands |
|---|---|---|---|
| 1 | Every recorded failure was the agent's behavior, and every fix was a sentence added to the note: unit-tested and rehearsed, never run against an agent. The rehearsal runs no model | [`planning/Baton-Just-Works-Goal.md`](./planning/Baton-Just-Works-Goal.md), the "Seen, to fix" lists of the four runs; the first-reply line in `hypher-web/shared/handoffNote.ts` | Decisions 1 and 2 |
| 2 | A killed session leaves file names and a tree hash, not what it was doing. In both kill runs the destination found the unsaved work by reading the diff ("Hypher did not carry them"). The M3 recording as scripted passes without the plan ("Restoring the plan is M4"), and M4 has no design | Just-works brief, Pull the plug trial step 5 and first recording step 5; M3 design, sections H and I (question 4) | Decision 3; M4's design pass |
| 3 | The Baton proof cannot pass in the planned order. `PRODUCT.md` asks the destination to name who approved the decision and a failing test captured at the handoff tree. Approval has no human path until M5 and captured results are M3b's evidence half, yet the proof is M4's exit | `PRODUCT.md`, "The Baton proof"; the M4 and M5 rows above; the just-works brief's "Expected, not fixable here" | Decision 9 (`hypher approve` + Pulse human actions built ahead of M4) |
| 4 | A pilot does not get the ledger. A project with no ledger row reads as mode `off`, and `litterthanlit/hypher-demo` is the only project in mode `on`. A pilot would hit the eight-decision cap and the silent constraint loss M2 fixed | `parseLedgerMode` in `hypher-web/shared/ledgerStore.ts`; `AGENTS.md` | Decision 4 |
| 5 | The cloud door has a known false stop. A depth-1 clone that cannot see the handoff's commit is told to stop, and every cloud session is a shallow clone. The corpus doc names the fix (carry the tree hash on a clean save too) and schedules nothing | [`planning/Truth-Check-Corpus.md`](./planning/Truth-Check-Corpus.md), "The false alarm left"; the one `FALSE ALARM` row of `npm run baton:false-alarms` | Decision 5 |
| 6 | Two common checkouts are outside the truth check. A remote through an SSH host alias (`git@github-work:acme/widgets.git`), which is how a builder with two GitHub accounts works, is not read as GitHub. Worktrees are listed as not covered, although the M2 recording used two | Truth-check corpus, "Limits"; remote parsing in `packages/hypher-git/index.mjs` | Decision 5 for the alias; worktree scenarios join the corpus |
| 7 | Capturing command lines raises the cost of a missed secret. M3b records Bash commands by hook, and the secret scan knows five shapes | `hypher-web/shared/secretScan.ts`; finding 11 in [`plans/README.md`](../plans/README.md) | Widen the scan before M3b's evidence half |
| 8 | `PRODUCT.md` said only hashes, file names, and commit identity leave the machine. The handoff text the agent writes leaves it too, as [`doors/README.md`](./doors/README.md) already said | `PRODUCT.md`, "What Hypher is" | Fixed in this change: the two files now say the same |
| 9 | The note asks for a restatement at every session start, while the just-works brief promises "silent when it works". For the daily same-tool case that is a paragraph of preamble every session | The first-reply line in `handoffNote.ts`; just-works brief, "The feel" | Open question 2 |
| 10 | Installed CLIs never update themselves, and nothing tells a builder theirs is old. That is why each release note says what it sends is permanent | `packages/hypher-cli/RELEASING.md`; no update notice in `packages/hypher-cli/src` | Non-blocking stale-CLI notice added in `status` and `doctor` |
| 11 | Nothing measures real resumes. The truth-check verdict is not stored on the delivery receipt (deferred in the M2 design, section H), so pilots would produce no false-alarm rate | M2 design, section H, the deferred list | Anonymous verdict counts wired via `/api/cli/verdicts` |
| 12 | Recordings are read back from extracted video frames, which is slow and loses detail | Just-works brief, the header of each run | Decision 6 |
| 13 | `AGENTS.md` carried about 600 words of dated status that every agent session loads, and stale status has already made one agent rebuild shipped work | `AGENTS.md` before this change; `.audit/fix-agent-context` | Fixed in this change: the record moved to "Status history" at the end of this file |

**Open questions for the owner.** Not decided unless marked. Until each is, the existing rule stands.

1. **The Baton proof and the order.** Decided (November 24, 2026): terminal `hypher approve` / `hypher retire` (Touch ID + browser `/connect`), Pulse ledger actions, and M3b's evidence capture + `hypher verify` are built in the tree ahead of the M4 recording.
2. **When the agent restates the handoff.** Recommend: only when the previous session was another agent, the tree verdict is not `identical`, or a handoff was saved since this agent last resumed; otherwise one line. Decide after the harness can measure both wordings.
3. **Recordings between milestones.** Decided on November 14, 2026: see decision 6 above.
4. **The page that says what leaves the machine.** Built (`packages/hypher-cli/WHAT-LEAVES.md` + `whatLeaves.test.mjs`), ahead of M3b's intent half.

### After the round trip. Evaluation

The comparison stays secondary until that proof exists. M3c runs the harness from now on; M6 adds the comparison.

Compare Hypher against a maintained handoff file. The native-context condition was cut on November 7, 2026. Hold the task, the starting tree, the destination settings, and the tools fixed inside each comparison. Report the sample size and the failures. A schema-valid note can still be wrong. Do not treat an unrun benchmark as a launch.

---

## Out of scope

Not this milestone:

- Canvas, moodboard, list tab, public or demo canvases
- Daily digest, email digest, health rings, ambient ask, extra Pulse panels
- Notion import, Generate-memory buttons, activation checklists
- Auto-minting projects from unmatched repos
- Pricing changes and new checkout offers
- Local SQLite Core, `packages/memory-core`, or a second canonical storage stack. The Baton bridge (`packages/hypher-cli`) is an outbox and adapter, not a store.
- Plugins or installers beyond Cursor, Claude Code, and Codex CLI
- Replacement coding harness or a host UI for two agents
- Agent orchestration inside Hypher, and starting any CLI from Hypher. `hypher switch` was cut on November 7, 2026.
- Uploading code, diffs, or full transcripts
- An always-on reasoning service
- Native Mac or iOS rewrite
- Slack or mail ingestion

---

## How to use this

| Read | For |
|---|---|
| [`PRODUCT.md`](./PRODUCT.md) | What Hypher is |
| This file | What to build next |
| [`planning/Baton-Implementation-Plan.md`](./planning/Baton-Implementation-Plan.md) | Baton design, data model, milestones |
| [`planning/Handoff-Gap-Analysis.md`](./planning/Handoff-Gap-Analysis.md) | Verified gaps behind M0–M2 |
| [`planning/Hypher-Implementation-Plan.md`](./planning/Hypher-Implementation-Plan.md) | Spike, storage, and evaluation detail |
| [`planning/Hypher-Business-Plan.md`](./planning/Hypher-Business-Plan.md) | Who it is for, and pricing hypotheses to leave alone |
| [`planning/Astra-Plan.md`](./planning/Astra-Plan.md) | Strategy history |
| [`bots/hypher-ceo.md`](./bots/hypher-ceo.md) | Ship-or-cut judgment after this file |

Next, in this order (November 12, 2026, owner decision; it replaces the order in the paragraph below, whose facts still stand): record the same-tool checks on hypher-cli 0.3.2, which needs no new code; build the thin harness (M3c); before any pilot other than the owner, the session-start hook shows the builder the handoff summary, the ledger is on by default for new projects, and the shallow-clone false stop and SSH host-alias remotes are fixed; widen the secret scan and build M3b's evidence capture (decision 7, November 18, 2026: evidence before intent); build M3b's intent capture, then close M3 on a harness run and one owner run of the kill script with its transcript (decision 6, November 14, 2026: no video here); then `hypher verify`, M4 with the one video of Pull the plug, M5, M6. The engineering fixes in [`plans/`](../plans/README.md) run alongside and are not milestones.

Next, in this order (November 6, 2026): record the same-tool checks on hypher-cli 0.3.2; record Pull the plug (M3 slice 6, script in the M3 design, section H); then M3b, M3c, M4, M5, M6 as the table reads. M3 is built through slice 5c and not recorded. M2 is recorded (November 1, 2026; design doc, row 15). Merging to `main` deploys Convex and the web app together; nobody deploys Convex by hand. M1 is closed on test scenarios (table above). The M0a extension's remaining recordings in [`doors/mac-proof-script.md`](./doors/mac-proof-script.md) (Pull the plug, same-tool switches, another tool, uninstall, pilot install time) can be recorded on the Mac at any time; each claims nothing until it is recorded. Pull the plug was tried once without a recording on October 9, 2026 (partial), then recorded once the same day as a partial (hypher-cli 0.1.5, not passed; [`planning/Baton-Just-Works-Goal.md`](./planning/Baton-Just-Works-Goal.md)), and 0.1.6 fixes what the recording showed. Do not deploy from a cloud agent.

---

## Status history (moved from `AGENTS.md`, November 12, 2026)

This paragraph stood in `AGENTS.md` until November 12, 2026, and is kept as the dated record. Its wording is unchanged except that its one link is now plain text. `AGENTS.md` now carries the rules and what may be claimed.

> Build order: `docs/PLAN.md`. Doc lock and revisioned save/resume are in the tree. **Baton M0 is recorded** (October 8, 2026: Codex CLI 0.161.0 → Claude Code 2.1.294 → Codex on `litterthanlit/hypher-demo` with `@litterthanlit/hypher-cli` 0.1.2): each destination's first reply restated the handoff, including the changed decision, and checked the working tree. The 0.1.1 run the same day failed that bar and is the honest failure; both are written up in `docs/planning/Baton-Just-Works-Goal.md`. **M1 is done on test scenarios** (owner decision, October 13, 2026: all eight truth-check verdicts have fixtures, 1 false alarm in a chosen corpus of 57 scenarios, and evidence records from explicit saves are built, unit-tested, and deployed, but not run live or recorded; see `docs/PLAN.md`). **M2, the decision ledger, is recorded** (November 1, 2026: two Claude Code 2.1.316 sessions with hypher-cli 0.2.0, in two worktrees of `litterthanlit/hypher-demo` on two branches, saving about a minute apart: neither overwrote the other's next action, a decision both made merged into one item, and two replacements of the same decision were both marked disputed, with the second writer told to ask the user; the shared-decision part is a second take with the same two sessions, because the first take's prompt gave the two agents different text). All six slices of its approved design (`docs/planning/M2-Decision-Ledger-Design.md`) are merged, their server parts are deployed, and hypher-cli 0.2.0 is on npm (October 27, 2026): for a project in mode `on` it saves through the ledger and shows the whole ledger at resume, and every other project behaves as with 0.1.8. On `litterthanlit/hypher-demo` the shadow comparison was clean for all 15 saved revisions, including a live save that changed something (October 15, 2026); on October 18, 2026 the owner switched it to mode `on`, and a save (revision 16) and a resume went through the ledger. On October 19, 2026 an agent there, told the tool names, read the ledger with `read_ledger` and wrote ops with `record_ops`; on October 20, 2026 the owner's check of two simultaneous `record_ops` calls (design section F, row 14) passed on production: both landed, no op lost. It is the only project in mode `on`. **M0a** (sign in with one command, pulled forward from M5 by the user) came before that recording, and the recording used it: Claude Code and Codex connect with one command and a browser sign-in, and "save to Hypher" / "resume from Hypher" are meant to work in any repository. On September 30, 2026 the owner extended M0a, still ahead of the M0 recording, with the thin slice of Baton M1, M3, and M5 in `docs/planning/Baton-Just-Works-Goal.md` (local truth check, Claude Code and Codex hooks with an outbox, `npx @litterthanlit/hypher-cli init`, one-click connect, uninstall), and any other agentic tool is served through open standards (the `hypher` MCP server, an `AGENTS.md` block, or the `hypher` CLI in a shell), never a per-tool plugin. The M0 recording ran through its hooks and bridge; its own proofs ("Pull the plug", the same-tool checks, another agentic tool, uninstall, pilot install time) are not recorded, so do not describe those as working ("Pull the plug" has one recorded partial attempt, October 9, 2026, and is not passed). The recorded M4 proof and M6 stay in order. Baton M1–M6 follow in order; do not start a step before the previous proof exists. **M3 is built through slice 5c and not recorded** (hypher-cli 0.3.2: `PostToolUse` checkpoints, the unavailable notice, the cloud kit `hypher init --repo`; one live cloud check on November 2, 2026). `docs/PLAN.md` added M3b (intent and evidence capture), M3c (a thin harness), a dated gap list on November 6, 2026, and the cuts applied on November 7, 2026; the same-tool checks are to be recorded before M3b. Build from `docs/PLAN.md`; the planning docs each carry a status line saying whether they are live or history. Claim the M0 switch and the M2 parallel-sessions check only on their recorded versions; claim no other Baton proof. Do not implement canvas, pricing changes, local SQLite Core, plugins beyond Claude Code / Codex / Cursor, agent orchestration, `hypher switch` or any command that starts an agent, MCP elicitation for approvals, the Cursor plugin's move to ops, a three-condition benchmark, or a replacement coding harness (the last five cut on November 7, 2026). Never upload code, diffs, or transcripts. Do not rebuild Phase 1a or Phase 1b. Do not rebuild the canvas, daily digest, health rings, ambient ask, Notion import, or extra Pulse panels.
