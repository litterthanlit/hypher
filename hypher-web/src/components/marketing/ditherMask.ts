// The chips' stepped dissolve. A chip breaks up (on a save) and re-forms (on a resume) through a
// mask that is a 4x4 Bayer pattern with more and more of its cells taken away: five steps from whole
// to gone, each a subset of the one before, so the chip erodes and never flickers. CSS runs the
// steps on the DOM chip (`mask-image` keyframes in globals.css) with one tiny SVG per step, built
// here as data URIs. The text stays real DOM text the whole time.

import { BAYER_4 } from "./ditherMarks";

/** Cells (of 16) still visible at each step: step 0 is the whole chip, the last is nothing. */
export const DISSOLVE_VISIBLE: readonly number[] = [16, 13, 10, 7, 3, 0];

/** Steps after the whole chip: the keyframes the CSS animates through. */
export const DISSOLVE_STEPS = DISSOLVE_VISIBLE.length - 1;

/** One step's mask as SVG: a 4x4 tile in which the cells with the lowest Bayer ranks stay opaque. */
export function dissolveMaskSvg(step: number): string {
  const visible = DISSOLVE_VISIBLE[Math.min(Math.max(step, 0), DISSOLVE_STEPS)];
  let d = "";
  for (let y = 0; y < 4; y++) {
    for (let x = 0; x < 4; x++) if (BAYER_4[y * 4 + x] < visible) d += `M${x} ${y}h1v1h-1z`;
  }
  return `<svg xmlns='http://www.w3.org/2000/svg' width='4' height='4' viewBox='0 0 4 4' shape-rendering='crispEdges'>${d ? `<path d='${d}'/>` : ""}</svg>`;
}

/** The same as a CSS `url()` value. */
export function dissolveMaskUrl(step: number): string {
  return `url("data:image/svg+xml,${encodeURIComponent(dissolveMaskSvg(step))}")`;
}

/** `--dm-1` ... `--dm-5`: set on the stage, read by the chips' keyframes. */
export const DISSOLVE_VARS: Record<string, string> = Object.fromEntries(
  Array.from({ length: DISSOLVE_STEPS }, (_, i) => [`--dm-${i + 1}`, dissolveMaskUrl(i + 1)]),
);
