import { readFileSync } from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { HYPHER_MARK_PATH } from "../hypherMarkPath";
import { HeroMark } from "./HeroMark";
import { BEATS, BRIDGE, CYCLE, distanceTo, FRONT, LIT, MARK_BOX, markEdges, markFrame, markShape, SHAPE } from "./heroMark";
import { AGENTS } from "./marketingHeroDemo";

const css = readFileSync(path.resolve(__dirname, "../../app/globals.css"), "utf8");
const edges = markEdges();
const inside = (x: number, y: number) => distanceTo(edges, x, y) < 0;

describe("the mark's shape", () => {
  it("is the supplied path: its outline fills the viewBox and closes on itself", () => {
    const xs = edges.flatMap(([x0, , x1]) => [x0, x1]);
    const ys = edges.flatMap(([, y0, , y1]) => [y0, y1]);
    expect(Math.min(...xs)).toBeCloseTo(0, 1);
    expect(MARK_BOX.width - Math.max(...xs)).toBeLessThan(1); // its rounded corner stops just short of the edge
    expect(Math.min(...ys)).toBeCloseTo(0, 1);
    expect(MARK_BOX.height - Math.max(...ys)).toBeLessThan(1);
    edges.forEach(([, , x, y], i) => {
      const [nextX, nextY] = edges[(i + 1) % edges.length];
      expect([x, y]).toEqual([nextX, nextY]);
    });
  });

  it("has two blocks and a bridge between them, where BRIDGE says", () => {
    const middle = (BRIDGE.top + BRIDGE.bottom) / 2;
    const centre = (BRIDGE.left + BRIDGE.right) / 2;
    for (const x of [BRIDGE.left / 2, centre, (BRIDGE.right + MARK_BOX.width) / 2]) expect(inside(x, middle), `${x}`).toBe(true);
    // Its top and bottom edges are the path's own, and either side of its ends the mark is taller than it.
    expect(distanceTo(edges, centre, BRIDGE.top)).toBeCloseTo(0, 1);
    expect(distanceTo(edges, centre, BRIDGE.bottom)).toBeCloseTo(0, 1);
    for (const [out, y] of [[BRIDGE.left, 15], [BRIDGE.right, 15]] as const) {
      expect(inside(out, y) || Math.abs(distanceTo(edges, out, y)) < 0.5, `${out}`).toBe(true);
    }
    expect(inside(BRIDGE.left - 6, 15)).toBe(true);
    expect(inside(BRIDGE.left + 6, 15)).toBe(false);
    expect(inside(BRIDGE.right - 6, 15)).toBe(false);
    expect(inside(BRIDGE.right + 6, 15)).toBe(true);
  });

  it("refuses a path it cannot read, rather than draw a wrong mark", () => {
    expect(() => markEdges("M0 0 l 5 5 Z")).toThrow(/uses l/);
    expect(() => markEdges(HYPHER_MARK_PATH)).not.toThrow();
  });

  it("is a texture the shader can read back to within a hundredth of a unit", () => {
    const { data, width, height } = markShape();
    expect(data).toHaveLength(width * height * 4);
    for (const [x, y] of [[0.5, 0.5], [68.5, 50.5], [200.5, 27.5], [137.5, 25.5], [440.5, 80.5], [-20.5, 50.5]]) {
      const at = ((y - 0.5 + SHAPE.pad) * width + (x - 0.5 + SHAPE.pad)) * 4;
      const read = ((data[at] * 256 + data[at + 1]) / 65535 - 0.5) * 2 * SHAPE.range;
      const exact = Math.max(-SHAPE.range, Math.min(SHAPE.range, distanceTo(edges, x, y)));
      expect(Math.abs(read - exact), `${x},${y}`).toBeLessThan(0.01);
    }
  });
});

describe("the light's story", () => {
  const times = Array.from({ length: Math.round(CYCLE * 60) }, (_, i) => i / 60);
  /** The band as the shader draws it: the last x it could reach, and the first it could leave dark, with the fronts at their most ragged. */
  const farthest = (t: number) => markFrame(t).head + FRONT.ragged;
  const wholeTo = (t: number) => markFrame(t).head - FRONT.rise - FRONT.ragged;
  const wholeFrom = (t: number) => markFrame(t).tail + FRONT.cool[1] + FRONT.ragged;
  const darkTo = (t: number) => markFrame(t).tail - FRONT.cool[0] - FRONT.ragged;

  it("starts and ends with plain glass: no light anywhere, however ragged the fronts", () => {
    expect(farthest(0)).toBeLessThanOrEqual(0);
    expect(darkTo(CYCLE - 0.01)).toBeGreaterThanOrEqual(MARK_BOX.width);
    expect(markFrame(0).lit).toEqual({ from: 0, bridge: 0, to: 0 });
    expect(markFrame(CYCLE - 0.01).lit).toEqual({ from: 0, bridge: 0, to: 0 });
  });

  it("opens a visit, and holds for reduced motion, on the whole mark lit from end to end: the logo", () => {
    expect(markFrame(LIT).lit).toEqual({ from: 1, bridge: 1, to: 1 });
    expect(wholeFrom(LIT)).toBeLessThanOrEqual(0);
    expect(wholeTo(LIT)).toBeGreaterThanOrEqual(MARK_BOX.width);
  });

  it("goes one way: it fills the block you leave, then the bridge, then the block you start in, and drains in the same order", () => {
    const start = (part: "from" | "bridge" | "to") => times.find((t) => markFrame(t).lit[part] > 0)!;
    const end = (part: "from" | "bridge" | "to") => times.findLast((t) => markFrame(t).lit[part] > 0)!;
    expect(start("from")).toBeLessThan(start("bridge"));
    expect(start("bridge")).toBeLessThan(start("to"));
    expect(end("from")).toBeLessThan(end("bridge"));
    expect(end("bridge")).toBeLessThan(end("to"));
    times.slice(1).forEach((t, i) => {
      const [before, now] = [markFrame(times[i]), markFrame(t)];
      expect(now.head).toBeGreaterThanOrEqual(before.head);
      expect(now.tail).toBeGreaterThanOrEqual(before.tail);
      expect(now.flow).toBeGreaterThan(before.flow);
      expect(now.head).toBeGreaterThanOrEqual(now.tail);
    });
  });

  it("flashes and ripples when the light lands, and not before", () => {
    expect(markFrame(BEATS.arrive).flash).toBe(0);
    expect(markFrame(BEATS.land).flash).toBeCloseTo(1, 5);
    expect(markFrame(BEATS.release).flash).toBeLessThan(0.05);
    expect(markFrame(BEATS.land - 0.1).ripple).toBeLessThan(0);
    expect(markFrame(BEATS.land + 0.5).ripple).toBeCloseTo(0.5, 5);
  });

  it("never strobes: one flash a turn, well under the three a second that can harm (WCAG 2.3.1)", () => {
    const peaks = times.filter((t) => markFrame(t).flash >= 0.5 && markFrame(t - 1 / 60).flash < 0.5);
    expect(peaks).toHaveLength(1);
    expect(CYCLE).toBeGreaterThan(5);
  });

  it("loops, and takes any clock without breaking", () => {
    expect(markFrame(CYCLE * 3 + 2)).toEqual(expect.objectContaining({ stream: markFrame(2).stream }));
    expect(markFrame(CYCLE * 3 + 2).head).toBeCloseTo(markFrame(2).head, 6);
    for (const odd of [-1, Number.NaN, Number.POSITIVE_INFINITY]) expect(markFrame(odd)).toEqual(markFrame(0));
  });
});

describe("the mark in the page", () => {
  const html = renderToStaticMarkup(createElement(HeroMark));

  it("is sent whole by the server: the supplied path, so the hero is complete with no script and no WebGL", () => {
    expect(html).toContain(`d="${HYPHER_MARK_PATH}"`);
    expect(css).toMatch(/\.marketing-hero__card\[data-canvas="on"\] \.hero-mark__box svg \{\s*opacity: 0;/);
    expect(css.match(/\.hero-mark__box svg \{[^}]*opacity: 0/g)).toHaveLength(1);
  });

  it("is a picture with one description: the drawing and the labels are hidden from a screen reader, which gets the sentence", () => {
    expect(html).toMatch(/<p class="sr-only">Illustration of an explicit handoff[^<]*Not a recording\.[^<]*<\/p>/);
    expect(html).toMatch(/class="hero-mark__box"[^>]*aria-hidden="true"/);
    expect(html).toMatch(/class="hero-mark__labels"[^>]*aria-hidden="true"/);
    expect(html).toContain(AGENTS["claude-code"].save);
    expect(html).toContain(AGENTS.codex.resume);
  });

  it("starts its second column where the second block starts, in the labels and in the copy", () => {
    const share = Number(/--mark-to: ([\d.]+)%;/.exec(css)![1]);
    expect(share).toBeCloseTo((BRIDGE.right / MARK_BOX.width) * 100, 2);
    expect(css.match(/grid-template-columns: var\(--mark-to\) minmax\(0, 1fr\);/g)).toHaveLength(2);
  });
});
