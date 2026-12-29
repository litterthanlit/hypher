import { describe, expect, it } from "vitest";
import { pitchPx, ribbon, TEXELS } from "./loopLight";
import {
  GRID,
  LINE_FRAGMENT_SHADER,
  LINE_UNIFORMS,
  LINE_VERTEX_SHADER,
  RIBBON,
  SCREEN_FRAGMENT_SHADER,
  SCREEN_UNIFORMS,
  SIZE_RANGE,
} from "./loopLightShader";
import { cellAt, CELLS, sceneAt, TURN } from "./loopStory";

describe("the mark's screen", () => {
  it("gives every cell a texel of its own", () => {
    expect(TEXELS).toHaveLength(CELLS.length);
    expect(new Set(TEXELS).size).toBe(CELLS.length);
    expect(Math.min(...TEXELS)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...TEXELS)).toBeLessThan(GRID.across * GRID.down);
  });

  it("holds every brightness and size a cell can have", () => {
    let [brightest, largest] = [0, 0];
    for (let t = 0; t < TURN; t += 0.1) {
      for (const cell of CELLS) {
        const { bright, size } = cellAt(cell, sceneAt(t), 60, 60);
        [brightest, largest] = [Math.max(brightest, bright), Math.max(largest, size)];
      }
    }
    expect(brightest).toBeLessThanOrEqual(1);
    expect(largest).toBeLessThanOrEqual(SIZE_RANGE);
  });

  it("has scan lines of whole pixels, with room for a gap, from a phone to a laptop", () => {
    for (const scale of [0.65, 1.3, 1.8, 2, 3.6, 5]) {
      expect(Number.isInteger(pitchPx(scale))).toBe(true);
      expect(pitchPx(scale)).toBeGreaterThanOrEqual(4);
    }
    expect(pitchPx(3.6)).toBe(6);
  });

  it.each([
    ["screen", SCREEN_FRAGMENT_SHADER, SCREEN_UNIFORMS],
    ["line", LINE_VERTEX_SHADER + LINE_FRAGMENT_SHADER, LINE_UNIFORMS],
  ])("%s shader: is whole, and declares exactly the uniforms that are set", (_, source, uniforms) => {
    expect(source).not.toMatch(/undefined|NaN|\$\{|#version/);
    const declared = new Set([...source.matchAll(/uniform \w+ (\w+);/g)].map((m) => m[1]));
    expect([...declared].sort()).toEqual([...uniforms].sort());
  });
});

describe("the ribbon the line is drawn on", () => {
  // A right-angled turn of radius 1, far tighter than the ribbon is wide.
  const turn = [
    ...Array.from({ length: 21 }, (_, i) => ({ x: i * 0.5 - 10, y: 0 })),
    ...Array.from({ length: 6 }, (_, i) => ({ x: Math.sin(((i + 1) / 7) * (Math.PI / 2)), y: 1 - Math.cos(((i + 1) / 7) * (Math.PI / 2)) })),
    ...Array.from({ length: 21 }, (_, i) => ({ x: 1, y: 1 + i * 0.5 })),
  ];

  it.each([
    ["one way", turn],
    ["the other way", turn.map(({ x, y }) => ({ x, y: -y }))],
  ])("does not fold over itself in a tight corner, turning %s", (_, points) => {
    const out = ribbon(points);
    for (const corner of [0, 1]) {
      const at = (i: number) => {
        const [x, y, reach, , nx, ny] = out.slice(i * 12 + corner * 6, i * 12 + corner * 6 + 6);
        return { x: x + nx * reach, y: y + ny * reach };
      };
      for (let i = 1; i < points.length; i++) {
        const [a, b] = [at(i - 1), at(i)];
        const forward = (b.x - a.x) * (points[i].x - points[i - 1].x) + (b.y - a.y) * (points[i].y - points[i - 1].y);
        expect(forward).toBeGreaterThanOrEqual(-1e-6);
      }
    }
  });

  it("is as wide as it should be on a straight stretch, and knows how far along it is", () => {
    const out = ribbon(turn);
    expect([out[2], out[8]]).toEqual([Math.fround(RIBBON), Math.fround(-RIBBON)]);
    expect(out[3]).toBe(0);
    expect(out[out.length - 3]).toBe(1);
  });
});
