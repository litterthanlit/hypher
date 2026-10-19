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

/** Grid rules from docs/icons.md. `stroke` is both the number and its text form. */
export const GRIDS = {
  16: { size: 16, viewBox: "0 0 16 16", stroke: 1.25, strokeText: "1.25", inkMin: 1, inkMax: 15 },
  24: { size: 24, viewBox: "0 0 24 24", stroke: 1.5, strokeText: "1.5", inkMin: 1.5, inkMax: 22.5 },
};

/** Keyline boxes (centerline coordinates) from docs/icons.md. [x, y, width, height] except the circle. */
export const KEYLINES = {
  16: {
    padding: [1, 1, 14, 14],
    square: [2.5, 2.5, 11, 11],
    circle: [8, 8, 6],
    horizontal: [1.75, 3.5, 12.5, 9],
    vertical: [3.5, 1.75, 9, 12.5],
  },
  24: {
    padding: [1.5, 1.5, 21, 21],
    square: [3.5, 3.5, 17, 17],
    circle: [12, 12, 9],
    horizontal: [2.5, 5.5, 19, 13],
    vertical: [5.5, 2.5, 13, 19],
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
