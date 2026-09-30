# Cursor door

Pilot · not yet recorded for Baton. The Cursor loop itself exists and stays supported; how to use it is in [`extensions/cursor/README.md`](../../extensions/cursor/README.md).

Cursor keeps its own plugin: `sessionStart` and `sessionEnd` hooks, MCP, `/hypher-brief`, and `/hypher-handoff`. The installer does not write Cursor's configuration.

What the installer changes for Cursor: nothing in Cursor's files. The plugin's hooks now find a credential in one more place. They use `HYPHER_API_KEY` or `HYPHER_ACCESS_TOKEN` from the environment first, as before; without one, they read the key `hypher init` stored on this computer (the macOS Keychain, libsecret, or `~/.hypher/credentials`), through `extensions/cursor/scripts/vendor/hypher-credentials.mjs`, a byte-identical copy of the CLI's credential store (`node script/sync-hypher-git.mjs`; a test fails if it drifts).

Limits: hooks do not run on Cursor cloud agents. Cursor does not hand its MCP OAuth token to hooks, which is why a stored key is needed at all. The stored-key path is unit-tested, not tried in a live Cursor session.
