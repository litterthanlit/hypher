"use client";

import { useEffect, useRef } from "react";
import { frameDue, runsLate, type Rect } from "./longExposureLayout";
import { createLongExposureRenderer, type LongExposureRenderer } from "./longExposureRenderer";
import { LONG_EXPOSURE_TUNING } from "./longExposureShader";

// Hero background: a live WebGL port of the brand playground's "Long Exposure"
// generator (see longExposureShader.ts), calm and seamless. Raw WebGL1, no
// dependencies. It is faint, behind the mark (.marketing-lx in globals.css). The
// card behind it is plain black, so the hero is good before WebGL starts, with no
// WebGL, after a lost context and after a failed compile; the canvas fades in
// over it once its first frame is drawn.
//
// The finish is film grain, not speckle: see the composite pass in longExposureShader.ts.
// It re-seeds each drawn frame while the water runs, and stays fixed under reduced motion.
//
// It is drawn at the screen's own resolution. A device that cannot keep that up drops to the lighter sizes, once, and stays there.
//
// The server renders only an empty wrapper; the canvas is created in the
// effect, so there is nothing heavy to hydrate and a fresh GL context on every
// mount (React strict mode mounts twice, and a lost context cannot be reused).

const FRAME_MS = 1000 / LONG_EXPOSURE_TUNING.maxFps;
/** How many drawn frames in a row are timed before deciding that a device is too slow. */
const TIMED_FRAMES = 60;
const STILL_CLOCK = LONG_EXPOSURE_TUNING.stillPhase * LONG_EXPOSURE_TUNING.loopSeconds;

/** A box's position inside `root`, from layout offsets (unaffected by transforms mid-animation). */
function boxIn(el: HTMLElement, root: HTMLElement): Rect | null {
  let x = 0;
  let y = 0;
  let node: HTMLElement | null = el;
  while (node && node !== root) {
    x += node.offsetLeft;
    y += node.offsetTop;
    node = node.offsetParent as HTMLElement | null;
  }
  if (node !== root) return null;
  return { x0: x, y0: y, x1: x + el.offsetWidth, y1: y + el.offsetHeight };
}

/** One rect per rendered line of an element's text, positioned inside `root`. */
function lineRects(el: HTMLElement, root: HTMLElement): Rect[] {
  const box = boxIn(el, root);
  if (!box) return [];
  const range = document.createRange();
  range.selectNodeContents(el);
  const elRect = el.getBoundingClientRect(); // client rects and this one share any transform, so the difference is exact
  const lines: Rect[] = [];
  for (const r of Array.from(range.getClientRects())) {
    if (r.width < 1 || r.height < 1) continue;
    const line = {
      x0: box.x0 + (r.left - elRect.left),
      y0: box.y0 + (r.top - elRect.top),
      x1: box.x0 + (r.right - elRect.left),
      y1: box.y0 + (r.bottom - elRect.top),
    };
    const last = lines[lines.length - 1];
    if (last && Math.abs(last.y0 - line.y0) < (line.y1 - line.y0) * 0.5) {
      last.x0 = Math.min(last.x0, line.x0);
      last.x1 = Math.max(last.x1, line.x1);
      last.y0 = Math.min(last.y0, line.y0);
      last.y1 = Math.max(last.y1, line.y1);
    } else {
      lines.push(line);
    }
  }
  return lines;
}

/** Where the copy sits in the card: one box per child, the headline per line so the dark water hugs the type. */
function measureCopy(card: HTMLElement, copy: HTMLElement | null): Rect[] {
  if (!copy) return [];
  const rects: Rect[] = [];
  for (const child of Array.from(copy.children)) {
    if (!(child instanceof HTMLElement)) continue;
    if (child.tagName === "H1") {
      const lines = lineRects(child, card);
      if (lines.length > 0 && lines.length <= 4) {
        rects.push(...lines);
        continue;
      }
    }
    const box = boxIn(child, card);
    if (box && box.x1 > box.x0 && box.y1 > box.y0) rects.push(box);
  }
  // The small words over and under the mark.
  for (const words of Array.from(card.querySelectorAll<HTMLElement>(".hero-mark__next, .hero-mark__labels"))) {
    const box = boxIn(words, card);
    if (box) rects.push(box);
  }
  return rects;
}

function startLongExposure(wrap: HTMLElement, copySelector: string): () => void {
  const card = wrap.parentElement ?? wrap;
  const copy = card.querySelector<HTMLElement>(copySelector);
  const canvas = document.createElement("canvas");
  canvas.className = "marketing-lx__canvas";
  canvas.setAttribute("aria-hidden", "true");

  const gl = canvas.getContext("webgl", {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
    powerPreference: "low-power",
  });
  let renderer: LongExposureRenderer | null = gl ? createLongExposureRenderer(gl, canvas) : null;
  if (!gl || !renderer) {
    // No WebGL, or it would not build: the card stays black.
    if (gl) gl.getExtension("WEBGL_lose_context")?.loseContext();
    return () => {};
  }
  wrap.appendChild(canvas);
  const loseContext = gl.getExtension("WEBGL_lose_context");

  const reducedQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
  let reduced = reducedQuery.matches;
  let contextLost = false;
  let visible = true; // until the observer says otherwise
  let shown = false; // first frame drawn
  let raf = 0;
  let lastFrame = 0;
  // The clock advances only while frames run, so a pause never skips ahead. It
  // starts at the still frame, which is also what reduced motion shows.
  let clock = STILL_CLOCK;
  // Film grain re-seeds on every drawn frame (at most 30 a second), so it shimmers with the water. Frame
  // 0 is the fixed grain of the still; reduced motion always draws it.
  let grainFrame = 0;
  let anchorNow = -1;
  let anchorClock = clock;
  let layoutKey = "";
  let lean = false;
  let gaps: number[] = [];

  function draw(time: number) {
    if (!renderer || contextLost) return;
    renderer.render(time, reduced ? 0 : grainFrame);
    if (!shown) {
      shown = true;
      void canvas.offsetHeight; // commit opacity: 0 first so the fade-in runs
      wrap.setAttribute("data-ready", "true");
    }
  }

  /**
   * Measure the card and the copy and size the buffers to match. Returns whether anything changed
   * since last time (resizing clears the canvas, so a change needs a redraw), or null if nothing
   * is laid out yet.
   */
  function layout(): boolean | null {
    if (!renderer || contextLost) return null;
    const w = wrap.clientWidth;
    const h = wrap.clientHeight;
    if (w < 1 || h < 1) return null;
    const rects = measureCopy(card, copy);
    const dpr = window.devicePixelRatio || 1;
    const key = `${w}x${h}@${dpr}${lean ? " lean" : ""}|${rects.map((r) => `${r.x0},${r.y0},${r.x1},${r.y1}`).join(";")}`;
    if (key === layoutKey) return false;
    layoutKey = key;
    renderer.setCopyRects(rects);
    renderer.resize(w, h, dpr, lean);
    return true;
  }

  function redraw() {
    draw(reduced ? STILL_CLOCK : clock);
  }

  function tick(now: number) {
    raf = requestAnimationFrame(tick);
    if (!frameDue(now, lastFrame, FRAME_MS)) return;
    if (!lean && lastFrame > 0) {
      gaps.push(now - lastFrame);
      if (gaps.length === TIMED_FRAMES) {
        lean = runsLate(gaps, FRAME_MS);
        gaps = [];
        if (lean) layout(); // drawn again just below
      }
    }
    lastFrame = now;
    if (anchorNow < 0) {
      anchorNow = now;
      anchorClock = clock;
    }
    clock = anchorClock + (now - anchorNow) / 1000;
    grainFrame++;
    draw(clock);
  }

  function sync() {
    const run = !contextLost && visible && !document.hidden && !reduced && card.dataset.paused !== "true";
    if (run && !raf) {
      lastFrame = 0;
      anchorNow = -1;
      raf = requestAnimationFrame(tick);
    } else if (!run && raf) {
      cancelAnimationFrame(raf);
      raf = 0;
    }
  }

  function relayout() {
    if (layout()) redraw(); // resizing clears the canvas, so draw right away, running or not
  }

  const resizeObserver = new ResizeObserver(relayout);
  resizeObserver.observe(wrap);
  if (copy) {
    resizeObserver.observe(copy);
    for (const child of Array.from(copy.children)) resizeObserver.observe(child);
  }
  // Web fonts move the lines of type without resizing anything the observer watches.
  void document.fonts?.ready.then(relayout);

  const intersectionObserver = new IntersectionObserver(
    (entries) => {
      const last = entries[entries.length - 1];
      if (last) visible = last.isIntersecting;
      sync();
    },
    { rootMargin: "120px 0px" },
  );
  intersectionObserver.observe(wrap);

  // The hero's pause button (HeroLoop.tsx) stops this too.
  const pauseObserver = new MutationObserver(sync);
  pauseObserver.observe(card, { attributes: true, attributeFilter: ["data-paused"] });

  const onVisibility = () => sync();
  document.addEventListener("visibilitychange", onVisibility);

  const onReducedChange = () => {
    reduced = reducedQuery.matches;
    redraw();
    sync();
  };
  reducedQuery.addEventListener("change", onReducedChange);

  const onContextLost = (event: Event) => {
    event.preventDefault(); // allows webglcontextrestored
    contextLost = true;
    renderer = null;
    shown = false;
    wrap.removeAttribute("data-ready"); // fades back to black
    sync();
  };
  const onContextRestored = () => {
    renderer = createLongExposureRenderer(gl, canvas);
    contextLost = false;
    if (!renderer) return; // would not rebuild: stay black
    layoutKey = ""; // the new context has no buffers yet
    if (layout()) redraw();
    sync();
  };
  canvas.addEventListener("webglcontextlost", onContextLost);
  canvas.addEventListener("webglcontextrestored", onContextRestored);

  if (layout()) redraw();
  sync();

  return () => {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    resizeObserver.disconnect();
    intersectionObserver.disconnect();
    pauseObserver.disconnect();
    document.removeEventListener("visibilitychange", onVisibility);
    reducedQuery.removeEventListener("change", onReducedChange);
    canvas.removeEventListener("webglcontextlost", onContextLost);
    canvas.removeEventListener("webglcontextrestored", onContextRestored);
    renderer?.dispose();
    renderer = null;
    loseContext?.loseContext();
    canvas.remove();
    wrap.removeAttribute("data-ready");
  };
}

export function LongExposureField({ copySelector = ".marketing-hero__copy" }: { copySelector?: string }) {
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    // Build after the copy has painted: compiling four shaders can block the main thread for a moment.
    let stop: (() => void) | null = null;
    const begin = () => {
      stop = startLongExposure(wrap, copySelector);
    };
    let cancel: () => void;
    if (typeof window.requestIdleCallback === "function") {
      const id = window.requestIdleCallback(begin, { timeout: 600 });
      cancel = () => window.cancelIdleCallback(id);
    } else {
      const id = window.setTimeout(begin, 80);
      cancel = () => window.clearTimeout(id);
    }
    return () => {
      cancel();
      stop?.();
    };
  }, [copySelector]);

  return <div ref={wrapRef} className="marketing-lx" aria-hidden />;
}
