import { describe, expect, it } from "vitest";
import { densityAt, DENSITY, fieldDims, fillDensityField, FIELD_CELL, FIELD_MAX, introProgress, type FieldInput } from "./ditherDensity";
import { guardFeather, placeBurst, type Rect } from "./ditherGeometry";

const W = 1440;
const H = 835;
const guards: Rect[] = [
  { x0: 68, y0: 126, x1: 944, y1: 287 },
  { x0: 68, y0: 310, x1: 474, y1: 366 },
];
const burst = placeBurst({ width: W, height: H, guards, poster: true });
const input: FieldInput = { width: W, height: H, burst, guards, scale: 1 };
const at = (x: number, y: number, reveal = 1, time = 13.7) => densityAt(x, y, input, time, reveal);

describe("densityAt", () => {
  it("is a dense core around the void", () => {
    const [d] = at(burst.cx, burst.cy + burst.voidH * 1.2);
    expect(d).toBeGreaterThan(0.9);
    const [side] = at(burst.cx - burst.unit * 0.8, burst.cy + burst.unit * 0.05);
    expect(side).toBeGreaterThan(0.5);
  });

  it("thins to almost nothing far from the burst", () => {
    expect(at(40, 40)[0]).toBeLessThan(0.05);
    expect(at(20, H - 20)[0]).toBeLessThan(0.15);
  });

  it("is zero near the copy and feathers back in", () => {
    const { zero, feather } = guardFeather(1);
    const edge = guards[0].x1; // right end of the headline
    const y = (guards[0].y0 + guards[0].y1) / 2;
    expect(at(edge + zero * 0.5, y)[0]).toBe(0);
    // sample a point that would be dense without the guard: just below the headline, over the burst
    const near = at(edge - 10, guards[0].y1 + zero * 0.5);
    expect(near[0]).toBe(0);
    const far = at(edge + zero + feather + 40, y);
    expect(far[0]).toBeGreaterThanOrEqual(0);
    // density never rises toward the copy
    let prev = Infinity;
    for (let dx = zero + feather; dx >= 0; dx -= 4) {
      const [d] = at(edge + dx, guards[0].y1 + 80);
      expect(d).toBeLessThanOrEqual(prev + 0.35); // noise allows wobble, the guard forces the trend
      prev = Math.max(d, 0);
    }
  });

  it("grows outward from the void during the intro", () => {
    expect(at(burst.cx, burst.cy + 100, 0)[0]).toBe(0);
    const nearEarly = at(burst.cx, burst.cy + burst.voidH, 0.25)[0];
    const farEarly = at(burst.cx + burst.unit * 1.1, burst.cy + burst.unit * 0.3, 0.25)[0];
    expect(nearEarly).toBeGreaterThan(farEarly);
    for (const [x, y] of [
      [burst.cx, burst.cy + burst.voidH],
      [burst.cx + burst.unit * 0.8, burst.cy],
    ]) {
      let prev = -1;
      for (let r = 0; r <= 1.001; r += 0.1) {
        const d = at(x, y, r)[0];
        expect(d).toBeGreaterThanOrEqual(prev - 1e-9);
        prev = d;
      }
    }
  });

  it("stays within the texture's range, and streaks hug the periphery and the left tail", () => {
    for (let i = 0; i < 400; i++) {
      const [d, g] = at((i * 97) % W, (i * 53) % H);
      expect(d).toBeGreaterThanOrEqual(0);
      expect(d).toBeLessThanOrEqual(FIELD_MAX);
      expect(g).toBeGreaterThanOrEqual(0);
      expect(g).toBeLessThanOrEqual(1);
    }
    const tail = at(burst.cx - burst.unit * 1.8, burst.cy)[1];
    const core = at(burst.cx, burst.cy + burst.voidH * 1.2)[1];
    expect(tail).toBeGreaterThan(core);
  });

  it("is deterministic and drifts slowly", () => {
    expect(at(900, 600, 1, 5)).toEqual(at(900, 600, 1, 5));
    const a = at(burst.cx + 300, burst.cy + 150, 1, 10)[0];
    const b = at(burst.cx + 300, burst.cy + 150, 1, 10.5)[0];
    expect(Math.abs(a - b)).toBeLessThan(0.2);
    expect(DENSITY.drift).toBeLessThanOrEqual(0.06);
  });
});

describe("fillDensityField", () => {
  it("fills every texel: R density, G streaks, opaque alpha", () => {
    const { fw, fh } = fieldDims(W, H);
    expect(fw).toBe(Math.ceil(W / FIELD_CELL));
    const out = new Uint8Array(fw * fh * 4);
    fillDensityField(out, input, 13.7, 1);
    let max = 0;
    for (let i = 0; i < out.length; i += 4) {
      max = Math.max(max, out[i]);
      expect(out[i + 3]).toBe(255);
    }
    expect(max).toBeGreaterThan(200);
    // the texel under the headline is empty
    const tx = Math.floor(400 / FIELD_CELL);
    const ty = Math.floor(200 / FIELD_CELL);
    expect(out[(ty * fw + tx) * 4]).toBe(0);
  });
});

describe("introProgress", () => {
  it("eases from 0 to 1", () => {
    expect(introProgress(0)).toBe(0);
    expect(introProgress(1.6)).toBe(1);
    expect(introProgress(0.3)).toBeGreaterThan(0.3 / 1.6); // fast out of the void
    expect(introProgress(0.75)).toBeLessThan(1);
    expect(introProgress(-1)).toBe(0);
    expect(introProgress(99)).toBe(1);
  });
});
