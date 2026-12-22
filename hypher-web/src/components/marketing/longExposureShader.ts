// GLSL for the hero's long-exposure water: a WebGL port of the "Long Exposure"
// generator from the owner's brand playground (src/tools/longExposure.ts). Plain
// GLSL ES 1.00 (WebGL1), which also compiles on WebGL2 contexts.
//
// Three passes, like the tool, with the same maths:
//   A  field      A domain-warped, anisotropic, perspective-scaled wave field,
//                 coloured through the deep -> light ramp with foam on the crests
//                 and a foreground breaker. Packs tone into R and the flow
//                 direction (cos, sin) into G and B. Noise is the expensive part
//                 and both fields are smooth, so like the tool this runs on a
//                 coarse grid (half the working size) and is upsampled bilinearly.
//   B  smear      Line integral convolution along the flow: 12 steps each way,
//                 triangular weights, edge clamping, a shutter that lengthens
//                 toward the bottom of the frame, a little crisp detail kept near
//                 the top, then contrast around mid-grey. The per-pixel hairline
//                 grain (the tool's `hair`) is multiplied into every texel it
//                 reads, before the smear, so the convolution turns it into silk.
//   C  composite  Bilinear upscale to canvas resolution, darker water behind the
//                 copy so it stays legible, and a film-grain finish: fine monochrome
//                 grain that is lighter and darker, soft-light blended and weighted by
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

import { BRIDGE, FRONT, MARK_BOX, SHAPE } from "./heroMark";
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
  /** Loop position used for the still frame: the fallback image, reduced motion and the first live frame. */
  readonly stillPhase: number;
  /** Where a card narrower than 16:9 sits on the frame: 0 = left, 1 = right. Keep in step with the CSS background-position (30% 50%). */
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

// --- Pass A: wave field and flow field -------------------------------------

export const FIELD_UNIFORMS = ["uRes", "uWinOff", "uWinSize", "uPhase"] as const;

export function buildFieldFragmentShader(t: LongExposureTuning): string {
  const { ramp } = splitPalette(t.palette);
  return `${PRECISION}${tuningDefines(t)}
varying vec2 vUv;
uniform vec2 uRes;
uniform vec2 uWinOff;
uniform vec2 uWinSize;
uniform float uPhase;

${SIMPLEX}
${rampGlsl(ramp)}

void main() {
  // Field pixel, row counted from the top like the tool's canvas.
  vec2 px = floor(gl_FragCoord.xy);
  float row = uRes.y - 1.0 - px.y;
  vec2 uvd = vec2(px.x + 0.5, row + 0.5) / uRes;
  vec2 V = uWinOff + uvd * uWinSize; // position in the 16:9 frame
  float vy = clamp(V.y, 0.0, 1.0);
  float u = V.x * LX_ASPECT;
  float v = V.y;
  float t = uPhase;

  // Flow for the smear: near-horizontal at the horizon, diagonal in the foreground, bent by slow swirl.
  float fa = LX_THETA - vy * 0.45 + loopN(vec2(u * 1.1 + 20.0, v * 1.1), t, 0.25) * LX_SWIRL * PI * 0.6;

  // Wave field: anisotropic, domain-warped noise. Smaller, busier waves near the horizon.
  float persp = 1.0 + pow(1.0 - vy, 1.5) * 2.4;
  float s = LX_SCALE * persp * 2.2;
  float wx = loopN(vec2(u, v) * 1.3, t, 0.35) * 0.16;
  float wy = loopN(vec2(u * 1.3 + 9.1, v * 1.3 + 3.7), t, 0.35) * 0.16;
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
                * smoothstep(0.15, 0.55, 0.5 + loopN(vec2(u * 0.9 + 40.0, v * 0.9), t, 0.2) * 0.9 - abs(u - LX_BREAKER_X) * 0.35);
  float th = 0.84 - LX_FOAM * 0.12 - breaker * LX_FOAM * 0.55;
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

// --- Pass C: composite ------------------------------------------------------
//
// The water, and in front of it the Hypher mark as a slab of glass with light travelling through it (heroMark.ts is the shape and the
// story). They are one picture, not two layers: the glass bends the water behind it, and the light in it falls on the water around it.

export const COMPOSITE_UNIFORMS = [
  "uImage",
  "uShape",
  "uRes",
  "uGrainSeed",
  "uRects",
  "uFeather",
  "uPx",
  "uTime",
  "uMark",
  "uBand",
  "uLit",
  "uRipple",
  "uLight",
] as const;

export function buildCompositeFragmentShader(t: LongExposureTuning): string {
  const f = glslFloat;
  return `${PRECISION}${tuningDefines(t)}
varying vec2 vUv;
uniform sampler2D uImage;
uniform highp sampler2D uShape; // the mark's distance field (markShape in heroMark.ts); lowp, the default, would lose its low byte
uniform vec2 uRes;
uniform vec2 uGrainSeed;
uniform vec4 uRects[LX_RECT_SLOTS];
uniform float uFeather;
uniform float uPx;    // drawing-buffer pixels in a CSS pixel
uniform float uTime;
uniform vec3 uMark;   // the mark's top-left corner in buffer pixels (y down), and buffer pixels in a mark unit; 0 means no mark
uniform vec4 uBand;   // the light: tail, head, how full the bridge is, how far the stream has run
uniform vec4 uLit;    // how much of the first block, the bridge and the second block is lit, and the flash
uniform float uRipple; // seconds since the light landed
uniform vec2 uLight;  // where the key light leans, from the pointer

const vec2 BOX = vec2(${f(MARK_BOX.width)}, ${f(MARK_BOX.height)});
const float WALL_L = ${f(BRIDGE.left)};
const float WALL_R = ${f(BRIDGE.right)};
const float PAD = ${f(SHAPE.pad)};
const float RANGE = ${f(SHAPE.range)};
const vec3 EMBER = vec3(1.0, 0.42, 0.13);

${HASH}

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

float value(vec2 p) {
  vec2 i = floor(p);
  vec2 f = p - i;
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash12(i), hash12(i + vec2(1.0, 0.0)), f.x), mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), f.x), f.y);
}

// The water at a point in buffer pixels, y down.
float waterAt(vec2 p) {
  return texture2D(uImage, vec2(p.x, uRes.y - p.y) / uRes).r;
}

// The mark's signed distance at a point in mark units: negative inside.
float shapeAt(vec2 m) {
  vec4 s = texture2D(uShape, (m + PAD) / (BOX + 2.0 * PAD));
  return ((s.r * 65280.0 + s.g * 255.0) / 65535.0 - 0.5) * 2.0 * RANGE;
}

float boxAt(vec2 m, vec2 lo, vec2 hi) {
  return length(max(max(lo - m, m - hi), 0.0));
}

// How brightly a lit box shines on a point beside it.
float spill(float d, float reach) {
  float k = 1.0 / (1.0 + d / reach);
  return k * k * k;
}

// Light in the bridge: streaks in thin lanes, each with a bright head and a tail behind it.
float streaks(vec2 m, float lane, float period, float pace, float full, float seed) {
  float row = floor(m.y / lane);
  float r = hash12(vec2(row, seed));
  float run = (m.x - uBand.w * pace * (0.75 + 0.5 * r)) / period + r * 31.0;
  float id = floor(run);
  float along = fract(run);
  float on = step(hash12(vec2(row * 1.7 + seed, id)), full);
  float across = 1.0 - abs(fract(m.y / lane) * 2.0 - 1.0);
  return on * pow(along, 3.0) * smoothstep(1.0, 0.97, along) * smoothstep(0.0, 0.7, across);
}

// The colour of light by how hot it is: embers, amber, then the logo's own white.
vec3 heatAt(float h) {
  vec3 c = mix(vec3(0.05, 0.012, 0.006), vec3(0.62, 0.15, 0.03), smoothstep(0.0, 0.24, h));
  c = mix(c, vec3(1.0, 0.46, 0.16), smoothstep(0.18, 0.44, h));
  c = mix(c, vec3(1.0, 0.8, 0.6), smoothstep(0.4, 0.66, h));
  return mix(c, vec3(1.0, 0.985, 0.955), smoothstep(0.6, 0.92, h));
}

void main() {
  vec2 frag = floor(gl_FragCoord.xy);
  vec2 p = vec2(frag.x + 0.5, uRes.y - frag.y - 0.5);
  float has = step(0.0001, uMark.z);
  float unit = max(uMark.z, 0.0001);
  vec2 m = (p - uMark.xy) / unit;

  // The ripple: one ring in the water, out from the block the light landed in, flattened as a ring on a surface is.
  vec2 centre = vec2(0.5 * (WALL_R + BOX.x), BOX.y * 0.5);
  vec2 away = (m - centre) * vec2(1.0, 1.7);
  float dist = length(away) + 0.001;
  float since = max(uRipple, 0.0);
  float ring = (dist - since * 230.0) / (16.0 + since * 22.0);
  float wave = has * step(0.0, uRipple) * exp(-ring * ring) * exp(-since * 1.1);
  vec2 bend = away / dist * wave * sin(ring * 3.0) * 16.0 * unit;

  float g = waterAt(p + bend);

  // Near-black at the sides, the top (the header's links are over it) and most of all the bottom, which the horizon goes on from.
  vec2 at = p / uRes;
  float css = p.y / uPx;
  float side = smoothstep(0.0, 0.2, min(at.x, 1.0 - at.x));
  float keep = mix(0.1, 1.0, side) * (1.0 - smoothstep(0.62, 0.97, at.y));
  keep *= 1.0 - 0.64 * (1.0 - smoothstep(40.0, 170.0, css));

  // Darker water behind the copy, so the type sits on near-black. uRects are the copy's boxes in
  // buffer pixels (y down); the darkening is full inside a box and eases out over uFeather past it.
  float dark = 0.0;
  for (int i = 0; i < LX_RECT_SLOTS; i++) {
    vec4 r = uRects[i];
    vec2 d = max(r.xy - p, p - r.zw);
    dark = max(dark, 1.0 - smoothstep(0.0, uFeather, length(max(d, 0.0))));
  }
  keep *= 1.0 - dark * (1.0 - LX_BIAS_FLOOR);
  float wet = g * keep;

  // Film grain: monochrome, one drawing-buffer pixel, lighter and darker. It is soft-light blended, which
  // already moves a tone by tone x (1 - tone): nothing at pure black or white, most in the midtones. The
  // fade-in on top keeps the deep blacks (the water behind the copy) completely clean. uGrainSeed shifts
  // the noise by whole pixels, so a new seed is a new frame of grain and a fixed seed is a still.
  float body = smoothstep(LX_GRAIN_LO, LX_GRAIN_HI, wet);
  float grain = grainAt(frag + uGrainSeed);
  float b = 0.5 + 0.5 * clamp(grain * LX_GRAIN_AMOUNT * body, -1.0, 1.0);
  wet = (1.0 - 2.0 * b) * wet * wet + 2.0 * b * wet;
  vec3 col = vec3(0.0196) + wet;

  if (has > 0.0) {
    // The light on the water. Bright water catches more of it, so the crests pick it up and the troughs stay black.
    float dFrom = boxAt(m, vec2(0.0, 4.0), vec2(WALL_L, BOX.y));
    float dBridge = boxAt(m, vec2(WALL_L, 25.6), vec2(WALL_R, 73.4));
    float dTo = boxAt(m, vec2(WALL_R, 0.0), vec2(430.0, 90.5));
    float reach = 26.0 + uLit.w * 26.0;
    float thrown = uLit.x * spill(dFrom, reach) + uLit.y * spill(dBridge, reach) + uLit.z * (1.0 + uLit.w) * spill(dTo, reach);
    float wide = uLit.x * spill(dFrom, 110.0) + uLit.y * spill(dBridge, 110.0) + uLit.z * (1.0 + 1.4 * uLit.w) * spill(dTo, 110.0);
    float edge = smoothstep(0.0, 0.05, at.y) * (1.0 - smoothstep(0.7, 0.97, at.y));
    float calm = (1.0 - dark * 0.86) * edge;
    vec3 warm = mix(EMBER, vec3(1.0, 0.74, 0.5), clamp(thrown * 0.7, 0.0, 1.0));
    col += warm * calm * (thrown * (0.05 + g * 0.55) + wide * (0.012 + g * g * 0.75));
    col += vec3(1.0, 0.8, 0.62) * wave * calm * (0.05 + g * 0.35) * (0.4 + sin(ring * 3.0) * 0.6);

    if (m.x > -PAD && m.y > -PAD && m.x < BOX.x + PAD && m.y < BOX.y + PAD) {
      float d = shapeAt(m);
      float inside = clamp(0.5 - d * unit, 0.0, 1.0);
      if (inside > 0.0) {
        // The slab's rounded edge, as a normal.
        vec2 slope = vec2(shapeAt(m + vec2(2.5, 0.0)) - shapeAt(m - vec2(2.5, 0.0)), shapeAt(m + vec2(0.0, 2.5)) - shapeAt(m - vec2(0.0, 2.5)));
        slope /= max(length(slope), 0.001);
        float rise = clamp(-d / 13.0, 0.0, 1.0);
        float tilt = (1.0 - rise) * (1.0 - rise);
        vec3 n = normalize(vec3(slope * tilt * 1.5, 1.0));

        // The water through it, bent at the edge, a little differently for each colour.
        vec2 through = -n.xy * 30.0 * unit;
        vec3 glass = vec3(waterAt(p + through * 0.86), waterAt(p + through), waterAt(p + through * 1.16));
        glass = glass * glass * 0.75 + 0.022;

        // Two lights on it: a key that leans with the pointer, and a low warm one from the other side.
        vec3 key = normalize(vec3(uLight, 0.62));
        float shine = pow(max(dot(n, normalize(key + vec3(0.0, 0.0, 1.0))), 0.0), 34.0) * tilt;
        float rim = exp(d / 0.9) * (0.26 + 0.74 * smoothstep(-0.2, 1.0, dot(slope, normalize(uLight))));
        float under = exp(d / 1.6) * smoothstep(0.1, 1.0, -dot(slope, normalize(uLight)));
        glass += shine * 0.5 + rim * 0.62 + under * vec3(0.32, 0.17, 0.09);

        // The light is a long exposure, as the water is: fine threads drawn out along the way it travels.
        float silk = value(vec2(m.x * 0.011 - uTime * 0.42, m.y * 0.16)) * 0.42
                   + value(vec2(m.x * 0.019 - uTime * 0.75 + 7.0, m.y * 0.55)) * 0.33
                   + value(vec2(m.x * 0.03 - uTime * 1.2 + 13.0, m.y * 1.7)) * 0.25;

        // The band. Its two fronts run out along the threads, and the one behind cools slowly.
        float ragged = (value(vec2(3.0, m.y * 0.5 + uTime * 0.2)) + value(vec2(9.0, m.y * 1.5)) * 0.6 + silk) / 1.3 - 1.0;
        float x = m.x - ragged * ${f(FRONT.ragged)};
        float lead = 1.0 - smoothstep(uBand.y - ${f(FRONT.rise)}, uBand.y, x);
        float left = smoothstep(uBand.x - ${f(FRONT.cool[0])}, uBand.x + ${f(FRONT.cool[1])}, x);
        float band = lead * left;
        float bridge = smoothstep(WALL_L - 30.0, WALL_L + 6.0, m.x) * (1.0 - smoothstep(WALL_R - 6.0, WALL_R + 30.0, m.x));
        float full = uBand.z;
        float race = streaks(m, 2.6, 96.0, 1.0, 0.1 + full * 0.8, 3.0)
                   + streaks(m + 1.3, 1.5, 58.0, 0.72, full * 0.75, 17.0) * 0.8
                   + streaks(m + 0.6, 4.1, 150.0, 1.35, full * full, 41.0) * 1.1;
        // The stream runs ahead of the band across the bridge, and out behind it.
        float open = max(band, step(0.001, full) * bridge * (1.0 - smoothstep(uBand.y + 60.0, uBand.y + 150.0, m.x)) * smoothstep(uBand.x - 90.0, uBand.x, m.x));
        float torrent = race * (0.6 + 0.3 * full) + full * full * full * 0.62;

        // How hot each point is. The water still moves in it, it cools from the front back, and the flash takes it all to white.
        float swell = waterAt(p + through * 1.4);
        float age = clamp((uBand.y - m.x) / 480.0, 0.0, 1.0);
        float threads = 0.8 + (silk - 0.5) * 1.15 + swell * 0.2 - 0.1 * age + 0.5 * uLit.w;
        float heat = mix(band * threads, open * torrent * (0.72 + silk * 0.5), bridge);
        vec3 slab = glass * (1.0 - smoothstep(0.0, 0.4, heat)) + heatAt(clamp(heat, 0.0, 1.0)) * smoothstep(0.0, 0.16, heat);
        // Still a slab with light in it: the edge catches.
        slab += (rim * 0.3 + shine * 0.12) * smoothstep(0.1, 0.6, heat);
        slab += grain * 0.012;
        col = mix(col, slab, inside);
      }
      // A thin halo right at the edge, so lit glass bleeds as film does.
      float near = exp(-max(d, 0.0) / 5.0) * (1.0 - inside);
      float here = mix(mix(uLit.x, uLit.y, smoothstep(WALL_L - 14.0, WALL_L + 14.0, m.x)), uLit.z, smoothstep(WALL_R - 14.0, WALL_R + 14.0, m.x));
      col += EMBER * near * here * (0.2 + 0.3 * uLit.w);
    }
  }

  // Roll the brightest light off softly, then a hair of static dither so smooth ramps never band on 8-bit output.
  col = min(col, vec3(1.0));
  col += (hash12(frag + 91.7) - 0.5) / 255.0;
  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;
}
