import { HYPHER_MARK_PATH } from "../hypherMarkPath";

// The hero's picture: one thin line draws the mark. Pure, so its story can be tested. HeroLoop.tsx draws it.
//
// The line goes round the first block, crosses the top of the bridge, goes round the second, and comes back along the bottom to where it began.
// The review loop is the mark's own outline. When the line closes, the mark fills in, and it is whole while you decide.
//
// Inside the line the mark is an old screen: small square cells, each a point until something reaches it. The work goes over and comes back as a
// wave, and the cells swell as it passes. Some stay up behind it, never all. At the end they grow until they touch, and that is the mark. Each goes
// out in its own time.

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
  over: [1.9, 5],
  home: [6, 8.4],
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
  /** How far the wave of work has gone over to the second block, and come home. */
  over: number;
  home: number;
  begun: number;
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
    line: 0.3 * begun * (1 - filled), // gone once the mark is whole, so that the last picture is the supplied drawing and nothing else
    tip: 0.55 * begun * (1 - ramp([8.3, 8.9], t)),
    whole: filled * (1 - ramp([STORY.fade[0], STORY.fade[0] + 0.4], t)),
    left: [ramp(STORY.build, t), ramp(STORY.check, t)],
    open: ramp(STORY.open, t),
    gone: ramp(STORY.fade, t),
    over: ramp(STORY.over, t),
    home: ramp(STORY.home, t),
    begun,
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
export const PARTS = [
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

const bell = (n: number) => Math.exp(-n * n);

/** The wave of work: two soft crests that cross the whole mark, and are off it at both ends. */
function wave(x: number, y: number, scene: Scene): number {
  const lean = 5 * Math.sin(y * 0.09);
  let high = 0;
  for (const behind of [0, 95]) {
    high += bell((x + lean - (-60 + 661 * scene.over - behind)) / 26) + bell((x + lean - (506 - 661 * scene.home + behind)) / 26);
  }
  return Math.min(1, high);
}

/** How bright a cell is, and how much of its place it fills (1 is all of it), with the tip of the line at x, y. */
export function cellAt(cell: Cell, scene: Scene, x: number, y: number): { bright: number; size: number } {
  const [cx, cy] = [cell.x + cell.width / 2, cell.y + cell.height / 2];
  const near = scene.tip * bell(Math.hypot(cx - x, cy - y) / 52);
  const kept = cell.block !== null && cell.other > 0.4 ? turn(scene.left[cell.block], cell.own) : 0;
  const swell = wave(cx, cy, scene) * (0.4 + 0.6 * cell.own);
  // The beam of the screen, going down it over and over.
  const beam = 1 + 0.22 * bell((cy - (((scene.beat * 0.45) % 1) * 170 - 38)) / 15);
  const size = Math.min(0.86, scene.begun * 0.17 + 0.3 * kept + 0.5 * swell + 0.14 * near);
  const bright = Math.min(0.85, scene.begun * (0.13 + 0.17 * kept + 0.55 * swell + 0.16 * near) * beam);
  // From left to right, each a little before or after the ones around it.
  const open = turn(scene.open, 0.35 * cell.own + 0.65 * (cell.x / 446));
  return { bright: (bright + (1 - bright) * open) * (1 - turn(scene.gone, cell.other)), size: size + (1.03 - size) * open };
}
