import { describe, expect, it } from "vitest";
import { buildDitherFragmentShader, DITHER_LAYERS, DITHER_TUNING, DITHER_UNIFORMS, GUARD_SLOTS } from "./ditherFieldShader";

describe("fragment shader source", () => {
  const src = buildDitherFragmentShader(DITHER_TUNING, DITHER_LAYERS);

  it("is fully interpolated", () => {
    expect(src).not.toMatch(/undefined|NaN|\$\{|PLACEHOLDER/);
  });

  it("defines every tuning value as a float literal (and the guard size as an int)", () => {
    expect(src).toContain(`#define GUARD_SLOTS ${GUARD_SLOTS}\n`);
    const defines = (src.match(/^#define \w+ .+$/gm) ?? []).filter((l) => !l.startsWith("#define GUARD_SLOTS"));
    expect(defines.length).toBeGreaterThan(10);
    for (const line of defines) expect(line).toMatch(/^#define \w+ -?\d+(\.\d+)?$/);
  });

  it("declares every uniform the component sets, and the guard array", () => {
    for (const name of DITHER_UNIFORMS) expect(src).toMatch(new RegExp(`uniform \\w+ ${name};`));
    expect(src).toMatch(/uniform vec4 uGuard\[GUARD_SLOTS\];/);
  });

  it("places every define before first use", () => {
    expect(src.indexOf("#define GUARD_SLOTS")).toBeLessThan(src.indexOf("uniform vec4 uGuard"));
  });

  it("calls markLayer once per layer", () => {
    const calls = src.match(/= max\((ink|paper), markLayer\(/g) ?? [];
    expect(calls.length).toBe(DITHER_LAYERS.length);
  });

  it("balances braces and has one main", () => {
    expect((src.match(/\{/g) ?? []).length).toBe((src.match(/\}/g) ?? []).length);
    expect((src.match(/void main\(\)/g) ?? []).length).toBe(1);
  });
});

describe("layers", () => {
  it("lists ink layers before paper layers, with sane windows", () => {
    const firstPaper = DITHER_LAYERS.findIndex((l) => l.paper);
    expect(firstPaper).toBeGreaterThan(0);
    expect(DITHER_LAYERS.slice(firstPaper).every((l) => l.paper)).toBe(true);
    for (const l of DITHER_LAYERS) {
      expect(l.rise[0]).toBeLessThan(l.rise[1]);
      if (l.fall) expect(l.fall[0]).toBeLessThan(l.fall[1]);
      expect(l.seg[0]).toBeLessThanOrEqual(l.seg[1]);
      expect(l.p).toBeGreaterThan(0);
      expect(l.p).toBeLessThanOrEqual(1);
      expect(l.pitch).toHaveLength(4);
    }
  });

  it("has marks of every size: bars, blocks, crosses, dots and streaks", () => {
    const kinds = new Set(DITHER_LAYERS.filter((l) => !l.paper).map((l) => l.kind));
    expect([...kinds].sort()).toEqual(["bar", "block", "cross", "dot", "streak"]);
  });
});
