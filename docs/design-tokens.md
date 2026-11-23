# Hypher design tokens & accent zoning

Product: [`PRODUCT.md`](./PRODUCT.md). These tokens still mention leftover canvas/digest names in CSS. Do not treat that as a reason to rebuild those surfaces.

The signed-in app, settings, and the `/connect` and OAuth consent pages sit on **warm gallery paper** (`#FDFCFC`), matching the marketing site: one ink (`#111111`), crisp white cards (`#FFFFFF`) on hairlines, warm secondary wells (`#F6F4F2`), Geist sans across all UI chrome and reading text, and Geist Mono reserved strictly for terminal commands, code snippets, and raw packets. Scoped via `body:has(.capture-root | .app-layout-simple | .settings-shell | .settings-api-keys-page | .oauth-consent-page)`. Marketing keeps its own tokens under `body:has(.marketing-root)`.

**Rules the field follows**

- **Warm paper outside, one obsidian instrument inside.** The app field is `#FDFCFC` with a subtle `#FAF9F8` sidebar rail and hairlines. In Project Pulse, `02 The brief` (`#0D0E11`) and terminal setup/approval surfaces (`/connect`, `/oauth/consent`, CLI snippets) invert to obsidian, echoing the hero card and `#trust` on `/`.
- **Sans UI chrome, mono for code only.** Geist sans is used for reading, eyebrows (`11px`, uppercase, `0.06em`, weight `500`), labels, indices, counts, and timestamps (`tabular-nums`). Geist Mono is reserved strictly for shell commands, evidence commands, raw packets, and device codes. Reading text is weight `400`; headings and controls step to `500`.
- **Identifiers keep their case.** Repository names and agent IDs are case-sensitive, so they never get `text-transform`.
- **Monochrome, one warm moment.** Primary actions are ink (`#111111`) on light surfaces and `#EDEDED` on obsidian. `--warm-edge` (`#FDE1A1` → `#F7823F` → `#453629`) marks the live element only: the open project in the sidebar and the note's next action. `--signal` (`#F7823F` / `--signal-ink` `#B34809`) marks approved decisions, pinned captures, and dirty-tree warnings; green (`#1F7A53`) marks connected/passing checks. Status is never shown by color alone.
- **Numbered loop.** Pulse numbers its three columns in the loop's order (`1fr / 1.42fr / 1fr` on wide screens): `01 Latest` (capture), `02 The brief` (the note), `03 Wrote back` (writeback). Capture Home numbers projects.
- **Hierarchy through restraint and space.** Two-tone editorial headings where helpful, generous vertical rhythm, `6px` controls, `12px–14px` cards, `18px–20px` standalone panels.
- **Motion (Emil Kowalski's rules):** motion only where it answers the user.
  - Buttons scale to `0.97` while pressed, over `--duration-exit` (`150ms`) with `--ease-out` (`cubic-bezier(0.23, 1, 0.32, 1)`).
  - Anything people see many times a day (project rows, nav links) and anything keyboard-driven (focus) changes instantly, with no animation.
  - Hover styles apply only under `@media (hover: hover) and (pointer: fine)`, so touch screens never keep a stuck hover.
  - UI motion stays under `300ms`, and `prefers-reduced-motion` turns the press scale off.

| Token / role | Use |
|--------------|-----|
| `--bg-root` `#fdfcfc` | Warm gallery paper field (matches `/`) |
| `--bg-primary` `#ffffff` | Cards, inputs, settings panels |
| `--bg-secondary` `#f6f4f2` | Warm subtle wells, segmented control tracks, stale notices |
| `--bg-tertiary` `#efece9` | Deepest light recess |
| `--ink-panel` `#0d0e11` | Obsidian surface (`02 The brief`, CLI snippets, `/connect`, `/oauth/consent`) |
| `--text-primary` / `-secondary` / `-tertiary` / `-quaternary` | `#111111` / `#5c5852` / `#777169` / `#a59f97` |
| `--accent`, `--accent-hover`, `--text-on-accent` | Primary actions: `#111111` fill, `#ffffff` text |
| `--warm-edge`, `--signal`, `--signal-ink` | Live element edge; approved/pinned/dirty warm-orange accent (`#f7823f` / `#b34809`) |
| `--radius-card` `12px`, `--radius-control` `6px` | Cards; buttons, inputs, branch tabs |
| `--duration-exit`, `--duration-enter`, `--ease-out` | Motion: `150ms` press feedback, `200ms` entrances |

Implementation lives in [`hypher-web/src/app/globals.css`](../hypher-web/src/app/globals.css). When adding UI, extend tokens here rather than introducing one-off colors.
