import { describe, expect, it } from "vitest";
import { HYPHER_MARK_PATH } from "../hypherMarkPath";
import { distanceTo, markEdges } from "./heroMark";
import {
  BLUR_UNIFORMS,
  buildBlurFragmentShader,
  buildCompositeFragmentShader,
  buildFieldFragmentShader,
  buildGlowFragmentShader,
  buildSmearFragmentShader,
  COMPOSITE_UNIFORMS,
  FIELD_UNIFORMS,
  GLOW_UNIFORMS,
  glslFloat,
  HERO_COLOURS,
  hexLuma,
  LONG_EXPOSURE_TUNING,
  LX_VERTEX_SHADER,
  markGlsl,
  rampGlsl,
  SMEAR_UNIFORMS,
  splitPalette,
  tuningDefines,
} from "./longExposureShader";

const T = LONG_EXPOSURE_TUNING;

describe("owner's settings", () => {
  it("keeps the brand playground values for the look", () => {
    expect(T.palette).toEqual(["#0A0A0A", "#2A2A2A", "#7A7A7A", "#EDEDED"]);
    expect(T.angle).toBe(180);
    expect(T.streak).toBe(0.9);
    expect(T.depth).toBe(0.3);
    expect(T.swirl).toBe(0.25);
    expect(T.scale).toBe(1.2);
    expect(T.foam).toBe(0.7);
    expect(T.detail).toBe(0.35);
    expect(T.contrast).toBe(1.3);
  });

  it("stays calm, capped and small enough for the budget", () => {
    expect(T.loopSeconds).toBeGreaterThanOrEqual(20);
    expect(T.loopSeconds).toBeLessThanOrEqual(30);
    expect(T.maxWorkingSide).toBeLessThanOrEqual(640);
    expect(T.maxDpr).toBeLessThanOrEqual(1.5);
    // The canvas is the whole window now: this budget, not the card's size, bounds what a 4K or a retina screen draws.
    expect(T.pixelBudget).toBeLessThanOrEqual(2_400_000);
    expect(T.maxFps).toBeLessThanOrEqual(30);
    expect(T.licSteps).toBe(12);
    expect(T.fieldScale).toBeGreaterThan(0);
    expect(T.fieldScale).toBeLessThanOrEqual(1);
    expect(T.stillPhase).toBeGreaterThanOrEqual(0);
    expect(T.stillPhase).toBeLessThan(1);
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

  it("uses the tool's rule: with four or more colours the last is foam and the rest the ramp", () => {
    const { ramp, foam } = splitPalette(T.palette);
    expect(ramp).toHaveLength(3);
    expect(ramp[0]).toBeCloseTo(10 / 255, 6);
    expect(ramp[2]).toBeCloseTo(122 / 255, 6);
    expect(foam).toBeCloseTo(237 / 255, 6);
    expect(ramp).toEqual([...ramp].sort((a, b) => a - b)); // deep -> light
  });

  it("with three colours the ramp has two stops", () => {
    expect(splitPalette(["#000", "#888", "#fff"]).ramp).toHaveLength(2);
    expect(() => splitPalette(["#000", "#fff"])).toThrow();
  });

  it("unrolls the ramp into one mix per segment", () => {
    const src = rampGlsl([0.1, 0.2, 0.5]);
    expect(src).toContain("float lxRamp(float tone)");
    expect((src.match(/mix\(/g) ?? []).length).toBe(2);
    expect(src).toContain("* 2.0;"); // maps 0..1 onto two segments
  });
});

describe("tuning defines", () => {
  const defines = tuningDefines(T);
  const lines = defines.split("\n");

  it("is one #define per line, with float literals (and ints where an int is needed)", () => {
    expect(lines.length).toBeGreaterThan(15);
    for (const line of lines) expect(line).toMatch(/^#define LX_[A-Z_]+ (\(-\d+\.\d+\)|\d+\.\d+|\d+)$/);
    expect(defines).not.toMatch(/undefined|NaN|Infinity|e[+-]?\d/);
  });

  it("carries the owner's numbers into the shaders", () => {
    expect(defines).toContain("#define LX_SWIRL 0.25\n");
    expect(defines).toContain("#define LX_FOAM 0.7\n");
    expect(defines).toContain("#define LX_SCALE 1.2\n");
    expect(defines).toContain("#define LX_DEPTH 0.3\n");
    expect(defines).toContain("#define LX_DETAIL 0.35\n");
    expect(defines).toContain("#define LX_CONTRAST 1.3\n");
    expect(defines).toContain("#define LX_LIC_STEPS 12\n"); // an int: it bounds a loop
    expect(defines).toContain("#define LX_DIR_X (-1.0)\n"); // 180 degrees: motion runs along -x
    expect(defines).toContain("#define LX_DIR_Y 0.0\n");
  });

  it("changes with the tuning", () => {
    expect(tuningDefines({ ...T, swirl: 0.5 })).toContain("#define LX_SWIRL 0.5\n");
    expect(tuningDefines({ ...T, angle: 90 })).toContain("#define LX_DIR_X 0.0\n");
  });

  it("gives every seed its own patch of noise", () => {
    expect(tuningDefines({ ...T, seed: 1 })).not.toBe(tuningDefines({ ...T, seed: 2 }));
  });
});

const passes = [
  { name: "field", src: buildFieldFragmentShader(T), uniforms: FIELD_UNIFORMS },
  { name: "smear", src: buildSmearFragmentShader(T), uniforms: SMEAR_UNIFORMS },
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
  const [field, smear, composite] = passes;

  it("field: packs tone and flow direction, on a coarse grid with no grain of its own", () => {
    expect(field.src).toMatch(/gl_FragColor = vec4\(grey, cos\(fa\) \* 0\.5 \+ 0\.5, sin\(fa\) \* 0\.5 \+ 0\.5, 1\.0\);/);
    expect(field.src).toContain("uPhase");
    expect(field.src).toContain("float loopN(");
    expect(field.src).not.toContain("hash12"); // the hairline grain is the smear's: per working pixel, not per coarse one
  });

  it("smear: multiplies hairline grain into every texel it reads, before averaging", () => {
    expect(smear.src).toContain("float hair = 1.0 + (hash12(c + 31.7) - 0.5) * LX_HAIR * (0.15 + vy * 0.85);");
    expect(smear.src).toContain("return vec4(f.r * hair, f.gb * 2.0 - 1.0, 1.0);");
  });

  it("smear: 12 steps each way is a define, clamped to the frame, with triangular weights", () => {
    expect(smear.src).toContain("LX_LIC_STEPS");
    expect(smear.src).toMatch(/clamp\(p \+ cur\.gb \* stepLen \* dir, vec2\(0\.0\), uRes - 0\.01\)/);
    expect(smear.src).toContain("1.0 - float(s) / (steps + 1.0)");
    expect(smear.src).toMatch(/uMaxLen \* \(1\.0 - LX_DEPTH \+ LX_DEPTH \* vy\)/);
  });

  it("smear: one texel fetch per step, reused for both the sample and the next direction", () => {
    const loop = smear.src.slice(smear.src.indexOf("for (int s = 1"), smear.src.indexOf("// Keep some crisp detail"));
    expect((loop.match(/fetch\(/g) ?? []).length).toBe(1);
  });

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
    // the grain is applied after the copy is darkened, so the water behind the type is in the clean range
    expect(composite.src.indexOf("float wet = g *")).toBeLessThan(composite.src.indexOf("float grain ="));
  });

  it("composite: the copy boxes darken the water", () => {
    expect(composite.src).toContain("uniform vec4 uRects[LX_RECT_SLOTS];");
    expect(composite.src).toMatch(/float keep = [^;]*\(1\.0 - dark \* \(1\.0 - LX_BIAS_FLOOR\)\)/);
    // Everything that lights the room is held down by it: the smeared water, the threads over it, and the light on the wall and the floor.
    for (const light of [/float wet = [^;]*\* keep\b/, /float light = [^;]*threads[^;]*\* keep\b/, /mix\(wall \* keep, [^;]*\* shown, onFloor\);/, /float shown = [^;]*\(1\.0 - dark \* \(1\.0 - LX_BIAS_FLOOR\)\)/]) expect(composite.src).toMatch(light);
    // The mark is not water. It rests clear of the copy, but close up it can reach it, and gives way.
    expect(composite.src).toMatch(/mark \*= 1\.0 - dark \* min\(1\.0, \(uView\.z - 1\.0\) \* [\d.]+\) \* 0\.9\d*;/);
  });

  it("composite: has two colours of light and no more, and the warm one only where the work has come to the visitor", () => {
    expect(composite.src).toContain("vec3 col = agentsAt(light)");
    expect(composite.src).toContain("vec3 mark = mix(agentsAt(lum), yoursAt(lum), turned * here);");
    expect(composite.src).toMatch(/float turned = [^;]*uHere\.w/);
    expect(composite.src.match(/yoursAt\(/g)).toHaveLength(2); // where it is defined, and there
  });

  it("each light runs from its shadow to its crest without a step back, so the picture reads the same without its hues", () => {
    for (const stops of Object.values(HERO_COLOURS)) {
      const lumas = stops.map(hexLuma);
      expect(lumas).toEqual([...lumas].sort((a, b) => a - b));
      expect(lumas[0]).toBeLessThan(0.1);
      expect(lumas[4]).toBeGreaterThan(0.9);
    }
  });

  it("composite: all of the river answers to its level, so the water goes quiet once the mark is drawn", () => {
    // Both parts of the light outside the mark: the old water and the threads near it.
    expect(composite.src).toMatch(/wet \*= min\(1\.0, uExposure\.y\)/);
    expect(composite.src).toMatch(/threads \* lit \* uExposure\.y/);
  });

  it("composite: the camera turns the picture and not the screen: grain, copy and header stay where they are", () => {
    expect(composite.src.match(/uView/g)!.length).toBeGreaterThan(3);
    for (const [name, line] of [
      ["header and sides", /vec2 at = p \/ uRes;/],
      ["copy", /vec2 d = max\(r\.xy - p, p - r\.zw\);/],
      ["grain", /grainAt\(frag \+ uGrainSeed\)/],
    ] as const) expect(composite.src, name).toMatch(line);
    // Water, current and mark are all read at the resting place, so nothing swims.
    expect(composite.src).toMatch(/texture2D\(uImage, vec2\(rest\.x, uRes\.y - rest\.y\) \/ uRes\)/);
    expect(composite.src).toMatch(/vec2 m = \(rest - uMark\.xy\) \/ uMark\.z;/);
  });

  it("every pass shares one vertex shader that feeds vUv", () => {
    expect(LX_VERTEX_SHADER).toContain("attribute vec2 aPos;");
    expect(LX_VERTEX_SHADER).toContain("varying vec2 vUv;");
    for (const p of passes) expect(p.src).toContain("varying vec2 vUv;");
  });
});
