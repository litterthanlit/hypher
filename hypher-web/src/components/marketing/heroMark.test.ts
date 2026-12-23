import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { HYPHER_MARK_PATH } from "../hypherMarkPath";
import { HeroFigure } from "./HeroFigure";
import {
  BEATS,
  BRIDGE,
  CAMERA,
  CYCLE,
  distanceTo,
  eyeAt,
  MARK_BOX,
  markEdges,
  markFrame,
  OPENING,
  PASSES,
  POSTER,
  ROOM,
  sendNext,
  STEPS,
  TURN_START,
  viewAt,
} from "./heroMark";
import { LANDING_NEXT } from "./landingCopy";

/** Where on the mark, in units from its left edge, the warm light runs from and to. */
function warmAt(story: number): { from: number; to: number } {
  const place = (time: number) => {
    if (time < PASSES.bridge) return (Math.max(0, time) / PASSES.bridge) * BRIDGE.left;
    if (time < PASSES.block) return BRIDGE.left + ((time - PASSES.bridge) / (PASSES.block - PASSES.bridge)) * (BRIDGE.right - BRIDGE.left);
    return BRIDGE.right + Math.min(1, (time - PASSES.block) / (PASSES.end - PASSES.block)) * (430 - BRIDGE.right);
  };
  const { tail, head } = markFrame(story);
  return { from: place(tail), to: place(head) };
}

const css = readFileSync(path.resolve(__dirname, "../../app/globals.css"), "utf8");
/** The first rule for exactly this selector. */
const rule = (selector: string) => {
  const at = css.indexOf(`\n${selector} {`);
  expect(at, selector).toBeGreaterThan(-1);
  return css.slice(at, css.indexOf("}", at));
};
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
});

describe("the camera", () => {
  /** The hero as it is laid out: the card's size, and where the mark rests in it. */
  const cards = [
    { name: "an iPhone with its browser bars", width: 390, height: 571, mark: { x: 16, y: 110, scale: 358 / MARK_BOX.width } },
    { name: "a desktop", width: 1440, height: 774, mark: { x: 68, y: 163, scale: 1095 / MARK_BOX.width } },
    { name: "a wide desktop", width: 1920, height: 929, mark: { x: 308, y: 166, scale: 1095 / MARK_BOX.width } },
  ];
  const times = Array.from({ length: 181 }, (_, i) => i / 60);
  /** What the shader does with a point of the screen: where that point is when everything is at rest. */
  const atRest = (view: { zoom: number; x: number; y: number }, x: number, y: number) => [
    view.x + (x - view.x) / view.zoom,
    view.y + (y - view.y) / view.zoom,
  ];

  describe.each(cards)("on $name", ({ width, height, mark }) => {
    const zooms = times.map((t) => viewAt(t, mark, width, height).zoom);

    it("only ever draws back, in one move that gathers speed once and loses it once", () => {
      const steps = zooms.slice(1).map((zoom, i) => zooms[i] - zoom);
      for (const step of steps) expect(step).toBeGreaterThanOrEqual(0);
      const fastest = steps.indexOf(Math.max(...steps));
      steps.slice(1).forEach((step, i) => {
        if (i < fastest) expect(step).toBeGreaterThanOrEqual(steps[i]);
        else expect(step).toBeLessThanOrEqual(steps[i]);
      });
    });

    it("starts close, has landed for the eye at 1.2 seconds, and is exactly at rest from 2 seconds on", () => {
      expect(zooms[0]).toBeGreaterThanOrEqual(1.9);
      expect(zooms[0]).toBeLessThanOrEqual(2.6);
      expect(viewAt(1.2, mark, width, height).zoom).toBeLessThan(1.05);
      for (const t of [CAMERA.still, CAMERA.still + 1, 1e5]) {
        const view = viewAt(t, mark, width, height);
        expect(view.zoom).toBe(1);
        for (const [x, y] of [[0, 0], [width, height], [123.4, 56.7]]) {
          expect(atRest(view, x, y)[0]).toBeCloseTo(x, 9);
          expect(atRest(view, x, y)[1]).toBeCloseTo(y, 9);
        }
      }
    });

    it("never looks past the card, where there is no picture", () => {
      for (const t of times) {
        const view = viewAt(t, mark, width, height);
        const [left, top] = atRest(view, 0, 0);
        const [right, bottom] = atRest(view, width, height);
        expect(Math.min(left, top)).toBeGreaterThanOrEqual(-1e-9);
        expect(right).toBeLessThanOrEqual(width + 1e-9);
        expect(bottom).toBeLessThanOrEqual(height + 1e-9);
      }
    });

    it("opens on the corner where the first block drops to the bridge", () => {
      const view = viewAt(0, mark, width, height);
      const x = view.x + (mark.x + CAMERA.corner[0] * mark.scale - view.x) * view.zoom;
      const y = view.y + (mark.y + CAMERA.corner[1] * mark.scale - view.y) * view.zoom;
      expect(x / width).toBeGreaterThan(0.2);
      expect(x / width).toBeLessThan(0.6);
      expect(y / height).toBeGreaterThan(0.15);
      expect(y / height).toBeLessThan(0.5);
    });
  });

  it("starts closer on a phone, where the mark is small, than on a desktop", () => {
    const [phone, desktop] = cards.map(({ width, height, mark }) => viewAt(0, mark, width, height).zoom);
    expect(phone).toBeCloseTo(2.6, 5);
    expect(desktop).toBeCloseTo(1.9, 5);
  });
});

describe("the story", () => {
  const turn = Array.from({ length: CYCLE * 30 }, (_, i) => markFrame(TURN_START + i / 30));

  it("leaves the river quiet once the mark is drawn: loud while it outlines the mark, then a trace for good", () => {
    expect(markFrame(0.9).river).toBeGreaterThan(1.5);
    for (let t = OPENING.settle + 0.6; t < TURN_START + 2 * CYCLE; t += 0.25) expect(markFrame(t).river, `${t}`).toBeLessThanOrEqual(0.25);
  });

  it("draws the second block in water while it is still black: the river is round its end before light is half way into it", () => {
    const { river, light } = OPENING;
    const drawn = (MARK_BOX.width - river.reached) / river.rush + river.late;
    const halfLit = (PASSES.block - light.reached) / light.rush + (PASSES.end - PASSES.block) / 2 / light.beyond;
    expect(drawn).toBeLessThan(halfLit - 0.2);
  });

  it("is over its opening before the first turn, and takes any clock", () => {
    expect(OPENING.settle).toBeLessThan(TURN_START);
    for (const t of [0, 1, TURN_START - 0.01]) expect(markFrame(t).glow).toBe(0);
    for (const odd of [-1, Number.NaN, Number.POSITIVE_INFINITY]) expect(markFrame(odd)).toEqual(markFrame(0));
  });

  it("goes to where the work is, step by step: build, find, fix, check, decide", () => {
    const starts = STEPS.map((step) => BEATS[step]);
    expect(starts).toEqual([...starts].sort((a, b) => a - b));
    STEPS.forEach((step, i) => {
      // Just before the light moves on, when it has had longest to settle.
      const settled = TURN_START + (starts[i + 1] ?? BEATS.cool) - 0.35;
      const { steps } = markFrame(settled);
      const { from, to } = warmAt(settled);
      expect(steps[step], step).toBeGreaterThan(0.8);
      for (const other of STEPS) if (other !== step) expect(steps[other], `${other} during ${step}`).toBe(0);
      if (step === "build" || step === "fix") expect((from + to) / 2, step).toBeLessThan(BRIDGE.left);
      if (step === "find" || step === "check") expect(from, step).toBeGreaterThan(BRIDGE.right - 20);
    });
    // It rests over the bridge, in neither agent's block for the most part.
    const { from, to } = warmAt(TURN_START + BEATS.cool);
    expect((from + to) / 2).toBeGreaterThan(BRIDGE.left);
    expect((from + to) / 2).toBeLessThan(BRIDGE.right);
  });

  it("has at most one phrase on the screen at any moment", () => {
    for (const { steps } of turn) expect(Object.values(steps).filter((lit) => lit > 0).length).toBeLessThanOrEqual(1);
  });

  it("moves without a jump, and never dims the mark by more than a quarter", () => {
    turn.slice(1).forEach((f, i) => {
      for (const part of ["head", "tail"] as const) expect(Math.abs(f[part] - turn[i][part]), `${part} at ${i / 30}`).toBeLessThan(20);
      for (const step of STEPS) expect(Math.abs(f.steps[step] - turn[i].steps[step]), `${step} at ${i / 30}`).toBeLessThan(0.15);
    });
    for (const f of turn) expect(f.shutter).toBeGreaterThan(0.75);
  });

  it("holds, for reduced motion, the warm light most of the way into the second block", () => {
    const { steps } = markFrame(POSTER);
    const { from, to } = warmAt(POSTER);
    expect(to).toBeGreaterThan(BRIDGE.right);
    expect(from).toBeLessThan(BRIDGE.right);
    expect(to).toBeLessThanOrEqual(MARK_BOX.width);
    expect(steps.find).toBeGreaterThan(steps.build);
  });

  it("never strobes: the light comes and goes once a turn, and a turn is far longer than a second (WCAG 2.3.1)", () => {
    const rises = turn.filter((f, i) => i > 0 && f.glow >= 0.5 && turn[i - 1].glow < 0.5);
    expect(rises).toHaveLength(1);
    expect(BEATS.calm).toBeGreaterThan(5); // the soonest a hand can send another
  });
});

describe("sending the light round by hand", () => {
  const calm = TURN_START + BEATS.calm;

  it("starts the next turn from the calm between two, on any turn", () => {
    for (const n of [0, 1, 7]) {
      for (const into of [0.01, 1, CYCLE - BEATS.calm - 0.01]) {
        expect(sendNext(calm + n * CYCLE + into)).toBeCloseTo(TURN_START + (n + 1) * CYCLE, 6);
      }
    }
  });

  it("changes nothing during the opening or while a turn is running", () => {
    for (const t of [0, 1, TURN_START - 0.01, TURN_START, TURN_START + BEATS.find, calm - 0.01, calm + CYCLE - 0.01]) expect(sendNext(t)).toBe(t);
    // So a hand that keeps tapping sends one.
    expect(sendNext(sendNext(calm + 1))).toBe(sendNext(calm + 1));
  });

  it("never makes the picture jump: the light is the same where it leaves and where it lands", () => {
    for (const into of [0.05, 0.7, 1.4]) {
      const [before, after] = [markFrame(calm + into), markFrame(sendNext(calm + into))];
      for (const part of ["glow", "shutter", "river"] as const) expect(after[part], part).toBeCloseTo(before[part], 3);
      for (const step of STEPS) expect(after.steps[step], step).toBeCloseTo(before.steps[step], 3);
    }
  });
});

describe("the mark in the page", () => {
  const html = renderToStaticMarkup(createElement(HeroFigure));

  it("is sent whole by the server: the supplied path, so the hero is complete with no script and no WebGL", () => {
    expect(html).toContain(`d="${HYPHER_MARK_PATH}"`);
    expect(css).toMatch(/\.marketing-hero__card\[data-canvas="on"\] \.hero-mark__box svg \{\s*opacity: 0;/);
    expect(css.match(/\.hero-mark__box svg \{[^}]*opacity: 0/g)).toHaveLength(1);
  });

  it("is a picture with one description: the drawing and the labels are hidden from a screen reader, which gets the sentence", () => {
    expect(html).toMatch(/<p class="sr-only">Illustration of what we are building next[^<]*Not a recording\.[^<]*<\/p>/);
    expect(html).toMatch(/class="hero-mark__box"[^>]*aria-hidden="true"/);
    expect(html).toMatch(/class="hero-mark__labels"[^>]*aria-hidden="true"/);
    // Every step has its words, and the line that says it is not finished is there to be read.
    expect([...html.matchAll(/data-step="(\w+)"/g)].map((m) => m[1])).toEqual([...STEPS]);
    expect(html).toContain(LANDING_NEXT.note);
  });

  it("starts each column where that part of the mark starts, in the labels and in the copy", () => {
    const percent = (name: string) => Number(new RegExp(`--${name}: ([\\d.]+)%;`).exec(css)![1]);
    expect(percent("mark-to")).toBeCloseTo((BRIDGE.right / MARK_BOX.width) * 100, 2);
    expect(rule(".hero-mark__labels")).toContain("grid-template-columns: var(--mark-bridge) calc(var(--mark-to) - var(--mark-bridge)) minmax(0, 1fr);");
    expect(percent("mark-bridge")).toBeCloseTo((BRIDGE.left / MARK_BOX.width) * 100, 2);
    // The labels are as wide as the mark, and the copy as wide as the page, of which the mark takes a share.
    expect(percent("copy-to")).toBeCloseTo((percent("mark-share") * percent("mark-to")) / 100, 2);
    expect(css).toMatch(/\.marketing-hero__copy \{[^}]*grid-template-columns: var\(--copy-to\) minmax\(0, 1fr\);/);
  });

  it("has a still that lies exactly over it: the live picture, as far past the mark on every side as the stylesheet says", () => {
    const [, y, x] = /inset: -([\d.]+)% -([\d.]+)%;/.exec(rule(".hero-mark__box::after"))!.map(Number);
    const [across, down] = [(x / 100) * MARK_BOX.width, (y / 100) * MARK_BOX.height];
    expect(across).toBeCloseTo(down, 1);
    const file = path.resolve(__dirname, "../../../public", /url\("\/([^"]+)"\)/.exec(rule(".hero-mark__box::after"))![1]);
    const bytes = readFileSync(file);
    expect(bytes.toString("latin1", 12, 16)).toBe("VP8 "); // a lossy WebP keeps its size in 14 bits each, here
    const [width, height] = [bytes.readUInt16LE(26) & 0x3fff, bytes.readUInt16LE(28) & 0x3fff];
    expect(width / height).toBeCloseTo((MARK_BOX.width + 2 * across) / (MARK_BOX.height + 2 * down), 2);
    expect(statSync(file).size).toBeLessThan(100_000);
  });

  it("keeps its labels over the still, which reaches past the mark and under them, with no script and no motion too", () => {
    expect(rule(".hero-mark__labels")).toContain("position: relative;");
    // Neither has a layer number, so the later one in the page is on top.
    expect(rule(".hero-mark__box::after") + rule(".hero-mark__labels")).not.toContain("z-index");
    expect(html.indexOf("hero-mark__box")).toBeGreaterThan(-1);
    expect(html.indexOf("hero-mark__labels")).toBeGreaterThan(html.indexOf("hero-mark__box"));
  });

  it("can be paused by hand: the button is over the row of buttons it ends", () => {
    const layer = (selector: string) => Number(/z-index: (\d+);/.exec(rule(selector))![1]);
    expect(layer(".hero-pause")).toBeGreaterThan(layer(".hero-stage"));
  });

  it("never keeps the copy waiting: only the picture and its labels ask whether the canvas is on", () => {
    const asking = [...css.matchAll(/^[^\S\n]*([^{}\n]*\[data-canvas[^{}\n]*)/gm)].map((m) => m[1]);
    expect(asking.length).toBeGreaterThan(4);
    for (const selector of asking) expect(selector).not.toMatch(/\bh1\b|__lede|__copy|marketing-intro|marketing-cta/);
  });
});

describe("the room", () => {
  it("has its floor at the foot of the mark, and works out light for the whole mark with room to blur", () => {
    const bottom = MARK_BOX.height;
    expect(Math.abs(ROOM.floor - bottom)).toBeLessThan(4);
    const { x, y, width, height } = ROOM.light;
    expect(-x).toBeGreaterThan(100);
    expect(-y).toBeGreaterThan(100);
    expect(x + width - MARK_BOX.width).toBeGreaterThan(100);
    expect(y + height - bottom).toBeGreaterThan(100);
  });

  it("never shifts the light at the back so far that a side of the opening covers more than a third of a block", () => {
    for (let t = 0; t < 120; t += 0.5) for (const lean of [[0, 0], [-1, -1], [1, 1]] as const) {
      const [x] = eyeAt(t, lean);
      for (const edge of [0, MARK_BOX.width]) expect(Math.abs(edge - x) * ROOM.depth).toBeLessThan(BRIDGE.left / 3);
    }
  });

  it("sways slowly by itself, and leans with a pointer", () => {
    for (let t = 0; t < 60; t += 1 / 30) expect(Math.hypot(eyeAt(t + 1 / 30)[0] - eyeAt(t)[0], eyeAt(t + 1 / 30)[1] - eyeAt(t)[1])).toBeLessThan(2);
    expect(eyeAt(3, [1, 0])[0]).toBeGreaterThan(eyeAt(3)[0]);
    expect(eyeAt(3, [-1, 0])[0]).toBeLessThan(eyeAt(3)[0]);
  });
});
