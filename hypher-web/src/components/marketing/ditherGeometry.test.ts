import { describe, expect, it } from "vitest";
import {
  clamp,
  distToRect,
  growRect,
  markScale,
  MARK_ASPECT,
  parseCssColor,
  placeBurst,
  rectsOverlap,
  voidWidth,
  type Rect,
} from "./ditherGeometry";

// Child boxes of the hero copy as measured on the live page at 1440 wide.
const DESKTOP_GUARDS: Rect[] = [
  { x0: 68, y0: 72, x1: 323, y1: 104 }, // pill
  { x0: 68, y0: 126, x1: 944, y1: 211 }, // headline line 1
  { x0: 68, y0: 211, x1: 912, y1: 287 }, // headline line 2
  { x0: 68, y0: 310, x1: 474, y1: 366 }, // lede
  { x0: 68, y0: 393, x1: 339, y1: 437 }, // actions
  { x0: 68, y0: 453, x1: 447, y1: 493 }, // hint
];

describe("sizes", () => {
  it("scales marks with the width, within bounds", () => {
    expect(markScale(1440)).toBe(1);
    expect(markScale(390)).toBeCloseTo(0.78);
    expect(markScale(5000)).toBeCloseTo(1.3);
  });

  it("makes the void 31% of the width on the poster and 62% when stacked", () => {
    expect(voidWidth(1440, true)).toBeCloseTo(446.4);
    expect(voidWidth(390, false)).toBeCloseTo(241.8);
    expect(voidWidth(820, false)).toBe(380); // a tablet doesn't get a 500 px void
  });

  it("clamps", () => {
    expect(clamp(5, 0, 3)).toBe(3);
    expect(clamp(-1, 0, 3)).toBe(0);
  });
});

describe("rect helpers", () => {
  const r: Rect = { x0: 10, y0: 10, x1: 20, y1: 20 };

  it("measures distance to a rectangle", () => {
    expect(distToRect(15, 15, r)).toBe(0);
    expect(distToRect(25, 15, r)).toBe(5);
    expect(distToRect(23, 24, r)).toBe(5);
  });

  it("grows and overlaps", () => {
    expect(rectsOverlap(r, { x0: 19, y0: 19, x1: 30, y1: 30 })).toBe(true);
    expect(rectsOverlap(r, { x0: 20, y0: 0, x1: 30, y1: 30 })).toBe(false);
    expect(growRect(r, 2)).toEqual({ x0: 8, y0: 8, x1: 22, y1: 22 });
  });
});

describe("placeBurst", () => {
  it("centres the void near (0.62W, 0.62H) on the poster when the copy is out of the way", () => {
    const guards: Rect[] = [{ x0: 68, y0: 72, x1: 500, y1: 300 }];
    const b = placeBurst({ width: 1440, height: 835, guards, poster: true });
    expect(b.cx).toBeCloseTo(0.62 * 1440);
    expect(b.cy).toBeCloseTo(0.62 * 835);
    expect(b.voidW).toBeCloseTo(0.31 * 1440);
    expect(b.voidH).toBeCloseTo(b.voidW * MARK_ASPECT);
    expect(b.unit).toBe(b.voidW);
  });

  it("slides the void clear of the copy rather than overlapping it", () => {
    // a tall copy block reaching into where the void would sit
    const guards: Rect[] = [{ x0: 68, y0: 72, x1: 900, y1: 560 }];
    const b = placeBurst({ width: 1440, height: 900, guards, poster: true });
    const voidBox: Rect = { x0: b.cx - b.voidW / 2, y0: b.cy - b.voidH / 2, x1: b.cx + b.voidW / 2, y1: b.cy + b.voidH / 2 };
    expect(rectsOverlap(voidBox, guards[0])).toBe(false);
    expect(voidBox.x1).toBeLessThanOrEqual(1440);
    expect(voidBox.y1).toBeLessThanOrEqual(900);
  });

  it("keeps the real desktop layout where it is", () => {
    const b = placeBurst({ width: 1440, height: 835, guards: DESKTOP_GUARDS, poster: true });
    const voidBox = growRect({ x0: b.cx - b.voidW / 2, y0: b.cy - b.voidH / 2, x1: b.cx + b.voidW / 2, y1: b.cy + b.voidH / 2 }, 20);
    for (const g of DESKTOP_GUARDS) expect(rectsOverlap(voidBox, g)).toBe(false);
  });

  it("stacks the burst in the block under the copy on a phone", () => {
    const guards: Rect[] = [
      { x0: 16, y0: 40, x1: 271, y1: 72 },
      { x0: 16, y0: 94, x1: 374, y1: 435 },
    ];
    const b = placeBurst({ width: 390, height: 855, guards, poster: false });
    expect(b.cx).toBeCloseTo(0.62 * 390);
    expect(b.cy - b.voidH / 2).toBeGreaterThan(435);
    expect(b.cy + b.voidH / 2).toBeLessThan(855);
    expect(b.unit).toBeLessThan(b.voidW);
  });
});

describe("parseCssColor", () => {
  it("reads hex and rgb() and premultiplies by alpha", () => {
    expect(parseCssColor("#000000", 0.9)).toEqual([0, 0, 0, 0.9]);
    expect(parseCssColor(" #ffffff ", 0.5)).toEqual([0.5, 0.5, 0.5, 0.5]);
    expect(parseCssColor("#fff", 1)).toEqual([1, 1, 1, 1]);
    expect(parseCssColor("rgb(255, 0, 0)", 1)).toEqual([1, 0, 0, 1]);
    expect(parseCssColor("rgba(0, 51, 0, 0.4)", 1)[1]).toBeCloseTo(0.2);
  });

  it("falls back to near-black for anything else", () => {
    const [r, g, b, a] = parseCssColor("", 1);
    expect(r).toBeCloseTo(0.067);
    expect(g).toBeCloseTo(0.067);
    expect(b).toBeCloseTo(0.067);
    expect(a).toBe(1);
    expect(parseCssColor("var(--nope)", 0.9)[3]).toBe(0.9);
  });
});
