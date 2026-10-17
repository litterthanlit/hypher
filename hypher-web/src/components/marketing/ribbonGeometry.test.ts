import { describe, expect, it } from "vitest";
import { HYPHER_MARK_PATH, HYPHER_MARK_VIEWBOX } from "../hypherMarkPath";
import {
  BITE,
  BRIDGE,
  CLIP,
  CLIP_BLEED,
  EMBER,
  EMBER_LINE,
  GAP,
  GAPS,
  LANES,
  LANE_COUNT,
  LANE_HEIGHT,
  LINE,
  LINES,
  MARK_BOX,
  PAINT,
  durationMs,
  flowKeyframes,
  flowName,
  periodOf,
  ribbonCss,
  ribbonKeyframes,
  round,
  type Line,
} from "./ribbonGeometry";

/** A keyframe set's two offsets, read back from the CSS the page gets. */
function offsetsOf(line: Line): { from: number; to: number } {
  const sheet = flowKeyframes(line);
  const from = /from \{ stroke-dashoffset: (-?[\d.]+); \}/.exec(sheet);
  const to = /to \{ stroke-dashoffset: (-?[\d.]+); \}/.exec(sheet);
  expect(from, sheet).not.toBeNull();
  expect(to, sheet).not.toBeNull();
  return { from: Number(from![1]), to: Number(to![1]) };
}

/** The line's dashoffset `ms` into its loop: linear, as the keyframes say. */
function offsetAt(line: Line, ms: number): number {
  const { from, to } = offsetsOf(line);
  return from + (to - from) * ((ms / durationMs(line)) % 1);
}

type Span = readonly [from: number, to: number];

/** Where the line's ink is, as x spans, when its dashoffset is `offset` and the line is cut at its ends. */
function dashes(line: Line, offset: number): Span[] {
  const period = periodOf(line.pattern);
  const spans: Span[] = [];
  for (let repeat = -2; repeat <= 4; repeat++) {
    let at = repeat * period;
    line.pattern.forEach((length, index) => {
      if (index % 2 === 0) {
        const from = Math.max(LINE.x1, LINE.x1 + at - offset);
        const to = Math.min(LINE.x2, LINE.x1 + at + length - offset);
        if (to > from) spans.push([from, to]);
      }
      at += length;
    });
  }
  return spans.sort((a, b) => a[0] - b[0]);
}

/** What the visitor sees of those spans: the part inside the clip. */
function visible(spans: Span[], clip: Span = [BRIDGE.x, BRIDGE.x + BRIDGE.width]): Span[] {
  return spans.flatMap(([from, to]) => {
    const a = Math.max(from, clip[0]);
    const b = Math.min(to, clip[1]);
    return b > a ? [[a, b] as const] : [];
  });
}

const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;

describe("the bridge", () => {
  it("is the mark's own: the supplied path opens at the same corners", () => {
    expect(HYPHER_MARK_VIEWBOX).toBe(`0 0 ${MARK_BOX.width} ${MARK_BOX.height}`);
    expect([MARK_BOX.width, MARK_BOX.height]).toEqual([397, 84]);
    expect(HYPHER_MARK_PATH).toContain(`L${BRIDGE.x} 22A2 2 0 0 0 ${BRIDGE.x + 2} ${BRIDGE.y}L${BRIDGE.x + BRIDGE.width - 2} ${BRIDGE.y}A2 2 0 0 0 ${BRIDGE.x + BRIDGE.width} 22`);
    expect(HYPHER_MARK_PATH).toContain(`L${BRIDGE.x + 2} ${BRIDGE.y + BRIDGE.height}A2 2 0 0 0 ${BRIDGE.x} ${BRIDGE.y + BRIDGE.height + 2}`);
    expect(BRIDGE).toEqual({ x: 122, y: 24, width: 125, height: 40 });
  });

  it("is tiled exactly by six lanes and the five gaps between them", () => {
    expect(LANE_COUNT).toBe(6);
    expect(LANES).toHaveLength(6);
    expect(GAPS).toHaveLength(5);
    expect(near(LANE_COUNT * LANE_HEIGHT + (LANE_COUNT - 1) * GAP, BRIDGE.height)).toBe(true);
    expect(round(LANE_HEIGHT)).toBe(5.333);
    expect(GAP).toBe(1.6);

    LANES.forEach((lane, index) => {
      expect(Math.abs(lane.top - (BRIDGE.y + index * (LANE_HEIGHT + GAP)))).toBeLessThan(0.001);
      expect(Math.abs(lane.y - (lane.top + LANE_HEIGHT / 2))).toBeLessThan(0.001);
      if (index > 0) expect(Math.abs(lane.top - (LANES[index - 1].top + LANE_HEIGHT + GAP))).toBeLessThan(0.002);
    });
    const last = LANES[LANE_COUNT - 1];
    expect(Math.abs(last.top + LANE_HEIGHT - (BRIDGE.y + BRIDGE.height))).toBeLessThan(0.002);

    // Each gap is exactly the space between two lanes.
    GAPS.forEach((gap, index) => {
      expect(Math.abs(gap.y - (LANES[index].top + LANE_HEIGHT))).toBeLessThan(0.002);
      expect(Math.abs(gap.y + gap.height - LANES[index + 1].top)).toBeLessThan(0.002);
    });
  });

  it("has the sketch's lanes, centres and gaps, to the thousandth", () => {
    expect(LANES.map((lane) => lane.top)).toEqual([24, 30.933, 37.867, 44.8, 51.733, 58.667]);
    expect(LANES.map((lane) => lane.y)).toEqual([26.667, 33.6, 40.533, 47.467, 54.4, 61.333]);
    expect(GAPS.map((gap) => gap.y)).toEqual([29.333, 36.267, 43.2, 50.133, 57.067]);
  });

  it("cuts the gaps 2 into each block, with rounded ends", () => {
    expect(BITE).toBe(2);
    for (const gap of GAPS) {
      expect(gap.x).toBe(BRIDGE.x - BITE);
      expect(gap.x + gap.width).toBe(BRIDGE.x + BRIDGE.width + BITE);
      expect([gap.x, gap.width, gap.height, gap.rx]).toEqual([120, 129, 1.6, 0.8]);
      expect(gap.rx * 2).toBe(gap.height);
    }
  });

  it("clips the lines to the bridge, a unit into each block (which is over ink: nothing new shows)", () => {
    expect(CLIP).toEqual({ x: BRIDGE.x - CLIP_BLEED, y: BRIDGE.y, width: BRIDGE.width + 2 * CLIP_BLEED, height: BRIDGE.height });
    expect(CLIP_BLEED).toBeGreaterThan(0);
    expect(CLIP_BLEED).toBeLessThanOrEqual(BITE);
    // The lines run past the clip on both sides, so dashes come out of one block and dive into the other.
    expect(LINE.x1).toBeLessThan(CLIP.x);
    expect(LINE.x2).toBeGreaterThan(CLIP.x + CLIP.width);
  });

  it("is painted on a box a unit larger than the mark, so the mask's edge is the only one", () => {
    expect(PAINT).toEqual({ x: -1, y: -1, width: 399, height: 86 });
  });
});

describe("the lines", () => {
  it("keep the sketch's rhythms, and the third lane has the ember's hole", () => {
    expect(LANES.map((lane) => lane.pattern.join(" "))).toEqual([
      "14 5 7 5 20 6 9 5",
      "9 6 18 5 12 6",
      "22 6 8 5 13 5 22 6 8 23 22 6 8 5 13 5",
      "12 5 16 6 7 5",
      "18 6 10 5 15 6",
      "8 5 13 6 20 5",
    ]);
    expect(LANES.map((lane) => lane.offset)).toEqual([3, 11, 6, 14, 2, 9]);
    for (const line of LINES) {
      expect(line.pattern.length % 2).toBe(0);
      for (const length of line.pattern) expect(length).toBeGreaterThan(0);
    }
    // Three repeats of the sketch's 22 6 8 5 13 5, with the second repeat's 13 dash (and the gaps around it) one gap of 23.
    const sketched = [22, 6, 8, 5, 13, 5];
    expect(LANES[2].pattern.slice(0, 6)).toEqual(sketched);
    expect(LANES[2].pattern.slice(6, 9)).toEqual(sketched.slice(0, 3));
    expect(LANES[2].pattern[9]).toBe(5 + 13 + 5);
    expect(LANES[2].pattern.slice(10)).toEqual(sketched);
    expect(periodOf(LANES[2].pattern)).toBe(3 * periodOf(sketched));
    expect(periodOf(LANES[2].pattern)).toBe(177);
  });

  it("are one per lane, plus the ember on the third, drawn last", () => {
    expect(LINES.map((line) => line.id)).toEqual(["l0", "l1", "l2", "l3", "l4", "l5", "ember"]);
    expect(LINES.map((line) => line.lane)).toEqual([0, 1, 2, 3, 4, 5, 2]);
    expect(LINES.map((line) => line.tone)).toEqual(["ink", "ink", "ink", "ink", "ink", "ink", "ember"]);
    expect(EMBER_LINE.y).toBe(LANES[2].y);
    expect(new Set(LINES.map(flowName)).size).toBe(LINES.length);
  });
});

describe("the changed decision", () => {
  it("is a 13 dash on the third lane, with the host's period and speed (so they never drift apart)", () => {
    expect(EMBER).toEqual({ lane: 2, x: 194, length: 13 });
    expect(EMBER_LINE.pattern).toEqual([13, 164]);
    expect(periodOf(EMBER_LINE.pattern)).toBe(periodOf(LANES[2].pattern));
    expect(EMBER_LINE.speed).toBe(LANES[2].speed);
    expect(durationMs(EMBER_LINE)).toBe(durationMs(LANES[2]));
    expect(offsetsOf(EMBER_LINE).from - offsetsOf(EMBER_LINE).to).toBe(offsetsOf(LANES[2]).from - offsetsOf(LANES[2]).to);
  });

  it("stands at x 194 to 207 in the paused pose, as the sketch has it, and nothing else on its lane is there", () => {
    const ember = visible(dashes(EMBER_LINE, offsetAt(EMBER_LINE, 0)));
    expect(ember).toEqual([[194, 207]]);
    const ink = visible(dashes(LANES[2], offsetAt(LANES[2], 0)));
    // The sketch's third lane, without the ember's dash: 22 6 8 5 13 5 starting at x 94, then the second repeat.
    expect(ink[0]).toEqual([122, 130]);
    expect(ink).toContainEqual([135, 148]);
    for (const [from, to] of ink) expect(to <= 194 - 5 || from >= 207 + 5, `${from}-${to}`).toBe(true);
  });

  it("flies in the third lane's hole for the whole loop: ink is always 5 away on each side", () => {
    const loop = durationMs(LANES[2]);
    for (let ms = 0; ms <= loop; ms += 25) {
      const ink = dashes(LANES[2], offsetAt(LANES[2], ms));
      // Every whole ember dash on the line (a cut one is at the line's end, where there is no ink to touch).
      for (const [from, to] of dashes(EMBER_LINE, offsetAt(EMBER_LINE, ms))) {
        if (to - from < EMBER.length - 1e-6) continue;
        const before = Math.max(...ink.map(([, end]) => end).filter((end) => end <= from + 1e-6), -Infinity);
        const after = Math.min(...ink.map(([start]) => start).filter((start) => start >= to - 1e-6), Infinity);
        for (const [start, end] of ink) expect(end <= from + 1e-6 || start >= to - 1e-6, `${ms}ms: ink ${start}-${end} meets ember ${from}-${to}`).toBe(true);
        if (Number.isFinite(before) && from - before < 40) expect(from - before).toBeGreaterThanOrEqual(5 - 1e-6);
        if (Number.isFinite(after) && after - to < 40) expect(after - to).toBeGreaterThanOrEqual(5 - 1e-6);
      }
    }
  });

  it("keeps exactly that distance, too, in the keyframes: the two offsets stay the same (mod the period) all the way round", () => {
    const period = periodOf(LANES[2].pattern);
    const apart = (ms: number) => (((offsetAt(LANES[2], ms) - offsetAt(EMBER_LINE, ms)) % period) + period) % period;
    const start = apart(0);
    expect(start).toBe(period - 77);
    for (let ms = 0; ms <= durationMs(LANES[2]); ms += 100) expect(near(apart(ms), start)).toBe(true);
  });

  it("is one at a time: at most one ember is ever inside the clip window, and a new one waits for the last to leave", () => {
    const clipWindow: Span = [CLIP.x, CLIP.x + CLIP.width];
    // The period outlasts the bridge and the ember together, so there is a stretch with none.
    expect(periodOf(EMBER_LINE.pattern)).toBeGreaterThan(BRIDGE.width + EMBER.length);
    expect(periodOf(EMBER_LINE.pattern)).toBeGreaterThan(CLIP.width + EMBER.length);
    let most = 0;
    let least = Infinity;
    for (let ms = 0; ms <= durationMs(EMBER_LINE); ms += 10) {
      const inside = visible(dashes(EMBER_LINE, offsetAt(EMBER_LINE, ms)), clipWindow).length;
      most = Math.max(most, inside);
      least = Math.min(least, inside);
    }
    expect(most).toBe(1);
    expect(least).toBe(0);
    // And the ink never carries a second one: the third lane has one hole a period, the ember's.
    const holes = LANES[2].pattern.filter((length, index) => index % 2 === 1 && length >= EMBER.length + 10);
    expect(holes).toEqual([5 + EMBER.length + 5]);
  });
});

describe("motion", () => {
  it("runs each line's keyframes from its offset down by exactly one period, so the dashes fly right and the loop has no seam", () => {
    for (const line of LINES) {
      const period = periodOf(line.pattern);
      const { from, to } = offsetsOf(line);
      expect(from, line.id).toBe(line.offset);
      expect(from - to, line.id).toBe(period);
      // The pattern repeats, so the last frame is the first.
      const start = visible(dashes(line, from));
      const end = visible(dashes(line, to));
      expect(end.length).toBe(start.length);
      start.forEach(([a, b], index) => {
        expect(near(a, end[index][0]), `${line.id} ${a}`).toBe(true);
        expect(near(b, end[index][1]), `${line.id} ${b}`).toBe(true);
      });
    }
  });

  it("moves the dashes right (a lower offset is further right), a steady conveyor", () => {
    for (const line of LINES) {
      const first = dashes(line, offsetAt(line, 0)).find(([from, to]) => from > LINE.x1 + 1 && to < LINE.x2 - 1)!;
      const later = dashes(line, offsetAt(line, 100)).find(([from]) => from > first[0] - 1 && from < first[0] + 10)!;
      expect(later[0], line.id).toBeGreaterThan(first[0]);
    }
    // Linear: equal steps of time are equal steps of offset.
    for (const line of LINES) {
      const step = durationMs(line) / 8;
      const gaps = [1, 2, 3, 4].map((n) => offsetAt(line, n * step) - offsetAt(line, (n - 1) * step));
      for (const gap of gaps) expect(Math.abs(gap - gaps[0])).toBeLessThan(1e-6);
    }
  });

  it("takes each line's duration from its period over its speed, and goes at a calm 18 to 26 a second", () => {
    expect(LANES.map((lane) => lane.speed)).toEqual([22, 26, 20, 24, 21, 25]);
    for (const line of LINES) {
      expect(line.speed).toBeGreaterThanOrEqual(18);
      expect(line.speed).toBeLessThanOrEqual(26);
      expect(durationMs(line)).toBe(Math.round((periodOf(line.pattern) / line.speed) * 1000));
      // The dashes' speed, as the keyframes have it: the offset's travel over the loop.
      const speed = (offsetsOf(line).from - offsetsOf(line).to) / (durationMs(line) / 1000);
      expect(Math.abs(speed - line.speed) / line.speed).toBeLessThan(0.001);
      // A dash takes about five to seven seconds to cross the bridge.
      const crossing = BRIDGE.width / line.speed;
      expect(crossing).toBeGreaterThan(4.5);
      expect(crossing).toBeLessThan(7);
    }
    expect(durationMs(LANES[2])).toBe(8850);
    expect(durationMs(LANES[0])).toBe(3227);
  });

  it("writes one keyframe set per line, moving only stroke-dashoffset", () => {
    const sheets = ribbonKeyframes();
    expect(Object.keys(sheets)).toEqual(LINES.map(flowName));
    expect(Object.keys(sheets)).toEqual(["rb-flow-l0", "rb-flow-l1", "rb-flow-l2", "rb-flow-l3", "rb-flow-l4", "rb-flow-l5", "rb-flow-ember"]);
    expect(ribbonCss().split("\n")).toHaveLength(Object.keys(sheets).length * 4);
    for (const [name, sheet] of Object.entries(sheets)) {
      expect(sheet.startsWith(`@keyframes ${name} {`)).toBe(true);
      expect([...sheet.matchAll(/([a-z-]+): [^;]+;/g)].map((m) => m[1])).toEqual(["stroke-dashoffset", "stroke-dashoffset"]);
      // No easing is written into a keyframe: the line's own timing function is linear.
      expect(sheet).not.toMatch(/timing|ease|cubic/);
    }
    expect(ribbonCss()).toBe(Object.values(sheets).join("\n"));
    expect(flowKeyframes(LANES[0])).toBe("@keyframes rb-flow-l0 {\n  from { stroke-dashoffset: 3; }\n  to { stroke-dashoffset: -68; }\n}");
    expect(flowKeyframes(EMBER_LINE)).toBe("@keyframes rb-flow-ember {\n  from { stroke-dashoffset: 83; }\n  to { stroke-dashoffset: -94; }\n}");
  });
});
