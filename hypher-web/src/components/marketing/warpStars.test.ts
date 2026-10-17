import { describe, expect, it } from "vitest";
import {
  BLOOM,
  BRIDGE,
  clamp,
  createStarField,
  DURATION,
  EDGE,
  FIELD,
  FILLET,
  fillAt,
  GLOW,
  HALO,
  hash01,
  isShown,
  LAYERS,
  LOCK,
  MARK_BOX,
  mix,
  PAINT,
  PHASES,
  phaseAt,
  POINT,
  pointThickness,
  PULSE,
  pulseAt,
  reach,
  REST_SPEED,
  seeded,
  SHUTTER,
  SPEED,
  STAR_COUNT,
  STAR_SEED,
  starLightAt,
  STREAK,
  streakLength,
  TAIL_STOPS,
  TAU_END,
  TIMES,
  TRAVEL,
  speedAt,
  warpClock,
  type Star,
} from "./warpStars";

/** Everything about a frame that a viewer could tell apart, rounded so that float noise does not count. */
function fingerprint(stars: Star[]): string {
  const r = (n: number) => Math.round(n * 1e6) / 1e6;
  return JSON.stringify(
    stars.map((s) => [s.id, s.trip, s.layer, s.live, r(s.x), r(s.tail), r(s.y), r(s.length), r(s.point), r(s.width), r(s.alpha), r(s.bloom)]),
  );
}

const layerOf = (name: string) => LAYERS.find((layer) => layer.name === name)!;
const live = (stars: Star[]) => stars.filter((star) => star.live);
const shown = (stars: Star[]) => stars.filter(isShown);
/** Times from `from` to `to` in steps of `step`, without the float drift of adding. */
const times = (from: number, to: number, step: number) => Array.from({ length: Math.round((to - from) / step) + 1 }, (_, i) => from + i * step);

describe("the bridge's geometry", () => {
  it("is the mark's own bridge: x 122 to 247, y 24 to 64, with the mark's 2-unit fillets", () => {
    expect(BRIDGE).toEqual({ x: 122, y: 24, width: 125, height: 40 });
    expect(EDGE).toEqual({ left: 122, right: 247 });
    expect(TRAVEL).toBe(125);
    expect(FILLET).toBe(2);
    expect(FIELD).toEqual({ x: 122, y: 22, width: 125, height: 44 });
    expect(MARK_BOX).toEqual({ width: 397, height: 84 });
    // The mask is painted a unit past the mark's box on every side, so the outline's own edge is the only one.
    expect(PAINT).toEqual({ x: -1, y: -1, width: 399, height: 86 });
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
  it("is as long as the star travels in a 30th of a second at cruise, held between nothing and a maximum", () => {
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

  it("follows the speed factor: stretched at the overshoot, shorter as the field slows, and nothing at all at rest", () => {
    const field = createStarField();
    const cruise = field.warp(5, 1);
    for (const factor of [0, 0.25, 0.5, 1, SPEED.overshoot]) {
      for (const star of field.warp(5, factor)) {
        const base = streakLength(star.speed);
        expect(star.length).toBeCloseTo(base * factor, 9);
        expect(star.x - star.tail).toBeCloseTo(star.length, 9);
      }
    }
    const mean = (stars: Star[]) => stars.reduce((sum, s) => sum + s.length, 0) / stars.length;
    expect(mean(field.warp(5, SPEED.overshoot)) / mean(cruise)).toBeCloseTo(SPEED.overshoot, 6);
    expect(field.warp(5, 0).every((star) => star.length === 0)).toBe(true);
    // A star is never longer than the maximum at cruise, times how much faster than cruise the field is going.
    for (const star of field.warp(5, SPEED.overshoot)) expect(star.length).toBeLessThanOrEqual(STREAK.max * SPEED.overshoot + 1e-9);
  });

  it("is a point when slow or still: the point grows as the streak shrinks, and is the whole star at rest", () => {
    const field = createStarField();
    const at = (factor: number) => field.warp(5, factor)[0];
    expect(at(1).point).toBe(0);
    expect(at(SPEED.overshoot).point).toBe(0);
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
    // A dense river of light, the field as it was (220, 140 and 40) made 1.8 to 2 times as thick, in about the same shares.
    expect(STAR_COUNT).toBeGreaterThanOrEqual(1.8 * 400);
    expect(STAR_COUNT).toBeLessThanOrEqual(2 * 400);
    for (const layer of LAYERS) {
      const before = { far: 220, mid: 140, near: 40 }[layer.name];
      expect(layer.count).toBeGreaterThanOrEqual(1.7 * before);
      expect(layer.count).toBeLessThanOrEqual(2 * before);
    }
    // The owner's numbers: thin (0.3 to 0.7 units), fast (about 150 to 700 units a second), dim far stars (0.3 to 0.5).
    expect(Math.min(...LAYERS.map((l) => l.width[0]))).toBeGreaterThanOrEqual(0.3);
    expect(Math.max(...LAYERS.map((l) => l.width[1]))).toBeLessThanOrEqual(0.7);
    expect(Math.min(...LAYERS.map((l) => l.speed[0]))).toBeGreaterThanOrEqual(150);
    expect(Math.max(...LAYERS.map((l) => l.speed[1]))).toBeLessThanOrEqual(700);
    expect(far.alpha[0]).toBeGreaterThanOrEqual(0.3);
    expect(far.alpha[1]).toBeLessThanOrEqual(0.55);
    // Only the nearest stars have a glow, and it is faint.
    expect(LAYERS.map((layer) => layer.glow)).toEqual([false, false, true]);
    expect(GLOW.alpha).toBeLessThan(0.2);
    expect(GLOW.scale).toBeGreaterThan(1);
  });

  it("cross the bridge in about 0.2 seconds when near and about 0.8 when far, at cruise", () => {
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
    expect(field.warp(0).filter((s) => s.layer === "far")).toHaveLength(layerOf("far").count);
    expect(field.warp(0).filter((s) => s.layer === "mid")).toHaveLength(layerOf("mid").count);
    expect(field.warp(0).filter((s) => s.layer === "near")).toHaveLength(layerOf("near").count);
  });

  it("keeps every layer's speeds, sizes and brightness in its range, and every streak as long as its speed says", () => {
    const field = createStarField();
    const speeds = new Map<string, number[]>();
    // Violations are counted, not asserted one by one: there are tens of thousands of stars to check.
    const wrong: string[] = [];
    for (let t = 0; t < 30; t += 0.37) {
      for (const star of field.warp(t)) {
        const layer = layerOf(star.layer);
        const within = (n: number, range: readonly [number, number]) => n >= range[0] && n <= range[1];
        if (!within(star.speed, layer.speed)) wrong.push(`speed ${star.id}`);
        if (!within(star.width, layer.width)) wrong.push(`width ${star.id}`);
        if (!within(star.alpha, layer.alpha)) wrong.push(`alpha ${star.id}`);
        if (star.glow !== layer.glow) wrong.push(`glow ${star.id}`);
        if (Math.abs(star.length - streakLength(star.speed)) > 1e-9) wrong.push(`length ${star.id}`);
        if (Math.abs(star.x - star.tail - star.length) > 1e-9) wrong.push(`tail ${star.id}`);
        // Inside the bridge, whole: never half cut by the top or the bottom.
        if (star.y - star.width / 2 < BRIDGE.y - 1e-9 || star.y + star.width / 2 > BRIDGE.y + BRIDGE.height + 1e-9) wrong.push(`height ${star.id}`);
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
    for (let t = 2; t < 200; t += 0.173) {
      for (const star of live(field.warp(t))) {
        counts[Math.min(bands - 1, Math.floor(((star.y - BRIDGE.y) / BRIDGE.height) * bands))]++;
        total++;
      }
    }
    for (const count of counts) expect(Math.abs(count / total - 1 / bands)).toBeLessThan(0.012);
    // And they are not lined up: many different heights in one frame, none shared by a pile of stars.
    const rows = new Map<number, number>();
    for (const star of field.warp(5)) rows.set(Math.round(star.y * 10), (rows.get(Math.round(star.y * 10)) ?? 0) + 1);
    expect(rows.size).toBeGreaterThan(STAR_COUNT / 4);
  });

  it("has no slant: a star's height tells nothing about where along the bridge it is", () => {
    const field = createStarField();
    const xs: number[] = [];
    const ys: number[] = [];
    for (let t = 2; t < 60; t += 0.29) {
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
    let previous = field.warp(0);
    let retired = 0;
    let emitted = 0;
    let moved = 0;
    // Violations are counted, not asserted one by one: there are hundreds of thousands of moments to check.
    const wrong: string[] = [];
    const near = (a: number, b: number, tolerance = 1e-6) => Math.abs(a - b) <= tolerance;
    for (let i = 1; i <= 240 * 4; i++) {
      const now = field.warp(i * dt);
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
    // Every slot emitted its first star within the first trip, and over four seconds a lot of stars made their trip.
    expect(emitted).toBe(STAR_COUNT);
    expect(retired).toBeGreaterThan(STAR_COUNT);
  });

  it("gives a retired star's slot a new height and brightness, not a copy of the last", () => {
    const field = createStarField();
    const slot = field.warp(0).find((s) => s.layer === "near")!;
    const period = (TRAVEL + slot.length) / slot.speed;
    const ys = new Set<number>();
    for (let trip = 0; trip < 12; trip++) ys.add(field.warp(trip * period + 0.0001).find((s) => s.id === slot.id)!.y);
    expect(ys.size).toBeGreaterThan(8);
  });

  it("keeps the count steady over a long run once it is full: no leaks, no bursts", () => {
    const field = createStarField();
    const dt = 1 / 30;
    // The number of stars with their head in the bridge changes only as stars cross, and it hovers around what the layers say.
    const share = (speed: number) => TRAVEL / (TRAVEL + streakLength(speed));
    const expectedInside = LAYERS.reduce((sum, layer) => {
      const mean = [0, 0.25, 0.5, 0.75, 1].reduce((acc, u) => acc + share(mix(layer.speed, u)), 0) / 5;
      return sum + layer.count * mean;
    }, 0);
    let min = Infinity;
    let max = -Infinity;
    let highestTrip = 0;
    let wrongLength = 0;
    let notLive = 0;
    const steps = 30 * 600; // ten minutes
    for (let i = 0; i < steps; i++) {
      const time = i * dt;
      const stars = field.warp(time);
      if (stars.length !== STAR_COUNT) wrongLength++; // nothing leaks and nothing is added
      // The first trips take under a second of warp time; from then on every slot has a star on the way.
      if (time > 1) notLive += stars.filter((star) => !star.live).length;
      let inside = 0;
      for (const star of stars) {
        if (star.x <= EDGE.right) inside++;
        if (star.trip > highestTrip) highestTrip = star.trip;
      }
      if (time > 1) {
        min = Math.min(min, inside);
        max = Math.max(max, inside);
      }
    }
    expect(wrongLength).toBe(0);
    expect(notLive).toBe(0);
    expect(expectedInside).toBeGreaterThan(STAR_COUNT * 0.6);
    // Never a burst or a drought: within a tenth of the expected figure, ten minutes on.
    expect(min).toBeGreaterThan(expectedInside * 0.9);
    expect(max).toBeLessThan(expectedInside * 1.1);
    // The stars did cycle (trips ran into the hundreds), and the last frame is as full as the first.
    expect(highestTrip).toBeGreaterThan(300);
    expect(field.warp(600)).toHaveLength(STAR_COUNT);
  });

  it("spreads the stars along the bridge as evenly as across it", () => {
    const field = createStarField();
    const bands = 5;
    const counts = new Array<number>(bands).fill(0);
    let total = 0;
    for (let t = 2; t < 120; t += 0.211) {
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
    const longest = Math.max(...field.warp(0).map((s) => (TRAVEL + s.length) / s.speed));
    for (const tau of times(0, longest + 0.01, 0.01)) {
      const stars = field.warp(tau);
      firstSeen = Math.max(firstSeen, live(stars).length);
      for (const star of live(stars)) expect(star.trip).toBeGreaterThanOrEqual(1);
    }
    // Every slot has begun by one trip of the slowest star.
    expect(firstSeen).toBe(STAR_COUNT);
    expect(live(field.warp(longest + 0.01))).toHaveLength(STAR_COUNT);
  });
});

describe("the story's timeline", () => {
  it("is about six seconds long, in the shape: Apart, Save, Jump, Warp, Arrive, Lock, Received", () => {
    expect(DURATION).toBe(6.2);
    expect(DURATION).toBeGreaterThanOrEqual(5.5);
    expect(DURATION).toBeLessThanOrEqual(6.5);
    expect(PHASES.map((phase) => [phase.name, phase.from, phase.to])).toEqual([
      ["apart", 0, 0.5],
      ["save", 0.5, 1.1],
      ["jump", 1.1, 1.6],
      ["warp", 1.6, 3.4],
      ["arrive", 3.4, 4.6],
      ["lock", 4.4, 5],
      ["received", 5, 6.2],
    ]);
    // In order, and each begins where the one before it ends, except that Lock begins while Arrive is still easing to a stop.
    for (let i = 1; i < PHASES.length; i++) {
      const [before, phase] = [PHASES[i - 1], PHASES[i]];
      expect(phase.from).toBeGreaterThanOrEqual(before.from);
      expect(phase.from).toBeLessThanOrEqual(before.to);
      if (phase.name !== "lock") expect(phase.from).toBe(before.to);
    }
    expect(PHASES.at(-1)!.to).toBe(DURATION);
    expect(LOCK.from).toBe(PHASES[5].from);
    expect(LOCK.to).toBe(PHASES[5].to);
    expect(TIMES.stopped).toBeGreaterThan(LOCK.from);
    expect(TIMES.stopped).toBeLessThan(LOCK.to);
  });

  it("names the phase it is in: the last that has begun, and the last one after the end", () => {
    expect(phaseAt(0)).toBe("apart");
    expect(phaseAt(0.49)).toBe("apart");
    expect(phaseAt(0.5)).toBe("save");
    expect(phaseAt(1.2)).toBe("jump");
    expect(phaseAt(2.5)).toBe("warp");
    expect(phaseAt(4)).toBe("arrive");
    expect(phaseAt(4.5)).toBe("lock");
    expect(phaseAt(5.5)).toBe("received");
    expect(phaseAt(100)).toBe("received");
    expect(phaseAt(Number.NaN)).toBe("apart");
  });
});

describe("the speed factor s(t) and the warp clock tau(t)", () => {
  const grid = times(0, DURATION + 0.4, 1 / 2000);

  it("is 0 while the two halves are apart, ends at 0, and is never below it", () => {
    for (const t of times(0, TIMES.save, 0.01)) expect(speedAt(t)).toBe(0);
    expect(speedAt(DURATION)).toBe(0);
    expect(speedAt(DURATION + 10)).toBe(0);
    expect(speedAt(TIMES.stopped)).toBe(0);
    for (const t of grid) expect(speedAt(t)).toBeGreaterThanOrEqual(0);
    // Time that is not a time is no time at all.
    expect(speedAt(-5)).toBe(0);
    expect(speedAt(Number.NaN)).toBe(0);
    expect(speedAt(Number.POSITIVE_INFINITY)).toBe(0);
  });

  it("trickles in the Save, overshoots past cruise at the top of the Jump (about 1.5 times), and is at cruise through the Warp", () => {
    expect(speedAt(TIMES.jump)).toBeCloseTo(SPEED.trickle, 9);
    expect(speedAt(TIMES.jump)).toBeGreaterThan(0.05);
    expect(speedAt(TIMES.jump)).toBeLessThan(0.25);
    let peak = 0;
    let peakAt = 0;
    for (const t of grid) {
      if (speedAt(t) > peak) {
        peak = speedAt(t);
        peakAt = t;
      }
    }
    expect(peak).toBeGreaterThanOrEqual(1.4);
    expect(peak).toBeLessThanOrEqual(1.6);
    expect(peak).toBeCloseTo(SPEED.overshoot, 6);
    // The peak is where the Jump ends and the Warp begins.
    expect(peakAt).toBeGreaterThan(TIMES.warp - 0.05);
    expect(peakAt).toBeLessThan(TIMES.warp + 0.05);
    for (const t of times(TIMES.settled, TIMES.arrive, 0.01)) expect(speedAt(t)).toBe(SPEED.cruise);
  });

  it("is continuous and smooth: no jump in speed, and no kink in how it changes at any beat of the story", () => {
    const step = grid[1] - grid[0];
    // The steepest it ever changes is the Jump's, 4.8 a second; at 2000 samples a second that is under 0.003 a sample.
    let biggest = 0;
    for (let i = 1; i < grid.length; i++) biggest = Math.max(biggest, Math.abs(speedAt(grid[i]) - speedAt(grid[i - 1])));
    expect(biggest).toBeLessThan(0.003);
    // The slope is zero at every beat, from either side, so the curve is smooth where its pieces meet.
    const h = 1e-4;
    for (const beat of [TIMES.save, TIMES.jump, TIMES.warp, TIMES.settled, TIMES.arrive, TIMES.stopped]) {
      const before = (speedAt(beat) - speedAt(beat - h)) / h;
      const after = (speedAt(beat + h) - speedAt(beat)) / h;
      expect(Math.abs(before)).toBeLessThan(0.01);
      expect(Math.abs(after)).toBeLessThan(0.01);
    }
    expect(step).toBeCloseTo(1 / 2000, 12);
  });

  it("accelerates like a jump: speed only goes up until the peak, and the climb keeps building, with an ease-in", () => {
    let last = -Infinity;
    for (const t of times(0, TIMES.warp, 0.001)) {
      expect(speedAt(t)).toBeGreaterThanOrEqual(last - 1e-12);
      last = speedAt(t);
    }
    const slope = (t: number) => (speedAt(t + 0.001) - speedAt(t - 0.001)) / 0.002;
    expect(slope(1.2)).toBeLessThan(slope(1.3));
    expect(slope(1.3)).toBeLessThan(slope(1.4));
    // Most of the climb comes in the last two thirds of the Jump, and the first third carries little.
    const climbed = (t: number) => (speedAt(t) - SPEED.trickle) / (SPEED.overshoot - SPEED.trickle);
    expect(climbed(TIMES.jump + (TIMES.warp - TIMES.jump) / 3)).toBeLessThan(0.2);
    expect(climbed(TIMES.jump + (2 * (TIMES.warp - TIMES.jump)) / 3)).toBeGreaterThan(0.5);
  });

  it("stops like a soft landing: speed only goes down from the peak, with a long ease-out and no bounce", () => {
    let last = Infinity;
    for (const t of times(TIMES.warp, DURATION, 0.001)) {
      expect(speedAt(t)).toBeLessThanOrEqual(last + 1e-12);
      last = speedAt(t);
    }
    // Never below 0 and never back up: no overshoot at the stop.
    for (const t of times(TIMES.arrive, DURATION, 0.001)) expect(speedAt(t)).toBeGreaterThanOrEqual(0);
    // An ease-out: the braking is hardest early (it starts softly, then bites) and tapers to nothing.
    const slope = (t: number) => (speedAt(t + 0.001) - speedAt(t - 0.001)) / 0.002;
    expect(Math.abs(slope(3.75))).toBeGreaterThan(Math.abs(slope(4.2)));
    expect(Math.abs(slope(4.2))).toBeGreaterThan(Math.abs(slope(4.5)));
    expect(Math.abs(slope(3.45))).toBeLessThan(Math.abs(slope(3.75)));
    // Long: half the speed is gone in under half the stretch, but the last fifth of it is spent under 3 per cent of cruise.
    expect(speedAt(TIMES.arrive + (TIMES.stopped - TIMES.arrive) / 2)).toBeLessThan(0.5);
    expect(speedAt(TIMES.arrive + (TIMES.stopped - TIMES.arrive) * 0.8)).toBeLessThan(0.03);
  });

  it("makes a warp clock that never decreases, is continuous, and is the integral of the speed", () => {
    expect(warpClock(0)).toBe(0);
    expect(warpClock(TIMES.save)).toBe(0);
    let last = 0;
    let growing = 0;
    for (let i = 0; i < grid.length; i++) {
      const tau = warpClock(grid[i]);
      expect(tau).toBeGreaterThanOrEqual(last);
      // It moves by the speed times the step, and by no more than the fastest speed times it.
      expect(tau - last).toBeLessThanOrEqual(SPEED.overshoot * (grid[1] - grid[0]) + 1e-12);
      if (tau > last) growing++;
      last = tau;
    }
    expect(growing).toBeGreaterThan(0.6 * (TIMES.stopped - TIMES.save) * 2000);
    // Closed form against a numeric integral of the speed.
    let integral = 0;
    const fine = 1 / 20000;
    for (let t = 0; t < DURATION; t += fine) {
      integral += ((speedAt(t) + speedAt(t + fine)) / 2) * fine;
      const tNext = t + fine;
      if (Math.abs(tNext - 1.6) < fine / 2 || Math.abs(tNext - 3.4) < fine / 2 || Math.abs(tNext - 4.6) < fine / 2) {
        expect(Math.abs(warpClock(tNext) - integral)).toBeLessThan(2e-4);
      }
    }
    expect(Math.abs(warpClock(DURATION) - integral)).toBeLessThan(2e-4);
    // Its slope is the speed.
    for (const t of [0.7, 1.2, 1.45, 1.6, 2, 3.5, 4]) {
      const slope = (warpClock(t + 1e-5) - warpClock(t - 1e-5)) / 2e-5;
      expect(slope).toBeCloseTo(speedAt(t), 4);
    }
  });

  it("stops where the speed does: the clock reads the same from the stop to the end, and for good", () => {
    expect(warpClock(TIMES.stopped)).toBe(TAU_END);
    expect(warpClock(DURATION)).toBe(TAU_END);
    expect(warpClock(DURATION + 100)).toBe(TAU_END);
    expect(warpClock(Number.POSITIVE_INFINITY)).toBe(TAU_END);
    expect(TAU_END).toBeGreaterThan(2.2);
    expect(TAU_END).toBeLessThan(3.4);
    // About seven bridge crossings for a mid star: the story is a long run, not a hop.
    expect(warpClock(-1)).toBe(0);
    expect(warpClock(Number.NaN)).toBe(0);
    // Strictly growing while it is moving.
    for (const t of times(TIMES.save + 0.01, TIMES.stopped - 0.01, 0.01)) expect(warpClock(t + 0.001)).toBeGreaterThan(warpClock(t));
  });
});

describe("the story's stars", () => {
  const field = createStarField();

  it("are none at t = 0: the bridge starts empty, through the whole Apart and until Save has run a moment", () => {
    expect(live(field.frame(0))).toHaveLength(0);
    for (const t of times(0, TIMES.save, 0.01)) expect(shown(field.frame(t))).toHaveLength(0);
    // The first stars come out of the left mouth soon after Save begins, and not before.
    const first = times(TIMES.save, TIMES.jump, 0.005).find((t) => shown(field.frame(t)).length > 0)!;
    expect(first).toBeGreaterThan(TIMES.save);
    expect(first).toBeLessThan(TIMES.save + 0.25);
  });

  it("trickle out of the left mouth in the Save as slow points, and fill the bridge from the left after the jump", () => {
    const save = shown(field.frame(TIMES.jump));
    expect(save.length).toBeGreaterThan(30);
    expect(save.length).toBeLessThan(0.2 * STAR_COUNT);
    // All of them are still near the mouth, and they are points: short streaks, with their points in view.
    for (const star of save) {
      expect(star.x - EDGE.left).toBeLessThan(0.3 * TRAVEL);
      expect(star.length).toBeLessThan(4);
      expect(star.point).toBeGreaterThan(0.5 * POINT);
    }
    // The front of the field only moves right, and by 1.4 s, as the jump peaks, it is three quarters of the way across.
    let front = 0;
    for (const t of times(TIMES.save + 0.1, 1.4, 0.01)) {
      const x = Math.max(...shown(field.frame(t)).map((s) => s.x));
      expect(x).toBeGreaterThanOrEqual(front - 1e-9);
      front = x;
    }
    expect(front).toBeGreaterThan(EDGE.left + 0.75 * TRAVEL);
  });

  it("go from a trickle to a full river: the count only rises, is well on its way at the top of the jump, and full in the Warp", () => {
    let last = 0;
    for (const t of times(0, TIMES.settled, 0.005)) {
      const count = live(field.frame(t)).length;
      expect(count).toBeGreaterThanOrEqual(last);
      last = count;
    }
    expect(live(field.frame(TIMES.warp)).length).toBeGreaterThan(0.6 * STAR_COUNT);
    expect(live(field.frame(TIMES.settled))).toHaveLength(STAR_COUNT);
    for (const t of times(TIMES.settled, TIMES.arrive, 0.05)) {
      expect(shown(field.frame(t)).length).toBeGreaterThanOrEqual(0.95 * STAR_COUNT);
    }
  });

  it("keep their density while everything slows, because they run on the warp clock: none leave, none are added", () => {
    for (const t of times(TIMES.arrive, DURATION, 0.05)) {
      expect(live(field.frame(t))).toHaveLength(STAR_COUNT);
      // The stars with a head past the right edge are out of the bridge, wherever they stop; the rest are in view.
      expect(shown(field.frame(t)).length).toBeGreaterThanOrEqual(0.9 * STAR_COUNT);
    }
    // The slowdown does not thin the field in time either: the shown count moves by a few stars a step.
    let last = shown(field.frame(TIMES.arrive)).length;
    for (const t of times(TIMES.arrive, TIMES.stopped, 0.01)) {
      const count = shown(field.frame(t)).length;
      expect(Math.abs(count - last)).toBeLessThan(0.03 * STAR_COUNT);
      last = count;
    }
  });

  it("are streaks as long as the speed says at every moment: stretched at the overshoot, shrinking to points, none at rest", () => {
    for (const t of times(0, DURATION, 0.05)) {
      for (const star of field.frame(t)) expect(star.length).toBeCloseTo(streakLength(star.speed) * speedAt(t), 9);
    }
    const mean = (t: number) => {
      const stars = shown(field.frame(t));
      return stars.reduce((sum, s) => sum + s.length, 0) / stars.length;
    };
    // The jump stretches them past what the warp has, and the stop brings them down to nothing.
    expect(mean(TIMES.warp)).toBeGreaterThan(1.3 * mean(2.8));
    expect(mean(4.0)).toBeLessThan(0.5 * mean(2.8));
    expect(mean(TIMES.stopped)).toBe(0);
  });

  it("freeze where they are at the stop: nothing moves from the stop to the end, and every streak is 0", () => {
    const stopped = field.frame(TIMES.stopped);
    for (const t of times(TIMES.stopped, DURATION + 1, 0.05)) {
      const now = field.frame(t);
      for (let i = 0; i < now.length; i++) {
        expect(now[i].x).toBe(stopped[i].x);
        expect(now[i].y).toBe(stopped[i].y);
        expect(now[i].trip).toBe(stopped[i].trip);
        expect(now[i].length).toBe(0);
        expect(now[i].tail).toBe(now[i].x);
      }
    }
    // At the end it is one frame, and the same one for good.
    expect(fingerprint(field.frame(DURATION))).toBe(fingerprint(field.frame(DURATION + 50)));
    expect(field.frame(DURATION).every((star) => star.length === 0 && star.tail === star.x)).toBe(true);
  });

  it("come to rest spread evenly across the bridge, along it and across it: no empty half", () => {
    for (const t of [4.4, TIMES.stopped, DURATION]) {
      const rest = shown(field.frame(t));
      expect(rest.length).toBeGreaterThan(0.9 * STAR_COUNT);
      const bands = 5;
      const along = new Array<number>(bands).fill(0);
      const across = new Array<number>(4).fill(0);
      for (const star of rest) {
        along[Math.min(bands - 1, Math.floor(((star.x - EDGE.left) / TRAVEL) * bands))]++;
        across[Math.min(3, Math.floor(((star.y - BRIDGE.y) / BRIDGE.height) * 4))]++;
      }
      for (const count of along) {
        expect(count / rest.length).toBeGreaterThan(0.15);
        expect(count / rest.length).toBeLessThan(0.25);
      }
      for (const count of across) {
        expect(count / rest.length).toBeGreaterThan(0.2);
        expect(count / rest.length).toBeLessThan(0.3);
      }
      // Halves: neither is empty, and neither has much more than the other.
      const left = along[0] + along[1] + along[2] / 2;
      expect(left / rest.length).toBeGreaterThan(0.45);
      expect(left / rest.length).toBeLessThan(0.55);
      // And it is not a grid or a heap: stars do not sit on one another.
      const cells = new Set(rest.map((s) => `${Math.floor(s.x / 2)},${Math.floor(s.y / 2)}`));
      expect(cells.size).toBeGreaterThan(0.5 * rest.length);
    }
  });

  it("are lit by the lock, in their own window: points brighten to full, then fade out to nothing by the end", () => {
    // Before the lock a star has its own brightness; the lock does not touch it.
    for (const t of times(0, LOCK.from, 0.1)) {
      const lit = field.frame(t);
      const plain = field.warp(warpClock(t), speedAt(t));
      for (let i = 0; i < lit.length; i++) {
        expect(lit[i].alpha).toBe(plain[i].alpha);
        expect(lit[i].bloom).toBe(0);
      }
    }
    // They brighten (towards full) first...
    const mean = (t: number) => {
      const stars = shown(field.frame(t));
      return stars.reduce((sum, s) => sum + s.alpha, 0) / stars.length;
    };
    expect(mean(4.5)).toBeGreaterThan(mean(LOCK.from));
    expect(mean(LOCK.brighten[1])).toBeGreaterThan(mean(4.5));
    expect(mean(LOCK.brighten[1])).toBeGreaterThan(0.85);
    // ...then fade, to nothing: every star's opacity is 0 from the end of the lock, and the bloom with it.
    expect(mean(4.8)).toBeLessThan(mean(LOCK.fade[0]));
    expect(mean(4.95)).toBeLessThan(mean(4.8));
    for (const t of [LOCK.to, 5.5, DURATION, DURATION + 3]) {
      for (const star of field.frame(t)) expect(star.alpha).toBe(0);
    }
    expect(starLightAt(LOCK.to).opacity).toBe(0);
    expect(starLightAt(LOCK.from)).toEqual({ brighten: 0, bloom: 0, opacity: 1 });
    expect(BLOOM.size).toBeGreaterThan(POINT);
    expect(BLOOM.alpha).toBeLessThan(1);
  });

  it("change smoothly: from frame to frame at 120 a second no star's place, length, point or brightness jumps", () => {
    const dt = 1 / 120;
    let previous = field.frame(0);
    const wrong: string[] = [];
    let steps = 0;
    for (let i = 1; i <= Math.round((DURATION + 0.1) / dt); i++) {
      const t = i * dt;
      const now = field.frame(t);
      for (let index = 0; index < now.length; index++) {
        const [star, before] = [now[index], previous[index]];
        if (star.trip === before.trip) {
          if (Math.abs(star.x - before.x) > star.speed * SPEED.overshoot * dt + 1e-9) wrong.push(`x ${star.id}@${t.toFixed(3)}`);
          if (Math.abs(star.length - before.length) > STREAK.max * 0.1 + 1e-9) wrong.push(`length ${star.id}@${t.toFixed(3)}`);
          if (Math.abs(star.point - before.point) > 0.25) wrong.push(`point ${star.id}@${t.toFixed(3)}`);
          if (Math.abs(star.alpha - before.alpha) > 0.05) wrong.push(`alpha ${star.id}@${t.toFixed(3)}`);
          if (Math.abs(star.bloom - before.bloom) > 0.05) wrong.push(`bloom ${star.id}@${t.toFixed(3)}`);
        }
        steps++;
      }
      previous = now;
    }
    expect(wrong.slice(0, 5)).toEqual([]);
    expect(steps).toBeGreaterThan(400_000);
  });

  it("is the same at the same time however the frames came: 30, 60 or 144 a second, forwards or backwards", () => {
    const run = (rate: number, until: number) => {
      const stars = createStarField();
      let last: Star[] = [];
      const steps = Math.round(until * rate);
      for (let i = 0; i <= steps; i++) last = stars.frame(i / rate);
      return fingerprint(last);
    };
    // 4 seconds is a whole number of frames at every rate below, and it is in the middle of the stop.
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

describe("the fill", () => {
  it("goes from 0 to 1 only in the Lock window: none before it, all of it after, strictly between inside", () => {
    expect(LOCK.from).toBe(4.4);
    expect(LOCK.to).toBe(5);
    for (const t of times(0, LOCK.from, 0.01)) expect(fillAt(t)).toBe(0);
    for (const t of times(LOCK.to, DURATION + 1, 0.01)) expect(fillAt(t)).toBe(1);
    for (const t of times(LOCK.from + 0.01, LOCK.to - 0.01, 0.01)) {
      expect(fillAt(t)).toBeGreaterThan(0);
      expect(fillAt(t)).toBeLessThan(1);
    }
    expect(fillAt(Number.NaN)).toBe(0);
  });

  it("is monotonic and continuous, and an ease-out: it starts softly, does most of its work early, and arrives gently", () => {
    let last = 0;
    let biggest = 0;
    for (const t of times(LOCK.from - 0.1, LOCK.to + 0.1, 1 / 2000)) {
      const fill = fillAt(t);
      expect(fill).toBeGreaterThanOrEqual(last);
      biggest = Math.max(biggest, fill - last);
      last = fill;
    }
    // The steepest it gets is under 3 a second: under 0.0016 a sample at 2000 samples a second. No step.
    expect(biggest).toBeLessThan(0.002);
    // A soft start (no kick at the first instant), more than half done by the middle, and a gentle landing.
    expect(fillAt(LOCK.from + 0.01)).toBeLessThan(0.01);
    expect(fillAt((LOCK.from + LOCK.to) / 2)).toBeGreaterThan(0.6);
    expect(fillAt(LOCK.to - 0.05)).toBeGreaterThan(0.98);
    const slope = (t: number) => (fillAt(t + 0.001) - fillAt(t - 0.001)) / 0.002;
    expect(slope(LOCK.to - 0.02)).toBeLessThan(0.15);
    expect(slope(4.6)).toBeGreaterThan(slope(4.9));
  });

  it("begins as the stars come to rest, and is done a moment before the received pulse", () => {
    expect(LOCK.from).toBeLessThan(TIMES.stopped);
    expect(speedAt(LOCK.from)).toBeLessThan(0.02);
    expect(LOCK.to).toBe(TIMES.received);
    expect(PULSE.to.start).toBe(LOCK.to);
  });
});

describe("the pulses", () => {
  /** The number of separate rises in a curve: one pulse is one. */
  const risesOf = (side: "from" | "to" | "whole") => {
    let rises = 0;
    let last = 0;
    let up = false;
    for (const t of times(0, DURATION + 0.5, 0.005)) {
      const value = pulseAt(side, t);
      if (value > last + 1e-12 && !up) {
        rises++;
        up = true;
      } else if (value < last - 1e-12) {
        up = false;
      }
      last = value;
    }
    return rises;
  };

  it("are one-shot: each rises once, to its peak, and falls back to 0 for good", () => {
    for (const side of ["from", "to", "whole"] as const) {
      expect(risesOf(side), side).toBe(1);
      expect(pulseAt(side, 0)).toBe(0);
      expect(pulseAt(side, DURATION)).toBeCloseTo(0, 9);
      expect(pulseAt(side, DURATION + 10)).toBe(0);
      const peak = Math.max(...times(0, DURATION, 0.001).map((t) => pulseAt(side, t)));
      expect(peak).toBeCloseTo(PULSE[side].peak, 3);
      expect(peak).toBeLessThanOrEqual(0.45 + 1e-9);
    }
    expect(pulseAt("from", Number.NaN)).toBe(0);
  });

  it("send the left block's during Save and the right block's during Received, and the left is done before the right begins", () => {
    // The sender swells through the Save and is at its strongest as the jump begins...
    expect(PULSE.from.start).toBe(TIMES.save);
    expect(PULSE.from.start + PULSE.from.rise).toBe(TIMES.jump);
    expect(pulseAt("from", TIMES.jump)).toBeCloseTo(PULSE.from.peak, 9);
    // ...and has faded away by the settle.
    expect(PULSE.from.start + PULSE.from.rise + PULSE.from.fade).toBeLessThanOrEqual(TIMES.settled + 1e-9);
    expect(pulseAt("from", TIMES.settled)).toBeCloseTo(0, 9);
    // The receiver answers when the bridge is solid, and is over as the story ends.
    expect(PULSE.to.start).toBe(TIMES.received);
    expect(PULSE.to.start + PULSE.to.rise + PULSE.to.fade).toBeCloseTo(DURATION, 9);
    for (const t of times(0, TIMES.received, 0.01)) expect(pulseAt("to", t)).toBe(0);
    for (const t of times(PULSE.from.start + PULSE.from.rise + PULSE.from.fade, DURATION, 0.01)) expect(pulseAt("from", t)).toBeCloseTo(0, 9);
    // The soft one that carries the light over the whole mark follows the receiver's, and is softer.
    expect(PULSE.whole.start).toBeGreaterThan(PULSE.to.start);
    expect(PULSE.whole.start + PULSE.whole.rise + PULSE.whole.fade).toBeLessThanOrEqual(DURATION + 1e-9);
    expect(PULSE.whole.peak).toBeLessThan(0.5 * PULSE.to.peak);
    for (const t of times(0, PULSE.whole.start, 0.01)) expect(pulseAt("whole", t)).toBe(0);
  });

  it("rise and fall smoothly: no step, and no kink at the start, the peak or the end", () => {
    for (const side of ["from", "to", "whole"] as const) {
      let biggest = 0;
      let last = 0;
      for (const t of times(0, DURATION + 0.2, 1 / 2000)) {
        biggest = Math.max(biggest, Math.abs(pulseAt(side, t) - last));
        last = pulseAt(side, t);
      }
      expect(biggest, side).toBeLessThan(0.002);
      const { start, rise, fade } = PULSE[side];
      const h = 1e-4;
      for (const beat of [start, start + rise, start + rise + fade]) {
        expect(Math.abs((pulseAt(side, beat + h) - pulseAt(side, beat - h)) / (2 * h)), `${side} ${beat}`).toBeLessThan(0.02);
      }
    }
  });
});

describe("the glow behind each block", () => {
  it("is cut from the mark at the bridge's edges: the left block up to x 122, the right block from x 247", () => {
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
    // The glow that carries the light across the whole mark is the whole of the paint box.
    expect(HALO.whole).toEqual({ x: PAINT.x, y: PAINT.y, width: PAINT.width, height: PAINT.height });
  });

  it("is a soft one: it is seen about a tenth of a block's height (8 to 14 per cent) past the edge, and the blur has room to spread", () => {
    const BLOCK_HEIGHT = 80; // the blocks run from y 2 to y 82
    const seen = 1.5 * HALO.blur;
    expect(seen / BLOCK_HEIGHT).toBeGreaterThanOrEqual(0.08);
    expect(seen / BLOCK_HEIGHT).toBeLessThanOrEqual(0.14);
    // The filter's region holds the paint box and three spreads more on every side, so the blur is never cut short.
    expect(HALO.region.x).toBeLessThanOrEqual(PAINT.x - 3 * HALO.blur);
    expect(HALO.region.y).toBeLessThanOrEqual(PAINT.y - 3 * HALO.blur);
    expect(HALO.region.x + HALO.region.width).toBeGreaterThanOrEqual(PAINT.x + PAINT.width + 3 * HALO.blur);
    expect(HALO.region.y + HALO.region.height).toBeGreaterThanOrEqual(PAINT.y + PAINT.height + 3 * HALO.blur);
  });
});

describe("how bright the bridge is", () => {
  // The ink the stars lay on the bridge, as a share of a solid fill: each star's area in view, times its brightness, times
  // how bright a streak is on average (its tail fades from nothing to full, which is a little under a half). The field this
  // one replaced (220, 140 and 40 stars) laid down 0.09; a slab would be 1.
  it("is a dense river of light and not a slab at cruise: about twice what it was, and nowhere near solid", () => {
    const meanTail = TAIL_STOPS.slice(1).reduce((sum, [offset, opacity], i) => sum + ((offset - TAIL_STOPS[i][0]) * (opacity + TAIL_STOPS[i][1])) / 2, 0);
    const field = createStarField();
    let ink = 0;
    let frames = 0;
    for (let t = 2; t < 30; t += 0.37) {
      for (const star of field.warp(t)) {
        const seen = Math.min(star.x, EDGE.right) - Math.max(star.tail, EDGE.left);
        if (seen > 0) ink += seen * star.width * star.alpha * meanTail;
      }
      frames++;
    }
    const share = ink / frames / (BRIDGE.width * BRIDGE.height);
    expect(share).toBeGreaterThan(0.09 * 1.7);
    expect(share).toBeLessThan(0.3);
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

  it("only counts a star that has been emitted, has come out from under the left block and is not yet wholly past the right", () => {
    const base = { id: 0, trip: 1, layer: "far", live: true, y: 40, length: 6, point: 0, bloom: 0, width: 0.3, alpha: 0.4, speed: 200, glow: false } as const;
    expect(isShown({ ...base, x: EDGE.left, tail: EDGE.left - 6 })).toBe(false);
    expect(isShown({ ...base, x: EDGE.left + 1, tail: EDGE.left - 5 })).toBe(true);
    expect(isShown({ ...base, x: EDGE.right + 5, tail: EDGE.right - 1 })).toBe(true);
    expect(isShown({ ...base, x: EDGE.right + 6, tail: EDGE.right })).toBe(false);
    // A star that has not begun its first trip is nowhere, wherever it stands; a point, with no streak, is as long as the point.
    expect(isShown({ ...base, live: false, x: EDGE.left + 20, tail: EDGE.left + 14 })).toBe(false);
    expect(isShown({ ...base, length: 0, point: POINT, x: EDGE.right + POINT - 0.1, tail: EDGE.right + POINT - 0.1 })).toBe(true);
    expect(isShown({ ...base, length: 0, point: POINT, x: EDGE.right + POINT, tail: EDGE.right + POINT })).toBe(false);
  });
});
