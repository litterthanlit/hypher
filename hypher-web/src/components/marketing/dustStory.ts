// The hero's picture as numbers: every grain of dust, and what the dust does when. Pure, so it can be tested. HeroDust.tsx draws it.
//
// The mark is only ever dust. The first block gathers out of it, messages leave across the bridge, and the second block gathers from what
// arrives. Fixes go back the same way. Then the bridge gathers too, and the mark is whole for a moment, while you decide.

/** The mark's parts in the units of its own box (446 by 94, hypherMarkPath.ts). The corners are square: dust has no corners. */
export const PARTS = {
  first: [[0, 4], [137, 4], [137, 94], [0, 94]],
  bridge: [[137, 25.6], [278.2, 25.6], [278.2, 73.4], [137, 73.4]],
  second: [[278.2, 0], [415, 0], [445.3, 90.6], [310, 90.6], [278.2, 73.4]],
} as const;
type Shape = readonly (readonly [number, number])[];

export type Step = "build" | "check" | "fix" | "decide";
export const STEPS: readonly Step[] = ["build", "check", "fix", "decide"];

/** Seconds. The first turn starts while the first block is still gathering. */
export const TURN = 13;
export const START = 1.6;
/** Where the still picture is taken: the second block nearly there, messages on their way. */
export const STILL = START + 2.9;
/** When each side starts to send, how long a message takes to cross, and over how long the messages leave, in seconds into a turn. */
export const SEND = { out: 0.2, back: 5.2, cross: 2.1, spread: 1.7 } as const;

const ramp = (from: number, to: number, t: number) => {
  const n = Math.min(1, Math.max(0, (t - from) / (to - from)));
  return n * n * (3 - 2 * n);
};

export type Scene = {
  /** 0 is loose dust, 1 is gathered. */
  first: number;
  second: number;
  bridge: number;
  /** Seconds into the turn; negative before the first. */
  turn: number;
  /** How lit each label is. */
  steps: Record<Step, number>;
};

/** The whole story, at `t` seconds. The end of a turn is the start of the next, so it never jumps. */
export function sceneAt(t: number): Scene {
  const turn = t < START ? t - START : (t - START) % TURN;
  const later = t >= START + TURN;
  const loose = 0.12;
  const gathering = ramp(0, 3, t);
  const first = turn < 5 ? 1 - 0.45 * ramp(1.2, 4, turn) : 0.55 + 0.45 * ramp(6.2, 8.4, turn);
  const second = loose + (1 - loose) * (ramp(1.5, 4.4, turn) - 0.35 * ramp(6, 8, turn) + 0.35 * ramp(8.8, 10, turn) - ramp(11.4, TURN, turn));
  const labels = ramp(1.2, 2.2, t);
  const rest = 0.5;
  const lit = (up: number, down: number) => ramp(up, up + 0.6, turn) - ramp(down, down + 0.6, turn);
  const build = later || turn > 6 ? 1 - ramp(2.2, 2.8, turn) + ramp(TURN - 0.7, TURN, turn) : 1 - ramp(2.2, 2.8, turn);
  return {
    first: first * gathering,
    second: second * ramp(0.4, 2, t),
    bridge: ramp(8.8, 10.2, turn) - ramp(11.2, 12.8, turn),
    turn,
    steps: {
      // "The first fixes" takes the place of "One builds" while it is lit.
      build: labels * (rest + (1 - rest) * build) * (1 - ramp(5.2, 5.6, turn) + ramp(9.4, 9.8, turn)),
      fix: labels * (ramp(5.6, 6, turn) - ramp(9, 9.4, turn)),
      check: labels * (rest + (1 - rest) * lit(2.4, 5.2)),
      decide: labels * (rest + (1 - rest) * lit(9.4, 11.4)),
    },
  };
}

/** What a grain is: part of one of the mark's three parts, a messenger between the blocks, or loose in the room. */
export const KIND = { first: 0, bridge: 1, second: 2, message: 3, loose: 4 } as const;
/** Numbers to a grain: kind, home x and y, other home x and y, lane, when it leaves (0 to 1), and three of its own. */
export const STRIDE = 10;

/** Messages in each direction. A message is a small cloud with a tail. */
export const MESSAGES = 7;

function random(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let n = Math.imul(a ^ (a >>> 15), 1 | a);
    n = (n + Math.imul(n ^ (n >>> 7), 61 | n)) ^ n;
    return ((n ^ (n >>> 14)) >>> 0) / 4294967296;
  };
}

export function inside(shape: Shape, x: number, y: number): boolean {
  let within = false;
  for (let i = 0, j = shape.length - 1; i < shape.length; j = i++) {
    const [[x0, y0], [x1, y1]] = [shape[i], shape[j]];
    if (y0 > y !== y1 > y && x < ((x1 - x0) * (y - y0)) / (y1 - y0) + x0) within = !within;
  }
  return within;
}

/** Every grain, the same on every load. */
export function grains(count: number): Float32Array {
  const next = random(7);
  const out = new Float32Array(count * STRIDE);
  const place = (shape: Shape, from = -Infinity, to = Infinity): [number, number] => {
    for (;;) {
      const [x, y] = [next() * 446, next() * 94];
      if (x > from && x < to && inside(shape, x, y)) return [x, y];
    }
  };
  for (let i = 0; i < count; i++) {
    const share = i / count;
    let grain: number[];
    if (share < 0.29) grain = [KIND.first, ...place(PARTS.first), 0, 0, 0, 0];
    else if (share < 0.6) grain = [KIND.second, ...place(PARTS.second), 0, 0, 0, 0];
    else if (share < 0.75) grain = [KIND.bridge, ...place(PARTS.bridge), 0, 0, 0, 0];
    else if (share < 0.94) {
      const message = Math.floor(next() * MESSAGES);
      const lane = 34 + ((message * 0.618034) % 1) * 32 + (next() + next() + next() - 1.5) * 9;
      const leaves = Math.min(1, (message / MESSAGES) * 0.8 + -Math.log(1 - next() * 0.95) * 0.055);
      grain = [KIND.message, ...place(PARTS.first, 0, 126), ...place(PARTS.second, 290), lane, leaves];
    } else grain = [KIND.loose, next() * 640 - 97, next() * 300 - 100, 0, 0, 0, 0];
    out.set([...grain, next(), next(), next()], i * STRIDE);
  }
  return out;
}

export const VERTEX = `
precision highp float;
attribute vec4 aHome;   // kind, x, y, other x
attribute vec3 aGo;     // other y, lane, when it leaves
attribute vec3 aOwn;    // its own three numbers
uniform vec4 uBox;      // the mark's corner and scale in the canvas, in pixels: x, y, pixels to a unit, device pixel ratio
uniform vec2 uSize;
uniform vec4 uScene;    // first, bridge, second, seconds into the turn
uniform float uTime;
varying float vLight;

const float OUT = ${SEND.out.toFixed(2)};
const float BACK = ${SEND.back.toFixed(2)};
const float CROSS = ${SEND.cross.toFixed(2)};
const float SPREAD = ${SEND.spread.toFixed(2)};

// Slow air: a flow with no source in it, so dust curls and never bunches.
vec2 air(vec2 p, float t) {
  vec2 q = p * 0.021;
  return vec2(
    sin(q.y * 2.1 + t * 0.31) + 0.6 * sin(q.y * 4.3 - q.x * 1.7 + t * 0.23) + 0.35 * cos(q.x * 5.1 + q.y * 6.3 - t * 0.4),
    cos(q.x * 1.7 - t * 0.27) + 0.6 * sin(q.x * 3.9 + q.y * 1.3 + t * 0.19) + 0.35 * sin(q.x * 6.7 - q.y * 4.1 + t * 0.37));
}

float ease(float n) { n = clamp(n, 0.0, 1.0); return n * n * (3.0 - 2.0 * n); }

void main() {
  float kind = aHome.x;
  vec2 home = aHome.yz;
  float held = 1.0;
  float light = 1.0;
  vec2 at = home;

  if (kind > 3.5) {
    at += air(home * 0.6, uTime * 0.5) * 16.0;
    held = 0.0;
    light = 0.5 * smoothstep(0.0, 3.0, uTime);
  } else if (kind > 2.5) {
    float out_ = (uScene.w - OUT - aGo.z * SPREAD) / CROSS;
    float back = (uScene.w - BACK - aGo.z * SPREAD) / CROSS;
    float gone = ease(out_) - ease(back);
    vec2 other = vec2(aHome.w, aGo.x);
    float x = mix(home.x, other.x, gone);
    float y = x < 207.0 ? mix(home.y, aGo.y, smoothstep(home.x, 140.0, x)) : mix(aGo.y, other.y, smoothstep(276.0, other.x, x));
    at = vec2(x, y);
    float flying = smoothstep(0.02, 0.2, gone) * (1.0 - smoothstep(0.8, 0.98, gone));
    at += air(at + aOwn.xy * 30.0, uTime * 1.6) * (1.2 + 1.6 * flying);
    held = mix(uScene.x, uScene.z, gone);
    held = max(held, flying);
    light = 0.7 + 0.25 * flying;
  } else {
    held = kind < 0.5 ? uScene.x : kind < 1.5 ? uScene.y : uScene.z;
  }

  // Each grain gathers in its own time.
  float own = ease((held - aOwn.x * 0.45) / 0.55);
  float away = 1.0 - own;
  if (kind < 3.5) {
    vec2 drift = air(home + aOwn.xy * 14.0, uTime) * mix(1.5, 24.0, away * away);
    // No hard edge: most grains sit close to their place, and a few stray.
    float stray = pow(aOwn.z, 5.0) * 15.0 + 1.6;
    float around = aOwn.x * 6.2832 * 7.0;
    drift += vec2(cos(around), sin(around)) * stray;
    drift += (aOwn.yz - 0.5) * vec2(56.0, 44.0) * away * away;
    at += drift;
    light *= mix(kind > 0.5 && kind < 1.5 ? 0.0 : 0.16, 1.0, own);
    // Smoke, not sand: some of it is always thinner.
    vec2 cloud = air(at * 1.3 + 40.0, uTime * 0.7);
    float smoke = clamp(0.8 + 0.3 * cloud.x * cloud.y + 0.16 * cloud.y, 0.3, 1.45);
    // It evens out as the mark comes whole, so the mark can be read.
    light *= mix(smoke, 0.95, 0.7 * uScene.y);
  }

  // Most are a fine point. Some are a little out of focus, and a few so far out that they are the bloom around the rest.
  float soft = step(0.8, aOwn.y);
  float bloom = step(0.95, aOwn.y);
  float size = mix(mix(1.2 + 0.9 * aOwn.z, 3.5 + 4.0 * aOwn.z, soft), 26.0 + 40.0 * aOwn.z, bloom);
  float twinkle = 0.8 + 0.2 * sin(uTime * (0.6 + aOwn.x) + aOwn.z * 40.0);
  vLight = 0.8 * max(0.0, light) * twinkle * mix(mix(0.2 + 0.7 * pow(aOwn.x, 4.0), 0.1, soft), 0.03, bloom);

  vec2 px = uBox.xy + at * uBox.z;
  gl_Position = vec4(px / uSize * vec2(2.0, -2.0) + vec2(-1.0, 1.0), 0.0, 1.0);
  gl_PointSize = size * uBox.w * clamp(uBox.z / uBox.w / 1.6, 0.8, 1.35);
}
`;

export const FRAGMENT = `
precision mediump float;
varying float vLight;
void main() {
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float d = dot(p, p);
  if (d > 1.0) discard;
  float glow = exp(-d * 2.6) * (1.0 - d);
  gl_FragColor = vec4(vec3(0.95, 0.95, 0.94) * glow * vLight, 1.0);
}
`;
