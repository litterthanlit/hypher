// The hero "Ribbon" as numbers. Pure, so the picture can be tested; the stage's CSS (globals.css, `.rb`) holds how
// it looks and this file holds where things are, how fast they go, and the keyframes (one <style>, in the stage).
//
// The Hypher mark is cut into parts: a block on the left (the agent you leave), a block on the right (the agent you
// start in), and between them a bridge. The bridge is six parallel lanes, and context flies along every one of them
// from left to right, as dashes. One dash is ember: the decision that changed. The mark's outline is the supplied
// mark, exactly (hypherMarkPath.ts); only the inside of the bridge is drawn here.
//
//   lane     5.33 tall, six of them, with a gap of 1.6 between: together they are exactly as tall as the bridge
//   cut-out  each gap is cut out of the mark (an SVG mask, so it is transparent, not painted), and it runs 2 into
//            each block, as if the lines plugged into the agents
//   line     one <line> per lane, longer than the bridge on both sides and clipped to the bridge's interior (CLIP),
//            so dashes come out of the left block and dive into the right one
//   flow     every line slides its dash pattern right, linearly and for ever. A pattern repeats, so sliding it by
//            exactly one period is seamless: the keyframes run `stroke-dashoffset` from the line's offset down to
//            that offset minus a period (a lower offset is further right)
//
// The offsets are the frame of the approved sketch (RibbonInFlight): the stage paused at time 0 is that sketch.

import { HYPHER_MARK_VIEWBOX } from "../hypherMarkPath";

/** The mark's own box, from its viewBox. */
const [, , MARK_WIDTH, MARK_HEIGHT] = HYPHER_MARK_VIEWBOX.split(" ").map(Number);
export const MARK_BOX = { width: MARK_WIDTH, height: MARK_HEIGHT } as const;

/**
 * Where the mark is painted: its box, and a unit more on every side. The mask cuts the mark's outline out of it, so
 * the outline's own edge is the only one: a box that ended where the outline does would soften it twice.
 */
export const PAINT = { x: -1, y: -1, width: MARK_BOX.width + 2, height: MARK_BOX.height + 2 } as const;

/** The inside of the bridge, where the mark is open and the lines run. */
export const BRIDGE = { x: 122, y: 24, width: 125, height: 40 } as const;

export const LANE_COUNT = 6;
/** The space between two lanes. */
export const GAP = 1.6;
/** A lane's height, which is also its line's `stroke-width`: the lanes and the gaps tile the bridge. */
export const LANE_HEIGHT = (BRIDGE.height - (LANE_COUNT - 1) * GAP) / LANE_COUNT;
/** How far a cut-out runs into each block. */
export const BITE = 2;

/** Where every line starts and ends: past the bridge on both sides, which clips it. */
export const LINE = { x1: 100, x2: 270 } as const;

/**
 * What clips the lines: the bridge's interior, and a unit into each block. That unit is over ink, so it shows nothing
 * new, but it keeps a dash's end from meeting the block's edge on a fraction of a pixel, where the two soften into a
 * hairline.
 */
export const CLIP_BLEED = 1;
export const CLIP = {
  x: BRIDGE.x - CLIP_BLEED,
  y: BRIDGE.y,
  width: BRIDGE.width + 2 * CLIP_BLEED,
  height: BRIDGE.height,
} as const;

/** Rounded to the thousandth: what goes into the markup and the keyframes. */
export const round = (n: number) => Math.round(n * 1000) / 1000;

const mod = (n: number, m: number) => ((n % m) + m) % m;

export interface Cut {
  x: number;
  y: number;
  width: number;
  height: number;
  /** Rounded ends. */
  rx: number;
}

/** The cut-outs between lanes: one fewer than the lanes. */
export const GAPS: readonly Cut[] = Array.from({ length: LANE_COUNT - 1 }, (_, index) => ({
  x: BRIDGE.x - BITE,
  y: round(BRIDGE.y + (index + 1) * LANE_HEIGHT + index * GAP),
  width: BRIDGE.width + 2 * BITE,
  height: GAP,
  rx: GAP / 2,
}));

export interface Line {
  /** `l0` to `l5` for the lanes, `ember` for the changed decision: it names the line's keyframes. */
  id: string;
  /** The lane it runs on, counted from the top. */
  lane: number;
  /** The lane's top, and its centre, which is where the line is drawn. */
  top: number;
  y: number;
  tone: "ink" | "ember";
  /** Dash, gap, dash, gap, and so on, repeating along the line. */
  pattern: readonly number[];
  /** `stroke-dashoffset` when the stage stands still. */
  offset: number;
  /** How fast the dashes fly, in viewBox units a second. */
  speed: number;
}

// Each lane has its own rhythm and its own speed, all calm: a dash takes about six seconds to cross the bridge.
// The third lane is three repeats of its sketched pattern (22 6 8 5 13 5) with one 13 dash of the second repeat turned
// into gap: that hole is where the ember dash flies, so ink and ember never overlap. A period of 177 is longer than the
// bridge and the ember together (125 + 13), so a new ember cannot enter before the last has left: one at a time.
const LANE_SPECS = [
  { pattern: [14, 5, 7, 5, 20, 6, 9, 5], offset: 3, speed: 22 },
  { pattern: [9, 6, 18, 5, 12, 6], offset: 11, speed: 26 },
  { pattern: [22, 6, 8, 5, 13, 5, 22, 6, 8, 23, 22, 6, 8, 5, 13, 5], offset: 6, speed: 20 },
  { pattern: [12, 5, 16, 6, 7, 5], offset: 14, speed: 24 },
  { pattern: [18, 6, 10, 5, 15, 6], offset: 2, speed: 21 },
  { pattern: [8, 5, 13, 6, 20, 5], offset: 9, speed: 25 },
] as const;

export const periodOf = (pattern: readonly number[]) => pattern.reduce((sum, n) => sum + n, 0);

export const LANES: readonly Line[] = LANE_SPECS.map((spec, lane) => {
  const top = BRIDGE.y + lane * (LANE_HEIGHT + GAP);
  return { id: `l${lane}`, lane, top: round(top), y: round(top + LANE_HEIGHT / 2), tone: "ink", ...spec };
});

/** The changed decision: at rest it is the dash at x 194 to 207 on the third lane, as in the sketch. */
export const EMBER = { lane: 2, x: 194, length: 13 } as const;

const EMBER_HOST = LANES[EMBER.lane];
const EMBER_PERIOD = periodOf(EMBER_HOST.pattern);

/**
 * The ember dash is a line of its own on the host lane, with the host's period and speed, so the two never drift
 * apart. Its offset puts its dash at EMBER.x when the stage stands still.
 */
export const EMBER_LINE: Line = {
  id: "ember",
  lane: EMBER.lane,
  top: EMBER_HOST.top,
  y: EMBER_HOST.y,
  tone: "ember",
  pattern: [EMBER.length, EMBER_PERIOD - EMBER.length],
  offset: mod(LINE.x1 - EMBER.x, EMBER_PERIOD),
  speed: EMBER_HOST.speed,
};

/** Every line in the stage, in the order they are drawn. */
export const LINES: readonly Line[] = [...LANES, EMBER_LINE];

// ── Motion ─────────────────────────────────────────────────────────────────────────────────────────

/** How long a line takes to slide by one period, which is its loop. */
export const durationMs = (line: Line) => Math.round((periodOf(line.pattern) / line.speed) * 1000);

/** The name of a line's keyframes. */
export const flowName = (line: Line) => `rb-flow-${line.id}`;

const num = (n: number) => String(round(n));

/** One line's keyframes: its offset down by one period, so the dashes fly right by exactly one repeat. */
export function flowKeyframes(line: Line): string {
  const to = line.offset - periodOf(line.pattern);
  return `@keyframes ${flowName(line)} {\n  from { stroke-dashoffset: ${num(line.offset)}; }\n  to { stroke-dashoffset: ${num(to)}; }\n}`;
}

/** Every keyframe set the stage uses, by name. */
export function ribbonKeyframes(): Record<string, string> {
  return Object.fromEntries(LINES.map((line) => [flowName(line), flowKeyframes(line)]));
}

/** The whole `<style>` the stage needs. */
export function ribbonCss(): string {
  return Object.values(ribbonKeyframes()).join("\n");
}
