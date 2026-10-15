# Competitive Landscape

> Research snapshot, October 14–15, 2026. This is planning detail. It does not override `docs/PRODUCT.md`, change the build order in `docs/PLAN.md`, or change pricing.

**Method.** Five web-research passes: native vendor memory, third-party memory layers, capture and handoff tools, multi-agent hosts, and demand signals. The most important claims were then checked by hand against primary pages: the ai-memory README and usage doc, Cognition's Agent Memory Repo page, Devin Handoff docs, and Entire Brain docs.

**Evidence boundary.**
- Vendor pages describe what vendors say, not what was tested.
- Star counts are approximate and were read from GitHub pages on October 14.
- (U) marks single-source, secondary, or conflicting claims.
- Reddit could not be reached, so voice-of-customer evidence comes from Hacker News, surveys, and blogs.
- Nothing here is a benchmark.

---

## Bottom line

1. **The promise is no longer unique.** These products already market it:
   - ai-memory: "the next agent picks up a handoff that says where you left off."
   - Entire Brain: "move from Claude Code to Codex and give the next agent context from earlier work."
   - Supermemory: shared per-repo memory across Claude Code, Codex, and Cursor.

   "Switch agents without starting over" is the right promise, but it is not a moat. It has to be shown, not said.
2. **Nobody combines the four things Baton is built on:**
   - a non-destructive truth check of the destination's working tree against the handoff;
   - evidence (command and exit code) bound to a tree hash;
   - a decision ledger with human approval and named supersession;
   - a hosted service that never uploads code, diffs, or transcripts.

   Each piece has a near neighbor (see [White space](#white-space)). The combination is open.
3. **Main threats, in order:**
   1. Entire: well funded, git-native, and Brain already targets Claude Code → Codex.
   2. Native importers that could become sync: Codex `/import` and Claude Code `/import`.
   3. Cognition's open Agent Memory Repo format.
   4. GitHub Copilot Memory plus Agent HQ.

   Free open-source tools (claude-mem ~100k stars, ai-memory 9.3k) set the price anchor for capture at $0.
4. **The pain is real, but paid demand is thin.** Handoff tools launched on Hacker News get 1–5 points, and surveys don't measure sequential cross-vendor switching. The trigger people describe is hitting a usage limit mid-task.

---

## 1. Native vendor memory (the "good enough built-in" threat)

Static instructions travel well now: AGENTS.md is read by Claude Code, Cursor, Codex, Copilot, Devin, Kiro, Junie, and others. Learned state does not travel. Every vendor's learned memory is local to one vendor, and often to one machine.

| Vendor | Memory across sessions | Resume / handoff | Crosses vendors? | Notes |
|---|---|---|---|---|
| **Claude Code** | CLAUDE.md, rules, auto memory (machine-local, not shared across machines or cloud) | `--resume`, `/compact`, `--teleport` (cloud → terminal, same repo, clean tree) | Reads AGENTS.md when no CLAUDE.md; `/import` copies other agents' setup once | Pro $20, Max from $100 |
| **Claude Code Projects** (Sept 17, 2026) | Shared cloud project memory of "requirements, decisions, and pitfalls" | Parallel cloud threads under a coordinator | None documented | Beta; Pro/Max only; single user; not in the terminal CLI |
| **Cursor** | Rules, AGENTS.md; "Projects" shared files (Sept 10, 2026, beta) | Cloud agents push a branch | Reads AGENTS.md | Projects needs Premium+; old Memories reportedly removed (U) |
| **OpenAI Codex** | AGENTS.md; memories off by default, per machine | `codex resume` (local); cloud thread resume/attach in progress | `/import` pulls Claude Code and Cursor settings, MCP, sessions, and project memories once (U on version) | Bundled with ChatGPT plans |
| **GitHub Copilot** | **Copilot Memory**: repo facts with code citations, **checked against the current branch before use**, 28-day expiry | CLI `/resume`; sessions sync to the GitHub account | Reads AGENTS.md, CLAUDE.md, GEMINI.md; Agent HQ runs Claude and Codex inside GitHub | Memory in public preview; sharing it with third-party agents is not documented |
| **Cognition (Devin)** | Memory + "Dreaming" (Oct 5, 2026): per-user git repo of Markdown with sources and dates | **Devin Handoff**: Claude Code / Codex / Cursor → Devin cloud. Sends repo, branch, and `git diff HEAD` (≤100KB). One way. | **Agent Memory Repo**, published as an "open standard" (license not named on the page; repo reportedly MIT) | No approval step; updates happen "with no human in the loop" |
| **Amp** | AGENTS.md; threads | Handoff starts a new thread from a generated context prompt | Puck (thread search) usable from Claude/ChatGPT via MCP (Oct 13, 2026) | Free with BYOK; $20 individual |
| **Warp** | Agent Memory across Claude Code, Codex, and Warp Agent | Warp Agent can parent Claude Code and Codex | Org-owned store, hosted or self-hosted | Research preview, listed under Enterprise (U) |
| **Kiro / Junie / Factory** | Kiro: repo-scoped Memory; Junie: guidelines plus import of other agents' memory files; Factory: user/org memory (U) | Per-product | Read AGENTS.md | — |

**What native features already close.** Hypher should not claim these as unique:
- Decisions with reasons, for single-vendor users: Claude Code Projects and Devin Memory.
- Partial verification against the branch, for Copilot-only users: Copilot Memory.
- One-time migration between Claude Code and Codex: both `/import` commands.

**What they leave open.** These are Hypher's wedge:
- No native path writes a structured handoff at session end that a *rival* vendor's tool loads at the next start.
- Importers are one-shot and one-way. They cover "switch once", not "alternate daily".
- No native approval gate, no supersession chain, and no evidence bound to a tree.
- Cross-vendor handoff exists only *into* one vendor's cloud (Devin, Agent HQ), and Devin's ships the diff.

## 2. Third-party memory layers (the most direct competitors)

| Product | Storage | Integration | Decisions / supersession | Git awareness | Uploads? | Price | Traction |
|---|---|---|---|---|---|---|---|
| **ai-memory** (akitaonrails) | Git-versioned Markdown wiki + SQLite | MCP + hooks, 20+ harnesses incl. Claude Code, Codex, Cursor | ADR-style pages, pinned, supersede-by-new-page; no approval gate | Repo → project from git remote; handoff fields don't include branch, commit, or dirty state | Self-hosted server you run | Free, MIT | 9.3k stars; v3.0.0 Oct 14, 2026 |
| **Entire** (Checkpoints + Brain) | Transcripts in git refs; Brain memory layer | Hooks for 8+ agents; Brain via AGENTS.md/CLAUDE.md blocks + MCP | Captures "why" as transcript; no ledger or approval | Checkpoints tied to commits | Transcripts pushed to your remote by default; Brain backfill "can send session content to its model provider" | CLI free; hosted pricing unpublished | $60M seed (Feb 2026); 5.2k stars |
| **Supermemory** | Cloud facts + vectors | Plugins for Claude Code, Codex, Cursor, OpenCode; hosted MCP | Generic contradiction handling | Project key from git remote | Conversation content to their cloud | Free / $19 / $100 / $399 | ~$3M seed (Oct 2025) |
| **Mem0 / OpenMemory** | Cloud facts, entity-linked | MCP + Claude Code plugin | Decision/convention memories; no supersession | None | Cloud | Free / $19 / $249 | $24M (Oct 2025) |
| **claude-mem** | Local SQLite + Chroma, AI-compressed | 6 hooks; Claude Code, Codex, Gemini, others | No | None | Compression runs via a model provider | Free | ~100k stars |
| **agentmemory** | Local SQLite; BM25 + vectors + graph | Hooks for Claude Code, Cursor, Codex; MCP | `/handoff` skill | Commit lookup tools | Local | Free | ~29k stars (launched May 2026) |
| **Zep / Graphiti** | Temporal graph; facts invalidated, not deleted | MCP; not coding-specific | Closest to real supersession; no approval | None | Self-host or cloud | Free / $125 / $375 | Graphiti ~32k stars |
| **Basic Memory, Hindsight, Cognee, Letta Code, Pieces** | Markdown, pgvector, graph, git-backed blocks, on-device | MCP and plugins | Mostly facts only | Hindsight: one bank per repo | Mixed | $0–$19 | Cognee $7.5M seed (Feb 2026) |
| **ByteRover** | Markdown "context tree" with its own VC | MCP, Cursor, Claude Code | Versioned, no decision model | Not bound to repo state | Local default | Pro $15 | Repo archived Sept 27, 2026 (U on reason) |
| **Small, decision-aware:** Memorix, projectmem | SQLite / JSONL | MCP | `--supersedes`; projectmem flags decisions stale from file history | Git root, commit ingest | Local | Free | <1k stars |

Code-context engines (Augment Context Engine MCP, Nia, Serena) index code or docs. They are not memory, and they are not competitors to the note.

**What the category is converging on:**
- MCP everywhere.
- Hook-based auto-capture as table stakes. Even Mem0 and Supermemory argue bare MCP is too unreliable.
- Local-first by default, with paid tiers selling cloud sync and teams at $15–19/month.
- Git used as a project *key* far more often than as *state*.
- Supersession starting to appear.
- "Handoff" emerging as a named primitive.

## 3. Capture, provenance, and handoff files (the substitutes)

| Tool | What it is | Relevance |
|---|---|---|
| **Entire CLI** | Session capture per commit; `entire session resume <branch>` restores the session and offers to relaunch the agent | Resume looks same-agent (no agent flag; inferred). Cross-agent handoff is a manual `session-handoff` skill (May 5, 2026): summarize, then paste. Resume can reset to the last checkpointed commit; an open issue reports untracked ignored files overwritten. No tree comparison. |
| **SpecStory** | Saves chat history into `.specstory/` | Transcript archive, not a handoff. Cloud Pro $25 (U). |
| **git-ai**, **Agent Trace** (Cursor RFC) | Line-level AI attribution in git notes; open attribution spec | Provenance of *code*, not of decisions. git-ai founders reportedly joined OpenAI Codex (Sept 2026, U). |
| **beads**, **Backlog.md**, **Task Master** | Git-backed task graphs and task files | Overlap the workstream tier (tasks, blockers). beads ~28k stars. |
| **AGENTS.md**, **Cline Memory Bank**, **Spec Kit / OpenSpec / BMAD / Kiro specs** | Static instructions and specs in the repo | The "just use a file" substitute. |
| **Transcript converters**: Codex `/import`, OpenAI's `codex-plugin-cc` `/codex:transfer`, continues, casr, session-handover | Move a conversation from one CLI to another | Prose or transcripts, no tree check, mostly one way. |

**Why "just use HANDOFF.md / AGENTS.md" is a real substitute, and where it breaks.**
- *Works* for stable conventions with one agent in one thread. Anthropic's own long-running-agent guidance uses a progress file, a JSON feature list, git commits, and a startup test (Nov 26, 2025).
- *Breaks* as state:
  - **Staleness.** A study found stale code references in 23% of 356 repos ("context rot", June 2026).
  - **Self-reported "done".** Claude Code issue #11455: handoffs record what the model believes it did.
  - **No file on a crash or usage limit.** The session that should write the handoff never gets to.
  - **Parallel branches.**
  - **Lost rejected decisions.** "An agent will cheerfully re-suggest the exact approach your team rejected."
  - **No provenance.**
- ETH Zurich (Feb 2026, rev. Sept) found context files "do not generally improve task success rates" and add over 20% cost. They help mainly for non-standard practices. This supports PRODUCT.md's rule that the note must carry what is *not* already in the files.

## 4. Multi-agent hosts (adjacent; Hypher refuses this category)

| Products | Context between agents | Note |
|---|---|---|
| Conductor, Superset, Emdash, Claude Squad, Sculptor, Nimbalyst | No shared memory documented; isolation by worktree or branch | State stays inside the app |
| Warp | Agent Memory across Claude Code, Codex, Warp Agent | Closest host to a "switch layer"; preview and Enterprise only (U) |
| Zed + ACP, JetBrains Air | Open protocol for editor ↔ agent | Standardizes transport, not memory |
| GitHub Agent HQ, Cursor 3 Agents Window, Codex app | Vendor-hosted | Memory not described as shared across vendors |

**Host churn argues for memory outside the host:**
- Vibe Kanban shut its hosted service (Apr 10, 2026).
- Crystal was deprecated (Feb 2026).
- Terragon's site reads "Shutdown" (U).
- Roo Code reportedly shut down (May 2026, U).

## 5. Demand and pricing signals

- **Adoption.**
  - JetBrains Developer Ecosystem 2026 (>15k devs) reports work use of Claude Code ~39% (18% in January), Copilot 21%, Codex 16% (3% in January), and Cursor 12%. Claude Code and Codex are the two fastest-growing tools, which is exactly the pair in Hypher's recorded proof.
  - No survey measures sequential switching between vendors.
- **Trust.**
  - Stack Overflow 2026 (>30k respondents): 93% want source attribution before trusting AI output.
  - The same survey: 85% name project goals and requirements as the best trusted context.

  Both support provenance and a decision-first note.
- **Counter-signal.** The Stack Overflow April 2026 pulse found 68% prefer predictable single-agent setups. Lead with the switch moment, not "multi-agent".
- **Pain quotes.** Hacker News (Sept 30, 2026): "not losing the ongoing context/task(s) when switching between the tools … I can't currently really afford the jump" to a $100–200 plan.
  - Handoff and memory Show HNs (Handoff, Tarvos, Packet28, Loom, Decispher) each got 1–5 points. Builders are building here; few are visibly buying.
- **Funding.**
  - Entire: $60M seed (Feb 2026).
  - Mem0: $24M (Oct 2025).
  - Letta: $10M (2024).
  - Cognee: $7.5M (Feb 2026).
  - Supermemory: ~$3M (Oct 2025).
- **Price anchors.**
  - Paid memory tools sit at $15–25/month: ByteRover $15, Basic Memory Cloud $15, Supermemory $19, Mem0 $19, SpecStory Cloud $25 (U).
  - Local capture is free everywhere.
  - Agent subscriptions anchor at $20.

---

## Threat ranking

| # | Competitor | Why it threatens | Where Hypher differs today | Watch for |
|---|---|---|---|---|
| 1 | **Entire** (Checkpoints + Brain) | $60M, fast shipping, 8+ agents with native hooks, git-native distribution, enterprise provenance story. Brain explicitly targets Claude Code → Codex. Already ties checkpoints to commits, so adding a tree check is a small step. | Its core asset is the transcript, pushed to your remote by default; Hypher never uploads one. No approval-gated ledger, no bounded note, no tree truth check; cross-agent handoff is a manual summary paste. | Brain gaining verification, approvals, or automatic cross-agent resume |
| 2 | **ai-memory** | Same shape, same pitch, free, MIT, 20+ harnesses, growing fast, handoff "claimed exactly once" | Self-hosted server; handoff carries no branch, commit, or dirty state; no tree check; no evidence records; no approval gate on decisions | Git state added to handoffs |
| 3 | **Native importers + Projects** (Anthropic, OpenAI) | Codex and Claude Code already ingest each other's config, sessions, and memories | One-shot, one-way, per project root; Projects is cloud-only, single-vendor, beta | Import becoming continuous; Projects memory reaching the CLI, Team, or MCP |
| 4 | **Cognition Agent Memory Repo + Devin Handoff** | An open git-backed memory format with source and date keys; a handoff plugin for Claude Code / Codex / Cursor | No approvals ("no human in the loop"), no formal supersession; handoff is one way into Devin's cloud and ships `git diff HEAD` | Anthropic, OpenAI, or Cursor adopting the format |
| 5 | **GitHub Copilot Memory + Agent HQ** | Owns the repo; already validates memory citations against the branch; hosts Claude and Codex agents | Copilot-scoped; sharing with third-party agents undocumented; no ledger or approvals | Copilot Memory exposed to Claude/Codex inside Agent HQ |
| 6 | **Supermemory / Mem0** | Funded, $19 tiers, plugins for all three agents | Upload conversation content; probabilistic retrieval, not a compiled note; no handoff or verification | A "handoff" or git-state feature |
| 7 | **Free OSS** (claude-mem, agentmemory, beads) | Mindshare (claude-mem ~100k stars) and $0 | Capture and recall, not verified transfer | — |

---

## White space

| What Hypher combines | Nearest neighbor | Why the neighbor falls short |
|---|---|---|
| Truth check of the destination's working tree against the handoff ("totals.ts changed since — yours?") | Copilot Memory checks citations against the branch; Claude Code teleport requires a clean tree | Single vendor; checks facts, not handoff state |
| Evidence (command + exit code) bound to a tree hash | Entire ties transcripts to commits; Anthropic's progress file has a `passes` flag | Commit-level and transcript-based; `passes` is self-reported |
| Decision ledger with human approval and named supersession | Zep/Graphiti temporal invalidation; ai-memory and projectmem supersede; Devin stores reasons | No human approval anywhere in the category |
| One bounded note, constraints first, next action last | Cline Memory Bank, Agent Memory Repo `MEMORY.md` | Hand-maintained, or accumulating rather than compiled |
| Hosted, but never uploads code, diffs, or transcripts | ai-memory and Basic Memory are local; Entire keeps data on your git remote | Local means self-hosting; everyone hosted uploads conversations or diffs |
| Continuous checkpoints that survive a killed source | Entire's local session state; claude-mem hooks | No one documents resume in a *different* vendor's agent after the source died |

The "Pull the plug" demo in `docs/planning/Baton-Implementation-Plan.md` is the single demo no competitor's docs describe:
1. Kill the source agent.
2. Hand-edit a file.
3. Have the other vendor's agent continue and name the edit.

It is not recorded yet (`docs/PRODUCT.md`), so it cannot be claimed.

---

## Implications

These are inputs, not decisions. They do not reorder `docs/PLAN.md` or change pricing.

1. **Position on verification, not memory.** "Memory for coding agents" and "switch agents" are both crowded claims. What only Hypher can say, once recorded, is that the next agent knows what changed, what is proven, and who decided. The PRODUCT.md line stays; the proof under it is the differentiator.
2. **Make privacy a headline, and keep it absolute.** Every hosted competitor uploads something:
   - Entire pushes transcripts to the remote.
   - Brain sends sessions to a model provider.
   - Supermemory and Mem0 upload conversations.
   - Devin Handoff ships the diff.

   "Never uploads code, diffs, or transcripts" is a real wedge only while it has no exceptions.
3. **Treat open formats as an export target, not a threat.** The business plan already requires an exportable format. An export to AGENTS.md blocks, and possibly to the Agent Memory Repo layout, would blunt the "open format vs. proprietary note" argument. This is not in the plan; raise it before building.
4. **Price research should test against $15–25 comparables.** Capture is free across the field, so a paid tier has to sell verification, cross-machine continuity, and hosted reliability. Prices stay hypotheses (`docs/PRODUCT.md`).
5. **The with/without comparison would be first in the category.** No competitor publishes a handoff-fidelity benchmark; memory benchmarks are self-reported and disputed. When the run exists, publish the sample size and failures, per PRODUCT.md.
6. **Lead interviews with the usage-limit moment.** It is the clearest stated trigger, and it is exactly the killed-source case Baton is designed for.

## Watch list

Re-check these monthly. Any one changes the threat ranking.

- Entire Brain adds a tree check, approvals, or automatic cross-agent resume.
- ai-memory records branch, commit, or dirty state in handoffs.
- Codex or Claude Code `/import` becomes continuous; Claude Code Projects memory reaches the terminal CLI, Team, or MCP.
- Copilot Memory is shared with Claude or Codex agents in Agent HQ.
- A major vendor adopts Cognition's Agent Memory Repo.
- Warp Agent Memory leaves preview or Enterprise-only.

---

## Key sources

Accessed October 14–15, 2026, unless dated otherwise.

- **Native**
  - Claude Code Projects: https://claude.com/blog/projects-redesigned (Sept 17, 2026), https://code.claude.com/docs/en/claude-projects.md
  - Claude Code memory: https://code.claude.com/docs/en/memory
  - Cursor Projects: https://cursor.com/blog/projects (Sept 10, 2026)
  - Codex memories: https://learn.chatgpt.com/docs/customization/memories
  - Codex `/import` (secondary): https://codex.danielvaughan.com/2026/07/24/codex-cli-v0145-import-command-cursor-claude-code-migration-mcp-servers-memories-settings/
  - Copilot Memory: https://docs.github.com/en/copilot/concepts/agents/copilot-memory
  - Agent HQ: https://github.blog/2026-02-04-pick-your-agent-use-claude-and-codex-on-agent-hq/
  - Agent Memory Repo: https://cognition.com/agent-memory-repo
  - Devin Handoff: https://docs.devin.ai/work-with-devin/devin-handoff.md
  - Amp handoff: https://ampcode.com/news/ask-to-handoff
  - Warp Agent: https://docs.warp.dev/platform/harnesses/warp-agent/
- **Memory layers**
  - ai-memory: https://github.com/akitaonrails/ai-memory, https://raw.githubusercontent.com/akitaonrails/ai-memory/master/docs/usage.md
  - Supermemory: https://supermemory.ai/pricing
  - Mem0: https://mem0.ai/pricing
  - claude-mem: https://github.com/thedotmack/claude-mem
  - agentmemory: https://github.com/rohitg00/agentmemory
  - Graphiti: https://github.com/getzep/graphiti
  - ByteRover: https://github.com/campfirein/byterover-cli
- **Entire**
  - Funding: https://techcrunch.com/2026/02/10/former-github-ceo-raises-record-60m-dev-tool-seed-round-at-300m-valuation/
  - CLI: https://github.com/entireio/cli
  - Resume: https://docs.entire.io/guides/sessions/resume-sessions.md
  - Brain: https://docs.entire.io/guides/brain/overview.md
  - Privacy and redaction: https://docs.entire.io/guides/configuration/privacy-and-redaction.md
- **Substitutes and research**
  - Anthropic long-running agents: https://www.anthropic.com/engineering/effective-harnesses-for-long-running-agents (Nov 26, 2025)
  - ETH Zurich context files: https://arxiv.org/abs/2602.11988
  - Context rot: https://arxiv.org/abs/2606.09090
  - Claude Code issue #11455: https://github.com/anthropics/claude-code/issues/11455
  - Agent Trace: https://agent-trace.dev/
- **Demand**
  - JetBrains 2026: https://blog.jetbrains.com/research/2026/08/ai-coding-agent-adoption-2026/
  - Stack Overflow 2026: https://stackoverflow.blog/2026/10/06/the-results-of-the-2026-developer-survey-are-here/
  - Stack Overflow pulse: https://stackoverflow.blog/2026/05/27/agents-on-a-leash-agentic-ai-remains-mostly-monitored-at-work
  - Hacker News thread: https://news.ycombinator.com/item?id=49904074
- **Hosts**
  - Vibe Kanban shutdown: https://vibekanban.com/blog/shutdown
  - Zed ACP: https://zed.dev/acp
