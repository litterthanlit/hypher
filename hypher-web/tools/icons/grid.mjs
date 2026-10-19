/**
 * Shared by the icon build script (build-icons.mjs) and the preview sheet
 * (preview.mjs): grid rules, keylines, and naming. Pure data and two tiny
 * helpers, so both can import it without importing each other.
 */

/**
 * @typedef {readonly [tag: string, attrs: Record<string, string | number>]} IconNode
 * @typedef {{ name: string, 16: readonly IconNode[], 24?: readonly IconNode[] }} Icon
 * @typedef {{ name: string, 16: readonly IconNode[] }} Exploration
 * @typedef {{ icons: Icon[], explorations: Exploration[], errors: string[] }} IconSources
 * @typedef {{ errors: string[], nodes: IconNode[] }} ValidationResult
 */

/** Same value as LARGE_GRID_MIN in src/components/icons/createIcon.tsx; a unit test keeps them equal. */
export const LARGE_GRID_MIN = 22;

/**
 * Grid rules from docs/icons.md. `cut` and `bar` are the grid's gap between parts
 * and its bar thickness (drawing guidance, shown in the preview; the validator
 * checks the padding, `inkMin`–`inkMax`).
 */
export const GRIDS = {
  16: { size: 16, viewBox: "0 0 16 16", cut: 1.25, bar: 2, inkMin: 1, inkMax: 15 },
  24: { size: 24, viewBox: "0 0 24 24", cut: 1.75, bar: 3, inkMin: 1.5, inkMax: 22.5 },
};

/**
 * Keyline boxes from docs/icons.md. They are ink edges (the set has no strokes).
 * [x, y, width, height] except the circle, which is [cx, cy, r]. The 24 grid is the 16 grid times 1.5.
 */
export const KEYLINES = {
  16: {
    padding: [1, 1, 14, 14],
    square: [2, 2, 12, 12],
    circle: [8, 8, 6.5],
    horizontal: [1, 2.25, 14, 11.5],
    vertical: [3, 1, 10, 14],
  },
  24: {
    padding: [1.5, 1.5, 21, 21],
    square: [3, 3, 18, 18],
    circle: [12, 12, 9.75],
    horizontal: [1.5, 3.375, 21, 17.25],
    vertical: [4.5, 1.5, 15, 21],
  },
};

// ─── Names ──────────────────────────────────────────────────────────────

/** `chevron-left` → `ChevronLeftIcon`. */
export function exportName(name) {
  return `${name.split("-").map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join("")}Icon`;
}

/** Sort comparator by `name`, by code unit, so output never depends on locale. */
export function byName(a, b) {
  return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
}
