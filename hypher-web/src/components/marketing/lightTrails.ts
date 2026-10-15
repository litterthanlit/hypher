// Geometry of the demo's light trails: where each one starts and where it lands. Pure maths, no DOM;
// the stage measures itself (MarketingHeroStage.tsx) and calls `buildTrails`.
//
// A trail is a comet: a soft gradient tail behind a hot head, moved by CSS transforms only. Its path is
// not a drawn curve. The head's x and y each follow their own easing (the x ease is gentler than the
// y ease), so it leaves level, bends through the middle and arrives level: a smooth S, and a bundle of
// them fans out and in like the ribbons in a long exposure. A trail is therefore just a start, a
// distance to travel in x and y, and how far to lean into the bend (`tilt`).
//
// They are laid out for a stage whose source agent is on the left; the stage mirrors the whole drawing
// for the other direction.
//
//   save    each chip's centre  ->  the orb's near edge   (the orb sits on top, so the heads dive into it)
//           the agent's dot     ->  the orb's near edge   (straight down the rail)
//   resume  inside the mark     ->  each chip's new centre
//           inside the mark     ->  the other agent's dot
//
// Narrow stages have no chips on the rail (they sit in a row below), so a fan of streams runs between
// the agent and the orb instead.

import { CHIP_FAR_PCT, CHIP_NEAR_PCT, CHIP_PITCH_PX, DEMO_CARRIED } from "./marketingHeroDemo";
import { MARK_CLIPS, MARK_STAGE } from "./hypherMarkMorph";
import { AGENT_GROUP, TRAIL_GROUPS, trailDelayMs, type TrailMode } from "./handoffMotion";

export interface Point {
  x: number;
  y: number;
}

/** What the stage measures, all in CSS px inside the stage's field. */
export interface TrailLayout {
  width: number;
  height: number;
  /** Centre of the orb, and of the mark. */
  core: Point;
  /** How much the core's box (MARK_STAGE) is scaled on this stage. */
  scale: number;
  /** Centre of the left agent's dot. The right one mirrors it. */
  agent: Point;
  /** The chips sit in a row below, not on the rail. */
  narrow: boolean;
}

export interface Trail {
  group: number;
  mode: TrailMode;
  /** Where the head starts, px in the field. */
  from: Point;
  /** How far it travels, px. */
  dx: number;
  dy: number;
  /** Degrees the comet leans into the bend at the middle of its run (it is level at both ends). */
  tilt: number;
  /** Ms after its phase begins that the run starts. */
  delayMs: number;
}

/** The most a comet leans, degrees. */
export const MAX_TILT = 34;

/** How much steeper the y ease is than the x ease in the middle of a run: the lean is the angle of the head's path there. */
const BEND = 1.8;

/** Degrees to lean for a run of (`dx`, `dy`): the slope of the path where the head is quickest. */
export function trailTilt(dx: number, dy: number): number {
  if (dx === 0 && dy === 0) return 0;
  const degrees = (Math.atan2(dy * BEND, Math.abs(dx)) * 180) / Math.PI;
  return Math.round(Math.max(-MAX_TILT, Math.min(MAX_TILT, degrees)) * 10) / 10;
}

/** Where chip `index` sits on the rail, vertically, relative to the rail. */
export function chipOffsetY(index: number): number {
  return (index - (DEMO_CARRIED.length - 1) / 2) * CHIP_PITCH_PX;
}

/** The orb's radius and the mark's half-width and half-height, on this stage. */
export function coreSizes(scale: number): { orb: number; markHalf: number; markHalfHeight: number } {
  return {
    orb: MARK_STAGE.orbRadius * scale,
    markHalf: (MARK_STAGE.markWidth / 2) * scale,
    markHalfHeight: (MARK_CLIPS.markSize.height / 2) * scale,
  };
}

/** A point on the orb's near (left) edge, `inset` px inside it, at `dy` from its centre. */
export function orbEdge(core: Point, radius: number, dy: number, inset: number): Point {
  const clamped = Math.max(-radius * 0.9, Math.min(radius * 0.9, dy));
  return { x: core.x - Math.sqrt(radius * radius - clamped * clamped) + inset, y: core.y + clamped };
}

const round = (n: number) => Math.round(n * 10) / 10;

function make(mode: TrailMode, group: number, from: Point, to: Point): Trail {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  return { group, mode, from: { x: round(from.x), y: round(from.y) }, dx: round(dx), dy: round(dy), tilt: trailTilt(dx, dy), delayMs: trailDelayMs(mode, group) };
}

/** Every trail, of a save and of a resume, for a stage whose source agent is on the left. */
export function buildTrails(layout: TrailLayout): Trail[] {
  const { width, core, scale, agent, narrow } = layout;
  const { orb, markHalf, markHalfHeight } = coreSizes(scale);
  const centre = (DEMO_CARRIED.length - 1) / 2;
  const trails: Trail[] = [];

  for (let group = 0; group < TRAIL_GROUPS; group++) {
    const isAgent = group === AGENT_GROUP;
    const fan = isAgent ? 0 : group - centre;

    // Into the orb: the near edge, spread a little so the heads do not land on one point.
    const edge = orbEdge(core, orb, fan * orb * 0.3, orb * 0.14);
    // Out of the mark: from inside its bridge and right-hand block, so they emerge past the slanted edge.
    const hidden: Point = { x: core.x + markHalf * 0.3, y: core.y + fan * markHalfHeight * 0.3 };

    let source: Point;
    let dest: Point;
    if (isAgent) {
      source = { x: agent.x, y: agent.y };
      dest = { x: width - agent.x, y: agent.y };
    } else if (narrow) {
      source = { x: agent.x, y: agent.y + fan * 5 * scale };
      dest = { x: width - agent.x, y: agent.y + fan * 5 * scale };
    } else {
      source = { x: (width * CHIP_NEAR_PCT) / 100, y: core.y + chipOffsetY(group) };
      dest = { x: (width * CHIP_FAR_PCT) / 100, y: core.y + chipOffsetY(group) };
    }

    trails.push(make("save", group, source, edge));
    trails.push(make("resume", group, hidden, dest));
  }
  return trails;
}
