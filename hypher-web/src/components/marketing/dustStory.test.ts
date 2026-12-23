import { readFileSync } from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { HYPHER_MARK_PATH } from "../hypherMarkPath";
import { grains, inside, KIND, PARTS, SEND, sceneAt, START, STEPS, STILL, STRIDE, TURN } from "./dustStory";
import { HeroFigure } from "./HeroFigure";
import { LANDING_NEXT } from "./landingCopy";

const css = readFileSync(path.resolve(__dirname, "../../app/globals.css"), "utf8");
const dust = readFileSync(path.resolve(__dirname, "HeroDust.tsx"), "utf8");
const html = renderToStaticMarkup(createElement(HeroFigure));

describe("the story the dust tells", () => {
  const at = (turn: number) => sceneAt(START + TURN + turn);

  it("starts from nothing: no block, no bridge and no label", () => {
    const scene = sceneAt(0);
    expect([scene.first, scene.second, scene.bridge, ...STEPS.map((step) => scene.steps[step])].every((n) => Math.abs(n) < 1e-9)).toBe(true);
  });

  it("gathers the second block out of the first one's messages, and not before they arrive", () => {
    expect(at(SEND.out).second).toBeLessThan(0.2);
    expect(at(SEND.out + SEND.cross + SEND.spread + 0.6).second).toBeGreaterThan(0.95);
  });

  it("has the whole mark only while you decide, and shows it then", () => {
    const whole = at(10.8);
    expect(Math.min(whole.first, whole.second, whole.bridge)).toBeGreaterThan(0.95);
    expect(whole.steps.decide).toBeGreaterThan(0.95);
    for (const turn of [0, 3, 6, 8]) expect(at(turn).bridge).toBe(0);
  });

  it("sends the fixes back before it is whole", () => {
    expect(SEND.back).toBeGreaterThan(SEND.out + SEND.cross + SEND.spread);
    expect(at(SEND.back + SEND.cross + SEND.spread).bridge).toBeLessThan(0.1);
  });

  it("never jumps, from the opening into the third turn", () => {
    const values = (t: number) => {
      const { first, second, bridge, steps } = sceneAt(t);
      return [first, second, bridge, ...STEPS.map((step) => steps[step])];
    };
    let before = values(0);
    for (let t = 1 / 60; t < START + 2.2 * TURN; t += 1 / 60) {
      const now = values(t);
      now.forEach((n, i) => {
        expect(Math.abs(n - before[i])).toBeLessThan(0.08);
        expect(n).toBeGreaterThan(-0.001);
        expect(n).toBeLessThan(1.001);
      });
      before = now;
    }
  });

  it("lights one label at a time, and never both that share a place", () => {
    for (let turn = 0; turn < TURN; turn += 0.05) {
      const { steps } = at(turn);
      expect(Math.min(steps.build, steps.fix)).toBeLessThan(0.05);
      expect(STEPS.filter((step) => steps[step] > 0.9).length).toBeLessThanOrEqual(2);
    }
    expect(at(1).steps.build).toBeGreaterThan(0.95);
    expect(at(4.5).steps.check).toBeGreaterThan(0.95);
    expect(at(7.5).steps.fix).toBeGreaterThan(0.95);
  });
});

describe("the grains", () => {
  const all = grains(4000);
  const list = Array.from({ length: 4000 }, (_, i) => Array.from(all.slice(i * STRIDE, (i + 1) * STRIDE)));

  it("are the same on every load", () => {
    expect(grains(4000)).toEqual(all);
  });

  it("belong to the part of the mark they are in, and messages have a place in both blocks", () => {
    for (const part of ["first", "bridge", "second"] as const) {
      const own = list.filter((grain) => grain[0] === KIND[part]);
      expect(own.length).toBeGreaterThan(400);
      for (const [, x, y] of own) expect(inside(PARTS[part], x, y)).toBe(true);
    }
    for (const [, x, y, otherX, otherY, , leaves] of list.filter((grain) => grain[0] === KIND.message)) {
      expect(inside(PARTS.first, x, y)).toBe(true);
      expect(inside(PARTS.second, otherX, otherY)).toBe(true);
      expect(leaves).toBeGreaterThanOrEqual(0);
      expect(leaves).toBeLessThanOrEqual(1);
    }
  });

  it("gather in the supplied mark's own shape", () => {
    for (const edge of ["137.02", "278.158", "25.608", "73.3887", "445.102"]) expect(HYPHER_MARK_PATH).toContain(edge);
    expect(PARTS.bridge[0]).toEqual([137, 25.6]);
    expect(PARTS.bridge[2]).toEqual([278.2, 73.4]);
  });
});

describe("the picture in the page", () => {
  it("is sent as the plain mark, which shows with no script and no WebGL, and never with the dust", () => {
    expect(html).toContain(`d="${HYPHER_MARK_PATH}"`);
    expect(css).toMatch(/@media \(scripting: enabled\) \{\s*\.marketing-hero__card:not\(\[data-canvas="off"\]\) \.hero-mark__box svg \{\s*display: none;/);
    expect(css).toMatch(/\.marketing-hero__card:not\(\[data-canvas="on"\]\) \.hero-dust \{\s*visibility: hidden;/);
  });

  it("has one description for a screen reader, and hides the drawing and the labels from it", () => {
    expect(html).toMatch(/<p class="sr-only">Illustration of what we are building next[^<]*Not a recording\.[^<]*<\/p>/);
    expect(html).toMatch(/class="hero-mark__box"[^>]*aria-hidden="true"/);
    expect(html).toMatch(/class="hero-mark__labels"[^>]*aria-hidden="true"/);
    expect(dust).toMatch(/<canvas [^>]*aria-hidden="true"/);
  });

  it("says what each part is, with a place for each step, and that it is still to come", () => {
    expect([...html.matchAll(/<span data-step="(\w+)">/g)].map((m) => m[1]).sort()).toEqual([...STEPS].sort());
    expect(html).toContain(LANDING_NEXT.note);
  });

  it("starts each column where that part of the mark starts, in the labels and in the copy", () => {
    const percent = (name: string) => Number(new RegExp(`--${name}: ([\\d.]+)%;`).exec(css)![1]);
    expect(percent("mark-bridge")).toBeCloseTo((137.02 / 446) * 100, 2);
    expect(percent("mark-to")).toBeCloseTo((278.158 / 446) * 100, 2);
    expect(percent("copy-to")).toBeCloseTo((percent("mark-share") * percent("mark-to")) / 100, 2);
  });

  it("holds one moment for a visitor who wants no motion, with work on its way in it", () => {
    expect(dust).toContain("(prefers-reduced-motion: reduce)");
    expect(STILL).toBeGreaterThan(START + SEND.out);
    expect(STILL).toBeLessThan(START + SEND.out + SEND.cross + SEND.spread);
  });
});
