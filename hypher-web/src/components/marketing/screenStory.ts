// The hero's picture: the mark on an old screen, in blocks of light. Pure, so its story can be tested. HeroScreen.tsx draws it.
//
// The first block comes up out of the dark, with a few cells wrong. The work flows across the bridge, and the second block comes up from what
// arrives. The second agent reads it through and finds the wrong cells, they go back, and the first puts them right. Then every cell lights and
// they close up, and the mark is whole while you decide.
//
// Neither block is ever finished on its own: cells are missing all through it, most of all at the edges, and which ones keeps changing. Only the mark at the
// end is complete.
//
// One motion throughout: every cell fades in its own time, a little before or after the ones around it. Nothing switches, and nothing steps.

/** Beats into a turn: when each thing starts, and when it is done. */
export const STORY = {
  write: [0.2, 2.4],
  send: [2.0, 5.0],
  copy: [2.9, 5.1],
  read: [5.1, 6.4],
  back: [6.4, 8.7],
  fix: [7.4, 8.8],
  open: [8.8, 10.2],
  whole: [10.0, 10.6],
  fade: [14.0, 15.0],
} as const satisfies Record<string, readonly [number, number]>;
export const TURN = 15;
/** Beats to a second: the one number to change to make the whole picture faster or slower. */
export const PACE = 1.6;
/** The moment a visitor who wants no motion sees: the finished mark. */
export const STILL = 12;

export type Step = "build" | "check" | "fix" | "decide";
export const STEPS: readonly Step[] = ["build", "check", "fix", "decide"];
const LABELS: Record<Step, readonly [number, number]> = { build: [0.5, 3], check: [3.5, 6], fix: [6.5, 8.8], decide: [9.3, 14] };

const ramp = (from: number, to: number, t: number) => {
  const n = Math.min(1, Math.max(0, (t - from) / (to - from)));
  return n * n * (3 - 2 * n);
};

export type Scene = {
  /** How far the supplied drawing has taken over from the cells. */
  whole: number;
  /** How lit each label is. One at a time. */
  steps: Record<Step, number>;
};

export function sceneAt(beat: number): Scene {
  const t = beat % TURN;
  const lit = ([up, down]: readonly [number, number]) => ramp(up, up + 0.45, t) - ramp(down, down + 0.45, t);
  return {
    whole: ramp(...STORY.whole, t) * (1 - ramp(STORY.fade[0], STORY.fade[0] + 0.5, t)),
    steps: { build: lit(LABELS.build), check: lit(LABELS.check), fix: lit(LABELS.fix), decide: lit(LABELS.decide) },
  };
}

/** The mark's own units: 446 by 94 (hypherMarkPath.ts). Each part has whole cells of its own, so every straight edge ends on one. */
export const PARTS = {
  first: { from: [0, 4.06], to: [137.02, 94], cells: [14, 9] },
  bridge: { from: [137.02, 25.608], to: [278.158, 73.389], cells: [14, 5] },
  second: { from: [278.158, 0], to: [445.3, 90.565], cells: [17, 9] },
} as const;

export const VERTEX = `attribute vec2 a; void main() { gl_Position = vec4(a, 0.0, 1.0); }`;

const f = (n: number) => n.toFixed(3);
const span = (name: string, [from, to]: readonly [number, number]) => `const vec2 ${name} = vec2(${f(from)}, ${f(to)});`;
const part = (name: string, { from, to, cells }: (typeof PARTS)[keyof typeof PARTS]) =>
  `const vec2 ${name}0 = vec2(${from.map(f)}); const vec2 ${name}1 = vec2(${to.map(f)}); const vec2 ${name}N = vec2(${cells.map(f)});`;

export const FRAGMENT = `
precision highp float;
uniform vec3 uBox; // the mark's corner in the canvas, and pixels to a unit
uniform vec2 uSize;
uniform float uT;
${Object.entries(STORY).map(([name, when]) => span(name.toUpperCase(), when)).join("\n")}
${part("A", PARTS.first)}
${part("B", PARTS.bridge)}
${part("C", PARTS.second)}

float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
float along(vec2 when) { return clamp((uT - when.x) / (when.y - when.x), 0.0, 1.0); }
// A cell coming up, and the glow that comes with it: a soft rise, then a slow fade.
float risen(float at) { return smoothstep(0.0, 0.9, uT - at); }
float glow(float at) { float s = max(uT - at, 0.0); return 4.0 * exp(-s * 1.9) * (1.0 - exp(-s * 1.9)); }
// When a cell's turn comes, as a drift across the block (0 to 1) loosened by a number of its own.
float turn_(vec2 when, float across, vec2 c) { return mix(when.x, when.y - 0.7, across * 0.55 + hash(c + 3.7) * 0.45); }

// The cells the first agent gets wrong.
float wrong(vec2 c) {
  vec2 a = abs(c - vec2(3.0, 2.0)), b = abs(c - vec2(9.0, 5.0)), d = abs(c - vec2(5.0, 6.0));
  return max(max(step(a.x + a.y, 0.5), step(abs(c.x - 4.0) + a.y, 0.5)), max(max(step(b.x + b.y, 0.5), step(b.x + abs(c.y - 6.0), 0.5)), step(d.x + d.y, 0.5)));
}

// What crosses the bridge: a soft, uneven stream. s is how far behind its front a cell is.
float stream(float s, float row, float count, float seed) {
  float body = smoothstep(0.0, 5.0, s) * smoothstep(count, count - 7.0, s);
  float a = s * 0.3 + row * 1.7 + seed, i = floor(a), k = a - i;
  float uneven = mix(hash(vec2(i, row + seed)), hash(vec2(i + 1.0, row + seed)), k * k * (3.0 - 2.0 * k));
  return body * smoothstep(0.1, 0.8, uneven);
}

const float DARK = 0.035;
const float REST = 0.42;

float shimmer(vec2 c) { return 0.11 * sin(uT * 1.8 + hash(c) * 6.283); }

float drift(vec2 p) {
  vec2 i = floor(p), k = p - i;
  k = k * k * (3.0 - 2.0 * k);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), k.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + 1.0), k.x), k.y);
}
// How much of a cell is there, in a block that is never finished. edge is how many cells in from the nearest side it is.
float loose(vec2 c, float edge, float seed) {
  float n = 0.6 * drift(c * 0.48 + seed + vec2(0.34, -0.23) * uT) + 0.4 * hash(c + seed);
  return smoothstep(0.0, 0.16, n + 0.16 * smoothstep(-0.8, 3.2, edge) - 0.56);
}

float first(vec2 c) {
  float bad = wrong(c), good = 1.0 - bad;
  float at = turn_(WRITE, (c.x + c.y) / (AN.x + AN.y), c);
  float there = loose(c, min(min(c.x, AN.x - 1.0 - c.x), min(c.y, AN.y - 1.0 - c.y)), 2.0);
  float v = there * (DARK + good * (risen(at) * (REST + shimmer(c)) + 0.55 * glow(at)));
  // Put right, each in its own time.
  float mend = turn_(FIX, 1.0 - c.x / AN.x, c);
  return v + bad * (risen(mend) * REST + 0.6 * glow(mend));
}

float second(vec2 c) {
  float bad = wrong(c), good = 1.0 - bad;
  float at = turn_(COPY, c.x / CN.x, c);
  float there = loose(c, min(min(c.x, 13.6 + 0.36 * c.y - c.x), min(c.y, CN.y - 1.0 - c.y)), 11.0);
  float v = there * (DARK + good * (risen(at) * (REST + shimmer(c + 9.0)) + 0.55 * glow(at)));
  // Reading it through: a soft light passes over it. What is wrong stays lit until it is sent back.
  float seen = mix(READ.x, READ.y - 0.5, c.x / CN.x) + 0.25 * hash(c);
  v += there * good * 0.15 * glow(seen);
  v += bad * 0.9 * smoothstep(0.0, 0.5, uT - seen) * (1.0 - smoothstep(BACK.x + 0.7, BACK.x + 1.9, uT - 0.5 * hash(c)));
  return v + bad * risen(turn_(FIX, 0.5, c)) * REST;
}

float bridge(vec2 c) {
  float long_ = 17.0, short_ = 12.0;
  float late = 2.4 * hash(c + 1.3);
  float go = (uT - SEND.x) / (SEND.y - SEND.x) * (BN.x + long_) - late;
  float back = (uT - BACK.x) / (BACK.y - BACK.x) * (BN.x + short_) - late;
  return DARK * loose(c, 0.8, 5.0) + 0.82 * max(stream(go - c.x, c.y, long_, 1.0), stream(back - (BN.x - 1.0 - c.x), c.y, short_, 5.0));
}

// A cell: its light, and how far it is to its edge.
float inSecond(vec2 p) { return step(dot(p - vec2(415.0, 0.0), vec2(0.948, -0.318)), 0.5) * step(dot(p - vec2(279.8, 75.27), vec2(-0.471, 0.882)), 0.5); }

vec2 grid(vec2 p, vec2 from, vec2 to, vec2 n, out vec2 cell, out vec2 size) {
  size = (to - from) / n;
  cell = floor((p - from) / size);
  return from + (cell + 0.5) * size;
}
float inside(vec2 cell, vec2 n) { return step(0.0, cell.x) * step(0.0, cell.y) * step(cell.x, n.x - 0.5) * step(cell.y, n.y - 0.5); }

float lightOf(float value, vec2 at) {
  // The mark forms as it goes: each cell lights in its own time, and at the end each fades in its own time.
  float open = smoothstep(0.0, 0.5, along(vec2(OPEN.x, OPEN.y - 0.4)) * 1.5 - (0.7 * hash(at + 5.0) + 0.3 * at.x / 446.0));
  float out_ = smoothstep(0.0, 0.5, along(FADE) * 1.5 - hash(at));
  return mix(value, 0.93, open) * (1.0 - out_);
}

float cells(vec2 p, vec2 where_, out vec2 middle, out vec2 size) {
  vec2 c;
  middle = grid(where_, A0, A1, AN, c, size);
  if (inside(c, AN) > 0.5) return lightOf(first(c), middle);
  middle = grid(where_, B0, B1, BN, c, size);
  if (inside(c, BN) > 0.5) return lightOf(bridge(c), middle);
  middle = grid(where_, C0, C1, CN, c, size);
  if (inside(c, CN) * inSecond(middle) > 0.5) return lightOf(second(c), middle);
  return 0.0;
}

void main() {
  vec2 px = vec2(gl_FragCoord.x, uSize.y - gl_FragCoord.y);
  vec2 p = (px - uBox.xy) / uBox.z;
  float unit = 1.0 / uBox.z;
  // The gaps close once the cells are lit, and are the first thing to come back.
  float open = smoothstep(0.0, 1.0, along(vec2(OPEN.y - 0.6, OPEN.y))) * (1.0 - smoothstep(0.0, 1.0, along(vec2(FADE.x, FADE.x + 0.35))));

  vec2 middle, size;
  float value = cells(p, p, middle, size);
  vec2 q = abs(p - middle) - size * 0.5 + mix(max(0.85, 0.5 * unit), 0.0, open) + 1.1;
  float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - 1.1;
  float shape = max(smoothstep(0.6 * unit, -0.6 * unit, d), step(0.999, open));
  // The lines of the screen: three to a cell.
  float line = 0.5 + 0.5 * cos((p.y - middle.y) / size.y * 3.0 * 6.2832);
  float light = value * shape * mix(mix(0.66, 1.0, line), 1.0, open * open);

  // Glow: what the bright cells around it spill.
  float spill = 0.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 m, s;
    float v = cells(p, p + vec2(float(x), float(y)) * 9.7, m, s);
    vec2 away = p - m;
    spill += max(0.0, v - 0.46) * exp(-dot(away, away) / 75.0);
  }
  light += spill * 0.17 * (1.0 - 0.85 * open);

  // The steps on the slanted sides draw in as the supplied drawing takes over, and under it, done, there is nothing: no cell shows at its edge.
  float taken = smoothstep(0.0, 1.0, along(WHOLE)) * (1.0 - along(vec2(FADE.x, FADE.x + 0.5)));
  float slants = smoothstep(0.7 * unit, -0.7 * unit, max(dot(p - vec2(415.0, 0.0), vec2(0.942, -0.335)), dot(p - vec2(279.8, 75.27), vec2(-0.471, 0.882))));
  light *= mix(1.0, slants, taken * step(C0.x, p.x)) * (1.0 - step(0.999, taken));

  light += (hash(px) - 0.5) * 0.004;
  gl_FragColor = vec4(vec3(${f(5 / 255)}) + max(light, 0.0) * vec3(0.98, 0.98, 0.97) * ${f(1 - 5 / 255)}, 1.0);
}
`;
