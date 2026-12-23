import { readFileSync } from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { HYPHER_MARK_PATH } from "../hypherMarkPath";
import { BLOCKS, HeroFigure, WORK } from "./HeroFigure";
import { LANDING_NEXT } from "./landingCopy";

const css = readFileSync(path.resolve(__dirname, "../../app/globals.css"), "utf8");
const page = readFileSync(path.resolve(__dirname, "LandingPage.tsx"), "utf8");
const html = renderToStaticMarkup(createElement(HeroFigure));

describe("the mark, in its parts", () => {
  it("is the supplied mark: each block follows its outline, and the whole one is the path itself", () => {
    expect(HYPHER_MARK_PATH.startsWith(BLOCKS.first.slice(0, BLOCKS.first.indexOf("V90")).replace(/V$/, ""))).toBe(true);
    expect(HYPHER_MARK_PATH.endsWith(BLOCKS.first.slice(BLOCKS.first.indexOf("90C137.02")))).toBe(true);
    const slant = BLOCKS.second.slice(BLOCKS.second.indexOf("4C278.158"), BLOCKS.second.indexOf("L280.281"));
    expect(slant.length).toBeGreaterThan(150);
    expect(HYPHER_MARK_PATH).toContain(slant);
    expect(html).toContain(`<path d="${HYPHER_MARK_PATH}"`);
  });

  it("is whole and sharp under \"You decide\", and gone while work is passing", () => {
    const frames = (name: string) => css.slice(css.indexOf(`@keyframes ${name} {`), css.indexOf("\n}\n", css.indexOf(`@keyframes ${name} {`)));
    const [, from, to] = /(\d+)%,\s*(\d+)% \{\s*opacity: 1;\s*filter: blur\(0\);/.exec(frames("hero-whole"))!.map(Number);
    const [, saysFrom, saysTo] = /(\d+)%,\s*(\d+)% \{\s*opacity: 1;/.exec(frames("hero-step-decide"))!.map(Number);
    expect(Math.abs(saysFrom - from)).toBeLessThanOrEqual(2);
    expect(Math.abs(saysTo - to)).toBeLessThanOrEqual(2);
    expect(frames("hero-whole")).toMatch(/0%,\s*66% \{\s*opacity: 0;/);
  });
});

describe("the work between the two blocks", () => {
  it("goes out and comes back, mostly out of focus", () => {
    for (const way of ["out", "back"]) {
      const going = WORK.filter((piece) => piece.way === way);
      expect(going.length).toBeGreaterThan(15);
      expect(going.filter((piece) => piece.focus !== "sharp").length).toBeGreaterThan(going.length / 2);
    }
  });

  it("keeps the middle of every piece on the bridge, where it leaves and where it lands", () => {
    for (const track of WORK.flatMap((piece) => piece.tracks)) {
      expect(track).toBeGreaterThan(0);
      expect(track).toBeLessThan(1);
    }
  });

  it("is under the blocks, so a block out of focus still covers it", () => {
    expect(html.indexOf("hero-mark__work")).toBeLessThan(html.indexOf("hero-mark__block"));
  });
});

describe("the picture in the page", () => {
  it("is sent whole by the server, with no canvas and no script of its own", () => {
    expect(html.match(/data-focus=/g)).toHaveLength(WORK.length);
    expect(html).not.toContain("canvas");
  });

  it("has one description for a screen reader, and hides the drawing and the labels from it", () => {
    expect(html).toMatch(/<p class="sr-only">Illustration of what we are building next[^<]*Not a recording\.[^<]*<\/p>/);
    expect(html).toMatch(/class="hero-mark__box"[^>]*aria-hidden="true"/);
    expect(html).toMatch(/class="hero-mark__labels"[^>]*aria-hidden="true"/);
  });

  it("says what each part is, with a place for each step, and that it is still to come", () => {
    const labels = /class="hero-mark__labels"[^>]*>(.*?)<\/div>/.exec(html)![1];
    expect([...labels.matchAll(/<span data-step="\w+">([^<]+)</g)].map((m) => m[1]).sort()).toEqual(["Another checks", "One builds", "The first fixes", "You decide"]);
    expect(html).toContain(LANDING_NEXT.note);
  });

  it("starts each column where that part of the picture starts, in the labels and in the copy", () => {
    const percent = (name: string) => Number(new RegExp(`--${name}: ([\\d.]+)%;`).exec(css)![1]);
    expect(percent("mark-bridge")).toBeCloseTo((137.02 / 446) * 100, 2);
    expect(percent("mark-to")).toBeCloseTo((278.158 / 446) * 100, 2);
    expect(percent("copy-to")).toBeCloseTo((percent("mark-share") * percent("mark-to")) / 100, 2);
  });

  it("moves only for a visitor who allows it, and can be paused by hand", () => {
    const allowed = css.indexOf("@media (prefers-reduced-motion: no-preference) {\n  .hero-mark {");
    const end = css.indexOf("\n}\n", allowed);
    expect(allowed).toBeGreaterThan(-1);
    const uses = [...css.matchAll(/(?:animation(?:-name)?:|,)\s*hero-[\w-]+(?= |;)/g)].map((m) => m.index);
    expect(uses.length).toBeGreaterThan(12);
    for (const at of uses) expect(at > allowed && at < end).toBe(true);
    expect(css.slice(allowed, end)).toMatch(/:has\(\.hero-pause\[data-paused="true"\]\) \.hero-mark \* \{\s*animation-play-state: paused;/);
    expect(page).toContain("<HeroPause />");
  });
});
