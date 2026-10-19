import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startWarpCanvas, SEEK_EVENT, type WarpCanvas, type WarpParts } from "./warpCanvas";
import { BLOOM, bloomAt, CYCLE, glowAt, glowOpacity, GLOW_NAMES, GLOWS, phaseAt, START_OFFSET, TIMES, type GlowName } from "./warpStars";

// The story's frame loop, run for real against a stand-in for the browser: canvases that count what is drawn on them, a
// clock and an animation-frame queue that the test drives by hand. It is what proves "the story loops for ever and paints
// nothing in the rest", "paused means stopped", "it goes on from where it was" and "the bloom is made of small canvases and
// never of a filter" without a browser. (The page itself is driven in a real browser by the hero's check in the pull request.)

interface Draw {
  source: FakeCanvas;
  from: [number, number];
  to: [number, number];
  alpha: number;
  operation: string;
}

class FakeContext {
  /** Whole frames: every one starts with a clear of the whole canvas. */
  frames = 0;
  fillRects = 0;
  fills = 0;
  draws: Draw[] = [];
  /** Every composite operation that something was painted with. */
  operations = new Set<string>();
  gradients = 0;
  saves = 0;
  restores = 0;
  clips: unknown[] = [];
  filterWrites = 0;
  shadowWrites = 0;
  globalAlpha = 1;
  globalCompositeOperation = "source-over";
  imageSmoothingEnabled = false;
  imageSmoothingQuality = "low";
  fillStyle: unknown = "";
  canvas: FakeCanvas;
  constructor(canvas: FakeCanvas) {
    this.canvas = canvas;
  }
  set filter(_: string) {
    this.filterWrites++;
  }
  set shadowBlur(_: number) {
    this.shadowWrites++;
  }
  clearRect(_x: number, _y: number, width: number, height: number) {
    if (width >= this.canvas.width && height >= this.canvas.height) this.frames++; // every painted frame starts here, once
  }
  setTransform() {}
  save() {
    this.saves++;
  }
  restore() {
    this.restores++;
  }
  clip(path: unknown) {
    this.clips.push(path);
  }
  fillRect() {
    this.fillRects++;
    this.operations.add(this.globalCompositeOperation);
  }
  fill() {
    this.fills++;
    this.operations.add(this.globalCompositeOperation);
  }
  drawImage(source: FakeCanvas, ...args: number[]) {
    const [sw, sh, dw, dh] = args.length === 8 ? [args[2], args[3], args[6], args[7]] : [source.width, source.height, source.width, source.height];
    this.draws.push({ source, from: [sw, sh], to: [dw, dh], alpha: this.globalAlpha, operation: this.globalCompositeOperation });
    this.operations.add(this.globalCompositeOperation);
  }
  createLinearGradient() {
    this.gradients++;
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

/** A stand-in browser the size of one hero stage, with a hand-cranked animation-frame queue. `failOn` makes the nth canvas have no context. */
function fakeBrowser(options: { context?: boolean; dpr?: number; failOn?: number } = {}) {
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
    devicePixelRatio: options.dpr ?? 2,
    requestIdleCallback: (callback: () => void) => idle.push(callback),
    cancelIdleCallback: () => {},
    setTimeout,
    clearTimeout,
  });
  vi.stubGlobal("document", {
    createElement: () => {
      const index = canvases.length;
      const withContext = (options.context ?? true) && options.failOn !== index;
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
      canvases.push(canvas);
      return canvas;
    },
  });
  vi.stubGlobal("getComputedStyle", () => ({ color: "rgb(244, 244, 242)" }));
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal("Path2D", class { rect() {} });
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
    /** The canvas the visitor sees, the first made. */
    main: () => canvases[0],
    /** Frames painted on it. */
    frames: () => canvases[0]?.context?.frames ?? 0,
    /** All the offscreen canvases the bloom is made of, in the order they were made: the star layer, the halvings, and the soft one last. */
    offscreen: () => canvases.slice(1),
  };
}

/** The stage's parts: each glow keeps the opacity it was last given, and how many times it was written. */
function fakeParts() {
  const glow = () => {
    const state = { opacity: "", writes: 0 };
    const style = {
      get opacity() {
        return state.opacity;
      },
      set opacity(value: string) {
        state.opacity = value;
        state.writes++;
      },
      removeProperty: vi.fn((name: string) => void (name === "opacity" && (state.opacity = ""))),
    };
    return { style, state };
  };
  const glows = { fromBloom: glow(), from: glow(), toBloom: glow(), to: glow() };
  const parts = { glows } as unknown as WarpParts;
  const opacity = (name: GlowName) => glows[name].style.opacity;
  const writes = (name: GlowName) => glows[name].state.writes;
  return { glows, parts, opacity, writes };
}

describe("the story's frame loop", () => {
  let browser: ReturnType<typeof fakeBrowser>;
  let warp: WarpCanvas;
  let parts: ReturnType<typeof fakeParts>;
  const hooks = { onUnavailable: vi.fn() };

  beforeEach(() => {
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
  /** The value a glow is given at a time, as the loop writes it. */
  const glowAtFixed = (name: GlowName, t: number) => glowOpacity(name, t).toFixed(3);

  it("builds the canvas after the page is idle, draws the first frame once and then waits: no loop until it is told to run", () => {
    warp = startWarpCanvas(browser.host, parts.parts, hooks);
    expect(browser.canvases).toHaveLength(0);
    browser.idle();
    expect(browser.main().className).toBe("ws-canvas");
    expect(browser.main().attributes["aria-hidden"]).toBe("true");
    // Sized to the host at the capped pixel ratio, and one frame drawn: the first, which is the first turn's start (START_OFFSET).
    expect(browser.main().width).toBe(1000);
    expect(browser.main().height).toBe(352);
    expect(browser.frames()).toBe(1);
    expect(browser.pending()).toBe(0);
    for (const name of GLOW_NAMES) expect(parts.opacity(name)).toBe(glowAtFixed(name, START_OFFSET));
    expect(browser.attributes["data-ready"]).toBe("true");
    // Nothing runs on its own, however long the page waits.
    browser.frame();
    browser.frame();
    expect(browser.frames()).toBe(1);
  });

  describe("the first turn", () => {
    it("opens partway into the build and not on the calm: the first frame already has stars in flight, a glow and a bloom", () => {
      expect(phaseAt(START_OFFSET)).toBe("build");
      start();
      const [layer] = browser.offscreen();
      // The first frame is the moment START_OFFSET: the stars are many (each is a rectangle on the star layer), the left block glows
      // and the bloom is laid over them at the strength that moment has.
      const stars = layer.context!.fillRects;
      expect(stars).toBeGreaterThan(100);
      for (const name of GLOW_NAMES) expect(parts.opacity(name)).toBe(glowAtFixed(name, START_OFFSET));
      expect(Number(parts.opacity("from"))).toBeGreaterThan(0.1);
      expect(browser.main().context!.draws.at(-1)!.alpha).toBeCloseTo(bloomAt(START_OFFSET), 12);
      // The turn's own start is nothing like it: a frame of the calm paints one rectangle (the ink pass) and no star.
      browser.seek(0);
      expect(layer.context!.fillRects - stars).toBeLessThanOrEqual(2);
    });

    it("is the same however long the stage waits: it stays on that frame off screen, and the story goes on from that very moment when it is seen", () => {
      start();
      for (let i = 0; i < 30; i++) browser.frame();
      expect(browser.frames()).toBe(1);
      for (const name of GLOW_NAMES) expect(parts.opacity(name)).toBe(glowAtFixed(name, START_OFFSET));
      // Seen: the first frame of the loop adds no time (the clock moves only from the frame after), so the way in is continuous.
      warp.setRunning(true);
      browser.frame();
      for (const name of GLOW_NAMES) expect(parts.opacity(name)).toBe(glowAtFixed(name, START_OFFSET));
      browser.play(0.5);
      expect(Number(parts.opacity("from"))).toBeGreaterThan(glowAt("from", START_OFFSET));
      expect(Number(parts.opacity("from"))).toBeLessThanOrEqual(glowAt("from", START_OFFSET + 0.52) + 0.01);
    });

    it("goes round to 0 at its end and not back to the offset, and every turn after it is whole", () => {
      start().setRunning(true);
      // The first turn has CYCLE - START_OFFSET seconds to go. Just before the wrap every glow is out (the rest at the turn's end)...
      browser.play(CYCLE - START_OFFSET - 0.2);
      for (const name of GLOW_NAMES) expect(Number(parts.opacity(name)), `${name} before the wrap`).toBe(0);
      // ...and a third of a second after it the story is at the start of the calm, as it is at the start of every turn: its
      // glow is a few hundredths, and nowhere near what it is at the offset.
      browser.play(0.5);
      expect(Number(parts.opacity("from"))).toBeGreaterThan(glowAt("from", 0.1));
      expect(Number(parts.opacity("from"))).toBeLessThan(glowAt("from", 0.6));
      expect(Number(parts.opacity("from"))).toBeLessThan(0.5 * glowAt("from", START_OFFSET));
      // The second turn is the whole story: it reaches the flare TIMES.flare after its start, which a turn that started at the
      // offset would have passed START_OFFSET ago.
      browser.play(TIMES.flare - 0.3);
      expect(Number(parts.opacity("to"))).toBeGreaterThan(0.9 * GLOWS.to.peak);
      // And so is the third: the wrap sends it to 0 every time.
      browser.play(CYCLE - TIMES.flare - 0.2);
      for (const name of GLOW_NAMES) expect(Number(parts.opacity(name)), `${name} before the second wrap`).toBe(0);
      browser.play(0.5);
      expect(Number(parts.opacity("from"))).toBeLessThan(glowAt("from", 0.6));
      expect(Number(parts.opacity("from"))).toBeLessThan(0.5 * glowAt("from", START_OFFSET));
      browser.play(TIMES.flare - 0.3);
      expect(Number(parts.opacity("to"))).toBeGreaterThan(0.9 * GLOWS.to.peak);
    });

    it("is for the first turn of a mount only: a stage that is taken down and built again opens there again", () => {
      start().setRunning(true);
      browser.play(CYCLE + 1);
      warp.dispose();
      vi.unstubAllGlobals();
      browser = fakeBrowser();
      parts = fakeParts();
      start();
      for (const name of GLOW_NAMES) expect(parts.opacity(name)).toBe(glowAtFixed(name, START_OFFSET));
    });
  });

  it("loops for ever: the clock goes round the turn and starts again, with every glow at nothing on both sides of the wrap", () => {
    start().setRunning(true);
    expect(browser.pending()).toBe(1);
    // Three turns, and still going. At each wrap every glow is at nothing: there is nothing to jump to. The first turn began
    // START_OFFSET in, so it is that much shorter; every turn after it is whole.
    for (let turn = 1; turn <= 3; turn++) {
      browser.play((turn === 1 ? CYCLE - START_OFFSET : CYCLE) - 0.3);
      expect(browser.pending()).toBe(1);
      for (const name of GLOW_NAMES) expect(Number(parts.opacity(name)), `${turn} ${name} before the wrap`).toBe(0);
      browser.play(0.4);
      for (const name of GLOW_NAMES) expect(Number(parts.opacity(name)), `${turn} ${name} after the wrap`).toBeLessThan(0.05);
    }
    // And the story is told each time: mid-turn the left block glows, and the right block's flare comes later.
    browser.seek(5.8);
    expect(Number(parts.opacity("from"))).toBeGreaterThan(0.5);
    browser.seek(TIMES.flare);
    expect(Number(parts.opacity("to"))).toBeCloseTo(GLOWS.to.peak, 3);
    expect(browser.pending()).toBe(1);
  });

  it("has no hold and no end: the glows move all through the turn and are never left at a final value, and the rest paints nothing", () => {
    // The turn's last stretch is a rest with only the blocks: nothing changes there, so the loop keeps time and paints nothing.
    start().setRunning(true);
    browser.seek(TIMES.dark + 0.05);
    const resting = browser.frames();
    browser.play(CYCLE - TIMES.dark - 0.2);
    expect(browser.frames()).toBe(resting);
    expect(browser.pending()).toBe(1);
    // Then the wrap: it paints again, from the start of the next turn.
    browser.play(0.3);
    expect(browser.frames()).toBeGreaterThan(resting);
    // Everywhere else it paints a frame for every frame of the loop.
    const before = browser.frames();
    browser.play(1);
    expect(browser.frames() - before).toBeGreaterThanOrEqual(59);
  });

  it("stops completely when paused and picks up where it left off: it neither skips ahead nor starts over", () => {
    start().setRunning(true);
    browser.seek(0); // from the start of a turn, as every turn after the first is
    browser.play(2.5);
    const before = browser.frames();
    const at = Number(parts.opacity("from"));
    expect(at).toBeGreaterThan(0.1);
    warp.setRunning(false);
    expect(browser.pending()).toBe(0);
    browser.frame();
    browser.frame(5000);
    expect(browser.frames()).toBe(before);
    expect(Number(parts.opacity("from"))).toBe(at);
    warp.setRunning(true);
    // A long wait while paused is not time the story spends: 1.5 seconds on it is about 4 seconds in, still the build...
    browser.play(1.5);
    expect(Number(parts.opacity("from"))).toBeGreaterThan(glowAt("from", 3.8));
    expect(Number(parts.opacity("from"))).toBeLessThan(glowAt("from", 4.2));
    // ...and it went on from where it was, not from the start (which is 0.3 or so at this point of the build).
    expect(Number(parts.opacity("from"))).toBeGreaterThan(at);
  });

  it("never moves the clock on by more than a tenth of a second at a time: a stalled frame does not skip the story", () => {
    start().setRunning(true);
    browser.frame(); // the first frame
    browser.frame(10_000); // a stall of ten seconds
    // A tenth of a second past where the first turn began, and not ten seconds: neither skipped ahead nor sent back.
    expect(Number(parts.opacity("from"))).toBeLessThanOrEqual(glowAt("from", START_OFFSET + 0.11) + 0.01);
    expect(Number(parts.opacity("from"))).toBeGreaterThanOrEqual(glowAt("from", START_OFFSET) - 0.01);
    expect(browser.pending()).toBe(1);
    browser.seek(0);
    const frames = browser.play(CYCLE);
    expect(frames).toBeGreaterThan(CYCLE * 60 - 3);
  });

  it("hands one clock to the stars and the glows: seeking paints that moment in all of them", () => {
    start();
    browser.seek(0.3);
    for (const name of GLOW_NAMES) expect(parts.opacity(name)).toBe(glowAtFixed(name, 0.3));
    expect(parts.opacity("to")).toBe("0.000");
    browser.seek(5.8);
    for (const name of GLOW_NAMES) expect(parts.opacity(name)).toBe(glowAtFixed(name, 5.8));
    expect(Number(parts.opacity("from"))).toBeGreaterThan(0.5);
    expect(Number(parts.opacity("fromBloom"))).toBeGreaterThan(0.3);
    expect(Number(parts.opacity("from"))).toBeGreaterThan(Number(parts.opacity("to")));
    // The flare: the right block's glows are at their strongest, the left block's mostly gone.
    browser.seek(TIMES.flare);
    expect(Number(parts.opacity("to"))).toBeCloseTo(GLOWS.to.peak, 4);
    expect(Number(parts.opacity("toBloom"))).toBeCloseTo(GLOWS.toBloom.peak, 4);
    expect(Number(parts.opacity("from"))).toBeLessThan(0.5 * GLOWS.from.peak);
    // The rest is the blocks alone; a time past the loop is its start, and a time that is not a time is ignored.
    browser.seek(TIMES.dark + 0.1);
    for (const name of GLOW_NAMES) expect(parts.opacity(name)).toBe("0.000");
    browser.seek(CYCLE + 50);
    for (const name of GLOW_NAMES) expect(parts.opacity(name)).toBe("0.000");
    // Seeking never starts the loop.
    const frames = browser.frames();
    browser.seek(Number.NaN);
    expect(browser.frames()).toBe(frames);
    expect(browser.pending()).toBe(0);
  });

  it("writes only what changed: a glow is set when its value moves, and not again while it holds", () => {
    start().setRunning(true);
    // The first frame set every glow once.
    for (const name of GLOW_NAMES) expect(parts.writes(name)).toBe(1);
    // From the start of a turn (as every turn after the first is) the right block's glows follow the stream half a second
    // behind, so for the first 0.4 seconds they hold at 0 and are not written again.
    browser.seek(0);
    const [to, toBloom, from] = [parts.writes("to"), parts.writes("toBloom"), parts.writes("from")];
    browser.play(0.4);
    expect(parts.writes("to")).toBe(to);
    expect(parts.writes("toBloom")).toBe(toBloom);
    expect(parts.writes("from") - from).toBeGreaterThan(3);
    // A frame that does not move a glow does not write it: never more than one write for each frame painted, and a slow glow
    // is written in steps of a hundredth, so in a second of the build's top it is written a handful of times and not 60.
    browser.seek(5);
    const before = parts.writes("fromBloom");
    browser.play(1);
    expect(parts.writes("from")).toBeLessThanOrEqual(browser.frames());
    expect(parts.writes("fromBloom") - before).toBeLessThan(25);
    // And through the rest nothing is written at all.
    browser.seek(TIMES.dark + 0.05);
    const written = GLOW_NAMES.map((name) => parts.writes(name));
    browser.seek(TIMES.dark + 0.2);
    expect(GLOW_NAMES.map((name) => parts.writes(name))).toEqual(written);
  });

  describe("the bloom", () => {
    const peak = TIMES.full;

    it("is made of the star layer drawn into smaller and smaller canvases, each half the last, and a quarter and a sixteenth of the CSS size are the soft ones", () => {
      start();
      // The star layer is the canvas's size; the halvings go on to the sixteenth of the CSS size, which at a pixel ratio of 2 is the fifth.
      const [layer, ...rest] = browser.offscreen();
      expect([layer.width, layer.height]).toEqual([1000, 352]);
      const steps = rest.slice(0, -1);
      const soft = rest.at(-1)!;
      expect(steps.map((step) => [step.width, step.height])).toEqual([
        [500, 176],
        [250, 88],
        [125, 44],
        [63, 22],
        [32, 11],
      ]);
      // The soft canvas is the size of the sharpest copy: the quarter of the CSS size.
      expect([soft.width, soft.height]).toEqual([125, 44]);
      expect(BLOOM.map((pass) => pass.divisor)).toEqual([4, 16]);
      // The canvases the bloom is made of are made at the start and not again: nothing is created while it plays.
      const made = browser.canvases.length;
      browser.seek(peak);
      browser.seek(2);
      expect(browser.canvases).toHaveLength(made);
    });

    it("runs at the peak: the layer is halved down the chain, the copies are added into the soft canvas, and it is drawn over the stars", () => {
      start();
      browser.seek(peak);
      const [layer, ...rest] = browser.offscreen();
      const steps = rest.slice(0, -1);
      const soft = rest.at(-1)!;
      // Each halving draws the one before it, whole, at half the size.
      let from = layer;
      for (const step of steps) {
        const draw = step.context!.draws.at(-1)!;
        expect(draw.source).toBe(from);
        expect(draw.from).toEqual([from.width, from.height]);
        expect(draw.to).toEqual([step.width, step.height]);
        expect(draw.to[0]).toBeLessThanOrEqual(Math.ceil(draw.from[0] / 2));
        from = step;
      }
      // The soft canvas adds the quarter and the sixteenth, each at its own gain, in `lighter`.
      const added = soft.context!.draws.slice(-BLOOM.length);
      expect(added.map((draw) => draw.operation)).toEqual(["lighter", "lighter"]);
      expect(added.map((draw) => draw.alpha)).toEqual(BLOOM.map((pass) => pass.gain));
      expect(added[0].source).toBe(steps[2]); // the quarter of the CSS size
      expect(added[1].source).toBe(steps[4]); // the sixteenth
      expect(added[1].from[0]).toBeLessThan(added[0].from[0]);
      // The visible canvas gets the crisp layer as it is, then the soft canvas over it, at the strength the intensity gives, as
      // plain `source-over`: coverage adds up and the ink never goes past itself.
      const draws = browser.main().context!.draws.slice(-2);
      expect(draws[0].source).toBe(layer);
      expect(draws[0].operation).toBe("source-over");
      expect(draws[0].alpha).toBe(1);
      expect(draws[1].source).toBe(soft);
      expect(draws[1].operation).toBe("source-over");
      expect(draws[1].alpha).toBeCloseTo(bloomAt(peak), 12);
      expect(draws[1].alpha).toBe(1);
      expect(draws[1].to).toEqual([1000, 352]);
    });

    it("grows with the intensity and is skipped where it could not be seen: none at the start, none in the rest", () => {
      start();
      const soft = browser.offscreen().at(-1)!;
      const bloomDraws = () => soft.context!.draws.length;
      // The first frame is the first turn's start, which is into the build: there is a bloom already.
      expect(bloomDraws()).toBeGreaterThan(0);
      const first = bloomDraws();
      browser.seek(0);
      expect(bloomDraws()).toBe(first);
      browser.seek(TIMES.dark + 0.1);
      expect(bloomDraws()).toBe(first);
      // From the calm on there is some, and it is stronger as the build goes on, to the peak.
      const strength = (t: number) => {
        browser.seek(t);
        return browser.main().context!.draws.at(-1)!.alpha;
      };
      const [a, b, c, d] = [2, 3.5, 5, peak].map(strength);
      expect(a).toBeGreaterThan(0);
      expect(a).toBeLessThan(b);
      expect(b).toBeLessThan(c);
      expect(c).toBeLessThan(d);
      expect(bloomDraws()).toBeGreaterThan(first);
    });

    it("never calls the 2D context's filter, or a shadow blur: the soft copies are plain draws of smaller canvases", () => {
      start().setRunning(true);
      browser.play(CYCLE + 1);
      for (const canvas of browser.canvases) {
        expect(canvas.context!.filterWrites).toBe(0);
        expect(canvas.context!.shadowWrites).toBe(0);
      }
      // Every operation anywhere is one of four: add (the stars, and the soft copies), make the ink one colour again, cut, or paint over.
      const operations = new Set(browser.canvases.flatMap((canvas) => [...canvas.context!.operations]));
      expect([...operations].sort()).toEqual(["destination-in", "lighter", "source-in", "source-over"]);
      expect(browser.main().context!.operations.has("lighter")).toBe(false);
    });

    it("cuts the crisp stars to the supplied path on the star layer only, once a frame: the visible canvas and the soft copies are never cut", () => {
      start();
      const [layer, ...rest] = browser.offscreen();
      const fills = layer.context!.fills;
      browser.seek(peak);
      expect(layer.context!.fills).toBe(fills + 1);
      browser.seek(3);
      expect(layer.context!.fills).toBe(fills + 2);
      for (const canvas of [browser.main(), ...rest]) {
        expect(canvas.context!.fills).toBe(0);
        expect(canvas.context!.operations.has("destination-in")).toBe(false);
      }
      // The stars are painted on the bridge's box only (a clip, once a frame, restored after it), and every pixel is made the ink again.
      expect(layer.context!.clips).toHaveLength(fills + 2);
      expect(layer.context!.saves).toBe(layer.context!.restores);
      expect(layer.context!.saves).toBe(layer.context!.clips.length);
      expect(layer.context!.operations.has("source-in")).toBe(true);
      for (const canvas of [browser.main(), ...rest]) expect(canvas.context!.clips).toHaveLength(0);
      // The stars are drawn on the layer, and nowhere else: one gradient made once, on it.
      expect(layer.context!.gradients).toBe(1);
      expect(layer.context!.fillRects).toBeGreaterThan(0);
      for (const canvas of [browser.main(), ...rest]) expect(canvas.context!.fillRects).toBe(0);
      expect(layer.context!.operations.has("destination-in")).toBe(true);
    });

    it("keeps the pixel ratio at 2 at most, and makes the same bloom, in CSS pixels, on a plain screen", () => {
      vi.unstubAllGlobals();
      browser = fakeBrowser({ dpr: 3 });
      start();
      expect(browser.main().width).toBe(1000);
      expect(browser.main().height).toBe(352);
      vi.unstubAllGlobals();
      browser = fakeBrowser({ dpr: 1 });
      start();
      expect([browser.main().width, browser.main().height]).toEqual([500, 176]);
      const [layer, ...rest] = browser.offscreen();
      const soft = rest.at(-1)!;
      expect([layer.width, layer.height]).toEqual([500, 176]);
      // A quarter of the CSS size is the second halving here, and a sixteenth is the fourth: 125 and 32 CSS pixels across, as before.
      expect(rest.slice(0, -1).map((step) => step.width)).toEqual([250, 125, 63, 32]);
      expect([soft.width, soft.height]).toEqual([125, 44]);
      browser.seek(peak);
      const added = soft.context!.draws.slice(-2);
      expect(added[0].source).toBe(rest[1]);
      expect(added[1].source).toBe(rest[3]);
    });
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
  });

  it("has no story if one of its offscreen canvases cannot be made either: it takes the canvas down, tells the stage, and runs nothing", () => {
    vi.unstubAllGlobals();
    browser = fakeBrowser({ failOn: 3 });
    warp = startWarpCanvas(browser.host, parts.parts, hooks);
    browser.idle();
    expect(hooks.onUnavailable).toHaveBeenCalledTimes(1);
    expect(browser.main().removed).toBe(true);
    expect(browser.listenerCount()).toBe(0);
    warp.setRunning(true);
    expect(browser.pending()).toBe(0);
  });

  it("gives the stage back as the server sent it when it is taken down: no loop, no canvas, the glows reset", () => {
    start().setRunning(true);
    browser.play(1.2);
    expect(browser.pending()).toBe(1);
    expect(browser.listenerCount()).toBe(1);
    warp.dispose();
    expect(browser.pending()).toBe(0);
    expect(browser.listenerCount()).toBe(0);
    expect(browser.main().removed).toBe(true);
    for (const name of GLOW_NAMES) expect(parts.opacity(name)).toBe("");
    // And the idle callback of a stage that was taken down before it ran builds nothing.
    vi.unstubAllGlobals();
    browser = fakeBrowser();
    const early = startWarpCanvas(browser.host, parts.parts, hooks);
    early.dispose();
    browser.idle();
    expect(browser.canvases).toHaveLength(0);
  });
});
