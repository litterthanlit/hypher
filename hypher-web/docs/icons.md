# Hypher icons

One set for the signed-in app, `/connect`, and OAuth pages, drawn in the language of the Hypher mark: solid blocks, the mark's small corners, its lean, its chamfer, and clean cuts between parts. Tokens and the field are in [`docs/design-tokens.md`](../../docs/design-tokens.md).

The icons are abstract but never cryptic. A person who has never seen Hypher reads search as search and settings as settings at 13px. The mark shows in one detail per icon, not in the meaning. They take the text's ink (`currentColor`) and never carry a second accent: status is still the `--signal` dot beside a word.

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
- `node tools/icons/build-icons.mjs --preview <file.html>` writes a review sheet: the set in mock app surfaces, every icon at real sizes, at 8× over the grid with the keyline ink boxes (toggle them off to see the bare drawing), on the ink panel, and the explorations.

Adding an icon: draw `icons/16/<name>.svg` to the rules below, add a row to the concept table, run `npm run icons`, use `<NameIcon size={14} />`.

## Two grids

| Grid | viewBox | Cut | Bar | Used at |
|---|---|---|---|---|
| 16 | `0 0 16 16` | 1.25 | 2 | 12–20px. Every current use: 13, 14, 15, 16, 18. |
| 24 | `0 0 24 24` | 1.75 | 3 | 22px and up. Today only the drop overlay (32px). |

`createIcon` picks the 24 drawing when `size >= 22` and one exists, otherwise it scales the 16 drawing. Icons render at many sizes, so they are not pixel-snapped. Treat them like type.

## The mark's vocabulary

The Hypher mark is two blocks, a bridge, and a right block that leans forward with a chamfered heel. Every icon is built from the same parts, scaled to the grid.

| Part | In the mark | In an icon (16 grid) | 24 grid |
|---|---|---|---|
| Block | The left and right blocks | A solid shape. No outlines, no strokes | |
| Corner | Radius 4 on an 80-tall block | 0.75 outside, 0.375 on a concave corner, 0.5 on parts under 3 wide | 1.125, 0.5, 0.75 |
| Lean | The right block's right edge, 20.4° from vertical (0.3718 across per 1 down) | An edge that leans forward: the end of a bar, the side of a block | same angle |
| Chamfer | Under the right block, 33.7° from horizontal (1.5 across per 1 down) | A cut corner: a folder tab, a page's fold, a tag's tip | same angle |
| Cut | The gap that splits the lean-split glyph | 1.25 between parts that are separate things: a lens and its handle, a tab and its folder, the faces of a cube, an arrow and its tray | 1.75 |
| Bar | The bridge | 2 thick: menu lines, plus and x arms, chevrons, arrow shafts | 3 |

Rules:

- One mark detail per icon. A folder gets a chamfered tab, a menu gets leaning bar ends, search gets a cut handle. Do not stack details; meaning comes first.
- Lines run at 0° or 90°, lean at 20.4°, or chamfer at 33.7°. 45° only where the meaning needs a true diagonal: `x`, chevrons, arrowheads, the search handle.
- Holes (the lens of search, the hub of a gear, the lines on a page, the hole in a tag) are at least 1.25 wide.
- Parts never overlap. A hole is a subpath inside its part, cut with `fill-rule="evenodd"`.
- Keep natural proportions. A page is tall, a folder is wide.
- Direction follows the loop, dump → note → writeback: forward points right, back points left.

## Keylines (16 grid)

Coordinates are ink edges (there are no strokes), on a 0.25 grid where possible. Ink stays inside 1–15 on both axes (1px padding).

| Shape | Ink box | For |
|---|---|---|
| Square | 2–14 × 2–14 | Square objects: a cube |
| Circle | centre 8,8, r 6.5 | Round objects: search, gear, person. Drawn larger than the square so they look the same size. |
| Horizontal | 1–15 × 2.25–13.75 | Wide objects: folder, tray, menu |
| Vertical | 3–13 × 1–15 | Tall objects: a page |

24 grid: everything × 1.5, ink inside 1.5–22.5.

Solid icons carry more ink than outline icons, so they read darker at the same size. Keep large solid areas to the shapes that need them (a folder's body, a page) and let bars and cuts lighten the rest.

## Source file format

The build script rejects anything outside this.

```svg
<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16" fill="currentColor" fill-rule="evenodd">
  <path d="M1 6.75A0.75 0.75 0 0 1 1.75 6H14.25A0.75 0.75 0 0 1 15 6.75V13A0.75 0.75 0 0 1 14.25 13.75H1.75A0.75 0.75 0 0 1 1 13Z"/>
</svg>
```

- Root attributes exactly as above (`24` and `0 0 24 24` on the 24 grid). No stroke attributes anywhere.
- Children: `path`, `circle`, `rect` only. No groups, transforms, ids, classes, styles, masks, or clip paths.
- Child attributes: geometry only (`d`, `cx`, `cy`, `r`, `x`, `y`, `width`, `height`, `rx`). No `fill` or `stroke` on children.
- Numbers have at most 3 decimals. `circle` and `rect` numbers sit on the 0.125 grid.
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
- There is no `strokeWidth` prop. The icons are solid.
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

Everything the browser, the phone, Chrome, and Cursor show for Hypher comes from one geometry: the lean split. It is a glyph, not the mark. The full mark stays the logo (`HypherMark`, `hypher-logo.svg`, `hypher-mark.svg`). The full mark is about 5:1 and does not hold up at 16px, so the icons draw something that does.

The lean split is the mark without its bridge: its left block and its right block, split by a gap that leans like the mark (20.4°). It is built from the mark's own lean, radius, and heights:

- Both blocks are 80 tall, the height of the mark's drawing.
- Every top width is 40, the mark's bridge height (24 to 64).
- The left block's left edge is vertical. Its right edge, the right block's left edge, and the right block's right edge all lean at 20.4°, the lean of the mark's right block. The edges are parallel, so the gap is the same from top to bottom, measured across the lean.
- Corners are the mark's outer radius, 4. No corner is concave.
- It is about 1.5:1 (120 × 80 or 127 × 80).

There are two drawings, one per optical size. They share the blocks and every measure above. They differ in the gap.

- LARGE, for outputs of 48px and up: gap 10.
- SMALL, for outputs of 32px and below: gap 16.

At 16px the glyph is 8 pixels tall, so a gap of 10 is 1.0px across. The diagonal edges anti-alias into it, and on some rows it fills in. A gap of 16 is 1.6px, and every row has a pixel of ink between the blocks. The right block moves right to make room. Nothing else changes. The geometry lives in `leanSplit` (`tools/brand/mark-geometry.mjs`), with `GLYPH_LARGE` and `GLYPH_SMALL` as its two sets of numbers.

The glyph is paper (`#F4F4F1`) on an ink (`#111111`) tile. Monochrome, no accent. The standalone glyph keeps `hypher-mark.svg`'s fill, `#171717`.

Paths are from `hypher-web/`. "Glyph" is the share of the tile that the glyph's box takes (the box is 120 units wide for LARGE, 127 for SMALL).

| File | Size | Where it shows | Drawing | Glyph |
|---|---|---|---|---|
| `public/brand/hypher-glyph.svg` | box 121 × 84, no tile | The glyph alone, where something else draws the tile. Ink at y 2 to 82, like `hypher-mark.svg` | LARGE | n/a |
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

PNGs at 48px and below are pixel-snapped. The glyph's ink is a whole number of pixels tall, and the ink box's top-left sits on whole pixels. That keeps the top, bottom, and left edges crisp. The gap is diagonal, so it cannot be snapped. SMALL's wider gap keeps it open instead. The glyph is centred on its drawn ink, within half a pixel. Rounding the height to whole pixels moves the drawn width off the fraction a little: 0.79 at 16 (8px tall), 0.74 at 32 (15px), 0.63 at 48 (20px). The gap, across the lean, is 1.6px at 16, 3.0px at 32, and 2.5px at 48. Along a row it is 7% more. At all three sizes every row of the glyph has a pixel of ink between the blocks.

Commands, from `hypher-web/`:

- `npm run app-icons` writes every output.
- `npm run app-icons:check` regenerates in memory and fails, listing the files, if any output differs. SVG is compared as text. PNG and ICO are compared by decoded pixels (same size, every channel within 2), so a new `sharp` release does not fail it. The unit tests run the same check.

Edit the geometry (`tools/brand/mark-geometry.mjs`) or the size rules (`tools/brand/build-app-icons.mjs`), then run `npm run app-icons`. Never edit the outputs.
