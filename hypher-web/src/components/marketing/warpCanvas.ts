import { HYPHER_MARK_PATH } from "../hypherMarkPath";
import { frameDue } from "./longExposureLayout";
import { BLOOM, createStarField, DURATION, FIELD, fillAt, GLOW, isShown, pointThickness, pulseAt, PULSE, TAIL_STOPS, type PulseName } from "./warpStars";

// The live half of the hero "Warp stars": one small <canvas>, drawn with Canvas 2D, exactly over the bridge (the box
// FIELD in warpStars.ts: the bridge and its four fillets), and the one frame loop of the stage. What happens is
// warpStars.ts's: this file keeps the story's clock, paints the stars with it, and hands the same clock to the two
// other things that change with the story, so everything is on one timeline:
//   - the fill: the bridge becomes ink as the stars lock. It is the opacity of the black rect that cuts the bridge out
//     of the mark's mask, so at 1 the mark is whole (the stage's CSS drops the mask altogether when the story is over)
//   - the pulses: the opacity of each block's glow, a layer that was blurred once, and nothing else about it
// A frame is painted in this order, in the mark's own units (so one transform per star places it):
//   1. the stars, added up (`lighter`): a thin rectangle from the tail to the head, filled with one gradient that
//      runs from nothing at the tail to full ink at the head. One gradient is made once, in a unit box; each star is a
//      transform that stretches that box to its length and thickness, so a frame makes no gradient and no path.
//      A near star has a fainter, thicker one behind it, for a little bloom; nothing is blurred by the canvas itself.
//      Then the points: a star that is slow or still is also a small solid rectangle at its head, which is all it is
//      at rest (its streak has shrunk to nothing). Last the bloom: as the lock lights the points, each gets a soft
//      round glow (one radial gradient, made once, in a unit box like the streak's), and the glows run together
//   2. the mark, last: everything above is cut to the supplied path in one pass (`destination-in`), so the stars
//      end exactly on the bridge's edges and in its fillets, and the edge is anti-aliased once
//
// The blocks are the SVG's (MarketingHeroStage.tsx), and the bridge is open to the stage: this canvas
// is transparent where there is no star. The colour is the stage's ink token, read from the page once.
//
// The story plays once, from 0 to DURATION, and stops: when its last frame is drawn the loop is cancelled and the stage
// is told (`onEnd`), and from then on no frame is drawn until `replay`. The canvas is created after the page has
// painted (the server renders an empty wrapper and the stage's Apart frame), and is fresh on every mount. With no 2D
// context there is no story, and the stage shows its end frame (`onUnavailable`). The loop runs only while the stage
// says it may, and it picks up where it left off: pausing never skips ahead or starts over.
//
// A hook for stepping the story by hand (a screenshot, a test): the host listens for a "ws:seek" event whose `detail` is a
// time in seconds, and paints that moment, whether or not the loop is running. It starts nothing and moves nothing else.

const MAX_DPR = 2;
const FRAME_MS = 1000 / 60;
/** A stalled frame (a long task, a tab coming back) never moves the clock on by more than this. */
const MAX_STEP = 0.1;
/** A streak or a point shorter than this (mark units) is not drawn: it would be less than a hundredth of a pixel. */
const MIN_STREAK = 0.01;
const PULSE_NAMES = Object.keys(PULSE) as PulseName[];
/** The bloom's fade from its middle to its edge, as [position, opacity]. */
const BLOOM_STOPS = [
  [0, 1],
  [0.35, 0.55],
  [0.7, 0.15],
  [1, 0],
] as const;
/** The ink, if the page's token cannot be read. */
const FALLBACK_INK = [244, 244, 242] as const;
/** How the story is stepped by hand: dispatch this event on the host with a time in seconds as its `detail`. */
export const SEEK_EVENT = "ws:seek";

/** The parts of the stage the story changes besides the canvas. Any may be missing; the story just does not change that. */
export interface WarpParts {
  /** The black rect that cuts the bridge out of the mark's mask: its opacity is 1 minus the fill. */
  seal: Element | null;
  /** The glows: each block's, and the whole mark's. */
  glows: Record<PulseName, HTMLElement | SVGElement | null>;
}

export interface WarpHooks {
  /** The story has played to its end and its last frame is drawn. The loop is stopped. */
  onEnd(): void;
  /** There is no 2D context, so there will be no story. */
  onUnavailable(): void;
}

export interface WarpCanvas {
  /** Starts or stops the frame loop. The last frame stays on the canvas. The loop never runs once the story has ended. */
  setRunning(running: boolean): void;
  /** Goes back to Apart: the first frame, drawn, with the loop as `setRunning` last left it. */
  replay(): void;
  dispose(): void;
}

/** The three channels of a computed `rgb(…)` colour. */
function channelsOf(colour: string): readonly [number, number, number] {
  const match = /rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/.exec(colour);
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : FALLBACK_INK;
}

/** Builds the canvas in `host` once the page is idle, and gives back the loop's switch. */
export function startWarpCanvas(host: HTMLElement, parts: WarpParts, hooks: WarpHooks): WarpCanvas {
  const field = createStarField();
  const mark = new Path2D(HYPHER_MARK_PATH);

  let canvas: HTMLCanvasElement | null = null;
  let ctx: CanvasRenderingContext2D | null = null;
  let tail: CanvasGradient | null = null;
  let bloom: CanvasGradient | null = null;
  let ink = "";
  let resizeObserver: ResizeObserver | null = null;
  let disposed = false;
  let ready = false;
  let wanted = false;
  let finished = false;
  let raf = 0;
  let lastFrame = 0;
  /** Where the story stands, in seconds from Apart. */
  let clock = 0;
  /** Device pixels per mark unit, across and down. */
  let scaleX = 1;
  let scaleY = 1;
  /** What the fill and the glows were last set to, so a value that has not changed is not written again. */
  let sealed = "";
  const lit: Record<PulseName, string> = { from: "", to: "", whole: "" };

  /** Hands the clock to the fill and the pulses. */
  function setStage() {
    const seal = (1 - fillAt(clock)).toFixed(4);
    if (seal !== sealed) {
      sealed = seal;
      parts.seal?.setAttribute("opacity", seal);
    }
    for (const side of PULSE_NAMES) {
      const glow = parts.glows[side];
      const opacity = pulseAt(side, clock).toFixed(4);
      if (glow && opacity !== lit[side]) {
        lit[side] = opacity;
        glow.style.opacity = opacity;
      }
    }
  }

  function draw() {
    setStage();
    if (!canvas || !ctx || !tail || !bloom) return;
    const stars = field.frame(clock);

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // 1. The streaks, each a unit box stretched to its streak: x from its tail to its head, y across its thickness.
    ctx.globalCompositeOperation = "lighter";
    ctx.fillStyle = tail;
    for (const star of stars) {
      if (star.alpha <= 0 || star.length < MIN_STREAK || !isShown(star)) continue;
      const left = (star.tail - FIELD.x) * scaleX;
      if (star.glow) {
        const thick = star.width * GLOW.scale;
        ctx.globalAlpha = star.alpha * GLOW.alpha;
        ctx.setTransform(star.length * scaleX, 0, 0, thick * scaleY, left, (star.y - thick / 2 - FIELD.y) * scaleY);
        ctx.fillRect(0, 0, 1, 1);
      }
      ctx.globalAlpha = star.alpha;
      ctx.setTransform(star.length * scaleX, 0, 0, star.width * scaleY, left, (star.y - star.width / 2 - FIELD.y) * scaleY);
      ctx.fillRect(0, 0, 1, 1);
    }

    // ...and the points, solid, at the stars' heads. None at cruise, so the loop passes them by.
    ctx.fillStyle = ink;
    for (const star of stars) {
      if (star.alpha <= 0 || star.point < MIN_STREAK || !isShown(star)) continue;
      const left = (star.x - star.point - FIELD.x) * scaleX;
      const thick = pointThickness(star);
      if (star.glow) {
        const bloom = thick * GLOW.scale;
        ctx.globalAlpha = star.alpha * GLOW.alpha;
        ctx.setTransform(star.point * scaleX, 0, 0, bloom * scaleY, left, (star.y - bloom / 2 - FIELD.y) * scaleY);
        ctx.fillRect(0, 0, 1, 1);
      }
      ctx.globalAlpha = star.alpha;
      ctx.setTransform(star.point * scaleX, 0, 0, thick * scaleY, left, (star.y - thick / 2 - FIELD.y) * scaleY);
      ctx.fillRect(0, 0, 1, 1);
    }

    // ...and the bloom, once the lock has lit the points.
    ctx.fillStyle = bloom;
    for (const star of stars) {
      if (star.alpha <= 0 || star.bloom <= 0 || !isShown(star)) continue;
      const size = BLOOM.size;
      ctx.globalAlpha = star.alpha * BLOOM.alpha * star.bloom;
      ctx.setTransform(size * scaleX, 0, 0, size * scaleY, (star.x - star.point / 2 - size / 2 - FIELD.x) * scaleX, (star.y - size / 2 - FIELD.y) * scaleY);
      ctx.fillRect(0, 0, 1, 1);
    }

    // 2. The mark, last: what is outside the bridge and its fillets goes, and the edge is the supplied path's.
    ctx.setTransform(scaleX, 0, 0, scaleY, -FIELD.x * scaleX, -FIELD.y * scaleY);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "destination-in";
    ctx.fillStyle = "#000";
    ctx.fill(mark);
    ctx.globalCompositeOperation = "source-over";
  }

  /** Sizes the canvas to the host. Returns whether the canvas changed (so it needs a redraw). */
  function layout(): boolean {
    if (!canvas) return false;
    const cssWidth = host.clientWidth;
    const cssHeight = host.clientHeight;
    if (cssWidth < 1 || cssHeight < 1) return false; // not laid out yet (or hidden): nothing to draw on
    const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
    const width = Math.max(1, Math.round(cssWidth * dpr));
    const height = Math.max(1, Math.round(cssHeight * dpr));
    const changed = canvas.width !== width || canvas.height !== height;
    if (changed) {
      canvas.width = width; // resizing clears the canvas
      canvas.height = height;
    }
    scaleX = width / FIELD.width;
    scaleY = height / FIELD.height;
    return changed;
  }

  /** The first frame, Apart, as soon as there is a size to draw at. */
  function begin() {
    if (ready || disposed || !canvas || canvas.width < 2) return;
    ready = true;
    draw();
    host.setAttribute("data-ready", "true");
    sync();
  }

  /** The story's last frame is drawn: nothing more will be, until a replay. */
  function finish() {
    finished = true;
    sync();
    hooks.onEnd();
  }

  function tick(now: number) {
    raf = requestAnimationFrame(tick);
    if (!frameDue(now, lastFrame, FRAME_MS)) return;
    const dt = lastFrame === 0 ? 0 : Math.min(MAX_STEP, (now - lastFrame) / 1000);
    lastFrame = now;
    clock = Math.min(DURATION, clock + dt);
    draw();
    if (clock >= DURATION) finish();
  }

  /** The loop runs when the stage says so, there is a first frame to build on and the story is not over. Otherwise it stops completely. */
  function sync() {
    const run = ready && wanted && !disposed && !finished;
    if (run && !raf) {
      lastFrame = 0;
      raf = requestAnimationFrame(tick);
    } else if (!run && raf) {
      cancelAnimationFrame(raf);
      raf = 0;
    }
  }

  function seek(event: Event) {
    const time = (event as CustomEvent<number>).detail;
    if (!Number.isFinite(time)) return;
    clock = Math.min(DURATION, Math.max(0, time));
    draw();
  }

  function build() {
    if (disposed) return;
    const element = document.createElement("canvas");
    element.className = "ws-canvas";
    element.setAttribute("aria-hidden", "true");
    const context = element.getContext("2d");
    if (!context) {
      hooks.onUnavailable(); // no 2D context: no story, and the stage shows the whole mark
      return;
    }
    canvas = element;
    ctx = context;
    // One gradient for every star, in a unit box: nothing at the tail, the stage's ink at the head.
    const [red, green, blue] = channelsOf(getComputedStyle(host).color);
    ink = `rgb(${red}, ${green}, ${blue})`;
    tail = ctx.createLinearGradient(0, 0, 1, 0);
    for (const [offset, opacity] of TAIL_STOPS) tail.addColorStop(offset, `rgba(${red}, ${green}, ${blue}, ${opacity})`);
    // One more, for the bloom: full ink at the middle of a unit box, nothing at its edge.
    bloom = ctx.createRadialGradient(0.5, 0.5, 0, 0.5, 0.5, 0.5);
    for (const [offset, opacity] of BLOOM_STOPS) bloom.addColorStop(offset, `rgba(${red}, ${green}, ${blue}, ${opacity})`);
    host.appendChild(element);
    host.addEventListener(SEEK_EVENT, seek);
    resizeObserver = new ResizeObserver(() => {
      if (layout()) draw();
      begin(); // a stage that was not laid out yet may be now
    });
    resizeObserver.observe(host);
    layout();
    begin();
  }

  let cancelBuild: () => void;
  if (typeof window.requestIdleCallback === "function") {
    const id = window.requestIdleCallback(build, { timeout: 600 });
    cancelBuild = () => window.cancelIdleCallback(id);
  } else {
    const id = window.setTimeout(build, 80);
    cancelBuild = () => window.clearTimeout(id);
  }

  return {
    setRunning(running: boolean) {
      wanted = running;
      sync();
    },
    replay() {
      clock = 0;
      finished = false;
      draw();
      sync();
    },
    dispose() {
      disposed = true;
      cancelBuild();
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      resizeObserver?.disconnect();
      host.removeEventListener(SEEK_EVENT, seek);
      canvas?.remove();
      host.removeAttribute("data-ready");
      // The stage goes back to what the server sent: the seal as it was, the glows at nothing.
      parts.seal?.removeAttribute("opacity");
      for (const side of PULSE_NAMES) parts.glows[side]?.style.removeProperty("opacity");
    },
  };
}
