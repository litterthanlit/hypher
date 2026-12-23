// GLSL for the hero's long-exposure water: a WebGL port of the "Long Exposure"
// generator from the owner's brand playground (src/tools/longExposure.ts). Plain
// GLSL ES 1.00 (WebGL1), which also compiles on WebGL2 contexts.
//
// Three passes, like the tool, with the same maths:
//   A  field      A domain-warped, anisotropic, perspective-scaled wave field,
//                 coloured through the deep -> light ramp with foam on the crests
//                 and a foreground breaker, all of it draped around the mark by the
//                 river of heroFlow.ts. Packs tone into R and the flow
//                 direction (cos, sin) into G and B. Noise is the expensive part
//                 and both fields are smooth, so like the tool this runs on a
//                 coarse grid (half the working size) and is upsampled bilinearly.
//   B  smear      Line integral convolution along the flow: 12 steps each way,
//                 triangular weights, edge clamping, a shutter that lengthens
//                 toward the bottom of the frame, a little crisp detail kept near
//                 the top, then contrast around mid-grey. The per-pixel hairline
//                 grain (the tool's `hair`) is multiplied into every texel it
//                 reads, before the smear, so the convolution turns it into silk.
//   C  composite  The Hypher mark, drawn by the same current (heroFlow.ts), and finer
//                 threads of it over the water. Bilinear upscale to canvas resolution,
//                 darker water behind the copy so it stays legible, and a film-grain
//                 finish: fine monochrome grain, soft-light blended and weighted by
//                 luminance (none in deep blacks, strongest in the midtones, soft in
//                 the highlights). It re-seeds every drawn frame, and is static when
//                 the renderer is handed frame 0 (the still, and reduced motion).
//
// B runs at a reduced working resolution (the smear hides the upscale), A at half
// of that; C runs at canvas resolution. Every number you would want to tune is in
// LONG_EXPOSURE_TUNING. The owner's brand-playground settings are noted beside
// the values they set.
//
// Simplex noise: Ian McEwan / Stefan Gustavson, "webgl-noise" (MIT licence).

import { CHANNEL, CODE, RIVER } from "./heroFlow";
import { MARK_BOX, OPENING, OUTLINE, PASSES, ROOM } from "./heroMark";
import { REFERENCE_ASPECT, type BiasConfig } from "./longExposureLayout";

export interface LongExposureTuning {
  // The look: the owner's exact settings from the brand playground.
  /** Deep -> light ramp, then foam as the last colour. Greyscale: only luminance is used. */
  readonly palette: readonly string[];
  /** Motion direction, degrees. */
  readonly angle: number;
  /** Shutter: how long the streaks are, 0..1. */
  readonly streak: number;
  /** How much the shutter shortens toward the horizon, 0..1. */
  readonly depth: number;
  readonly swirl: number;
  /** Wave scale. */
  readonly scale: number;
  readonly foam: number;
  /** Share of crisp detail kept near the top, 0..1. */
  readonly detail: number;
  /** Contrast around mid-grey. */
  readonly contrast: number;

  // Film grain. This replaces the brand tool's sparse dark "speckle" finish: on the moving
  // water those black single pixels sat on top of the bright foam and read as dirt on the glass.
  /**
   * Grain strength, 0..1. A soft-light blend moves a tone by `amount x noise x tone x (1 - tone)`, so in
   * the midtones (tone 0.5) one standard deviation of the noise is about amount x 0.1 of full scale:
   * 0.25 gives roughly +-2% (5 levels of 255) in the midtones, and the strongest grains about +-6%.
   */
  readonly grainAmount: number;
  /** Share of 2 px-correlated noise in the mix, 0..1. 0 is pure per-pixel noise; a little clumping reads as film and buzzes less when it re-seeds every frame. */
  readonly grainClump: number;
  /** Luminance (0..1) where grain starts and where it is fully on. Below the first there is none, so the dark water behind the copy stays clean. */
  readonly grainFadeIn: readonly [number, number];

  // Scene.
  /** Moves the noise to a different patch of noise space: a different composition. */
  readonly seed: number;
  /** Where the big foreground breaker sits, as a share of the frame width. */
  readonly breakerX: number;
  /** Hairline grain amplitude (the tool's `hair`), multiplied in before the smear. */
  readonly hair: number;
  /** Seconds per seamless loop. The brand tool previews at 8; the hero is calmer. */
  readonly loopSeconds: number;
  /** Loop position of the first live frame. */
  readonly stillPhase: number;
  /** Where a card narrower than 16:9 sits on the frame: 0 = left, 1 = right. */
  readonly anchorX: number;

  // Legibility: the water is darkened behind the measured copy, so the type always sits on near-black.
  readonly bias: BiasConfig;

  // Pipeline.
  /** Longest side of the working target for pass B, px (pass A is `fieldScale` of it). */
  readonly maxWorkingSide: number;
  /** Pass A's size as a share of the working size. The tool evaluates its smooth fields on a grid half as fine. */
  readonly fieldScale: number;
  /** Line integral convolution steps each way. */
  readonly licSteps: number;
  /** Longest streak as a share of the frame width at streak 1 (the tool's 0.16). */
  readonly streakReach: number;
  /** Canvas pixel ratio cap for pass C. */
  readonly maxDpr: number;
  /**
   * Drawing-buffer pixel budget for pass C. The hero is the whole window now, so this is what bounds the cost on a big or dense
   * screen (4K, or a retina laptop): 2.4 million is about what the inset card drew at 1440 by 900 on a retina screen (2.5 million), so
   * the full-window canvas costs no more than that card did. The water is a soft smear under film grain.
   */
  readonly pixelBudget: number;
  /** Frame cap. The drift is slow, so 30 is plenty. */
  readonly maxFps: number;
}

export const LONG_EXPOSURE_TUNING: LongExposureTuning = {
  palette: ["#0A0A0A", "#2A2A2A", "#7A7A7A", "#EDEDED"], // owner: ["#0A0A0A","#2A2A2A","#7A7A7A","#EDEDED"]
  angle: 180, // owner: 180
  streak: 0.9, // owner: 0.9
  depth: 0.3, // owner: 0.3
  swirl: 0.25, // owner: 0.25
  scale: 1.2, // owner: 1.2
  foam: 0.7, // owner: 0.7
  detail: 0.35, // owner: 0.35
  contrast: 1.3, // owner: 1.3

  grainAmount: 0.25,
  grainClump: 0.35,
  grainFadeIn: [0.05, 0.3],

  seed: 7, // the owner used seed 5; this is a different noise function, so seeds were compared by eye and 7 composes best
  breakerX: 0.7,
  hair: 0.22,
  loopSeconds: 26,
  stillPhase: 0.35,
  anchorX: 0.3, // 30% in from the left: on a phone the water below the copy is the swell, not the empty corner

  bias: {
    floor: 0.1,
    padPx: 24,
    featherFrac: 0.2,
    slots: 10,
    fallbackBox: [0.03, 0.05, 0.6, 0.68],
  },

  maxWorkingSide: 640,
  fieldScale: 0.5,
  licSteps: 12,
  streakReach: 0.16,
  maxDpr: 1.5,
  pixelBudget: 2_400_000,
  maxFps: 30,
};

export const LX_VERTEX_SHADER = `attribute vec2 aPos;
varying vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

// --- Pure helpers ---------------------------------------------------------

/** A GLSL ES 1.00 float literal: always has a decimal point, and negatives are parenthesised so `-LX_X` never becomes `--`. */
export function glslFloat(n: number): string {
  if (!Number.isFinite(n)) throw new Error(`glslFloat: not finite (${n})`);
  const rounded = Number(n.toFixed(6));
  let lit = /e/i.test(String(rounded)) ? rounded.toFixed(6) : String(rounded);
  if (!/[.e]/i.test(lit)) lit += ".0";
  return n < 0 ? `(${lit})` : lit;
}

/** Luminance of a #rrggbb colour as 0..1. The hero is greyscale, so this is the whole colour. */
export function hexLuma(hex: string): number {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) throw new Error(`hexLuma: not a hex colour (${hex})`);
  let h = m[1];
  if (h.length === 3) h = h.replace(/./g, "$&$&");
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
}

/** The tool's palette rule: with more than three colours the last is foam and the rest are the ramp; otherwise two ramp stops and the last as foam. */
export function splitPalette(palette: readonly string[]): { ramp: number[]; foam: number } {
  if (palette.length < 3) throw new Error("splitPalette: a palette needs at least three colours");
  const lumas = palette.map(hexLuma);
  const ramp = palette.length > 3 ? lumas.slice(0, -1) : lumas.slice(0, 2);
  return { ramp, foam: lumas[lumas.length - 1] };
}

/** GLSL for `float lxRamp(float tone)`: a piecewise-linear ramp through the stops, unrolled because WebGL1 cannot index arrays dynamically. */
export function rampGlsl(ramp: readonly number[]): string {
  const last = ramp.length - 1;
  const lines = [`float lxRamp(float tone) {`, `  float p = clamp(tone, 0.0, 1.0) * ${glslFloat(last)};`, `  float g = ${glslFloat(ramp[0])};`];
  for (let i = 1; i <= last; i++) lines.push(`  g = mix(g, ${glslFloat(ramp[i])}, clamp(p - ${glslFloat(i - 1)}, 0.0, 1.0));`);
  lines.push(`  return g;`, `}`);
  return lines.join("\n");
}

/** Every tuning value the shaders read, as `#define` lines (one per line, nothing else). */
export function tuningDefines(t: LongExposureTuning): string {
  const theta = (t.angle * Math.PI) / 180;
  const { foam } = splitPalette(t.palette);
  const f = glslFloat;
  // Moves the noise to a different patch; the multipliers are arbitrary and irrational-ish so axes never line up.
  const seed = [t.seed * 17.317, t.seed * 5.471, t.seed * 9.137];
  const lines: Array<[string, string]> = [
    ["LX_ASPECT", f(REFERENCE_ASPECT)],
    ["LX_THETA", f(theta)],
    ["LX_DIR_X", f(Math.cos(theta))],
    ["LX_DIR_Y", f(Math.sin(theta))],
    ["LX_SCALE", f(t.scale)],
    ["LX_SWIRL", f(t.swirl)],
    ["LX_FOAM", f(t.foam)],
    ["LX_FOAM_GREY", f(foam)],
    ["LX_BREAKER_X", f(t.breakerX * REFERENCE_ASPECT)],
    ["LX_HAIR", f(t.hair)],
    ["LX_SEED_X", f(seed[0])],
    ["LX_SEED_Y", f(seed[1])],
    ["LX_SEED_Z", f(seed[2])],
    ["LX_DEPTH", f(t.depth)],
    ["LX_DETAIL", f(t.detail)],
    ["LX_CONTRAST", f(t.contrast)],
    ["LX_LIC_STEPS", String(Math.max(1, Math.round(t.licSteps)))],
    ["LX_GRAIN_AMOUNT", f(t.grainAmount)],
    ["LX_GRAIN_CLUMP", f(t.grainClump)],
    ["LX_GRAIN_LO", f(t.grainFadeIn[0])],
    ["LX_GRAIN_HI", f(t.grainFadeIn[1])],
    ["LX_BIAS_FLOOR", f(t.bias.floor)],
    ["LX_RECT_SLOTS", String(Math.max(1, Math.round(t.bias.slots)))],
  ];
  return lines.map(([name, value]) => `#define ${name} ${value}`).join("\n");
}

// --- Shared GLSL ------------------------------------------------------------

const PRECISION = `precision highp float;
precision highp int;
`;

// Hash without sin(): Dave Hoskins, "Hash without Sine" (MIT).
const HASH = `float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
`;

const SIMPLEX = `vec3 mod289(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 mod289(vec4 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 permute(vec4 x) { return mod289(((x * 34.0) + 10.0) * x); }
vec4 taylorInvSqrt(vec4 r) { return 1.79284291400159 - 0.85373472095314 * r; }

// 3D simplex noise, about [-1, 1]. Scaled to 48 (webgl-noise's 42) so its spread (std 0.425) matches the tool's n3.
float snoise(vec3 v) {
  const vec2 C = vec2(1.0 / 6.0, 1.0 / 3.0);
  const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);
  vec3 i = floor(v + dot(v, C.yyy));
  vec3 x0 = v - i + dot(i, C.xxx);
  vec3 g = step(x0.yzx, x0.xyz);
  vec3 l = 1.0 - g;
  vec3 i1 = min(g.xyz, l.zxy);
  vec3 i2 = max(g.xyz, l.zxy);
  vec3 x1 = x0 - i1 + C.xxx;
  vec3 x2 = x0 - i2 + C.yyy;
  vec3 x3 = x0 - D.yyy;
  i = mod289(i);
  vec4 p = permute(permute(permute(
            i.z + vec4(0.0, i1.z, i2.z, 1.0))
          + i.y + vec4(0.0, i1.y, i2.y, 1.0))
          + i.x + vec4(0.0, i1.x, i2.x, 1.0));
  float n_ = 0.142857142857;
  vec3 ns = n_ * D.wyz - D.xzx;
  vec4 j = p - 49.0 * floor(p * ns.z * ns.z);
  vec4 x_ = floor(j * ns.z);
  vec4 y_ = floor(j - 7.0 * x_);
  vec4 x = x_ * ns.x + ns.yyyy;
  vec4 y = y_ * ns.x + ns.yyyy;
  vec4 h = 1.0 - abs(x) - abs(y);
  vec4 b0 = vec4(x.xy, y.xy);
  vec4 b1 = vec4(x.zw, y.zw);
  vec4 s0 = floor(b0) * 2.0 + 1.0;
  vec4 s1 = floor(b1) * 2.0 + 1.0;
  vec4 sh = -step(h, vec4(0.0));
  vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
  vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;
  vec3 p0 = vec3(a0.xy, h.x);
  vec3 p1 = vec3(a0.zw, h.y);
  vec3 p2 = vec3(a1.xy, h.z);
  vec3 p3 = vec3(a1.zw, h.w);
  vec4 norm = taylorInvSqrt(vec4(dot(p0, p0), dot(p1, p1), dot(p2, p2), dot(p3, p3)));
  p0 *= norm.x; p1 *= norm.y; p2 *= norm.z; p3 *= norm.w;
  vec4 m = max(0.6 - vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), 0.0);
  m = m * m;
  return 48.0 * dot(m * m, vec4(dot(p0, x0), dot(p1, x1), dot(p2, x2), dot(p3, x3)));
}

const float PI = 3.14159265359;
const float TAU = 6.28318530718;
const vec3 NOISE_OFFSET = vec3(LX_SEED_X, LX_SEED_Y, LX_SEED_Z);

float n3(vec3 p) { return snoise(p + NOISE_OFFSET); }
float n2(vec2 p) { return snoise(vec3(p, 0.37) + NOISE_OFFSET); }
// The tool's noise.loop: t in [0, 1) walks a circle in noise space, so the last frame meets the first.
float loopN(vec2 p, float t, float radius) {
  float a = t * TAU;
  return n3(vec3(p + vec2(cos(a), sin(a)) * radius, sin(a) * radius * 0.5));
}
`;

// Reading the numbers of heroFlow.ts back out of their textures.
const RIVER_GLSL = `const vec2 MARK = vec2(${glslFloat(MARK_BOX.width)}, ${glslFloat(MARK_BOX.height)});
float pair(vec2 bytes, float low, float span) {
  return low + dot(bytes, vec2(65280.0, 255.0)) / 65535.0 * span;
}

// The river at a point in mark units: how far its thread has been pushed from its own height, and how late it is. Past the grid, neither.
vec2 riverAt(vec2 m) {
  vec4 s = texture2D(uRiver, (m - vec2(${glslFloat(RIVER.x)}, ${glslFloat(RIVER.y)})) / vec2(${glslFloat(RIVER.width * RIVER.step)}, ${glslFloat(RIVER.height * RIVER.step)}));
  return vec2(pair(s.rg, ${glslFloat(CODE.shift.low)}, ${glslFloat(CODE.shift.span)}), pair(s.ba, ${glslFloat(CODE.lag.low)}, ${glslFloat(CODE.lag.span)}));
}
`;

// --- Pass A: wave field and flow field -------------------------------------

export const FIELD_UNIFORMS = ["uRes", "uWinOff", "uWinSize", "uPhase", "uRiver", "uCard", "uMark"] as const;

export function buildFieldFragmentShader(t: LongExposureTuning): string {
  const { ramp } = splitPalette(t.palette);
  return `${PRECISION}${tuningDefines(t)}
varying vec2 vUv;
uniform vec2 uRes;
uniform vec2 uWinOff;
uniform vec2 uWinSize;
uniform float uPhase;
uniform highp sampler2D uRiver; // the current around the mark (riverFlow in heroFlow.ts)
uniform vec2 uCard;             // the card, CSS px
uniform vec3 uMark;             // the mark's top-left corner and one of its units, CSS px

${SIMPLEX}
${rampGlsl(ramp)}
${RIVER_GLSL}
// The tool's waves cross the frame at a slant. Here they are drawn out along the current, by this much, until they run with it.
const float ALONG = 0.3;

void main() {
  // Field pixel, row counted from the top like the tool's canvas.
  vec2 px = floor(gl_FragCoord.xy);
  float row = uRes.y - 1.0 - px.y;
  vec2 uvd = vec2(px.x + 0.5, row + 0.5) / uRes;
  vec2 V = uWinOff + uvd * uWinSize; // position in the 16:9 frame

  // The water knows the mark is there. Its waves are drawn where the thread of water passing through here was before it met the mark,
  // so they drape around it, and its streaks turn with the current and lie along the mark's edges.
  vec2 m = (uvd * uCard - uMark.xy) / uMark.z;
  float pushed = riverAt(m).x;
  V.y += pushed * uMark.z / uCard.y * uWinSize.y;
  float turned = atan(riverAt(m - vec2(4.0, 0.0)).x - riverAt(m + vec2(4.0, 0.0)).x, 8.0 + riverAt(m + vec2(0.0, 4.0)).x - riverAt(m - vec2(0.0, 4.0)).x);
  float clear = smoothstep(0.0, 90.0, length(max(max(-m, m - MARK), 0.0)));
  float vy = clamp(V.y, 0.0, 1.0);
  float u = V.x * LX_ASPECT * ALONG;
  float v = V.y;
  float t = uPhase;

  // Flow for the smear: along the current, hardly bent by slow swirl where the mark is far.
  float fa = LX_THETA + turned + clear * loopN(vec2(u * 1.1 + 20.0, v * 1.1), t, 0.25) * LX_SWIRL * PI * 0.12;

  // Wave field: anisotropic, domain-warped noise. Smaller, busier waves near the horizon.
  float persp = 1.0 + pow(1.0 - vy, 1.5) * 2.4;
  float s = LX_SCALE * persp * 2.2;
  float wx = loopN(vec2(u, v) * 1.3, t, 0.35) * 0.16;
  float wy = loopN(vec2(u * 1.3 + 9.1, v * 1.3 + 3.7), t, 0.35) * 0.16 * ALONG;
  float uu = u + wx;
  float vv = v + wy;
  // Along-crest and across-crest coordinates, stretched so crests run long.
  float a = (uu * LX_DIR_X + vv * LX_DIR_Y) * s * 0.3;
  float b = (uu * -LX_DIR_Y + vv * LX_DIR_X) * s * 2.0;
  float swell = sin(b * 3.4 + n2(vec2(a * 0.3, b * 0.25)) * 1.3 + t * TAU);
  float chop = loopN(vec2(a, b), t, 0.3) * 0.6
             + loopN(vec2(a * 2.1 + 5.0, b * 2.1), t, 0.3) * 0.28
             + n3(vec3(a * 4.3 + 11.0, b * 4.3, 3.0)) * 0.12;
  float hgt = 0.5 + (swell * 0.45 + chop * 0.55) * 0.62;

  // Colour ramp, biased toward the deep tones like open water.
  float tone = pow(clamp(hgt, 0.0, 1.0), 1.6);

  // Foam: sparse whitecaps on crests, plus a large breaker that grows toward the foreground.
  float spray = n2(vec2(u * 14.0, v * 14.0)) * 0.08;
  float breaker = smoothstep(0.35, 1.0, vy)
                * smoothstep(0.15, 0.55, 0.5 + loopN(vec2(u * 0.9 + 40.0, v * 0.9), t, 0.2) * 0.9 - abs(u / ALONG - LX_BREAKER_X) * 0.35);
  float th = 0.84 - LX_FOAM * 0.12 - breaker * LX_FOAM * 0.3;
  float fm = smoothstep(th, th + 0.16 + breaker * 0.18, hgt + spray) * min(1.0, LX_FOAM * 1.5);
  float grey = mix(lxRamp(tone), LX_FOAM_GREY, fm);

  gl_FragColor = vec4(grey, cos(fa) * 0.5 + 0.5, sin(fa) * 0.5 + 0.5, 1.0);
}
`;
}

// --- Pass B: line integral convolution -------------------------------------

export const SMEAR_UNIFORMS = ["uField", "uRes", "uWinOff", "uWinSize", "uMaxLen"] as const;

export function buildSmearFragmentShader(t: LongExposureTuning): string {
  return `${PRECISION}${tuningDefines(t)}
varying vec2 vUv;
uniform sampler2D uField;
uniform vec2 uRes;
uniform vec2 uWinOff;
uniform vec2 uWinSize;
uniform float uMaxLen;

${HASH}

// One working texel at a position in working pixels (y counted from the top): the field there, bilinearly
// upsampled from the coarse grid, with the per-pixel hairline grain multiplied into the tone (the tool's
// \`hair\`, stronger toward the bottom). Returns tone in R and the flow vector in GB.
vec4 fetch(vec2 p) {
  vec2 c = floor(p) + 0.5;
  vec4 f = texture2D(uField, vec2(c.x, uRes.y - c.y) / uRes);
  float vy = uWinOff.y + (c.y / uRes.y) * uWinSize.y;
  float hair = 1.0 + (hash12(c + 31.7) - 0.5) * LX_HAIR * (0.15 + vy * 0.85);
  return vec4(f.r * hair, f.gb * 2.0 - 1.0, 1.0);
}

void main() {
  vec2 px = floor(gl_FragCoord.xy);
  float row = uRes.y - 1.0 - px.y;
  float vy = clamp(uWinOff.y + (row / uRes.y) * uWinSize.y, 0.0, 1.0);

  // Depth-dependent shutter: streaks lengthen toward the bottom of the frame.
  float len = uMaxLen * (1.0 - LX_DEPTH + LX_DEPTH * vy);
  float steps = min(float(LX_LIC_STEPS), max(1.0, ceil(len / 1.2)));
  float stepLen = steps > 1.0 ? len / steps : 0.0;

  vec2 start = vec2(px.x + 0.5, row + 0.5);
  vec4 centre = fetch(start);
  float sum = centre.r;
  float wsum = 1.0;
  if (stepLen > 0.0) {
    for (int d = 0; d < 2; d++) {
      float dir = d == 0 ? -1.0 : 1.0;
      vec2 p = start;
      vec4 cur = centre;
      for (int s = 1; s <= LX_LIC_STEPS; s++) {
        if (float(s) > steps) break;
        // Follow the flow stored at the current texel, clamped to the frame (edge extension) so every
        // pixel gets the same smear; the texel it lands on gives both the sample and the next direction.
        p = clamp(p + cur.gb * stepLen * dir, vec2(0.0), uRes - 0.01);
        cur = fetch(p);
        float wt = 1.0 - float(s) / (steps + 1.0); // triangular falloff
        sum += cur.r * wt;
        wsum += wt;
      }
    }
  }

  // Keep some crisp detail, mostly near the top of the frame.
  float keep = LX_DETAIL * (1.0 - vy * 0.8) * 0.6;
  float v = mix(sum / wsum, centre.r, keep);
  // Contrast around mid-grey (128 / 255).
  v = (v - 0.50196) * LX_CONTRAST + 0.50196;
  gl_FragColor = vec4(vec3(clamp(v, 0.0, 1.0)), 1.0);
}
`;
}

// --- Colour -----------------------------------------------------------------
//
// Two lights, and a rule for them. The agents work in blue. The one warm light on the page is yours: it comes when there is something
// for you to decide. Each runs from its shadow to its crest, as the palettes of the owner's shader editor do.

export const HERO_COLOURS = {
  agents: ["#03060f", "#0c2452", "#256cc6", "#7ccbf5", "#f4fbff"],
  yours: ["#1c0702", "#7a2106", "#f2611c", "#ffab66", "#fff0de"],
} as const;

function rampGlsl5(name: string, stops: readonly string[]): string {
  const [a, b, c, d, e] = stops.map((hex) => `vec3(${[1, 3, 5].map((i) => glslFloat(parseInt(hex.slice(i, i + 2), 16) / 255)).join(", ")})`);
  return `vec3 ${name}(float l) {
  vec3 c = mix(${a}, ${b}, smoothstep(0.0, 0.26, l));
  c = mix(c, ${c}, smoothstep(0.18, 0.52, l));
  c = mix(c, ${d}, smoothstep(0.46, 0.78, l));
  return mix(c, ${e}, smoothstep(0.74, 1.0, l));
}
`;
}

const COLOUR_GLSL = rampGlsl5("agentsAt", HERO_COLOURS.agents) + rampGlsl5("yoursAt", HERO_COLOURS.yours);

// --- The light of the mark --------------------------------------------------
//
// The mark is an opening in the wall of a dark room, and it lights the room. So its light is drawn once, small, and blurred: a little
// and a lot. The composite lays those over the wall and mirrors them in the floor, so the room always has the colour and the shape of
// the light that is in the mark. They cover ROOM.light, in mark units, whatever the camera does, and hold square roots, for the dark end.

const LIGHT_GLSL = `const vec2 LIGHT_AT = vec2(${glslFloat(ROOM.light.x)}, ${glslFloat(ROOM.light.y)});
const vec2 LIGHT_SIZE = vec2(${glslFloat(ROOM.light.width)}, ${glslFloat(ROOM.light.height)});
`;

export const GLOW_UNIFORMS = ["uChannel", "uTime", "uExposure", "uHere"] as const;

export function buildGlowFragmentShader(): string {
  const f = glslFloat;
  const { light, build } = OPENING;
  const mouth = (PASSES.block - light.reached) / light.rush;
  return `${PRECISION}varying vec2 vUv;
uniform highp sampler2D uChannel;
uniform vec3 uTime;
uniform vec2 uExposure;
uniform vec4 uHere;
${LIGHT_GLSL}${COLOUR_GLSL}
float pair(vec2 bytes, float low, float span) {
  return low + dot(bytes, vec2(65280.0, 255.0)) / 65535.0 * span;
}
${markGlsl()}
void main() {
  vec2 m = LIGHT_AT + vUv * LIGHT_SIZE;
  float inside = clamp(0.5 - markAt(m.x, m.y) / 4.0, 0.0, 1.0);
  vec4 bytes = texture2D(uChannel, (m - vec2(${f(CHANNEL.x)}, ${f(CHANNEL.y)})) / vec2(${f(CHANNEL.width * CHANNEL.step)}, ${f(CHANNEL.height * CHANNEL.step)}));
  float when = pair(bytes.ba, ${f(CODE.time.low)}, ${f(CODE.time.span)});
  float since = uTime.x - min((when - ${f(light.reached)}) / ${f(light.rush)}, ${f(mouth)} + (when - ${f(PASSES.block)}) / ${f(light.beyond)}) - ${f(light.late * 0.4)};
  float full = 1.0 - exp(-max(since, 0.0) / ${f(build)});
  float here = (1.0 - smoothstep(uHere.y - 90.0, uHere.y, when)) * smoothstep(uHere.x - 30.0, uHere.x + 60.0, when) * uHere.z;
  vec3 light = mix(agentsAt(0.3) * 0.5 * uExposure.x, mix(agentsAt(0.66), yoursAt(0.58), uHere.w), here);
  light *= light; // light adds up as light does, not as screen values do
  gl_FragColor = vec4(sqrt(light * full * inside), 1.0);
}
`;
}

export const BLUR_UNIFORMS = ["uSource", "uReach"] as const;

/** A Gaussian blur one way. uReach is one standard deviation, as a share of the picture. */
export function buildBlurFragmentShader(): string {
  return `${PRECISION}varying vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uReach;
void main() {
  vec3 sum = vec3(0.0);
  float total = 0.0;
  for (int i = -8; i <= 8; i++) {
    float x = float(i) * 0.36;
    float w = exp(-0.5 * x * x);
    vec3 c = texture2D(uSource, vUv + uReach * x).rgb;
    sum += c * c * w;
    total += w;
  }
  gl_FragColor = vec4(sqrt(sum / total), 1.0);
}
`;
}

// --- Pass C: composite ------------------------------------------------------
//
// The water, the finer threads of the same water over it, and the mark, which is that water gathered inside its outline. Inside and
// outside are drawn by one function, silk(), along the current of heroFlow.ts: only how much light there is differs.
//
// The camera is here too. A pixel is first turned into the place it has when everything is at rest, and all of the picture is read
// there, so the water below and the current know nothing of it. What belongs to the screen (the dark behind the copy, the header's
// fade, the grain) is not turned.

export const COMPOSITE_UNIFORMS = [
  "uImage",
  "uChannel",
  "uRiver",
  "uNoise",
  "uRes",
  "uGrainSeed",
  "uRects",
  "uLabels",
  "uFeather",
  "uPx",
  "uView",
  "uTime",
  "uMark",
  "uExposure",
  "uHere",
  "uSharp",
  "uSoft",
  "uWide",
] as const;

/**
 * GLSL for `float markAt(float x, float y)`: the signed distance to the mark's outline, negative inside, in mark units, y down. Exact,
 * so its edge is sharp at any zoom. It is written in plain numbers, with no vectors, so the test can run the same text as JavaScript.
 */
export function markGlsl(): string {
  const f = glslFloat;
  const { first, bridge, second, slant, ramp } = OUTLINE;
  type Point = readonly [number, number];
  const along = ([ax, ay]: Point, [bx, by]: Point): Point => {
    const length = Math.hypot(bx - ax, by - ay);
    return [(bx - ax) / length, (by - ay) / length];
  };
  const [sx, sy] = along(slant.from, slant.to);
  const [rx, ry] = along(ramp.from, ramp.to);
  return `float far(float x, float y) {
  return sqrt(x * x + y * y);
}
// Two edges meeting square at a rounded corner: jut where the mark is inside both of them, nook where it is inside either.
float jut(float a, float b, float r) {
  return min(-r, max(a, b)) + far(max(r + a, 0.0), max(r + b, 0.0));
}
float nook(float a, float b, float r) {
  return max(r, min(a, b)) - far(max(r - a, 0.0), max(r - b, 0.0));
}
float markAt(float x, float y) {
  bool first = x < 207.0;
  float top = (first ? ${f(first.top)} : ${f(second.top)}) - y;
  float foot = y - (first ? ${f(first.bottom)} : ${f(second.bottom)});
  if (x < 68.0) return y < 49.0 ? jut(-x, top, ${f(first.radius)}) : jut(-x, foot, ${f(first.footRadius)});
  if (x > 344.0) {
    float slant = (x - ${f(slant.from[0])}) * ${f(sy)} - (y - ${f(slant.from[1])}) * ${f(sx)};
    bool upper = y < 45.0;
    float ax = x - (upper ? ${f(slant.shoulder.at[0])} : ${f(slant.tip.at[0])});
    float ay = y - (upper ? ${f(slant.shoulder.at[1])} : ${f(slant.tip.at[1])});
    bool turning = ax > 0.0 && (ax * ${f(sx)} + ay * ${f(sy)} < 0.0) == upper;
    return turning ? far(ax, ay) - (upper ? ${f(slant.shoulder.radius)} : ${f(slant.tip.radius)}) : max(slant, upper ? top : foot);
  }
  float wall = first ? x - ${f(first.right)} : ${f(second.left)} - x;
  float over = nook(jut(wall, top, ${f(first.radius)}), ${f(bridge.top)} - y, ${f(bridge.radius)});
  float under = y - ${f(bridge.bottom)};
  if (first) return max(over, nook(jut(wall, foot, ${f(first.radius)}), under, ${f(bridge.radius)}));
  float ax = x - ${f(ramp.start[0])};
  float ay = y - ${f(ramp.start[1])};
  float bx = x - ${f(ramp.end[0])};
  float by = y - ${f(ramp.end[1])};
  float slope = (y - ${f(ramp.from[1])}) * ${f(rx)} - (x - ${f(ramp.from[0])}) * ${f(ry)};
  if (ax > 0.0 && ax * ${f(rx)} + ay * ${f(ry)} < 0.0) under = ${f(ramp.radius)} - far(ax, ay);
  else if (bx < 0.0 && bx * ${f(rx)} + by * ${f(ry)} > 0.0) under = far(bx, by) - ${f(ramp.radius)};
  else under = max(min(under, slope), foot);
  return max(over, under);
}
`;
}

export function buildCompositeFragmentShader(t: LongExposureTuning): string {
  const f = glslFloat;
  const { river, light, build } = OPENING;
  // When light gets to a place inside the mark: at one pace up to the second block, at another beyond it.
  const mouth = (PASSES.block - light.reached) / light.rush;
  return `${PRECISION}${tuningDefines(t)}
varying vec2 vUv;
uniform sampler2D uImage;
uniform highp sampler2D uChannel; // the current inside the mark (channelFlow in heroFlow.ts); lowp, the default, would lose its low bytes
uniform highp sampler2D uRiver;   // the current around it (riverFlow)
uniform highp sampler2D uNoise;   // 256 by 256 random bytes
uniform vec2 uRes;
uniform vec2 uGrainSeed;
uniform vec4 uRects[LX_RECT_SLOTS];
uniform vec2 uLabels;    // the top and bottom of the row of labels under the mark, buffer pixels (y down)
uniform float uFeather;
uniform float uPx;       // drawing-buffer pixels in a CSS pixel
uniform vec3 uView;      // the camera: the point that stays put, buffer pixels (y down), and how many times bigger than at rest all is
uniform vec3 uTime;      // seconds into the story, seconds the water has been running, and seconds since the copy began to come up
uniform vec3 uMark;      // the mark's top-left corner at rest in buffer pixels (y down), and buffer pixels in a mark unit
uniform vec2 uExposure;  // the mark's exposure, and how much of the river shows
uniform vec4 uHere;      // where the work is: tail, head, strength, and how much of it is the visitor's to decide
uniform sampler2D uSharp; // the light of the mark, as it is
uniform sampler2D uSoft;  // a little blurred
uniform sampler2D uWide;  // and a lot

${HASH}
${RIVER_GLSL}
${LIGHT_GLSL}${markGlsl()}
vec3 lightAt(sampler2D light, vec2 m) {
  vec3 c = texture2D(light, (m - LIGHT_AT) / LIGHT_SIZE).rgb;
  return c * c;
}

// Noise in about [-1, 1] with a triangular spread (two uniforms summed): grain deviates both ways, mostly by a little.
float tri(vec2 p) {
  return hash12(p) + hash12(p + 61.7) - 1.0;
}

// Film grain at a pixel: per-pixel noise mixed with value noise over 2 px cells (gain 1.7 restores the spread the interpolation loses).
float grainAt(vec2 cell) {
  float fine = tri(cell);
  vec2 q = cell * 0.5;
  vec2 i = floor(q);
  vec2 f = q - i;
  f = f * f * (3.0 - 2.0 * f);
  float clump = mix(mix(tri(i), tri(i + vec2(1.0, 0.0)), f.x), mix(tri(i + vec2(0.0, 1.0)), tri(i + vec2(1.0, 1.0)), f.x), f.y);
  return mix(fine, clump * 1.7, LX_GRAIN_CLUMP);
}

// Four independent smooth noises in [0, 1], one cell a unit of p.
vec4 noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = p - i;
  return texture2D(uNoise, (i + f * f * (3.0 - 2.0 * f) + 0.5) / 256.0);
}

// A noise folded at its middle: a bright line wherever it crosses, thinner the higher the power.
float crest(float n, float sharp) {
  return pow(1.0 - abs(2.0 * n - 1.0), sharp);
}

// The light of moving water, drawn out along the current. q is a place on it: x along (travel time), y across (which thread).
// Returns the slow body of light, the strands in it and the finest hairs, each about [0, 1].
vec3 silk(vec2 q, float fine) {
  vec4 a = noise(q * vec2(0.0045, 0.045));
  vec4 b = noise(q * vec2(0.0045, 0.16) + 31.0);
  vec4 c = noise(q * vec2(0.009, fine) + 67.0);
  return vec3(a.r * 0.65 + b.b * 0.35, crest(b.r, 5.0) * (0.25 + b.g), crest(c.r, 4.0) * c.g + 0.35 * c.b);
}

// Simplex noise, -1 to 1 (Ashima Arts and Ian McEwan, MIT). Ribbons are too broad and smooth for the noise texture's 8 bits.
vec3 permute(vec3 x) {
  return mod((x * 34.0 + 1.0) * x, 289.0);
}
float simplex(vec2 v) {
  vec2 i = floor(v + dot(v, vec2(0.36602540378)));
  vec2 x0 = v - i + dot(i, vec2(0.211324865405));
  vec2 i1 = x0.x > x0.y ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
  vec2 x1 = x0 + 0.211324865405 - i1;
  vec2 x2 = x0 - 0.577350269189;
  i = mod(i, 289.0);
  vec3 h = permute(permute(i.y + vec3(0.0, i1.y, 1.0)) + i.x + vec3(0.0, i1.x, 1.0));
  vec3 m = max(0.5 - vec3(dot(x0, x0), dot(x1, x1), dot(x2, x2)), 0.0);
  m *= m;
  m *= m;
  vec3 x = 2.0 * fract(h * 0.024390243902) - 1.0;
  vec3 b = abs(x) - 0.5;
  vec3 a = x - floor(x + 0.5);
  m *= 1.79284291400159 - 0.85373472095314 * (a * a + b * b);
  return 130.0 * dot(m, vec3(a.x * x0.x + b.x * x0.y, a.y * x1.x + b.y * x1.y, a.z * x2.x + b.z * x2.y));
}

// Ribbons of light, like silk in a slow current. After Flow, in the owner's shader editor, Wavr: the level lines of the height across
// the current, pushed about by noise that was itself pushed about, so they swell, fold and slip past each other. w runs along the
// current and across it, in mark units, so they are drawn together through the bridge and open out beyond it. 0 in a trough, 1 on a crest.
float ribbons(vec2 w) {
  float t = uTime.y;
  vec2 q = vec2((w.x - t * 13.0) * 0.0027, w.y / 90.0);
  vec2 bent = vec2(simplex(q * 1.1 + vec2(0.0, t * 0.03)), simplex(q * 1.1 + vec2(5.2, 1.3 - t * 0.026)));
  vec2 folded = vec2(simplex(q * 1.1 + 0.42 * bent + vec2(1.7, 9.2 + t * 0.022)), simplex(q * 1.1 + 0.42 * bent + vec2(8.3, 2.8 - t * 0.019)));
  float h = q.y + 0.2 * simplex(q * 0.95 + 0.42 * folded);
  float level = smoothstep(0.0, 1.0, abs(fract(h * 1.8 + 0.1) * 2.0 - 1.0));
  float burn = smoothstep(-0.6, 0.6, simplex(vec2(q.x * 0.6 + 3.0, h * 0.7 - t * 0.022)));
  return (pow(level, 1.6) * 0.72 + pow(level, 7.0) * 0.5) * (0.45 + 0.55 * burn);
}

// How far ahead of the rest a thread of silk runs, 0 to 1: the bright ones lead, so a front of light is a comb of fine long lines.
float ahead(vec3 s) {
  return min(1.0, smoothstep(0.0, 0.7, s.y) * 0.8 + s.z * 0.4);
}

float boxAt(vec2 m, vec2 lo, vec2 hi) {
  return length(max(max(lo - m, m - hi), 0.0));
}

${COLOUR_GLSL}
void main() {
  vec2 frag = floor(gl_FragCoord.xy);
  vec2 p = vec2(frag.x + 0.5, uRes.y - frag.y - 0.5);
  vec2 rest = uView.xy + (p - uView.xy) / uView.z;
  vec2 m = (rest - uMark.xy) / uMark.z;
  float fine = clamp(uMark.z * 0.26, 0.28, 1.1); // the finest threads are as fine as the pixels allow, at rest: close up, they grow
  float g = texture2D(uImage, vec2(rest.x, uRes.y - rest.y) / uRes).r;

  // Near-black at the sides, the top (the header's links are over it) and most of all the bottom, which the horizon goes on from.
  vec2 at = p / uRes;
  float css = p.y / uPx;
  float side = smoothstep(0.0, 0.2, min(at.x, 1.0 - at.x));
  float ends = 1.0 - smoothstep(0.62, 0.97, at.y);
  ends *= 0.2 + 0.8 * smoothstep(48.0, 140.0, css);

  // Darker water behind the copy, so the type sits on near-black. uRects are the copy's boxes in
  // buffer pixels (y down); the darkening is full inside a box and eases out over uFeather past it. Between two boxes both count, so
  // no light stands in the gap.
  float clear = 1.0;
  for (int i = 0; i < LX_RECT_SLOTS; i++) {
    vec4 r = uRects[i];
    vec2 d = max(r.xy - p, p - r.zw);
    clear *= smoothstep(0.0, uFeather, length(max(d, 0.0)));
  }
  float dark = 1.0 - clear;
  // The labels sit close under the mark, where the water should still be seen to run, so it is dimmed less there, and from side to side.
  float dim = 1.0 - smoothstep(0.0, uFeather * 0.7, max(uLabels.x - p.y, p.y - uLabels.y));
  // Until the copy starts to come up (globals.css, .marketing-intro) the picture has the whole card to itself.
  float copy = smoothstep(0.0, ${f(OPENING.hush)}, uTime.z);
  dark *= copy;
  dim *= copy;
  float keep = ends * (1.0 - dark * (1.0 - LX_BIAS_FLOOR)) * (1.0 - 0.85 * dim);

  // The river. A thread is lit once light has run along it to here, and builds up while the shutter stays open.
  vec2 river = riverAt(m);
  vec2 q = vec2(m.x - ${f(RIVER.x)} + river.y, m.y + river.x);
  vec3 s = silk(q - vec2(uTime.y * 26.0, 0.0), fine);
  float late = noise(vec2(3.5, q.y * 0.11)).a * 0.5 + 0.5 - 0.5 * ahead(s);
  float age = uTime.x - (q.x - ${f(river.reached - RIVER.x)}) / ${f(river.rush)} - late * ${f(river.late)};
  float lit = smoothstep(0.0, 0.3, age);
  float built = lit * (1.0 - exp(-max(age, 0.0) / ${f(build)}));
  float away = boxAt(m, vec2(0.0), MARK);
  float threads = (s.y * 0.5 + s.z * 0.3 * s.x) * (0.35 + 0.65 * built) + lit * exp(-max(age, 0.0) / 0.12) * (s.y + s.z) * 1.1;
  float wet = g * (0.45 + 0.95 * s.y + 0.4 * s.z) * keep * mix(0.1, 1.0, side) * built;
  // Below the mark the water is only a trace, so nothing glows between the labels and the copy, however far apart a tall phone sets them.
  wet *= 1.0 - 0.7 * smoothstep(96.0, 160.0, m.y);
  wet *= min(1.0, uExposure.y); // the whole river falls quiet together, once it has drawn the mark
  float light = wet + threads * lit * uExposure.y * keep * exp(-away / 95.0) * 0.9;
  light = 1.0 - exp(-light * 1.15); // it never burns out, so the mark is the brightest thing here

  vec3 col = agentsAt(light) * smoothstep(0.0, 0.08, light);

  // The room. The wall takes the light that hangs in the air round the opening. The floor is black and wet: it mirrors the opening,
  // more blurred and fainter the nearer it comes, and its ripples break the picture into lines.
  float under = m.y - ${f(ROOM.floor)};
  float onFloor = smoothstep(-0.5, 0.5, under * uMark.z * uView.z);
  float down = max(under, 0.0);
  vec4 r1 = noise(vec2(m.x * 0.022 + uTime.y * 0.1, down * 0.34 - uTime.y * 0.32));
  vec4 r2 = noise(vec2(m.x * 0.06 - uTime.y * 0.16, down * 0.8 - uTime.y * 0.5) + 19.0);
  vec2 slope = (r1.xy - 0.5) * 0.7 + (r2.xy - 0.5) * 0.3;
  vec2 mirror = vec2(${f(MARK_BOX.width / 2)} + (m.x - ${f(MARK_BOX.width / 2)}) / (1.0 + down * 0.0012) + slope.x * (1.5 + down * 0.2), ${f(ROOM.floor)} - down * 0.9 - slope.y * (1.0 + down * 0.7));
  vec3 wetLight = mix(lightAt(uSharp, mirror), lightAt(uSoft, mirror), smoothstep(0.0, 24.0, down));
  wetLight = mix(wetLight, lightAt(uWide, mirror) * 1.7, smoothstep(24.0, 95.0, down));
  wetLight *= (1.25 * exp(-down / 58.0) + 0.12) * (0.55 + 0.9 * r1.z);
  float shown = ends * (1.0 - dark * (1.0 - LX_BIAS_FLOOR)) * (1.0 - 0.58 * dim) * (1.0 - smoothstep(36.0, 76.0, down)); // the phrases stand on the floor, over its light
  vec3 wall = lightAt(uSoft, m) * 0.2 + lightAt(uWide, m) * 0.36;
  wall *= 1.0 - smoothstep(0.12, 0.4, uExposure.y); // the river lights the wall first, and the room takes over as it falls quiet
  col += mix(wall * keep, (wetLight + lightAt(uWide, m) * 0.1) * shown, onFloor);

  float calm = 1.0; // less grain on the mark, whose threads are texture enough
  if (away < 2.0) {
    float d = markAt(m.x, m.y) * uMark.z; // in buffer pixels, at rest
    float inside = clamp(0.5 - d * uView.z, 0.0, 1.0);
    if (inside > 0.0) {
      vec4 bytes = texture2D(uChannel, (m - vec2(${f(CHANNEL.x)}, ${f(CHANNEL.y)})) / vec2(${f(CHANNEL.width * CHANNEL.step)}, ${f(CHANNEL.height * CHANNEL.step)}));
      float lane = pair(bytes.rg, ${f(CODE.thread.low)}, ${f(CODE.thread.span)});
      float when = pair(bytes.ba, ${f(CODE.time.low)}, ${f(CODE.time.span)});
      vec2 w = vec2(when, lane * 90.0);

      vec4 each = noise(vec2(9.5, w.y * 0.13)); // what sets one lane apart from the next
      float reach = when - ${f(light.reached)};
      // The river's own threads run on in through the left edge, and give way to the mark's.
      vec3 k = silk(w - vec2(uTime.y * 34.0, 0.0), fine);
      float inward = smoothstep(0.0, 50.0, when);
      k.yz = mix(s.yz, k.yz, inward);

      float first = ahead(k);
      float after = each.b * 0.35 + 0.65 - 0.65 * first;
      float since = uTime.x - min(reach / ${f(light.rush)}, ${f(mouth)} + (when - ${f(PASSES.block)}) / ${f(light.beyond)}) - after * ${f(light.late)};
      float on = smoothstep(0.0, 0.3, since);
      float full = on * (1.0 - exp(-max(since, 0.0) / ${f(build)}));
      float tip = on * exp(-max(since, 0.0) / 0.12);
      // A stream has a body: lit from above, dark along its lower side, with a little light coming back up from under it. The shading
      // follows the threads, so it narrows through the bridge with them.
      float crown = (lane - 0.27) / 0.19;
      float shade = 0.3 + 0.95 * exp(-crown * crown) - 0.12 * smoothstep(0.5, 0.8, lane) + 0.2 * smoothstep(0.84, 1.0, lane);
      float silkLevel = ribbons(vec2(when, lane * 90.0));
      float body = silkLevel * (0.75 + 0.35 * shade) + silkLevel * k.y * 0.12; // a trace of the threads, as a weave in the silk
      float edge = exp(d / 1.2);
      float lum = body * (0.1 + 0.9 * full) * on + tip * (k.y + k.z) * 1.4;
      // The water stands a hair proud at its edge, and the edge catches.
      lum += (edge * 0.42 + exp(d / (5.0 * uMark.z)) * 0.1 + 0.02) * full;
      lum *= 0.4 + 0.6 * inward; // no brighter where they come in than the water they come from

      // Where the work is: the front runs out along the threads, some well ahead of others, and the back trails the same way. In the end
      // they go out one by one, the bright ones last.
      float apart = (each.r - 0.5) * 50.0 + 40.0 - 90.0 * first;
      float here = (1.0 - smoothstep(uHere.y - 90.0, uHere.y, when + apart)) * smoothstep(uHere.x - 30.0, uHere.x + 60.0, when + apart);
      here *= smoothstep(0.0, 0.3, uHere.z * 1.3 - each.g * 0.6 - 0.4 + 0.4 * first);
      // At rest the mark is deep blue. Where the work is there is more light, and the light says whose turn it is.
      lum = 1.0 - exp(-lum * uExposure.x * mix(0.95, 2.9, here));
      float turned = smoothstep(0.0, 0.5, uHere.w * 1.5 - each.g);
      vec3 mark = mix(agentsAt(lum), yoursAt(lum), turned * here);
      // While the camera is close the mark can reach the copy, and gives way to it.
      mark *= 1.0 - dark * min(1.0, (uView.z - 1.0) * 4.0) * 0.92;
      col = mix(col, mark, inside);
      calm = 1.0 - 0.6 * inside;
    }
  }

  // Film grain: monochrome, one drawing-buffer pixel, lighter and darker. It is soft-light blended, which
  // already moves a tone by tone x (1 - tone): nothing at pure black or white, most in the midtones. The
  // fade-in on top keeps the deep blacks (the water behind the copy) completely clean. uGrainSeed shifts
  // the noise by whole pixels, so a new seed is a new frame of grain and a fixed seed is a still.
  col = min(col, vec3(1.0));
  float tone = dot(col, vec3(0.299, 0.587, 0.114));
  float grain = grainAt(frag + uGrainSeed) * LX_GRAIN_AMOUNT * smoothstep(LX_GRAIN_LO, LX_GRAIN_HI, tone) * calm;
  float b = 0.5 + 0.5 * clamp(grain, -1.0, 1.0);
  col = (1.0 - 2.0 * b) * col * col + 2.0 * b * col;
  // The card's own near-black, and a hair of static dither so smooth ramps never band on 8-bit output.
  col += 0.0196 * (1.0 - col) + (hash12(frag + 91.7) - 0.5) / 255.0;
  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;
}
