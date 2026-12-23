import { HYPHER_MARK_PATH } from "../hypherMarkPath";

// The hero's picture: one thin line draws the mark. Pure, so its story can be tested. HeroLoop.tsx draws it.
//
// The line goes round the first block, crosses the top of the bridge, goes round the second, and comes back along the bottom to where it began.
// The review loop is the mark's own outline. When the line closes, the mark fills in, and it is whole while you decide.
//
// The tip of the line is the only light. It carries a soft glow, the outline ahead of it catches some, and it shows the cells the mark is made of
// where it passes. A few stay lit behind it. At the end every cell comes up in its own time and they close into the mark, and they go the same way.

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
  open: [8.2, 9.7],
  whole: [9.5, 10.1],
  fade: [12.7, 13.5],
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
  /** How far the supplied drawing has taken over from the cells. */
  whole: number;
  /** How many of the first and the second block's cells have been left lit, how many have come up for good, and how many have gone. */
  left: readonly [number, number];
  open: number;
  gone: number;
  beat: number;
  /** How lit each label is. One at a time. */
  steps: Record<Step, number>;
};

export function sceneAt(beat: number): Scene {
  const t = beat % TURN;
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
    whole: filled * (1 - ramp([STORY.fade[0], STORY.fade[0] + 0.4], t)),
    left: [ramp(STORY.build, t), ramp(STORY.check, t)],
    open: ramp(STORY.open, t),
    gone: ramp(STORY.fade, t),
    beat: t,
    steps: { build: lit(LABELS.build), check: lit(LABELS.check), fix: lit(LABELS.fix), decide: lit(LABELS.decide) },
  };
}

/** The room the light has around the mark, in the mark's units: 446 by 94. */
export const MARGIN = 80;

export type Cell = { x: number; y: number; width: number; height: number; block: 0 | 1 | null; /** Two numbers of its own, 0 to 1. */ own: number; other: number };

const chance = (n: number) => {
  const x = Math.sin(n * 12.9898) * 43758.5453;
  return x - Math.floor(x);
};
/** Each part of the mark has whole cells of its own, so that every straight edge ends on one. The drawing trims those on the slant. */
const PARTS = [
  { from: [0, 4.06], to: [137.02, 94], cells: [14, 9], block: 0 },
  { from: [137.02, 25.608], to: [278.158, 73.389], cells: [14, 5], block: null },
  { from: [278.158, 0], to: [446, 90.565], cells: [17, 9], block: 1 },
] as const;
export const CELLS: readonly Cell[] = PARTS.flatMap(({ from, to, cells: [across, down], block }, part) => {
  const [width, height] = [(to[0] - from[0]) / across, (to[1] - from[1]) / down];
  return Array.from({ length: across * down }, (_, i) => {
    const seed = part * 1000 + i + 1;
    const [x, y] = [from[0] + (i % across) * width, from[1] + Math.floor(i / across) * height];
    // Under the slant at the second block's foot only a sliver of a cell is in the mark, and none is left lit there.
    const sliver = block === 1 && y + height / 2 > 75.27 + (x + width / 2 - 279.8) * 0.533;
    return { x, y, width, height, block: sliver ? null : block, own: chance(seed), other: chance(seed + 0.37) };
  });
});

/** A share of the cells, each softly and in its own time: how far along one is that waits for `wait` (0 to 1). */
const turn = (share: number, wait: number) => ramp([0, 1], share * 2.4 - wait * 1.4);

/** How bright a cell is, 0 to 1, with the light at x, y, and how much space there is around it. */
export function cellAt(cell: Cell, scene: Scene, x: number, y: number): { bright: number; gap: number } {
  const away = Math.hypot(cell.x + cell.width / 2 - x, cell.y + cell.height / 2 - y) / 62;
  const passing = scene.tip * (0.08 + 0.28 * cell.own) * Math.exp(-away * away);
  const kept = cell.block !== null && cell.other > 0.5 ? turn(scene.left[cell.block], cell.own) : 0;
  const rest = kept * (0.09 + 0.05 * Math.sin(scene.beat * 1.7 + cell.own * 40));
  // Mostly in its own time, and a little from left to right.
  const open = turn(scene.open, 0.7 * cell.own + 0.3 * (cell.x / 446));
  const here = Math.min(1, passing + rest);
  return { bright: (here + (1 - here) * open) * (1 - turn(scene.gone, cell.other)), gap: 1.8 - 2.1 * open };
}
