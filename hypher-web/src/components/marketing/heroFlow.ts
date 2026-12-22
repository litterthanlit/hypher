// The current around and through the Hypher mark, worked out once from the mark's own outline. Pure numbers, no WebGL.
//
// It is the textbook ideal flow. A stream function says which thread of water passes through a point: a line where it is constant is a
// streamline, so noise drawn along it is a long exposure of moving water. A travel time says when a drop on that thread gets there,
// so a front of light moving at one speed in time is slow in the wide blocks and fast in the narrow bridge, as water is.
//
// There are two flows. Outside, the river parts around the mark and closes behind it; it is kept as its difference from an undisturbed
// stream, so past the edge of the grid the water is simply undisturbed. Inside, the mark is a channel: water comes in through its left
// edge, squeezes through the bridge and opens out into the second block.
//
// This runs on a visitor's phone before the first frame, so the inner loops are plain and allocate nothing.

import { MARK_BOX, markEdges } from "./heroMark";

export interface Grid {
  /** The top-left corner, in mark units, and the size of a cell. A value sits at each cell's middle. */
  readonly x: number;
  readonly y: number;
  readonly step: number;
  readonly width: number;
  readonly height: number;
}

/** Inside. The flow is smooth and its walls are cut where the outline crosses a cell, so four units a cell are plenty. */
export const CHANNEL: Grid = { x: -16, y: -16, step: 4, width: 120, height: 32 };
/** Outside: coarser and far wider, because the river feels the mark a long way off. */
export const RIVER: Grid = { x: -160, y: -208, step: 6, width: 128, height: 86 };

/** How much of the river goes in through the mark's left edge, in units of its height far upstream. The rest parts around it. */
export const TAKEN = 48;

/** How each field is written into its texture's bytes (packPairs in heroMark.ts), so the shader can read it back. */
export const CODE = {
  thread: { low: -0.25, span: 1.5 },
  time: { low: 0, span: 720 },
  shift: { low: -64, span: 128 },
  lag: { low: -80, span: 400 },
} as const;

const clamp = (n: number, low: number, high: number) => Math.min(high, Math.max(low, n));

/** Where on the way down the mark a point of its outline is, 0 at the top wall and 1 at the bottom one: even along its two open ends. */
function wall(x: number, y: number): number {
  if (x < 4) return clamp((y - 4) / 90, 0, 1);
  if (x > 409) return clamp(y / 90.565, 0, 1);
  return y < 49 ? 0 : 1;
}

/** The signed distance from a point to the outline, negative inside: distanceTo in heroMark.ts, over edges laid out flat. */
function signedDistance(edges: Float64Array, px: number, py: number): number {
  let nearest = Infinity;
  let side = 1;
  for (let e = 0; e < edges.length; e += 5) {
    const ax = px - edges[e];
    const ay = py - edges[e + 1];
    const ex = edges[e + 2];
    const ey = edges[e + 3];
    const along = (ax * ex + ay * ey) * edges[e + 4];
    const t = along < 0 ? 0 : along > 1 ? 1 : along;
    const dx = ax - ex * t;
    const dy = ay - ey * t;
    const far = dx * dx + dy * dy;
    if (far < nearest) nearest = far;
    if (ay < 0 !== ay < ey && ax < (ay / ey) * ex) side = -side;
  }
  return side * Math.sqrt(nearest);
}

/** Past this many units from the outline only the side a point is on matters, so a distance there may be less than the true one. */
const EXACT = 7;

/** The distance past the channel's grid, where nothing asks for more than "outside". */
const OPEN_WATER = 32;

/** The mark's distances on the channel's grid. */
export function markDistances(): Float32Array {
  // Each edge as its start, its run and its rise, and one over its length squared. Two to a corner do, in cells this size.
  const edges = Float64Array.from(markEdges(undefined, 2).flatMap(([x0, y0, x1, y1]) => [x0, y0, x1 - x0, y1 - y0, 1 / ((x1 - x0) ** 2 + (y1 - y0) ** 2)]));
  const { x, y, step, width, height } = CHANNEL;
  const out = new Float32Array(width * height);
  for (let at = 0; at < out.length; at++) {
    const col = at % width;
    // One step can bring the outline no more than a step nearer, so far from it the last answer will do for this one.
    const last = col ? out[at - 1] : 0;
    if (Math.abs(last) - step > EXACT) out[at] = last - Math.sign(last) * step;
    else out[at] = signedDistance(edges, x + (col + 0.5) * step, y + (Math.floor(at / width) + 0.5) * step);
  }
  return out;
}

/** A field read at the cells of another grid, and `outside` where it does not reach. */
function resample(from: Grid, field: Float32Array, to: Grid, outside: number): Float32Array {
  const out = new Float32Array(to.width * to.height).fill(outside);
  for (let row = 0; row < to.height; row++) {
    const fy = (to.y + (row + 0.5) * to.step - from.y) / from.step - 0.5;
    const j = Math.floor(fy);
    if (j < 0 || j >= from.height - 1) continue;
    for (let col = 0; col < to.width; col++) {
      const fx = (to.x + (col + 0.5) * to.step - from.x) / from.step - 0.5;
      const i = Math.floor(fx);
      if (i < 0 || i >= from.width - 1) continue;
      const at = j * from.width + i;
      const top = field[at] + (field[at + 1] - field[at]) * (fx - i);
      const low = field[at + from.width] + (field[at + from.width + 1] - field[at + from.width]) * (fx - i);
      out[row * to.width + col] = top + (low - top) * (fy - j);
    }
  }
  return out;
}

/**
 * Laplace's equation on one side of the outline, `edge` on the outline itself and zero at the grid's border. A neighbour across the
 * outline is replaced by the outline where the grid line crosses it (Shortley and Weller), so the walls are the path's and not steps.
 * It is settled on a grid half as fine first, which is quick, and only tidied on this one.
 */
function settle(grid: Grid, distances: Float32Array, side: 1 | -1, edge: (x: number, y: number) => number, rough = false): Float32Array {
  const { width, height, step } = grid;
  let value: Float32Array;
  if (rough) value = new Float32Array(width * height);
  else {
    const half = { ...grid, step: step * 2, width: Math.ceil(width / 2), height: Math.ceil(height / 2) };
    value = resample(half, settle(half, resample(grid, distances, half, OPEN_WATER), side, edge, true), grid, 0);
  }

  const order = new Int32Array(width * height);
  // For each cell, how hard its left, right, upper and lower neighbours pull on it, and what the outline adds.
  const pull = new Float32Array(width * height * 5);
  let count = 0;
  for (let row = 1; row < height - 1; row++) {
    const y = grid.y + (row + 0.5) * step;
    for (let col = 1; col < width - 1; col++) {
      const at = row * width + col;
      const here = distances[at] * side;
      if (here <= 0) continue;
      const x = grid.x + (col + 0.5) * step;
      const w = count * 5;
      order[count++] = at;
      const left = distances[at - 1] * side;
      const right = distances[at + 1] * side;
      const up = distances[at - width] * side;
      const down = distances[at + width] * side;
      // How far off each neighbour is, in cells: less than one when the outline comes first.
      const l = left > 0 ? 1 : Math.max(0.05, here / (here - left));
      const r = right > 0 ? 1 : Math.max(0.05, here / (here - right));
      const u = up > 0 ? 1 : Math.max(0.05, here / (here - up));
      const d = down > 0 ? 1 : Math.max(0.05, here / (here - down));
      const all = 1 / (l * r) + 1 / (u * d);
      pull[w] = 1 / (l * (l + r) * all);
      pull[w + 1] = 1 / (r * (l + r) * all);
      pull[w + 2] = 1 / (u * (u + d) * all);
      pull[w + 3] = 1 / (d * (u + d) * all);
      if (left <= 0) {
        pull[w + 4] += pull[w] * edge(x - l * step, y);
        pull[w] = 0;
      }
      if (right <= 0) {
        pull[w + 4] += pull[w + 1] * edge(x + r * step, y);
        pull[w + 1] = 0;
      }
      if (up <= 0) {
        pull[w + 4] += pull[w + 2] * edge(x, y - u * step);
        pull[w + 2] = 0;
      }
      if (down <= 0) {
        pull[w + 4] += pull[w + 3] * edge(x, y + d * step);
        pull[w + 3] = 0;
      }
    }
  }

  const passes = rough ? 60 : 20;
  const relax = rough ? 1.8 : 1.6; // over-relaxed: far to carry news on the rough grid, only wrinkles to smooth on the fine one
  for (let pass = 0; pass < passes; pass++) {
    for (let n = 0, w = 0; n < count; n++, w += 5) {
      const at = order[n];
      const next =
        pull[w] * value[at - 1] + pull[w + 1] * value[at + 1] + pull[w + 2] * value[at - width] + pull[w + 3] * value[at + width] + pull[w + 4];
      value[at] += relax * (next - value[at]);
    }
  }
  return value;
}

/** Carries a field a few cells across the outline in straight lines, so a filtered read at the edge never meets an empty cell. */
function spread(grid: Grid, field: Float32Array, filled: Uint8Array, rings: number) {
  const { width, height } = grid;
  for (let ring = 0; ring < rings; ring++) {
    const found: number[] = [];
    for (let row = 2; row < height - 2; row++) {
      for (let col = 2; col < width - 2; col++) {
        const at = row * width + col;
        if (filled[at]) continue;
        let sum = 0;
        let count = 0;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const near = at + dy * width + dx;
            const far = near + dy * width + dx;
            if (!filled[near] || !filled[far]) continue;
            sum += 2 * field[near] - field[far];
            count++;
          }
        }
        if (count) found.push(at, sum / count);
      }
    }
    for (let i = 0; i < found.length; i += 2) {
      field[found[i]] = found[i + 1];
      filled[found[i]] = 1;
    }
  }
}

/** The slowest the water goes, as a share of its speed far away: a true ideal flow stops dead in a corner, and light would never get there. */
const CREEP = 0.5;
/** The latest a drop in a dead corner is behind the rest, in units of travel time, so no light is left behind there. */
const LAG = 40;
const catchUp = (late: number) => (late > 0 ? LAG * (1 - Math.exp(-late / LAG)) : late);

/**
 * How long a drop has been on its way, by one-sided differences from upstream. The water runs left to right, so a few sweeps that way
 * settle it. Its velocity is the slope of `thread` times `gain`, plus `drift` along x. `lead` is what a drop has behind it where it
 * comes in from off the grid or across the outline; Infinity where it cannot.
 */
function travel(
  grid: Grid,
  thread: Float32Array,
  gain: number,
  drift: number,
  open: Uint8Array,
  lead: (x: number) => number,
): Float32Array {
  const { width, height, step } = grid;
  const time = new Float32Array(width * height);
  const slope = gain / (2 * step);
  for (let row = 0; row < height; row++) {
    for (let col = 0; col < width; col++) {
      const at = row * width + col;
      time[at] = open[at] ? col * step : lead(grid.x + (col + 0.5) * step);
    }
  }
  for (let sweep = 0; sweep < 3; sweep++) {
    for (let r = 1; r < height - 1; r++) {
      const row = sweep % 2 ? height - 1 - r : r;
      for (let col = 1; col < width - 1; col++) {
        const at = row * width + col;
        if (!open[at]) continue;
        let across = drift + (thread[at + width] - thread[at - width]) * slope;
        let down = (thread[at - 1] - thread[at + 1]) * slope;
        const speed = Math.sqrt(across * across + down * down);
        if (speed < 1e-4) across = CREEP;
        else if (speed < CREEP) {
          across *= CREEP / speed;
          down *= CREEP / speed;
        }
        const before = across < 0 ? at + 1 : at - 1;
        const above = down < 0 ? at + width : at - width;
        const a = time[before] < Infinity ? Math.abs(across) : 0;
        const b = open[above] ? Math.abs(down) : 0;
        if (a + b > 0) time[at] = (step + (a && a * time[before]) + (b && b * time[above])) / (a + b);
        else {
          // In a dead corner the water may come from nowhere open. That cell is no part of the flow: `spread` fills it from its neighbours.
          open[at] = 0;
          time[at] = Infinity;
        }
      }
    }
  }
  return time;
}

const openSide = (distances: Float32Array, side: 1 | -1) => {
  const open = new Uint8Array(distances.length);
  for (let at = 0; at < open.length; at++) open[at] = distances[at] * side > 0 ? 1 : 0;
  return open;
};

export interface Flow {
  /** Which thread, 0 at the top wall to 1 at the bottom one inside; outside, how far the thread here has been pushed from its own height. */
  thread: Float32Array;
  /** Travel time in units an undisturbed drop covers. Inside it runs from the left edge; outside, how much later than undisturbed. */
  time: Float32Array;
}

/** The current inside the mark. */
export function channelFlow(distances: Float32Array): Flow {
  const { width, height } = CHANNEL;
  const thread = settle(CHANNEL, distances, -1, wall);
  spread(CHANNEL, thread, openSide(distances, -1), 3);
  // The first block is 90 units tall, so the water in it covers one unit of length in one of time. It comes in through the left edge.
  const open = openSide(distances, -1);
  const time = travel(CHANNEL, thread, 90, 0, open, (x) => (x < 0 ? 0 : Infinity));
  const middle = (height >> 1) * width;
  const lead = time.slice(middle, middle + width);
  // The slanted end runs on past where the middle of the stream leaves the mark.
  for (let col = width >> 1; col < width; col++) if (!open[middle + col]) lead[col] = 2 * lead[col - 1] - lead[col - 2];
  for (let at = 0; at < time.length; at++) {
    if (open[at]) time[at] = lead[at % width] + catchUp(time[at] - lead[at % width]);
  }
  spread(CHANNEL, time, open, 3);
  return { thread, time };
}

/** The river around the mark. */
export function riverFlow(distances: Float32Array, channel: Flow): Flow {
  const { x: left, width, step } = RIVER;
  const near = resample(CHANNEL, distances, RIVER, OPEN_WATER);
  const pushed = (share: number, y: number) => MARK_BOX.height / 2 + (share - 0.5) * TAKEN - y;
  const thread = settle(RIVER, near, 1, (x, y) => pushed(wall(x, y), y));
  // The threads that go into the mark run on through it, so water smeared along the current never starts from nothing behind it.
  const through = resample(CHANNEL, channel.thread, RIVER, 0);
  for (let at = 0; at < thread.length; at++) {
    if (near[at] <= 0) thread[at] = pushed(through[at], RIVER.y + (Math.floor(at / width) + 0.5) * step);
  }
  const open = openSide(near, 1);
  // Water comes out of the mark at its slanted end and nowhere else.
  const time = travel(RIVER, thread, 1, 1, open, (x) => (x > 400 ? x - left : Infinity));
  // The threads that go in at the left edge are as late just inside it as they were on their way in.
  for (let at = 1; at < time.length; at++) {
    const inward = left + ((at % width) + 0.5) * step;
    if (near[at] > 0 || inward > 60) continue;
    time[at] = time[at - 1] + step;
    open[at] = 1;
  }
  spread(RIVER, time, open, 2);
  for (let at = 0; at < time.length; at++) time[at] = open[at] ? catchUp(time[at] - ((at % width) + 0.5) * step) : 0;
  // Downstream the water stays as late as it is where the grid ends: the picture runs on past it on a wide screen.
  for (let at = width - 1; at < time.length; at += width) time[at] = time[at - 1];
  return { thread, time };
}
