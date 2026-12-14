# Hypher · three design directions

Design exploration for [Step 1 in docs/PLAN.md](../../docs/PLAN.md#step-1-demonstrate-pr-179). These are static mockups, not the interactive demo. Nothing here is production code. There's no backend, no dependencies and no live data.

Open `index.html` to read the rationale with all six screens. Each screen is also a standalone HTML file at 1440 × 900:

| Direction | Home | Review of #179 |
|---|---|---|
| A · Ledger (native, quiet) | `a-ledger/home.html` | `a-ledger/review.html` |
| B · Edition (editorial, assistant-written) | `b-edition/home.html` | `b-edition/review.html` |
| C · The Line (dark instrument) | `c-line/home.html` | `c-line/review.html` |

Rendered PNGs are in `shots/`.

**Data.** Facts about PR #179 come from the repository, the PR, CI run 49044511796 and npm as recorded in PLAN.md on December 14, 2026. Before stating anything about the current release, recheck `npm view @litterthanlit/hypher-cli@latest version gitHead --json`. Fieldnotes and Atlas site are made up and marked *Simulated*. The 9:41 recheck shown in C is simulated.

**Fonts.** Inter, Geist, Geist Mono and Newsreader (SIL OFL) are self-hosted in `shared/fonts/`, latin subset.
