import { describe, expect, it } from "vitest";
import { HYPHER_MARK_PATH, HYPHER_MARK_VIEWBOX } from "../hypherMarkPath";
import {
  convexHull,
  fillSignedDistance,
  markOutline,
  MARK_ASPECT,
  outlineBounds,
  placeOutline,
  signedDistance,
} from "./hypherMarkShape";

const raw = markOutline();

describe("markOutline", () => {
  it("takes the canonical path's own points, inside its viewBox", () => {
    const [, , w, h] = HYPHER_MARK_VIEWBOX.split(/\s+/).map(Number);
    const b = outlineBounds(raw);
    expect(b.x0).toBeGreaterThanOrEqual(0);
    expect(b.y0).toBeGreaterThanOrEqual(0);
    expect(b.x1).toBeLessThanOrEqual(w);
    expect(b.y1).toBeLessThanOrEqual(h);
    expect(raw.length).toBeGreaterThan(20);
  });

  it("refuses commands the mark does not use", () => {
    expect(() => markOutline("M0 0C1 1 2 2 3 3Z")).toThrow(/unsupported/);
    expect(() => markOutline("M0 0L1")).toThrow(/bad arguments/);
    expect(() => markOutline("M0 0Z")).toThrow(/not enough points/);
  });

  it("is as wide as the viewBox says relative to its height", () => {
    expect(MARK_ASPECT).toBeCloseTo(84 / 397, 6);
    expect(HYPHER_MARK_PATH.startsWith("M0 6A4 4")).toBe(true);
  });
});

describe("signed distance", () => {
  // The mark placed 397 wide at (200, 100): one unit of the path is one px.
  const placed = placeOutline(raw, { x: 200, y: 100 }, 395.03);
  const at = (vx: number, vy: number) => {
    // viewBox point to placed px
    const b = outlineBounds(raw);
    const k = 395.03 / (b.x1 - b.x0);
    const cx = (b.x0 + b.x1) / 2;
    const cy = (b.y0 + b.y1) / 2;
    return signedDistance(placed, 200 + (vx - cx) * k, 100 + (vy - cy) * k);
  };

  it("is negative inside the left block, the bridge and the right block", () => {
    expect(at(60, 42)).toBeLessThan(-10);
    expect(at(185, 44)).toBeLessThan(-5);
    expect(at(320, 42)).toBeLessThan(-10);
  });

  it("is positive in the notches above and below the bridge, and far outside", () => {
    expect(at(185, 10)).toBeGreaterThan(5);
    expect(at(185, 74)).toBeGreaterThan(3);
    expect(at(-80, 42)).toBeGreaterThan(70);
    expect(at(185, 200)).toBeGreaterThan(100);
  });

  it("is about zero on an edge", () => {
    expect(Math.abs(at(0, 42))).toBeLessThan(1);
    expect(Math.abs(at(122, 12))).toBeLessThan(1);
  });

  it("fills a grid cell by cell from cell centres", () => {
    const out = new Float32Array(6);
    fillSignedDistance(out, placed, { x0: 100, y0: 60, cols: 3, rows: 2, cell: 10 });
    expect(out[0]).toBeCloseTo(signedDistance(placed, 105, 65), 5);
    expect(out[5]).toBeCloseTo(signedDistance(placed, 125, 75), 5);
  });
});

describe("placeOutline", () => {
  it("scales to the width and centres the mark's box", () => {
    const placed = placeOutline(raw, { x: 500, y: 300 }, 200);
    const b = outlineBounds(placed);
    expect(b.x1 - b.x0).toBeCloseTo(200, 6);
    expect((b.x0 + b.x1) / 2).toBeCloseTo(500, 6);
    expect((b.y0 + b.y1) / 2).toBeCloseTo(300, 6);
  });
});

describe("convexHull", () => {
  it("holds every point, with the notches inside it", () => {
    const hull = convexHull(raw);
    expect(hull.length).toBeLessThan(raw.length);
    // The top notch of the mark is outside the mark and inside its hull.
    expect(signedDistance(raw, 185, 10)).toBeGreaterThan(0);
    expect(signedDistance(hull, 185, 10)).toBeLessThan(0);
    for (const p of raw) expect(signedDistance(hull, p.x, p.y)).toBeLessThan(0.001);
  });

  it("is the triangle's own corners for a triangle", () => {
    const hull = convexHull([
      { x: 0, y: 0 },
      { x: 4, y: 0 },
      { x: 2, y: 3 },
      { x: 2, y: 1 },
    ]);
    expect(hull).toHaveLength(3);
  });
});
