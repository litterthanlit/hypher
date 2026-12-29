import { describe, expect, it } from "vitest";
import {
  biasFeatherPx,
  biasSlots,
  canvasSize,
  cellPx,
  coverWindow,
  fieldSize,
  frameDue,
  grainSeed,
  keepsUp,
  loopPhase,
  maxStreakPx,
  meltAt,
  REFERENCE_ASPECT,
  UNUSED_SLOT,
  workingSize,
} from "./longExposureLayout";
import { LONG_EXPOSURE_TUNING } from "./longExposureShader";

describe("coverWindow", () => {
  it("shows the whole 16:9 frame at 16:9", () => {
    expect(coverWindow(REFERENCE_ASPECT)).toEqual({ offX: 0, offY: 0, sizeX: 1, sizeY: 1 });
  });

  it("crops top and bottom, centred, on a wider card", () => {
    const w = coverWindow(REFERENCE_ASPECT * 2);
    expect(w.sizeX).toBe(1);
    expect(w.sizeY).toBeCloseTo(0.5, 6);
    expect(w.offY).toBeCloseTo(0.25, 6);
  });

  it("crops the sides on a narrower card, anchored left by default", () => {
    const w = coverWindow(REFERENCE_ASPECT / 2);
    expect(w.sizeY).toBe(1);
    expect(w.sizeX).toBeCloseTo(0.5, 6);
    expect(w.offX).toBe(0);
    expect(coverWindow(REFERENCE_ASPECT / 2, 1).offX).toBeCloseTo(0.5, 6);
    expect(coverWindow(REFERENCE_ASPECT / 2, 0.5).offX).toBeCloseTo(0.25, 6);
  });

  it("matches CSS `cover`: the window always has the card's aspect", () => {
    for (const a of [0.45, 0.8, 1.2, 1.63, 1.78, 2.1, 3]) {
      const w = coverWindow(a);
      expect((w.sizeX * REFERENCE_ASPECT) / w.sizeY).toBeCloseTo(a, 6);
      expect(w.offX + w.sizeX).toBeLessThanOrEqual(1 + 1e-9);
      expect(w.offY + w.sizeY).toBeLessThanOrEqual(1 + 1e-9);
    }
  });

  it("falls back to the whole frame for a degenerate card", () => {
    expect(coverWindow(0).sizeX).toBe(1);
    expect(coverWindow(Number.NaN).sizeY).toBe(1);
  });
});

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
    for (const { maxDpr, pixelBudget } of [LONG_EXPOSURE_TUNING, LONG_EXPOSURE_TUNING.lean]) {
    // [window, pixel ratio]: a 1080p monitor, a retina laptop, a 1440p monitor, a 4K screen at 1x and at 2x, an ultra-wide, a phone.
    const screens: [number, number, number][] = [[1920, 1080, 1], [1440, 900, 2], [2560, 1440, 1], [3840, 2160, 1], [3840, 2160, 2], [3440, 1440, 2], [390, 844, 3]];
      for (const [w, h, ratio] of screens) {
        const s = canvasSize(w, h, ratio, maxDpr, pixelBudget);
        expect(s.dpr, `${w}x${h}@${ratio}`).toBeLessThanOrEqual(maxDpr);
        expect(s.width * s.height, `${w}x${h}@${ratio}`).toBeLessThanOrEqual(pixelBudget * 1.001);
      }
      // A phone, small as it is, keeps its full ratio up to the cap.
      expect(canvasSize(390, 844, 3, maxDpr, pixelBudget).dpr).toBe(maxDpr);
    }
  });

  it("is sharp: a retina laptop gets every pixel of its screen", () => {
    const { maxDpr, pixelBudget } = LONG_EXPOSURE_TUNING;
    expect(canvasSize(1440, 900, 2, maxDpr, pixelBudget)).toEqual({ width: 2880, height: 1800, dpr: 2 });
  });
});

describe("workingSize", () => {
  it("is half the buffer, capped on the long side", () => {
    expect(workingSize(1000, 500, 640)).toEqual({ w: 500, h: 250 });
    const big = workingSize(1956, 1200, 640);
    expect(Math.max(big.w, big.h)).toBeLessThanOrEqual(640);
    expect(big.w / big.h).toBeCloseTo(1956 / 1200, 1);
  });

  it("stays under the cap for the hero's real sizes, including portrait", () => {
    for (const [w, h] of [[1956, 1290], [1434, 1032], [585, 1120], [3840, 2160]]) {
      const s = workingSize(w, h, LONG_EXPOSURE_TUNING.maxWorkingSide);
      expect(Math.max(s.w, s.h)).toBeLessThanOrEqual(LONG_EXPOSURE_TUNING.maxWorkingSide);
    }
  });

  it("never goes below the minimum", () => {
    expect(workingSize(10, 10, 640)).toEqual({ w: 32, h: 32 });
  });
});

describe("fieldSize", () => {
  it("is a share of the working size, like the tool's coarse grid", () => {
    expect(fieldSize({ w: 640, h: 360 }, 0.5)).toEqual({ w: 320, h: 180 });
    expect(fieldSize({ w: 292, h: 600 }, 0.5)).toEqual({ w: 146, h: 300 });
  });

  it("never gets smaller than 16 px a side", () => {
    expect(fieldSize({ w: 32, h: 32 }, 0.1)).toEqual({ w: 16, h: 16 });
  });
});

describe("maxStreakPx", () => {
  it("is the tool's lw * 0.16 * streak for the full frame", () => {
    const full = coverWindow(REFERENCE_ASPECT);
    // 640 x 360 working grid: the frame is 640 wide
    expect(maxStreakPx(360, full, 0.9, 0.16)).toBeCloseTo(640 * 0.16 * 0.9, 6);
  });

  it("measures a cropped card against the whole frame, so the streaks keep their look", () => {
    const narrow = coverWindow(REFERENCE_ASPECT / 2); // shows half the width
    const wide = maxStreakPx(360, narrow, 0.9, 0.16);
    expect(wide).toBeCloseTo(640 * 0.16 * 0.9, 6); // height-based: same as the full frame at this height
    const tall = coverWindow(REFERENCE_ASPECT * 2); // shows half the height
    expect(maxStreakPx(180, tall, 0.9, 0.16)).toBeCloseTo(640 * 0.16 * 0.9, 6);
  });

  it("is zero with no shutter", () => {
    expect(maxStreakPx(360, coverWindow(1.78), 0, 0.16)).toBe(0);
  });
});

describe("loopPhase", () => {
  it("runs 0..1 over the loop and wraps", () => {
    expect(loopPhase(0, 26)).toBe(0);
    expect(loopPhase(13, 26)).toBeCloseTo(0.5, 9);
    expect(loopPhase(26, 26)).toBe(0);
    expect(loopPhase(27.3, 26)).toBeCloseTo(0.05, 9);
  });

  it("is seamless: the end of the loop meets the start", () => {
    const eps = 1e-6;
    expect(loopPhase(26 - eps, 26)).toBeGreaterThan(1 - 1e-6);
    expect(loopPhase(26 + eps, 26)).toBeLessThan(1e-6);
  });

  it("stays in range for negative clocks", () => {
    expect(loopPhase(-1, 26)).toBeCloseTo(25 / 26, 9);
    for (const t of [-100, -0.001, 0, 12.5, 1e6]) {
      const p = loopPhase(t, 26);
      expect(p).toBeGreaterThanOrEqual(0);
      expect(p).toBeLessThan(1);
    }
  });
});

describe("the turn into an old screen", () => {
  const { loopSeconds, stillPhase, melt } = LONG_EXPOSURE_TUNING;
  const still = stillPhase * loopSeconds;
  const at = (seconds: number) => meltAt(still + seconds, loopSeconds, stillPhase, melt.times);

  it("begins as clean water, becomes a whole screen, and is clean water again when the loop closes", () => {
    expect(at(0)).toBe(0);
    expect(at(loopSeconds * ((melt.times[1] + melt.times[2]) / 2))).toBe(1);
    expect(at(loopSeconds - 1e-6)).toBe(0);
    expect(at(loopSeconds)).toBe(0);
  });

  it("never jumps, and takes seconds each way", () => {
    let largest = 0;
    for (let frame = 1; frame <= loopSeconds * 30; frame++) largest = Math.max(largest, Math.abs(at(frame / 30) - at((frame - 1) / 30)));
    expect(largest).toBeGreaterThan(0);
    expect(largest).toBeLessThan(0.01);
    expect((melt.times[1] - melt.times[0]) * loopSeconds).toBeGreaterThan(6);
    expect((melt.times[3] - melt.times[2]) * loopSeconds).toBeGreaterThan(6);
  });

  it("has whole-pixel cells, never too small to have a gap", () => {
    for (const scale of [0.75, 1, 1.25, 1.5, 1.77, 2]) expect(Number.isInteger(cellPx(melt.cellPx, scale))).toBe(true);
    expect(cellPx(6, 2)).toBe(12);
    expect(cellPx(1, 0.75)).toBe(3);
  });
});

describe("keepsUp", () => {
  const FRAME_MS = 1000 / 30;
  it("says no for a device that is late, whether steadily or in bursts, and within seconds when it is very slow", () => {
    for (const gap of [45, 50, 70]) expect(keepsUp(Array(60).fill(gap), FRAME_MS), `${gap} ms`).toBe(false);
    expect(keepsUp(Array.from({ length: 60 }, (_, i) => (i % 3 ? 16 : 300)), FRAME_MS)).toBe(false);
    expect(keepsUp(Array(12).fill(400), FRAME_MS)).toBe(false);
  });

  it("does not count one long pause, and waits until it can tell", () => {
    expect(keepsUp(Array(60).fill(33.4), FRAME_MS)).toBe(true);
    expect(keepsUp([4000, ...Array(59).fill(33.4)], FRAME_MS)).toBe(true);
    expect(keepsUp([4000, ...Array(11).fill(33.4)], FRAME_MS)).toBe(true);
    expect(keepsUp([], FRAME_MS)).toBeNull();
    expect(keepsUp([4000, 33], FRAME_MS)).toBeNull();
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
