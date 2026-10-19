# Hypher design tokens & accent zoning

Product: [`PRODUCT.md`](./PRODUCT.md). These tokens still mention leftover canvas/digest names in CSS. Do not treat that as a reason to rebuild those surfaces.

The signed-in app, settings, and the `/connect` and OAuth consent pages sit on a **cool gray field**: flat `#EAEBE6` with a faint film grain, one ink (`#111111`), lighter cards (`#F4F4F1`) on hairlines, Inter (optical size) for reading, and Geist Mono for labels, indices, and identifiers. Scoped via `body:has(.capture-root | .app-layout-simple | .settings-api-keys-page | .oauth-consent-page)`. Marketing keeps its own light tokens under `body:has(.marketing-root)`.

**Rules the field follows**

- **Flat.** The field is the surface. The sidebar and main panel have no fill, blur, or shadow; hairlines divide. Cards are one step lighter than the field, never shadowed.
- **Two typefaces, two jobs, two weights.** Inter, with its optical-size axis, for everything people read. Geist Mono for what the system labels: eyebrows, section heads, indices (`01`, `02`, `03`), dates, counts, repository, branch, and commit. Reading text is weight 400. Titles and controls take one step to 500, following Emil Kowalski's restraint: hierarchy comes from a small weight step and from ink against grey, not from poster-sized type. Page titles stay at 28px or less.
- **One type table.** Every text role is set in one block at the end of `globals.css` ("Type system"). Other rules may set an element's color, margin, or layout, not its type. To style new text, add its selector to a role; do not write a font-size.
- **Identifiers keep their case.** Repository names and agent IDs are case-sensitive, so they never get `text-transform`, even inside an uppercase mono label.
- **Monochrome, one warm moment.** The primary action is ink. `--warm-edge` (`#FDE1A1` → `#FD7F27` → dark) marks the live element only: the open project in the sidebar and the note's next action. `--signal` (`#FD7F27`) is the status dot beside a word ("Approved", "Connected"): filled means live, hollow means not. Status is never shown by colour alone.
- **Numbered loop.** Pulse numbers its three columns in the loop's order: 01 Latest (dump), 02 The brief (the note), 03 Wrote back (writeback). Home numbers projects.
- **Hierarchy through restraint and space.** Modest titles, generous vertical rhythm, 6px controls, 10px cards, 12px on the settings card.
- **Motion (Emil Kowalski's rules):** motion only where it answers the user.
  - Buttons scale to 0.97 while pressed, over `--duration-exit` (150ms) with `--ease-out` (`cubic-bezier(0.23, 1, 0.32, 1)`).
  - Anything people see many times a day (project rows, nav links) and anything keyboard-driven (focus) changes instantly, with no animation.
  - Hover styles apply only under `@media (hover: hover) and (pointer: fine)`, so touch screens never keep a stuck hover.
  - UI motion stays under 300ms, and `prefers-reduced-motion` turns the press scale off.
- **Icons:** one hand-drawn set on a 16 grid at 1.25 stroke (24 grid at 1.5 for 22px and up), in `currentColor`, never a second accent. Rules and the concept table: [`hypher-web/docs/icons.md`](../hypher-web/docs/icons.md).
- **Contrast:** primary (15.8:1), secondary (7.4:1), and tertiary (4.8:1) text pass WCAG AA on `--bg-root` and do better on `--bg-primary`. On the recessed `--bg-tertiary`, use secondary text or darker. `--text-quaternary` is for placeholders and decoration only.

**Type scale**

| Role | Token | Size | Face | Line height · tracking | Used for |
|---|---|---|---|---|---|
| Display | `--type-display` | 24–28px (fluid), 500 | Inter | 1.2 · -0.018em, balanced | The page's title: Home headline, Pulse project title |
| Headline | `--type-headline` | 22px, 500 | Inter | 1.25 · -0.015em, balanced | Settings and approval page titles |
| Lead | `--type-lead` | 18px | Inter | 1.5 · -0.011em | Subtitles, the dump field, project names, the note's goal and next action, card titles |
| Title | `--type-body` | 15px, 500 | Inter | 1.4 · -0.011em | A card's name |
| Body | `--type-body` | 15px | Inter | 1.55 · -0.006em | Content in cards and lists, descriptions, form controls |
| Control | `--type-small` | 13px, 500 | Inter | 1.2 | Buttons and links that act |
| Small | `--type-small` | 13px | Inter | 1.5 | Secondary lines, reasons, chrome |
| Eyebrow | `--type-eyebrow` | 13px | Geist Mono, caps | 1.3 · 0.04em | Page and section openers: DUMP, PULSE, PROJECTS |
| Label | `--type-label` | 12px | Geist Mono, caps | 1.35 · 0.04em | Labels inside cards, tiles, and forms; status; indices |
| Mono | `--type-label` | 12px | Geist Mono, own case | 1.5 · 0.01em | Identifiers, times, counts, commands |

Inter is registered in `src/app/layout.tsx` with `preload: false`, so marketing pages, which never use it, do not download it.

| Token / role | Use |
|--------------|-----|
| `--bg-root` `#eaebe6` | The field |
| `--bg-primary` `#f4f4f1` | Cards, inputs, the settings card |
| `--bg-secondary` `#e2e3de` | Recessed notices (the stale warning), wells |
| `--bg-tertiary` `#d0d1cc` | Tracks and the deepest recess |
| `--text-primary` / `-secondary` / `-tertiary` / `-quaternary` | `#111111` / `#4a4a46` / `#66665f` / `#9a9a93` |
| `--text-meta` | Dates, counts, revision lines (mono) |
| `--accent`, `--accent-hover`, `--text-on-accent` | Primary actions: ink fill, paper text |
| `--ink-panel` `#191919` | A dark panel, when a surface needs to invert |
| `--warm-edge`, `--signal` | The live element's edge; the status dot |
| `--radius-card` 10px, `--radius-control` 6px | Cards; buttons and inputs |
| `--duration-exit`, `--duration-enter`, `--ease-out` | Motion: 150ms press feedback, 200ms entrances, one strong ease-out |
| `--app-mesh` | The field and its grain |
| `--capture-blue*` | Capture composer border and focus ring (neutral ink; the name is historical) |
| `--amber` | Semantic "needs attention" only, outside this field |
| `--danger`, `--red` | Errors, destructive actions |
| `--glass-*` | Kept for older rules; on this field they resolve to flat surfaces |
| `--m-ink`, `--m-muted`, `--m-faint`, `--m-line`, `--m-mark` | Marketing type and hairlines |

Implementation lives in [`hypher-web/src/app/globals.css`](../hypher-web/src/app/globals.css). When adding UI, extend tokens here rather than introducing one-off colors.
