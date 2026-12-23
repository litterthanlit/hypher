import { readFileSync } from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { crossing, FIGURE, HeroFigure, WORK } from "./HeroFigure";
import { LANDING_NEXT } from "./landingCopy";

const css = readFileSync(path.resolve(__dirname, "../../app/globals.css"), "utf8");
const page = readFileSync(path.resolve(__dirname, "LandingPage.tsx"), "utf8");
const html = renderToStaticMarkup(createElement(HeroFigure));
const seconds = (value: unknown) => parseFloat(String(value));

describe("the work between the two blocks", () => {
  it("goes both ways: some of it out to the second block, and some of it back", () => {
    expect(WORK.some((piece) => piece.speed > 0)).toBe(true);
    expect(WORK.some((piece) => piece.speed < 0)).toBe(true);
  });

  it("starts where the sketch has it, inside the gap, and crosses from out of sight to out of sight, so a repeat never shows", () => {
    for (const piece of WORK) {
      expect(piece.x).toBeGreaterThan(FIGURE.first);
      expect(piece.x + piece.length).toBeLessThan(FIGURE.second);
      const style = crossing(piece);
      const [from, to] = [parseFloat(style["--from"]), parseFloat(style["--to"])];
      expect(Math.sign(to - from)).toBe(Math.sign(piece.speed));
      const [left, right] = [Math.min(from, to), Math.max(from, to)];
      expect(piece.x + piece.length + left).toBeLessThanOrEqual(FIGURE.first);
      expect(piece.x + right).toBeGreaterThanOrEqual(FIGURE.second);
      // At the first moment it has moved by nothing.
      const [duration, delay] = [seconds(style.animationDuration), seconds(style.animationDelay)];
      expect(duration).toBeGreaterThan(0);
      expect(delay).toBeLessThan(0);
      expect(from + (to - from) * (-delay / duration)).toBeCloseTo(0, 0);
    }
  });

  it("has a track for each piece, so no two of them ever touch", () => {
    const tracks = WORK.map((piece) => piece.y).sort((a, b) => a - b);
    tracks.slice(1).forEach((y, i) => expect(y - tracks[i]).toBeGreaterThan(2)); // each is 2 high
  });
});

describe("the picture in the page", () => {
  it("is sent whole by the server, with no canvas and no script of its own", () => {
    expect(html.match(/<path /g)).toHaveLength(2);
    expect(html.match(/<rect /g)).toHaveLength(WORK.length);
    expect(html).not.toContain("canvas");
  });

  it("has one description for a screen reader, and hides the drawing and the labels from it", () => {
    expect(html).toMatch(/<p class="sr-only">Illustration of what we are building next[^<]*Not a recording\.[^<]*<\/p>/);
    expect(html).toMatch(/class="hero-mark__box"[^>]*aria-hidden="true"/);
    expect(html).toMatch(/class="hero-mark__labels"[^>]*aria-hidden="true"/);
  });

  it("says what each part is, in order, and that it is still to come", () => {
    const labels = /class="hero-mark__labels"[^>]*>(.*?)<\/div>/.exec(html)![1];
    expect([...labels.matchAll(/<span>([^<]+)</g)].map((m) => m[1])).toEqual(["One builds", "You decide", "Another checks"]);
    expect(html).toContain(LANDING_NEXT.note);
  });

  it("starts each column where that part of the picture starts, in the labels and in the copy", () => {
    const percent = (name: string) => Number(new RegExp(`--${name}: ([\\d.]+)%;`).exec(css)![1]);
    expect(percent("mark-gap")).toBeCloseTo((FIGURE.first / FIGURE.width) * 100, 2);
    expect(percent("mark-to")).toBeCloseTo((FIGURE.second / FIGURE.width) * 100, 2);
    expect(percent("copy-to")).toBeCloseTo((percent("mark-share") * percent("mark-to")) / 100, 2);
  });

  it("moves only for a visitor who allows it, and can be paused by hand", () => {
    const allowed = css.indexOf("@media (prefers-reduced-motion: no-preference) {\n  .hero-mark__blocks");
    const end = css.indexOf("\n}\n", allowed);
    expect(allowed).toBeGreaterThan(-1);
    const uses = [...css.matchAll(/hero-(?:fade|focus|focus-work|cross) \d*(?:ms|linear)/g)].map((m) => m.index);
    expect(uses.length).toBeGreaterThan(4);
    for (const at of uses) expect(at > allowed && at < end).toBe(true);
    expect(css.slice(allowed, end)).toMatch(/:has\(\.hero-pause\[data-paused="true"\]\) \.hero-mark__work rect \{\s*animation-play-state: paused;/);
    expect(page).toContain("<HeroPause />");
  });
});
