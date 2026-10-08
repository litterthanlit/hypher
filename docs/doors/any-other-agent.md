# Any other agent

Pilot · not yet recorded. No tool on this page is tested; see the [matrix](README.md#compatibility-matrix). A tool is named here only after someone tries it.

Any agentic developer tool can reach the same note through open standards. There is nothing tool-specific to build, and no IDs to fill in. Hypher writes no other tool's configuration: that would be a per-tool installer, which `PRODUCT.md` refuses. Only Claude Code, Codex, and Cursor get hooks, so only they are automatic. Everywhere else the agent resumes and saves because the repository's `AGENTS.md` tells it to.

Run the installer once on the computer first (`npx @litterthanlit/hypher-cli init`, then Approve).

## 1. The repository's `AGENTS.md`

`init` and `hypher link` add a marked block, or leave a file that already tells agents to use Hypher alone:

- At the start of a session, unless a `<hypher-memory>` block is already in context, load the handoff: the `resume` tool of the `hypher` MCP server, or `hypher resume` in the terminal.
- Before finishing work that changed files, save: the `seal` tool, or `hypher seal --decision "…" --why "…" --next "…"`. No IDs.
- Without `hypher` installed, or in a repository that is not linked, skip both steps silently, so teammates without Hypher are not blocked.

Commit the block so every teammate's agent sees it. `hypher uninstall` removes it from the files it added it to.

## 2. The MCP server

`init` prints one entry with the bridge's absolute path. Paste it where the tool keeps its MCP servers:

```json
"hypher": { "command": "/Users/you/.hypher/bin/hypher", "args": ["mcp"] }
```

The bridge is a stdio MCP server that starts in the repository the tool opened. It needs no key, URL, or sign-in of its own: it uses the key `init` stored. It offers:

| | Name | What it does |
|---|---|---|
| Tool | `resume` | The note for this repository as plain text, checked against the working tree. No arguments |
| Tool | `seal` | Saves a handoff: `nextAction`, and only the `decisions` that changed (`decision`, `why`, optional `replaces`). Optional `goal`, `constraints`, `completed`, `unverified`, `blockers`, and `evidence` (checks you ran: `command`, `exitCode`; recorded against the current tree as an agent report; Hypher accepts only agent reports until hooks capture checks in Baton M3) |
| Tool | `acknowledge` | Records that this session read the note |
| Prompt | `resume`, `save` | For clients that show prompts |
| Resource | `hypher://handoff` | The note, for clients that read resources |

Every other Hypher tool (for example `prepare_handoff` or `post_agent_event`) is proxied to Hypher unchanged. A client that runs servers from another directory can pass `cwd` to the three tools.

## 3. A plain shell

An agent with a terminal and no MCP runs the same two steps:

```sh
hypher resume
hypher seal --decision "Round half up at the end" --why "Matches the receipts" --next "Add a rounding test"
hypher seal --next "Add a rounding test" --evidence "npm test=0" --evidence "npm run lint=1"
hypher seal '{"nextAction":"Add a rounding test","unverified":["totals rounding"]}'
echo '{"nextAction":"…"}' | hypher seal --stdin
```

`hypher status --last` shows exactly what was last sent.

## Trying a tool

1. Install on a Mac with a linked repository.
2. Paste the printed entry into the tool, or skip it if the tool has a terminal and reads `AGENTS.md`.
3. Start a session, check that its first answer names the handoff's next action, then make a change and save.
4. Open Claude Code or Codex in the same repository and check that it resumes from that save.
5. Add a row to the matrix: tool, version, date, the tier it reached, and what failed.
