// GLSL for the hero dither field. Kept apart from the React component so it is
// easy to read and tune. Everything is plain GLSL ES 1.00 (WebGL1), which also
// compiles on WebGL2 contexts.
//
// What it draws (one fragment per device pixel, 1-bit: ink or nothing):
//   * A row grid. Each row is cut into "segments" of L cells; each segment
//     holds at most one mark: a horizontal bar (3 to L-1 cells wide), a square
//     dot, or a tiny "x". Rows are 6 CSS px tall (one mark = 5 px + 1 px
//     gutter); about one row pair in six is double height for the bigger marks.
//   * Whether a segment is inked comes from a density field compared against
//     an 8x8 Bayer threshold (mixed a little with a hash so it is ordered, not
//     a lattice). Density = stretched fbm noise x a horizontal band, plus a
//     faint sparse floor, minus the void.
//   * The void is a "bridge": two rounded lobes joined by a narrower neck
//     (smooth union), carved around the hero copy. A hard guard rectangle
//     around the copy itself never gets any ink. Void edges fray per segment.
//   * Glitch: rows and small row groups slide sideways for a while, and thin
//     scanline streaks appear in the gutters between rows. All of it changes
//     on slow, per-row staggered clocks, so nothing strobes.
//
// Every number you would want to tune is in DITHER_TUNING below.

export const DITHER_TUNING = {
  // Grid, in CSS px.
  cellW: 3, // horizontal cell; bars are whole numbers of these
  cellH: 6, // row pitch; a mark is cellH - gutter tall
  gutter: 1, // gap left between marks, right and below
  thickRowP: 0.16, // share of row pairs that become one double-height row
  segMinCells: 6, // segment length range in cells (rounded to even)
  segMaxCells: 12,
  rowGroup: 6, // rows that share a segment length, so the dither reads as ordered
  barMinCells: 3,

  // Mark mix.
  dotP: 0.34, // chance a sparse segment is a square dot (fades out as density rises)
  glyphP: 0.1, // chance a segment is an "x" (halved in dense areas)
  slimP: 0.13, // share of bars drawn at about half height
  bayerMix: 0.32, // 0 = pure Bayer threshold, 1 = pure hash threshold

  // Density field.
  grainX: 360, // noise feature length along x (CSS px): horizontal grain
  grainY: 40, // ...and along y
  drift: 0.04, // noise units per second (calm: 0.03 to 0.06)
  sparseBase: 0.075, // scattered marks everywhere
  sparseNoise: 0.1,
  edgeFloor: 0.45, // band strength at the far left/right edges (1 = no falloff)
  bandGain: 1.0,
  bandPower: 2.5, // 2 = gaussian; higher = flatter top, steeper shoulders

  // Void.
  blend: 44, // smooth-union radius between lobes and neck (px)
  fray: 20, // random in/out jitter of the void edge, per segment (px)
  edgeRamp: 40, // marks thin out this far (px) outside the edge...
  edgeThin: 0.78, // ...down to this fraction of their density
  haloWidth: 110, // dense ink hugging the void, fading out over this distance (px)
  haloGain: 0.62, // ...so the void reads as carved out of the mass, in any layout

  // Motion clocks, in seconds.
  reorgPeriod: 45, // a segment re-rolls its mark about this often (staggered)
  glitchPeriod: 11,
  glitchBlockP: 0.045, // share of 4-row groups sliding at any moment
  glitchBlockCells: 12,
  glitchRowP: 0.03,
  streakPeriod: 7,
  streakP: 0.07, // share of rows carrying a streak (before band weighting)
  streakMin: 140,
  streakMax: 780,

  // Pointer.
  pointerRadius: 130,
  pointerPush: 1.35, // density removed at the pointer
} as const;

export type DitherTuning = typeof DITHER_TUNING;

/** Every uniform the fragment shader declares, in the order DitherField sets them. */
export const DITHER_UNIFORMS = [
  "uRes",
  "uSize",
  "uTime",
  "uSeed",
  "uInk",
  "uPointer",
  "uPointerAmt",
  "uBand",
  "uVoidC",
  "uLobeHalf",
  "uLobeX",
  "uNeckHalf",
  "uRadius",
  "uGuardHalf",
  "uGuardR",
] as const;

const num = (n: number): string => (Number.isInteger(n) ? `${n}.0` : String(n));

function defines(t: DitherTuning): string {
  const rows: [string, number][] = [
    ["CW", t.cellW],
    ["CH", t.cellH],
    ["GUT", t.gutter],
    ["THICK_P", t.thickRowP],
    ["SEG_MIN", t.segMinCells],
    ["SEG_MAX", t.segMaxCells],
    ["ROW_GROUP", t.rowGroup],
    ["BAR_MIN", t.barMinCells],
    ["DOT_P", t.dotP],
    ["GLYPH_P", t.glyphP],
    ["SLIM_P", t.slimP],
    ["BAYER_MIX", t.bayerMix],
    ["GRAIN_X", t.grainX],
    ["GRAIN_Y", t.grainY],
    ["DRIFT", t.drift],
    ["SPARSE_BASE", t.sparseBase],
    ["SPARSE_NOISE", t.sparseNoise],
    ["EDGE_FLOOR", t.edgeFloor],
    ["BAND_GAIN", t.bandGain],
    ["BAND_POWER", t.bandPower],
    ["BLEND", t.blend],
    ["FRAY", t.fray],
    ["EDGE_RAMP", t.edgeRamp],
    ["EDGE_THIN", t.edgeThin],
    ["HALO_W", t.haloWidth],
    ["HALO_GAIN", t.haloGain],
    ["REORG_PERIOD", t.reorgPeriod],
    ["GLITCH_PERIOD", t.glitchPeriod],
    ["GLITCH_BLOCK_P", t.glitchBlockP],
    ["GLITCH_BLOCK_CELLS", t.glitchBlockCells],
    ["GLITCH_ROW_P", t.glitchRowP],
    ["STREAK_PERIOD", t.streakPeriod],
    ["STREAK_P", t.streakP],
    ["STREAK_MIN", t.streakMin],
    ["STREAK_MAX", t.streakMax],
    ["POINTER_R", t.pointerRadius],
    ["POINTER_PUSH", t.pointerPush],
  ];
  return rows.map(([k, v]) => `#define ${k} ${num(v)}`).join("\n");
}

export const DITHER_VERTEX_SHADER = /* glsl */ `
attribute vec2 aPos;
void main() {
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

export function buildDitherFragmentShader(tuning: DitherTuning = DITHER_TUNING): string {
  return /* glsl */ `
precision highp float;

uniform vec2 uRes;          // drawing buffer size, device px
uniform vec2 uSize;         // canvas size, CSS px
uniform float uTime;        // seconds
uniform float uSeed;
uniform vec4 uInk;          // premultiplied rgba
uniform vec2 uPointer;      // canvas-local CSS px, y down
uniform float uPointerAmt;  // 0..1, eased in JS
uniform vec2 uBand;         // density band: centre y, sigma (CSS px)
uniform vec2 uVoidC;        // void centre (the copy centre)
uniform vec2 uLobeHalf;     // half size of each lobe
uniform float uLobeX;       // lobe centre distance from the void centre
uniform vec2 uNeckHalf;     // half size of the neck
uniform float uRadius;      // lobe corner radius
uniform vec2 uGuardHalf;    // half size of the never-inked guard rectangle
uniform float uGuardR;

${defines(tuning)}

float hash11(float p) {
  p = fract(p * 0.1031);
  p *= p + 33.33;
  p *= p + p;
  return fract(p);
}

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

float fbm(vec2 p) {
  float s = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    s += a * vnoise(p);
    p = p * 2.03 + vec2(17.1, 9.2);
    a *= 0.5;
  }
  return s / 0.9375;
}

// 8x8 Bayer matrix by bit interleave, in (0,1).
float bayer8(vec2 p) {
  p = mod(floor(p), 8.0);
  float x0 = mod(p.x, 2.0);
  float x1 = mod(floor(p.x / 2.0), 2.0);
  float x2 = floor(p.x / 4.0);
  float y0 = mod(p.y, 2.0);
  float y1 = mod(floor(p.y / 2.0), 2.0);
  float y2 = floor(p.y / 4.0);
  float a0 = abs(x0 - y0);
  float a1 = abs(x1 - y1);
  float a2 = abs(x2 - y2);
  float v = 32.0 * a0 + 16.0 * y0 + 8.0 * a1 + 4.0 * y1 + 2.0 * a2 + y2;
  return (v + 0.5) / 64.0;
}

float sdRoundBox(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}

float smin(float a, float b, float k) {
  float h = max(k - abs(a - b), 0.0) / k;
  return min(a, b) - h * h * k * 0.25;
}

// Signed distance to the void: negative inside. Two lobes and a narrower neck,
// smooth-unioned, plus the guard rectangle so the copy is always inside it.
float voidSdf(vec2 p) {
  vec2 q = p - uVoidC;
  float l = sdRoundBox(q + vec2(uLobeX, 0.0), uLobeHalf, uRadius);
  float r = sdRoundBox(q - vec2(uLobeX, 0.0), uLobeHalf, uRadius);
  float n = sdRoundBox(q, uNeckHalf, min(uRadius, uNeckHalf.y) * 0.6);
  float d = smin(smin(l, r, BLEND), n, BLEND);
  float g = sdRoundBox(q, uGuardHalf, uGuardR);
  return min(d, g);
}

float density(vec2 c, float dvRaw) {
  vec2 q1 = vec2(c.x / GRAIN_X, c.y / GRAIN_Y) + vec2(uTime * DRIFT, uTime * DRIFT * 0.35) + uSeed;
  vec2 q2 = vec2(c.x / (GRAIN_X * 3.0), c.y / (GRAIN_Y * 5.0)) + vec2(-uTime * DRIFT * 0.7, uTime * DRIFT * 0.1) + 31.7 + uSeed;
  float n = 0.6 * fbm(q1) + 0.4 * fbm(q2);
  n = smoothstep(0.3, 0.72, n);

  float by = (c.y - uBand.x) / uBand.y;
  float band = exp(-pow(abs(by), BAND_POWER));
  float ux = c.x / uSize.x;
  float xe = smoothstep(0.0, 0.11, ux) * (1.0 - smoothstep(0.89, 1.0, ux));
  band *= mix(EDGE_FLOOR, 1.0, xe) * (0.9 + 0.2 * smoothstep(0.2, 0.9, ux));

  float halo = pow(1.0 - smoothstep(0.0, HALO_W, dvRaw), 1.5);
  float mass = max(BAND_GAIN * band, HALO_GAIN * halo);

  return SPARSE_BASE + SPARSE_NOISE * n + mass * (0.5 + 0.9 * n);
}

void main() {
  float scale = uRes.x / uSize.x;
  vec2 p = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y) / scale; // CSS px, y down

  // Hard guard: no ink on or near the copy, ever.
  if (sdRoundBox(p - uVoidC, uGuardHalf, uGuardR) < 0.0) {
    gl_FragColor = vec4(0.0);
    return;
  }

  // ---- row ----
  float pair = floor(p.y / (2.0 * CH));
  float thick = step(hash11(pair * 1.713 + uSeed * 0.37 + 41.0), THICK_P);
  float rowH = CH * (1.0 + thick);
  float thinRow = floor(p.y / CH);
  float row = mix(thinRow, pair + 4096.0, thick);
  float rowTop = mix(thinRow * CH, pair * 2.0 * CH, thick);
  float ly = p.y - rowTop;
  float markH = rowH - GUT;

  // Segment length is shared by a group of rows (ordered look); each row sits
  // on one of two interleaved lattices (brick offset).
  float grp = mix(floor(thinRow / ROW_GROUP), floor(pair / 3.0) + 900.0, thick);
  float Lbase = SEG_MIN + 2.0 * floor(hash11(grp * 0.731 + uSeed) * (floor((SEG_MAX - SEG_MIN) * 0.5) + 1.0));
  float L = floor(Lbase * (1.0 + 0.5 * thick));
  L = 2.0 * floor(L * 0.5);
  float phase = step(0.5, hash11(row * 1.317 + uSeed + 7.0)) * (L * 0.5);

  // ---- glitch: rows slide sideways for a while, then settle ----
  float blk = floor(row / 4.0);
  float bph = hash11(blk * 2.31 + uSeed + 5.0);
  float bep = floor(uTime / GLITCH_PERIOD + bph);
  float shift = 0.0;
  if (hash21(vec2(blk, bep) + uSeed) < GLITCH_BLOCK_P) {
    shift += floor((hash21(vec2(blk, bep) + 33.7) - 0.5) * 2.0 * GLITCH_BLOCK_CELLS) * CW;
  }
  float rph = hash11(row * 1.91 + uSeed + 13.0);
  float rep = floor(uTime / (GLITCH_PERIOD * 1.4) + rph);
  if (hash21(vec2(row, rep) + uSeed + 71.0) < GLITCH_ROW_P) {
    shift += floor((hash21(vec2(row, rep) + 5.5) - 0.5) * 8.0 + 0.5) * CW;
  }

  // ---- segment ----
  float xs = p.x - shift;
  float cellIdx = floor(xs / CW) + phase;
  float seg = floor(cellIdx / L);
  float segStart = seg * L - phase;
  float lx = xs - segStart * CW;
  vec2 sc = vec2((segStart + L * 0.5) * CW, rowTop + rowH * 0.5); // content space
  vec2 sv = vec2(sc.x + shift, sc.y);                              // where it shows

  float sph = hash21(vec2(seg, row) + uSeed + 19.0);
  float ep = floor(uTime / REORG_PERIOD + sph);
  vec3 sk = vec3(seg, row, ep + uSeed);
  float h1 = hash31(sk);
  float h2 = hash31(sk + vec3(11.7, 3.1, 7.3));
  float h3 = hash31(sk + vec3(5.3, 17.9, 2.9));
  float h4 = hash31(sk + vec3(23.1, 8.8, 13.3));
  float h5 = hash31(sk + vec3(31.7, 2.3, 19.9));

  float ink = 0.0;

  float dvRaw = voidSdf(sv);
  float dens = density(sc, dvRaw);

  // Pointer: marks near it thin out, easing in and out with the pointer.
  float pd = distance(sv, uPointer) / POINTER_R;
  float pf = 1.0 - smoothstep(0.0, 1.0, pd);
  dens -= pf * pf * uPointerAmt * POINTER_PUSH;

  // Void: whole marks are kept or dropped, so the edge frays instead of cutting.
  float dv = dvRaw + (h4 - 0.5) * 2.0 * FRAY;
  dens *= mix(EDGE_THIN, 1.0, smoothstep(0.0, EDGE_RAMP, dv));

  float thr = mix(bayer8(vec2(seg, row)), h1, BAYER_MIX);

  if (dv > 0.0 && dens > thr) {
    float S = markH;
    float pG = GLYPH_P * (1.0 - 0.5 * smoothstep(0.55, 1.0, dens));
    float pD = DOT_P * (1.0 - smoothstep(0.28, 0.9, dens));

    if (h2 < pG) {
      // "x": square glyph, diagonals one pixel wide (three on the big rows)
      float gw = ceil(S / CW);
      float s = floor(h3 * (L - gw + 1.0));
      float u = lx - s * CW;
      if (u >= 0.0 && u < S && ly < S) {
        vec2 g = floor(vec2(u, ly));
        float d = min(abs(g.x - g.y), abs(g.x + g.y - (S - 1.0)));
        ink = step(d, 0.5 + thick);
      }
    } else if (h2 < pG + pD) {
      // square dot
      float gw = ceil(S / CW);
      float s = floor(h3 * (L - gw + 1.0));
      float u = lx - s * CW;
      ink = step(0.0, u) * step(u, S - 0.01) * step(ly, S - 0.01);
    } else {
      // bar
      float fill = clamp(pow(clamp(dens, 0.0, 1.4), 0.7) + (h3 - 0.5) * 0.8, 0.0, 1.0);
      float len = clamp(floor(mix(BAR_MIN, L - 1.0, fill) + 0.5), BAR_MIN, L - 1.0);
      float s = min(floor(h5 * (L - len + 1.0)), L - len);
      float x0 = s * CW;
      float x1 = (s + len) * CW - GUT;
      float slim = step(hash31(sk + vec3(3.9, 29.3, 41.1)), SLIM_P);
      float sh = max(2.0, floor(markH * 0.5 + 0.5));
      float y0 = slim * floor((markH - sh) * 0.5);
      float y1 = mix(markH, y0 + sh, slim);
      ink = step(x0, lx) * step(lx, x1 - 0.01) * step(y0, ly) * step(ly, y1 - 0.01);
    }
  }

  // ---- scanline streaks, in the gutter below a row ----
  float srow = thinRow;
  float yIn = p.y - srow * CH;
  float sph2 = hash11(srow * 2.173 + uSeed + 61.0);
  float sep = floor(uTime / STREAK_PERIOD + sph2);
  vec2 sk2 = vec2(srow, sep + uSeed);
  float sband = exp(-pow(abs((srow * CH - uBand.x) / (uBand.y * 1.3)), BAND_POWER));
  if (hash21(sk2 + 91.3) < STREAK_P * (0.35 + 0.9 * sband)) {
    float sx0 = (hash21(sk2 + 3.7) * 1.2 - 0.1) * uSize.x;
    float slen = mix(STREAK_MIN, STREAK_MAX, pow(hash21(sk2 + 11.3), 2.0));
    float sth = 1.0 + step(0.6, hash21(sk2 + 17.1));
    if (p.x >= sx0 && p.x < sx0 + slen && yIn >= CH - sth) {
      float chunk = floor(p.x / 12.0);
      float broken = step(0.5, hash21(sk2 + 23.9));
      float miss = broken * step(hash21(vec2(chunk, srow) + sep), 0.22);
      float edge = voidSdf(p) + (hash21(vec2(chunk, srow + 5.0)) - 0.5) * FRAY;
      ink = max(ink, (1.0 - miss) * step(0.0, edge));
    }
  }

  gl_FragColor = ink * uInk;
}
`;
}
