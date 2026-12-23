import { describe, expect, it } from "vitest";
import { HYPHER_MARK_PATH } from "../hypherMarkPath";
import { distanceTo, markEdges, markFrame, OPENING } from "./heroMark";
import {
  BLUR_UNIFORMS,
  buildBlurFragmentShader,
  buildCompositeFragmentShader,
  buildGlowFragmentShader,
  COMPOSITE_UNIFORMS,
  GLOW_UNIFORMS,
  glslFloat,
  HERO_COLOURS,
  hexLuma,
  LONG_EXPOSURE_TUNING,
  LX_VERTEX_SHADER,
  markGlsl,
  tuningDefines,
} from "./longExposureShader";

const T = LONG_EXPOSURE_TUNING;

describe("the budget", () => {
  it("is capped and small enough", () => {
    expect(T.maxDpr).toBeLessThanOrEqual(1.5);
    // The canvas is the whole window now: this budget, not the card's size, bounds what a 4K or a retina screen draws.
    expect(T.pixelBudget).toBeLessThanOrEqual(2_400_000);
    expect(T.maxFps).toBeLessThanOrEqual(30);
  });
});

describe("film grain tuning", () => {
  it("is low amplitude, a little clumped, and off in deep blacks", () => {
    expect(T.grainAmount).toBeGreaterThan(0);
    expect(T.grainAmount).toBeLessThanOrEqual(0.4); // shimmer, not buzz
    expect(T.grainClump).toBeGreaterThanOrEqual(0);
    expect(T.grainClump).toBeLessThanOrEqual(1);
    const [lo, hi] = T.grainFadeIn;
    expect(lo).toBeGreaterThan(0);
    expect(hi).toBeGreaterThan(lo);
    expect(hi).toBeLessThanOrEqual(0.5);
  });

  it("is a #define per value", () => {
    const d = tuningDefines({ ...T, grainAmount: 0.2, grainClump: 0.5, grainFadeIn: [0.1, 0.4] });
    expect(d).toContain("#define LX_GRAIN_AMOUNT 0.2\n");
    expect(d).toContain("#define LX_GRAIN_CLUMP 0.5\n");
    expect(d).toContain("#define LX_GRAIN_LO 0.1\n");
    expect(d).toContain("#define LX_GRAIN_HI 0.4\n");
    expect(d).not.toMatch(/SPECKLE/);
  });
});

describe("glslFloat", () => {
  it("always writes a decimal point", () => {
    expect(glslFloat(0)).toBe("0.0");
    expect(glslFloat(2)).toBe("2.0");
    expect(glslFloat(0.25)).toBe("0.25");
    expect(glslFloat(1 / 3)).toBe("0.333333");
  });

  it("parenthesises negatives so `-NAME` never becomes `--`", () => {
    expect(glslFloat(-1)).toBe("(-1.0)");
    expect(glslFloat(-0.5)).toBe("(-0.5)");
  });

  it("never writes an exponent, and rounds float noise away", () => {
    expect(glslFloat(Math.sin(Math.PI))).toBe("0.0"); // 1.2e-16
    expect(glslFloat(1e-9)).toBe("0.0");
    expect(glslFloat(123456.5)).toBe("123456.5");
  });

  it("rejects values GLSL cannot hold", () => {
    expect(() => glslFloat(Number.NaN)).toThrow();
    expect(() => glslFloat(Number.POSITIVE_INFINITY)).toThrow();
  });
});

describe("palette", () => {
  it("reads a greyscale colour as its luminance", () => {
    expect(hexLuma("#000000")).toBe(0);
    expect(hexLuma("#fff")).toBeCloseTo(1, 6);
    expect(hexLuma("#7A7A7A")).toBeCloseTo(122 / 255, 6);
    expect(() => hexLuma("nope")).toThrow();
  });
});

describe("tuning defines", () => {
  const defines = tuningDefines(T);
  const lines = defines.split("\n");

  it("is one #define per line, with float literals (and ints where an int is needed)", () => {
    expect(lines.length).toBeGreaterThan(4);
    for (const line of lines) expect(line).toMatch(/^#define LX_[A-Z_]+ (\(-\d+\.\d+\)|\d+\.\d+|\d+)$/);
    expect(defines).not.toMatch(/undefined|NaN|Infinity|e[+-]?\d/);
  });

  it("changes with the tuning", () => {
    expect(tuningDefines({ ...T, bias: { ...T.bias, floor: 0.5 } })).toContain("#define LX_BIAS_FLOOR 0.5\n");
    expect(tuningDefines(T)).toMatch(/#define LX_RECT_SLOTS \d+$/); // an int: it bounds a loop
  });
});

const passes = [
  { name: "composite", src: buildCompositeFragmentShader(T), uniforms: COMPOSITE_UNIFORMS },
  { name: "glow", src: buildGlowFragmentShader(), uniforms: GLOW_UNIFORMS },
  { name: "blur", src: buildBlurFragmentShader(), uniforms: BLUR_UNIFORMS },
] as const;

describe.each(passes)("$name fragment shader", ({ src, uniforms }) => {
  it("is fully interpolated", () => {
    expect(src).not.toMatch(/undefined|NaN|\$\{|PLACEHOLDER/);
  });

  it("asks for highp floats and uses GLSL ES 1.00 only", () => {
    expect(src.startsWith("precision highp float;")).toBe(true);
    expect(src).not.toMatch(/#version|texelFetch|\bin\s+vec|\bout\s+vec|layout\s*\(/);
  });

  it("balances braces and parentheses, and has one main", () => {
    const code = src.replace(/\/\/.*$/gm, ""); // comments may hold a lone bracket, like "[0, 1)"
    expect((code.match(/\{/g) ?? []).length).toBe((code.match(/\}/g) ?? []).length);
    expect((code.match(/\(/g) ?? []).length).toBe((code.match(/\)/g) ?? []).length);
    expect((code.match(/\[/g) ?? []).length).toBe((code.match(/\]/g) ?? []).length);
    expect((code.match(/void main\(\)/g) ?? []).length).toBe(1);
  });

  it("declares every uniform the renderer sets, and nothing it does not", () => {
    for (const name of uniforms) expect(src).toMatch(new RegExp(`uniform (?:highp )?\\w+ ${name}(\\[\\w+\\])?;`));
    const declared = [...src.matchAll(/uniform (?:highp )?\w+ (\w+)(?:\[\w+\])?;/g)].map((m) => m[1]).sort();
    expect(declared).toEqual([...uniforms].sort());
  });

  it("defines every LX_ name before it is used", () => {
    const defined = new Set([...src.matchAll(/^#define (LX_\w+) /gm)].map((m) => m[1]));
    const lastDefine = src.lastIndexOf("#define LX_");
    const used = [...src.matchAll(/\bLX_[A-Z_]+\b/g)].filter((m) => m.index > lastDefine).map((m) => m[0]);
    for (const name of used) expect(defined.has(name), name).toBe(true);
  });

  it("only loops to constant bounds", () => {
    for (const m of src.matchAll(/for \(([^)]*)\)/g)) expect(m[1]).toMatch(/^int \w+ = -?\d+; \w+ <=? (\d+|LX_[A-Z_]+); \w+\+\+$/);
  });
});

describe("the mark's outline in the shader", () => {
  // It is written in plain numbers so that its own text runs here: the declarations are all that differ.
  const script = markGlsl()
    .replace(/^float (\w+)\(([^)]*)\) \{/gm, (_, name, args) => `function ${name}(${args.replace(/float /g, "")}) {`)
    .replace(/^(\s*)(?:float|bool) (\w+) =/gm, "$1let $2 =")
    .replace(/\b(sqrt|min|max|abs)\(/g, "Math.$1(");
  const markAt = new Function(`${script}\nreturn markAt;`)() as (x: number, y: number) => number;
  const edges = markEdges(HYPHER_MARK_PATH, 24);

  it("is the supplied path's, to a fiftieth of a unit, near the edge and at every corner", () => {
    let worst = 0;
    for (let y = -6; y < 100; y += 0.7) {
      for (let x = -6; x < 452; x += 0.7) {
        const exact = distanceTo(edges, x, y);
        if (Math.abs(exact) < 3) worst = Math.max(worst, Math.abs(markAt(x, y) - exact));
      }
    }
    expect(worst).toBeLessThan(0.02);
  });

  it("knows inside from outside everywhere on the card", () => {
    // One assertion for all 135,000 points: one each took most of the test's five seconds, and timed out on a busy machine.
    const wrong: string[] = [];
    for (let y = -300; y < 700; y += 3.1) {
      for (let x = -400; x < 900; x += 3.1) {
        const exact = distanceTo(edges, x, y);
        if (Math.abs(exact) > 0.05 && markAt(x, y) < 0 !== exact < 0) wrong.push(`${x},${y}`);
      }
    }
    expect(wrong).toEqual([]);
  });
});

describe("pass contracts", () => {
  const [composite] = passes;

  it("composite: grain is film grain, not speckle, and moves by its seed alone", () => {
    expect(composite.src).not.toMatch(/speck|SPECKLE/i);
    expect(composite.src).toContain("uniform vec2 uGrainSeed;");
    expect(composite.src).toContain("grainAt(frag + uGrainSeed)");
  });

  it("composite: grain deviates both ways (zero-mean, triangular) and is soft-light blended", () => {
    expect(composite.src).toContain("hash12(p) + hash12(p + 61.7) - 1.0");
    expect(composite.src).toMatch(/col = \(1\.0 - 2\.0 \* b\) \* col \* col \+ 2\.0 \* b \* col;/);
    // b sits at 0.5 (no change) and moves by a signed amount
    expect(composite.src).toMatch(/float b = 0\.5 \+ 0\.5 \* clamp\(grain, -1\.0, 1\.0\);/);
  });

  it("composite: grain fades in with luminance, so deep blacks stay clean", () => {
    expect(composite.src).toMatch(/float grain = grainAt\([^;]*\* LX_GRAIN_AMOUNT \* smoothstep\(LX_GRAIN_LO, LX_GRAIN_HI, tone\)/);
    // the grain is applied after the copy is darkened, so what is behind the type is in the clean range
    expect(composite.src.indexOf("float keep =")).toBeLessThan(composite.src.indexOf("float grain ="));
  });

  it("composite: the copy boxes darken the picture", () => {
    expect(composite.src).toContain("uniform vec4 uRects[LX_RECT_SLOTS];");
    expect(composite.src).toMatch(/float keep = [^;]*\(1\.0 - dark \* \(1\.0 - LX_BIAS_FLOOR\)\)/);
    // Everything that lights the room is held down by it: the waves outside the mark, and the light on the wall and the floor.
    for (const light of [/light = wave [^;]*\* keep\b/, /mix\(wall \* keep, [^;]*\* shown, onFloor\);/, /float shown = [^;]*\(1\.0 - dark \* \(1\.0 - LX_BIAS_FLOOR\)\)/]) expect(composite.src).toMatch(light);
    // The mark is lit itself. It rests clear of the copy, but close up it can reach it, and gives way.
    expect(composite.src).toMatch(/mark \*= 1\.0 - dark \* min\(1\.0, \(uView\.z - 1\.0\) \* [\d.]+\) \* 0\.9\d*;/);
  });

  it("composite: light passes through the mark in greens over deep blue, never black, and is brightest where the work is", () => {
    expect(composite.src).toContain("vec3 col = leafAt(light)");
    expect(composite.src).toContain("float wave = corona(when, lane);");
    // The light goes the way the work goes, from the first half to the second.
    expect(composite.src).toMatch(/float x = \(along - t \* [\d.]+\) \* [\d.]+;/);
    expect(composite.src).toContain("vec3 mark = leafAt(lum);");
    const [idle, active, yours] = /float ground = mix\(([\d.]+), mix\(([\d.]+), ([\d.]+), uHere\.w\), here\);/.exec(composite.src)!.slice(1).map(Number);
    const [idleCrest, activeCrest, yourCrest] = /float crest = mix\(([\d.]+), mix\(([\d.]+), ([\d.]+), uHere\.w\), here\);/.exec(composite.src)!.slice(1).map(Number);
    // The gaps are deep, so the streamers stand out, and what shows there is the ramp's first stop: a blue you can see, not black.
    for (const g of [idle, active, yours]) expect(g).toBeLessThanOrEqual(0.1);
    const [r, g, b] = [1, 3, 5].map((at) => parseInt(HERO_COLOURS.light[0].slice(at, at + 2), 16));
    expect(b).toBeGreaterThanOrEqual(0x40);
    expect(b).toBeGreaterThan(2 * Math.max(r, g));
    // White starts at 0.74 on the ramp and is full at 1: at rest there is hardly any, and even the brightest crest stops short of it.
    expect(idle + idleCrest).toBeLessThanOrEqual(0.8);
    for (const top of [active + activeCrest, yours + yourCrest]) {
      expect(top).toBeGreaterThan(0.94);
      expect(top).toBeLessThan(1);
    }
  });

  it("the light runs from its shadow to its crest without a step back, so the picture reads the same without its hues", () => {
    for (const stops of Object.values(HERO_COLOURS)) {
      const lumas = stops.map(hexLuma);
      expect(lumas).toEqual([...lumas].sort((a, b) => a - b));
      expect(lumas[0]).toBeLessThan(0.1);
      expect(lumas[4]).toBeGreaterThan(0.85);
    }
  });

  it("composite: all of the river answers to its level, so it goes quiet once the mark is drawn", () => {
    expect(composite.src).toMatch(/light = wave \* built \* uExposure\.y/);
    expect(markFrame(OPENING.settle + 0.6).river).toBe(0);
  });

  it("composite: the waves are outside and the streamers inside, once each, and nothing finer is laid over them", () => {
    expect(composite.src.match(/ribbons\(/g)).toHaveLength(2); // where it is defined, and outside
    expect(composite.src.match(/corona\(/g)).toHaveLength(2); // where it is defined, and inside
    expect(composite.src.match(/noise\(vec2/g)).toHaveLength(3); // defined, and the floor's two slow ripples
  });

  it("composite: the camera turns the picture and not the screen: grain, copy and header stay where they are", () => {
    expect(composite.src.match(/uView/g)!.length).toBeGreaterThan(3);
    for (const [name, line] of [
      ["header and sides", /vec2 at = p \/ uRes;/],
      ["copy", /vec2 d = max\(r\.xy - p, p - r\.zw\);/],
      ["grain", /grainAt\(frag \+ uGrainSeed\)/],
    ] as const) expect(composite.src, name).toMatch(line);
    // Current and mark are both read at the resting place, so nothing swims.
    expect(composite.src).toMatch(/vec2 m = \(rest - uMark\.xy\) \/ uMark\.z;/);
  });

  it("every pass shares one vertex shader that feeds vUv", () => {
    expect(LX_VERTEX_SHADER).toContain("attribute vec2 aPos;");
    expect(LX_VERTEX_SHADER).toContain("varying vec2 vUv;");
    for (const p of passes) expect(p.src).toContain("varying vec2 vUv;");
  });
});
