# Doors into Hypher

Pilot · M0 Codex ↔ Claude Code switch (Oct 8, 2026) and M2 parallel decision ledger (Nov 1, 2026) are recorded on named Mac versions; automatic crash recovery ("Pull the plug"), same-tool checks, cloud sessions, and other tools are not yet recorded. [`docs/PRODUCT.md`](../PRODUCT.md) wins over this page.

Setup and per-command details live in [`packages/hypher-cli/README.md`](../../packages/hypher-cli/README.md), [`packages/hypher-cli/WHAT-LEAVES.md`](../../packages/hypher-cli/WHAT-LEAVES.md), and [`extensions/cursor/README.md`](../../extensions/cursor/README.md). Owner recording runbook: [`mac-proof-script.md`](./mac-proof-script.md).

## Compatibility matrix

**"Tested"** means a real observed session on a named version did a resume and save and was recorded here. `npm run baton:rehearse` does not count. A tool moves to `yes` only with name, version, date, and what was tried; public copy naming another tool waits for its `yes` row.

| Tool | Tier | Recorded | Notes / limits |
|---|---|---|---|
| **Claude Code** | Automatic via hooks (`init`, or `init --repo` for cloud) | `yes` — M0 (Oct 8, 2026, `2.1.294`, `hypher-cli 0.1.2`); M2 parallel ledger (Nov 1, 2026, `2.1.316`, `0.2.0`) | Partial kill run Oct 9, 2026 (`2.1.295`, `0.1.5`). Same-tool, compaction, cloud kit (`0.3.x`), and Pull the plug not yet recorded. |
| **Codex CLI** | Automatic via hooks after `/hooks` trust; `AGENTS.md` fallback | `yes` — M0 (Oct 8, 2026, `0.161.0`, `hypher-cli 0.1.2`) | No `PreCompact`/`SessionEnd` hooks yet (M4). Codex sandbox blocks Keychain & network. Same-tool & Pull the plug not yet recorded. |
| **Cursor** | Cursor plugin (`extensions/cursor/`, v1 saves) | `no` for Baton (v1 Cursor loop ships) | Shell hooks do not run on Cursor cloud agents. |
| **Any other MCP / shell agent** | Open standards (`hypher mcp`, `AGENTS.md` block, `hypher resume`/`seal`) | `no` (rehearsed only) | No hooks; no per-tool plugins will be built. |
| **Claude Code Projects** | Unknown | `no` | Untested whether user hooks run in project threads or how coordinator chat sees the note. |

**Unsupported:** Windows (POSIX `sh` shim + macOS Keychain/libsecret) and multi-user shared projects (schema is single-user scoped).
