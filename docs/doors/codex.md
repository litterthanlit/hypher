# Codex door

Pilot · M0 switch recorded (October 8, 2026, Codex CLI 0.161.0 with hypher-cli 0.1.2); automatic Pull the plug and same-tool checks not yet recorded. See the [matrix](README.md#compatibility-matrix).

## Two ways in

| | Sign-in only (M0a) | With the installer |
|---|---|---|
| Setup | `codex mcp add hypher --url https://www.hypher.app/api/mcp` | `npx @litterthanlit/hypher-cli init` in a git repository, Approve in the browser, then `/hooks` in Codex once |
| Resume | Ask: "resume from Hypher" | Automatic at session start once the hooks are trusted; the `~/.codex/AGENTS.md` block until then |
| Save | Ask: "save to Hypher" | Checkpoint at every turn end; asked once for decisions and the next action when the tree changed |

## What `init` changes

- `~/.codex/config.toml` (or `$CODEX_HOME`): the bridge, only when there is no `hypher` entry. A sign-in entry is kept as it is.

  ```toml
  [mcp_servers.hypher]
  command = "/Users/you/.hypher/bin/hypher"
  args = ["mcp"]
  startup_timeout_sec = 20

  [mcp_servers.hypher.tools.resume]
  approval_mode = "approve"
  ```

  `seal` and `acknowledge` get the same `approval_mode`. Resume and acknowledge never prompt. A save is approved without a prompt only because it carries no code, is scanned for secrets by the bridge and by the server, and `hypher status --last` shows exactly what was sent.
- `~/.codex/hooks.json`: `SessionStart`, `Stop` and, from 0.7.0, `PostToolUse`, after the builder's own, only when `codex features list` reports hooks.
- `~/.codex/AGENTS.md`: a marked block telling Codex to resume first and save at the end, skipped when a `<hypher-memory>` block is already in context. It covers the time before the hooks are trusted, and versions without hooks.
- The repository's `AGENTS.md`: the marked Hypher block.

The [post-tool hook](https://developers.openai.com/codex/hooks/) notes on
this computer that the session used `apply_patch`, and recognizes a confirmed
Hypher handoff or ledger save. It doesn't run after shell commands. It reads
no patch, sends no requests and queues no checkpoint, so a patch to a file
that Git ignores counts as an edit too. It ran once in a live Codex 0.180.0 on a Mac, in a
private try on January 2, 2027.

## The one human step

Codex asks once to trust new hooks. Hypher never bypasses that. `init` prints one line:

> Codex asks once to trust these hooks: run /hooks in Codex and approve Hypher.

`hypher doctor` asks Codex itself (`codex app-server`, `hooks/list`) whether Hypher's hooks are trusted and prints the same fix until they are. Codex 0.159.2 reads trust from `[hooks.state."<hooks.json>:<event>:<group>:<hook>"] trusted_hash` entries in `config.toml` (checked through its own `hooks/list`; that its `/hooks` screen writes exactly this is not yet seen on a Mac). `hypher uninstall` removes the entries for Hypher's hooks along with the bridge, and keeps everything else, including servers added later.

## Limits

`codex exec` skips untrusted `SessionStart` hooks. Codex gets no `PreCompact` or `SessionEnd` hook from Hypher, so a killed session's last turn-end checkpoint uploads at the next session start. A new `hooks.json` layout or trust format in a later Codex shows up as a failing rehearsal fixture (`script/baton/fixtures/`), not as a silent break.
