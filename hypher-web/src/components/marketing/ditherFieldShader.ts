// GLSL for the hero dither poster. Plain GLSL ES 1.00 (WebGL1), which also
// compiles on WebGL2 contexts. Kept apart from the React component so it is
// easy to read and tune.
//
// The picture is one explosive burst of 1-bit ink around a void in the shape
// of the Hypher mark. The shader decides where the individual marks go; the
// large-scale density (how much ink, where) comes from a small texture built on
// the CPU (ditherDensity.ts) and the void from a distance texture (ditherVoid.ts).
//
// Marks come from several "layers", each on its own grid so nothing sits on a
// single lattice: three sizes of horizontal bars, chunky notched blocks, bold
// crosses, tiny dots and thin streaks. Rows are offset and vary in height; each
// row picks its own segment length; each segment holds at most one mark and
// asks the density texture whether to exist. In the dense core the dither
// inverts: "paper" layers carve small crosses, scratches and gaps out of near
// solid ink. Edges are bled (noise added to every mark's signed distance before
// thresholding) so corners go blobby like an upscaled, re-thresholded scan.
// Output stays strictly 1-bit: full ink or nothing.
//
// Every number you would want to tune is in DITHER_TUNING and DITHER_LAYERS.

import { FIELD_MAX } from "./ditherDensity";
import { VOID_RANGE } from "./ditherVoid";

// Tuned for ink on a dark page (the landing page is dark): light marks on near-black
// read heavier than dark marks on paper (irradiation), so each mark is shaved a
// little, fewer segments hold ink, the solid core is smaller and the rim thinner.
// Against the original (dark on light) values: rimWidth 26, solidAt 0.9, no shrink, no gain.
export const DITHER_TUNING = {
  bleed: 0.9, // px of noise added to mark edges (blobby corners, irregular edges)
  markShrink: 0.5, // px shaved off every bar, block, cross and dot: light ink spreads, so it needs less
  inkGain: 0.9, // share of the ink segments the density asks for that are actually drawn
  voidBite: 1.8, // px of low-frequency bite taken out of the void's edge
  rimWidth: 19, // solid ink hugging the void, px: the mark's notches read as solid like the reference
  voidSpeckP: 0.045, // share of 15 px cells inside the void that hold a stray speck
  reorgPeriod: 45, // a segment re-rolls its mark about this often, seconds (staggered)
  glitchPeriod: 14, // row jumps: how often a row may be picked, seconds
  glitchP: 0.025, // share of rows sliding at any moment
  glitchPx: 70, // how far a glitching row slides, px at 1440 wide
  streakSpeed: 110, // streaks glide back and forth by up to this, px
  solidAt: 1.02, // density at which the core goes solid
  solidSpread: 0.3, // how lumpy that boundary is
  solidLumpX: 70, // lump size along x and y, px: horizontal smears
  solidLumpY: 9,
  pointerRadius: 130,
  pointerPush: 1.3, // density removed under the pointer
} as const;

export type DitherTuning = typeof DITHER_TUNING;

export type MarkKind = "bar" | "block" | "cross" | "dot" | "streak";

export interface LayerSpec {
  kind: MarkKind;
  /** Paper layers carve holes out of the ink instead of adding ink. */
  paper?: boolean;
  /**
   * Row height, px at 1440 wide. Four values: each horizontal band (`band` px
   * tall) of the poster picks one of them, so row heights change from band to
   * band instead of sitting on one lattice. Repeat a value for a fixed pitch.
   */
  pitch: [number, number, number, number];
  /** Band height, px at 1440 wide. */
  band: number;
  /** Vertical offset of the grid. */
  offY: number;
  /** Segment length range, px at 1440 wide. */
  seg: [number, number];
  /** Density window: probability rises over `rise`, falls over `fall`. */
  rise: [number, number];
  fall?: [number, number];
  /** Peak chance that a segment holds a mark. */
  p: number;
}

// Ink layers first (coarse to fine), then paper layers. Streaks read the
// streak weight channel instead of density.
export const DITHER_LAYERS: LayerSpec[] = [
  { kind: "bar", pitch: [8, 11, 14, 18], band: 72, offY: 0, seg: [16, 90], rise: [0.07, 0.65], p: 0.75 },
  { kind: "bar", pitch: [4, 5, 6.5, 8], band: 48, offY: 20, seg: [20, 120], rise: [0.35, 0.9], p: 0.4 },
  { kind: "block", pitch: [20, 24, 28, 32], band: 96, offY: 9, seg: [26, 54], rise: [0.05, 0.45], p: 0.55 },
  { kind: "block", pitch: [9, 11, 13, 15], band: 72, offY: 4, seg: [12, 30], rise: [0.03, 0.4], p: 0.5 },
  { kind: "cross", pitch: [22, 22, 22, 22], band: 96, offY: 5, seg: [22, 44], rise: [0.03, 0.3], fall: [0.6, 0.95], p: 0.1 },
  { kind: "dot", pitch: [7, 8, 9, 10], band: 96, offY: 2, seg: [10, 30], rise: [0.02, 0.12], fall: [0.3, 0.5], p: 0.25 },
  { kind: "streak", pitch: [6.5, 6.5, 6.5, 6.5], band: 96, offY: 2.5, seg: [50, 220], rise: [0.05, 0.3], p: 0.32 },
  { kind: "bar", paper: true, pitch: [5, 7, 9, 12], band: 56, offY: 1.3, seg: [30, 140], rise: [0.5, 0.95], p: 0.4 },
  { kind: "cross", paper: true, pitch: [26, 26, 26, 26], band: 96, offY: 8, seg: [24, 44], rise: [0.55, 0.95], p: 0.07 },
  { kind: "bar", paper: true, pitch: [14, 17, 20, 24], band: 72, offY: 2, seg: [30, 90], rise: [0.6, 0.98], p: 0.14 },
  { kind: "dot", paper: true, pitch: [8, 9, 10, 12], band: 64, offY: 3, seg: [12, 26], rise: [0.5, 0.95], p: 0.2 },
];

/** Most text boxes the guard can hold (pill, up to four headline lines, lede, actions, hint). */
export const GUARD_SLOTS = 8;

const KIND_ID: Record<MarkKind, number> = { bar: 0, block: 1, cross: 2, dot: 3, streak: 4 };

/** Every uniform the fragment shader declares. `uGuard` is an array and is looked up as `uGuard[i]`. */
export const DITHER_UNIFORMS = [
  "uRes",
  "uSize",
  "uScale",
  "uTime",
  "uSeed",
  "uInk",
  "uField",
  "uFieldSize",
  "uVoid",
  "uVoidOrigin",
  "uVoidSize",
  "uPointer",
  "uPointerAmt",
] as const;

const num = (n: number): string => (Number.isInteger(n) ? `${n}.0` : String(n));

function defines(t: DitherTuning): string {
  const rows: [string, number][] = [
    ["BLEED", t.bleed],
    ["MARK_SHRINK", t.markShrink],
    ["INK_GAIN", t.inkGain],
    ["VOID_BITE", t.voidBite],
    ["VOID_SPECK_P", t.voidSpeckP],
    ["RIM_W", t.rimWidth],
    ["VOID_RANGE", VOID_RANGE],
    ["FIELD_MAX", FIELD_MAX],
    ["REORG_PERIOD", t.reorgPeriod],
    ["GLITCH_PERIOD", t.glitchPeriod],
    ["GLITCH_P", t.glitchP],
    ["GLITCH_PX", t.glitchPx],
    ["STREAK_SPEED", t.streakSpeed],
    ["SOLID_AT", t.solidAt],
    ["SOLID_SPREAD", t.solidSpread],
    ["SOLID_LUMP_X", t.solidLumpX],
    ["SOLID_LUMP_Y", t.solidLumpY],
    ["POINTER_R", t.pointerRadius],
    ["POINTER_PUSH", t.pointerPush],
  ];
  return [...rows.map(([k, v]) => `#define ${k} ${num(v)}`), `#define GUARD_SLOTS ${GUARD_SLOTS}`].join("\n");
}

function layerCall(l: LayerSpec, index: number): string {
  const fall = l.fall ?? [9, 10];
  const args = [
    `vec4(${l.pitch.map(num).join(", ")})`,
    num(l.band),
    num(l.offY),
    num(l.seg[0]),
    num(l.seg[1]),
    num(KIND_ID[l.kind]),
    num(+(index * 17.3 + 1.7).toFixed(1)),
    num(l.rise[0]),
    num(l.rise[1]),
    num(fall[0]),
    num(fall[1]),
    num(l.p),
    num(l.paper ? 1 : 0),
  ];
  return `markLayer(p, bleed, Dp, Gp, ${args.join(", ")})`;
}

export const DITHER_VERTEX_SHADER = /* glsl */ `
attribute vec2 aPos;
void main() {
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

export function buildDitherFragmentShader(
  tuning: DitherTuning = DITHER_TUNING,
  layers: LayerSpec[] = DITHER_LAYERS,
): string {
  const inkLines: string[] = [];
  const paperLines: string[] = [];
  layers.forEach((l, i) => {
    (l.paper ? paperLines : inkLines).push(`    ${l.paper ? "paper" : "ink"} = max(${l.paper ? "paper" : "ink"}, ${layerCall(l, i)});`);
  });

  return /* glsl */ `
precision highp float;

${defines(tuning)}

uniform vec2 uRes;          // drawing buffer size, device px
uniform vec2 uSize;         // canvas size, CSS px
uniform float uScale;       // mark scale, 1 at 1440 px wide
uniform float uTime;        // seconds
uniform float uSeed;
uniform vec4 uInk;          // premultiplied rgba
uniform sampler2D uField;   // R: ink density / FIELD_MAX, G: streak weight
uniform vec2 uFieldSize;    // CSS px the field texture covers
uniform sampler2D uVoid;    // signed distance to the Hypher mark, 0.5 = edge
uniform vec2 uVoidOrigin;   // CSS px rectangle the void texture covers
uniform vec2 uVoidSize;
uniform vec4 uGuard[GUARD_SLOTS]; // text boxes: x0, y0, x1, y1 (CSS px, already grown)
uniform vec2 uPointer;      // canvas-local CSS px
uniform float uPointerAmt;  // 0..1, eased in JS


float hash21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float hash31(vec3 p3) {
  p3 = fract(p3 * 0.1031);
  p3 += dot(p3, p3.zyx + 31.32);
  return fract((p3.x + p3.y) * p3.z);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

float sdBox(vec2 p, vec2 b) {
  vec2 q = abs(p) - b;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0);
}

float sdRoundBox(vec2 p, vec2 b, float r) {
  r = min(r, min(b.x, b.y));
  return sdBox(p, b - r) - r;
}

// Two crossing bars: an x, or a plus when plus > 0.5. arm is the bars' half length.
float sdCross(vec2 q, float arm, float w, float r, float plus) {
  vec2 a = plus > 0.5 ? q : vec2(q.x + q.y, q.y - q.x) * 0.70710678;
  return min(sdRoundBox(a, vec2(arm, w), r), sdRoundBox(vec2(a.y, a.x), vec2(arm, w), r));
}

// Signed distance to the Hypher mark: negative inside.
float voidSd(vec2 p) {
  vec2 uv = clamp((p - uVoidOrigin) / uVoidSize, 0.0, 1.0);
  float sd = (texture2D(uVoid, uv).r - 0.5) * 2.0 * VOID_RANGE;
  vec2 outside = max(abs(p - (uVoidOrigin + uVoidSize * 0.5)) - uVoidSize * 0.5, 0.0);
  return sd + length(outside);
}

bool guardHit(vec2 a, vec2 b) {
  bool hit = false;
  for (int i = 0; i < GUARD_SLOTS; i++) {
    vec4 g = uGuard[i];
    if (a.x < g.z && b.x > g.x && a.y < g.w && b.y > g.y) hit = true;
  }
  return hit;
}

float pointerDent(vec2 c) {
  float f = 1.0 - smoothstep(0.0, 1.0, distance(c, uPointer) / POINTER_R);
  return f * f * uPointerAmt * POINTER_PUSH;
}

// One layer of marks on its own grid. Returns 1.0 where this layer has ink (or
// paper, for paper layers) at p. kind: 0 bar, 1 block, 2 cross, 3 dot, 4 streak.
float markLayer(vec2 p, float bleed, float Dp, float Gp,
                vec4 pitches, float bandH, float offY, float segLo, float segHi, float kind, float seed,
                float r0, float r1, float f0, float f1, float pk, float paperLayer) {
  float wp = kind > 3.5 ? Gp : Dp;
  if (wp + 0.3 < r0 || wp - 0.3 > f1) return 0.0; // nothing here can appear

  float S = uScale;
  float oy = offY * S;
  float yb = p.y + oy;
  float bandSize = bandH * S;
  float band = floor(yb / bandSize);
  float hb = hash21(vec2(band, seed + 91.0));
  float pitch = hb < 0.25 ? pitches.x : (hb < 0.5 ? pitches.y : (hb < 0.75 ? pitches.z : pitches.w));
  float P = max(pitch * S, 2.5);
  float yIn = yb - band * bandSize;
  float rowF = yIn / P;
  float rowIdx = floor(rowF);
  float ly = (rowF - rowIdx) * P;
  float row = band * 64.0 + rowIdx;
  float cellTop = band * bandSize + rowIdx * P - oy;

  float h0 = hash21(vec2(row, seed));
  float h1 = hash21(vec2(row + 41.0, seed + 13.1));
  float h2 = hash21(vec2(row + 83.0, seed + 29.7));
  float rh = hash21(vec2(row + 7.0, seed + 3.3));

  float segLen = max(floor(mix(segLo, segHi, h0 * h0) * S + 0.5), 6.0);
  float xoff = floor(h1 * segLen * 4.0); // breaks the lattice from row to row

  // Sideways motion: some streak rows glide, some other rows jump now and then.
  float slide = 0.0;
  if (kind > 3.5) {
    slide = step(0.45, h2) * STREAK_SPEED * S * sin(uTime * (0.08 + 0.12 * fract(h2 * 37.7)) + h2 * 40.0);
  } else if (paperLayer < 0.5) {
    float gph = floor(uTime / GLITCH_PERIOD + h1);
    float gh = hash21(vec2(row, gph + seed));
    slide = step(gh, GLITCH_P) * (hash21(vec2(gph, row) + 5.5) - 0.5) * 2.0 * GLITCH_PX * S;
  }

  float xs = p.x + xoff - slide;
  float seg = floor(xs / segLen);
  float lx = xs - seg * segLen;
  vec2 c0 = vec2(seg * segLen - xoff + slide, cellTop); // cell corner, canvas px
  vec2 sc = c0 + vec2(segLen, P) * 0.5;

  vec4 fv = texture2D(uField, sc / uFieldSize);
  float w = (kind > 3.5 ? fv.g : fv.r * FIELD_MAX) - pointerDent(sc);
  float pr = pk * smoothstep(r0, r1, w) * (1.0 - smoothstep(f0, f1, w)) * (paperLayer > 0.5 ? 1.0 : INK_GAIN);
  if (pr <= 0.002) return 0.0;

  float sph = hash21(vec2(seg, row) + seed + 19.0);
  float ep = floor(uTime / REORG_PERIOD + sph);
  vec3 sk = vec3(seg, row, ep + seed);
  if (hash31(sk) > pr) return 0.0;
  if (paperLayer < 0.5 && guardHit(c0, c0 + vec2(segLen, P))) return 0.0;

  float b = hash31(sk + vec3(11.7, 3.1, 7.3));
  float c = hash31(sk + vec3(5.3, 17.9, 2.9));
  float d = hash31(sk + vec3(23.1, 8.8, 13.3));
  vec2 q = vec2(lx, ly);
  float dense = smoothstep(0.2, 0.9, w);
  float dd = 1.0;
  float shrink = paperLayer > 0.5 ? -MARK_SHRINK : MARK_SHRINK; // ink marks shrink, paper holes grow

  if (kind < 0.5) {
    // bar: long in dense areas, short and scattered out at the edges
    float hf = paperLayer > 0.5 ? mix(0.3, 0.75, rh) : mix(0.5, 0.97, rh);
    float mh = max(P * hf, 1.5 * S);
    float lenFrac = paperLayer > 0.5 ? mix(0.25, 1.0, b) : mix(0.2, 1.0, dense * (0.65 + 0.35 * b));
    float len = clamp(segLen * lenFrac, 9.0 * S, segLen - 1.3 * S);
    float x0 = c * (segLen - len);
    float yc = P * 0.5 + (d - 0.5) * (P - mh) * 0.5;
    dd = sdRoundBox(q - vec2(x0 + len * 0.5, yc), vec2(len * 0.5, mh * 0.5), min(mh * 0.42, 3.0 * S)) + bleed + shrink;
  } else if (kind < 1.5) {
    // block: chunky, often notched at a corner
    float bw = segLen * mix(0.55, 0.95, b);
    float bh = P * mix(0.7, 0.94, d);
    vec2 cen = vec2(c * (segLen - bw) + bw * 0.5, P * 0.5);
    vec2 corner = (vec2(step(0.5, fract(b * 91.7)), step(0.5, fract(d * 57.3))) - 0.5) * vec2(bw, bh);
    float notch = sdBox(q - cen - corner, vec2(bw * 0.2, bh * 0.26));
    dd = max(sdRoundBox(q - cen, vec2(bw, bh) * 0.5, 1.6 * S), -notch) + bleed + shrink;
  } else if (kind < 2.5) {
    // cross: bold, blobby x (a plus now and then, and in paper)
    float sz = min(mix(14.0, 24.0, b) * S, P - 1.0);
    vec2 cen = vec2(segLen * 0.5 + (c - 0.5) * max(segLen - sz, 0.0) * 0.7, P * 0.5);
    float plus = paperLayer > 0.5 ? step(0.5, d) : step(0.88, d);
    dd = sdCross(q - cen, sz * (plus > 0.5 ? 0.5 : 0.62), sz * 0.19, sz * 0.12, plus) + bleed + shrink;
  } else if (kind < 3.5) {
    // dot
    float rad = mix(1.0, 2.9, b * b) * S;
    vec2 cen = vec2(rad + 0.5 + c * max(segLen - 2.0 * rad - 1.0, 0.0), P * 0.5 + (d - 0.5) * max(P - 2.0 * rad, 0.0) * 0.6);
    dd = length(q - cen) - rad + bleed * 0.6 + shrink * 0.5;
  } else {
    // streak: 1 to 3 px tall, sometimes broken into beads
    float th = (1.0 + floor(d * 2.99)) * mix(1.0, S, 0.5);
    float len = segLen * mix(0.4, 1.0, b);
    float x0 = c * (segLen - len);
    float yc = 1.0 + th * 0.5 + fract(b * 13.7) * max(P - th - 2.0, 0.0);
    float broken = step(0.55, fract(d * 57.1));
    float chunk = floor((lx - x0) / (7.0 * S));
    if (broken * step(hash21(vec2(chunk, seg + row * 7.0)), 0.28) > 0.5) return 0.0;
    dd = sdRoundBox(q - vec2(x0 + len * 0.5, yc), vec2(len * 0.5, th * 0.5), th * 0.5) + bleed * 0.4;
  }
  return dd < 0.0 ? 1.0 : 0.0;
}

void main() {
  float scale = uRes.x / uSize.x;
  vec2 p = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y) / scale; // CSS px, y down

  // Hard guard: no ink on or near the copy, ever.
  for (int i = 0; i < GUARD_SLOTS; i++) {
    vec4 g = uGuard[i];
    if (p.x > g.x && p.x < g.z && p.y > g.y && p.y < g.w) {
      gl_FragColor = vec4(0.0);
      return;
    }
  }

  vec2 pq = floor(p / 2.0) * 2.0 + 1.0; // noise on a coarse grid: stair-stepped edges, like an upscaled low-res scan
  float bleed = (vnoise(pq * 0.3 + uSeed * 3.1) - 0.5) * 2.0 * BLEED * mix(1.0, uScale, 0.6);
  // The void: crisp, slightly bitten and fuzzy.
  float sv = voidSd(pq) + (vnoise(pq * 0.16 + 9.0) - 0.5) * 2.0 * VOID_BITE + bleed;

  vec4 fp = texture2D(uField, p / uFieldSize);
  float Dp = fp.r * FIELD_MAX;
  float Gp = fp.g;

  float ink = 0.0;
  if (sv > 0.0) {
    float paper = 0.0;
${inkLines.join("\n")}
${paperLines.join("\n")}
    // The core: a lumpy, horizontally smeared mass of solid ink wherever density is high.
    float lump = vnoise(vec2(p.x / SOLID_LUMP_X, p.y / SOLID_LUMP_Y) + uSeed);
    ink = max(ink, step(SOLID_AT + (lump - 0.5) * SOLID_SPREAD, Dp - pointerDent(p) + bleed * 0.04));
    // A rim of solid ink around the void, lumpy at its outer edge, so the mark reads clearly.
    float rimW = RIM_W * uScale * (1.0 + (vnoise(pq * 0.1 + 3.0) - 0.5) * 0.9);
    float rim = (1.0 - step(rimW, sv)) * step(0.45, Dp);
    ink = max(ink, rim);
    ink *= 1.0 - paper * (1.0 - rim);
  } else if (sv < -4.0) {
    // a few stray specks inside the void
    vec2 cell = floor(p / 15.0);
    if (hash21(cell + uSeed) < VOID_SPECK_P) {
      vec2 at = (cell + vec2(0.2 + 0.6 * hash21(cell + 1.7), 0.2 + 0.6 * hash21(cell + 3.1))) * 15.0;
      ink = step(distance(p, at), 1.0 + hash21(cell + 9.0) * 1.6);
    }
  }

  gl_FragColor = ink * uInk;
}
`;
}
