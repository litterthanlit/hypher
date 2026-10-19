import { describe, expect, it, vi } from "vitest";
import { HYPHER_MARK_PATH } from "../hypherMarkPath";
import { bounds, parsePath, type Point } from "../svgPath.testkit";
import {
  ARRIVAL,
  BLOOM,
  bloomAt,
  BRIDGE,
  CALM,
  clamp,
  createStarField,
  CYCLE,
  DENSITY,
  densityAt,
  densityAtTau,
  EDGE,
  EXPOSURE,
  FIELD,
  FILLET,
  GLOW,
  GLOW_NAMES,
  glowAt,
  glowOpacity,
  glowRegion,
  GLOW_STEP,
  GLOWS,
  HALO,
  HANDOVER,
  hash01,
  intensityAt,
  isShown,
  LAG,
  LAYERS,
  liftAt,
  LIVE,
  LIVE_MARGIN,
  MARK_BOX,
  mix,
  PACE,
  PAINT,
  PHASES,
  phaseAt,
  POINT,
  pointThickness,
  reach,
  REST,
  REST_SPEED,
  seeded,
  SHUTTER,
  SPEED,
  STAR_COUNT,
  STAR_SEED,
  STREAK,
  streakLength,
  TAIL_STOPS,
  TAU_CUT,
  TAU_END,
  thickAt,
  TIMES,
  TRAVEL,
  turnTime,
  speedAt,
  START_OFFSET,
  warpClock,
  type GlowName,
  type Star,
} from "./warpStars";

// The model is run over thousands of moments of 1,600 stars, which is a few seconds of work on its own and a good deal more on a
// machine that is running the whole suite at once.
vi.setConfig({ testTimeout: 60_000 });

/** Everything about a frame that a viewer could tell apart, rounded so that float noise does not count. */
function fingerprint(stars: Star[]): string {
  const r = (n: number) => Math.round(n * 1e6) / 1e6;
  return JSON.stringify(stars.map((s) => [s.id, s.trip, s.layer, s.live, r(s.x), r(s.tail), r(s.y), r(s.length), r(s.point), r(s.width), r(s.alpha)]));
}

const layerOf = (name: string) => LAYERS.find((layer) => layer.name === name)!;
const live = (stars: Star[]) => stars.filter((star) => star.live);
const shown = (stars: Star[]) => stars.filter(isShown);
/** Times from `from` to `to` in steps of `step`, without the float drift of adding. */
const times = (from: number, to: number, step: number) => Array.from({ length: Math.round((to - from) / step) + 1 }, (_, i) => from + i * step);
/** The biggest change between neighbouring samples of a curve. */
const biggestStep = (f: (t: number) => number, from: number, to: number, step: number) => {
  let biggest = 0;
  let last = f(from);
  for (const t of times(from + step, to, step)) {
    biggest = Math.max(biggest, Math.abs(f(t) - last));
    last = f(t);
  }
  return biggest;
};
/** Whether a curve never goes down (or never up) over a span, allowing float noise. */
const rises = (f: (t: number) => number, from: number, to: number, step = 0.002) => times(from, to, step).every((t, i, all) => i === 0 || f(t) >= f(all[i - 1]) - 1e-12);
const falls = (f: (t: number) => number, from: number, to: number, step = 0.002) => times(from, to, step).every((t, i, all) => i === 0 || f(t) <= f(all[i - 1]) + 1e-12);
const slope = (f: (t: number) => number, t: number, h = 1e-4) => (f(t + h) - f(t - h)) / (2 * h);
/** The area of a filter region that held the whole paint box and four spreads more (what it was before it was cut to a block). */
const glowRegionAll = (blur: number) => (PAINT.width + 8 * blur) * (PAINT.height + 8 * blur);

/** The mark's path, read: each segment with the points it runs between. */
const markSegments = parsePath(HYPHER_MARK_PATH);
const markPoints = markSegments.flatMap((segment): Point[] => (segment.command === "M" ? [segment.to] : [segment.from, segment.to]));
const near = (a: Point, b: Point) => Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9;
/** The segment of the mark's path that runs from one point to another (found by where it runs, not by its place in the path). */
const runs = (command: string, from: Point, to: Point) => markSegments.find((segment) => segment.command === command && near(segment.from, from) && near(segment.to, to));

describe("the bridge's geometry", () => {
  it("is the mark's own bridge: x 137.02 to 278.158, y 25.608 to 73.3887, with the mark's 4-unit fillets", () => {
    expect(BRIDGE).toEqual({ x: 137.02, y: 25.608, width: 141.138, height: 47.7807 });
    expect(EDGE).toEqual({ left: 137.02, right: 278.158 });
    expect(TRAVEL).toBe(141.138);
    expect(FILLET).toBe(4);
    expect(FIELD).toEqual({ x: 137.02, y: 21.608, width: 141.138, height: 55.7807 });
    expect(MARK_BOX).toEqual({ width: 446, height: 94 });
    // The mask is painted a unit past the mark's box on every side, so the outline's own edge is the only one.
    expect(PAINT).toEqual({ x: -1, y: -1, width: 448, height: 96 });
  });

  it("is where the mark's path says: its walls, its edges, its fillets and its chamfer", () => {
    const { left, right } = EDGE;
    const top = BRIDGE.y;
    const bottom = BRIDGE.y + BRIDGE.height;
    // The left block's right wall comes down to the top-left fillet, which is a quarter circle of FILLET into the bridge's top edge.
    expect(markSegments.some((s) => s.command === "V" && near(s.to, [left, top - FILLET]))).toBe(true);
    expect(runs("C", [left, top - FILLET], [left + FILLET, top])).toBeDefined();
    // The top edge runs straight between the fillets; the top-right fillet takes it up the right block's wall.
    expect(runs("H", [left + FILLET, top], [right - FILLET, top])).toBeDefined();
    expect(runs("C", [right - FILLET, top], [right, top - FILLET])).toBeDefined();
    expect(markSegments.some((s) => s.command === "V" && near(s.from, [right, top - FILLET]))).toBe(true);
    // The bottom edge is the path's own, and its left end is the bottom-left fillet, down the left block's wall.
    const chamfer = markSegments.find((s) => s.command === "C" && Math.abs(s.to[1] - bottom) < 1e-9 && s.to[0] > left + FILLET);
    expect(chamfer).toBeDefined();
    expect(runs("H", chamfer!.to, [left + FILLET, bottom])).toBeDefined();
    expect(runs("C", [left + FILLET, bottom], [left, bottom + FILLET])).toBeDefined();
    // The field is the bridge and its fillets: its top and bottom are where the walls' fillets begin.
    expect(FIELD.y).toBeCloseTo(top - FILLET, 9);
    expect(FIELD.y + FIELD.height).toBeCloseTo(bottom + FILLET, 9);
    // The chamfer under the right block begins a little to the left of the right block's wall, so the field's right end cuts across it.
    expect(chamfer!.to[0]).toBeCloseTo(272.285, 9);
    expect(chamfer!.to[0]).toBeLessThan(right);
    expect(chamfer!.from[0]).toBeGreaterThan(right);
    // The mark's own box is the box of the path.
    const box = bounds(HYPHER_MARK_PATH);
    expect([MARK_BOX.width, MARK_BOX.height]).toEqual([Math.ceil(box.maxX), Math.ceil(box.maxY)]);
    expect([box.minX, box.minY]).toEqual([0, 0]);
  });

  it("has a right block that sits higher than the left one, as the path has it", () => {
    const leftBlock = markPoints.filter(([x]) => x <= EDGE.left);
    const rightBlock = markPoints.filter(([x]) => x >= EDGE.right);
    expect(Math.min(...rightBlock.map(([, y]) => y))).toBeCloseTo(0, 9);
    expect(Math.min(...leftBlock.map(([, y]) => y))).toBeCloseTo(4.0598, 9);
    expect(Math.max(...leftBlock.map(([, y]) => y))).toBeCloseTo(94, 9);
    expect(Math.max(...rightBlock.map(([, y]) => y))).toBeCloseTo(90.565, 9);
    // Between the walls there is the bridge and nothing else: every point of the path there is inside the field.
    for (const [x, y] of markPoints.filter(([x]) => x > EDGE.left && x < EDGE.right)) {
      expect(y, `${x} ${y}`).toBeGreaterThanOrEqual(FIELD.y);
      expect(y, `${x} ${y}`).toBeLessThanOrEqual(FIELD.y + FIELD.height);
    }
  });

  it("gives the live canvas the mark's whole height and the bridge's width, and a margin all round for the bloom", () => {
    expect(LIVE_MARGIN).toBe(6);
    expect(LIVE).toEqual({ x: 131.02, y: -6, width: 153.138, height: 106 });
    // It holds the bridge and its fillets, and the mark's box from top to bottom.
    expect(LIVE.x).toBeLessThan(FIELD.x);
    expect(LIVE.x + LIVE.width).toBeGreaterThan(FIELD.x + FIELD.width);
    expect(LIVE.y).toBeLessThan(0);
    expect(LIVE.y + LIVE.height).toBeGreaterThan(MARK_BOX.height);
  });
});

describe("randomness", () => {
  it("is seeded: the same seed gives the same stream, another seed another", () => {
    const a = seeded(7);
    const b = seeded(7);
    const c = seeded(8);
    const first = [a(), a(), a()];
    expect([b(), b(), b()]).toEqual(first);
    expect([c(), c(), c()]).not.toEqual(first);
    for (const n of first) expect(n).toBeGreaterThanOrEqual(0);
    for (const n of first) expect(n).toBeLessThan(1);
  });

  it("hashes a trip to a number in [0, 1) that depends on all four arguments and on nothing else", () => {
    expect(hash01(1, 2, 3, 4)).toBe(hash01(1, 2, 3, 4));
    const seen = new Set<number>();
    for (const [seed, slot, trip, salt] of [[1, 2, 3, 4], [2, 2, 3, 4], [1, 3, 3, 4], [1, 2, 4, 4], [1, 2, 3, 5]]) {
      const n = hash01(seed, slot, trip, salt);
      expect(n).toBeGreaterThanOrEqual(0);
      expect(n).toBeLessThan(1);
      seen.add(n);
    }
    expect(seen.size).toBe(5);
    // Spread evenly enough to place stars uniformly: the mean of many is a half, and every tenth gets its share.
    const tenths = new Array<number>(10).fill(0);
    let sum = 0;
    const N = 20000;
    for (let i = 0; i < N; i++) {
      const n = hash01(STAR_SEED, i % 97, i, 1);
      sum += n;
      tenths[Math.floor(n * 10)]++;
    }
    expect(sum / N).toBeGreaterThan(0.49);
    expect(sum / N).toBeLessThan(0.51);
    for (const count of tenths) expect(Math.abs(count / N - 0.1)).toBeLessThan(0.012);
  });
});

describe("the streak", () => {
  it("is as long as the star travels in a 30th of a second at a speed factor of 1, held between nothing and a maximum", () => {
    expect(SHUTTER).toBeCloseTo(1 / 30, 12);
    expect(streakLength(300)).toBeCloseTo(10, 9);
    expect(streakLength(450)).toBeCloseTo(15, 9);
    expect(streakLength(0)).toBe(0);
    expect(streakLength(10)).toBeCloseTo(10 / 30, 9);
    expect(streakLength(5000)).toBe(STREAK.max);
  });

  it("grows with speed, until the clamp", () => {
    let last = -Infinity;
    for (let speed = 0; speed <= 1000; speed += 10) {
      const length = streakLength(speed);
      expect(length).toBeGreaterThanOrEqual(last);
      expect(length).toBeGreaterThanOrEqual(0);
      expect(length).toBeLessThanOrEqual(STREAK.max);
      last = length;
    }
    expect(streakLength(200)).toBeLessThan(streakLength(300));
    expect(streakLength(300)).toBeLessThan(streakLength(500));
    // The clamp bites where the stars actually are: the fastest are cut at the maximum, the slowest are not cut at all.
    const speeds = LAYERS.flatMap((layer) => [layer.speed[0], layer.speed[1]]);
    expect(streakLength(Math.max(...speeds))).toBe(STREAK.max);
    expect(streakLength(Math.min(...speeds))).toBeCloseTo(Math.min(...speeds) * SHUTTER, 9);
  });

  it("fades from nothing at the tail to full ink at the head, never brighter behind than ahead", () => {
    expect(TAIL_STOPS[0]).toEqual([0, 0]);
    expect(TAIL_STOPS.at(-1)).toEqual([1, 1]);
    for (let i = 1; i < TAIL_STOPS.length; i++) {
      expect(TAIL_STOPS[i][0]).toBeGreaterThan(TAIL_STOPS[i - 1][0]);
      expect(TAIL_STOPS[i][1]).toBeGreaterThan(TAIL_STOPS[i - 1][1]);
    }
  });

  it("follows the speed factor: stretched at the peak, shorter as the field slows, and nothing at all at a standstill", () => {
    const field = createStarField();
    const cruise = field.warp(5, 1);
    for (const factor of [0, 0.25, 0.5, 1, SPEED.max]) {
      for (const star of field.warp(5, factor)) {
        const base = streakLength(star.speed);
        expect(star.length).toBeCloseTo(base * factor, 9);
        expect(star.x - star.tail).toBeCloseTo(star.length, 9);
      }
    }
    const mean = (stars: Star[]) => stars.reduce((sum, s) => sum + s.length, 0) / stars.length;
    expect(mean(field.warp(5, SPEED.max)) / mean(cruise)).toBeCloseTo(SPEED.max, 6);
    expect(field.warp(5, 0).every((star) => star.length === 0)).toBe(true);
    // A star is never longer than the maximum at a speed factor of 1, times how much faster than that the field is going.
    for (const star of field.warp(5, SPEED.max)) expect(star.length).toBeLessThanOrEqual(STREAK.max * SPEED.max + 1e-9);
  });

  it("is a point when slow: the point grows as the streak shrinks, and is the whole star at a standstill", () => {
    const field = createStarField();
    const at = (factor: number) => field.warp(5, factor)[0];
    expect(at(1).point).toBe(0);
    expect(at(SPEED.max).point).toBe(0);
    expect(at(REST_SPEED).point).toBeCloseTo(0, 9);
    expect(at(0).point).toBe(POINT);
    expect(at(0).length).toBe(0);
    let last = Infinity;
    for (let factor = 0; factor <= 1.0001; factor += 0.02) {
      const { point } = at(factor);
      expect(point).toBeLessThanOrEqual(last + 1e-12);
      last = point;
    }
    // Drawn from its head back by the streak or the point, whichever is longer; a point is thicker than a thin streak.
    const rest = at(0);
    expect(reach(rest)).toBe(POINT);
    expect(pointThickness(rest)).toBeGreaterThanOrEqual(rest.width);
    expect(pointThickness(rest)).toBeLessThan(rest.point);
  });
});

describe("the layers", () => {
  it("are three depths: far is many, thin, dim and slow; near is few, thick, bright and fast", () => {
    expect(LAYERS.map((layer) => layer.name)).toEqual(["far", "mid", "near"]);
    const [far, mid, near] = LAYERS;
    expect(far.count).toBeGreaterThan(mid.count);
    expect(mid.count).toBeGreaterThan(near.count);
    for (const key of ["speed", "width", "alpha"] as const) {
      expect(far[key][1]).toBeLessThanOrEqual(mid[key][0]);
      expect(mid[key][1]).toBeLessThanOrEqual(near[key][0]);
    }
    expect(STAR_COUNT).toBe(far.count + mid.count + near.count);
    // A pool deep enough for the peak to saturate the bridge: 1,200 to 1,600 stars (it was 750).
    expect(STAR_COUNT).toBeGreaterThanOrEqual(1200);
    expect(STAR_COUNT).toBeLessThanOrEqual(1600);
    // Thin (0.3 to 0.7 units before the intensity thickens them), fast (about 150 to 700 units a second on the bridge the speeds were tuned on, 125
    // units long, so PACE times that on this one), dim far stars (0.3 to 0.5).
    expect(Math.min(...LAYERS.map((l) => l.width[0]))).toBeGreaterThanOrEqual(0.3);
    expect(Math.max(...LAYERS.map((l) => l.width[1]))).toBeLessThanOrEqual(0.7);
    expect(Math.min(...LAYERS.map((l) => l.speed[0]))).toBeGreaterThanOrEqual(150 * PACE);
    expect(Math.max(...LAYERS.map((l) => l.speed[1]))).toBeLessThanOrEqual(700 * PACE);
    expect(far.alpha[0]).toBeGreaterThanOrEqual(0.3);
    expect(far.alpha[1]).toBeLessThanOrEqual(0.55);
    // Only the nearest stars have a glow, and it is faint.
    expect(LAYERS.map((layer) => layer.glow)).toEqual([false, false, true]);
    expect(GLOW.alpha).toBeLessThan(0.2);
    expect(GLOW.scale).toBeGreaterThan(1);
  });

  it("cross this bridge in the time they crossed the one they were tuned on: PACE is how much longer it is, and every speed and the longest streak are scaled by it", () => {
    expect(PACE).toBeCloseTo(TRAVEL / 125, 12);
    expect(PACE).toBeCloseTo(1.1291, 4);
    // The ranges, as they were written for a bridge of 125 units, and the seconds a star at each end of them takes to cross it.
    const tuned = { far: [150, 250], mid: [250, 430], near: [430, 700] };
    for (const [name, [slow, fast]] of Object.entries(tuned)) {
      const { speed } = layerOf(name);
      expect(TRAVEL / speed[0], `${name} slow end`).toBeCloseTo(125 / slow, 9);
      expect(TRAVEL / speed[1], `${name} fast end`).toBeCloseTo(125 / fast, 9);
    }
    // A streak is as long as the star travels in a shutter, and the longest is scaled with the speeds, so the same share of the bridge.
    expect(STREAK.max / TRAVEL).toBeCloseTo(20 / 125, 12);
  });

  it("cross the bridge in about 0.2 seconds when near and about 0.8 when far, at a speed factor of 1", () => {
    const field = createStarField();
    const crossing = (name: string) => {
      const times = field
        .warp(0)
        .filter((s) => s.layer === name)
        .map((s) => TRAVEL / s.speed);
      return [Math.min(...times), Math.max(...times)];
    };
    const [nearFast] = crossing("near");
    const [, farSlow] = crossing("far");
    expect(nearFast).toBeGreaterThan(0.17);
    expect(nearFast).toBeLessThan(0.3);
    expect(farSlow).toBeGreaterThan(0.5);
    expect(farSlow).toBeLessThan(0.85);
  });
});

describe("the field on its own (the warp clock and a speed, with no story)", () => {
  it("is the same for a seed, and another seed gives another", () => {
    const a = createStarField(11);
    const b = createStarField(11);
    const c = createStarField(12);
    for (const t of [0, 0.5, 3.3, 100]) {
      expect(fingerprint(a.warp(t))).toBe(fingerprint(b.warp(t)));
      expect(fingerprint(a.frame(t))).toBe(fingerprint(b.frame(t)));
    }
    expect(fingerprint(a.warp(3.3))).not.toBe(fingerprint(c.warp(3.3)));
    expect(createStarField().seed).toBe(STAR_SEED);
  });

  it("has one star for every slot, every moment, with ids that stay put", () => {
    const field = createStarField();
    for (const t of [0, 1.7, 60, 12345.6]) {
      for (const stars of [field.warp(t), field.frame(t)]) {
        expect(stars).toHaveLength(STAR_COUNT);
        expect(stars.map((s) => s.id)).toEqual(Array.from({ length: STAR_COUNT }, (_, i) => i));
      }
    }
    // Layers are listed far, mid, near, in their counts.
    for (const layer of LAYERS) expect(field.warp(0).filter((s) => s.layer === layer.name)).toHaveLength(layer.count);
  });

  it("keeps every layer's speeds, sizes and brightness in its range, and every streak as long as its speed says", () => {
    const field = createStarField();
    const speeds = new Map<string, number[]>();
    // Violations are counted, not asserted one by one: there are tens of thousands of stars to check.
    const wrong: string[] = [];
    for (let t = 0; t < 12; t += 0.37) {
      for (const star of field.warp(t)) {
        const layer = layerOf(star.layer);
        const within = (n: number, range: readonly [number, number]) => n >= range[0] && n <= range[1];
        if (!within(star.speed, layer.speed)) wrong.push(`speed ${star.id}`);
        if (!within(star.width, layer.width)) wrong.push(`width ${star.id}`);
        if (!within(star.alpha, layer.alpha)) wrong.push(`alpha ${star.id}`);
        if (star.glow !== layer.glow) wrong.push(`glow ${star.id}`);
        if (Math.abs(star.length - streakLength(star.speed)) > 1e-9) wrong.push(`length ${star.id}`);
        if (Math.abs(star.x - star.tail - star.length) > 1e-9) wrong.push(`tail ${star.id}`);
        // Inside the bridge, whole, even thickened as far as the intensity thickens it: never half cut by the top or the bottom.
        const half = (star.width * (1 + EXPOSURE.thicken)) / 2;
        if (star.y - half < BRIDGE.y - 1e-9 || star.y + half > BRIDGE.y + BRIDGE.height + 1e-9) wrong.push(`height ${star.id}`);
        speeds.set(star.layer, speeds.get(star.layer) ?? []);
        speeds.get(star.layer)!.push(star.speed);
      }
    }
    expect(wrong.slice(0, 5)).toEqual([]);
    // Each layer really uses its range, so the depth is there to see.
    for (const layer of LAYERS) {
      const all = speeds.get(layer.name)!;
      expect(Math.min(...all)).toBeLessThan(mix(layer.speed, 0.15));
      expect(Math.max(...all)).toBeGreaterThan(mix(layer.speed, 0.85));
    }
  });

  it("makes a faster star a thicker one, within a layer", () => {
    const near = createStarField().warp(0).filter((s) => s.layer === "near");
    const [slow, fast] = [...near].sort((a, b) => a.speed - b.speed).filter((_, i, all) => i === 0 || i === all.length - 1);
    expect(fast.speed).toBeGreaterThan(slow.speed);
    expect(fast.width).toBeGreaterThan(slow.width);
    expect(fast.length).toBeGreaterThanOrEqual(slow.length);
  });

  it("spreads the heights uniformly across the bridge: no lanes, no gaps", () => {
    const field = createStarField();
    const bands = 8;
    const counts = new Array<number>(bands).fill(0);
    let total = 0;
    for (let t = 2; t < 80; t += 0.37) {
      for (const star of live(field.warp(t))) {
        counts[Math.min(bands - 1, Math.floor(((star.y - BRIDGE.y) / BRIDGE.height) * bands))]++;
        total++;
      }
    }
    for (const count of counts) expect(Math.abs(count / total - 1 / bands)).toBeLessThan(0.012);
    // And they are not lined up: many different heights in one frame, none shared by a pile of stars.
    const rows = new Map<number, number>();
    for (const star of field.warp(5)) rows.set(Math.round(star.y * 100), (rows.get(Math.round(star.y * 100)) ?? 0) + 1);
    expect(rows.size).toBeGreaterThan(STAR_COUNT / 4);
  });

  it("has no slant: a star's height tells nothing about where along the bridge it is", () => {
    const field = createStarField();
    const xs: number[] = [];
    const ys: number[] = [];
    for (let t = 2; t < 40; t += 0.29) {
      for (const star of live(field.warp(t))) {
        xs.push(star.x);
        ys.push(star.y);
      }
    }
    const mean = (values: number[]) => values.reduce((sum, v) => sum + v, 0) / values.length;
    const [mx, my] = [mean(xs), mean(ys)];
    let cov = 0;
    let vx = 0;
    let vy = 0;
    for (let i = 0; i < xs.length; i++) {
      cov += (xs[i] - mx) * (ys[i] - my);
      vx += (xs[i] - mx) ** 2;
      vy += (ys[i] - my) ** 2;
    }
    // Pearson's r: a slanted field would lean to one side of zero.
    expect(Math.abs(cov / Math.sqrt(vx * vy))).toBeLessThan(0.02);
    // A star is a head x, a tail x and one y: there is no second height for it to lean towards.
    expect(Object.keys(field.warp(0)[0]).filter((key) => /^y/.test(key))).toEqual(["y"]);
  });

  it("starts every star at the left edge and retires it past the right edge, and only there", () => {
    const field = createStarField();
    const dt = 1 / 240;
    // At the fastest the field goes, when the streaks are longest: a trip lasts exactly until the tail is past the right edge.
    let previous = field.warp(0, SPEED.max);
    let retired = 0;
    let emitted = 0;
    let moved = 0;
    // Violations are counted, not asserted one by one: there are hundreds of thousands of moments to check.
    const wrong: string[] = [];
    const near = (a: number, b: number, tolerance = 1e-6) => Math.abs(a - b) <= tolerance;
    for (let i = 1; i <= 240 * 2; i++) {
      const now = field.warp(i * dt, SPEED.max);
      for (let index = 0; index < now.length; index++) {
        const star = now[index];
        const before = previous[index];
        // Always between the two edges: the head is out from under the left block, the tail is not past the right.
        if (star.x < EDGE.left || star.tail > EDGE.right + 1e-9 || star.x > EDGE.right + star.length + 1e-9) wrong.push(`outside ${star.id}@${i}`);
        if (star.trip === before.trip) {
          // The same star moves right, by its speed (a star not yet emitted waits at the left edge).
          if (star.live && !near(star.x - before.x, star.speed * dt)) wrong.push(`step ${star.id}@${i}`);
          if (!star.live && star.x !== EDGE.left) wrong.push(`waiting ${star.id}@${i}`);
          moved++;
        } else {
          // A new star: it starts at the left edge (its head within one step of it, its tail still under the left block),
          // and the old one had left at the right edge (its tail within one step of it), unless it was never there.
          if (star.trip !== before.trip + 1) wrong.push(`trip ${star.id}@${i}`);
          if (star.x - EDGE.left > star.speed * dt + 1e-9 || star.x < EDGE.left || star.tail >= EDGE.left) wrong.push(`spawn ${star.id}@${i}`);
          if (before.live) {
            if (EDGE.right - before.tail > before.speed * dt + 1e-9 || before.tail > EDGE.right + 1e-9) wrong.push(`retire ${star.id}@${i}`);
            retired++;
          } else {
            emitted++;
          }
        }
      }
      previous = now;
    }
    expect(wrong.slice(0, 5)).toEqual([]);
    expect(moved).toBeGreaterThan(100_000);
    // Every slot emitted its first star within the first trip, and over two seconds a lot of stars made their trip.
    expect(emitted).toBe(STAR_COUNT);
    expect(retired).toBeGreaterThan(STAR_COUNT);
  });

  it("gives a retired star's slot a new height and brightness, not a copy of the last", () => {
    const field = createStarField();
    const slot = field.warp(0).find((s) => s.layer === "near")!;
    const period = (TRAVEL + slot.length * SPEED.max) / slot.speed;
    const ys = new Set<number>();
    for (let trip = 0; trip < 12; trip++) ys.add(field.warp(trip * period + 0.0001).find((s) => s.id === slot.id)!.y);
    expect(ys.size).toBeGreaterThan(8);
  });

  it("keeps the count steady over a long run once it is full: no leaks, no bursts", () => {
    const field = createStarField();
    const dt = 1 / 30;
    // The number of stars with their head in the bridge changes only as stars cross, and it hovers around what the layers say.
    const share = (speed: number) => TRAVEL / (TRAVEL + streakLength(speed) * SPEED.max);
    const expectedInside = LAYERS.reduce((sum, layer) => {
      const mean = [0, 0.25, 0.5, 0.75, 1].reduce((acc, u) => acc + share(mix(layer.speed, u)), 0) / 5;
      return sum + layer.count * mean;
    }, 0);
    let min = Infinity;
    let max = -Infinity;
    let highestTrip = 0;
    let wrongLength = 0;
    let notLive = 0;
    const steps = 30 * 45; // three quarters of a minute
    for (let i = 0; i < steps; i++) {
      const time = i * dt;
      const stars = field.warp(time);
      if (stars.length !== STAR_COUNT) wrongLength++; // nothing leaks and nothing is added
      // The first trips take about a second of warp time; from then on every slot has a star on the way.
      if (time > 1.5) notLive += stars.filter((star) => !star.live).length;
      let inside = 0;
      for (const star of stars) {
        if (star.x <= EDGE.right) inside++;
        if (star.trip > highestTrip) highestTrip = star.trip;
      }
      if (time > 1.5) {
        min = Math.min(min, inside);
        max = Math.max(max, inside);
      }
    }
    expect(wrongLength).toBe(0);
    expect(notLive).toBe(0);
    expect(expectedInside).toBeGreaterThan(STAR_COUNT * 0.6);
    // Never a burst or a drought: within a tenth of the expected figure.
    expect(min).toBeGreaterThan(expectedInside * 0.9);
    expect(max).toBeLessThan(expectedInside * 1.1);
    // The stars did cycle (trips ran into the hundreds), and the last frame is as full as the first.
    expect(highestTrip).toBeGreaterThan(100);
    expect(field.warp(45)).toHaveLength(STAR_COUNT);
  });

  it("spreads the stars along the bridge as evenly as across it", () => {
    const field = createStarField();
    const bands = 5;
    const counts = new Array<number>(bands).fill(0);
    let total = 0;
    for (let t = 2; t < 60; t += 0.43) {
      for (const star of field.warp(t)) {
        // Where the streak's middle is, if it is in the bridge at all.
        const middle = Math.min(Math.max(star.x - star.length / 2, EDGE.left), EDGE.right);
        counts[Math.min(bands - 1, Math.floor(((middle - EDGE.left) / TRAVEL) * bands))]++;
        total++;
      }
    }
    // The two ends are a little lighter (a star there is only partly in view), but none is empty or crowded.
    for (const count of counts) expect(count / total).toBeGreaterThan(0.1);
    for (const count of counts) expect(count / total).toBeLessThan(0.3);
  });

  it("starts empty: no star exists at a warp clock of 0, and each slot's first star is the first trip that begins after it", () => {
    const field = createStarField();
    expect(live(field.warp(0))).toHaveLength(0);
    expect(shown(field.warp(0))).toHaveLength(0);
    // A star waiting for its first trip is at the mouth, and the first trip begins at the left edge.
    let firstSeen = 0;
    for (const star of field.warp(0)) expect(star.x).toBe(EDGE.left);
    const longest = Math.max(...field.warp(0).map((s) => (TRAVEL + s.length * SPEED.max) / s.speed));
    for (const tau of times(0, longest + 0.01, 0.01)) {
      const stars = field.warp(tau);
      firstSeen = Math.max(firstSeen, live(stars).length);
      for (const star of live(stars)) expect(star.trip).toBeGreaterThanOrEqual(1);
    }
    // Every slot has begun by one trip of the slowest star.
    expect(firstSeen).toBe(STAR_COUNT);
    expect(live(field.warp(longest + 0.01))).toHaveLength(STAR_COUNT);
  });

  it("lets a trip out only if the density says so where it began, with the same answer every time it is asked", () => {
    const field = createStarField();
    // Nothing let out: no star is live, however long the field has run. Everything let out: as the field on its own.
    expect(live(field.warp(40, 1, () => 0))).toHaveLength(0);
    expect(fingerprint(field.warp(40, 1, () => 1))).toBe(fingerprint(field.warp(40, 1)));
    // Half let out: about half of the slots, and a trip's answer does not change as the field runs on.
    const half = (tau: number) => (tau > 0 ? 0.5 : 0);
    const share = live(field.warp(40, 1, half)).length / STAR_COUNT;
    expect(share).toBeGreaterThan(0.45);
    expect(share).toBeLessThan(0.55);
    const answers = new Map<number, boolean>();
    for (const tau of times(5, 7, 0.04)) {
      for (const star of field.warp(tau, 1, half)) {
        const key = star.id * 1000 + star.trip;
        if (star.trip >= 1 && answers.has(key)) expect(star.live, `${star.id}/${star.trip}`).toBe(answers.get(key));
        answers.set(key, star.live);
      }
    }
    expect(answers.size).toBeGreaterThan(STAR_COUNT);
  }, 20_000);
});

describe("the turn's timeline", () => {
  it("is about eight and a half seconds, in the shape: calm, build, peak, delivery, rest", () => {
    expect(CYCLE).toBe(8.4);
    expect(CYCLE).toBeGreaterThanOrEqual(8);
    expect(CYCLE).toBeLessThanOrEqual(8.5);
    expect(PHASES.map((phase) => [phase.name, phase.from, phase.to])).toEqual([
      ["calm", 0, 0.8],
      ["build", 0.8, 5.5],
      ["peak", 5.5, 6.5],
      ["delivery", 6.5, 7.8],
      ["rest", 7.8, 8.4],
    ]);
    // In order, each beginning where the one before it ends, and the last ends the turn.
    for (let i = 1; i < PHASES.length; i++) expect(PHASES[i].from).toBe(PHASES[i - 1].to);
    expect(PHASES.at(-1)!.to).toBe(CYCLE);
    expect(REST).toBeCloseTo(CYCLE - TIMES.dark, 12);
    expect(REST).toBeGreaterThan(0.4);
    expect(REST).toBeLessThan(1);
    // The beats: intensity is full before the cut, the last stars enter the right block in the delivery, and all is dark after it.
    expect(TIMES.full).toBeGreaterThan(TIMES.peak);
    expect(TIMES.full).toBeLessThan(TIMES.cut);
    expect(TIMES.flare).toBeGreaterThan(TIMES.cut);
    expect(TIMES.flare).toBeLessThan(TIMES.dark);
  });

  it("names the phase it is in, and goes round with the loop", () => {
    expect(phaseAt(0)).toBe("calm");
    expect(phaseAt(0.79)).toBe("calm");
    expect(phaseAt(0.8)).toBe("build");
    expect(phaseAt(3)).toBe("build");
    expect(phaseAt(5.5)).toBe("peak");
    expect(phaseAt(6.4)).toBe("peak");
    expect(phaseAt(6.5)).toBe("delivery");
    expect(phaseAt(7.7)).toBe("delivery");
    expect(phaseAt(7.8)).toBe("rest");
    expect(phaseAt(8.39)).toBe("rest");
    expect(phaseAt(CYCLE)).toBe("calm");
    expect(phaseAt(CYCLE + 3)).toBe("build");
    expect(phaseAt(Number.NaN)).toBe("calm");
    expect(phaseAt(-4)).toBe("calm");
    expect(turnTime(CYCLE + 1)).toBeCloseTo(1, 9);
    expect(turnTime(Number.POSITIVE_INFINITY)).toBe(0);
  });
});

describe("where the first turn starts", () => {
  const field = createStarField();

  it("is 2.5 to 3 seconds in, which is the build with a stream already running: not the calm, and a long way short of the peak", () => {
    expect(START_OFFSET).toBeGreaterThanOrEqual(2.5);
    expect(START_OFFSET).toBeLessThanOrEqual(3);
    expect(phaseAt(START_OFFSET)).toBe("build");
    expect(START_OFFSET).toBeGreaterThan(TIMES.build);
    expect(START_OFFSET).toBeLessThan(TIMES.peak - 2);
    // It is inside a turn, so the loop's wrap is a time and not a place: the first turn's wrap is the same wrap as every turn's.
    expect(turnTime(START_OFFSET)).toBe(START_OFFSET);
    expect(turnTime(START_OFFSET + (CYCLE - START_OFFSET))).toBe(0);
  });

  it("opens on stars already in flight: a stream of streaks across the bridge, where the calm has a handful of dots", () => {
    const calm = shown(field.frame(0.4)).length;
    const first = shown(field.frame(START_OFFSET));
    expect(first.length).toBeGreaterThan(100);
    expect(first.length).toBeGreaterThan(10 * calm);
    // They are spread along the bridge and not all at the mouth, a good share of them are streaks and not dots, and the left block
    // is already glowing.
    const xs = first.map((star) => star.x - EDGE.left);
    expect(Math.max(...xs)).toBeGreaterThan(0.7 * TRAVEL);
    expect(xs.filter((x) => x > 0.5 * TRAVEL).length).toBeGreaterThan(20);
    expect(first.filter((star) => star.length > 5).length).toBeGreaterThan(0.25 * first.length);
    expect(glowAt("from", START_OFFSET)).toBeGreaterThan(0.1);
    expect(intensityAt(START_OFFSET)).toBeGreaterThan(0.2);
  });

  it("is a moment of the story and not a state of its own: the way in is as smooth as the story, and the frame is the same one the full turn shows", () => {
    // The picture is a function of the time alone, so starting there shows exactly the full turn's frame there, whatever came before.
    expect(fingerprint(createStarField().frame(START_OFFSET))).toBe(fingerprint(field.frame(START_OFFSET + CYCLE)));
    expect(fingerprint(createStarField().frame(START_OFFSET))).toBe(fingerprint(field.frame(START_OFFSET)));
    // No star, and no glow, jumps going on from it: at 120 frames a second every star moves smoothly, and the intensity has no step.
    const step = 1 / 120;
    const [a, b] = [field.frame(START_OFFSET), field.frame(START_OFFSET + step)];
    for (let i = 0; i < a.length; i++) {
      if (a[i].trip !== b[i].trip) continue;
      expect(Math.abs(b[i].x - a[i].x), `${i}`).toBeLessThan(a[i].speed * speedAt(START_OFFSET + step) * step * 1.05 + 1e-9);
      expect(Math.abs(b[i].alpha - a[i].alpha)).toBeLessThan(0.01);
    }
    expect(Math.abs(intensityAt(START_OFFSET + step) - intensityAt(START_OFFSET))).toBeLessThan(0.01);
  });
});

describe("the intensity I(t)", () => {
  /** Two turns, so the wrap is inside it. */
  const loop = (t: number) => intensityAt(turnTime(t));

  it("is 0 at both ends of the turn, stays in [0, 1], and is 0 for the whole rest", () => {
    expect(intensityAt(0)).toBe(0);
    expect(intensityAt(CYCLE)).toBe(0);
    for (const t of times(0, CYCLE, 0.005)) {
      expect(intensityAt(t)).toBeGreaterThanOrEqual(0);
      expect(intensityAt(t)).toBeLessThanOrEqual(1);
    }
    for (const t of times(TIMES.dark, CYCLE, 0.01)) expect(intensityAt(t)).toBe(0);
    // Time that is not a time is no time at all.
    expect(intensityAt(-5)).toBe(0);
    expect(intensityAt(Number.NaN)).toBe(0);
  });

  it("is continuous across the whole loop, wrap included: no step, whatever the side it is approached from", () => {
    // The steepest it ever gets is the build's, about 0.85 a second; at 2000 samples a second that is under 0.0006 a sample.
    expect(biggestStep(loop, 0, 2 * CYCLE, 1 / 2000)).toBeLessThan(0.001);
    expect(intensityAt(CYCLE - 1e-9)).toBeCloseTo(intensityAt(0), 9);
    expect(loop(CYCLE)).toBe(loop(0));
    expect(loop(CYCLE - 1e-6)).toBeCloseTo(loop(CYCLE + 1e-6), 5);
    // And so is everything that is a function of it: the speed, the density, the lift, the thickness and the bloom.
    for (const f of [speedAt, densityAt, liftAt, thickAt, bloomAt]) {
      expect(f(CYCLE - 1e-9), f.name).toBeCloseTo(f(0), 6);
      // The steepest is the density's taper, 5 a second: under 0.003 a sample.
      expect(biggestStep((t) => f(turnTime(t)), 0, 2 * CYCLE, 1 / 2000), f.name).toBeLessThan(0.003);
    }
  });

  it("calms into a trickle, builds on a hard ease-in with the energy piling up late, holds at 1, and falls to 0", () => {
    // Calm: from nothing to a trickle, and the trickle is small.
    expect(intensityAt(TIMES.build)).toBeCloseTo(CALM, 9);
    expect(CALM).toBeGreaterThan(0.05);
    expect(CALM).toBeLessThan(0.15);
    expect(rises(intensityAt, 0, TIMES.full)).toBe(true);
    // Build: slow at first (a fifth of the way in, hardly more than the trickle), most of the climb in the last third.
    const climbed = (t: number) => (intensityAt(t) - CALM) / (1 - CALM);
    expect(climbed(TIMES.build + 0.2 * (TIMES.full - TIMES.build))).toBeLessThan(0.1);
    expect(climbed(TIMES.build + 0.5 * (TIMES.full - TIMES.build))).toBeLessThan(0.4);
    expect(climbed(TIMES.build + (2 / 3) * (TIMES.full - TIMES.build))).toBeGreaterThan(0.5);
    expect(climbed(TIMES.build + (2 / 3) * (TIMES.full - TIMES.build))).toBeLessThan(0.8);
    // The climb keeps steepening to two thirds of the way, and eases into the top with no speed left.
    const rate = (t: number) => slope(intensityAt, t);
    expect(rate(1.5)).toBeLessThan(rate(2.5));
    expect(rate(2.5)).toBeLessThan(rate(3.5));
    expect(rate(3.5)).toBeLessThan(rate(4.3));
    expect(rate(5.5)).toBeLessThan(rate(4.3));
    expect(Math.abs(rate(TIMES.full - 1e-3))).toBeLessThan(0.01);
    // The peak is at 1: nearly there as it begins, and held from Full until the last stars are in.
    expect(intensityAt(TIMES.peak)).toBeGreaterThan(0.9);
    for (const t of times(TIMES.full, TIMES.flare, 0.01)) expect(intensityAt(t)).toBe(1);
    expect(intensityAt(TIMES.cut)).toBe(1);
    // Then it falls, smoothly, to nothing by the end of the delivery, and stays there.
    expect(falls(intensityAt, TIMES.flare, CYCLE)).toBe(true);
    expect(intensityAt(TIMES.dark)).toBe(0);
  });

  it("is smooth where its pieces meet: no kink in how it changes at any beat of the story", () => {
    for (const beat of [TIMES.build, TIMES.full, TIMES.flare, TIMES.dark]) {
      expect(Math.abs(slope(intensityAt, beat)), `${beat}`).toBeLessThan(0.01);
    }
    expect(Math.abs(slope(intensityAt, 1e-3, 1e-4))).toBeLessThan(0.02);
  });
});

describe("the speed factor s(t) and the warp clock tau(t)", () => {
  const grid = times(0, CYCLE, 1 / 2000);

  it("is linear in I: a slow trickle at the start, the fastest at the peak, and back to the trickle by the end", () => {
    expect(speedAt(0)).toBe(SPEED.min);
    expect(speedAt(CYCLE)).toBe(SPEED.min);
    expect(speedAt(TIMES.full)).toBe(SPEED.max);
    for (const t of times(0, CYCLE, 0.05)) expect(speedAt(t)).toBeCloseTo(SPEED.min + (SPEED.max - SPEED.min) * intensityAt(t), 12);
    for (const t of grid) {
      expect(speedAt(t)).toBeGreaterThanOrEqual(SPEED.min);
      expect(speedAt(t)).toBeLessThanOrEqual(SPEED.max);
    }
    // Slow enough at the start for the stars to be points, and well past a speed factor of 1 at the peak.
    expect(SPEED.min).toBeLessThan(REST_SPEED / 2);
    expect(SPEED.max).toBeGreaterThan(1.2);
    expect(SPEED.max).toBeLessThanOrEqual(2);
  });

  it("only goes up through the build, and keeps accelerating until two thirds of the way", () => {
    expect(rises(speedAt, 0, TIMES.full, 0.001)).toBe(true);
    expect(rises(speedAt, TIMES.build, TIMES.peak, 0.001)).toBe(true);
    const rate = (t: number) => slope(speedAt, t);
    expect(rate(2)).toBeLessThan(rate(3));
    expect(rate(3)).toBeLessThan(rate(4));
    expect(speedAt(TIMES.peak)).toBeGreaterThan(0.9 * SPEED.max);
  });

  it("makes a warp clock that never decreases, is continuous, and is the integral of the speed", () => {
    expect(warpClock(0)).toBe(0);
    let last = 0;
    for (const t of grid) {
      const tau = warpClock(t);
      // It moves by the speed times the step, and by no more than the fastest speed times it; and it is always moving.
      expect(tau - last).toBeLessThanOrEqual(SPEED.max * (grid[1] - grid[0]) + 1e-12);
      expect(tau).toBeGreaterThanOrEqual(last);
      last = tau;
    }
    for (const t of times(0.01, CYCLE - 0.01, 0.01)) expect(warpClock(t + 0.001)).toBeGreaterThan(warpClock(t));
    // Closed form against a numeric integral of the speed, at the beats of the story.
    let integral = 0;
    const fine = 1 / 10000;
    const beats = [TIMES.build, TIMES.peak, TIMES.full, TIMES.cut, TIMES.flare, TIMES.dark, CYCLE].map((t) => Math.round(t / fine));
    for (let i = 0; i < Math.round(CYCLE / fine); i++) {
      integral += ((speedAt(i * fine) + speedAt((i + 1) * fine)) / 2) * fine;
      if (beats.includes(i + 1)) expect(Math.abs(warpClock((i + 1) * fine) - integral), `${i + 1}`).toBeLessThan(2e-4);
    }
    // Its slope is the speed.
    for (const t of [0.4, 1.2, 2.9, 4.4, 5.8, 6.2, 7.2, 7.6]) expect(slope(warpClock, t, 1e-5)).toBeCloseTo(speedAt(t), 4);
  });

  it("reads TAU_END at the end of the turn and TAU_CUT at the cut, and holds there for a time past the turn", () => {
    expect(warpClock(CYCLE)).toBeCloseTo(TAU_END, 12);
    expect(warpClock(CYCLE + 100)).toBe(warpClock(CYCLE));
    expect(warpClock(-1)).toBe(0);
    expect(warpClock(Number.NaN)).toBe(0);
    expect(TAU_CUT).toBe(warpClock(TIMES.cut));
    expect(TAU_CUT).toBeLessThan(TAU_END);
    // A few trips of a mid star in all: the story is a long run, not a hop.
    expect(TAU_END).toBeGreaterThan(5);
    expect(TAU_END).toBeLessThan(8);
  });
});

describe("the density: how much of the pool is let out", () => {
  it("is 0 at the start, rises with the intensity through the whole build, and is 1 at the peak", () => {
    expect(densityAt(0)).toBe(0);
    expect(rises(densityAt, 0, TIMES.cut - DENSITY.taper)).toBe(true);
    expect(rises(densityAt, TIMES.build, TIMES.peak)).toBe(true);
    // A trickle in the calm (there is something to see), and far from full while the build is young.
    expect(densityAt(TIMES.build)).toBeGreaterThan(0.02);
    expect(densityAt(TIMES.build)).toBeLessThan(0.1);
    expect(densityAt(3)).toBeLessThan(0.25);
    // Piling up late: less than a third at the midpoint of the build, nearly all of it by the peak, all of it at Full.
    expect(densityAt((TIMES.build + TIMES.full) / 2)).toBeLessThan(0.4);
    expect(densityAt(TIMES.peak)).toBeGreaterThan(0.85);
    expect(densityAt(TIMES.full)).toBe(1);
    for (const t of times(TIMES.full, TIMES.cut - DENSITY.taper, 0.01)) expect(densityAt(t)).toBe(1);
    for (const t of times(0, TIMES.cut, 0.01)) {
      expect(densityAt(t)).toBeGreaterThanOrEqual(0);
      expect(densityAt(t)).toBeLessThanOrEqual(1);
    }
  });

  it("thins to nothing over the taper before the cut, so the tail of the stream is a fade, and is 0 from the cut to the end", () => {
    expect(falls(densityAt, TIMES.cut - DENSITY.taper, TIMES.cut)).toBe(true);
    expect(densityAt(TIMES.cut)).toBe(0);
    expect(densityAt(TIMES.cut - DENSITY.taper / 2)).toBeCloseTo(0.5, 2);
    for (const t of times(TIMES.cut, CYCLE, 0.01)) expect(densityAt(t)).toBe(0);
    // The taper's steepest is 1.5 over its length, 5 a second: under 0.003 a sample at 2000 samples a second. No step.
    expect(biggestStep(densityAt, 0, CYCLE, 1 / 2000)).toBeLessThan(0.003);
  });

  it("is read by the warp clock where a trip begins: the same number as at the moment the clock reads that, and 0 from the cut", () => {
    for (const t of times(0.1, TIMES.cut - 0.01, 0.07)) expect(Math.abs(densityAtTau(warpClock(t)) - densityAt(t)), `${t}`).toBeLessThan(2e-3);
    expect(densityAtTau(0)).toBe(0);
    expect(densityAtTau(-3)).toBe(0);
    expect(densityAtTau(Number.NaN)).toBe(0);
    expect(densityAtTau(TAU_CUT)).toBe(0);
    for (const tau of [TAU_CUT + 1e-9, TAU_CUT + 0.5, TAU_END, 1e6]) expect(densityAtTau(tau)).toBe(0);
    let last = 0;
    for (const tau of times(0, TAU_CUT * 0.7, 0.003)) {
      expect(densityAtTau(tau)).toBeGreaterThanOrEqual(last - 1e-9);
      last = densityAtTau(tau);
    }
  });
});

describe("the exposure and the bloom", () => {
  it("lift every star's brightness and thicken every star with the intensity, from nothing, and bloom grows with it", () => {
    for (const f of [liftAt, bloomAt]) {
      expect(f(0)).toBe(0);
      expect(f(CYCLE)).toBe(0);
      expect(rises(f, 0, TIMES.full), f.name).toBe(true);
      expect(f(TIMES.full)).toBeGreaterThan(0);
      for (const t of times(TIMES.dark, CYCLE, 0.05)) expect(f(t)).toBe(0);
    }
    expect(thickAt(0)).toBe(1);
    expect(thickAt(CYCLE)).toBe(1);
    expect(rises(thickAt, 0, TIMES.full)).toBe(true);
    expect(liftAt(TIMES.full)).toBeCloseTo(EXPOSURE.lift, 12);
    expect(thickAt(TIMES.full)).toBeCloseTo(1 + EXPOSURE.thicken, 12);
    expect(bloomAt(TIMES.full)).toBe(1);
    // A little brighter and a touch thicker: not a different star.
    expect(EXPOSURE.lift).toBeLessThanOrEqual(0.5);
    expect(EXPOSURE.thicken).toBeLessThanOrEqual(0.4);
    // The bloom is later than the intensity (a power above 1): it piles up at the end.
    expect(bloomAt(3)).toBeLessThan(intensityAt(3));
  });

  it("makes the bloom out of two soft copies of the star layer, a quarter and a sixteenth the canvas's size, the wider one the stronger", () => {
    expect(BLOOM.map((pass) => pass.divisor)).toEqual([4, 16]);
    expect(BLOOM[1].gain).toBeGreaterThan(BLOOM[0].gain);
    for (const pass of BLOOM) {
      expect(pass.gain).toBeGreaterThan(0);
      expect(pass.gain).toBeLessThan(1);
    }
  });
});

describe("the story's stars", () => {
  const field = createStarField();

  it("are none at t = 0: the bridge starts empty, and a first sparse trickle comes out of the left mouth soon after", () => {
    expect(live(field.frame(0))).toHaveLength(0);
    expect(shown(field.frame(0))).toHaveLength(0);
    const first = times(0, 2, 0.005).find((t) => shown(field.frame(t)).length > 0)!;
    expect(first).toBeGreaterThan(0);
    expect(first).toBeLessThan(0.6);
  });

  it("are a sparse, slow trickle of small stars in the calm, all near the mouth, and nearly dots", () => {
    const calm = shown(field.frame(TIMES.build));
    expect(calm.length).toBeGreaterThan(5);
    expect(calm.length).toBeLessThan(0.04 * STAR_COUNT);
    for (const star of calm) {
      expect(star.x - EDGE.left).toBeLessThan(0.4 * TRAVEL);
      expect(star.length).toBeLessThan(5);
      expect(star.point).toBeGreaterThan(0.3 * POINT);
    }
    // Earlier in the calm they are dots: no streak to speak of, and the point is most of the star.
    const dots = shown(field.frame(0.4));
    expect(dots.length).toBeGreaterThan(0);
    for (const star of dots) {
      expect(star.length).toBeLessThan(2);
      expect(star.point).toBeGreaterThan(0.6 * POINT);
    }
    // Slow: it takes the fastest star over half a second to cross, and no star is anywhere near the far edge yet.
    expect(Math.max(...calm.map((star) => star.x))).toBeLessThan(EDGE.left + 0.4 * TRAVEL);
  });

  it("get more numerous through the build, on the density's curve, and saturate the bridge at the peak", () => {
    // Statistically monotone: every quarter second is within a few stars of the last or above it, and every second is well above.
    let last = 0;
    for (const t of times(TIMES.build, TIMES.full, 0.25)) {
      const count = shown(field.frame(t)).length;
      expect(count, `${t}`).toBeGreaterThanOrEqual(last - 0.02 * STAR_COUNT);
      last = count;
    }
    for (const t of times(TIMES.build, TIMES.peak - 1, 1)) expect(shown(field.frame(t + 1)).length).toBeGreaterThan(shown(field.frame(t)).length);
    // Peak density is 1,200 to 1,600 stars in the bridge at once.
    for (const t of times(TIMES.full, TIMES.cut - DENSITY.taper, 0.05)) {
      const count = shown(field.frame(t)).length;
      expect(count, `${t}`).toBeGreaterThanOrEqual(1200);
      expect(count, `${t}`).toBeLessThanOrEqual(1600);
    }
    // And a good deal sparser before: a tenth of that at the midpoint of the build.
    expect(shown(field.frame(3.15)).length).toBeLessThan(0.2 * STAR_COUNT);
  });

  it("are streaks as long as the speed says at every moment, and longer, thicker and brighter as the intensity climbs", () => {
    for (const t of times(0, CYCLE, 0.1)) {
      for (const star of field.frame(t)) expect(star.length).toBeCloseTo(streakLength(star.speed) * speedAt(t), 9);
    }
    const mean = (t: number, pick: (star: Star) => number) => {
      const stars = shown(field.frame(t));
      return stars.reduce((sum, s) => sum + pick(s), 0) / stars.length;
    };
    for (const pick of [(s: Star) => s.length, (s: Star) => s.width, (s: Star) => s.alpha]) {
      expect(mean(2.5, pick)).toBeLessThan(mean(4.2, pick));
      expect(mean(4.2, pick)).toBeLessThan(mean(5.8, pick));
    }
    // The streaks at the peak are many times what the calm's are, and the points are gone.
    expect(mean(5.8, (s) => s.length)).toBeGreaterThan(4 * mean(TIMES.build, (s) => s.length));
    expect(mean(5.8, (s) => s.point)).toBe(0);
    expect(mean(TIMES.build, (s) => s.point)).toBeGreaterThan(0.3);
  });

  it("decide each trip's visibility at its spawn: no star appears or disappears mid-bridge, ever, over a whole turn", () => {
    const dt = 1 / 120;
    const answers = new Map<string, boolean>();
    let previous = field.frame(0);
    const wrong: string[] = [];
    let appeared = 0;
    let vanished = 0;
    for (let i = 1; i <= Math.round(CYCLE / dt); i++) {
      const t = i * dt;
      const now = field.frame(t);
      for (let index = 0; index < now.length; index++) {
        const [star, before] = [now[index], previous[index]];
        // A trip is let out, or not, for its whole life.
        const key = `${star.id}/${star.trip}`;
        if (star.trip >= 1 && answers.has(key) && answers.get(key) !== star.live) wrong.push(`changed ${key}@${t.toFixed(3)}`);
        answers.set(key, star.live);
        const step = star.speed * speedAt(t) * dt;
        // A star that comes into view does so at the left edge, by its head crossing it...
        if (isShown(star) && !isShown(before)) {
          appeared++;
          if (star.x - EDGE.left > step + 1e-9) wrong.push(`appeared ${key}@${t.toFixed(3)} at ${star.x.toFixed(2)}`);
        }
        // ...and one that goes out of view does so at the right edge, by its tail leaving it (or, as its trip ends, a sliver of it).
        if (!isShown(star) && isShown(before)) {
          vanished++;
          if (before.x - reach(before) < EDGE.right - step - 1e-9) wrong.push(`vanished ${key}@${t.toFixed(3)} at ${(before.x - reach(before)).toFixed(2)}`);
        }
      }
      previous = now;
    }
    expect(wrong.slice(0, 5)).toEqual([]);
    expect(appeared).toBeGreaterThan(2500);
    expect(vanished).toBeGreaterThan(2500);
  }, 60_000);

  it("are let out no more after the cut: no trip that begins then is live, and the bridge is empty by the end of the delivery", () => {
    const tripsAtCut = new Map(field.frame(TIMES.cut).map((star) => [star.id, star.trip]));
    for (const t of times(TIMES.cut, CYCLE, 0.01)) {
      for (const star of live(field.frame(t))) expect(star.trip, `${star.id}@${t}`).toBe(tripsAtCut.get(star.id));
    }
    // The ones in flight finish their trip: still stars in the bridge at the cut, fewer a moment on, none by the flare.
    expect(shown(field.frame(TIMES.cut)).length).toBeGreaterThan(200);
    expect(shown(field.frame(TIMES.cut + 0.2)).length).toBeLessThan(shown(field.frame(TIMES.cut)).length);
    const empty = times(TIMES.cut, CYCLE, 0.005).find((t) => shown(field.frame(t)).length === 0)!;
    expect(empty).toBeGreaterThan(TIMES.cut + 0.2);
    expect(empty).toBeLessThanOrEqual(TIMES.flare + 0.1);
    for (const t of times(TIMES.dark, CYCLE, 0.01)) expect(shown(field.frame(t))).toHaveLength(0);
    // They rush: the stream is at full speed to the last of it.
    for (const t of times(TIMES.cut, empty, 0.01)) expect(speedAt(t)).toBeGreaterThan(0.95 * SPEED.max);
    // The last head enters the right block, and the right block's glow is at its strongest, at about the same moment.
    const lastIn = times(TIMES.cut, CYCLE, 0.005).find((t) => !field.frame(t).some((star) => star.live && star.x < EDGE.right && isShown(star)))!;
    expect(Math.abs(lastIn - TIMES.flare)).toBeLessThan(0.1);
  });

  it("have nothing at the wrap: an empty bridge on both sides of it, and the next turn is the same frame as this one", () => {
    expect(shown(field.frame(CYCLE - 1e-6))).toHaveLength(0);
    expect(shown(field.frame(0))).toHaveLength(0);
    expect(fingerprint(field.frame(CYCLE))).toBe(fingerprint(field.frame(0)));
    expect(fingerprint(field.frame(4 + CYCLE))).toBe(fingerprint(field.frame(4)));
    expect(fingerprint(field.frame(4 + 3 * CYCLE))).toBe(fingerprint(field.frame(4)));
    // Brightness, thickness and speed are at their calm values on both sides.
    for (const t of [0, CYCLE - 1e-6]) {
      expect(liftAt(t)).toBeCloseTo(0, 6);
      expect(thickAt(t)).toBeCloseTo(1, 6);
      expect(speedAt(t)).toBeCloseTo(SPEED.min, 6);
    }
  });

  it("change smoothly: from frame to frame at 120 a second no star's place, length, point, thickness or brightness jumps", () => {
    const dt = 1 / 120;
    let previous = field.frame(0);
    const wrong: string[] = [];
    let steps = 0;
    for (let i = 1; i <= Math.round(CYCLE / dt); i++) {
      const t = i * dt;
      const now = field.frame(t);
      for (let index = 0; index < now.length; index++) {
        const [star, before] = [now[index], previous[index]];
        if (star.trip === before.trip) {
          if (Math.abs(star.x - before.x) > star.speed * SPEED.max * dt + 1e-9) wrong.push(`x ${star.id}@${t.toFixed(3)}`);
          if (Math.abs(star.length - before.length) > 0.5 * PACE) wrong.push(`length ${star.id}@${t.toFixed(3)}`);
          if (Math.abs(star.point - before.point) > 0.1) wrong.push(`point ${star.id}@${t.toFixed(3)}`);
          if (Math.abs(star.alpha - before.alpha) > 0.005) wrong.push(`alpha ${star.id}@${t.toFixed(3)}`);
          if (Math.abs(star.width - before.width) > 0.01) wrong.push(`width ${star.id}@${t.toFixed(3)}`);
        }
        steps++;
      }
      previous = now;
    }
    expect(wrong.slice(0, 5)).toEqual([]);
    expect(steps).toBeGreaterThan(1_000_000);
  }, 60_000);

  it("is the same at the same time however the frames came: 30, 60 or 144 a second, forwards or backwards", () => {
    const run = (rate: number, until: number) => {
      const stars = createStarField();
      let last: Star[] = [];
      const steps = Math.round(until * rate);
      for (let i = 0; i <= steps; i++) last = stars.frame(i / rate);
      return fingerprint(last);
    };
    // 4 seconds is a whole number of frames at every rate below, and it is in the middle of the build.
    const at30 = run(30, 4);
    expect(run(60, 4)).toBe(at30);
    expect(run(144, 4)).toBe(at30);
    // And a field that was asked about other times first gives the same frame: nothing is remembered.
    const asked = createStarField();
    asked.frame(99);
    asked.frame(3);
    asked.frame(10.5);
    expect(fingerprint(asked.frame(4))).toBe(at30);
    expect(fingerprint(createStarField().frame(4))).toBe(at30);
    // Time that is not a time is no time at all.
    expect(fingerprint(createStarField().frame(-5))).toBe(fingerprint(createStarField().frame(0)));
    expect(fingerprint(createStarField().frame(Number.NaN))).toBe(fingerprint(createStarField().frame(0)));
  });
});

describe("the glows behind the blocks", () => {
  const all = (f: (name: GlowName, t: number) => void) => GLOW_NAMES.forEach((name) => times(0, CYCLE, 0.01).forEach((t) => f(name, t)));

  it("are four layers, wide ones behind tight ones: each block has a tight glow and a wider, softer bloom", () => {
    expect([...GLOW_NAMES]).toEqual(["fromBloom", "from", "toBloom", "to"]);
    expect(GLOWS.from.side).toBe("from");
    expect(GLOWS.fromBloom.side).toBe("from");
    expect(GLOWS.to.side).toBe("to");
    expect(GLOWS.toBloom.side).toBe("to");
    for (const side of ["from", "to"] as const) {
      const [tight, bloom] = [GLOWS[side], GLOWS[`${side}Bloom` as const]];
      expect(bloom.blur).toBeGreaterThan(2 * tight.blur);
      expect(bloom.peak).toBeLessThan(tight.peak);
      expect(bloom.rise).toBeGreaterThan(tight.rise);
    }
    // There is no glow behind the whole mark: with the bridge open it would light a bar between the blocks.
    expect(Object.keys(GLOWS)).toHaveLength(4);
    expect(Object.keys(HALO)).toEqual(["from", "to"]);
  });

  it("are cut from the mark at the bridge's edges: the left block up to x 137.02, the right block from x 278.158", () => {
    expect(HALO.from).toEqual({ x: -1, y: -1, width: 138.02, height: 96 });
    expect(HALO.to).toEqual({ x: 278.158, y: -1, width: 168.842, height: 96 });
    expect(HALO.from.x + HALO.from.width).toBe(EDGE.left);
    expect(HALO.to.x).toBe(EDGE.right);
    // Both boxes reach to the paint box's far sides, so nothing of a block is cut but at the bridge.
    expect(HALO.from.x).toBe(PAINT.x);
    expect(HALO.to.x + HALO.to.width).toBe(PAINT.x + PAINT.width);
    for (const box of [HALO.from, HALO.to]) {
      expect(box.y).toBe(PAINT.y);
      expect(box.height).toBe(PAINT.height);
    }
    // They do not overlap: the bridge between them has no glow of its own.
    expect(HALO.from.x + HALO.from.width).toBeLessThan(HALO.to.x);
    // Each holds its block whole, as the path draws it, though the right block sits higher than the left one (it reaches y 0, the
    // left one only y 4.06): the boxes are the paint box's whole height, so both blocks are inside, and so is the blur's spread.
    const leftBlock = markPoints.filter(([x]) => x <= EDGE.left);
    const rightBlock = markPoints.filter(([x]) => x >= EDGE.right);
    for (const [box, block] of [[HALO.from, leftBlock], [HALO.to, rightBlock]] as const) {
      expect(box.y).toBeLessThanOrEqual(Math.min(...block.map(([, y]) => y)));
      expect(box.y + box.height).toBeGreaterThanOrEqual(Math.max(...block.map(([, y]) => y)));
    }
    expect(Math.min(...rightBlock.map(([, y]) => y))).toBeLessThan(Math.min(...leftBlock.map(([, y]) => y)));
    for (const name of GLOW_NAMES) {
      const { blur, side } = GLOWS[name];
      const block = side === "from" ? leftBlock : rightBlock;
      // The filter's region reaches 3 spreads past the highest point of its block, whichever block that is.
      expect(glowRegion(name).y, name).toBeLessThanOrEqual(Math.min(...block.map(([, y]) => y)) - 3 * blur);
    }
  });

  it("are soft: the tight glow is seen about a tenth of a block's height (8 to 14 per cent) past the edge, the bloom about three times that, and the blur has room to spread", () => {
    // The blocks' height, from the path: the left block runs from y 4.06 to y 94, the right one from y 0 to y 90.565 (about 90 each).
    const heights = [markPoints.filter(([x]) => x <= EDGE.left), markPoints.filter(([x]) => x >= EDGE.right)].map(
      (block) => Math.max(...block.map(([, y]) => y)) - Math.min(...block.map(([, y]) => y)),
    );
    const BLOCK_HEIGHT = Math.min(...heights);
    expect(BLOCK_HEIGHT).toBeGreaterThan(89);
    expect(BLOCK_HEIGHT).toBeLessThan(91);
    const seen = 1.5 * GLOWS.from.blur;
    expect(seen / BLOCK_HEIGHT).toBeGreaterThanOrEqual(0.08);
    expect(seen / BLOCK_HEIGHT).toBeLessThanOrEqual(0.14);
    expect(GLOWS.fromBloom.blur / GLOWS.from.blur).toBeGreaterThanOrEqual(2.5);
    expect(GLOWS.fromBloom.blur).toBeLessThanOrEqual(24);
    // The filter's region holds its block's box (the cut) and three spreads more on every side, so the blur is never cut short.
    for (const name of GLOW_NAMES) {
      const { side, blur } = GLOWS[name];
      const [box, region] = [HALO[side], glowRegion(name)];
      expect(region.x, name).toBeLessThanOrEqual(box.x - 3 * blur);
      expect(region.y, name).toBeLessThanOrEqual(box.y - 3 * blur);
      expect(region.x + region.width, name).toBeGreaterThanOrEqual(box.x + box.width + 3 * blur);
      expect(region.y + region.height, name).toBeGreaterThanOrEqual(box.y + box.height + 3 * blur);
      // And no more than that: far less of the stage than the whole mark's box, which keeps the work of a blur down.
      expect(region.width * region.height, name).toBeLessThan(0.6 * glowRegionAll(blur));
    }
  });

  it("are set in steps of a hundredth, so a slow glow is not painted again every frame, and the step is out of sight", () => {
    expect(GLOW_STEP).toBe(0.01);
    for (const name of GLOW_NAMES) {
      const frames = times(0, CYCLE, 1 / 60);
      let changes = 0;
      let last = glowOpacity(name, 0);
      for (const t of frames) {
        const value = glowOpacity(name, t);
        // A multiple of the step, within half a step of the curve, never above the glow's own peak by more than that.
        expect(Math.abs(value / GLOW_STEP - Math.round(value / GLOW_STEP)), `${name}@${t}`).toBeLessThan(1e-6);
        expect(Math.abs(value - glowAt(name, t)), `${name}@${t}`).toBeLessThanOrEqual(GLOW_STEP / 2 + 1e-12);
        if (value !== last) changes++;
        last = value;
      }
      // Painted again in a minority of the frames of a turn (there are 504), and not at all at the wrap and through the rest.
      expect(changes, name).toBeLessThan(0.4 * frames.length);
      expect(glowOpacity(name, 0), name).toBe(0);
      expect(glowOpacity(name, CYCLE), name).toBe(0);
      for (const t of times(TIMES.dark, CYCLE, 0.01)) expect(glowOpacity(name, t), `${name}@${t}`).toBe(0);
      // A step is under one grey level of the ink at the brightest edge of a glow (half the glow's opacity, on 244 of ink).
      expect(GLOW_STEP * 0.5 * 244).toBeLessThan(1.5);
    }
    expect(glowOpacity("to", TIMES.flare)).toBeCloseTo(GLOWS.to.peak, 12);
    expect(glowOpacity("toBloom", TIMES.flare)).toBeCloseTo(GLOWS.toBloom.peak, 12);
  });

  it("are in [0, peak], continuous across the whole loop, and 0 at the wrap and through the rest", () => {
    all((name, t) => {
      expect(glowAt(name, t)).toBeGreaterThanOrEqual(0);
      expect(glowAt(name, t)).toBeLessThanOrEqual(GLOWS[name].peak + 1e-12);
    });
    for (const name of GLOW_NAMES) {
      expect(glowAt(name, 0), name).toBe(0);
      expect(glowAt(name, CYCLE), name).toBe(0);
      expect(glowAt(name, CYCLE - 1e-9), name).toBeCloseTo(glowAt(name, 0), 8);
      for (const t of times(TIMES.dark, CYCLE, 0.01)) expect(glowAt(name, t), `${name}@${t}`).toBe(0);
      expect(biggestStep((t) => glowAt(name, turnTime(t)), 0, 2 * CYCLE, 1 / 2000), name).toBeLessThan(0.002);
    }
    expect(glowAt("from", Number.NaN)).toBe(0);
  });

  it("build with the intensity, the left block's first: it is faint in the calm, and stronger than the right's all through the build", () => {
    for (const name of ["from", "fromBloom"] as const) {
      expect(rises((t) => glowAt(name, t), 0, TIMES.cut), name).toBe(true);
      expect(glowAt(name, TIMES.full)).toBeCloseTo(GLOWS[name].peak, 9);
    }
    for (const name of ["to", "toBloom"] as const) expect(rises((t) => glowAt(name, t), 0, TIMES.flare), name).toBe(true);
    // Faint at most in the calm: a few per cent of the way up for the left, and nothing yet for the right.
    expect(glowAt("from", TIMES.build)).toBeLessThan(0.15);
    expect(glowAt("from", TIMES.build)).toBeGreaterThan(0);
    expect(glowAt("to", TIMES.build)).toBeLessThan(0.05);
    for (const t of times(TIMES.build, TIMES.full, 0.1)) expect(glowAt("from", t), `${t}`).toBeGreaterThan(glowAt("to", t));
    // Both get steadily stronger as it climbs.
    for (const t of [2, 3, 4, 5]) {
      expect(glowAt("from", t + 0.5)).toBeGreaterThan(glowAt("from", t));
      expect(glowAt("to", t + 0.5)).toBeGreaterThan(glowAt("to", t));
    }
  });

  it("have the right block's follow the stream a moment behind it, and build to a share of its strength before the last stars enter", () => {
    expect(LAG).toBeGreaterThan(0.2);
    expect(LAG).toBeLessThan(1);
    expect(ARRIVAL).toBeGreaterThan(0.4);
    expect(ARRIVAL).toBeLessThan(0.8);
    // At the cut, intensity has been 1 for a while, and the right block has the arrival's share of its peak.
    expect(glowAt("to", TIMES.cut)).toBeCloseTo(ARRIVAL * GLOWS.to.peak, 6);
    expect(glowAt("toBloom", TIMES.cut)).toBeCloseTo(ARRIVAL * GLOWS.toBloom.peak, 6);
    // And it lags: at any time in the build it is less than the left block's share of the same intensity.
    expect(glowAt("to", 4)).toBeLessThan(GLOWS.to.peak * ARRIVAL * intensityAt(4) ** GLOWS.to.rise + 1e-9);
  });

  it("flare to the right block's strongest as the last stars enter, in the delivery, and not before", () => {
    for (const name of ["to", "toBloom"] as const) {
      const values = times(0, CYCLE, 0.001).map((t) => glowAt(name, t));
      const peak = Math.max(...values);
      const at = values.indexOf(peak) * 0.001;
      expect(peak, name).toBeCloseTo(GLOWS[name].peak, 6);
      expect(at, name).toBeGreaterThanOrEqual(TIMES.cut);
      expect(at, name).toBeLessThanOrEqual(TIMES.dark);
      expect(Math.abs(at - TIMES.flare), name).toBeLessThan(0.01);
      // One smooth swell, no kink at the top: the slope is nothing there.
      expect(Math.abs(slope((t) => glowAt(name, t), TIMES.flare)), name).toBeLessThan(0.05);
      expect(rises((t) => glowAt(name, t), TIMES.cut, TIMES.flare), name).toBe(true);
      expect(falls((t) => glowAt(name, t), TIMES.flare, CYCLE), name).toBe(true);
    }
    // The tight glow at the flare is 0.6 to 0.75, and the right block flares past what the left block ever had.
    expect(GLOWS.to.peak).toBeGreaterThanOrEqual(0.6);
    expect(GLOWS.to.peak).toBeLessThanOrEqual(0.75);
    expect(GLOWS.to.peak).toBeGreaterThan(GLOWS.from.peak);
    expect(GLOWS.toBloom.peak).toBeGreaterThan(GLOWS.fromBloom.peak);
    for (const t of times(0, TIMES.cut, 0.01)) expect(glowAt("to", t)).toBeLessThan(GLOWS.to.peak);
  });

  it("fade smoothly after the delivery: the left block's from the cut, to nothing by the handover; the right block's from the flare, to nothing by Dark", () => {
    expect(HANDOVER).toBeGreaterThan(TIMES.flare);
    expect(HANDOVER).toBeLessThan(TIMES.dark);
    for (const name of ["from", "fromBloom"] as const) {
      expect(falls((t) => glowAt(name, t), TIMES.cut, CYCLE), name).toBe(true);
      expect(glowAt(name, TIMES.cut + 0.3)).toBeLessThan(GLOWS[name].peak);
      expect(glowAt(name, HANDOVER)).toBe(0);
      expect(glowAt(name, TIMES.dark)).toBe(0);
    }
    for (const name of ["to", "toBloom"] as const) {
      expect(glowAt(name, TIMES.flare + 0.3)).toBeLessThan(glowAt(name, TIMES.flare));
      expect(glowAt(name, TIMES.dark)).toBe(0);
    }
    // The left block is dim by the time the right one flares.
    expect(glowAt("from", TIMES.flare)).toBeLessThan(0.5 * GLOWS.from.peak);
  });
});

describe("how bright the bridge is", () => {
  /**
   * The light the stars lay on the bridge, per unit cell, added up and held at 1 like a canvas does (`lighter`): each star's
   * cells under it, times its brightness there (the tail fades from nothing to full), times how much of the cell its
   * thickness covers. The bloom is not in it, and the blocks are 1.
   */
  function coverage(stars: Star[]): number[] {
    // The bridge is not a whole number of units across or high: the last column and row are partly outside it, and count as whole cells.
    const cols = Math.ceil(TRAVEL);
    const rows = Math.ceil(BRIDGE.height);
    const cells = new Array<number>(cols * rows).fill(0);
    const tailAt = (u: number) => {
      for (let i = 1; i < TAIL_STOPS.length; i++) {
        if (u <= TAIL_STOPS[i][0]) {
          const [a, b] = [TAIL_STOPS[i - 1], TAIL_STOPS[i]];
          return a[1] + ((b[1] - a[1]) * (u - a[0])) / (b[0] - a[0]);
        }
      }
      return 1;
    };
    for (const star of stars.filter(isShown)) {
      const [x0, x1] = [Math.max(star.tail, EDGE.left), Math.min(star.x, EDGE.right)];
      const row = clamp(Math.floor(star.y - BRIDGE.y), 0, rows - 1);
      for (let c = Math.floor(x0 - EDGE.left); c < Math.ceil(x1 - EDGE.left); c++) {
        const [from, to] = [EDGE.left + c, EDGE.left + c + 1];
        const overlap = Math.min(x1, to) - Math.max(x0, from);
        if (overlap <= 0 || star.length <= 0) continue;
        cells[row * cols + c] += star.alpha * tailAt((from + 0.5 - star.tail) / star.length) * overlap * Math.min(1, star.width);
      }
    }
    return cells.map((value) => Math.min(1, value));
  }
  const stats = (t: number) => {
    const cells = coverage(createStarField().frame(t));
    const mean = cells.reduce((sum, v) => sum + v, 0) / cells.length;
    const deviation = Math.sqrt(cells.reduce((sum, v) => sum + (v - mean) ** 2, 0) / cells.length);
    return { mean, deviation, dark: cells.filter((v) => v < 0.5).length / cells.length };
  };

  it("climbs through the build to a dense field of racing light at the peak that is not a slab", () => {
    let last = -1;
    for (const t of [1, 2, 3, 4, 5, 5.5]) {
      const { mean } = stats(t);
      expect(mean, `${t}`).toBeGreaterThan(last);
      last = mean;
    }
    expect(stats(1).mean).toBeLessThan(0.02);
    expect(stats(3).mean).toBeLessThan(0.1);
    // At the peak more than half of the bridge is lit by the streaks alone, and the bloom and the thickness the browser adds
    // take it close to the blocks (about nine tenths of them, in a screenshot). It is still made of streaks: gaps, and a
    // wide spread between the cells, which a slab would not have.
    for (const t of [TIMES.full, TIMES.cut - DENSITY.taper]) {
      const { mean, deviation, dark } = stats(t);
      expect(mean, `${t}`).toBeGreaterThan(0.55);
      expect(mean, `${t}`).toBeLessThan(0.9);
      expect(deviation, `${t}`).toBeGreaterThan(0.2);
      expect(dark, `${t}`).toBeGreaterThan(0.15);
    }
    // The stream's tail is a thinning one, then nothing.
    expect(stats(TIMES.cut + 0.1).mean).toBeLessThan(0.4 * stats(TIMES.full).mean);
    expect(stats(TIMES.flare + 0.2).mean).toBe(0);
  });
});

describe("small helpers", () => {
  it("clamp and mix do what they say", () => {
    expect(clamp(5, 0, 3)).toBe(3);
    expect(clamp(-1, 0, 3)).toBe(0);
    expect(clamp(2, 0, 3)).toBe(2);
    expect(mix([10, 20], 0)).toBe(10);
    expect(mix([10, 20], 1)).toBe(20);
    expect(mix([10, 20], 0.25)).toBe(12.5);
  });

  it("only counts a star that has been let out, has come out from under the left block and is not yet wholly past the right", () => {
    const base = { id: 0, trip: 1, layer: "far", live: true, y: 40, length: 6, point: 0, width: 0.3, alpha: 0.4, speed: 200, glow: false } as const;
    expect(isShown({ ...base, x: EDGE.left, tail: EDGE.left - 6 })).toBe(false);
    expect(isShown({ ...base, x: EDGE.left + 1, tail: EDGE.left - 5 })).toBe(true);
    expect(isShown({ ...base, x: EDGE.right + 5, tail: EDGE.right - 1 })).toBe(true);
    expect(isShown({ ...base, x: EDGE.right + 6, tail: EDGE.right })).toBe(false);
    // A star that has not begun its first trip, or was not let out, is nowhere, wherever it stands; a point, with no streak, is as long as the point.
    expect(isShown({ ...base, live: false, x: EDGE.left + 20, tail: EDGE.left + 14 })).toBe(false);
    expect(isShown({ ...base, length: 0, point: POINT, x: EDGE.right + POINT - 0.1, tail: EDGE.right + POINT - 0.1 })).toBe(true);
    expect(isShown({ ...base, length: 0, point: POINT, x: EDGE.right + POINT, tail: EDGE.right + POINT })).toBe(false);
  });
});
