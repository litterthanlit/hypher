import { describe, expect, it } from "vitest";
import { BAYER_4 } from "./ditherMarks";
import { DISSOLVE_STEPS, DISSOLVE_VARS, DISSOLVE_VISIBLE, dissolveMaskSvg, dissolveMaskUrl } from "./ditherMask";

const cells = (svg: string): number => (svg.match(/M\d \d/g) ?? []).length;

describe("the chips' dissolve", () => {
  it("goes from whole to nothing in five steps", () => {
    expect(DISSOLVE_STEPS).toBe(5);
    expect(DISSOLVE_VISIBLE[0]).toBe(16);
    expect(DISSOLVE_VISIBLE.at(-1)).toBe(0);
    for (let i = 1; i < DISSOLVE_VISIBLE.length; i++) expect(DISSOLVE_VISIBLE[i]).toBeLessThan(DISSOLVE_VISIBLE[i - 1]);
  });

  it("keeps the cells with the lowest Bayer ranks, so each step is a subset of the one before", () => {
    const visibleCells = (step: number) => {
      const svg = dissolveMaskSvg(step);
      const out = new Set<number>();
      for (const [, x, y] of svg.matchAll(/M(\d) (\d)/g)) out.add(Number(y) * 4 + Number(x));
      return out;
    };
    for (let step = 1; step <= DISSOLVE_STEPS; step++) {
      const now = visibleCells(step);
      expect(now.size).toBe(DISSOLVE_VISIBLE[step]);
      for (const cell of now) expect(BAYER_4[cell]).toBeLessThan(DISSOLVE_VISIBLE[step]);
      for (const cell of now) expect(visibleCells(step - 1).has(cell)).toBe(true);
    }
  });

  it("draws the whole tile for step 0 and none of it for the last step", () => {
    expect(cells(dissolveMaskSvg(0))).toBe(16);
    expect(cells(dissolveMaskSvg(DISSOLVE_STEPS))).toBe(0);
    expect(dissolveMaskSvg(DISSOLVE_STEPS)).not.toContain("<path");
  });

  it("is crisp: pixel-aligned rectangles on a 4 unit tile", () => {
    const svg = dissolveMaskSvg(2);
    expect(svg).toContain("shape-rendering='crispEdges'");
    expect(svg).toContain("viewBox='0 0 4 4'");
  });

  it("hands CSS one url() per step, with the numbers the keyframes use", () => {
    expect(Object.keys(DISSOLVE_VARS)).toEqual(["--dm-1", "--dm-2", "--dm-3", "--dm-4", "--dm-5"]);
    for (const value of Object.values(DISSOLVE_VARS)) expect(value).toMatch(/^url\("data:image\/svg\+xml,%3Csvg/);
    expect(decodeURIComponent(dissolveMaskUrl(1))).toContain("<svg");
  });
});
