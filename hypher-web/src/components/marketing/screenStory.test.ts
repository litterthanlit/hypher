import { readFileSync } from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { HYPHER_MARK_PATH } from "../hypherMarkPath";
import { HeroFigure } from "./HeroFigure";
import { LANDING_NEXT } from "./landingCopy";
import { PACE, PARTS, sceneAt, STEPS, STILL, STORY, TURN } from "./screenStory";

const css = readFileSync(path.resolve(__dirname, "../../app/globals.css"), "utf8");
const screen = readFileSync(path.resolve(__dirname, "HeroScreen.tsx"), "utf8");
const html = renderToStaticMarkup(createElement(HeroFigure));

describe("the story the screen tells", () => {
  it("goes in order: written, sent, copied, read, sent back, put right, whole", () => {
    const { write, send, copy, read, back, fix, open, whole, fade } = STORY;
    expect(send[0]).toBeLessThan(copy[0]); // nothing is written on the other side before something has crossed
    expect(write[1]).toBeLessThan(copy[0]);
    expect(write[1]).toBeGreaterThan(send[0]); // it flows: each part begins before the one before it has settled
    expect(copy[1]).toBeLessThanOrEqual(read[0]); // it is all there before it is read
    expect(read[1]).toBeLessThanOrEqual(back[0]);
    expect(back[0]).toBeLessThan(fix[0]);
    expect(fix[1]).toBeLessThanOrEqual(open[0]); // everything is right before the mark comes whole
    expect(open[1]).toBeLessThanOrEqual(whole[1]);
    expect(fade[1]).toBeLessThanOrEqual(TURN);
  });

  it("ends on the whole mark, and holds it for more than two seconds while you decide", () => {
    expect((STORY.fade[0] - STORY.whole[1]) / PACE).toBeGreaterThan(2);
    for (let t = STORY.whole[1]; t <= STORY.fade[0]; t += 0.1) expect(sceneAt(t).whole).toBe(1);
    expect(sceneAt(STILL).steps.decide).toBe(1);
  });

  it("does not show the supplied drawing until every cell is right", () => {
    for (let t = 0; t < STORY.fix[1]; t += 0.1) expect(sceneAt(t).whole).toBe(0);
  });

  it("never jumps, across the start of a turn too, and lights one label at a time", () => {
    const values = (t: number) => {
      const { whole, steps } = sceneAt(t);
      return [whole, ...STEPS.map((step) => steps[step])];
    };
    let before = values(0);
    expect(before.every((n) => n === 0)).toBe(true);
    for (let t = 1 / 60; t < 2 * TURN; t += 1 / 60) {
      const now = values(t);
      now.forEach((n, i) => expect(Math.abs(n - before[i])).toBeLessThan(0.08));
      expect(now.slice(1).filter((n) => n > 0.02).length).toBeLessThanOrEqual(1);
      before = now;
    }
    for (const step of STEPS) expect(Math.max(...Array.from({ length: 140 }, (_, i) => sceneAt(i / 10).steps[step]))).toBe(1);
  });

  it("draws in the supplied mark's own shape", () => {
    for (const edge of ["137.02", "278.158", "25.608", "73.3887", "90.565"]) expect(HYPHER_MARK_PATH).toContain(edge);
    expect(PARTS.first.to[0]).toBe(PARTS.bridge.from[0]);
    expect(PARTS.bridge.to[0]).toBe(PARTS.second.from[0]);
  });
});

describe("the picture in the page", () => {
  it("has the supplied mark over the cells, there from the start with no script or no WebGL", () => {
    expect(html).toContain(`d="${HYPHER_MARK_PATH}"`);
    expect(css).toMatch(/\.hero-mark__box svg \{[^}]*opacity: var\(--whole, 1\);/);
    expect(css).toMatch(/@media \(scripting: enabled\) \{\s*\.marketing-hero__card:not\(\[data-canvas\]\) \.hero-mark__box svg \{\s*opacity: 0;/);
    expect(css).toMatch(/\.marketing-hero__card:not\(\[data-canvas="on"\]\) \.hero-screen \{\s*visibility: hidden;/);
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

  it("shows the finished mark to a visitor who wants no motion", () => {
    expect(screen).toContain("(prefers-reduced-motion: reduce)");
    expect(sceneAt(STILL).whole).toBe(1);
  });
});
