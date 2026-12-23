import { readFileSync } from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { HYPHER_MARK_PATH } from "../hypherMarkPath";
import { BARS, BLOCKS, HeroFigure, WORK } from "./HeroFigure";
import { LANDING_NEXT } from "./landingCopy";

const css = readFileSync(path.resolve(__dirname, "../../app/globals.css"), "utf8");
const page = readFileSync(path.resolve(__dirname, "LandingPage.tsx"), "utf8");
const html = renderToStaticMarkup(createElement(HeroFigure));

const bars = [...html.matchAll(/<i data-way="(out|back)" style="top:([\d.]+)%;--leaves:([\d.]+)s"/g)].map(([, way, top, leaves]) => ({ way, top: +top, leaves: +leaves }));

describe("the mark, in its parts", () => {
  it("is the supplied mark: each block follows its outline, and the whole one is the path itself", () => {
    expect(HYPHER_MARK_PATH.startsWith(BLOCKS.first.slice(0, BLOCKS.first.indexOf("V90")).replace(/V$/, ""))).toBe(true);
    expect(HYPHER_MARK_PATH.endsWith(BLOCKS.first.slice(BLOCKS.first.indexOf("90C137.02")))).toBe(true);
    const slant = BLOCKS.second.slice(BLOCKS.second.indexOf("4C278.158"), BLOCKS.second.indexOf("L280.281"));
    expect(slant.length).toBeGreaterThan(150);
    expect(HYPHER_MARK_PATH).toContain(slant);
    expect(html).toContain(`<path d="${HYPHER_MARK_PATH}"`);
  });

  it("closes its bridge with lines that cover all of it, from both sides", () => {
    expect(bars).toHaveLength(BARS);
    const height = Number(/\.hero-mark__work i \{[^}]*height: calc\(([\d.]+)% \+ 0\.5px\)/.exec(css)![1]);
    bars.forEach((bar, i) => expect(bar.top).toBeCloseTo(i * height, 5));
    expect(bars.length * height).toBe(100);
    expect(new Set(bars.map((bar) => bar.way)).size).toBe(2);
  });

  it("shows the whole mark only while every line is in, so the change from lines to mark is never seen", () => {
    const frames = (name: string) => css.slice(css.indexOf(`@keyframes ${name} {`), css.indexOf("\n}\n", css.indexOf(`@keyframes ${name} {`)));
    const turn = Number(/--turn: (\d+)s/.exec(css)![1]);
    const [, inAt, outAt] = /(\d+)% \{\s*transform: none;\s*\}\s*(\d+)% \{\s*transform: none;/.exec(frames("hero-close"))!.map(Number);
    const [, onAt] = /(\d+)% \{\s*opacity: 0;/.exec(frames("hero-whole"))!.map(Number);
    const offAt = Number(/(\d+)%,\s*100% \{\s*opacity: 0;/.exec(frames("hero-whole"))![1]);
    const late = (Math.max(...bars.map((bar) => bar.leaves)) / turn) * 100;
    expect(inAt + late).toBeLessThanOrEqual(onAt);
    expect(offAt).toBeLessThanOrEqual(outAt);
  });
});

describe("the work between the two blocks", () => {
  it("goes out and comes back, and some of it is always there", () => {
    for (const way of ["out", "back"]) {
      expect(WORK.filter((piece) => piece.way === way && piece.depth !== "drift").length).toBeGreaterThan(15);
      expect(WORK.some((piece) => piece.way === way && piece.depth === "drift")).toBe(true);
    }
  });

  it("stays on the bridge, and is scattered: no two pieces that leave the same way share a track", () => {
    for (const way of ["out", "back"]) {
      const tracks = WORK.filter((piece) => piece.way === way && piece.depth !== "drift").map((piece) => piece.track).sort((a, b) => a - b);
      tracks.slice(1).forEach((track, i) => expect(track - tracks[i]).toBeGreaterThan(0.01));
      expect(tracks[0]).toBeGreaterThanOrEqual(0);
      expect(tracks.at(-1)).toBeLessThan(1);
    }
  });
});

describe("the picture in the page", () => {
  it("is sent whole by the server, with no canvas and no script of its own", () => {
    expect(html.match(/data-depth=/g)).toHaveLength(WORK.length);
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
