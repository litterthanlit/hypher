# Hypher design tokens & accent zoning

Product: [`PRODUCT.md`](./PRODUCT.md). These tokens still mention leftover canvas/digest names in CSS. Do not treat that as a reason to rebuild those surfaces.

The signed-in app, settings, and the `/connect` and OAuth consent pages sit on a **cool gray field**: flat `#EAEBE6` with a faint film grain, one ink (`#111111`), lighter cards (`#F4F4F1`) on hairlines, Geist Sans for reading, and Geist Mono for labels, indices, and identifiers. Scoped via `body:has(.capture-root | .app-layout-simple | .settings-api-keys-page | .oauth-consent-page)`. Marketing keeps its own light tokens under `body:has(.marketing-root)`.

**Rules the field follows**

- **Flat.** The field is the surface. The sidebar and main panel have no fill, blur, or shadow; hairlines divide. Cards are one step lighter than the field, never shadowed.
- **Two typefaces, two jobs.** Sans for everything people read: headlines (large, weight 400, tracking about -0.035em), body, names. Mono for what the system labels: 11px uppercase eyebrows and section heads with 0.08em tracking, indices (`01`, `02`, `03`), dates and counts, repository, branch, and commit.
- **Identifiers keep their case.** Repository names and agent IDs are case-sensitive, so they never get `text-transform`, even inside an uppercase mono label.
- **Monochrome, one warm moment.** The primary action is ink. `--warm-edge` (`#FDE1A1` → `#FD7F27` → dark) marks the live element only: the open project in the sidebar and the note's next action. `--signal` (`#FD7F27`) is the status dot beside a word ("Approved", "Connected"): filled means live, hollow means not. Status is never shown by colour alone.
- **Numbered loop.** Pulse numbers its three columns in the loop's order: 01 Latest (dump), 02 The brief (the note), 03 Wrote back (writeback). Home numbers projects.
- **Hierarchy through size and space, not weight.** Big quiet titles, generous vertical rhythm, 6px controls, 10px cards, 12px on the settings card.
- **Motion:** `--duration-exit` 0.15s, `--duration-enter` 0.21s, `--ease-out-soft`. Row arrows slide in on hover and focus. Everything respects `prefers-reduced-motion`.
- **Contrast:** primary (15.8:1), secondary (7.4:1), and tertiary (4.8:1) text pass WCAG AA on `--bg-root` and do better on `--bg-primary`. On the recessed `--bg-tertiary`, use secondary text or darker. `--text-quaternary` is for placeholders and decoration only.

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
| `--duration-exit`, `--duration-enter`, `--ease-out-soft` | Motion |
| `--app-mesh` | The field and its grain |
| `--capture-blue*` | Capture composer border and focus ring (neutral ink; the name is historical) |
| `--amber` | Semantic "needs attention" only, outside this field |
| `--danger`, `--red` | Errors, destructive actions |
| `--glass-*` | Kept for older rules; on this field they resolve to flat surfaces |
| `--m-ink`, `--m-muted`, `--m-faint`, `--m-line`, `--m-mark` | Marketing type and hairlines |

Implementation lives in [`hypher-web/src/app/globals.css`](../hypher-web/src/app/globals.css). When adding UI, extend tokens here rather than introducing one-off colors.
