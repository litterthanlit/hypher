"use client";

import { useEffect, useRef, useState } from "react";
import { MARK_BOX, markFrame, POSTER, sendNext, type Step } from "./heroMark";
import { frameDue, type Rect } from "./longExposureLayout";
import { createLongExposureRenderer, type LongExposureRenderer } from "./longExposureRenderer";
import { LONG_EXPOSURE_TUNING } from "./longExposureShader";

// The hero's picture: a long exposure of water (a WebGL port of the brand playground's "Long Exposure" generator) with the Hypher mark
// drawn by its current. One canvas and one shader pipeline, because they are one thing: the water runs around the mark and through it
// (heroFlow.ts is the current, heroMark.ts the story, longExposureShader.ts the picture). Raw WebGL1, no dependencies.
//
// It opens close on the mark, as the first light runs through it, and draws back. With no WebGL, and after a lost context, the card says
// so in data-canvas="off" and the stylesheet shows a still of the same picture instead. The canvas draws the mark in the box of the page's
// own svg (`markSelector`): the CSS places the mark, this only follows it.
//
// The server renders only an empty wrapper; the canvas is created in the effect, so there is nothing heavy to hydrate and a fresh GL
// context on every mount (React strict mode mounts twice, and a lost context cannot be reused).

/** The water is slow and dear, so it is drawn at half the rate of the light in the mark, which is fast and cheap. */
const WATER_MS = 1000 / LONG_EXPOSURE_TUNING.maxFps;
const FRAME_MS = 1000 / 60;
/** A stalled frame (a long task, a tab coming back) never moves the clocks on by more than this many seconds. */
const MAX_STEP = 0.1;
/** Steps the picture by hand, for a screenshot: dispatch this on the wrapper with seconds as `detail`. It holds there. */
export const SEEK_EVENT = "hero:seek";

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
  const labels = card.querySelector<HTMLElement>("[data-hero-labels]");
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
    // No WebGL, or it would not build: the card shows its still.
    card.setAttribute("data-canvas", "off");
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
  // Seconds since the first visible frame. The whole picture is a function of them. They advance only while frames run, so a pause never
  // skips ahead. A visitor can send the light on, which moves the story and not the water.
  let story = 0;
  let clock = 0;
  // How long the copy had been coming up by then, in seconds. It never waits for this picture, so on a slow phone it is there first.
  let lead = 0;
  // Where the pointer is on the card, -1 to 1 each way, and where the view has leaned to. It follows, and settles back when it leaves.
  let pointer: [number, number] = [0, 0];
  let lean: [number, number] = [0, 0];
  let layoutKey = "";
  // The phrases under the mark show while the light is at their step. In fortieths, so most frames change no style.
  const words = labels ? Array.from(labels.querySelectorAll<HTMLElement>("[data-step]")) : [];
  const lit: number[] = [];
  const light = (steps: Record<Step, number>) =>
    words.forEach((el, i) => {
      const value = Math.round(steps[el.dataset.step as Step] * 40) / 40;
      if (value !== lit[i]) el.style.setProperty("--lit", String(value));
      lit[i] = value;
    });
  const unlight = () => {
    words.forEach((el) => el.style.removeProperty("--lit"));
    lit.length = 0;
  };

  /** Seconds since the page began to bring the copy up, or long enough where it does not: it was there from the start. */
  function copyShownFor(): number {
    const [rise] = copies.flatMap((copy) => copy.getAnimations?.({ subtree: true }) ?? []);
    return typeof rise?.currentTime === "number" ? rise.currentTime / 1000 : POSTER;
  }

  function draw(redrawWater: boolean) {
    if (!renderer || contextLost) return;
    const [t, ran] = reduced ? [POSTER, POSTER] : [story, clock];
    // Film grain re-seeds with the water (at most 30 a second), so it shimmers with it. Reduced motion always draws the fixed grain.
    if (!shown && t === 0) lead = copyShownFor();
    renderer.render({ clock: ran, story: t, copy: t + lead, grain: reduced ? 0 : Math.floor((ran * 1000) / WATER_MS), lean: reduced ? [0, 0] : lean, redrawWater });
    if (!reduced) light(markFrame(t).steps); // a still has no steps: the stylesheet shows the first phrase in each place
    else unlight();
    if (!shown) {
      shown = true;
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
    const row = labels && boxIn(labels, card);
    const dpr = window.devicePixelRatio || 1;
    const key = `${w}x${h}@${dpr}|${JSON.stringify([place, row])}|${rects.map((r) => `${r.x0},${r.y0},${r.x1},${r.y1}`).join(";")}`;
    if (key === layoutKey) return false;
    layoutKey = key;
    renderer.setCopyRects(rects);
    renderer.setMark(place);
    renderer.setLabels(row);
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
    story += dt;
    clock += dt;
    const follow = 1 - Math.exp(-dt * 3.5);
    lean = [lean[0] + (pointer[0] - lean[0]) * follow, lean[1] + (pointer[1] - lean[1]) * follow];
    const water = frameDue(now, lastWater, WATER_MS);
    if (water) lastWater = now;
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

  const onSeek = (event: Event) => {
    paused = true;
    sync();
    story = Number((event as CustomEvent<number>).detail) || 0;
    clock = story;
    lead = 0;
    redraw();
  };
  wrap.addEventListener(SEEK_EVENT, onSeek);

  // Pointing at the mark, or tapping it, sends the light round again. It is a picture answering a hand: it says nothing new, so it has no
  // role and no place in the tab order. A finger that comes down to scroll points at nothing, so a touch counts once it is a tap.
  const send = () => {
    if (raf) story = sendNext(story);
  };
  const onPoint = (event: PointerEvent) => {
    if (event.pointerType !== "touch") send();
  };
  mark?.addEventListener("pointerenter", onPoint);
  mark?.addEventListener("click", send);

  // The room is deep, so a mouse over the card looks round it. A finger scrolls: there the view sways on its own.
  const onLook = (event: PointerEvent) => {
    if (event.pointerType === "touch") return;
    const box = card.getBoundingClientRect();
    const share = (at: number, size: number) => Math.min(1, Math.max(-1, (at / size) * 2 - 1));
    pointer = [share(event.clientX - box.left, box.width), share(event.clientY - box.top, box.height)];
  };
  const onLeave = () => {
    pointer = [0, 0];
  };
  card.addEventListener("pointermove", onLook);
  card.addEventListener("pointerleave", onLeave);

  const onContextLost = (event: Event) => {
    event.preventDefault(); // allows webglcontextrestored
    contextLost = true;
    renderer = null;
    shown = false;
    card.setAttribute("data-canvas", "off"); // back to the still
    unlight();
    sync();
  };
  const onContextRestored = () => {
    renderer = createLongExposureRenderer(gl, canvas);
    contextLost = false;
    if (!renderer) return; // would not rebuild: stay on the still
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
      wrap.removeEventListener(SEEK_EVENT, onSeek);
      mark?.removeEventListener("pointerenter", onPoint);
      mark?.removeEventListener("click", send);
      card.removeEventListener("pointermove", onLook);
      card.removeEventListener("pointerleave", onLeave);
      canvas.removeEventListener("webglcontextlost", onContextLost);
      canvas.removeEventListener("webglcontextrestored", onContextRestored);
      renderer?.dispose();
      renderer = null;
      loseContext?.loseContext();
      canvas.remove();
      card.removeAttribute("data-canvas");
      unlight();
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
    // Build after the copy has painted: working out the current and compiling three shaders can block the main thread for a moment.
    const begin = () => {
      pictureRef.current = startLongExposure(wrap, copySelector, markSelector);
      setLive(pictureRef.current !== null);
    };
    let cancel: () => void;
    if (typeof window.requestIdleCallback === "function") {
      const id = window.requestIdleCallback(begin, { timeout: 150 });
      cancel = () => window.cancelIdleCallback(id);
    } else {
      const id = window.setTimeout(begin, 30);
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
