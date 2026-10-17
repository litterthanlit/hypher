import { describe, expect, it } from "vitest";
import {
  AMBIENT,
  CHIP_AT,
  ITEM_LANES,
  LAYOUTS,
  RIBBONS,
  SKEW,
  TUCK,
  ambientFor,
  buildScene,
  chipPoint,
  crescentPath,
  curveDx,
  curveFor,
  curveX,
  curveY,
  lanePoint,
  runSamples,
  streamsOf,
  tAtShare,
  toPoint,
} from "./conduitGeometry";
import { DEMO_CARRIED } from "./marketingHeroDemo";
import { MARK_CLIPS } from "./hypherMarkMorph";

const layouts = Object.values(LAYOUTS);

describe("a lane's curve", () => {
  it("is widest where the skew says: x at t = 0.5 is the skew", () => {
    for (const skew of [0.2, 0.36, 0.5, 0.64, 0.8]) expect(curveX(curveFor(skew), 0.5)).toBeCloseTo(skew, 6);
  });

  it("runs from one end to the other, rising all the way", () => {
    for (const skew of [SKEW.a, SKEW.b]) {
      const curve = curveFor(skew);
      expect(curveX(curve, 0)).toBe(0);
      expect(curveX(curve, 1)).toBe(1);
      let previous = -1;
      for (let i = 0; i <= 100; i++) {
        const x = curveX(curve, i / 100);
        expect(x).toBeGreaterThan(previous);
        expect(curveDx(curve, i / 100)).toBeGreaterThan(0);
        previous = x;
      }
    }
  });

  it("keeps its control points inside the lane, so it never doubles back", () => {
    for (const skew of [SKEW.a, SKEW.b]) {
      const { a, b } = curveFor(skew);
      expect(a).toBeGreaterThan(0);
      expect(b).toBeLessThan(1);
      expect(b).toBeGreaterThan(a);
    }
  });

  it("bulges by one at its widest and not at all at its ends", () => {
    expect(curveY(0)).toBe(0);
    expect(curveY(1)).toBe(0);
    expect(curveY(0.5)).toBe(1);
  });

  it("is stream A's mirror image on stream B: it fans out of the mark the way it gathered into it", () => {
    expect(SKEW.a + SKEW.b).toBeCloseTo(1, 10);
    const a = curveFor(SKEW.a);
    const b = curveFor(SKEW.b);
    expect(b.a).toBeCloseTo(1 - a.b, 10);
    expect(b.b).toBeCloseTo(1 - a.a, 10);
  });

  it("finds the parameter for a share of the length", () => {
    const curve = curveFor(SKEW.a);
    for (const share of [0, 0.25, 0.5, 0.9, 1]) expect(curveX(curve, tAtShare(curve, share))).toBeCloseTo(share, 6);
  });

  it("puts a point on the lane in lane coordinates: u grows with the length, v with the bulge", () => {
    const curve = curveFor(SKEW.a);
    const t = tAtShare(curve, CHIP_AT);
    const lane = lanePoint(curve, 300, -40, t);
    expect(lane.u).toBeCloseTo(150, 4);
    expect(lane.v).toBeCloseTo(-40 * curveY(t), 6);
  });
});

describe("a crescent", () => {
  it("is one closed path that pinches to a point at both ends", () => {
    const path = crescentPath(curveFor(SKEW.a), 300, -20, 6);
    expect(path).toMatch(/^M0 0C[^Z]+Z$/);
    expect(path.match(/C/g)).toHaveLength(2);
    expect(path.endsWith("0 0Z")).toBe(true);
    const numbers = path.match(/-?\d+(\.\d+)?/g)!.map(Number);
    expect(numbers.every(Number.isFinite)).toBe(true);
    // The far end is the lane's length, on the axis.
    expect(path).toContain(" 300 0C");
  });

  it("is thicker for a larger half-width and has the lane's bulge between its two edges", () => {
    const edges = (half: number) => {
      const numbers = crescentPath(curveFor(SKEW.a), 300, -20, half).match(/-?\d+(\.\d+)?/g)!.map(Number);
      // M0 0 C a n b n L 0 | C b f a f 0 0   ->  the two middle heights
      return { near: numbers[3], far: numbers[9] };
    };
    const thin = edges(2);
    const thick = edges(8);
    expect(Math.abs(thick.far - thick.near)).toBeGreaterThan(Math.abs(thin.far - thin.near));
    expect((thick.near + thick.far) / 2).toBeCloseTo((thin.near + thin.far) / 2, 1);
  });
});

describe("a comet's run", () => {
  const curve = curveFor(SKEW.a);
  const linear = (p: number) => p;

  it("has steps + 1 samples that start at the lane's start and stop where it is told to", () => {
    const tEnd = tAtShare(curve, CHIP_AT);
    const samples = runSamples(curve, tEnd, linear, 16);
    expect(samples).toHaveLength(17);
    expect(samples[0]).toMatchObject({ at: 0, x: 0, y: 0 });
    expect(samples[16].at).toBe(1);
    expect(samples[16].x).toBeCloseTo(CHIP_AT, 6);
    expect(samples[16].y).toBeCloseTo(curveY(tEnd), 6);
  });

  it("only goes forward, whatever the easing", () => {
    const ease = (p: number) => p * p * (3 - 2 * p);
    const samples = runSamples(curve, 1, ease, 24);
    for (let i = 1; i < samples.length; i++) expect(samples[i].x).toBeGreaterThanOrEqual(samples[i - 1].x);
    for (const s of samples) expect(s.dx).toBeGreaterThan(0);
  });

  it("climbs away from the axis, crests, and comes back to it: dy changes sign once, at the middle", () => {
    const samples = runSamples(curve, 1, linear, 20);
    expect(samples[0].dy).toBeGreaterThan(0);
    expect(samples[20].dy).toBeLessThan(0);
    expect(samples[10].dy).toBeCloseTo(0, 6);
  });
});

describe("layouts", () => {
  it("turn a lane's frame (u right, v down) onto the canvas by 0 or 90 degrees", () => {
    for (const layout of layouts) {
      const turn = (layout.frame * Math.PI) / 180;
      const rotate = (x: number, y: number) => ({ x: Math.round(x * Math.cos(turn) - y * Math.sin(turn)), y: Math.round(x * Math.sin(turn) + y * Math.cos(turn)) });
      expect(rotate(1, 0)).toEqual({ x: layout.dir.x, y: layout.dir.y });
      expect(rotate(0, 1)).toEqual({ x: layout.cross.x, y: layout.cross.y });
    }
  });

  it("map (u, v) onto the canvas: the wide band runs along x, the tall conduit down y", () => {
    expect(toPoint(LAYOUTS.wide, 0, 0)).toEqual(LAYOUTS.wide.origin);
    expect(toPoint(LAYOUTS.wide, 100, 10)).toEqual({ x: LAYOUTS.wide.origin.x + 100, y: LAYOUTS.wide.origin.y + 10 });
    expect(toPoint(LAYOUTS.tall, 100, 10)).toEqual({ x: LAYOUTS.tall.origin.x - 10, y: LAYOUTS.tall.origin.y + 100 });
  });

  it("order the things on the stream: agent, the mark's near edge, its far edge, the second agent", () => {
    for (const layout of layouts) {
      expect(layout.markNear).toBeGreaterThan(layout.nodeRadius * 2);
      expect(layout.markFar).toBeGreaterThan(layout.markNear);
      expect(layout.nodeB).toBeGreaterThan(layout.markFar + layout.nodeRadius * 2);
    }
  });

  it("are symmetrical about the mark: as far from the first agent to it as from it to the second", () => {
    for (const layout of layouts) expect(layout.nodeB - layout.markFar).toBe(layout.markNear);
  });

  it("have a wide mark on the wide band and a notch-sized one on the tall conduit", () => {
    expect(LAYOUTS.wide.markFar - LAYOUTS.wide.markNear).toBe(Math.round(MARK_CLIPS.markSize.width));
    expect(LAYOUTS.tall.markFar - LAYOUTS.tall.markNear).toBeLessThan(MARK_CLIPS.markSize.height * LAYOUTS.tall.markScale);
  });
});

describe("streams", () => {
  it("run from just inside the first agent to just under the mark, and from under the mark to the second agent", () => {
    for (const layout of layouts) {
      const { a, b } = streamsOf(layout);
      expect(a.u0).toBeLessThan(layout.nodeRadius + 8);
      expect(a.u0).toBeGreaterThan(0);
      expect(a.u1).toBe(layout.markNear + TUCK);
      expect(b.u0).toBe(layout.markFar - TUCK);
      expect(b.u1).toBeLessThan(layout.nodeB);
      expect(b.u1).toBeGreaterThan(layout.nodeB - layout.nodeRadius - 8);
      expect(a.length).toBe(a.u1 - a.u0);
      expect(b.length).toBe(b.u1 - b.u0);
      expect(a.length).toBeGreaterThan(0);
    }
  });

  it("are as long as each other, on the axis, with mirrored curves", () => {
    for (const layout of layouts) {
      const { a, b } = streamsOf(layout);
      expect(a.length).toBe(b.length);
      expect(a.origin).toEqual(toPoint(layout, a.u0, 0));
      expect(b.origin).toEqual(toPoint(layout, b.u0, 0));
      expect(b.curve.a).toBeCloseTo(1 - a.curve.b, 10);
    }
  });
});

describe("the ribbons", () => {
  it("are spread across the axis without sharing a lane, and thin out toward its edges", () => {
    const hs = RIBBONS.map((r) => r.h);
    expect(new Set(hs).size).toBe(hs.length);
    expect([...hs].sort((x, y) => x - y)).toEqual(hs);
    expect(hs[0]).toBeLessThan(0);
    expect(hs[hs.length - 1]).toBeGreaterThan(0);
    for (const ribbon of RIBBONS) expect(ribbon.alpha).toBeGreaterThan(0);
    for (const ribbon of RIBBONS) expect(ribbon.alpha).toBeLessThanOrEqual(1);
  });

  it("have ambient comets on real lanes, on both streams, each in its own place in time", () => {
    for (const layout of layouts) {
      for (const side of ["a", "b"] as const) {
        const comets = ambientFor(layout, side);
        expect(comets).toHaveLength(AMBIENT.length);
        for (const comet of comets) {
          expect(comet.lane).toBeGreaterThanOrEqual(0);
          expect(comet.lane).toBeLessThan(RIBBONS.length);
          expect(comet.h).toBeCloseTo(RIBBONS[comet.lane].h * layout.spread, 1);
          expect(comet.tail).toBeGreaterThan(0);
          expect([0, 1]).toContain(comet.slot);
          expect(Number.isInteger(comet.step)).toBe(true);
          expect(comet.step).toBeGreaterThanOrEqual(0);
        }
        // A pace has two run windows and a few staggers' worth of places in its period: no two comets of a stream
        // share one, or they would run together.
        const places = comets.map((c) => `${c.pace}|${c.slot}|${c.step % (c.pace === "swift" ? 2 : 4)}`);
        expect(new Set(places).size).toBe(comets.length);
      }
    }
    const a = ambientFor(LAYOUTS.wide, "a").map((c) => [c.slot, c.step]);
    const b = ambientFor(LAYOUTS.wide, "b").map((c) => [c.slot, c.step]);
    expect(a).not.toEqual(b);
  });
});

describe("the scene", () => {
  it("puts every item on its own lane, alternating above and below the axis so chips never stack", () => {
    expect(ITEM_LANES).toHaveLength(DEMO_CARRIED.length);
    expect(new Set(ITEM_LANES).size).toBe(ITEM_LANES.length);
    const sides = ITEM_LANES.map((lane) => Math.sign(RIBBONS[lane].h));
    sides.forEach((side, i) => expect(side).toBe(i % 2 === 0 ? -1 : 1));
  });

  it("carries the four sample items, in order, as written", () => {
    for (const layout of layouts) {
      const scene = buildScene(layout);
      expect(scene.items.map((i) => [i.kind, i.text])).toEqual(DEMO_CARRIED.map((i) => [i.kind, i.text]));
    }
  });

  it("keeps everything on the canvas", () => {
    for (const layout of layouts) {
      const scene = buildScene(layout);
      const points = [scene.nodeA, scene.nodeB, scene.mark, scene.entry, scene.exit, scene.labelA, scene.labelB, ...scene.items.flatMap((i) => [i.chipA, i.chipB])];
      for (const p of points) {
        expect(p.x).toBeGreaterThan(0);
        expect(p.x).toBeLessThan(layout.width);
        expect(p.y).toBeGreaterThan(0);
        expect(p.y).toBeLessThan(layout.height);
      }
      // The labels hang clear of the canvas's edge: the lower one has its full height.
      expect(Math.max(scene.labelA.y, scene.labelB.y) + 50).toBeLessThan(layout.height);
      expect(Math.min(scene.labelA.y, scene.labelB.y)).toBeGreaterThan(0);
    }
  });

  it("forms each chip clear of the mark and of the agents (a chip is about 200px wide and 52px tall)", () => {
    const wide = 104;
    for (const layout of layouts) {
      const scene = buildScene(layout);
      for (const item of scene.items) {
        if (layout.id === "wide") {
          expect(item.chipA.x + wide).toBeLessThan(scene.entry.x - 20);
          expect(item.chipA.x - wide).toBeGreaterThan(scene.nodeA.x + layout.nodeRadius + 20);
          expect(item.chipB.x - wide).toBeGreaterThan(scene.exit.x + 20);
          expect(item.chipB.x + wide).toBeLessThan(scene.nodeB.x - layout.nodeRadius - 20);
        } else {
          // Stacked: the chip is centred on the axis (give or take the lane's bulge) and between the things above and below it.
          expect(item.chipA.y + 26).toBeLessThan(scene.entry.y - 12);
          expect(item.chipA.y - 26).toBeGreaterThan(scene.nodeA.y + layout.nodeRadius + 8);
          expect(item.chipB.y - 26).toBeGreaterThan(scene.exit.y + 12);
          expect(item.chipB.y + 26).toBeLessThan(scene.nodeB.y - layout.nodeRadius - 8);
          expect(item.chipA.x - wide).toBeGreaterThanOrEqual(0);
          expect(item.chipA.x + wide).toBeLessThanOrEqual(layout.width);
        }
      }
    }
  });

  it("forms a chip where the stream has gone CHIP_AT of its length, on its lane", () => {
    for (const layout of layouts) {
      const scene = buildScene(layout);
      const stream = scene.streams.a;
      const item = scene.items[0];
      const at = chipPoint(layout, stream, item.h);
      expect(at).toEqual(item.chipA);
      const along = layout.dir.x * (at.x - layout.origin.x) + layout.dir.y * (at.y - layout.origin.y);
      expect(along).toBeCloseTo(stream.u0 + CHIP_AT * stream.length, 0);
    }
  });

  it("lets lights into the mark at its near edge and out of it at its far edge, in a line with its centre", () => {
    for (const layout of layouts) {
      const scene = buildScene(layout);
      expect(scene.entry).toEqual(toPoint(layout, layout.markNear, 0));
      expect(scene.exit).toEqual(toPoint(layout, layout.markFar, 0));
      expect(scene.mark.x).toBeCloseTo((scene.entry.x + scene.exit.x) / 2, 6);
      expect(scene.mark.y).toBeCloseTo((scene.entry.y + scene.exit.y) / 2, 6);
    }
  });

  it("labels the agents before or after their nodes, and the mark only where there is room", () => {
    const wide = buildScene(LAYOUTS.wide);
    const tall = buildScene(LAYOUTS.tall);
    expect(wide.labelA.y).toBeGreaterThan(wide.nodeA.y);
    expect(tall.labelA.y).toBeLessThan(tall.nodeA.y);
    expect(tall.labelB.y).toBeGreaterThan(tall.nodeB.y);
    expect(wide.labelMark).not.toBeNull();
    expect(tall.labelMark).toBeNull();
  });
});
