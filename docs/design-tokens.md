# Hypher design tokens & accent zoning

Product: [`PRODUCT.md`](./PRODUCT.md). These tokens still mention leftover canvas/digest names in CSS. Do not treat that as a reason to rebuild those surfaces.

The signed-in app, settings, and the `/connect` and OAuth consent pages sit on a **paper field** taken from [litt.design](https://www.litt.design/): near-white paper (`#fafafa`) with faint warm and cool washes and a dot grid, one ink (`#0a0a0a`), a muted grey scale, hairline borders, and Geist Sans throughout. Scoped via `body:has(.capture-root | .app-layout-simple | .settings-api-keys-page | .oauth-consent-page)`. Marketing keeps its own light tokens under `body:has(.marketing-root)`.

**Rules the field follows**

- Monochrome. The primary action is solid ink (`--accent`); secondary actions are hairline-bordered.
- One colour: `--signal` (`#9bd62e`), only as a 6px dot beside a word ("Approved", "Connected"). Never as text, never as the only sign of status.
- Labels are sentence case at 13–14px in `--text-tertiary` ("Pulse", "Goal", "Projects"). No uppercase tracking, no mono labels. Mono is for code, commands, and tree identity.
- Titles are medium weight (500) with slight negative tracking. Dates and counts use `--text-meta` at 12px/600 with tabular numbers.
- Cards: `--radius-card` (10px), `--border-default` hairline, `--glass-shadow` (`0 8px 24px -12px`). Lists prefer hairline rows over boxed cards.
- Motion: `--duration-exit` 0.15s, `--duration-enter` 0.21s, `--ease-out-soft`. Row arrows slide in on hover and focus. Everything respects `prefers-reduced-motion`.
- Contrast: primary through tertiary text and `--text-meta` pass WCAG AA on `--bg-root`. `--text-quaternary` is for placeholders and decoration only.

| Token / role | Use |
|--------------|-----|
| `--accent`, `--accent-hover`, `--text-on-accent` | Primary actions (ink fill, white text) |
| `--accent-subtle`, `--accent-muted` | Selected and pressed washes |
| `--signal` | Status dot for approved or connected, always next to its word |
| `--text-primary` / `-secondary` / `-tertiary` / `-quaternary` | Ink scale: content, body, labels, decoration |
| `--text-meta` | Dates, counts, revision lines |
| `--capture-blue*` | Capture composer border, focus ring, and glow (neutral ink on the paper field; the name is historical) |
| `--amber` | Inbox and "may be stale" hints: **semantic "needs attention" only** |
| `--danger`, `--red` | Errors, destructive actions |
| `--bg-*`, `--border-*` | Default chrome; prefer these over raw hex |
| `--glass-fill`, `--glass-fill-strong`, `--glass-stroke`, `--glass-inset`, `--glass-shadow`, `--glass-blur` | Panels on the field (sidebar, workspace well, settings) |
| `--radius-card`, `--duration-exit`, `--duration-enter`, `--ease-out-soft` | Card radius and motion |
| `--app-mesh` | The paper field: washes and dot grid behind the signed-in shell |
| `--m-ink`, `--m-muted`, `--m-faint`, `--m-line`, `--m-mark` | Marketing type and hairlines |

Implementation lives in [`hypher-web/src/app/globals.css`](../hypher-web/src/app/globals.css). When adding UI, extend tokens here rather than introducing one-off colors.
