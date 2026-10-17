import { describe, expect, it } from "vitest";
import {
  AXIS,
  BRIDGE,
  CARRIED_SPEC,
  createWarpField,
  headLead,
  LAYERS,
  LENS,
  MARK_BOX,
  lensHeight,
  lensY,
  MOUTH,
  photoRect,
  PHOTOS,
  seeded,
  stillFrame,
  streakFrame,
  streakLength,
  streakSpeed,
  TIMING,
  warpEase,
  warpSlope,
  type Carried,
  type Frame,
  type Streak,
  type WarpField,
} from "./warpField";

/** Runs a field forward by `seconds` in steps of `dt`, handing each moment to `visit`. */
function run(field: WarpField, seconds: number, dt: number, visit: (field: WarpField) => void = () => {}) {
  const steps = Math.round(seconds / dt);
  for (let i = 0; i < steps; i++) {
    field.step(dt);
    visit(field);
  }
}

/** Everything about a frame that a viewer could tell apart, rounded so that float noise does not count. */
function fingerprint(frame: Frame): string {
  const r = (n: number) => Math.round(n * 1e6) / 1e6;
  // In id order: the order things are listed in is not something a viewer can see (light adds up either way).
  const byId = <T extends { id: number }>(items: T[]) => [...items].sort((a, b) => a.id - b.id || (a as { side?: string }).side?.localeCompare((b as { side?: string }).side ?? "") || 0);
  return JSON.stringify({
    streaks: byId(frame.streaks).map((s) => [s.id, s.tone, r(s.head.x), r(s.head.y), r(s.tail.x), r(s.length), r(s.intensity)]),
    specks: byId(frame.specks).map((s) => [s.id, s.side, s.tone, r(s.x), r(s.y), r(s.alpha), s.ring ? r(s.ring.radius) : null]),
    flashes: byId(frame.flashes).map((f) => [f.id, f.tone, r(f.radius), r(f.alpha)]),
  });
}

const aliveEmbers = (field: WarpField): Carried[] => field.carried.filter((c) => c.tone === "ember" && c.jump <= field.time && field.time < c.end);

describe("the bridge's geometry", () => {
  it("is the mark's own bridge: x 122 to 247, y 24 to 64", () => {
    expect(BRIDGE).toEqual({ x: 122, y: 24, width: 125, height: 40 });
    expect(MOUTH).toEqual({ left: 122, right: 247 });
    expect(AXIS).toBe(44);
  });

  it("bows like a gentle lens: narrow at both mouths, widest in the middle, and always inside the bridge", () => {
    expect(lensHeight(MOUTH.left)).toBeCloseTo(LENS.mouth, 6);
    expect(lensHeight(MOUTH.right)).toBeCloseTo(LENS.mouth, 6);
    expect(lensHeight((MOUTH.left + MOUTH.right) / 2)).toBeCloseTo(LENS.belly, 6);
    expect(lensHeight(150)).toBeGreaterThan(lensHeight(130));
    expect(lensHeight(184.5)).toBeGreaterThan(lensHeight(150));
    // Symmetric about the middle line, and the straight path (offset 0) never bows.
    expect(lensY(160, 0.5) - AXIS).toBeCloseTo(AXIS - lensY(160, -0.5), 9);
    expect(lensY(160, 0)).toBe(AXIS);
    // The widest path leaves room for its halo inside the bridge, and the bow is subtle: under a third of its height.
    expect(AXIS - lensY(184.5, -1)).toBeLessThan(BRIDGE.height / 2 - 4);
    expect(LENS.belly - LENS.mouth).toBeLessThan(BRIDGE.height / 3);
  });
});

describe("the warp", () => {
  it("accelerates out of the left mouth, peaks mid-bridge and slows into the right one", () => {
    expect(warpEase(0)).toBe(0);
    expect(warpEase(1)).toBe(1);
    expect(warpEase(0.5)).toBeCloseTo(0.5, 9);
    expect(warpSlope(0)).toBe(0);
    expect(warpSlope(1)).toBe(0);
    expect(warpSlope(0.5)).toBe(1.5);
    for (let i = 1; i < 25; i++) expect(warpSlope((i + 1) / 50)).toBeGreaterThan(warpSlope(i / 50));
    for (let i = 26; i < 49; i++) expect(warpSlope((i + 1) / 50)).toBeLessThan(warpSlope(i / 50));
    // The path never goes backwards.
    for (let i = 0; i < 100; i++) expect(warpEase((i + 1) / 100)).toBeGreaterThanOrEqual(warpEase(i / 100));
  });

  it("makes a streak as long as it is fast: a point at both mouths, its longest at speed", () => {
    for (const spec of [...LAYERS, CARRIED_SPEC]) {
      const duration = spec.duration;
      expect(streakLength(spec, duration, 0)).toBe(0);
      expect(streakLength(spec, duration, 1)).toBe(0);
      expect(streakLength(spec, duration, 0.5)).toBeCloseTo(spec.maxLength, 9);
      // Near the mouths it is nearly a point.
      expect(streakLength(spec, duration, 0.02)).toBeLessThan(spec.maxLength * 0.1);
      expect(streakLength(spec, duration, 0.98)).toBeLessThan(spec.maxLength * 0.1);
      // Length is proportional to speed, all along: one ratio.
      const ratio = spec.maxLength / streakSpeed(duration, 0.5);
      for (let i = 1; i < 20; i++) expect(streakLength(spec, duration, i / 20)).toBeCloseTo(ratio * streakSpeed(duration, i / 20), 9);
      // So it grows with speed up to the middle and shrinks after.
      for (let i = 1; i < 10; i++) expect(streakLength(spec, duration, (i + 1) / 20)).toBeGreaterThan(streakLength(spec, duration, i / 20));
    }
  });

  it("keeps the layers apart: far is thin, dim and slow, near is thick, bright and fast", () => {
    const [far, mid, near] = LAYERS;
    expect(far.width).toBeLessThan(mid.width);
    expect(mid.width).toBeLessThan(near.width);
    expect(far.alpha).toBeLessThan(mid.alpha);
    expect(mid.alpha).toBeLessThan(near.alpha);
    expect(far.duration).toBeGreaterThan(mid.duration);
    expect(mid.duration).toBeGreaterThan(near.duration);
    expect(far.maxLength).toBeLessThan(near.maxLength);
    // The carried streak is the brightest of all.
    expect(CARRIED_SPEC.alpha).toBeGreaterThanOrEqual(near.alpha);
    expect(CARRIED_SPEC.width).toBeGreaterThan(near.width);
  });

  it("frames a streak on its lens: a point at each mouth, a long streak in the middle, never outside the bridge's reach", () => {
    const streak: Streak = { id: 1, layer: 2, offset: -0.8, born: 10, duration: 2, carried: false, tone: "ink" };
    expect(streakFrame(streak, 9.99)).toBeNull();
    expect(streakFrame(streak, 12)).toBeNull();
    const start = streakFrame(streak, 10.0001)!;
    expect(start.length).toBeLessThan(0.02);
    expect(start.head.x).toBeCloseTo(MOUTH.left, 1);
    const middle = streakFrame(streak, 11)!;
    expect(middle.length).toBeCloseTo(LAYERS[2].maxLength, 6);
    expect(middle.head.x).toBeGreaterThan(middle.tail.x);
    expect(middle.speed).toBeGreaterThan(streakFrame(streak, 10.2)!.speed);
    expect(middle.intensity).toBeGreaterThan(streakFrame(streak, 10.1)!.intensity);
    const end = streakFrame(streak, 11.9999)!;
    expect(end.length).toBeLessThan(0.02);
    expect(end.head.x).toBeCloseTo(MOUTH.right, 1);
    // Its control point puts the curve through the lens: the middle of the curve is on the lens path.
    const curveMiddleY = 0.25 * middle.tail.y + 0.5 * middle.control.y + 0.25 * middle.head.y;
    expect(curveMiddleY).toBeCloseTo(lensY((middle.head.x + middle.tail.x) / 2, -0.8), 6);
    // The head is above (or at) the lens at its own x: it follows the lens.
    expect(middle.head.y).toBeCloseTo(lensY(middle.head.x, -0.8), 9);
  });

  it("keeps the head of every streak in the bridge: it flies in sharp, and shrinks into the right mouth with its head in view", () => {
    expect(headLead(0)).toBeCloseTo(0.55, 9);
    expect(headLead(1)).toBe(0);
    for (let i = 1; i <= 20; i++) expect(headLead(i / 20)).toBeLessThanOrEqual(headLead((i - 1) / 20));
    for (const [index, spec] of [...LAYERS, CARRIED_SPEC].entries()) {
      const streak: Streak = { id: 1, layer: Math.min(index, 2), offset: 0.3, born: 0, duration: spec.duration, carried: index === 3, tone: "ink" };
      let last: number = MOUTH.left;
      for (let i = 1; i < 1000; i++) {
        const frame = streakFrame(streak, (i / 1000) * spec.duration)!;
        // Never past the right mouth, and never backwards: the head only goes one way.
        expect(frame.head.x).toBeLessThanOrEqual(MOUTH.right + 1e-9);
        expect(frame.head.x).toBeGreaterThanOrEqual(last);
        expect(frame.tail.x).toBeLessThanOrEqual(frame.head.x);
        last = frame.head.x;
      }
    }
  });

  it("fades a streak in and out over its first and last twentieth, so a point does not pop", () => {
    const streak: Streak = { id: 1, layer: 1, offset: 0.2, born: 0, duration: 2, carried: false, tone: "ink" };
    expect(streakFrame(streak, 0.0001)!.intensity).toBeLessThan(0.01);
    expect(streakFrame(streak, 1.9999)!.intensity).toBeLessThan(0.01);
    expect(streakFrame(streak, 1)!.intensity).toBeCloseTo(LAYERS[1].alpha, 6);
  });
});

describe("seeding", () => {
  it("gives the same stream for the same seed, and another for another", () => {
    const a = seeded(42);
    const b = seeded(42);
    const c = seeded(43);
    const first = Array.from({ length: 8 }, () => a());
    expect(Array.from({ length: 8 }, () => b())).toEqual(first);
    expect(Array.from({ length: 8 }, () => c())).not.toEqual(first);
    for (const n of first) {
      expect(n).toBeGreaterThanOrEqual(0);
      expect(n).toBeLessThan(1);
    }
  });

  it("draws the same picture every load, and a different one from another seed", () => {
    expect(fingerprint(createWarpField(7).frame())).toBe(fingerprint(createWarpField(7).frame()));
    expect(fingerprint(createWarpField(7).frame())).not.toBe(fingerprint(createWarpField(8).frame()));
    expect(fingerprint(stillFrame())).toBe(fingerprint(createWarpField().frame()));
    const a = createWarpField();
    const b = createWarpField();
    run(a, 40, 1 / 60);
    run(b, 40, 1 / 60);
    expect(fingerprint(a.frame())).toBe(fingerprint(b.frame()));
  });

  it("does not depend on the frame rate: the same time is the same picture however it was reached", () => {
    const fine = createWarpField();
    const coarse = createWarpField();
    const oneStep = createWarpField();
    run(fine, 60, 1 / 120);
    run(coarse, 60, 1 / 24);
    oneStep.step(60);
    // Irregular frames too, as a real display gives.
    const jittery = createWarpField();
    let left = 60;
    let i = 0;
    while (left > 1e-9) {
      const dt = Math.min(left, [0.016, 0.033, 0.017, 0.05, 0.008][i++ % 5]);
      jittery.step(dt);
      left -= dt;
    }
    expect(coarse.time).toBeCloseTo(60, 6);
    expect(fingerprint(coarse.frame())).toBe(fingerprint(fine.frame()));
    expect(fingerprint(oneStep.frame())).toBe(fingerprint(fine.frame()));
    expect(fingerprint(jittery.frame())).toBe(fingerprint(fine.frame()));
  });

  it("ignores a step that is not a forward, finite one", () => {
    const field = createWarpField();
    const before = fingerprint(field.frame());
    for (const dt of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) field.step(dt);
    expect(field.time).toBe(0);
    expect(fingerprint(field.frame())).toBe(before);
  });
});

describe("the opening frame", () => {
  const frame = stillFrame();

  it("is full on every depth layer, and is the same field the canvas starts from", () => {
    for (const layer of LAYERS) {
      expect(frame.streaks.filter((s) => s.layer === layer.name && !s.carried).length, layer.name).toBeGreaterThanOrEqual(1);
    }
    expect(frame.streaks.length).toBeGreaterThanOrEqual(8);
    expect(frame.time).toBe(0);
  });

  it("has the ember halfway across the bridge, the only one", () => {
    const embers = frame.streaks.filter((s) => s.tone === "ember");
    expect(embers).toHaveLength(1);
    expect(embers[0].carried).toBe(true);
    expect(embers[0].progress).toBeGreaterThan(0.3);
    expect(embers[0].progress).toBeLessThan(0.7);
    expect(frame.specks.filter((s) => s.tone === "ember")).toHaveLength(0);
  });

  it("shows two or three specks in each block, none of them close to a mouth's edge", () => {
    const left = frame.specks.filter((s) => s.side === "left");
    const right = frame.specks.filter((s) => s.side === "right");
    expect(left.length).toBeGreaterThanOrEqual(2);
    expect(left.length).toBeLessThanOrEqual(3);
    expect(right.length).toBeGreaterThanOrEqual(1);
    expect(right.length).toBeLessThanOrEqual(3);
    for (const speck of left) expect(speck.x).toBeLessThan(MOUTH.left);
    for (const speck of right) expect(speck.x).toBeGreaterThanOrEqual(MOUTH.right);
  });
});

describe("a carried speck", () => {
  const field = createWarpField();
  run(field, 20, 1 / 60);
  const c = field.carried.find((item) => item.tone === "ink" && item.spawn > 10) ?? field.carried[0];

  it("drifts towards the left mouth, jumps into the bridge, exits the right mouth and lands in the right block", () => {
    expect(c.spawn).toBeLessThan(c.jump);
    expect(c.jump).toBeLessThan(c.land);
    expect(c.land).toBeLessThan(c.rest);
    expect(c.rest).toBeLessThan(c.fadeAt);
    expect(c.fadeAt).toBeLessThan(c.end);
    expect(c.from.x).toBeLessThan(MOUTH.left);
    expect(c.to.x).toBeGreaterThan(MOUTH.right);
    expect(c.mouth.x).toBe(MOUTH.left);
    expect(c.exit.x).toBe(MOUTH.right);
    // The jump is the streak's birth, and the landing is its arrival.
    expect(c.streak.born).toBe(c.jump);
    expect(c.streak.born + c.streak.duration).toBeCloseTo(c.land, 9);
    expect(c.streak.carried).toBe(true);
    // It enters and leaves the bridge on the lens, so the speck leaves where the light did.
    expect(c.mouth.y).toBeCloseTo(lensY(MOUTH.left, c.streak.offset), 9);
    expect(c.exit.y).toBeCloseTo(lensY(MOUTH.right, c.streak.offset), 9);
  });

  it("is a speck on the left until it jumps, then a streak, then a speck on the right", () => {
    const at = (t: number) => {
      const f = createWarpField();
      f.step(Math.max(t, 1e-9));
      return f.frame();
    };
    const sideAt = (t: number) => at(t).specks.filter((s) => s.id === c.id).map((s) => s.side);
    expect(sideAt((c.spawn + c.jump) / 2)).toEqual(["left"]);
    expect(sideAt(c.jump + 0.5)).toEqual([]);
    expect(at(c.jump + 0.5).streaks.some((s) => s.id === c.streak.id)).toBe(true);
    expect(sideAt(c.land + 0.5)).toEqual(["right"]);
    expect(at(c.land + 0.5).streaks.some((s) => s.id === c.streak.id)).toBe(false);
  });

  it("flashes faintly at the left mouth when it jumps, and again, smaller, as it arrives", () => {
    const f = createWarpField();
    f.step(c.jump + 0.1);
    const jump = f.frame().flashes.filter((flash) => flash.id === c.id);
    expect(jump).toHaveLength(1);
    expect(jump[0].x).toBe(MOUTH.left);
    expect(jump[0].alpha).toBeGreaterThan(0);
    expect(jump[0].alpha).toBeLessThanOrEqual(0.5);
    const g = createWarpField();
    g.step(c.land + 0.1);
    const land = g.frame().flashes.filter((flash) => flash.id === c.id);
    expect(land).toHaveLength(1);
    expect(land[0].x).toBe(MOUTH.right);
    expect(land[0].alpha).toBeLessThan(jump[0].alpha);
    const h = createWarpField();
    h.step(c.jump + TIMING.flash + 0.5);
    expect(h.frame().flashes.filter((flash) => flash.id === c.id && flash.x === MOUTH.left)).toHaveLength(0);
  });

  it("pulses once when it comes to rest, a ring that spreads and fades out", () => {
    const rings: number[] = [];
    const strengths: number[] = [];
    const f = createWarpField();
    f.step(c.land);
    let guard = 0;
    while (f.time < c.end && guard++ < 10_000) {
      f.step(1 / 60);
      const speck = f.frame().specks.find((s) => s.id === c.id && s.side === "right");
      if (speck?.ring) {
        rings.push(speck.ring.radius);
        strengths.push(speck.ring.alpha);
      }
    }
    expect(rings.length).toBeGreaterThan(30);
    for (let i = 1; i < rings.length; i++) {
      expect(rings[i]).toBeGreaterThanOrEqual(rings[i - 1]);
      expect(strengths[i]).toBeLessThanOrEqual(strengths[i - 1]);
    }
    expect(strengths[strengths.length - 1]).toBeLessThan(0.02);
    // And it happens during one stretch only, which starts at rest.
    expect(rings.length / 60).toBeLessThanOrEqual(TIMING.ring + 0.1);
  });

  it("holds, then fades out, and is gone", () => {
    const alphaAt = (t: number) => {
      const f = createWarpField();
      f.step(t);
      return f.frame().specks.find((s) => s.id === c.id && s.side === "right")?.alpha ?? 0;
    };
    expect(alphaAt(c.rest + 0.1)).toBeCloseTo(1, 6);
    expect(alphaAt(c.fadeAt - 0.01)).toBeGreaterThan(0.99);
    expect(alphaAt((c.fadeAt + c.end) / 2)).toBeGreaterThan(0);
    expect(alphaAt((c.fadeAt + c.end) / 2)).toBeLessThan(1);
    expect(alphaAt(c.end - 0.01)).toBeLessThan(0.01);
    expect(alphaAt(c.end + 0.01)).toBe(0);
    // A few seconds, not for ever.
    expect(c.end - c.rest).toBeGreaterThanOrEqual(4);
    expect(c.end - c.rest).toBeLessThanOrEqual(8);
  });
});

describe("the ember", () => {
  /** Every carried jump in a long run, in order, and when each ember was alive. */
  function long(seconds: number) {
    const field = createWarpField();
    const seen = new Map<number, Carried>();
    let most = 0;
    let mostStreaks = 0;
    run(field, seconds, 1 / 30, (f) => {
      for (const c of f.carried) seen.set(c.id, c);
      most = Math.max(most, aliveEmbers(f).length);
      mostStreaks = Math.max(mostStreaks, f.frame().streaks.filter((s) => s.tone === "ember").length);
    });
    return { jumps: [...seen.values()].sort((a, b) => a.jump - b.jump), most, mostStreaks };
  }
  const { jumps, most, mostStreaks } = long(900);
  const embers = jumps.filter((c) => c.tone === "ember");

  it("is one carried streak in two or three, every 8 to 10 seconds, and there is never more than one at a time", () => {
    expect(embers.length).toBeGreaterThan(80);
    for (let i = 1; i < embers.length; i++) {
      const gap = embers[i].jump - embers[i - 1].jump;
      expect(gap).toBeGreaterThanOrEqual(TIMING.emberEvery[0] - 1e-9);
      expect(gap).toBeLessThanOrEqual(TIMING.emberEvery[1] + 1e-9);
    }
    expect(most).toBe(1);
    expect(mostStreaks).toBe(1);
    // A rare colour: it takes the place of one jump in two or three, never most of them.
    expect(embers.length / jumps.length).toBeLessThan(0.45);
    expect(embers.length / jumps.length).toBeGreaterThan(0.25);
  });

  it("is over before the next one begins: its whole life is shorter than the gap between two", () => {
    for (let i = 1; i < embers.length; i++) expect(embers[i - 1].end).toBeLessThan(embers[i].jump);
    // Its speck holds for less time than an ink one, so it never lingers.
    expect(TIMING.holdEmber).toBeLessThan(TIMING.hold);
    expect(TIMING.emberEvery[0]).toBeGreaterThan(CARRIED_SPEC.duration + TIMING.settle + TIMING.holdEmber + TIMING.fadeOutEmber);
  });

  it("lands as an ember speck, flies as an ember streak and starts as an ink speck in the left field", () => {
    const ember = embers[5];
    const f = createWarpField();
    f.step(ember.jump + 1);
    expect(f.frame().streaks.find((s) => s.id === ember.streak.id)!.tone).toBe("ember");
    const g = createWarpField();
    g.step(ember.rest + 0.5);
    expect(g.frame().specks.find((s) => s.id === ember.id)!.tone).toBe("ember");
    const h = createWarpField();
    h.step((ember.spawn + ember.jump) / 2);
    expect(h.frame().specks.find((s) => s.id === ember.id)!.tone).toBe("ink");
  });

  it("is under 5% of what is on screen: a streak and a speck among many", () => {
    const f = createWarpField();
    let worst = 0;
    run(f, 120, 1 / 30, () => {
      const frame = f.frame();
      const ember = frame.streaks.filter((s) => s.tone === "ember").length + frame.specks.filter((s) => s.tone === "ember").length;
      const all = frame.streaks.length + frame.specks.length;
      worst = Math.max(worst, ember / all);
    });
    expect(worst).toBeLessThan(0.1);
    // In the opening frame it is one of a dozen or more.
    const opening = stillFrame();
    expect(opening.streaks.filter((s) => s.tone === "ember").length / (opening.streaks.length + opening.specks.length)).toBeLessThan(0.1);
  });
});

describe("a long run", () => {
  it("holds a stable count of streaks, specks and flashes: nothing piles up", () => {
    const field = createWarpField();
    const samples: { streaks: number; ambient: number[]; left: number; right: number; carried: number; stored: number }[] = [];
    run(field, 1800, 1 / 30, (f) => {
      const frame = f.frame();
      samples.push({
        streaks: frame.streaks.length,
        ambient: LAYERS.map((layer) => frame.streaks.filter((s) => s.layer === layer.name && !s.carried).length),
        left: frame.specks.filter((s) => s.side === "left").length,
        right: frame.specks.filter((s) => s.side === "right").length,
        carried: f.carried.length,
        stored: f.streaks.length,
      });
    });
    const max = (pick: (s: (typeof samples)[number]) => number) => Math.max(...samples.map(pick));
    const min = (pick: (s: (typeof samples)[number]) => number) => Math.min(...samples.map(pick));
    // Streaks: always enough to fill the channel, never more than it can hold.
    expect(min((s) => s.streaks)).toBeGreaterThanOrEqual(5);
    expect(max((s) => s.streaks)).toBeLessThanOrEqual(22);
    LAYERS.forEach((layer, i) => {
      // A layer holds about duration / interval at a time, give or take what chance does.
      const steady = layer.duration / layer.interval;
      expect(max((s) => s.ambient[i]), layer.name).toBeLessThanOrEqual(Math.ceil(steady * 2) + 1);
      expect(min((s) => s.ambient[i]), layer.name).toBeGreaterThanOrEqual(1);
    });
    // The first half of the run holds as many as the second half: no creep.
    const half = samples.length / 2;
    const mean = (rows: typeof samples, pick: (s: (typeof samples)[number]) => number) => rows.reduce((sum, s) => sum + pick(s), 0) / rows.length;
    expect(Math.abs(mean(samples.slice(0, half), (s) => s.streaks) - mean(samples.slice(half), (s) => s.streaks))).toBeLessThan(0.75);
    // Specks: two or three in a block (one or four at the edges), and the books are kept: finished items are dropped.
    expect(max((s) => s.left)).toBeLessThanOrEqual(4);
    expect(max((s) => s.right)).toBeLessThanOrEqual(4);
    expect(min((s) => s.left)).toBeGreaterThanOrEqual(1);
    expect(max((s) => s.carried)).toBeLessThanOrEqual(7);
    expect(max((s) => s.stored)).toBeLessThanOrEqual(30);
  });

  it("lets every landed speck fade out: a speck's whole life is bounded", () => {
    const field = createWarpField();
    const lives = new Map<number, { first: number; last: number }>();
    run(field, 300, 1 / 30, (f) => {
      for (const speck of f.frame().specks) {
        const life = lives.get(speck.id) ?? { first: f.time, last: f.time };
        life.last = f.time;
        lives.set(speck.id, life);
      }
    });
    const longest = Math.max(...[...lives.values()].map((life) => life.last - life.first));
    // Drift, jump, flight and rest all in: well under a minute, and it is a speck for nine to eleven seconds.
    expect(longest).toBeLessThan(TIMING.drift[1] + 1 + CARRIED_SPEC.duration + TIMING.settle + TIMING.hold + TIMING.fadeOut + 1);
    expect(lives.size).toBeGreaterThan(60);
  });

  it("shows its specks in the order they jump: a speck never appears already half way", () => {
    const field = createWarpField();
    const seen = new Map<number, Carried>();
    run(field, 300, 1 / 30, (f) => {
      for (const c of f.carried) seen.set(c.id, c);
    });
    const items = [...seen.values()].sort((a, b) => a.jump - b.jump);
    for (let i = 1; i < items.length; i++) expect(items[i].spawn).toBeGreaterThanOrEqual(items[i - 1].spawn);
  });

  it("keeps jumping at a calm rhythm: one every three to four seconds", () => {
    const field = createWarpField();
    const jumps = new Set<number>();
    const times: number[] = [];
    run(field, 600, 1 / 30, (f) => {
      for (const c of f.carried) {
        if (!jumps.has(c.id)) {
          jumps.add(c.id);
          times.push(c.jump);
        }
      }
    });
    times.sort((a, b) => a - b);
    for (let i = 1; i < times.length; i++) {
      expect(times[i] - times[i - 1]).toBeGreaterThanOrEqual(TIMING.minGap - 1e-9);
      // A calm gap, or a little longer when the ember is due.
      expect(times[i] - times[i - 1]).toBeLessThanOrEqual(TIMING.gap[1] + TIMING.minGap + 1e-9);
    }
    const mean = (times[times.length - 1] - times[0]) / (times.length - 1);
    expect(mean).toBeGreaterThan(3);
    expect(mean).toBeLessThan(4);
  });
});

describe("the photos' drift", () => {
  it("is a closed loop: after one period everything is where it was, and it never jumps", () => {
    for (const side of ["left", "right"] as const) {
      const photo = PHOTOS[side];
      expect(photo.period).toBeGreaterThanOrEqual(30);
      expect(photo.period).toBeLessThanOrEqual(40);
      for (const t of [0, 3.7, 11, 29.9]) {
        const a = photoRect(side, t);
        const b = photoRect(side, t + photo.period);
        expect(b.x).toBeCloseTo(a.x, 9);
        expect(b.y).toBeCloseTo(a.y, 9);
        expect(b.size).toBeCloseTo(a.size, 9);
      }
      // No bounce and no jump: between frames it moves by well under a pixel's worth (a mark unit is about 2 px).
      let last = photoRect(side, 0);
      for (let t = 1 / 60; t < photo.period * 2; t += 1 / 60) {
        const now = photoRect(side, t);
        expect(Math.hypot(now.x - last.x, now.y - last.y)).toBeLessThan(0.05);
        expect(Math.abs(now.size - last.size)).toBeLessThan(0.05);
        last = now;
      }
    }
  });

  it("always covers its block, with room to spare", () => {
    const blocks = { left: { x0: 0, x1: MOUTH.left }, right: { x0: MOUTH.right, x1: 397 } };
    for (const side of ["left", "right"] as const) {
      for (let t = 0; t < PHOTOS[side].period; t += 0.5) {
        const rect = photoRect(side, t);
        expect(rect.x).toBeLessThan(blocks[side].x0 - 2);
        expect(rect.x + rect.size).toBeGreaterThan(blocks[side].x1 + 2);
        expect(rect.y).toBeLessThan(-2);
        expect(rect.y + rect.size).toBeGreaterThan(MARK_BOX.height + 2);
      }
    }
  });

  it("is very slow: a few pixels a second at most", () => {
    // Mark units a second, at about 1.9 px a unit on the widest stage.
    for (const side of ["left", "right"] as const) {
      const a = photoRect(side, 10);
      const b = photoRect(side, 11);
      expect(Math.hypot(b.x - a.x, b.y - a.y)).toBeLessThan(2);
    }
  });
});
