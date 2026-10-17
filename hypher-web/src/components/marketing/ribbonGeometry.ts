// The hero "Ribbon" as numbers. Pure, so the picture can be tested; the stage's CSS (globals.css, `.rb`) holds how
// it looks and this file holds where things are, how fast they go, and the keyframes (one <style>, in the stage).
//
// The Hypher mark is cut into parts: a block on the left (the agent you leave), a block on the right (the agent you
// start in), and between them a bridge. The bridge is five lanes of particles, and context flies along every one of
// them from left to right, all together, at one speed. It is one colour: the mark and the particles are the same ink.
// The mark's outline is the supplied mark, exactly (hypherMarkPath.ts); only the inside of the bridge is drawn here.
//
//   lane     5 of them, each 40/9 tall, with a gap of the same 40/9 between: nine equal bands, so the lanes and the
//            gaps together are exactly as tall as the bridge
//   cut-out  each gap is cut out of the mark (an SVG mask, so it is transparent, not painted), with rounded ends, and
//            it runs 2 into each block, as if the lanes plugged into the agents
//   line     one <line> per lane, longer than the bridge on both sides and clipped to the bridge's interior (CLIP),
//            so particles come out of the left block and dive into the right one
//   slant    the lines are drawn in a group skewed by -23 degrees (the clip is not): every particle leans forward, like
//            an italic speed mark, and, since every lane has the same particles in the same place, they stack in
//            columns that run on a diagonal from the bottom left to the top right
//   flow     every line slides its particles right, linearly and for ever. A pattern repeats, so sliding it by exactly
//            one period is seamless: the keyframes run `stroke-dashoffset` from the offset down to that offset minus a
//            period (a lower offset is further right). There is one set of keyframes, because there is one motion
//
// At rest (no script, reduced motion, paused) the stage holds the keyframes' first frame: the offset below.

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

export const LANE_COUNT = 5;
/** The bridge is lane, gap, lane, gap, lane, gap, lane, gap, lane: nine bands, all the same height. */
export const BAND = BRIDGE.height / (2 * LANE_COUNT - 1);
/** A lane's height, which is also its line's `stroke-width`. */
export const LANE_HEIGHT = BAND;
/** The space between two lanes: the lanes' own height. */
export const GAP = BAND;
/** How far a cut-out runs into each block. */
export const BITE = 2;

// ── The slant ──────────────────────────────────────────────────────────────────────────────────────

/** How far each particle leans forward, from the vertical, in degrees. */
export const SLANT_DEG = 23;
/** The group the lines are drawn in. `skewX(-23)` moves a point left by SKEW times its y, so a top edge sits right of a bottom edge. */
export const SKEW_TRANSFORM = `skewX(-${SLANT_DEG})`;
export const SKEW = Math.tan((SLANT_DEG * Math.PI) / 180);

/** Where a point drawn at (x, y) in the skewed group lands on the stage. */
export const landsAt = (x: number, y: number) => x - SKEW * y;

/**
 * What clips the lines: the bridge's interior, and a unit into each block. That unit is over ink, so it shows nothing
 * new, but it keeps a particle's end from meeting the block's edge on a fraction of a pixel, where the two soften into
 * a hairline. The clip is not skewed: the ends of the bridge stay upright.
 */
export const CLIP_BLEED = 1;
export const CLIP = {
  x: BRIDGE.x - CLIP_BLEED,
  y: BRIDGE.y,
  width: BRIDGE.width + 2 * CLIP_BLEED,
  height: BRIDGE.height,
} as const;

/**
 * Where every line starts and ends, in the skewed group. The slant moves a point left by 10.2 at the top of the bridge
 * and 27.2 at the bottom, so the clip (x 121 to 248 on the stage) needs a line that starts at x 131.2 or before and
 * ends at x 275.2 or after. These run well past both, so no row of the bridge is ever bare; and the pattern is the same
 * along the whole line, so it is never short of particles however far it has slid.
 */
export const LINE = { x1: 100, x2: 290 } as const;

/** Rounded to the thousandth: what goes into the markup and the keyframes. */
export const round = (n: number) => Math.round(n * 1000) / 1000;

export interface Cut {
  x: number;
  y: number;
  width: number;
  height: number;
  /** Rounded ends. */
  rx: number;
}

/** The cut-outs between lanes: one fewer than the lanes. Their ends are fully round, so `rx` is half the height. */
export const GAPS: readonly Cut[] = Array.from({ length: LANE_COUNT - 1 }, (_, index) => ({
  x: BRIDGE.x - BITE,
  y: round(BRIDGE.y + (index + 1) * LANE_HEIGHT + index * GAP),
  width: BRIDGE.width + 2 * BITE,
  height: round(GAP),
  rx: round(GAP / 2),
}));

export interface Lane {
  /** `l0` to `l4`, from the top. */
  id: string;
  /** The lane's place, counted from the top. */
  lane: number;
  /** The lane's top, and its centre, which is where the line is drawn. */
  top: number;
  y: number;
}

export const LANES: readonly Lane[] = Array.from({ length: LANE_COUNT }, (_, lane) => {
  const top = BRIDGE.y + lane * (LANE_HEIGHT + GAP);
  return { id: `l${lane}`, lane, top: round(top), y: round(top + LANE_HEIGHT / 2) };
});

// ── Motion ─────────────────────────────────────────────────────────────────────────────────────────

export const periodOf = (pattern: readonly number[]) => pattern.reduce((sum, n) => sum + n, 0);

/**
 * What every lane draws: the same particles, in the same place, at the same speed. That is what keeps the columns
 * on their diagonal while they move.
 *
 *   pattern  a particle 15 long, then a gap of 8, repeating (a period of 23)
 *   offset   `stroke-dashoffset` when the stage stands still, picked for a composed still frame: where a lane meets
 *            a block, no particle is cut to a stub of less than 3.8, and where a slanted edge comes near a block it
 *            closes against the block's corner as a wedge, never as a hairline gap. (The slant makes every cut
 *            against an upright block a wedge, and the five lanes reach the block at five different phases, so some
 *            lane always has one.)
 *   speed    viewBox units a second, calm: a particle takes about six seconds to cross the bridge
 */
export const FLOW = { pattern: [15, 8], offset: 8, speed: 20 } as const;
export const PERIOD = periodOf(FLOW.pattern);

/** What goes in each line's `stroke-dasharray`. */
export const DASHARRAY = FLOW.pattern.join(" ");

/** How long the particles take to slide by one period, which is the loop. */
export const durationMs = () => Math.round((PERIOD / FLOW.speed) * 1000);

/** The name of the keyframes. */
export const FLOW_NAME = "rb-flow";

const num = (n: number) => String(round(n));

/** The keyframes: the offset down by one period, so the particles fly right by exactly one repeat. */
export function flowKeyframes(): string {
  const to = FLOW.offset - PERIOD;
  return `@keyframes ${FLOW_NAME} {\n  from { stroke-dashoffset: ${num(FLOW.offset)}; }\n  to { stroke-dashoffset: ${num(to)}; }\n}`;
}

/** The whole `<style>` the stage needs. */
export const ribbonCss = flowKeyframes;
