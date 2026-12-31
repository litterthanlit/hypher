# Cursor door

Pilot · not yet recorded for Baton. The Cursor loop itself exists and stays supported; how to use it is in [`extensions/cursor/README.md`](../../extensions/cursor/README.md).

Cursor keeps its own plugin: `sessionStart` and `sessionEnd` hooks, MCP, `/hypher-brief`, and `/hypher-handoff`.

## Setup (built after 0.5.0, not released)

Run `npx @litterthanlit/hypher-cli init`, approve in the browser, and restart Cursor once. There is nothing to clone or paste, and no second sign-in in Cursor. With CLI 0.5.0 or older, `init` changes nothing in Cursor: use the manual install in the plugin's README.

`init` writes one folder, `~/.cursor/plugins/local/hypher`, and edits none of your own Cursor files:

| In the folder | What it is |
|---|---|
| Rules, skills, commands, scripts | The plugin from `extensions/cursor`, the copy that ships in the CLI |
| `hooks/hooks.json`, `scripts/hook.sh` | The two hooks, run with the Node that ran `init`, because an app opened from the Dock often has no `node` on its PATH |
| `mcp.json` | The local bridge, which uses the key `init` stored. Left out when your `~/.cursor/mcp.json` already has a `hypher` server |

No file in it holds the key. A plugin folder or link you made yourself is left alone, and so is a file you edited. `hypher doctor` says when the plugin last ran, or that it has not been seen running yet. `hypher uninstall` removes the folder, except files you edited or replaced with a link.

Cursor also imports the Claude Code hooks in `~/.claude/settings.json`. Those stay silent only in a chat where the plugin's own start hook has really run. If Cursor has not restarted, or plugins are turned off, the Claude Code hooks keep working there. If Cursor runs them before the plugin's hook, a chat can get the note twice.

What still needs you: the restart, and Cursor's own question before an agent's first Hypher tool call.

## Credentials

The hooks use `HYPHER_API_KEY` or `HYPHER_ACCESS_TOKEN` from the environment first. Without one, they read the key `hypher init` stored on this computer (the macOS Keychain, libsecret, or `~/.hypher/credentials`), through `scripts/vendor/hypher-credentials.mjs`, a byte-identical copy of the CLI's credential store (`node script/sync-hypher-git.mjs`; a test fails if it drifts).

The hooks find the project by reading your account's project list and matching the repository on this computer. That lookup never sends the name of a repository nobody linked. See [what leaves your machine](../../packages/hypher-cli/WHAT-LEAVES.md#10-the-cursor-plugin-init-installs).

## Limits

- Tested with a stub server and a plain shell in place of Cursor. Not tried in a live Cursor session.
- Hooks do not run on Cursor cloud agents, and those agents do not read `~/.cursor`.
- Cursor's Agents Window [drops the text a start hook returns](https://forum.cursor.com/t/agents-window-ignores-sessionstart-additional-context-claude-code-project-hooks-no-longer-load-3-24-9/174143) (confirmed by Cursor's staff on October 9, 2026). The plugin's always-applied rule then asks the agent to call `resume` itself.
- Cursor Enterprise [turns local plugins off by default](https://docs.grok.com/build/agents-window/plugins.md).
- Cursor does not hand its MCP OAuth token to hooks, which is why a stored key is needed at all.
