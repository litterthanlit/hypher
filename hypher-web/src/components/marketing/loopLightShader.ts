import { glslFloat } from "./longExposureShader";
import { MARGIN, PARTS } from "./loopStory";

// GLSL for the mark's old screen and the line round it (loopLight.ts). WebGL1.
//
// The screen shows the cells of loopStory.ts the way a black-and-white tube would. A beam draws them in fine lines, and a bright line is a fatter
// one. The light falls on a mask of small slots, spreads inside the glass, and is a little weaker toward the edge of the tube. When a cell opens,
// its lines close and it is solid.
//
// The line is a ribbon along the outline that knows how far along it each point is, so glints can run on it.

/** The cells' texture: one texel a cell, brightness in red and size in green. The bridge's rows sit beside the rows of the blocks they meet. */
export const GRID = { across: PARTS.reduce((sum, part) => sum + part.cells[0], 0), down: 9, bridgeRow: 2 } as const;
/** Sizes go a little over 1, and a texel holds 0 to 1. */
export const SIZE_RANGE = 1.1;

const PRECISION = `precision highp float;
`;

const HASH = `float hash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
`;

export const SCREEN_VERTEX_SHADER = `attribute vec2 aPos;
void main() {
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

export const SCREEN_UNIFORMS = ["uCells", "uShape", "uRes", "uScale", "uPitch", "uTip", "uTipLight", "uOn", "uGone", "uBeat", "uSeed"] as const;

const f = glslFloat;
const [first, bridge, second] = PARTS;
/** Where in the texture a point of one part of the mark is, in cells. A scan line that begins just over a part still belongs to its first row. */
const place = (part: (typeof PARTS)[number], column: number, row: number) => {
  const [across, down] = part.cells;
  const inPart = `(at - vec2(${f(part.from[0])}, ${f(part.from[1])})) * vec2(${f(across / (part.to[0] - part.from[0]))}, ${f(down / (part.to[1] - part.from[1]))})`;
  return `clamp(${inPart}, vec2(0.001), vec2(${f(across - 0.001)}, ${f(down - 0.001)})) + vec2(${f(column)}, ${f(row)})`;
};

export const SCREEN_FRAGMENT_SHADER = `${PRECISION}
uniform sampler2D uCells;
uniform sampler2D uShape;   // the mark in red, and the mark out of focus in green
uniform vec2 uRes;
uniform float uScale;       // pixels to one of the mark's units
uniform float uPitch;       // pixels from one scan line to the next
uniform vec2 uTip;
uniform float uTipLight;
uniform float uOn;
uniform float uGone;
uniform float uBeat;
uniform float uSeed;

const vec2 GRID = vec2(${f(GRID.across)}, ${f(GRID.down)});

${HASH}
vec2 place(vec2 at) {
  if (at.x < ${f(bridge.from[0])}) return ${place(first, 0, 0)};
  if (at.x < ${f(second.from[0])}) return ${place(bridge, first.cells[0], GRID.bridgeRow)};
  return ${place(second, first.cells[0] + bridge.cells[0], 0)};
}

float light(vec2 cell) {
  return texture2D(uCells, cell / GRID).r;
}

void main() {
  vec2 px = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y);
  vec2 at = px / uScale - ${f(MARGIN)};
  vec2 shape = texture2D(uShape, px / uRes).rg;

  // The tip's light in the air and on the glass.
  float far = length(at - uTip) / ${f(MARGIN)};
  float air = max(0.0, 1.0 - far);
  float colour = 0.13 * uTipLight * air * air * air * (1.0 - 0.5 * shape.r);
  if (shape.r <= 0.0) {
    colour += (hash(px + uSeed) - 0.5) / 255.0 * step(0.002, colour);
    gl_FragColor = vec4(vec3(colour), 0.0);
    return;
  }

  // The beam reads the picture along the middle of each scan line. No two lines begin at quite the same place.
  float line = floor(px.y / uPitch);
  float across = (px.y / uPitch - line) - 0.5;
  float shake = (hash(vec2(line, uSeed)) - 0.5) * 0.22;
  vec2 cell = place(vec2(at.x + shake, (line + 0.5) * uPitch / uScale - ${f(MARGIN)}));
  vec4 texel = texture2D(uCells, (floor(cell) + 0.5) / GRID);
  float bright = texel.r;
  float size = texel.g * ${f(SIZE_RANGE)};
  vec2 off = abs(fract(cell) - 0.5) - 0.5 * size;
  float soft = 0.06 * uPitch / uScale;
  float open = smoothstep(0.72, 1.0, size) * (1.0 - uGone);
  float signal = bright * mix((1.0 - smoothstep(-0.055, 0.055, off.x)) * (1.0 - smoothstep(-soft, soft, off.y)), 1.0, open);

  // Snow, on the lit parts most, and the bar that rolls down a screen that is being filmed.
  float snow = hash(vec2(floor(px.x / uPitch * 1.5), line) + uSeed * 3.1) - 0.5;
  signal *= 1.0 + 0.2 * snow * (1.0 - open);
  float roll = fract(at.y / 150.0 - uBeat * 0.21);
  float bar = 1.0 + 0.16 * smoothstep(0.55, 1.0, roll) * (1.0 - smoothstep(0.985, 1.0, roll)) * (1.0 - open);
  float raster = uOn * (0.045 + 0.025 * snow);

  // One line of it: narrow when dim, wide when bright.
  float drive = signal + raster;
  float width = mix(0.2, 0.36, sqrt(clamp(drive, 0.0, 1.0)));
  float beam = exp(-across * across / (2.0 * width * width));
  // The slots in the mask, every other column half a line lower.
  float slot = max(3.0, floor(uPitch * 0.5 + 0.5));
  float column = floor(px.x / slot);
  float gap = abs(fract(px.x / slot) - 0.5) * 2.0;
  float bridgeOf = abs(fract(px.y / (uPitch * 2.0) + 0.5 * mod(column, 2.0)) - 0.5) * 2.0;
  float mask = 1.0 - 0.42 * smoothstep(0.35, 1.0, gap) - 0.2 * smoothstep(0.75, 1.0, bridgeOf);
  float lit = drive * mix(1.62 * beam * mask, 1.0, open) * bar;

  // Light spreads in the glass, from the cells around as well.
  vec2 here = place(at);
  float halo = 0.28 * light(here)
             + 0.12 * (light(here + vec2(0.9, 0.0)) + light(here - vec2(0.9, 0.0)) + light(here + vec2(0.0, 0.9)) + light(here - vec2(0.0, 0.9)))
             + 0.06 * (light(here + vec2(1.6, 1.3)) + light(here + vec2(-1.6, 1.3)) + light(here + vec2(1.6, -1.3)) + light(here + vec2(-1.6, -1.3)));
  lit += halo * halo * 0.34 * (1.0 - open);

  // The tube: weaker toward its edge, with a thin light on the rim and a soft one across the top of the glass.
  float inside = smoothstep(0.5, 1.0, shape.g);
  lit *= mix(mix(0.62, 1.0, inside), 1.0, open);
  float glass = (0.05 * (1.0 - smoothstep(0.0, 0.3, inside)) + 0.03 * smoothstep(46.0, 0.0, at.y + at.x * 0.03)) * uOn * (1.0 - open);
  colour += min(lit * 0.93, 0.93) + glass;
  colour += (hash(px + 17.0) - 0.5) / 255.0;

  gl_FragColor = vec4(vec3(clamp(colour, 0.0, 1.0)) * shape.r, shape.r * max(0.82 * uOn, open * bright));
}
`;

/** Half the ribbon's width, in the mark's units: the line, and the light close round it. Less where the outline turns: see ribbon(). */
export const RIBBON = 3.6;

export const LINE_VERTEX_SHADER = `attribute vec4 aAt; // x, y, how far to which side, how far along
attribute vec2 aOut;
uniform vec2 uRes;
uniform float uScale;
varying vec2 vAt;
varying float vSide;
varying float vAlong;
void main() {
  vAt = aAt.xy + aOut * aAt.z;
  vSide = aAt.z;
  vAlong = aAt.w;
  vec2 clip = (vAt + ${f(MARGIN)}) * uScale / uRes * 2.0 - 1.0;
  gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
}
`;

export const LINE_UNIFORMS = ["uRes", "uScale", "uWidth", "uTip", "uTipLight", "uLine", "uDrawn", "uBeat"] as const;

export const LINE_FRAGMENT_SHADER = `${PRECISION}
uniform float uScale;
uniform float uWidth;       // half the line, in pixels
uniform vec2 uTip;
uniform float uTipLight;
uniform float uLine;
uniform float uDrawn;
uniform float uBeat;
varying vec2 vAt;
varying float vSide;
varying float vAlong;

${HASH}
float wander(float x, float row) {
  float i = floor(x);
  float n = x - i;
  n = n * n * (3.0 - 2.0 * n);
  return mix(hash(vec2(i, row)), hash(vec2(i + 1.0, row)), n);
}

void main() {
  float off = abs(vSide) * uScale;
  float core = 1.0 - smoothstep(uWidth - 0.6, uWidth + 0.6, off);
  float near = exp(-abs(vSide) * abs(vSide) * 0.55) * smoothstep(${f(RIBBON)}, ${f(RIBBON * 0.6)}, abs(vSide));

  float behind = uDrawn - vAlong;
  float drawn = smoothstep(-0.0008, 0.0008, behind);
  // Two sets of soft glints, one running with the line and one slower against it. Where they meet, it catches the light.
  float glint = wander(vAlong * 190.0 - uBeat * 7.0, 1.0) * wander(vAlong * 74.0 + uBeat * 2.6, 2.0);
  glint = smoothstep(0.22, 0.85, glint);
  float tail = exp(-max(behind, 0.0) * 26.0);
  float head = exp(-max(behind, 0.0) * 150.0);

  float strength = drawn * (uLine * (0.62 + 1.9 * glint) + uTipLight * (tail * (0.55 + 1.5 * glint) + 1.1 * head));
  // The outline still to come, where the tip lights it.
  float reach = max(0.0, 1.0 - length(vAt - uTip) / 120.0);
  strength += (1.0 - drawn) * 0.3 * uTipLight * reach * reach;

  float spill = drawn * (uLine * glint * 0.5 + uTipLight * (0.34 * head + 0.3 * tail * glint));
  gl_FragColor = vec4(vec3(min(1.0, strength) * core + spill * near), 0.0);
}
`;
