// The demo's script as numbers. For a phase of the handoff (see marketingHeroDemo.ts) and the time
// since that phase began, `frameFor` fills in what the dither painter needs: how far the sphere has
// become the mark, how much burst surrounds it, which streams of marks are flowing, and so on. Pure.
// It writes into a frame object the caller owns, so the render loop allocates nothing.
//
// Times are milliseconds since the phase began. They are tuned to the phase lengths in
// `HANDOFF_PHASE_MS`, and to the chips' stepped dissolve (`CHIP_*_MS`) that CSS runs on the DOM
// chips, so a chip starts to break up just as its marks leave.

import { clamp, mix, smoothstep } from "./ditherMarks";
import { CHIP_STAGGER_MS, HANDOFF_PHASE_MS, type HandoffPhase } from "./marketingHeroDemo";

/** Streams: one per chip, and one more that runs along the rail between the agent and the centre. */
export const STREAM_GROUPS = 5;
/** Index of the stream that belongs to the agent, not to a chip. */
export const AGENT_STREAM = 4;
/** How long a stream's head takes to travel, ms. It accelerates the whole way. */
export const STREAM_TRAVEL_MS = 640;
/** Where a stream group starts, ms after its phase began: chips in turn, the agent's at once. */
export function streamStartMs(group: number): number {
  return group === AGENT_STREAM ? 0 : 90 + group * CHIP_STAGGER_MS;
}

/** What flows: nothing, into the centre (a save), or out of it (a resume). */
export type StreamMode = 0 | 1 | 2;
export const STREAM_NONE = 0;
export const STREAM_IN = 1;
export const STREAM_OUT = 2;

export interface DemoFrame {
  /** 0 = the sphere, 1 = the Hypher mark. */
  morph: number;
  /** How much the morph sweeps across the stage instead of happening everywhere at once, 0..1. */
  sweep: number;
  /** Strength of the cloud around the shape: a faint halo (about 0.3) up to the burst (about 0.95). */
  cloud: number;
  /** Multiplier on the cloud's reach: the burst swells when the marks land, then settles. */
  reach: number;
  /** 0 = shaded like a globe, 1 = solid ink. */
  solid: number;
  /** Position of the glint across the mark, 0..1, or -1 for none. */
  glint: number;
  /** Seconds the demo has run, for the slow drift. Held still while paused. */
  time: number;
  /** True when the source agent is on the right (the second direction). */
  flip: boolean;
  streamMode: StreamMode;
  /** For each stream group, ms since it started; negative before. */
  groupMs: Float32Array;
}

export function createFrame(): DemoFrame {
  return {
    morph: 0,
    sweep: 0,
    cloud: 0,
    reach: 1,
    solid: 0,
    glint: -1,
    time: 0,
    flip: false,
    streamMode: STREAM_NONE,
    groupMs: new Float32Array(STREAM_GROUPS),
  };
}

/** The faint halo around the sphere, and the settled burst around the mark. */
export const CLOUD_HALO = 0.3;
export const CLOUD_SETTLED = 0.44;
/** The burst at its fullest, when the marks have just landed. */
export const CLOUD_PEAK = 1.05;

export interface FrameOptions {
  /** The first working phase after the page loads: there is no mark yet to dissolve back into the sphere. */
  firstLoop: boolean;
  flip: boolean;
  /** Seconds the demo has run. */
  time: number;
}

function setStreams(frame: DemoFrame, mode: StreamMode, ms: number): void {
  frame.streamMode = mode;
  for (let g = 0; g < STREAM_GROUPS; g++) frame.groupMs[g] = mode === STREAM_NONE ? -1 : ms - streamStartMs(g);
}

/** Fill `frame` for `phase`, `ms` after it began. */
export function frameFor(frame: DemoFrame, phase: HandoffPhase, ms: number, opts: FrameOptions): DemoFrame {
  frame.flip = opts.flip;
  frame.time = opts.time;
  frame.glint = -1;
  frame.sweep = 0.55;
  frame.reach = 1;
  setStreams(frame, STREAM_NONE, ms);

  switch (phase) {
    case "working": {
      // After the first loop the mark dissolves back into the sphere, sweeping in from the new source.
      const morph = opts.firstLoop ? 0 : 1 - smoothstep(0, 1200, ms);
      frame.morph = morph;
      frame.solid = smoothstep(0.35, 0.95, morph);
      frame.cloud = mix(CLOUD_HALO, CLOUD_SETTLED, morph);
      break;
    }
    case "saving": {
      frame.morph = smoothstep(430, 1300, ms);
      frame.solid = smoothstep(850, 1500, ms);
      frame.cloud = mix(CLOUD_HALO, CLOUD_PEAK, smoothstep(640, 1500, ms));
      frame.reach = 1 + 0.4 * smoothstep(720, 1350, ms);
      setStreams(frame, STREAM_IN, ms);
      break;
    }
    case "holding": {
      frame.morph = 1;
      frame.solid = 1;
      frame.cloud = mix(CLOUD_PEAK, 0.92, smoothstep(0, 1300, ms));
      frame.reach = 1.4 - 0.4 * smoothstep(0, 1000, ms);
      // A glint crosses the mark while the note is held.
      const g = (ms - 350) / 1400;
      frame.glint = g >= 0 && g <= 1 ? g : -1;
      break;
    }
    case "resuming": {
      frame.morph = 1;
      frame.solid = 1;
      frame.cloud = mix(0.92, 0.5, smoothstep(0, 1300, ms));
      frame.reach = 1 - 0.34 * smoothstep(0, 1300, ms);
      setStreams(frame, STREAM_OUT, ms);
      break;
    }
    case "done": {
      frame.morph = 1;
      frame.solid = 1;
      frame.cloud = mix(0.5, CLOUD_SETTLED, smoothstep(0, 1400, ms));
      frame.reach = 0.66;
      break;
    }
  }
  frame.morph = clamp(frame.morph, 0, 1);
  return frame;
}

/** The burst around the still mark: full enough to read as the burst, compact enough to stay clear of the chips. */
export const STATIC_CLOUD = 0.72;
export const STATIC_REACH = 0.7;

/** The still frame for reduced motion: the mark and its burst, the chips beside it, nothing streaming. */
export function staticFrame(frame: DemoFrame, flip = false): DemoFrame {
  frameFor(frame, "done", HANDOFF_PHASE_MS.done, { firstLoop: false, flip, time: 3.1 });
  frame.cloud = STATIC_CLOUD;
  frame.reach = STATIC_REACH;
  return frame;
}
