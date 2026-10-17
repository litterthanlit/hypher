import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startWarpCanvas, SEEK_EVENT, type WarpCanvas, type WarpParts } from "./warpCanvas";
import { DURATION, fillAt, PULSE, pulseAt, type PulseName } from "./warpStars";

// The story's frame loop, run for real against a stand-in for the browser: a canvas that counts its frames, a clock and
// an animation-frame queue that the test drives by hand. It is what proves "no frame is drawn once the end state is drawn",
// "paused means stopped" and "replay starts again from Apart" without a browser. (The page itself is driven in a real
// browser by the hero's check in the pull request.)

class FakeContext {
  frames = 0;
  canvas: { width: number; height: number; className: string };
  constructor(canvas: { width: number; height: number; className: string }) {
    this.canvas = canvas;
  }
  clearRect() {
    this.frames++; // every painted frame starts here, once
  }
  setTransform() {}
  fillRect() {}
  fill() {}
  createLinearGradient() {
    return { addColorStop() {} };
  }
  createRadialGradient() {
    return { addColorStop() {} };
  }
}

interface FakeCanvas {
  className: string;
  width: number;
  height: number;
  removed: boolean;
  attributes: Record<string, string>;
  context: FakeContext | null;
  setAttribute(name: string, value: string): void;
  getContext(kind: string): FakeContext | null;
  remove(): void;
}

function fakeCanvas(withContext: boolean): FakeCanvas {
  const canvas: FakeCanvas = {
    className: "",
    width: 0,
    height: 0,
    removed: false,
    attributes: {},
    context: null,
    setAttribute(name, value) {
      canvas.attributes[name] = value;
    },
    getContext(kind) {
      if (kind !== "2d" || !withContext) return null;
      canvas.context ??= new FakeContext(canvas);
      return canvas.context;
    },
    remove() {
      canvas.removed = true;
    },
  };
  return canvas;
}

/** A browser the size of one hero stage, with a hand-cranked animation-frame queue. */
function fakeBrowser(options: { context?: boolean } = {}) {
  const canvases: FakeCanvas[] = [];
  const idle: Array<() => void> = [];
  let raf: Array<{ id: number; callback: (now: number) => void }> = [];
  let nextId = 1;
  const listeners = new Map<string, Array<(event: Event) => void>>();
  const attributes: Record<string, string> = {};
  const host = {
    clientWidth: 500,
    clientHeight: 176,
    appendChild() {},
    setAttribute(name: string, value: string) {
      attributes[name] = value;
    },
    removeAttribute(name: string) {
      delete attributes[name];
    },
    addEventListener(type: string, listener: (event: Event) => void) {
      listeners.set(type, [...(listeners.get(type) ?? []), listener]);
    },
    removeEventListener(type: string, listener: (event: Event) => void) {
      listeners.set(type, (listeners.get(type) ?? []).filter((l) => l !== listener));
    },
  };
  vi.stubGlobal("window", {
    devicePixelRatio: 2,
    requestIdleCallback: (callback: () => void) => idle.push(callback),
    cancelIdleCallback: () => {},
    setTimeout,
    clearTimeout,
  });
  vi.stubGlobal("document", {
    createElement: () => {
      const canvas = fakeCanvas(options.context ?? true);
      canvases.push(canvas);
      return canvas;
    },
  });
  vi.stubGlobal("getComputedStyle", () => ({ color: "rgb(244, 244, 242)" }));
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal("Path2D", class {});
  vi.stubGlobal("requestAnimationFrame", (callback: (now: number) => void) => {
    const id = nextId++;
    raf.push({ id, callback });
    return id;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => {
    raf = raf.filter((entry) => entry.id !== id);
  });

  let now = 1000;
  return {
    host: host as unknown as HTMLElement,
    attributes,
    canvases,
    /** Runs the page's idle callback: the canvas is built. */
    idle: () => idle.splice(0).forEach((callback) => callback()),
    /** How many animation frames are waiting: 0 means the loop is stopped. */
    pending: () => raf.length,
    /** Runs one animation frame, `ms` after the last. */
    frame(ms = 1000 / 60) {
      now += ms;
      const queue = raf;
      raf = [];
      for (const entry of queue) entry.callback(now);
    },
    /** Runs frames at 60 a second for `seconds`, or until the loop stops. */
    play(seconds: number) {
      const frames = Math.round(seconds * 60);
      let ran = 0;
      for (let i = 0; i < frames && raf.length > 0; i++) {
        this.frame();
        ran++;
      }
      return ran;
    },
    seek(time: number) {
      for (const listener of listeners.get(SEEK_EVENT) ?? []) listener({ detail: time } as unknown as Event);
    },
    listenerCount: () => (listeners.get(SEEK_EVENT) ?? []).length,
    frames: () => canvases[0]?.context?.frames ?? 0,
  };
}

function fakeParts() {
  const seal = { opacity: null as string | null, setAttribute: vi.fn((name: string, value: string) => void (name === "opacity" && (seal.opacity = value))), removeAttribute: vi.fn(() => void (seal.opacity = null)) };
  const glow = () => {
    const style = { opacity: "" as string, removeProperty: vi.fn((name: string) => void (name === "opacity" && (style.opacity = ""))) };
    return { style };
  };
  const glows = { from: glow(), to: glow(), whole: glow() };
  const parts = { seal, glows } as unknown as WarpParts;
  return { seal, glows, parts };
}

describe("the story's frame loop", () => {
  let browser: ReturnType<typeof fakeBrowser>;
  let warp: WarpCanvas;
  let parts: ReturnType<typeof fakeParts>;
  const hooks = { onEnd: vi.fn(), onUnavailable: vi.fn() };

  beforeEach(() => {
    hooks.onEnd.mockClear();
    hooks.onUnavailable.mockClear();
    browser = fakeBrowser();
    parts = fakeParts();
  });
  afterEach(() => {
    warp?.dispose();
    vi.unstubAllGlobals();
  });

  const start = () => {
    warp = startWarpCanvas(browser.host, parts.parts, hooks);
    browser.idle();
    return warp;
  };

  it("builds the canvas after the page is idle, draws Apart once and then waits: no loop until it is told to run", () => {
    warp = startWarpCanvas(browser.host, parts.parts, hooks);
    expect(browser.canvases).toHaveLength(0);
    browser.idle();
    expect(browser.canvases).toHaveLength(1);
    expect(browser.canvases[0].className).toBe("ws-canvas");
    expect(browser.canvases[0].attributes["aria-hidden"]).toBe("true");
    // Sized to the host at the capped pixel ratio, and one frame drawn: the first, Apart.
    expect(browser.canvases[0].width).toBe(1000);
    expect(browser.canvases[0].height).toBe(352);
    expect(browser.frames()).toBe(1);
    expect(browser.pending()).toBe(0);
    expect(parts.seal.opacity).toBe("1.0000");
    expect(parts.glows.from.style.opacity).toBe("0.0000");
    // Nothing runs on its own, however long the page waits.
    browser.frame();
    browser.frame();
    expect(browser.frames()).toBe(1);
  });

  it("plays the story once, in about 6.2 seconds at 60 a second, then stops: not one more frame, and the stage is told once", () => {
    start().setRunning(true);
    expect(browser.pending()).toBe(1);
    const ran = browser.play(DURATION + 2);
    // 6.2 seconds of 60ths of a second, and the first frame (clock 0) is one more.
    expect(ran).toBeGreaterThanOrEqual(DURATION * 60);
    expect(ran).toBeLessThanOrEqual(DURATION * 60 + 3);
    expect(hooks.onEnd).toHaveBeenCalledTimes(1);
    expect(browser.pending()).toBe(0);
    const drawn = browser.frames();
    expect(drawn).toBe(ran + 1); // the frames it ran, and Apart
    // Asking for more does nothing: the loop is cancelled, and a stage that says "run" again does not start it.
    browser.frame();
    browser.frame();
    warp.setRunning(false);
    warp.setRunning(true);
    expect(browser.pending()).toBe(0);
    browser.play(1);
    expect(browser.frames()).toBe(drawn);
    expect(hooks.onEnd).toHaveBeenCalledTimes(1);
    // The last frame it drew is the end state: the whole mark. The fill is full, the glows are at nothing.
    expect(parts.seal.opacity).toBe("0.0000");
    for (const side of ["from", "to", "whole"] as const) expect(parts.glows[side].style.opacity).toBe("0.0000");
  });

  it("stops completely when paused and picks up where it left off: it neither skips ahead nor starts over", () => {
    start().setRunning(true);
    const first = browser.play(2.5);
    const before = browser.frames();
    warp.setRunning(false);
    expect(browser.pending()).toBe(0);
    browser.frame();
    browser.frame(5000);
    expect(browser.frames()).toBe(before);
    warp.setRunning(true);
    // A long wait while paused is not time the story spends: the rest of it takes the rest of its seconds.
    const second = browser.play(DURATION);
    expect(hooks.onEnd).toHaveBeenCalledTimes(1);
    expect(first + second).toBeGreaterThanOrEqual(DURATION * 60 - 3);
    expect(first + second).toBeLessThanOrEqual(DURATION * 60 + 6);
  });

  it("never moves the clock on by more than a tenth of a second at a time: a stalled frame does not skip the story", () => {
    start().setRunning(true);
    browser.frame(); // the first frame
    browser.frame(10_000); // a stall of ten seconds
    expect(hooks.onEnd).not.toHaveBeenCalled();
    expect(browser.pending()).toBe(1);
    browser.seek(0);
    const frames = browser.play(DURATION);
    expect(frames).toBeGreaterThan(DURATION * 60 - 3);
  });

  it("hands one clock to the stars, the fill and the pulses: seeking paints that moment in all of them", () => {
    start();
    browser.seek(0.3);
    expect(parts.seal.opacity).toBe("1.0000");
    expect(parts.glows.from.style.opacity).toBe("0.0000");
    browser.seek(PULSE.from.start + PULSE.from.rise);
    expect(parts.glows.from.style.opacity).toBe(pulseAt("from", PULSE.from.start + PULSE.from.rise).toFixed(4));
    expect(Number(parts.glows.from.style.opacity)).toBeCloseTo(PULSE.from.peak, 4);
    expect(parts.glows.to.style.opacity).toBe("0.0000");
    browser.seek(4.7);
    expect(parts.seal.opacity).toBe((1 - fillAt(4.7)).toFixed(4));
    expect(Number(parts.seal.opacity)).toBeGreaterThan(0);
    expect(Number(parts.seal.opacity)).toBeLessThan(1);
    const to = PULSE.to.start + PULSE.to.rise;
    browser.seek(to);
    expect(parts.seal.opacity).toBe("0.0000");
    for (const side of ["to", "whole"] as PulseName[]) expect(parts.glows[side].style.opacity).toBe(pulseAt(side, to).toFixed(4));
    expect(Number(parts.glows.to.style.opacity)).toBeCloseTo(PULSE.to.peak, 4);
    expect(parts.glows.from.style.opacity).toBe("0.0000");
    // A time past the end is the end, and a time that is not a time is ignored. Seeking never starts the loop or ends the story.
    browser.seek(DURATION + 50);
    expect(parts.seal.opacity).toBe("0.0000");
    const frames = browser.frames();
    browser.seek(Number.NaN);
    expect(browser.frames()).toBe(frames);
    expect(browser.pending()).toBe(0);
    expect(hooks.onEnd).not.toHaveBeenCalled();
  });

  it("writes only what changed: the fill and each glow are set when their value moves, and not again while it holds", () => {
    start().setRunning(true);
    browser.play(0.4); // all of it in Apart: nothing moves
    const sealCalls = parts.seal.setAttribute.mock.calls.length;
    expect(sealCalls).toBe(1);
    browser.play(1.5); // the left glow moves, the fill and the right glows do not
    expect(parts.seal.setAttribute.mock.calls.length).toBe(1);
    expect(Number(parts.glows.from.style.opacity)).toBeGreaterThan(0);
    expect(parts.glows.to.style.opacity).toBe("0.0000");
  });

  it("goes back to Apart on replay and plays through again, telling the stage a second time when it ends", () => {
    start().setRunning(true);
    browser.play(DURATION + 1);
    expect(hooks.onEnd).toHaveBeenCalledTimes(1);
    expect(parts.seal.opacity).toBe("0.0000");
    // What the stage does when the story has ended: it stops asking for frames, and when Replay is pressed starts the story over.
    warp.setRunning(false);
    warp.replay();
    expect(parts.seal.opacity).toBe("1.0000");
    expect(browser.pending()).toBe(0);
    const drawn = browser.frames();
    warp.setRunning(true);
    expect(browser.pending()).toBe(1);
    browser.play(1);
    expect(browser.frames()).toBeGreaterThan(drawn + 50);
    expect(hooks.onEnd).toHaveBeenCalledTimes(1);
    browser.play(DURATION + 1);
    expect(hooks.onEnd).toHaveBeenCalledTimes(2);
    expect(browser.pending()).toBe(0);
    const done = browser.frames();
    browser.play(2);
    expect(browser.frames()).toBe(done);
  });

  it("has no story without a 2D context: it tells the stage, builds nothing, and runs nothing", () => {
    vi.unstubAllGlobals();
    browser = fakeBrowser({ context: false });
    warp = startWarpCanvas(browser.host, parts.parts, hooks);
    browser.idle();
    expect(hooks.onUnavailable).toHaveBeenCalledTimes(1);
    expect(browser.listenerCount()).toBe(0);
    warp.setRunning(true);
    expect(browser.pending()).toBe(0);
    expect(hooks.onEnd).not.toHaveBeenCalled();
  });

  it("gives the stage back as the server sent it when it is taken down: no loop, no canvas, the seal and the glows reset", () => {
    start().setRunning(true);
    browser.play(1.2);
    expect(browser.pending()).toBe(1);
    expect(browser.listenerCount()).toBe(1);
    warp.dispose();
    expect(browser.pending()).toBe(0);
    expect(browser.listenerCount()).toBe(0);
    expect(browser.canvases[0].removed).toBe(true);
    expect(parts.seal.opacity).toBeNull();
    for (const side of ["from", "to", "whole"] as const) expect(parts.glows[side].style.opacity).toBe("");
    // And the idle callback of a stage that was taken down before it ran builds nothing.
    vi.unstubAllGlobals();
    browser = fakeBrowser();
    const early = startWarpCanvas(browser.host, parts.parts, hooks);
    early.dispose();
    browser.idle();
    expect(browser.canvases).toHaveLength(0);
  });
});
