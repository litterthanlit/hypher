import { HYPHER_MARK_PATH } from "../hypherMarkPath";

// The hero's picture: one thin line draws the mark. Pure, so its story can be tested. HeroLoop.tsx draws it.
//
// The line goes round the first block, crosses the top of the bridge, goes round the second, and comes back along the bottom to where it began.
// The review loop is the mark's own outline. When the line closes, the mark fills in, and it is whole while you decide.

const HOME = "H141.02"; // the bottom of the bridge, from the second block back to the first
const [there, first] = HYPHER_MARK_PATH.split(HOME);
/** The supplied outline, begun at the bottom of the bridge, where the first block starts, and not at its top left corner. */
export const LOOP_PATH = `M141.02 73.3887${first.replace(/Z$/, "")}${there.replace(/^M0 8\.0598/, "")}${HOME}`;

/** How much of the line is drawn once it has gone round the first block, crossed, gone round the second, and come home. */
export const ROUND = { first: 0.3674, across: 0.4882, second: 0.8808, home: 1 } as const;

/** Beats into a turn: when each stretch starts, and when it is done. */
export const STORY = {
  build: [0.2, 2.6],
  cross: [2.6, 3.8],
  check: [3.8, 6.2],
  back: [6.4, 8.4],
  whole: [8.5, 10],
  fade: [12.6, 13.5],
} as const satisfies Record<string, readonly [number, number]>;
export const TURN = 13.5;
/** Beats to a second: the one number to change to make the whole picture faster or slower. */
export const PACE = 1.2;

export type Step = "build" | "check" | "fix" | "decide";
export const STEPS: readonly Step[] = ["build", "check", "fix", "decide"];
const LABELS: Record<Step, readonly [number, number]> = { build: [0.6, 3.2], check: [3.8, 5.7], fix: [6.3, 8.3], decide: [9, 12.6] };

const ramp = ([from, to]: readonly [number, number], t: number) => {
  const n = Math.min(1, Math.max(0, (t - from) / (to - from)));
  return n * n * (3 - 2 * n);
};

export type Scene = {
  /** How much of the outline is drawn, 0 to 1. */
  drawn: number;
  /** How bright the line is, and the light at its tip. */
  line: number;
  tip: number;
  /** How far the mark has filled in. */
  whole: number;
  /** How lit each label is. One at a time. */
  steps: Record<Step, number>;
};

export function sceneAt(beat: number): Scene {
  const t = beat % TURN;
  const stay = 1 - ramp(STORY.fade, t);
  const filled = ramp(STORY.whole, t);
  const lit = ([up, down]: readonly [number, number]) => ramp([up, up + 0.5], t) - ramp([down, down + 0.5], t);
  const drawn =
    ROUND.first * ramp(STORY.build, t) +
    (ROUND.across - ROUND.first) * ramp(STORY.cross, t) +
    (ROUND.second - ROUND.across) * ramp(STORY.check, t) +
    (ROUND.home - ROUND.second) * ramp(STORY.back, t);
  const begun = ramp([0.2, 0.7], t);
  return {
    drawn,
    line: 0.72 * begun * (1 - filled), // gone once the mark is whole, so that the last picture is the supplied drawing and nothing else
    tip: begun * (1 - ramp([8.3, 8.9], t)),
    whole: filled * stay,
    steps: { build: lit(LABELS.build), check: lit(LABELS.check), fix: lit(LABELS.fix), decide: lit(LABELS.decide) },
  };
}
