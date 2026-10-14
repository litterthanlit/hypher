import { describe, expect, it } from "vitest";
import { buildDitherFragmentShader, DITHER_TUNING, DITHER_UNIFORMS } from "./ditherFieldShader";
import {
  bandFor,
  belowCopy,
  computeVoidGeometry,
  fieldHeight,
  guardMargin,
  parseCssColor,
  type Box,
} from "./ditherGeometry";

// Measured on the live page at 1440 wide, and a 390 wide phone.
const DESKTOP_COPY: Box = { x: 368, y: 112, width: 704, height: 379 };
const DESKTOP = { width: 1440, height: 642 };
const PHONE_COPY: Box = { x: 16, y: 88, width: 358, height: 401 };
const PHONE = { width: 390, height: 650 };

describe("computeVoidGeometry", () => {
  it("centres the void on the copy", () => {
    const g = computeVoidGeometry(DESKTOP_COPY, DESKTOP);
    expect(g.center).toEqual([720, 112 + 379 / 2]);
  });

  it("keeps a guard rectangle around the copy that never gets ink", () => {
    for (const [copy, canvas] of [
      [DESKTOP_COPY, DESKTOP],
      [PHONE_COPY, PHONE],
    ] as const) {
      const g = computeVoidGeometry(copy, canvas);
      expect(g.guardHalf[0]).toBeGreaterThanOrEqual(copy.width / 2 + guardMargin(copy));
      expect(g.guardHalf[1]).toBeCloseTo(copy.height / 2 + guardMargin(copy));
    }
  });

  it("holds the frayed void edge off the guard at the neck", () => {
    const g = computeVoidGeometry(DESKTOP_COPY, DESKTOP);
    expect(g.neckHalf[1] - g.guardHalf[1]).toBeGreaterThanOrEqual(DITHER_TUNING.fray * 0.8 - 0.001);
  });

  it("is a bridge: lobes are taller than the neck, and reach past the copy on wide screens", () => {
    const g = computeVoidGeometry(DESKTOP_COPY, DESKTOP);
    expect(g.lobeHalf[1]).toBeGreaterThan(g.neckHalf[1]);
    const outer = g.lobeX + g.lobeHalf[0];
    expect(outer).toBeGreaterThan(g.guardHalf[0]);
    // the neck runs from the centre out to where the lobes start
    expect(g.neckHalf[0]).toBeCloseTo(g.lobeX);
  });

  it("keeps the lobe top edge below the field's top fade", () => {
    const g = computeVoidGeometry(DESKTOP_COPY, DESKTOP);
    const top = g.center[1] - g.lobeHalf[1];
    expect(top).toBeGreaterThanOrEqual(DESKTOP_COPY.y - 96 - 0.001);
    expect(top).toBeGreaterThanOrEqual(40 - 0.001);
  });

  it("never lets the corner radius exceed the shapes it rounds", () => {
    for (const [copy, canvas] of [
      [DESKTOP_COPY, DESKTOP],
      [PHONE_COPY, PHONE],
      [{ x: 0, y: 0, width: 40, height: 30 }, { width: 60, height: 80 }],
    ] as const) {
      const g = computeVoidGeometry(copy, canvas);
      expect(g.radius).toBeGreaterThan(0);
      expect(g.radius).toBeLessThanOrEqual(Math.min(g.lobeHalf[0], g.lobeHalf[1]));
    }
  });

  it("covers the full width on a phone, where the copy nearly fills it", () => {
    const g = computeVoidGeometry(PHONE_COPY, PHONE);
    const cx = g.center[0];
    expect(cx - g.guardHalf[0]).toBeLessThan(0);
    expect(cx + g.guardHalf[0]).toBeGreaterThan(PHONE.width);
  });

  it("leaves room for ink on either side of the copy on a wide screen", () => {
    const g = computeVoidGeometry(DESKTOP_COPY, DESKTOP);
    const edge = g.center[0] - (g.lobeX + g.lobeHalf[0]);
    expect(edge).toBeGreaterThan(200);
  });
});

describe("field extent", () => {
  it("extends below the copy by a bounded amount", () => {
    expect(belowCopy(DESKTOP_COPY)).toBeGreaterThanOrEqual(110);
    expect(belowCopy({ ...DESKTOP_COPY, height: 5000 })).toBe(170);
    expect(fieldHeight(DESKTOP_COPY)).toBe(Math.round(112 + 379 + belowCopy(DESKTOP_COPY)));
  });

  it("puts the dense band inside the copy's vertical span", () => {
    const band = bandFor(DESKTOP_COPY);
    expect(band.y).toBeGreaterThan(DESKTOP_COPY.y);
    expect(band.y).toBeLessThan(DESKTOP_COPY.y + DESKTOP_COPY.height);
    expect(band.sigma).toBeGreaterThanOrEqual(170);
  });
});

describe("parseCssColor", () => {
  it("reads hex and rgb() and premultiplies by alpha", () => {
    expect(parseCssColor("#000000", 0.9)).toEqual([0, 0, 0, 0.9]);
    const [r, g, b, a] = parseCssColor(" #ffffff ", 0.5);
    expect([r, g, b, a]).toEqual([0.5, 0.5, 0.5, 0.5]);
    const short = parseCssColor("#fff", 1);
    expect(short).toEqual([1, 1, 1, 1]);
    const rgb = parseCssColor("rgb(255, 0, 0)", 1);
    expect(rgb).toEqual([1, 0, 0, 1]);
    const rgba = parseCssColor("rgba(0, 51, 0, 0.4)", 1);
    expect(rgba[1]).toBeCloseTo(0.2);
  });

  it("falls back to near-black for anything else", () => {
    const [r, g, b, a] = parseCssColor("", 1);
    expect(r).toBeCloseTo(0.067);
    expect(g).toBeCloseTo(0.067);
    expect(b).toBeCloseTo(0.067);
    expect(a).toBe(1);
    expect(parseCssColor("var(--nope)", 0.9)[3]).toBe(0.9);
  });
});

describe("fragment shader source", () => {
  const src = buildDitherFragmentShader(DITHER_TUNING);

  it("is fully interpolated", () => {
    expect(src).not.toMatch(/undefined|NaN|\$\{/);
  });

  it("defines every tuning value as a float literal", () => {
    expect(src).toContain("#define CW 3.0");
    expect(src).toContain("#define CH 6.0");
    expect(src).toContain(`#define DRIFT ${DITHER_TUNING.drift}`);
    const defines = src.match(/^#define \w+ .+$/gm) ?? [];
    for (const line of defines) {
      expect(line).toMatch(/^#define \w+ -?\d+(\.\d+)?$/);
    }
  });

  it("declares every uniform the component sets", () => {
    for (const name of DITHER_UNIFORMS) {
      expect(src).toMatch(new RegExp(`uniform \\w+ ${name};`));
    }
  });

  it("balances braces and has one main", () => {
    expect((src.match(/\{/g) ?? []).length).toBe((src.match(/\}/g) ?? []).length);
    expect((src.match(/void main\(\)/g) ?? []).length).toBe(1);
  });
});
