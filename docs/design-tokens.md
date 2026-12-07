# Hypher design tokens & accent zoning

Product: [`PRODUCT.md`](./PRODUCT.md). Implementation & token values live in [`hypher-web/src/app/globals.css`](../hypher-web/src/app/globals.css) and [`hypher-web/STYLING.md`](../hypher-web/STYLING.md). Legacy canvas/digest selectors in CSS are not a reason to rebuild those surfaces.

## Craft rules (app field)

- **Cool gray field, flat surface:** `#EAEBE6` field with faint grain, `#111111` ink, `#F4F4F1` cards on hairlines. No fill, blur, or drop shadow on sidebar/main panel or cards.
- **Two typefaces, two jobs, two weights:** Inter (optical size, `preload: false` so marketing skips it) for reading; Geist Mono for system labels (eyebrows, indices, dates, counts, repo/branch/commit). Reading text weight 400; titles/controls weight 500; page titles ≤ 28px.
- **One type table:** Set text roles only in the "Type system" block at the end of `globals.css` — add selectors to an existing role instead of ad-hoc `font-size` rules.
- **Identifiers keep their case:** Repo names and agent IDs never get `text-transform`.
- **Monochrome + one warm moment:** Primary action is ink. `--warm-edge` marks the single live element (open project in sidebar, note's next action). `--signal` is the status dot beside a word (filled = live, hollow = not; never color alone).
- **Numbered loop:** Pulse columns follow loop order (`01 Latest`, `02 The brief`, `03 Wrote back`); Home numbers projects. Radii: 6px controls, 10px cards, 12px settings card.
- **Motion restraint:** Motion only where it answers the user (button press `scale(0.97)` over 150ms `--ease-out`; UI motion ≤ 300ms; `prefers-reduced-motion: reduce` enforced by `npm run lint:rules`). Repeated navigation (project rows, nav links, focus) changes instantly. Hover rules live under `@media (hover: hover) and (pointer: fine)`.
- **Contrast:** Primary/secondary/tertiary text pass WCAG AA on `--bg-root`; on recessed `--bg-tertiary`, use secondary text or darker; `--text-quaternary` is for placeholders/decoration only.
