// The hero's picture: the mark on an old screen, in blocks of light. Pure, so its story can be tested. HeroScreen.tsx draws it.
//
// A beam writes the first block, row by row, and leaves a few cells wrong. The work crosses the bridge in packets and is written again on the
// other side. The second agent reads it through and finds the wrong cells, they go back, and the first puts them right. Then every cell opens
// until they touch, and the mark is whole while you decide.

/** Seconds into a turn: when each thing starts, and when it is done. */
export const STORY = {
  write: [0.3, 2.3],
  send: [2.1, 4.9],
  copy: [3.2, 5.0],
  read: [5.1, 6.3],
  back: [6.3, 8.5],
  fix: [7.4, 8.6],
  open: [8.7, 9.9],
  whole: [9.6, 10.3],
  fade: [13.0, 14.0],
} as const satisfies Record<string, readonly [number, number]>;
export const TURN = 14;
/** The moment a visitor who wants no motion sees: the finished mark. */
export const STILL = 12;

export type Step = "build" | "check" | "fix" | "decide";
export const STEPS: readonly Step[] = ["build", "check", "fix", "decide"];
const LABELS: Record<Step, readonly [number, number]> = { build: [0.5, 3], check: [3.5, 6], fix: [6.5, 8.7], decide: [9.2, 13] };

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

export function sceneAt(seconds: number): Scene {
  const t = seconds % TURN;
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
// Phosphor: bright when it is struck, then a slow fade.
float struck(float at, float speed) { float s = uT - at; return step(0.0, s) * exp(-max(s, 0.0) * speed); }

// The cells the first agent gets wrong.
float wrong(vec2 c) {
  vec2 a = abs(c - vec2(3.0, 2.0)), b = abs(c - vec2(9.0, 5.0)), d = abs(c - vec2(5.0, 6.0));
  return max(max(step(a.x + a.y, 0.5), step(abs(c.x - 4.0) + a.y, 0.5)), max(max(step(b.x + b.y, 0.5), step(b.x + abs(c.y - 6.0), 0.5)), step(d.x + d.y, 0.5)));
}

// What crosses the bridge: runs of cells, a step at a time. n is the place in the run, counted from its head.
float packet(float n, float row, float count, float seed) {
  float on = step(0.0, n) * step(n, count);
  float run = floor((n + row * 2.0) / 3.0);
  return on * step(0.46, hash(vec2(run, row + seed)));
}

const float REST = 0.3;

float first(vec2 c) {
  float n = (c.y * AN.x + c.x) / (AN.x * AN.y);
  float at = mix(WRITE.x, WRITE.y, n);
  float bad = wrong(c);
  float written = step(at, uT);
  float v = 0.035 + written * mix(REST, 0.02, bad) + 0.62 * struck(at, 3.2) * (1.0 - bad);
  // Working: a shimmer, never in step.
  v += written * (1.0 - bad) * 0.07 * sin(uT * 1.7 + hash(c) * 6.283);
  // Put right, one after the other.
  float mend = mix(FIX.x, FIX.y, c.x / AN.x);
  v += bad * (step(mend, uT) * REST + 0.7 * struck(mend, 1.7));
  return v;
}

float second(vec2 c) {
  float n = (c.y * CN.x + c.x) / (CN.x * CN.y);
  float at = mix(COPY.x, COPY.y, n);
  float bad = wrong(c);
  float written = step(at, uT);
  float v = 0.035 + written * mix(REST, 0.02, bad) + 0.62 * struck(at, 3.2) * (1.0 - bad);
  v += written * (1.0 - bad) * 0.07 * sin(uT * 1.7 + hash(c + 9.0) * 6.283);
  // Reading it through, a column at a time. What is wrong stays lit until it is sent back.
  float seen = mix(READ.x, READ.y, c.x / CN.x);
  v += 0.3 * struck(seen, 5.0) * (1.0 - bad);
  v += bad * step(seen, uT) * 0.85 * (1.0 - smoothstep(BACK.x + 0.1, BACK.x + 0.9, uT));
  v += bad * smoothstep(FIX.x, FIX.y, uT) * REST;
  return v;
}

float bridge(vec2 c) {
  float v = 0.035;
  float length_ = 22.0;
  float go = floor((uT - SEND.x) / (SEND.y - SEND.x) * (BN.x + length_));
  float back = floor((uT - BACK.x) / (BACK.y - BACK.x) * (BN.x + 10.0));
  float light = 0.0;
  for (int i = 0; i < 4; i++) {
    float j = float(i), fade = exp(-j * 0.9);
    light = max(light, fade * packet(go - j - c.x, c.y, length_, 1.0));
    light = max(light, fade * packet(back - j - (BN.x - 1.0 - c.x), c.y, 9.0, 5.0));
  }
  return v + 0.72 * light;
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
  // Every cell opens in a wave, and at the end each fades in its own time.
  float open = smoothstep(0.0, 0.35, along(OPEN) * 1.35 - at.x / 446.0);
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
  float open = smoothstep(0.0, 0.35, along(OPEN) * 1.35 - p.x / 446.0) * (1.0 - along(vec2(FADE.x, FADE.x + 0.3)));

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
    spill += max(0.0, v - 0.34) * exp(-dot(away, away) / 75.0);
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
