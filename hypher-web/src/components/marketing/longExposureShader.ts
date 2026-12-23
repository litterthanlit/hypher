// GLSL for the hero's picture: the Hypher mark as an opening onto slow waves of coloured light, the light it throws on the room, and the
// waves outside it that the page opens with. Plain GLSL ES 1.00 (WebGL1), which also compiles on WebGL2 contexts.
//
//   glow       The mark's light, small, for the room.
//   blur       One way of a Gaussian blur of it. Run four times: a soft copy and a wide one.
//   composite  The picture at canvas resolution: waves, room and mark, darker behind the copy so it stays legible, and film grain: fine,
//              monochrome, soft-light blended and weighted by luminance (none in deep blacks, strongest in the midtones). It re-seeds
//              thirty times a second, and is static when the renderer is handed frame 0 (the still, and reduced motion).
//
// The waves follow the current of heroFlow.ts. They are after Flow, and the light in the mark is after Corona, both in the owner's shader
// editor, Wavr. Their colours are HERO_COLOURS.

import { CHANNEL, CODE, RIVER } from "./heroFlow";
import { MARK_BOX, OPENING, OUTLINE, PASSES, ROOM } from "./heroMark";
import { type BiasConfig } from "./longExposureLayout";

export interface LongExposureTuning {
  // Film grain.
  /**
   * Grain strength, 0..1. A soft-light blend moves a tone by `amount x noise x tone x (1 - tone)`, so in
   * the midtones (tone 0.5) one standard deviation of the noise is about amount x 0.1 of full scale:
   * 0.25 gives roughly +-2% (5 levels of 255) in the midtones, and the strongest grains about +-6%.
   */
  readonly grainAmount: number;
  /** Share of 2 px-correlated noise in the mix, 0..1. 0 is pure per-pixel noise; a little clumping reads as film and buzzes less when it re-seeds every frame. */
  readonly grainClump: number;
  /** Luminance (0..1) where grain starts and where it is fully on. Below the first there is none, so the dark behind the copy stays clean. */
  readonly grainFadeIn: readonly [number, number];

  // Legibility: the picture is darkened behind the measured copy, so the type always sits on near-black.
  readonly bias: BiasConfig;

  // Pipeline.
  /** Canvas pixel ratio cap for pass C. */
  readonly maxDpr: number;
  /**
   * Drawing-buffer pixel budget for pass C. The hero is the whole window now, so this is what bounds the cost on a big or dense
   * screen (4K, or a retina laptop): 2.4 million is about what the inset card drew at 1440 by 900 on a retina screen (2.5 million), so
   * the full-window canvas costs no more than that card did. The waves are soft, under film grain.
   */
  readonly pixelBudget: number;
  /** How many times a second the film grain changes. */
  readonly maxFps: number;
}

export const LONG_EXPOSURE_TUNING: LongExposureTuning = {
  grainAmount: 0.25,
  grainClump: 0.35,
  grainFadeIn: [0.05, 0.3],

  bias: {
    floor: 0.1,
    padPx: 24,
    featherFrac: 0.2,
    slots: 10,
    fallbackBox: [0.03, 0.05, 0.6, 0.68],
  },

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

/** Every tuning value the shaders read, as `#define` lines (one per line, nothing else). */
export function tuningDefines(t: LongExposureTuning): string {
  const f = glslFloat;
  const lines: Array<[string, string]> = [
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

// --- Colour -----------------------------------------------------------------
//
// One light, in many greens: emerald, leaf, yellow-lime and pale lime, with white only as a highlight where the work is. The gaps between
// the streamers go down to a deep blue, which is what the greens glow against. It is blue and not black: the owner has seen both. The mark
// is brightest where the work is, so the picture reads without its hues.

export const HERO_COLOURS = {
  light: ["#081845", "#239052", "#86d048", "#def28c", "#ffffff"],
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

const COLOUR_GLSL = `${rampGlsl5("leafAt", HERO_COLOURS.light)}
`;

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
  vec3 light = mix(leafAt(0.44) * 0.36 * uExposure.x, mix(leafAt(0.56), leafAt(0.68), uHere.w) * 0.9, here);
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

// --- The picture ------------------------------------------------------
//
// The waves that open the page, ribbons(), the room, and the mark, where light passes through in streamers, corona(). Both follow the
// current of heroFlow.ts.
//
// The camera is here too. A pixel is first turned into the place it has when everything is at rest, and all of the picture is read
// there, so the current knows nothing of it. What belongs to the screen (the dark behind the copy, the header's
// fade, the grain) is not turned.

export const COMPOSITE_UNIFORMS = [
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
uniform vec3 uTime;      // seconds into the story, seconds the waves have been running, and seconds since the copy began to come up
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

// Ribbons of light, like silk in a slow current: Flow, from the owner's shader editor, Wavr (packages/core/src/shaders/gradients.glsl).
// They are the level lines of the height across the current, bent by a slow swing and pushed about by noise that was itself pushed about
// twice, so they rise, fold over and slip past each other. w runs along the current and across it, in mark units, so they are drawn
// together through the bridge and open out beyond it. 0 in a trough, 1 on a crest.
float ribbons(vec2 w) {
  float t = uTime.y * 1.6;
  vec2 q = vec2((w.x - t * 8.0) * 0.0036, w.y / 90.0);
  q.y += 0.2 * sin(q.x * 3.4 - t * 0.1) + 0.1 * sin(q.x * 1.3 + t * 0.07 + 2.0);
  vec2 p = q * vec2(1.05, 0.42);
  vec2 bent = vec2(simplex(p + vec2(0.0, t * 0.03)), simplex(p + vec2(5.2, 1.3 - t * 0.026)));
  vec2 folded = vec2(simplex(p + 0.42 * bent + vec2(1.7, 9.2 + t * 0.022)), simplex(p + 0.42 * bent + vec2(8.3, 2.8 - t * 0.019)));
  float h = q.y + 0.25 * simplex(p * 0.9 + 0.34 * folded);
  float level = smoothstep(0.0, 1.0, abs(fract(h * 1.05 + 0.1) * 2.0 - 1.0));
  float burn = smoothstep(-0.6, 0.6, simplex(vec2(q.x * 0.6 + 3.0, h * 0.7 - t * 0.022)));
  return pow(level, 1.4) * (0.62 + 0.38 * burn);
}

// After Corona, in Wavr: light pouring along fine streamers. There they squeeze past the waist of an hourglass; here the bridge is the
// waist, and the light passes through it from the first half to the second. along is the way it has come, lane the streamer it is on.
float corona(float along, float lane) {
  float t = uTime.y;
  float x = (along - t * 30.0) * 0.003;
  float u = lane + 0.16 * simplex(vec2(x * 0.8, lane * 0.6 + t * 0.03));
  float lobe = smoothstep(-0.95, 0.75, simplex(vec2(x, u * 0.75)) + 0.3 * simplex(vec2(x * 1.9 + 3.1, u * 1.7)));
  float broad = 0.5 + 0.5 * simplex(vec2(u * 2.6, x * 0.5 + t * 0.02));
  float fine = 0.5 + 0.5 * simplex(vec2(u * 6.5 + 11.0, x * 0.7 - t * 0.02));
  float streamers = 0.62 * smoothstep(0.1, 0.95, broad) + 0.38 * fine * fine;
  return clamp(lobe * (0.22 + 1.05 * streamers), 0.0, 1.0);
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

  // Near-black at the sides, the top (the header's links are over it) and most of all the bottom, which the horizon goes on from.
  vec2 at = p / uRes;
  float css = p.y / uPx;
  float side = smoothstep(0.0, 0.2, min(at.x, 1.0 - at.x));
  float ends = 1.0 - smoothstep(0.62, 0.97, at.y);
  ends *= 0.2 + 0.8 * smoothstep(48.0, 140.0, css);

  // Darker behind the copy, so the type sits on near-black. uRects are the copy's boxes in
  // buffer pixels (y down); the darkening is full inside a box and eases out over uFeather past it. Between two boxes both count, so
  // no light stands in the gap.
  float clear = 1.0;
  for (int i = 0; i < LX_RECT_SLOTS; i++) {
    vec4 r = uRects[i];
    vec2 d = max(r.xy - p, p - r.zw);
    clear *= smoothstep(0.0, uFeather, length(max(d, 0.0)));
  }
  float dark = 1.0 - clear;
  // The labels sit close under the mark, where the waves should still be seen to run, so they are dimmed less there, and from side to side.
  float dim = 1.0 - smoothstep(0.0, uFeather * 0.7, max(uLabels.x - p.y, p.y - uLabels.y));
  // Until the copy starts to come up (globals.css, .marketing-intro) the picture has the whole card to itself.
  float copy = smoothstep(0.0, ${f(OPENING.hush)}, uTime.z);
  dark *= copy;
  dim *= copy;
  float keep = ends * (1.0 - dark * (1.0 - LX_BIAS_FLOOR)) * (1.0 - 0.85 * dim);

  // The river, while the page opens: the same waves, running round the mark. The crests are lit first.
  float light = 0.0;
  if (uExposure.y > 0.0) {
    vec2 river = riverAt(m);
    vec2 q = vec2(m.x - ${f(RIVER.x)} + river.y, m.y + river.x);
    float wave = ribbons(q);
    float age = uTime.x - (q.x - ${f(river.reached - RIVER.x)}) / ${f(river.rush)} - (1.0 - wave) * ${f(river.late)};
    float built = smoothstep(0.0, 0.5, age) * (1.0 - exp(-max(age, 0.0) / ${f(build)}));
    light = wave * built * uExposure.y * keep * mix(0.3, 1.0, side) * exp(-boxAt(m, vec2(0.0), MARK) / 120.0) * 0.5;
    light = 1.0 - exp(-light); // it never burns out, so the mark is the brightest thing here
  }
  vec3 col = leafAt(light) * smoothstep(0.0, 0.08, light);

  // The room. The wall takes the light that hangs in the air round the opening. The floor is black and wet: it mirrors the opening,
  // more blurred and fainter the nearer it comes, and its slow ripples bend the picture.
  float under = m.y - ${f(ROOM.floor)};
  float onFloor = smoothstep(-0.5, 0.5, under * uMark.z * uView.z);
  float down = max(under, 0.0);
  vec4 r1 = noise(vec2(m.x * 0.012 + uTime.y * 0.05, down * 0.07 - uTime.y * 0.09));
  vec4 r2 = noise(vec2(m.x * 0.02 - uTime.y * 0.06, down * 0.13 - uTime.y * 0.12) + 19.0);
  vec2 slope = (r1.xy - 0.5) * 0.7 + (r2.xy - 0.5) * 0.3;
  vec2 mirror = vec2(${f(MARK_BOX.width / 2)} + (m.x - ${f(MARK_BOX.width / 2)}) / (1.0 + down * 0.0012) + slope.x * (1.5 + down * 0.2), ${f(ROOM.floor)} - down * 0.9 - slope.y * (1.0 + down * 0.7));
  vec3 wetLight = mix(lightAt(uSharp, mirror), lightAt(uSoft, mirror), smoothstep(0.0, 9.0, down));
  wetLight = mix(wetLight, lightAt(uWide, mirror) * 1.7, smoothstep(24.0, 95.0, down));
  wetLight *= (1.25 * exp(-down / 58.0) + 0.12) * (0.8 + 0.4 * r1.z);
  float shown = ends * (1.0 - dark * (1.0 - LX_BIAS_FLOOR)) * (1.0 - 0.58 * dim) * (1.0 - smoothstep(36.0, 76.0, down)); // the phrases stand on the floor, over its light
  vec3 wall = lightAt(uSoft, m) * 0.26 + lightAt(uWide, m) * 0.6;
  wall *= 1.0 - smoothstep(0.12, 0.4, uExposure.y); // the river lights the wall first, and the room takes over as it falls quiet
  col += mix(wall * keep, (wetLight + lightAt(uWide, m) * 0.1) * shown, onFloor);

  float calm = 1.0; // less grain on the mark, whose waves should stay clean
  if (boxAt(m, vec2(0.0), MARK) < 2.0) {
    float d = markAt(m.x, m.y) * uMark.z; // in buffer pixels, at rest
    float inside = clamp(0.5 - d * uView.z, 0.0, 1.0);
    if (inside > 0.0) {
      vec4 bytes = texture2D(uChannel, (m - vec2(${f(CHANNEL.x)}, ${f(CHANNEL.y)})) / vec2(${f(CHANNEL.width * CHANNEL.step)}, ${f(CHANNEL.height * CHANNEL.step)}));
      float lane = pair(bytes.rg, ${f(CODE.thread.low)}, ${f(CODE.thread.span)});
      float when = pair(bytes.ba, ${f(CODE.time.low)}, ${f(CODE.time.span)});
      float reach = when - ${f(light.reached)};
      float wave = corona(when, lane);

      // Light comes in along the waves: the crests lead, so its front is a few soft tongues.
      float since = uTime.x - min(reach / ${f(light.rush)}, ${f(mouth)} + (when - ${f(PASSES.block)}) / ${f(light.beyond)}) - (1.0 - wave) * ${f(light.late)};
      float full = smoothstep(0.0, 0.4, since) * (1.0 - exp(-max(since, 0.0) / ${f(build)}));

      // Where the work is there is more light, and most where it has come to the visitor. Its front and back follow the waves too.
      float apart = 35.0 - 80.0 * wave;
      float here = (1.0 - smoothstep(uHere.y - 110.0, uHere.y, when + apart)) * smoothstep(uHere.x - 40.0, uHere.x + 70.0, when + apart) * uHere.z;
      float ground = mix(0.05, mix(0.05, 0.1, uHere.w), here);
      float crest = mix(0.75, mix(0.94, 0.88, uHere.w), here);
      // Its edge catches a little light.
      float lum = (ground + crest * wave + exp(d / 1.2) * 0.06) * mix(1.0, uExposure.x, 0.25) * full;
      vec3 mark = leafAt(lum);
      // While the camera is close the mark can reach the copy, and gives way to it.
      mark *= 1.0 - dark * min(1.0, (uView.z - 1.0) * 4.0) * 0.92;
      col = mix(col, mark, inside);
      calm = 1.0 - 0.6 * inside;
    }
  }

  // Film grain: monochrome, one drawing-buffer pixel, lighter and darker. It is soft-light blended, which
  // already moves a tone by tone x (1 - tone): nothing at pure black or white, most in the midtones. The
  // fade-in on top keeps the deep blacks (behind the copy) completely clean. uGrainSeed shifts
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
