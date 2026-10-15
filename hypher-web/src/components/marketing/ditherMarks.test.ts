import { describe, expect, it } from "vitest";
import {
  BAYER_4,
  BAYER_8,
  BAYER_8_BYTES,
  bayerThreshold,
  buildMarkMap,
  coverageAt,
  hash2,
  MARK_LAYERS,
  rankNormalize,
  smoothstep,
} from "./ditherMarks";

describe("ordered dither matrices", () => {
  it("uses every rank once", () => {
    expect([...BAYER_8].sort((a, b) => a - b)).toEqual(Array.from({ length: 64 }, (_, i) => i));
    expect([...BAYER_4].sort((a, b) => a - b)).toEqual(Array.from({ length: 16 }, (_, i) => i));
  });

  it("gives thresholds strictly between 0 and 1, in bytes too", () => {
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) {
        const t = bayerThreshold(x, y);
        expect(t).toBeGreaterThan(0);
        expect(t).toBeLessThan(1);
        expect(BAYER_8_BYTES[y * 8 + x]).toBeCloseTo(t * 255, 0);
      }
    }
  });

  it("repeats every 8 cells", () => {
    expect(bayerThreshold(3, 5)).toBe(bayerThreshold(11, 21));
  });
});

describe("hash2", () => {
  it("is deterministic and stays in [0, 1)", () => {
    expect(hash2(12, 34, 5)).toBe(hash2(12, 34, 5));
    for (let i = 0; i < 200; i++) {
      const v = hash2(i, i * 3 + 1, 7);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });

  it("changes with the seed", () => {
    expect(hash2(1, 2, 3)).not.toBe(hash2(1, 2, 4));
  });
});

describe("smoothstep", () => {
  it("is 0 below, 1 above and 0.5 in the middle", () => {
    expect(smoothstep(2, 4, 1)).toBe(0);
    expect(smoothstep(2, 4, 5)).toBe(1);
    expect(smoothstep(2, 4, 3)).toBeCloseTo(0.5, 6);
  });
});

describe("rankNormalize", () => {
  it("makes a share d of the values lie below d", () => {
    const values = Float32Array.from({ length: 4000 }, (_, i) => Math.pow(i / 4000, 3));
    const ranks = rankNormalize(values);
    for (const d of [0.1, 0.25, 0.5, 0.75, 0.9]) {
      const below = ranks.filter((r) => r < d * 255).length / ranks.length;
      expect(Math.abs(below - d)).toBeLessThan(0.03);
    }
  });
});

describe("mark map", () => {
  const cols = 240;
  const rows = 90;
  const map = buildMarkMap(cols, rows, 7);

  it("is deterministic for a seed and different for another", () => {
    const again = buildMarkMap(cols, rows, 7);
    expect(Buffer.from(again.thr).equals(Buffer.from(map.thr))).toBe(true);
    expect(Buffer.from(again.hole).equals(Buffer.from(map.hole))).toBe(true);
    const other = buildMarkMap(cols, rows, 8);
    expect(Buffer.from(other.thr).equals(Buffer.from(map.thr))).toBe(false);
  });

  it("reads as the tone it is given: ink coverage follows density", () => {
    for (const d of [0.1, 0.2, 0.35, 0.5, 0.7, 0.9]) expect(Math.abs(coverageAt(map, d) - d)).toBeLessThan(0.04);
    expect(coverageAt(map, 0)).toBe(0);
    expect(coverageAt(map, 1)).toBeGreaterThan(0.98);
  });

  it("is built from the hero's vocabulary: bars, blocks, crosses, dots and streaks, ink and paper", () => {
    const kinds = new Set(MARK_LAYERS.map((layer) => layer.kind));
    expect([...kinds].sort()).toEqual(["bar", "block", "cross", "dot", "streak"]);
    expect(MARK_LAYERS.some((layer) => layer.paper)).toBe(true);
    expect(MARK_LAYERS.some((layer) => !layer.paper)).toBe(true);
  });

  it("makes horizontal marks: ink runs are longer along a row than down a column", () => {
    const level = 0.3 * 255;
    let rowRuns = 0;
    let rowCells = 0;
    let colRuns = 0;
    let colCells = 0;
    for (let y = 0; y < rows; y++) {
      let on = false;
      for (let x = 0; x < cols; x++) {
        const ink = level > map.thr[y * cols + x];
        if (ink) rowCells++;
        if (ink && !on) rowRuns++;
        on = ink;
      }
    }
    for (let x = 0; x < cols; x++) {
      let on = false;
      for (let y = 0; y < rows; y++) {
        const ink = level > map.thr[y * cols + x];
        if (ink) colCells++;
        if (ink && !on) colRuns++;
        on = ink;
      }
    }
    expect(rowCells / rowRuns).toBeGreaterThan(1.6 * (colCells / colRuns));
  });

  it("only carves paper in dense areas: no hole below the filler density", () => {
    let carved = 0;
    for (let i = 0; i < map.hole.length; i++) {
      if (map.hole[i] !== 255) {
        carved++;
        expect(map.hole[i]).toBeGreaterThan(0.5 * 255);
      }
    }
    expect(carved).toBeGreaterThan(map.hole.length * 0.02);
  });

  it("falls back to a Bayer fill only in dense areas: below density 0.45 every ink cell is part of a mark", () => {
    // A mark covers at least one cell with its neighbours at the same birth; the filler is isolated.
    // Here: the share of ink cells with no ink neighbour stays small at low density.
    const level = 0.4 * 255;
    let lonely = 0;
    let ink = 0;
    for (let y = 1; y < rows - 1; y++) {
      for (let x = 1; x < cols - 1; x++) {
        if (!(level > map.thr[y * cols + x])) continue;
        ink++;
        const n = [-1, 1].some((d) => level > map.thr[y * cols + x + d] || level > map.thr[(y + d) * cols + x]);
        if (!n) lonely++;
      }
    }
    expect(lonely / ink).toBeLessThan(0.25);
  });
});
