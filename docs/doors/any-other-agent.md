# Any other agent

Pilot · not yet recorded. No tool on this page is tested; see the [matrix](README.md#compatibility-matrix). A few were checked only as far as connecting; the matrix says which.

Any agentic developer tool can reach the same note through open standards. There is nothing tool-specific to build, and no project, revision, or key to fill in. (In a project whose note says `Ledger: on`, decisions have IDs such as `d-3`; the agent names one only to replace it.) Hypher writes no other tool's configuration: that would be a per-tool installer, which `PRODUCT.md` refuses. Only Claude Code, Codex, and Cursor get hooks, so only they are automatic. Everywhere else the agent resumes and saves because the repository's `AGENTS.md` tells it to.

Run the installer once on the computer first (`npx @litterthanlit/hypher-cli init`, then Approve).

## 1. The repository's `AGENTS.md`

`init` and `hypher link` add a marked block, or leave a file that already tells agents to use Hypher alone:

- At the start of a session, unless a `<hypher-memory>` block is already in context, load the handoff: the `resume` tool of the `hypher` MCP server, or `hypher resume` in the terminal.
- Before finishing work that changed files, save: the `seal` tool, or `hypher seal --decision "…" --why "…" --next "…"`. No project, revision, or key to type: the bridge fills them in. Only when the note says `Ledger: on` do IDs appear, and then only to replace a decision (`--replaces d-3`).
- Without `hypher` installed, or in a repository that is not linked, skip both steps silently, so teammates without Hypher are not blocked.

Commit the block so every teammate's agent sees it. `hypher uninstall` removes it from the files it added it to.

## 2. The MCP server

Skip this if the agent has a terminal. The `AGENTS.md` block already tells it to run `hypher resume` and `hypher seal`, so there is nothing to paste.

An agent without a terminal needs the server. `init` prints one entry with the bridge's absolute path. Put it where the tool keeps its MCP servers:

```json
"hypher": { "command": "/Users/you/.hypher/bin/hypher", "args": ["mcp"] }
```

The bridge is a stdio MCP server that starts in the repository the tool opened. It needs no key, URL, or sign-in of its own: it uses the key `init` stored. It offers:

| | Name | What it does |
|---|---|---|
| Tool | `resume` | The note for this repository as plain text, checked against the working tree. No arguments |
| Tool | `seal` | Saves a handoff: `nextAction`, and only the `decisions` that changed (`decision`, `why`, optional `replaces`). Optional `goal`, `constraints`, `branchRules` (rules for this branch's job only), `retireConstraints` (rules that no longer hold: `constraint`, `why`), `completed`, `unverified`, `blockers`, and `evidence` (checks you ran: `command`, `exitCode`; recorded against the current tree as an agent report; Hypher accepts only agent reports until hooks capture checks in Baton M3). When the note says `Ledger: on`, the save goes to the decision ledger: the lists are added to it and never replace it (leaving a line out removes nothing), `replaces` takes a decision's ID (`d-3`) or its words, a task listed under `completed` is closed, and two more optional inputs apply: `open` (tasks still open) and `ops` (raw ledger ops: retire a decision, drop a task, resolve a blocker). They are refused in any other project. Built and rehearsed in 0.2.0; not recorded |
| Tool | `acknowledge` | Records that this session read the note |
| Prompt | `resume`, `save` | For clients that show prompts |
| Resource | `hypher://handoff` | The note, for clients that read resources |

Every other Hypher tool (for example `prepare_handoff`, `post_agent_event`, `record_ops`, or `read_ledger`) is proxied to Hypher unchanged, with one convenience: a `read_ledger` call that names no project and no repository gets the repository and branch the bridge runs in. An agent in a project whose note says `Ledger: on` saves with `seal`, not `record_ops`: `seal` fills in the repository and revision. A client that runs servers from another directory can pass `cwd` to the three tools. In a repository nobody linked, or outside Git, `resume` says so once and tells the agent to carry on without Hypher.

## 3. A plain shell

An agent with a terminal and no MCP runs the same two steps:

```sh
hypher resume
hypher resume --full        # every item the note cut; with a decision ledger, all of it, one line each
hypher seal --decision "Round half up at the end" --why "Matches the receipts" --next "Add a rounding test"
hypher seal --next "Add a rounding test" --evidence "npm test=0" --evidence "npm run lint=1"
hypher seal '{"nextAction":"Add a rounding test","unverified":["totals rounding"]}'
echo '{"nextAction":"…"}' | hypher seal --stdin
# Only when the note says Ledger: on:
hypher seal --next "Add a rounding test" --decision "Round half up at the end" --why "Matches the receipts" --replaces d-3 --completed "Cart totals" --open "Rounding tests"
hypher seal '{"nextAction":"…","ops":[{"type":"decision.retire","id":"d-2","reason":"Out of scope"}]}'
```

`hypher status --last` shows exactly what was last sent.

## Trying a tool

1. Install on a Mac with a linked repository.
2. If the tool has no terminal, or does not read `AGENTS.md`, paste the printed entry into it.
3. Start a session, check that its first answer names the handoff's next action, then make a change and save.
4. Open Claude Code or Codex in the same repository and check that it resumes from that save.
5. Add a row to the matrix: tool, version, date, the tier it reached, and what failed.
