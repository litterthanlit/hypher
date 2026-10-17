import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { HYPHER_MARK_PATH, HYPHER_MARK_VIEWBOX } from "../hypherMarkPath";
import * as geometry from "./ribbonGeometry";
import {
  BAND,
  BITE,
  BRIDGE,
  CLIP,
  CLIP_BLEED,
  DASHARRAY,
  FLOW,
  FLOW_NAME,
  GAP,
  GAPS,
  LANES,
  LANE_COUNT,
  LANE_HEIGHT,
  LINE,
  MARK_BOX,
  PAINT,
  PERIOD,
  SKEW,
  SKEW_TRANSFORM,
  SLANT_DEG,
  durationMs,
  flowKeyframes,
  landsAt,
  periodOf,
  ribbonCss,
  round,
} from "./ribbonGeometry";

/** The keyframes' two offsets, read back from the CSS the page gets. */
function offsetsOf(): { from: number; to: number } {
  const sheet = flowKeyframes();
  const from = /from \{ stroke-dashoffset: (-?[\d.]+); \}/.exec(sheet);
  const to = /to \{ stroke-dashoffset: (-?[\d.]+); \}/.exec(sheet);
  expect(from, sheet).not.toBeNull();
  expect(to, sheet).not.toBeNull();
  return { from: Number(from![1]), to: Number(to![1]) };
}

/** The dashoffset `ms` into the loop: linear, as the keyframes say. */
function offsetAt(ms: number): number {
  const { from, to } = offsetsOf();
  return from + (to - from) * ((ms / durationMs()) % 1);
}

type Span = readonly [from: number, to: number];

/**
 * Where the particles are on the stage along the row at height `y`, when the dashoffset is `offset`: each particle of
 * the line, cut at the line's ends, then moved by the slant (the whole row goes left by SKEW times y). A dash starts
 * `offset` before the line does, and every period after that.
 */
function particles(y: number, offset: number): Span[] {
  const spans: Span[] = [];
  const repeats = Math.ceil((LINE.x2 - LINE.x1) / PERIOD) + 3;
  for (let repeat = -3; repeat <= repeats; repeat++) {
    const start = LINE.x1 - offset + repeat * PERIOD;
    const from = Math.max(LINE.x1, start);
    const to = Math.min(LINE.x2, start + FLOW.pattern[0]);
    if (to > from) spans.push([landsAt(from, y), landsAt(to, y)]);
  }
  return spans.sort((a, b) => a[0] - b[0]);
}

const BRIDGE_ENDS: Span = [BRIDGE.x, BRIDGE.x + BRIDGE.width];
const CLIP_ENDS: Span = [CLIP.x, CLIP.x + CLIP.width];

/** What the visitor sees of those spans: the part inside the window. */
function visible(spans: Span[], window: Span = BRIDGE_ENDS): Span[] {
  return spans.flatMap(([from, to]) => {
    const a = Math.max(from, window[0]);
    const b = Math.min(to, window[1]);
    return b > a + 1e-9 ? [[a, b] as const] : [];
  });
}

/** The rows of a lane where its particles' edges are: the top, the middle and the bottom. */
const rowsOf = (lane: (typeof LANES)[number]) => [lane.top, lane.y, lane.top + LANE_HEIGHT];

const near = (a: number, b: number, tolerance = 1e-6) => Math.abs(a - b) < tolerance;

describe("the bridge", () => {
  it("is the mark's own: the supplied path opens at the same corners", () => {
    expect(HYPHER_MARK_VIEWBOX).toBe(`0 0 ${MARK_BOX.width} ${MARK_BOX.height}`);
    expect([MARK_BOX.width, MARK_BOX.height]).toEqual([397, 84]);
    expect(HYPHER_MARK_PATH).toContain(`L${BRIDGE.x} 22A2 2 0 0 0 ${BRIDGE.x + 2} ${BRIDGE.y}L${BRIDGE.x + BRIDGE.width - 2} ${BRIDGE.y}A2 2 0 0 0 ${BRIDGE.x + BRIDGE.width} 22`);
    expect(HYPHER_MARK_PATH).toContain(`L${BRIDGE.x + 2} ${BRIDGE.y + BRIDGE.height}A2 2 0 0 0 ${BRIDGE.x} ${BRIDGE.y + BRIDGE.height + 2}`);
    expect(BRIDGE).toEqual({ x: 122, y: 24, width: 125, height: 40 });
  });

  it("is tiled exactly by five lanes and the four gaps between them, all the same thickness", () => {
    expect(LANE_COUNT).toBe(5);
    expect(LANES).toHaveLength(5);
    expect(GAPS).toHaveLength(4);
    // Nine equal bands: lane, gap, lane, gap, lane, gap, lane, gap, lane.
    expect(BAND).toBe(BRIDGE.height / 9);
    expect(LANE_HEIGHT).toBe(BAND);
    expect(GAP).toBe(BAND);
    expect(round(LANE_HEIGHT)).toBe(4.444);
    expect(near(LANE_COUNT * LANE_HEIGHT + (LANE_COUNT - 1) * GAP, BRIDGE.height)).toBe(true);
    expect(near(BRIDGE.height, 40)).toBe(true);

    LANES.forEach((lane, index) => {
      expect(near(lane.top, BRIDGE.y + index * 2 * BAND, 0.001)).toBe(true);
      expect(near(lane.y, lane.top + LANE_HEIGHT / 2, 0.001)).toBe(true);
      if (index > 0) expect(near(lane.top, LANES[index - 1].top + LANE_HEIGHT + GAP, 0.002)).toBe(true);
    });
    const last = LANES[LANE_COUNT - 1];
    expect(near(last.top + LANE_HEIGHT, BRIDGE.y + BRIDGE.height, 0.002)).toBe(true);

    // Each gap is exactly the space between two lanes, and as thick as one.
    GAPS.forEach((gap, index) => {
      expect(near(gap.y, LANES[index].top + LANE_HEIGHT, 0.002)).toBe(true);
      expect(near(gap.y + gap.height, LANES[index + 1].top, 0.002)).toBe(true);
      expect(near(gap.height, LANE_HEIGHT, 0.001)).toBe(true);
    });
  });

  it("has the sketch's lanes and gaps, to the thousandth", () => {
    expect(LANES.map((lane) => lane.top)).toEqual([24, 32.889, 41.778, 50.667, 59.556]);
    expect(LANES.map((lane) => lane.y)).toEqual([26.222, 35.111, 44, 52.889, 61.778]);
    expect(GAPS.map((gap) => gap.y)).toEqual([28.444, 37.333, 46.222, 55.111]);
    expect(LANES.map((lane) => lane.id)).toEqual(["l0", "l1", "l2", "l3", "l4"]);
  });

  it("cuts the gaps 2 into each block, with fully rounded ends", () => {
    expect(BITE).toBe(2);
    for (const gap of GAPS) {
      expect(gap.x).toBe(BRIDGE.x - BITE);
      expect(gap.x + gap.width).toBe(BRIDGE.x + BRIDGE.width + BITE);
      expect([gap.x, gap.width, gap.height, gap.rx]).toEqual([120, 129, 4.444, 2.222]);
      // A pill: the radius is half the height, so the ends are half circles.
      expect(near(gap.rx * 2, gap.height, 0.001)).toBe(true);
    }
  });

  it("clips the lines to the bridge, a unit into each block (which is over ink: nothing new shows), and the clip is upright", () => {
    expect(CLIP).toEqual({ x: BRIDGE.x - CLIP_BLEED, y: BRIDGE.y, width: BRIDGE.width + 2 * CLIP_BLEED, height: BRIDGE.height });
    expect(CLIP_BLEED).toBeGreaterThan(0);
    expect(CLIP_BLEED).toBeLessThanOrEqual(BITE);
  });

  it("is painted on a box a unit larger than the mark, so the mask's edge is the only one", () => {
    expect(PAINT).toEqual({ x: -1, y: -1, width: 399, height: 86 });
  });
});

describe("the slant", () => {
  it("is 23 degrees, as a skew of the group the lines are drawn in", () => {
    expect(SLANT_DEG).toBe(23);
    expect(SKEW_TRANSFORM).toBe("skewX(-23)");
    expect(near(SKEW, Math.tan((23 * Math.PI) / 180))).toBe(true);
    expect(round(SKEW)).toBe(0.424);
  });

  it("leans each particle forward: the top edge sits right of the bottom edge, 23 degrees off the vertical", () => {
    // skewX(-23) maps x to x - 0.4245 * y: the lower a point is, the further left it lands.
    for (const x of [100, 150, 200]) {
      expect(landsAt(x, BRIDGE.y)).toBeGreaterThan(landsAt(x, BRIDGE.y + BRIDGE.height));
    }
    expect(near(landsAt(150, 0), 150)).toBe(true);
    // Across one lane's height a vertical edge moves by SKEW times it, which is an edge 23 degrees from upright.
    const across = landsAt(150, LANES[0].top) - landsAt(150, LANES[0].top + LANE_HEIGHT);
    expect(near(across, SKEW * LANE_HEIGHT)).toBe(true);
    expect(near((Math.atan(across / LANE_HEIGHT) * 180) / Math.PI, 23)).toBe(true);
    // And so a particle is a parallelogram: its top edge starts further right than its bottom edge, by `across`, and ends so too.
    for (const lane of LANES) {
      const topRow = particles(lane.top, FLOW.offset);
      const bottomRow = particles(lane.top + LANE_HEIGHT, FLOW.offset);
      expect(topRow.length, lane.id).toBe(bottomRow.length);
      topRow.forEach(([from, to], index) => {
        expect(from - bottomRow[index][0], `${lane.id} #${index} start`).toBeCloseTo(across, 6);
        expect(to - bottomRow[index][1], `${lane.id} #${index} end`).toBeCloseTo(across, 6);
      });
    }
  });

  it("stacks the particles in columns that run on a diagonal, from bottom left to top right, and keeps them there while they move", () => {
    const step = SKEW * (LANES[1].y - LANES[0].y);
    expect(near(step, 3.773, 0.001)).toBe(true);
    for (let ms = 0; ms <= durationMs(); ms += 50) {
      const rows = LANES.map((lane) => particles(lane.y, offsetAt(ms)));
      for (let index = 1; index < LANES.length; index++) {
        // Each particle of a lane has its twin in the lane above, `step` further right: the column leans.
        for (const [from] of rows[index]) {
          if (from < BRIDGE.x || from > BRIDGE.x + BRIDGE.width) continue;
          expect(rows[index - 1].some(([above]) => near(above, from + step)), `${ms}ms lane ${index} at ${from}`).toBe(true);
        }
      }
    }
  });

  it("covers the bridge after the shift, in every row of every lane, at every point in the loop", () => {
    // The slant moves the lines left by at most SKEW times the bridge's bottom, and at least by its top's.
    const most = SKEW * (BRIDGE.y + BRIDGE.height);
    const least = SKEW * BRIDGE.y;
    expect(LINE.x1).toBeLessThanOrEqual(CLIP.x + least);
    expect(LINE.x2).toBeGreaterThanOrEqual(CLIP.x + CLIP.width + most);
    expect(least).toBeCloseTo(10.19, 2);
    expect(most).toBeCloseTo(27.17, 2);

    for (const lane of LANES) {
      for (const y of [...rowsOf(lane), lane.top + LANE_HEIGHT / 4, lane.top + (3 * LANE_HEIGHT) / 4]) {
        // The line itself, after the slant, spans the whole clip.
        expect(landsAt(LINE.x1, y), `${lane.id} ${y}`).toBeLessThanOrEqual(CLIP.x);
        expect(landsAt(LINE.x2, y), `${lane.id} ${y}`).toBeGreaterThanOrEqual(CLIP.x + CLIP.width);
        // And its particles do: across the loop there is never a hole longer than the gap between two particles.
        for (let ms = 0; ms <= durationMs(); ms += 25) {
          const spans = visible(particles(y, offsetAt(ms)), CLIP_ENDS);
          let reach = CLIP_ENDS[0];
          for (const [from, to] of spans) {
            expect(from - reach, `${lane.id} ${y} ${ms}ms: bare from ${reach} to ${from}`).toBeLessThanOrEqual(FLOW.pattern[1] + 1e-6);
            reach = Math.max(reach, to);
          }
          expect(CLIP_ENDS[1] - reach, `${lane.id} ${y} ${ms}ms: bare after ${reach}`).toBeLessThanOrEqual(FLOW.pattern[1] + 1e-6);
          expect(spans.length).toBeGreaterThanOrEqual(5);
        }
      }
    }
  });
});

describe("the particles", () => {
  it("are one pattern for every lane: 15 on, 8 off, a period of 23, in one place and at one speed", () => {
    expect(FLOW.pattern).toEqual([15, 8]);
    expect(PERIOD).toBe(23);
    expect(periodOf(FLOW.pattern)).toBe(23);
    expect(DASHARRAY).toBe("15 8");
    // The lanes carry only where they are: nothing of their own to make them differ.
    for (const lane of LANES) expect(Object.keys(lane).sort()).toEqual(["id", "lane", "top", "y"]);
    // So the keyframes are one set, for all five.
    expect(Object.keys(FLOW).sort()).toEqual(["offset", "pattern", "speed"]);
    expect(FLOW_NAME).toBe("rb-flow");
    expect(ribbonCss().match(/@keyframes/g)).toHaveLength(1);
  });

  it("run a calm 20 units a second, so one takes about six seconds to cross the bridge", () => {
    expect(FLOW.speed).toBe(20);
    expect(durationMs()).toBe(1150);
    expect(durationMs()).toBe(Math.round((PERIOD / FLOW.speed) * 1000));
    const crossing = BRIDGE.width / FLOW.speed;
    expect(crossing).toBe(6.25);
    expect(crossing).toBeGreaterThan(5);
    expect(crossing).toBeLessThan(7);
    // The speed the keyframes have: the offset's travel over the loop.
    const { from, to } = offsetsOf();
    expect(near((from - to) / (durationMs() / 1000), FLOW.speed, 0.001 * FLOW.speed)).toBe(true);
  });
});

describe("the still frame", () => {
  const rest = FLOW.offset;

  it("is the keyframes' first frame, so a paused stage and a stage with no script agree", () => {
    expect(offsetsOf().from).toBe(rest);
    expect(offsetAt(0)).toBe(rest);
    expect(rest).toBe(8);
  });

  it("has no sliver where the lanes meet the blocks: a particle is whole, or cut to a stub of 3 or more, and a gap against a block is a wedge, not a hairline", () => {
    let stub = Infinity;
    let whole = 0;
    for (const lane of LANES) {
      // The top and bottom rows are where a slanted edge reaches furthest, so they are the thinnest.
      const rows = [lane.top, lane.top + LANE_HEIGHT].map((y) => visible(particles(y, rest)));
      for (const shown of rows) {
        for (const [from, to] of shown) {
          if (near(from, BRIDGE_ENDS[0]) || near(to, BRIDGE_ENDS[1])) stub = Math.min(stub, to - from);
          else {
            whole++;
            expect(near(to - from, FLOW.pattern[0]), `${lane.id} ${from}-${to}`).toBe(true);
          }
        }
      }
      // The gap between a block and the particle next to it, along the lane's top and bottom edges. A slanted edge
      // makes it a wedge, so the two differ by the slant across the lane (1.9); it is a hairline only if both are thin.
      const gaps = (end: "left" | "right") =>
        rows.flatMap((shown) => {
          if (end === "left") return near(shown[0][0], BRIDGE_ENDS[0]) ? [] : [shown[0][0] - BRIDGE_ENDS[0]];
          return near(shown.at(-1)![1], BRIDGE_ENDS[1]) ? [] : [BRIDGE_ENDS[1] - shown.at(-1)![1]];
        });
      for (const end of ["left", "right"] as const) {
        const [top, bottom] = [gaps(end)[0], gaps(end)[1]];
        if (top !== undefined && bottom !== undefined) {
          expect(Math.abs(top - bottom), `${lane.id} ${end}`).toBeCloseTo(SKEW * LANE_HEIGHT, 6);
          expect(Math.max(top, bottom), `${lane.id} ${end} is a hairline`).toBeGreaterThanOrEqual(1.8);
        }
      }
    }
    expect(stub).toBeGreaterThanOrEqual(3.8);
    expect(whole).toBeGreaterThan(40);
  });
});

describe("motion", () => {
  it("runs the keyframes from the offset down by exactly one period, so the particles fly right and the loop has no seam", () => {
    const { from, to } = offsetsOf();
    expect(from).toBe(FLOW.offset);
    expect(from - to).toBe(PERIOD);
    expect(to).toBe(-15);
    // The pattern repeats, so the last frame is the first, in every row of every lane.
    for (const lane of LANES) {
      for (const y of rowsOf(lane)) {
        const start = visible(particles(y, from), CLIP_ENDS);
        const end = visible(particles(y, to), CLIP_ENDS);
        expect(end.length).toBe(start.length);
        start.forEach(([a, b], index) => {
          expect(near(a, end[index][0]), `${lane.id} ${a}`).toBe(true);
          expect(near(b, end[index][1]), `${lane.id} ${b}`).toBe(true);
        });
      }
    }
  });

  it("moves the particles right (a lower offset is further right), a steady conveyor", () => {
    for (const lane of LANES) {
      const first = particles(lane.y, offsetAt(0)).find(([from]) => from > BRIDGE.x + 20 && from < BRIDGE.x + 60)!;
      const later = particles(lane.y, offsetAt(100)).find(([from]) => from > first[0] - 1 && from < first[0] + 10)!;
      expect(later[0], lane.id).toBeGreaterThan(first[0]);
      // By exactly the speed, over a hundred milliseconds.
      expect(near(later[0] - first[0], FLOW.speed * 0.1, 0.05)).toBe(true);
    }
    // Linear: equal steps of time are equal steps of offset.
    const step = durationMs() / 8;
    const gaps = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => offsetAt(n * step - 1e-9) - offsetAt((n - 1) * step));
    for (const gap of gaps) expect(Math.abs(gap - gaps[0])).toBeLessThan(1e-6);
  });

  it("writes one keyframe set, moving only stroke-dashoffset", () => {
    const sheet = flowKeyframes();
    expect(ribbonCss()).toBe(sheet);
    expect(sheet).toBe("@keyframes rb-flow {\n  from { stroke-dashoffset: 8; }\n  to { stroke-dashoffset: -15; }\n}");
    expect([...sheet.matchAll(/([a-z-]+): [^;]+;/g)].map((m) => m[1])).toEqual(["stroke-dashoffset", "stroke-dashoffset"]);
    // No easing is written into a keyframe: the line's own timing function is linear.
    expect(sheet).not.toMatch(/timing|ease|cubic/);
  });
});

describe("one colour", () => {
  const source = readFileSync(path.resolve(__dirname, "./ribbonGeometry.ts"), "utf8");

  it("has no ember and no second colour: the module holds places, speeds and keyframes, and no colour at all", () => {
    expect(Object.keys(geometry).filter((name) => /ember|tone|colou?r|ink|accent/i.test(name))).toEqual([]);
    expect(source).not.toMatch(/\bember\b/i);
    expect(source).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i);
    for (const lane of LANES) expect(lane).not.toHaveProperty("tone");
  });
});
