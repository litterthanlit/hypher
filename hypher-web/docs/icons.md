# Hypher icons

One hand-drawn set for the signed-in app, `/connect`, and OAuth pages. It replaces the copied Heroicons and one-off drawings that were inlined across components. Tokens and the field are in [`docs/design-tokens.md`](../../docs/design-tokens.md).

Icons are utilitarian. They sit beside Inter at 13–15px, take the text's ink (`currentColor`), and recede. They never carry a second accent: status is still the `--signal` dot beside a word.

## Where things live

| Path | What |
|---|---|
| `icons/16/<name>.svg` | Source drawings on the 16 grid. Every icon has one. |
| `icons/24/<name>.svg` | Source drawings on the 24 grid. Only icons shown at 22px or larger. |
| `icons/explorations/16/<name>.svg` | Drafts for Hypher concepts not in the UI yet. Checked by the same rules, shown in the preview, never compiled into the app. |
| `tools/icons/build-icons.mjs` | Validates every source and writes the generated module. |
| `src/components/icons/generated.tsx` | Generated. Do not edit. |
| `src/components/icons/createIcon.tsx` | The component every icon is made from: size, grid choice, accessibility. |
| `src/components/KindIcon.tsx` | Maps an object kind (project, note, artifact) to its icon. |
| `src/app/selectChevron.test.ts` | Keeps the CSS select chevrons on the same path as `chevron-down`. |

Commands, from `hypher-web/`:

- `npm run icons` validates and regenerates `generated.tsx`.
- `npm run icons:check` validates and fails if `generated.tsx` is stale. The unit tests run the same check.
- `node tools/icons/build-icons.mjs --preview <file.html>` writes a review sheet: every icon at real sizes, in a button beside text, on the ink panel, and at 8× over the grid and keylines.

Adding an icon: draw `icons/16/<name>.svg` to the rules below, add a row to the concept table, run `npm run icons`, use `<NameIcon size={14} />`.

## Two grids

| Grid | viewBox | Stroke | Used at |
|---|---|---|---|
| 16 | `0 0 16 16` | 1.25 | 12–20px. Every current use: 13, 14, 15, 16, 18. |
| 24 | `0 0 24 24` | 1.5 | 22px and up. Today only the drop overlay (32px). |

1.25 at 16 matches the stem of Inter 500 at 13px, the control size, when the icon renders at 14px. 1px reads thin beside text. 1.5 reads heavy.

`createIcon` picks the 24 drawing when `size >= 22` and one exists, otherwise it scales the 16 drawing. Icons render at many sizes, so they are not pixel-snapped. Treat them like type.

## Keylines (16 grid)

Coordinates are on path centerlines, on a 0.25 grid. Ink stays inside 1–15 on both axes (1px padding), so no centerline sits nearer an edge than 1.625.

| Shape | Centerline box | For |
|---|---|---|
| Square | 2.5–13.5 × 2.5–13.5 | Square objects: a cube, a key |
| Circle | centre 8,8, r 6 | Round objects: search lens, gear, person head + shoulders together. Drawn larger than the square so they look the same size. |
| Horizontal | 1.75–14.25 × 3.5–12.5 | Wide objects: folder, tray |
| Vertical | 3.5–12.5 × 1.75–14.25 | Tall objects: a page |

24 grid: Square 3.5–20.5, Circle r 9 at 12,12, Horizontal 2.5–21.5 × 5.5–18.5, Vertical 5.5–18.5 × 2.5–21.5. Ink stays inside 1.5–22.5.

Keep natural proportions. A page is tall, a folder is wide. Forcing everything square makes the set look like toys.

## Strokes and shapes

- One stroke width per grid. `stroke-linecap="round"`, `stroke-linejoin="round"`, `fill="none"`.
- Lines run at 0°, 90°, or 45°. Another angle only when the concept needs it.
- Corner radius on the centerline: 1.5 for containers (folder, page, tray), 0.75 for small parts under 4px. On the 24 grid: 2.25 and 1.
- Close open forms where you can. Closed shapes stay legible at 13px.
- Extend a line to the keyline rather than stopping it just short. A tendency, not a rule.
- Arrowheads are 45° arms. Chevrons are the same arms without a shaft.
- Direction follows the loop, dump → note → writeback: forward points right, back points left.
- The Hypher mark's lean (about 20° from vertical, falling to the right) belongs to Hypher's own concepts only, such as handoff. Generic UI icons stay at 0/45/90.

## Gaps, cuts, and dots

- Minimum gap between two inks is one stroke: 1.25 on the 16 grid, so centerlines at least 2.5 apart. 1.5 on the 24 grid, centerlines at least 3 apart. Closer than that and the shapes merge at 13px.
- A cut (a slash through an icon, the space around a badge) is flat and keeps the same gap. No shadows.
- Dots are filled circles, `fill="currentColor" stroke="none"`. Terminal and "more" dots r 0.875; a standalone dot (the hole in a tag) r 1. On the 24 grid: 1.125 and 1.25.
- Badges (plus, minus, x, check on another icon) sit in the bottom-right 6×6 (x 9–15, y 9–15) with a one-stroke cut around them.

## Source file format

The build script rejects anything outside this.

```svg
<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round">
  <circle cx="7" cy="7" r="5"/>
  <path d="M10.75 10.75 14 14"/>
</svg>
```

- Root attributes exactly as above (`24`, `0 0 24 24`, `1.5` on the 24 grid).
- Children: `path`, `circle`, `rect`, `line`, `polyline` only. No groups, transforms, ids, classes, styles, masks, or clip paths.
- Child attributes: geometry only (`d`, `cx`, `cy`, `r`, `x`, `y`, `width`, `height`, `rx`, `x1`, `y1`, `x2`, `y2`, `points`), plus `fill="currentColor" stroke="none"` together for a dot.
- `circle`, `rect`, and `line` numbers sit on the 0.25 grid, except a dot's `r`, which may sit on the 0.125 grid (0.875, 1.125). Path and polyline numbers have at most 3 decimals.
- Every coordinate point stays inside the padding (1–15, or 1.5–22.5). Arcs are checked at their endpoints, so keep an arc's bulge inside by eye.
- File names are kebab-case and name the picture (`gear`, `folder`). The concept table maps product words to pictures. The export is the PascalCase name plus `Icon` (`gear` → `GearIcon`).

## Using an icon

```tsx
import { SearchIcon } from "@/components/icons";

<SearchIcon size={14} />                 // decorative: aria-hidden
<SearchIcon size={16} label="Search" />  // meaningful on its own: role="img", aria-label
```

- Pass `size` as the size it renders at. It picks the grid. CSS may still set width and height.
- An icon inside a button that has visible text, or an `aria-label`, is decorative. Leave `label` off.
- An icon-only control needs an accessible name on the control (`aria-label`), not on the icon.
- There is no `strokeWidth` prop. One stroke per grid is the point.
- Hit area is the control's job. Icon-only buttons keep at least 24×24 (WCAG 2.2 target size) even when the icon is 14.

## Concept table

| Concept in Hypher | Icon | Where |
|---|---|---|
| Search | `search` | Toolbar, search dialog, Home |
| Settings | `gear` | Sidebar, Home |
| Beta admin (people) | `person` | Sidebar |
| Project | `folder` | Sidebar, search results |
| Note object | `page` | Search results |
| Artifact | `cube` | Search results |
| Tag | `tag` | Search results |
| New project | `plus` | Sidebar |
| Close | `x` | Dialogs, mobile sidebar |
| Open sidebar | `menu` | Mobile header |
| Back to dump | `chevron-left` | Workspace header |
| Select menu | `chevron-down` | Native selects, as a CSS data URI with the same path |
| Send the dump | `arrow-right` | Home composer |
| Drop files | `upload` | Drop overlay (24 grid) |

Explorations (not in the UI): `dump`, `brief`, `writeback`, `handoff`, `decision`, `evidence`, `branch`, `agent`. They move to `icons/16/` only when a surface that `docs/PRODUCT.md` allows needs them.

## Review

Look at the preview sheet at 100% on a normal screen and on a phone, away from the 8× view. Check each icon beside its label at 13px. Most fixes are 0.25px.

## App icons

Everything the browser, the phone, Chrome, and Cursor show for Hypher comes from one geometry: the step. It is a glyph, not the mark. The full mark stays the logo (`HypherMark`, `hypher-logo.svg`, `hypher-mark.svg`). The full mark is about 5:1 and does not hold up at 16px, so the icons draw something that does.

The step has two parts, both built from the mark's own lines, radii, and heights:

- A band. A top slab on the left steps down along the mark's chamfer slope (33.7° below horizontal) into a lower slab on the right. It is the mark's bridge and its chamfered corner, stepped.
- A block, lifted above the lower slab's ledge. Its right edge leans like the mark's right block (20.4°). Its bottom-right corner sits flush over the band's right edge. It is the mark's right block, lifted off.

Every measure is 40, the mark's bridge height (24 to 64): each slab's height, the band's thickness across the slope, and the top edge's width. The glyph is two of them tall, 80, the same height as the mark's drawing. It is about 1.8:1 (142 × 80 or 146 × 80). Corners are the mark's: 4 outside, 2 on the two concave corners. The block is the same distance from the ramp (across it) and from the ledge (straight down).

There are two drawings, one per optical size. They share the band's left half and every measure above. They differ in the gap and the block.

- LARGE, for outputs of 48px and up: gap 8. The block is 28 wide at the top and 32 high.
- SMALL, for outputs of 32px and below: gap 14. The block is 32 wide at the top and 26 high.

At 16px a gap of 8 is under a pixel (0.7px), so it would not show. A gap of 14 is a pixel or more. The wider gap takes height from the block, so SMALL widens the block's top to keep it a block. The geometry lives in `stepGlyph` (`tools/brand/mark-geometry.mjs`), with `GLYPH_LARGE` and `GLYPH_SMALL` as its two sets of numbers.

The glyph is paper (`#F4F4F1`) on an ink (`#111111`) tile. Monochrome, no accent. The standalone glyph keeps `hypher-mark.svg`'s fill, `#171717`.

Paths are from `hypher-web/`. "Glyph" is the share of the tile that the glyph's box takes (the box is 142 units wide for LARGE, 146 for SMALL).

| File | Size | Where it shows | Drawing | Glyph |
|---|---|---|---|---|
| `public/brand/hypher-glyph.svg` | box 143 × 84, no tile | The glyph alone, where something else draws the tile. Ink at y 2 to 82, like `hypher-mark.svg` | LARGE | n/a |
| `public/brand/hypher-app-icon.svg` | 1024, full bleed | Master for stores and handoff. Platforms mask it | LARGE | 0.62 |
| `src/app/icon.svg` | viewBox 32, radius 0.2 | Browser tabs that take SVG | SMALL | 0.76 |
| `src/app/favicon.ico` | 16, 32, 48 (PNG inside) | Tabs, bookmarks, the fallback | SMALL at 16 and 32, LARGE at 48 | 0.76 at 16 and 32, 0.62 at 48 |
| `src/app/apple-icon.png` | 180, full bleed, opaque | iOS home screen. iOS rounds the corners | LARGE | 0.62 |
| `public/brand/app-icon-192.png`, `app-icon-512.png` | 192, 512, radius 0.225, transparent corners | Web app manifest: install prompts, Android home screen | LARGE | 0.62 |
| `public/brand/app-icon-maskable-512.png` | 512, full bleed | Android adaptive icons. Inside the safe zone | LARGE | 0.56 |
| `../extensions/chrome/icons/16.png`, `32.png`, `48.png` | 16, 32, 48 | Chrome toolbar and extensions page | SMALL, SMALL, LARGE | 0.76, 0.76, 0.62 |
| `../extensions/chrome/icons/128.png` | 128: a 96 tile, 16px transparent margin | Chrome Web Store and install dialog | LARGE | 0.62 of the tile |
| `../extensions/cursor/assets/logo.svg` | viewBox 128, radius 28 | Cursor plugin listing | LARGE | 0.62 |

Tile radius is 0.2 of the tile up to 32px and 0.225 from 48px. The drawing follows the tile's size, not the file's: the 128 icon is a 96 tile, so it takes LARGE. `src/app/manifest.ts` is written by hand and points at the three PNGs in `public/brand/`. Next serves `icon.svg`, `favicon.ico`, `apple-icon.png`, and `manifest.ts` from `src/app/` on its own, so the layout names no icons.

PNGs at 48px and below are pixel-snapped. Each slab is a whole number of pixels tall, so the glyph is two whole slabs and the ledge between them lands on a pixel edge. The top-left sits on whole pixels too. That keeps the outer edges, the top slab's underside, and the gap crisp. The glyph is centred on its drawn ink, within half a pixel. Rounding the slab to whole pixels moves the drawn width off the fraction a little: 0.68 at 16 (slabs of 3px), 0.80 at 32 (7px), 0.59 at 48 (8px). The gap is 1.05px at 16, 2.45px at 32, and 1.6px at 48. At 16 and 32 it is a row of ink between two rows of paper.

Commands, from `hypher-web/`:

- `npm run app-icons` writes every output.
- `npm run app-icons:check` regenerates in memory and fails, listing the files, if any output differs. SVG is compared as text. PNG and ICO are compared by decoded pixels (same size, every channel within 2), so a new `sharp` release does not fail it. The unit tests run the same check.

Edit the geometry (`tools/brand/mark-geometry.mjs`) or the size rules (`tools/brand/build-app-icons.mjs`), then run `npm run app-icons`. Never edit the outputs.
