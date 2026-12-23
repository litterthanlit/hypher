import { describe, expect, it } from "vitest";
import {
  biasFeatherPx,
  biasSlots,
  canvasSize,
  frameDue,
  grainSeed,
  UNUSED_SLOT,
} from "./longExposureLayout";
import { LONG_EXPOSURE_TUNING } from "./longExposureShader";

describe("canvasSize", () => {
  it("caps the pixel ratio", () => {
    expect(canvasSize(1000, 600, 3, 1.5, 1e9)).toEqual({ width: 1500, height: 900, dpr: 1.5 });
    expect(canvasSize(1000, 600, 1, 1.5, 1e9).dpr).toBe(1);
  });

  it("keeps the pixel count inside the budget", () => {
    const s = canvasSize(1304, 860, 1.5, 1.5, 2_000_000);
    expect(s.width * s.height).toBeLessThanOrEqual(2_000_000 * 1.001);
  });

  it("never returns an empty buffer", () => {
    expect(canvasSize(0, 0, 0, 1.5, 1e6).width).toBeGreaterThanOrEqual(1);
  });

  it("keeps a full-window hero inside the tuned budget on a big or a dense screen", () => {
    const { maxDpr, pixelBudget } = LONG_EXPOSURE_TUNING;
    // [window, pixel ratio]: a 1080p monitor, a retina laptop, a 1440p monitor, a 4K screen at 1x and at 2x, an ultra-wide, a phone.
    const screens: [number, number, number][] = [[1920, 1080, 1], [1440, 900, 2], [2560, 1440, 1], [3840, 2160, 1], [3840, 2160, 2], [3440, 1440, 2], [390, 844, 3]];
    for (const [w, h, ratio] of screens) {
      const s = canvasSize(w, h, ratio, maxDpr, pixelBudget);
      expect(s.dpr, `${w}x${h}@${ratio}`).toBeLessThanOrEqual(maxDpr);
      expect(s.width * s.height, `${w}x${h}@${ratio}`).toBeLessThanOrEqual(pixelBudget * 1.001);
    }
    // The retina laptop draws no more than the inset card it replaced did (1376 by 803 at 1.5).
    expect(canvasSize(1440, 900, 2, maxDpr, pixelBudget).width * canvasSize(1440, 900, 2, maxDpr, pixelBudget).height).toBeLessThanOrEqual(1376 * 803 * 1.5 * 1.5);
    // A phone, small as it is, keeps its full ratio up to the cap.
    expect(canvasSize(390, 844, 3, maxDpr, pixelBudget).dpr).toBe(1.5);
  });
});

describe("grainSeed", () => {
  it("is (0, 0) for frame 0, so the still and reduced motion get fixed grain", () => {
    expect(grainSeed(0)).toEqual({ x: 0, y: 0 });
    expect(grainSeed(-4)).toEqual({ x: 0, y: 0 });
    expect(grainSeed(Number.NaN)).toEqual({ x: 0, y: 0 });
  });

  it("is deterministic and whole-pixel", () => {
    expect(grainSeed(41)).toEqual(grainSeed(41));
    expect(grainSeed(41.9)).toEqual(grainSeed(41));
    for (const f of [1, 2, 3, 29, 30, 31, 1000, 123456]) {
      const s = grainSeed(f);
      expect(Number.isInteger(s.x) && Number.isInteger(s.y)).toBe(true);
      expect(s.x).toBeGreaterThanOrEqual(0);
      expect(s.x).toBeLessThan(2048);
      expect(s.y).toBeGreaterThanOrEqual(0);
      expect(s.y).toBeLessThan(2048);
    }
  });

  it("moves the grain on every frame, and a long way, so it shimmers instead of repeating", () => {
    const seen = new Set<string>();
    let prev = grainSeed(0);
    for (let f = 1; f <= 900; f++) {
      const s = grainSeed(f);
      expect(s).not.toEqual(prev);
      expect(Math.hypot(s.x - prev.x, s.y - prev.y)).toBeGreaterThan(64);
      seen.add(`${s.x},${s.y}`);
      prev = s;
    }
    expect(seen.size).toBe(900); // 30 seconds at 30 fps without one repeat
  });
});

describe("frameDue (30 fps cap)", () => {
  const FRAME_MS = 1000 / LONG_EXPOSURE_TUNING.maxFps;

  function framesIn(seconds: number, hz: number) {
    let last = 0;
    let drawn = 0;
    const tick = 1000 / hz;
    for (let now = tick; now <= seconds * 1000; now += tick) {
      if (frameDue(now, last, FRAME_MS)) {
        last = now;
        drawn++;
      }
    }
    return drawn / seconds;
  }

  it("draws the first frame at once", () => {
    expect(frameDue(5, 0, FRAME_MS)).toBe(true);
  });

  it("never exceeds the cap, whatever the display refresh rate", () => {
    for (const hz of [24, 30, 50, 60, 75, 90, 120, 144, 165, 240]) {
      expect(framesIn(10, hz), `${hz} Hz`).toBeLessThanOrEqual(LONG_EXPOSURE_TUNING.maxFps + 0.5);
    }
  });

  it("lands on 30 fps on a 60 Hz display", () => {
    expect(framesIn(10, 60)).toBeCloseTo(30, 0);
  });
});

describe("biasSlots", () => {
  const bias = LONG_EXPOSURE_TUNING.bias;

  it("pads each box, scales to buffer pixels and fills unused slots far away", () => {
    const out = biasSlots([{ x0: 10, y0: 20, x1: 110, y1: 70 }], 1000, 600, 1.5, bias);
    expect(out).toHaveLength(bias.slots * 4);
    expect(Array.from(out.slice(0, 4))).toEqual([
      (10 - bias.padPx) * 1.5,
      (20 - bias.padPx) * 1.5,
      (110 + bias.padPx) * 1.5,
      (70 + bias.padPx) * 1.5,
    ]);
    expect(out[4]).toBe(UNUSED_SLOT);
    expect(out[out.length - 1]).toBe(UNUSED_SLOT);
  });

  it("falls back to where the copy usually sits when nothing was measured", () => {
    const out = biasSlots([], 1000, 600, 1, bias);
    expect(out[0]).toBeCloseTo(bias.fallbackBox[0] * 1000 - bias.padPx, 6);
    expect(out[3]).toBeCloseTo(bias.fallbackBox[3] * 600 + bias.padPx, 6);
  });

  it("ignores empty boxes", () => {
    const out = biasSlots([{ x0: 5, y0: 5, x1: 5, y1: 50 }, { x0: 0, y0: 0, x1: 40, y1: 40 }], 800, 600, 1, bias);
    expect(out[0]).toBe(-bias.padPx);
    expect(out[4]).toBe(UNUSED_SLOT);
  });

  it("merges boxes beyond the slot count into the last slot, so nothing goes undarkened", () => {
    const many = Array.from({ length: bias.slots + 3 }, (_, i) => ({ x0: i * 10, y0: i * 5, x1: i * 10 + 8, y1: i * 5 + 4 }));
    const out = biasSlots(many, 2000, 1000, 1, bias);
    const last = (bias.slots - 1) * 4;
    expect(out[last]).toBeCloseTo((bias.slots - 1) * 10 - bias.padPx, 6); // union of the extras starts at the first of them
    expect(out[last + 2]).toBeCloseTo((bias.slots + 2) * 10 + 8 + bias.padPx, 6); // and reaches the very last one
  });
});

describe("biasFeatherPx", () => {
  it("is a share of the card's short side, in buffer pixels", () => {
    const b = LONG_EXPOSURE_TUNING.bias;
    expect(biasFeatherPx(1304, 803, 1, b)).toBeCloseTo(b.featherFrac * 803, 6);
    expect(biasFeatherPx(358, 700, 1.5, b)).toBeCloseTo(b.featherFrac * 358 * 1.5, 6);
    expect(biasFeatherPx(0, 0, 1, b)).toBeGreaterThanOrEqual(1);
  });
});
