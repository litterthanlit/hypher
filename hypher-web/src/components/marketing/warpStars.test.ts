import { describe, expect, it } from "vitest";
import {
  BRIDGE,
  clamp,
  compact,
  createStarField,
  EDGE,
  FIELD,
  FILLET,
  GLOW,
  HALO,
  hash01,
  isShown,
  LAYERS,
  MARK_BOX,
  mix,
  PAINT,
  seeded,
  SHUTTER,
  STAR_COUNT,
  STAR_SEED,
  STILL_STEP,
  STILL_TIME,
  stillGroups,
  stillStars,
  STREAK,
  streakLength,
  streakPath,
  TAIL_STOPS,
  TRAVEL,
  type Star,
} from "./warpStars";

/** Everything about a frame that a viewer could tell apart, rounded so that float noise does not count. */
function fingerprint(stars: Star[]): string {
  const r = (n: number) => Math.round(n * 1e6) / 1e6;
  return JSON.stringify(stars.map((s) => [s.id, s.trip, s.layer, r(s.x), r(s.tail), r(s.y), r(s.length), r(s.width), r(s.alpha)]));
}

const layerOf = (name: string) => LAYERS.find((layer) => layer.name === name)!;

describe("the bridge's geometry", () => {
  it("is the mark's own bridge: x 122 to 247, y 24 to 64, with the mark's 2-unit fillets", () => {
    expect(BRIDGE).toEqual({ x: 122, y: 24, width: 125, height: 40 });
    expect(EDGE).toEqual({ left: 122, right: 247 });
    expect(TRAVEL).toBe(125);
    expect(FILLET).toBe(2);
    expect(FIELD).toEqual({ x: 122, y: 22, width: 125, height: 44 });
    expect(MARK_BOX).toEqual({ width: 397, height: 84 });
    // The blocks are painted a unit past the mark's box on every side, so the outline's own edge is the only one.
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
  it("is as long as the star travels in a 30th of a second, and the clamp holds it between a minimum and a maximum", () => {
    expect(SHUTTER).toBeCloseTo(1 / 30, 12);
    expect(streakLength(300)).toBeCloseTo(10, 9);
    expect(streakLength(450)).toBeCloseTo(15, 9);
    expect(streakLength(0)).toBe(STREAK.min);
    expect(streakLength(10)).toBe(STREAK.min);
    expect(streakLength(5000)).toBe(STREAK.max);
    expect(STREAK.min).toBeLessThan(STREAK.max);
  });

  it("grows with speed, until the clamp", () => {
    let last = -Infinity;
    for (let speed = 0; speed <= 1000; speed += 10) {
      const length = streakLength(speed);
      expect(length).toBeGreaterThanOrEqual(last);
      expect(length).toBeGreaterThanOrEqual(STREAK.min);
      expect(length).toBeLessThanOrEqual(STREAK.max);
      last = length;
    }
    // Strictly longer between the two clamps.
    expect(streakLength(200)).toBeLessThan(streakLength(300));
    expect(streakLength(300)).toBeLessThan(streakLength(500));
    // The clamp bites where the stars actually are: the fastest are cut at the maximum, the slowest are not cut at all.
    const speeds = LAYERS.flatMap((layer) => [layer.speed[0], layer.speed[1]]);
    expect(streakLength(Math.max(...speeds))).toBe(STREAK.max);
    expect(streakLength(Math.min(...speeds))).toBeCloseTo(Math.min(...speeds) * SHUTTER, 9);
    expect(Math.min(...speeds) * SHUTTER).toBeGreaterThan(STREAK.min);
  });

  it("fades from nothing at the tail to full ink at the head, never brighter behind than ahead", () => {
    expect(TAIL_STOPS[0]).toEqual([0, 0]);
    expect(TAIL_STOPS.at(-1)).toEqual([1, 1]);
    for (let i = 1; i < TAIL_STOPS.length; i++) {
      expect(TAIL_STOPS[i][0]).toBeGreaterThan(TAIL_STOPS[i - 1][0]);
      expect(TAIL_STOPS[i][1]).toBeGreaterThan(TAIL_STOPS[i - 1][1]);
    }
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

  it("cross the bridge in about 0.2 seconds when near and about 0.8 when far", () => {
    const field = createStarField();
    const crossing = (name: string) => {
      const times = field
        .frame(0)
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

describe("the field", () => {
  it("is the same for a seed, and another seed gives another", () => {
    const a = createStarField(11);
    const b = createStarField(11);
    const c = createStarField(12);
    for (const t of [0, 0.5, 3.3, 100]) expect(fingerprint(a.frame(t))).toBe(fingerprint(b.frame(t)));
    expect(fingerprint(a.frame(3.3))).not.toBe(fingerprint(c.frame(3.3)));
    expect(createStarField().seed).toBe(STAR_SEED);
  });

  it("has one star for every slot, every moment, with ids that stay put", () => {
    const field = createStarField();
    for (const t of [0, 1.7, 60, 12345.6]) {
      const stars = field.frame(t);
      expect(stars).toHaveLength(STAR_COUNT);
      expect(stars.map((s) => s.id)).toEqual(Array.from({ length: STAR_COUNT }, (_, i) => i));
    }
    // Layers are listed far, mid, near, in their counts.
    expect(field.frame(0).filter((s) => s.layer === "far")).toHaveLength(layerOf("far").count);
    expect(field.frame(0).filter((s) => s.layer === "mid")).toHaveLength(layerOf("mid").count);
    expect(field.frame(0).filter((s) => s.layer === "near")).toHaveLength(layerOf("near").count);
  });

  it("keeps every layer's speeds, sizes and brightness in its range, and every streak as long as its speed says", () => {
    const field = createStarField();
    const speeds = new Map<string, number[]>();
    // Violations are counted, not asserted one by one: there are tens of thousands of stars to check.
    const wrong: string[] = [];
    for (let t = 0; t < 30; t += 0.37) {
      for (const star of field.frame(t)) {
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
    const near = createStarField().frame(0).filter((s) => s.layer === "near");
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
    for (let t = 0; t < 200; t += 0.173) {
      for (const star of field.frame(t)) {
        counts[Math.min(bands - 1, Math.floor(((star.y - BRIDGE.y) / BRIDGE.height) * bands))]++;
        total++;
      }
    }
    for (const count of counts) expect(Math.abs(count / total - 1 / bands)).toBeLessThan(0.012);
    // And they are not lined up: many different heights in one frame, none shared by a pile of stars.
    const rows = new Map<number, number>();
    for (const star of field.frame(5)) rows.set(Math.round(star.y * 10), (rows.get(Math.round(star.y * 10)) ?? 0) + 1);
    expect(rows.size).toBeGreaterThan(STAR_COUNT / 4);
  });

  it("has no slant: a star's height tells nothing about where along the bridge it is", () => {
    const field = createStarField();
    const xs: number[] = [];
    const ys: number[] = [];
    for (let t = 0; t < 60; t += 0.29) {
      for (const star of field.frame(t)) {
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
    expect(Object.keys(field.frame(0)[0]).filter((key) => /^y/.test(key))).toEqual(["y"]);
  });

  it("is the same at the same time however the frames came: 30, 60 or 144 a second, forwards or backwards", () => {
    const run = (rate: number, until: number) => {
      const field = createStarField();
      let last: Star[] = [];
      const steps = Math.round(until * rate);
      for (let i = 0; i <= steps; i++) last = field.frame(i / rate);
      return fingerprint(last);
    };
    // 10 seconds is a whole number of frames at every rate below.
    const at30 = run(30, 10);
    expect(run(60, 10)).toBe(at30);
    expect(run(144, 10)).toBe(at30);
    // And a field that was asked about other times first gives the same frame: nothing is remembered.
    const field = createStarField();
    field.frame(99);
    field.frame(3);
    field.frame(10.5);
    expect(fingerprint(field.frame(10))).toBe(at30);
    expect(fingerprint(createStarField().frame(10))).toBe(at30);
    // Time that is not a time is no time at all.
    expect(fingerprint(createStarField().frame(-5))).toBe(fingerprint(createStarField().frame(0)));
    expect(fingerprint(createStarField().frame(Number.NaN))).toBe(fingerprint(createStarField().frame(0)));
  });

  it("starts every star at the left edge and retires it past the right edge, and only there", () => {
    const field = createStarField();
    const dt = 1 / 240;
    let previous = field.frame(0);
    let retired = 0;
    let moved = 0;
    // Violations are counted, not asserted one by one: there are hundreds of thousands of moments to check.
    const wrong: string[] = [];
    const near = (a: number, b: number, tolerance = 1e-6) => Math.abs(a - b) <= tolerance;
    for (let i = 1; i <= 240 * 4; i++) {
      const now = field.frame(i * dt);
      for (let index = 0; index < now.length; index++) {
        const star = now[index];
        const before = previous[index];
        // Always between the two edges: the head is out from under the left block, the tail is not past the right.
        if (star.x < EDGE.left || star.tail > EDGE.right + 1e-9 || star.x > EDGE.right + star.length + 1e-9) wrong.push(`outside ${star.id}@${i}`);
        if (star.trip === before.trip) {
          // The same star moves right, by its speed.
          if (!near(star.x - before.x, star.speed * dt)) wrong.push(`step ${star.id}@${i}`);
          moved++;
        } else {
          // A new star: it starts at the left edge (its head within one step of it, its tail still under the left block),
          // and the old one had left at the right edge (its tail within one step of it).
          if (star.trip !== before.trip + 1) wrong.push(`trip ${star.id}@${i}`);
          if (star.x - EDGE.left > star.speed * dt + 1e-9 || star.x < EDGE.left || star.tail >= EDGE.left) wrong.push(`spawn ${star.id}@${i}`);
          if (EDGE.right - before.tail > before.speed * dt + 1e-9 || before.tail > EDGE.right + 1e-9) wrong.push(`retire ${star.id}@${i}`);
          retired++;
        }
      }
      previous = now;
    }
    expect(wrong.slice(0, 5)).toEqual([]);
    expect(moved).toBeGreaterThan(100_000);
    // Over four seconds a lot of stars made their trip: the near ones many times.
    expect(retired).toBeGreaterThan(STAR_COUNT);
  });

  it("gives a retired star's slot a new height and brightness, not a copy of the last", () => {
    const field = createStarField();
    const slot = field.frame(0).find((s) => s.layer === "near")!;
    const period = (TRAVEL + slot.length) / slot.speed;
    const ys = new Set<number>();
    for (let trip = 0; trip < 12; trip++) ys.add(field.frame(trip * period + 0.0001).find((s) => s.id === slot.id)!.y);
    expect(ys.size).toBeGreaterThan(8);
  });

  it("keeps the count steady over a long run: no leaks, no bursts", () => {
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
    const steps = 30 * 600; // ten minutes
    for (let i = 0; i < steps; i++) {
      const stars = field.frame(i * dt);
      if (stars.length !== STAR_COUNT) wrongLength++; // nothing leaks and nothing is added
      let inside = 0;
      for (const star of stars) {
        if (star.x <= EDGE.right) inside++;
        if (star.trip > highestTrip) highestTrip = star.trip;
      }
      min = Math.min(min, inside);
      max = Math.max(max, inside);
    }
    expect(wrongLength).toBe(0);
    expect(expectedInside).toBeGreaterThan(STAR_COUNT * 0.6);
    // Never a burst or a drought: within a tenth of the expected figure, ten minutes on.
    expect(min).toBeGreaterThan(expectedInside * 0.9);
    expect(max).toBeLessThan(expectedInside * 1.1);
    // The stars did cycle (trips ran into the hundreds), and the last frame is as full as the first.
    expect(highestTrip).toBeGreaterThan(300);
    expect(field.frame(600)).toHaveLength(STAR_COUNT);
  });

  it("spreads the stars along the bridge as evenly as across it", () => {
    const field = createStarField();
    const bands = 5;
    const counts = new Array<number>(bands).fill(0);
    let total = 0;
    for (let t = 0; t < 120; t += 0.211) {
      for (const star of field.frame(t)) {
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
});

describe("how bright the bridge is", () => {
  // The ink the stars lay on the bridge, as a share of a solid fill: each star's area in view, times its brightness, times
  // how bright a streak is on average (its tail fades from nothing to full, which is a little under a half). The field this
  // one replaced (220, 140 and 40 stars) laid down 0.09; a slab would be 1.
  it("is a dense river of light and not a slab: about twice what it was, and nowhere near solid", () => {
    const meanTail = TAIL_STOPS.slice(1).reduce((sum, [offset, opacity], i) => sum + ((offset - TAIL_STOPS[i][0]) * (opacity + TAIL_STOPS[i][1])) / 2, 0);
    const field = createStarField();
    let ink = 0;
    let frames = 0;
    for (let t = 0; t < 30; t += 0.37) {
      for (const star of field.frame(t)) {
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

describe("the still frame", () => {
  it("is the field at one fixed moment, with only the stars that show", () => {
    const stills = stillStars();
    expect(stills.length).toBeGreaterThan(STAR_COUNT * 0.95);
    expect(stills.every(isShown)).toBe(true);
    expect(fingerprint(stills)).toBe(fingerprint(createStarField().frame(STILL_TIME).filter(isShown)));
    // The same thing every time it is made: the server and the browser write the same markup.
    expect(fingerprint(stillStars())).toBe(fingerprint(stills));
  });

  it("has every depth in it", () => {
    const layers = new Set(stillStars().map((s) => s.layer));
    expect([...layers].sort()).toEqual(["far", "mid", "near"]);
  });

  it("only counts a star that has come out from under the left block and not yet gone into the right", () => {
    const base = { id: 0, trip: 0, layer: "far", y: 40, length: 6, width: 0.3, alpha: 0.4, speed: 200, glow: false } as const;
    expect(isShown({ ...base, x: EDGE.left, tail: EDGE.left - 6 })).toBe(false);
    expect(isShown({ ...base, x: EDGE.left + 1, tail: EDGE.left - 5 })).toBe(true);
    expect(isShown({ ...base, x: EDGE.right + 5, tail: EDGE.right - 1 })).toBe(true);
    expect(isShown({ ...base, x: EDGE.right + 6, tail: EDGE.right })).toBe(false);
  });
});

describe("the still, written short", () => {
  it("writes a number as short as it can be: rounded, no trailing zeros, no leading one", () => {
    expect(compact(130.46)).toBe("130.5");
    expect(compact(130)).toBe("130");
    expect(compact(0.4)).toBe(".4");
    expect(compact(-0.46)).toBe("-.5");
    expect(compact(-8.14)).toBe("-8.1");
    expect(compact(0.35, 2)).toBe(".35");
    expect(compact(2.171, 2)).toBe("2.17");
    expect(compact(0)).toBe("0");
  });

  it("draws a star as one level box, from its tail: right by its length, down by its thickness, back", () => {
    expect(streakPath(130.46, 30.2, 8.14, 0.4)).toBe("M130.5 30.2h8.1v.4h-8.1");
    expect(streakPath(-1, 2, 5, 0.35)).toBe("M-1 2h5v.35h-5");
  });

  it("holds the stars in a few groups of near brightness, and the glows apart, behind", () => {
    const stills = stillStars();
    const groups = stillGroups(stills);
    const glows = stills.filter((star) => star.glow).length;
    // One path for every star and for every glow, no more and no fewer.
    expect(groups.flatMap((group) => group.paths)).toHaveLength(stills.length + glows);
    expect(groups.filter((group) => group.glow).flatMap((group) => group.paths)).toHaveLength(glows);
    // A few groups, not one for each star: that is what keeps the markup light.
    expect(groups.length).toBeLessThanOrEqual(24);
    expect(groups.length).toBeGreaterThanOrEqual(8);
    // Each group's brightness is a multiple of its step, in (0, 1], and no two groups share one.
    const keys = new Set<string>();
    for (const group of groups) {
      const step = group.glow ? STILL_STEP.glow : STILL_STEP.star;
      expect(group.opacity).toBeGreaterThan(0);
      expect(group.opacity).toBeLessThanOrEqual(1);
      expect(Math.abs(group.opacity / step - Math.round(group.opacity / step))).toBeLessThan(1e-6);
      keys.add(`${group.glow} ${group.opacity}`);
    }
    expect(keys.size).toBe(groups.length);
    // Glows first (they sit behind), then the stars, and the dimmest first inside each kind so the brightest is on top.
    expect(groups.map((group) => group.glow)).toEqual([...groups.map((group) => group.glow)].sort((a, b) => Number(b) - Number(a)));
    for (const glow of [true, false]) {
      const of = groups.filter((group) => group.glow === glow).map((group) => group.opacity);
      expect(of).toEqual([...of].sort((a, b) => a - b));
    }
    // Only near stars have a glow, and it is faint.
    expect(Math.max(...groups.filter((group) => group.glow).map((group) => group.opacity))).toBeLessThanOrEqual(0.17);
  });

  it("keeps each star's brightness to within half a step, and its place and size to a tenth of a unit", () => {
    const stills = stillStars();
    const byKey = new Map(stillGroups(stills).flatMap((group) => group.paths.map((path) => [`${group.glow} ${path}`, group.opacity] as const)));
    for (const star of stills) {
      const path = streakPath(star.tail, star.y - star.width / 2, star.length, star.width);
      expect(Math.abs(byKey.get(`false ${path}`)! - star.alpha)).toBeLessThanOrEqual(STILL_STEP.star / 2 + 1e-9);
      const [, x, y, length, thickness] = /^M(-?[\d.]+) (-?[\d.]+)h(-?[\d.]+)v(-?[\d.]+)h-?[\d.]+$/.exec(path)!.map(Number) as number[];
      expect(Math.abs(x - star.tail)).toBeLessThanOrEqual(0.05 + 1e-9);
      expect(Math.abs(y - (star.y - star.width / 2))).toBeLessThanOrEqual(0.05 + 1e-9);
      expect(Math.abs(length - star.length)).toBeLessThanOrEqual(0.05 + 1e-9);
      expect(Math.abs(thickness - star.width)).toBeLessThanOrEqual(0.005 + 1e-9);
    }
  });

  it("is the same every time it is made: the server and the browser write the same markup", () => {
    expect(JSON.stringify(stillGroups(stillStars()))).toBe(JSON.stringify(stillGroups(stillStars())));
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
});
