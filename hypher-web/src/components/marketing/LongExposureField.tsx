"use client";

import { useEffect, useRef, useState } from "react";
import { LIT, MARK_BOX } from "./heroMark";
import { frameDue, type Rect } from "./longExposureLayout";
import { createLongExposureRenderer, type LongExposureRenderer } from "./longExposureRenderer";
import { LONG_EXPOSURE_TUNING } from "./longExposureShader";

// The hero's picture: live water (a WebGL port of the brand playground's "Long Exposure" generator) with the Hypher mark in front of
// it, as glass with light travelling through it. One canvas and one shader pipeline, because the two act on each other: the glass
// bends the water and its light falls on it (longExposureShader.ts). Raw WebGL1, no dependencies.
//
// The server sends the same picture, still: the card paints a frame of the water as its CSS background
// (public/marketing/long-exposure-hero.webp) and the mark is an svg in `markSelector`, whole and lit. That is what a visitor sees
// before WebGL starts, with no WebGL, and after a lost context. The canvas draws the mark in the svg's own box, opens on the same
// lit frame, and fades in over it. The CSS places the mark; this only follows it.
//
// The server renders only an empty wrapper; the canvas is created in the effect, so there is nothing heavy to hydrate and a fresh GL
// context on every mount (React strict mode mounts twice, and a lost context cannot be reused).

/** The water is slow and dear, so it is drawn at half the rate of the light in the mark, which is fast and cheap. */
const WATER_MS = 1000 / LONG_EXPOSURE_TUNING.maxFps;
const FRAME_MS = 1000 / 60;
/** A stalled frame (a long task, a tab coming back) never moves the clocks on by more than this many seconds. */
const MAX_STEP = 0.1;
/** Where the key light leans until a pointer moves it: down from the upper left. */
const REST_LIGHT = [-0.55, -0.83] as const;
/** Steps the picture by hand, for a screenshot: dispatch this on the wrapper with seconds as `detail`. It holds there. */
export const SEEK_EVENT = "hero:seek";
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
  return rects;
}

interface Picture {
  setPaused(paused: boolean): void;
  dispose(): void;
}

function startLongExposure(wrap: HTMLElement, copySelector: string, markSelector: string): Picture | null {
  const card = wrap.parentElement ?? wrap;
  const copies = Array.from(card.querySelectorAll<HTMLElement>(copySelector));
  const mark = card.querySelector<HTMLElement>(markSelector);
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
    // No WebGL, or it would not build: the card keeps its still image and its svg mark.
    if (gl) gl.getExtension("WEBGL_lose_context")?.loseContext();
    return null;
  }
  wrap.appendChild(canvas);
  const loseContext = gl.getExtension("WEBGL_lose_context");

  const reducedQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
  let reduced = reducedQuery.matches;
  let contextLost = false;
  let visible = true; // until the observer says otherwise
  let shown = false; // first frame drawn
  let paused = false;
  let raf = 0;
  let lastFrame = 0;
  let lastWater = 0;
  // The clocks advance only while frames run, so a pause never skips ahead. They start at the still: the water's own still frame,
  // and the mark whole and lit, so the first live frame is the picture already there.
  let clock = STILL_CLOCK;
  let story = LIT;
  // Film grain re-seeds with the water (at most 30 a second), so it shimmers with it. Frame 0 is the fixed grain of the still;
  // reduced motion always draws it.
  let grainFrame = 0;
  let light: [number, number] = [...REST_LIGHT];
  let aim: readonly [number, number] = REST_LIGHT;
  let layoutKey = "";

  function draw(redrawWater: boolean) {
    if (!renderer || contextLost) return;
    renderer.render(
      reduced
        ? { water: STILL_CLOCK, story: LIT, grain: 0, light: REST_LIGHT, redrawWater }
        : { water: clock, story, grain: grainFrame, light, redrawWater },
    );
    if (!shown) {
      shown = true;
      void canvas.offsetHeight; // commit opacity: 0 first so the fade-in runs
      card.setAttribute("data-canvas", "on");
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
    const rects = copies.flatMap((copy) => measureCopy(card, copy));
    const box = mark && boxIn(mark, card);
    const place = box && box.x1 > box.x0 ? { x: box.x0, y: box.y0, scale: (box.x1 - box.x0) / MARK_BOX.width } : null;
    const dpr = window.devicePixelRatio || 1;
    const key = `${w}x${h}@${dpr}|${JSON.stringify(place)}|${rects.map((r) => `${r.x0},${r.y0},${r.x1},${r.y1}`).join(";")}`;
    if (key === layoutKey) return false;
    layoutKey = key;
    renderer.setCopyRects(rects);
    renderer.setMark(place);
    renderer.resize(w, h, dpr);
    return true;
  }

  function redraw() {
    draw(true);
  }

  function tick(now: number) {
    raf = requestAnimationFrame(tick);
    if (!frameDue(now, lastFrame, FRAME_MS)) return;
    const dt = lastFrame === 0 ? 0 : Math.min(MAX_STEP, (now - lastFrame) / 1000);
    lastFrame = now;
    clock += dt;
    story += dt;
    const follow = 1 - Math.exp(-dt * 5);
    light = [light[0] + (aim[0] - light[0]) * follow, light[1] + (aim[1] - light[1]) * follow];
    const water = frameDue(now, lastWater, WATER_MS);
    if (water) {
      lastWater = now;
      grainFrame++;
    }
    draw(water);
  }

  function sync() {
    const run = !contextLost && visible && !document.hidden && !reduced && !paused;
    if (run && !raf) {
      lastFrame = 0;
      lastWater = 0;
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
  if (mark) resizeObserver.observe(mark);
  for (const copy of copies) {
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

  const onVisibility = () => sync();
  document.addEventListener("visibilitychange", onVisibility);

  const onReducedChange = () => {
    reduced = reducedQuery.matches;
    redraw();
    sync();
  };
  reducedQuery.addEventListener("change", onReducedChange);

  // The key light leans toward the pointer. A finger is not a pointer here: it is scrolling.
  const onPointerMove = (event: PointerEvent) => {
    if (event.pointerType === "touch" || !mark) return;
    const box = mark.getBoundingClientRect();
    const x = event.clientX - (box.left + box.width / 2);
    const y = event.clientY - (box.top + box.height / 2);
    const length = Math.hypot(x, y) || 1;
    aim = [x / length, y / length];
  };
  const onPointerLeave = () => {
    aim = REST_LIGHT;
  };
  card.addEventListener("pointermove", onPointerMove, { passive: true });
  card.addEventListener("pointerleave", onPointerLeave);

  const onSeek = (event: Event) => {
    paused = true;
    sync();
    story = Number((event as CustomEvent<number>).detail) || 0;
    clock = STILL_CLOCK + story - LIT;
    redraw();
  };
  wrap.addEventListener(SEEK_EVENT, onSeek);

  const onContextLost = (event: Event) => {
    event.preventDefault(); // allows webglcontextrestored
    contextLost = true;
    renderer = null;
    shown = false;
    card.removeAttribute("data-canvas"); // fades back to the still
    sync();
  };
  const onContextRestored = () => {
    renderer = createLongExposureRenderer(gl, canvas);
    contextLost = false;
    if (!renderer) return; // would not rebuild: stay on the still image
    layoutKey = ""; // the new context has no buffers yet
    if (layout()) redraw();
    sync();
  };
  canvas.addEventListener("webglcontextlost", onContextLost);
  canvas.addEventListener("webglcontextrestored", onContextRestored);

  if (layout()) redraw();
  sync();

  return {
    setPaused(value) {
      paused = value;
      sync();
    },
    dispose() {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      resizeObserver.disconnect();
      intersectionObserver.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
      reducedQuery.removeEventListener("change", onReducedChange);
      card.removeEventListener("pointermove", onPointerMove);
      card.removeEventListener("pointerleave", onPointerLeave);
      wrap.removeEventListener(SEEK_EVENT, onSeek);
      canvas.removeEventListener("webglcontextlost", onContextLost);
      canvas.removeEventListener("webglcontextrestored", onContextRestored);
      renderer?.dispose();
      renderer = null;
      loseContext?.loseContext();
      canvas.remove();
      card.removeAttribute("data-canvas");
    },
  };
}

export function LongExposureField({
  copySelector = "[data-hero-copy]",
  markSelector = "[data-hero-mark]",
}: {
  copySelector?: string;
  markSelector?: string;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const pictureRef = useRef<Picture | null>(null);
  const [live, setLive] = useState(false);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    // Build after the copy has painted: compiling three shaders can block the main thread for a moment.
    const begin = () => {
      pictureRef.current = startLongExposure(wrap, copySelector, markSelector);
      setLive(pictureRef.current !== null);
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
      pictureRef.current?.dispose();
      pictureRef.current = null;
    };
  }, [copySelector, markSelector]);

  const toggle = () => {
    pictureRef.current?.setPaused(!paused);
    setPaused(!paused);
  };

  return (
    <>
      <div ref={wrapRef} className="marketing-lx" aria-hidden />
      {live ? (
        <button type="button" className="hero-pause" onClick={toggle} aria-label={paused ? "Play animation" : "Pause animation"}>
          <svg viewBox="0 0 16 16" width="14" height="14" fill="currentColor" aria-hidden="true" focusable="false">
            <path d={paused ? "M4.5 2.8v10.4L13 8z" : "M4 3h3v10H4zM9 3h3v10H9z"} />
          </svg>
        </button>
      ) : null}
    </>
  );
}
