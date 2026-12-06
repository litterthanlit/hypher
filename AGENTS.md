# Agents

Read [docs/PRODUCT.md](docs/PRODUCT.md) first. It is the only product source of truth. If a Hypher note (the Builder Brief) disagrees with it, this file and `docs/PRODUCT.md` win.

Working promise: **Switch agents without starting over.** Build order: [docs/PLAN.md](docs/PLAN.md) ("Next, in this order").

## What may be claimed

- **Recorded only:** M0 switch (Oct 8, 2026: Codex CLI 0.161.0 ↔ Claude Code 2.1.294 with `@litterthanlit/hypher-cli` 0.1.2 on one Mac) and M2 parallel decision ledger (Nov 1, 2026: Claude Code 2.1.316 with `hypher-cli` 0.2.0, `litterthanlit/hypher-demo` only).
- **Not recorded (do not claim):** "Pull the plug" (one partial Oct 9, 2026), same-tool switches, cloud sessions, other tools/versions, uninstall, pilot install time, or benchmark results. Unit tests and `baton:rehearse` are not recordings.

## Rules

- **Build in order:** Follow [docs/PLAN.md](docs/PLAN.md). Do not start a milestone before the previous proof exists, except for recorded owner overrides (Nov 12: thin harness M3c first, M3b before Pull-the-plug recording; Nov 14: video only for public claims, harness + owner session transcript between milestones; Nov 18: M3b evidence before intent).
- **Doors policy:** Claude Code and Codex connect via `hypher init`; Cursor uses `extensions/cursor/`. Every other agent uses open standards (`hypher` MCP server, `AGENTS.md` block, or `hypher` CLI), never a per-tool plugin.
- **Executable rules (enforced in CI — do not bypass):** `npm run lint:rules` (refused deps/routes/plugins/`hypher switch`/agent spawning/MCP elicitation/Cursor v1-only, public claims honesty, `tw-` styling boundary, no `.skip`/`.only`, no committed secrets), `hypher-web/convex/policy.test.ts` (Convex auth & schema), `hypher-web/shared/noteContract.test.ts`, `packages/hypher-cli/test/whatLeaves.test.mjs`, and `hypher-web/src/lib/{publicRoutes,mcpTools}.test.ts`.
- **Never upload code, diffs, or transcripts.**
- **Verify before finishing:** Run the checks [VERIFY.md](VERIFY.md) names for what you touched, and end the commit message with a `Verified:` line (or `Verified: none` and why). See [REVIEW.md](REVIEW.md) for reviewer criteria.

## Session MCP protocol (when hooks did not inject `<hypher-memory>`)

If Hypher MCP tools are connected, call `resolve_project_for_repo` then `get_project_context` once at session start (do not reload every turn). If `needsSynthesis` is true, call `get_synthesis_input`, compile identity JSON on your model, and call `write_project_memory` once (Hypher does not host a model or use MCP sampling). At session end, post one `handoff` with `post_agent_event` (or `seal`). On an unmatched repo, point at Settings → Integrations; never invent status or auto-mint a project. Never checkout or claim code/uncommitted files were synced. Full wire schemas live in `hypher-web/src/lib/mcpTools.ts` (`HYPHER_MCP_INSTRUCTIONS`).

## Pointers

- Checks & review: [VERIFY.md](VERIFY.md) · [REVIEW.md](REVIEW.md)
- Product & order: [docs/PRODUCT.md](docs/PRODUCT.md) · [docs/PLAN.md](docs/PLAN.md)
- Doors & Mac proof script: [docs/doors/README.md](docs/doors/README.md) · [docs/doors/mac-proof-script.md](docs/doors/mac-proof-script.md)
- CLI & what leaves: [packages/hypher-cli/README.md](packages/hypher-cli/README.md) · [packages/hypher-cli/WHAT-LEAVES.md](packages/hypher-cli/WHAT-LEAVES.md) · [packages/hypher-cli/RELEASING.md](packages/hypher-cli/RELEASING.md)
- Cursor plugin, ledger ops runbook, styling: [extensions/cursor/README.md](extensions/cursor/README.md) · [hypher-web/docs/agent-handoff.md](hypher-web/docs/agent-handoff.md) · [hypher-web/STYLING.md](hypher-web/STYLING.md)
