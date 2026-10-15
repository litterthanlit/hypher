import { describe, expect, it } from "vitest";
import {
  BAYER_8,
  bayerThreshold,
  createBitmap,
  inkCoverage,
  orderedDither,
  paintCorner,
  paintEcho,
  paintEdge,
  paintHalo,
  paintMarks,
  paintSphere,
  hash2,
  type Bitmap,
} from "./ditherPaint";

const same = (a: Bitmap, b: Bitmap): boolean => a.width === b.width && a.height === b.height && a.data.every((v, i) => v === b.data[i]);
const only01 = (bm: Bitmap): boolean => bm.data.every((v) => v === 0 || v === 1);

describe("ordered dither", () => {
  it("has every Bayer rank 0..63 exactly once", () => {
    expect([...BAYER_8].sort((a, b) => a - b)).toEqual(Array.from({ length: 64 }, (_, i) => i));
  });

  it("gives thresholds strictly inside (0, 1)", () => {
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) {
        const t = bayerThreshold(x, y);
        expect(t).toBeGreaterThan(0);
        expect(t).toBeLessThan(1);
      }
    }
  });

  it("turns a flat field into that much ink, and nothing at the extremes", () => {
    for (const level of [0.25, 0.5, 0.75]) {
      const bm = createBitmap(64, 64);
      orderedDither(bm, () => level);
      expect(inkCoverage(bm)).toBeCloseTo(level, 1);
    }
    const none = createBitmap(16, 16);
    orderedDither(none, () => 0);
    expect(inkCoverage(none)).toBe(0);
    const all = createBitmap(16, 16);
    orderedDither(all, () => 1);
    expect(inkCoverage(all)).toBe(1);
  });
});

describe("hash2", () => {
  it("is deterministic, in [0, 1), and depends on the seed", () => {
    expect(hash2(3, 4, 5)).toBe(hash2(3, 4, 5));
    expect(hash2(3, 4, 5)).not.toBe(hash2(3, 4, 6));
    for (let i = 0; i < 200; i++) {
      const v = hash2(i, i * 7, 1);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });
});

describe("paintMarks", () => {
  it("paints nothing where there is no density", () => {
    const bm = createBitmap(160, 90);
    paintMarks(bm, () => 0, { seed: 1 });
    expect(inkCoverage(bm)).toBe(0);
  });

  it("is deterministic for a seed and different for another", () => {
    const a = paintCorner(130, 96, "tr", { seed: 3, level: 0.8 });
    const b = paintCorner(130, 96, "tr", { seed: 3, level: 0.8 });
    const c = paintCorner(130, 96, "tr", { seed: 4, level: 0.8 });
    expect(same(a, b)).toBe(true);
    expect(same(a, c)).toBe(false);
  });

  it("keeps clear rectangles free of ink, even in a dense field", () => {
    const bm = createBitmap(200, 120);
    const clear = { x0: 40, y0: 30, x1: 150, y1: 80 };
    paintMarks(bm, () => 1.2, { seed: 2, clear: [clear] });
    expect(inkCoverage(bm, clear)).toBe(0);
    expect(inkCoverage(bm)).toBeGreaterThan(0.2);
  });

  it("stays strictly 1-bit", () => {
    expect(only01(paintCorner(130, 96, "br", { seed: 9, level: 1.1 }))).toBe(true);
    expect(only01(paintEdge(300, 44, "bottom", { seed: 2 }))).toBe(true);
  });
});

describe("paintCorner", () => {
  const w = 140;
  const h = 100;
  const quarter = (bm: Bitmap, right: boolean, bottom: boolean) =>
    inkCoverage(bm, {
      x0: right ? w * 0.75 : 0,
      x1: right ? w : w * 0.25,
      y0: bottom ? h * 0.75 : 0,
      y1: bottom ? h : h * 0.25,
    });

  it("is densest in its own corner and thin in the opposite one", () => {
    const tr = paintCorner(w, h, "tr", { seed: 5, level: 1 });
    expect(quarter(tr, true, false)).toBeGreaterThan(quarter(tr, false, true) + 0.15);
    const bl = paintCorner(w, h, "bl", { seed: 5, level: 1 });
    expect(quarter(bl, false, true)).toBeGreaterThan(quarter(bl, true, false) + 0.15);
  });

  it("gets thicker with level", () => {
    const covers = [0.5, 0.8, 1.1].map((level) => inkCoverage(paintCorner(w, h, "tr", { seed: 7, level })));
    expect(covers[0]).toBeLessThan(covers[1]);
    expect(covers[1]).toBeLessThan(covers[2]);
  });
});

describe("paintEdge", () => {
  it("hangs off its edge: solid at the edge, sparse far from it", () => {
    const bm = paintEdge(320, 60, "bottom", { seed: 2, level: 1 });
    const near = inkCoverage(bm, { x0: 0, x1: 320, y0: 48, y1: 60 });
    const far = inkCoverage(bm, { x0: 0, x1: 320, y0: 0, y1: 12 });
    expect(near).toBeGreaterThan(far + 0.25);
    const top = paintEdge(320, 60, "top", { seed: 2, level: 1 });
    expect(inkCoverage(top, { x0: 0, x1: 320, y0: 0, y1: 12 })).toBeGreaterThan(inkCoverage(top, { x0: 0, x1: 320, y0: 48, y1: 60 }) + 0.25);
  });

  it("thins toward both ends when asked", () => {
    const w = 600;
    const bm = paintEdge(w, 60, "top", { seed: 4, level: 1, fadeEnds: true });
    const ends = inkCoverage(bm, { x0: 0, x1: w * 0.05, y0: 0, y1: 60 }) + inkCoverage(bm, { x0: w * 0.95, x1: w, y0: 0, y1: 60 });
    const middle = inkCoverage(bm, { x0: w * 0.4, x1: w * 0.6, y0: 0, y1: 60 });
    expect(ends / 2).toBeLessThan(middle * 0.5);
  });
});

describe("paintSphere", () => {
  const size = 160;
  const bm = paintSphere(size, size, { seed: 1 });

  it("keeps the corners of its box empty", () => {
    for (const [x, y] of [
      [0, 0],
      [size - 1, 0],
      [0, size - 1],
      [size - 1, size - 1],
    ]) {
      expect(bm.data[y * size + x]).toBe(0);
    }
  });

  it("is lit from the upper left", () => {
    const lit = inkCoverage(bm, { x0: size * 0.25, y0: size * 0.2, x1: size * 0.45, y1: size * 0.4 });
    const dark = inkCoverage(bm, { x0: size * 0.58, y0: size * 0.6, x1: size * 0.78, y1: size * 0.8 });
    expect(lit).toBeGreaterThan(0.85);
    expect(dark).toBeLessThan(lit - 0.3);
  });

  it("is a ball: ink only inside the circle", () => {
    const R = size / 2;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        if (Math.hypot(x + 0.5 - R, y + 0.5 - R) > R) expect(bm.data[y * size + x]).toBe(0);
      }
    }
    expect(only01(bm)).toBe(true);
  });
});

describe("paintHalo", () => {
  it("never paints inside the sphere it surrounds", () => {
    const size = 200;
    const inner = 70;
    const bm = paintHalo(size, size, inner, { seed: 2, level: 1.2 });
    expect(inkCoverage(bm)).toBeGreaterThan(0.01);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        if (Math.hypot(x + 0.5 - size / 2, y + 0.5 - size / 2) < inner) expect(bm.data[y * size + x]).toBe(0);
      }
    }
  });
});

describe("paintEcho", () => {
  const w = 900;
  const h = 260;
  const voidWidth = 200;
  const voidH = voidWidth * (84 / 397);
  // A stand-in for the Hypher mark: its box, centred where the echo puts its void.
  const mask = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (Math.abs(x - w / 2) < voidWidth / 2 && Math.abs(y - h * 0.6) < voidH / 2) mask[y * w + x] = 1;
    }
  }
  const bm = paintEcho(w, h, { seed: 3, voidWidth, voidMask: mask });

  it("leaves the void clear and rims it with ink", () => {
    const hole = { x0: w / 2 - voidWidth / 2 + 1, x1: w / 2 + voidWidth / 2 - 1, y0: h * 0.6 - voidH / 2 + 1, y1: h * 0.6 + voidH / 2 - 1 };
    expect(inkCoverage(bm, hole)).toBe(0);
    const rim = { x0: hole.x0 - 6, x1: hole.x1 + 6, y0: hole.y1 + 1, y1: hole.y1 + 7 };
    expect(inkCoverage(bm, rim)).toBeGreaterThan(0.5);
  });

  it("is a burst: thick around the void, empty at the far sides and at the very top", () => {
    const core = inkCoverage(bm, { x0: w * 0.3, x1: w * 0.7, y0: h * 0.3, y1: h * 0.9 });
    const side = inkCoverage(bm, { x0: 0, x1: w * 0.08, y0: 0, y1: h });
    const lid = inkCoverage(bm, { x0: 0, x1: w, y0: 0, y1: h * 0.06 });
    expect(core).toBeGreaterThan(0.3);
    expect(side).toBeLessThan(core * 0.25);
    expect(lid).toBeLessThan(0.05);
    expect(only01(bm)).toBe(true);
  });

  it("fades toward the sides when asked", () => {
    const faded = paintEcho(w, h, { seed: 3, voidWidth, voidMask: mask, fadeEnds: true });
    const edge = { x0: 0, x1: w * 0.1, y0: 0, y1: h };
    expect(inkCoverage(faded, edge)).toBeLessThanOrEqual(inkCoverage(bm, edge));
  });

  it("works without a void mask", () => {
    const plain = paintEcho(w, h, { seed: 3, voidWidth, voidMask: null });
    expect(inkCoverage(plain)).toBeGreaterThan(0.05);
  });
});
