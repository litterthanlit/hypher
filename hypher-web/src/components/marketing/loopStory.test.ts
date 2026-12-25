import { readFileSync } from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { HYPHER_MARK_PATH } from "../hypherMarkPath";
import { HeroFigure } from "./HeroFigure";
import { LANDING_NEXT } from "./landingCopy";
import { cellAt, CELLS, LOOP_PATH, MARGIN, PACE, ROUND, sceneAt, STEPS, STORY, TURN } from "./loopStory";

const css = readFileSync(path.resolve(__dirname, "../../app/globals.css"), "utf8");
const loop = readFileSync(path.resolve(__dirname, "HeroLoop.tsx"), "utf8");
const html = renderToStaticMarkup(createElement(HeroFigure));

describe("the story the line tells", () => {
  it("goes round the first block, across, round the second, and home, and only then fills in", () => {
    const { build, cross, check, back, whole, fade } = STORY;
    const order = [...build, ...cross, ...check, ...back, ...whole, ...fade];
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(sceneAt(build[1]).drawn).toBeCloseTo(ROUND.first);
    expect(sceneAt(cross[1]).drawn).toBeCloseTo(ROUND.across);
    expect(sceneAt(check[1]).drawn).toBeCloseTo(ROUND.second);
    expect(sceneAt(back[1]).drawn).toBeCloseTo(1);
    for (let t = 0; t < back[1]; t += 0.1) expect(sceneAt(t).whole).toBe(0);
  });

  it("ends on the whole mark alone, and holds it for two seconds while you decide", () => {
    expect((STORY.fade[0] - STORY.whole[1]) / PACE).toBeGreaterThan(2);
    for (let t = STORY.whole[1]; t <= STORY.fade[0]; t += 0.1) {
      expect(sceneAt(t)).toMatchObject({ whole: 1, line: 0, tip: 0 });
    }
  });

  it("never jumps, across the start of a turn too, and lights one label at a time", () => {
    const values = (t: number) => {
      const { line, tip, whole, steps } = sceneAt(t);
      return [line, tip, whole, ...STEPS.map((step) => steps[step])];
    };
    let before = values(0);
    expect(before.every((n) => n === 0)).toBe(true);
    for (let t = 1 / 60; t < 2 * TURN; t += 1 / 60) {
      const now = values(t);
      now.forEach((n, i) => expect(Math.abs(n - before[i])).toBeLessThan(0.08));
      expect(now.slice(3).filter((n) => n > 0.02).length).toBeLessThanOrEqual(1);
      before = now;
    }
    for (const step of STEPS) expect(Math.max(...Array.from({ length: 135 }, (_, i) => sceneAt(i / 10).steps[step]))).toBe(1);
  });

  it("fills in cell by cell: never a whole block before the line has closed, and every cell solid before the drawing leaves", () => {
    const lit = (t: number) => CELLS.map((cell) => cellAt(cell, sceneAt(t), 60, 60));
    for (let t = 0; t < STORY.open[0]; t += 0.1) {
      const cells = lit(t);
      expect(cells.filter(({ size }) => size > 0.6).length).toBeLessThan(CELLS.length * 0.4);
      expect(Math.max(...cells.map(({ size }) => size))).toBeLessThan(0.9);
    }
    for (const { bright, size } of lit(STORY.fade[0])) {
      expect(bright).toBeCloseTo(1);
      expect(size).toBeGreaterThan(1); // no seams between them under the drawing as it goes
    }
    for (const { bright } of [...lit(0), ...lit(TURN - 0.001)]) expect(bright).toBeCloseTo(0, 2);
  });

  it("never switches a cell", () => {
    // Keep every sample, but avoid running an assertion for every cell in every frame.
    let largestChange = 0;
    for (let t = 0; t < TURN; t += 1 / 60) {
      const [a, b] = [sceneAt(t), sceneAt(t + 1 / 60)];
      for (const cell of CELLS) {
        const change = Math.abs(cellAt(cell, a, 60, 60).bright - cellAt(cell, b, 60, 60).bright);
        largestChange = Math.max(largestChange, change);
      }
    }
    expect(largestChange).toBeLessThan(0.16);
  });

  it("is the supplied mark's own outline, only begun somewhere else", () => {
    const parts = (d: string) => (d.match(/[CHV][^CHVMZ]*/g) ?? []).sort();
    expect(parts(LOOP_PATH)).toEqual(parts(HYPHER_MARK_PATH));
    expect(LOOP_PATH.startsWith("M141.02 73.3887C")).toBe(true);
    expect(LOOP_PATH.endsWith("C277.499 74.0355 274.912 73.3887 272.285 73.3887H141.02")).toBe(true);
  });
});

describe("the picture in the page", () => {
  it("has the supplied mark, there from the start with no script or with reduced motion", () => {
    expect(html).toContain(`<path class="hero-mark__whole" d="${HYPHER_MARK_PATH}"`);
    expect(css).toMatch(/\.hero-mark__whole \{\s*fill: currentColor;\s*\}/);
    expect(css).toMatch(/@media \(scripting: enabled\) and \(prefers-reduced-motion: no-preference\) \{\s*\.hero-mark__whole \{\s*opacity: 0;/);
    expect(css).toMatch(/\.hero-mark__tip \{\s*stroke: currentColor;[^}]*opacity: 0;/);
  });

  it("has one description for a screen reader, and hides the drawing and the labels from it", () => {
    expect(html).toMatch(/<p class="sr-only">Illustration of what we are building next[^<]*Not a recording\.[^<]*<\/p>/);
    expect(html).toMatch(/class="hero-mark__box"[^>]*aria-hidden="true"/);
    expect(html).toMatch(/class="hero-mark__labels"[^>]*aria-hidden="true"/);
  });

  it("says what each part is, with a place for each step, and that it is still to come", () => {
    expect([...html.matchAll(/<span data-step="(\w+)">/g)].map((m) => m[1]).sort()).toEqual([...STEPS].sort());
    expect(html).toContain(LANDING_NEXT.note);
  });

  it("starts each label where its part of the mark starts", () => {
    const percent = (name: string) => Number(new RegExp(`--${name}: ([\\d.]+)%;`).exec(css)![1]);
    expect(percent("mark-bridge")).toBeCloseTo((137.02 / 446) * 100, 2);
    expect(percent("mark-to")).toBeCloseTo((278.158 / 446) * 100, 2);
  });

  it("gives the light the same room in the stylesheet as in the drawing", () => {
    const rule = /\.hero-mark__light \{([^}]*)\}/.exec(css)![1];
    expect(rule).toContain(`left: calc(100% * -${MARGIN} / 446)`);
    expect(rule).toContain(`width: calc(100% * ${446 + 2 * MARGIN} / 446)`);
    expect(rule).toContain(`top: calc(100% * -${MARGIN} / 94)`);
    expect(rule).toContain(`height: calc(100% * ${94 + 2 * MARGIN} / 94)`);
  });

  it("stops the light behind the mark with the same button", () => {
    expect(loop).toContain('setAttribute("data-paused"');
    expect(readFileSync(path.resolve(__dirname, "LongExposureField.tsx"), "utf8")).toContain('card.dataset.paused !== "true"');
  });

  it("does not move for a visitor who wants no motion", () => {
    expect(loop).toContain("(prefers-reduced-motion: reduce)");
    expect(loop).toMatch(/if \(!still\.matches && [^)]*\) frame = requestAnimationFrame\(tick\);/);
  });
});
