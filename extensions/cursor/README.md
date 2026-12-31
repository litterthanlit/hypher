# Hypher Cursor plugin

Product: [`docs/PRODUCT.md`](../../docs/PRODUCT.md).

Make Hypher native in Cursor: connect your account, start a session with the Builder Brief already loaded, and write a handoff back to Project Pulse when you stop.

Hypher is the project memory / control plane. Cursor is the execution environment. This plugin is the bridge.

## Install

**With the CLI (from CLI 0.6.0; not tried in a live Cursor).** `npx @litterthanlit/hypher-cli init` writes this plugin into `~/.cursor/plugins/local/hypher` when it finds Cursor. Restart Cursor once. The plugin uses the key `init` stored, so Cursor needs no second sign-in. It has not been tried in a live Cursor session. What `init` writes is in the [Cursor door](../../docs/doors/cursor.md).

**By hand, from this repo (until that release).**

1. Copy this folder into Cursor's local plugin directory. Run this from `extensions/cursor`:

   ```bash
   mkdir -p ~/.cursor/plugins/local
   cp -R "$PWD" ~/.cursor/plugins/local/hypher
   ```

   Copy it, don't link it. [Cursor skips a link](https://docs.grok.com/build/agents-window/plugins.md) to a folder outside its plugin directory. If you linked it before, delete the link first.

2. Reload Cursor. Confirm **Hypher** appears under Customize → Plugins.
3. Enable the plugin. Cursor should connect to `https://www.hypher.app/api/mcp` and open Hypher OAuth.
4. Sign in with your existing Hypher / Clerk account and authorize Cursor.

`hypher init` leaves a folder you copied yourself alone. To move to the CLI's copy, delete yours and run `init` again.

## Connect from Hypher

In Hypher, open [Settings → Integrations](https://hypher.app/app/settings/integrations) and click **Add to Cursor**. That deeplink registers the same remote MCP server.

## Session loop

When the plugin is enabled and this repo is linked, start and end are automatic:

| When | What happens |
| --- | --- |
| Start | `sessionStart` hook — match `owner/repo` against your linked projects on this computer, load the Builder Brief once |
| During | Stay in Cursor. Use `get_current_state` / `get_next_move` if stuck |
| End | `sessionEnd` hook — one `handoff` to Agent Inbox / Project Pulse |

`/hypher-brief` and `/hypher-handoff` stay as manual overrides (reload the brief, or write back before the window closes).

Hooks live at `hooks/hooks.json` and run `scripts/session-start.mjs` / `scripts/session-end.mjs` via `${CURSOR_PLUGIN_ROOT}`. Default is once in, one handoff out.

Cursor's staff confirmed on October 9, 2026 that its Agents Window [drops the text a start hook returns](https://forum.cursor.com/t/agents-window-ignores-sessionstart-additional-context-claude-code-project-hooks-no-longer-load-3-24-9/174143). There the always-applied rule below asks the agent to load memory itself.

### Cloud / background agents (no hooks)

Cursor cloud agents, background agents, and other MCP clients do **not** fire `sessionStart` / `sessionEnd` hooks. There the loop is driven by the always-applied rule (`rules/use-hypher-context.mdc`) plus the `start-session` / `end-session` skills: the agent loads the Builder Brief through MCP at the first action and posts one `handoff` before it finishes. Same context loop, same "once in, one out" — no hooks and no copy-paste from the app required. If the brief is still thin, the `thicken-note` skill is the door: the agent compiles identity on their model and writes it back. No new screens.

For these environments, connect with a Hypher **API key** (see Auth) so the agent can both read the brief and post the handoff with a single credential and no browser OAuth step.

If the repo is not linked, Hypher will not invent status, and the agent carries on without mentioning it. To link it, connect `owner/repo` on the Integrations page, or run `/hypher-brief` and the agent will walk you through it. With a linked repo the agent stays quiet too, unless a save failed, the note conflicts with the code, or a decision needs you.

## Auth

Preferred: OAuth. The plugin uses public client `hypher-cursor` and the same Hypher MCP scope as ChatGPT (`hypher.projects.read`). That token can read briefs and write session events.

Headless / cloud: a Hypher API key from Settings → API keys, sent as a Bearer credential on the Hypher MCP server. The MCP endpoint accepts `hyp_…` API keys for both reading briefs (`get_project_context`, `resolve_project_for_repo`, `get_current_state`, `get_next_move`, `prepare_handoff`, `get_synthesis_input`) and writing (`post_agent_event`, `write_project_memory`) — the same access as the OAuth token, without the browser step. In the Cursor IDE, prefer OAuth; do not configure two credentials unless OAuth is blocked.

If the brief is still a skeleton or heuristic after dump, follow the `thicken-note` skill: thin note → agent compiles on their model → `write_project_memory` once. Hypher does not call Anthropic for that path and does not use MCP sampling.

The `sessionEnd` hook process cannot see Cursor's stored MCP OAuth token. Automatic writeback from the hook itself needs `HYPHER_API_KEY` or `HYPHER_ACCESS_TOKEN` in the environment, or the key `npx @litterthanlit/hypher-cli init` stored on this computer (Pilot · not yet recorded); otherwise the agent still posts one `handoff` through MCP (`post_agent_event`), and `/hypher-handoff` remains the override.

## Troubleshooting

- **The plugin does not appear.** Check that `~/.cursor/plugins/local/hypher` is a real folder, not a link, then restart Cursor. If the hooks never run, turn on **Include Third-Party Plugins, Skills, and Other Configs** in Cursor's settings.
- **Tools do not appear.** Confirm the plugin is enabled and MCP logs show `https://www.hypher.app/api/mcp`.
- **OAuth fails on redirect_uri.** Hypher allowlists `http://localhost:8787/callback`, `cursor://anysphere.cursor-mcp/oauth/callback`, and `https://www.cursor.com/agents/mcp/oauth/callback`.
- **`resolve_project_for_repo` is unmatched.** Create a project in Hypher if needed, then bind `owner/repo` on [Integrations](https://hypher.app/app/settings/integrations). The plugin will not auto-mint.
- **Handoff did not show up.** Check Agent Inbox, then Project Pulse for the matched project. Unmatched events stay in Inbox for review. The `sessionEnd` hook can post only when a Hypher API key or OAuth access token is in the hook environment (`HYPHER_API_KEY` / `HYPHER_ACCESS_TOKEN`), or `hypher init` stored a key on this computer (`hypher doctor` shows it). Cursor's MCP OAuth token is not exposed to shell hooks — without a token, the agent still writes one `handoff` via `post_agent_event` (rule + `/hypher-handoff`). `sessionEnd` may also fire late on window close.
- **Brief did not load at session start.** Confirm the plugin is enabled and check the Hooks output channel. Then run `/hypher-brief`. Hooks do not run on Cursor cloud agents (`sessionStart` / `sessionEnd` are IDE session boundaries).
- **Brief did not improve next time.** Make sure one `handoff` landed, then start the next session so `sessionStart` can load the updated brief. Do not paste context by hand.

## Marketplace

This package lives at `extensions/cursor` in the [hypher repo](https://github.com/litterthanlit/hypher). Submit from [cursor.com/marketplace/publish](https://cursor.com/marketplace/publish) after local dogfood.
