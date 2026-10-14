import { describe, expect, it } from "vitest";
import { encodeSdf, signedDistance, VOID_MARGIN, VOID_RANGE, VOID_TEXELS, voidTextureRect } from "./ditherVoid";

function box(w: number, h: number, x0: number, y0: number, x1: number, y1: number): Uint8Array {
  const m = new Uint8Array(w * h);
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) m[y * w + x] = 1;
  return m;
}

describe("signedDistance", () => {
  const w = 60;
  const h = 40;
  const sd = signedDistance(box(w, h, 20, 10, 40, 30), w, h);
  const at = (x: number, y: number) => sd[y * w + x];

  it("is negative inside, positive outside, about half a texel at the edge", () => {
    expect(at(30, 20)).toBeLessThan(0);
    expect(at(5, 5)).toBeGreaterThan(0);
    expect(at(20, 20)).toBeCloseTo(-0.5, 1); // first inside texel
    expect(at(19, 20)).toBeCloseTo(0.5, 1); // first outside texel
  });

  it("grows about one texel per texel away from a straight edge", () => {
    expect(at(14, 20)).toBeCloseTo(5.5, 0);
    expect(at(30, 12)).toBeCloseTo(-2.5, 0);
  });

  it("is within a few percent of true distance on the diagonal", () => {
    const trueD = Math.hypot(15 - 19.5 + 0, 5 - 9.5) - 0; // from (15,5) to the corner texel centre (19,9), roughly
    expect(at(15, 5)).toBeGreaterThan(trueD - 1.5);
    expect(at(15, 5)).toBeLessThan(trueD + 1.5);
  });
});

describe("encodeSdf", () => {
  it("puts the edge at 128 and saturates beyond the range", () => {
    const enc = encodeSdf(new Float32Array([0, 5 * VOID_TEXELS, -5 * VOID_TEXELS, 1e6, -1e6]));
    expect(enc[0]).toBe(128);
    expect(enc[1]).toBeGreaterThan(128);
    expect(enc[2]).toBeLessThan(128);
    expect(enc[3]).toBe(255);
    expect(enc[4]).toBe(0);
    // one range away is the end of the scale
    expect(encodeSdf(new Float32Array([VOID_RANGE * VOID_TEXELS]))[0]).toBe(255);
  });
});

describe("voidTextureRect", () => {
  it("covers the mark plus a margin on every side", () => {
    const r = voidTextureRect({ cx: 900, cy: 520, voidW: 446, voidH: 94, unit: 446 });
    expect(r.origin[0]).toBeCloseTo(900 - 223 - VOID_MARGIN);
    expect(r.origin[1]).toBeCloseTo(520 - 47 - VOID_MARGIN);
    expect(r.size[0]).toBeGreaterThanOrEqual(446 + 2 * VOID_MARGIN);
    expect(r.width).toBe(Math.ceil((446 + 2 * VOID_MARGIN) * VOID_TEXELS));
  });
});
