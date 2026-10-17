import { HYPHER_MARK_PATH } from "../hypherMarkPath";
import { frameDue } from "./longExposureLayout";
import { createStarField, FIELD, GLOW, isShown, STILL_TIME, TAIL_STOPS } from "./warpStars";

// The live half of the hero "Warp stars": one small <canvas>, drawn with Canvas 2D, exactly over the bridge (the box
// FIELD in warpStars.ts: the bridge and its four fillets). What happens is warpStars.ts's: this file paints it, and
// owns the one frame loop of the stage.
//
// Each frame is painted in this order, in the mark's own units (so one transform per star places it):
//   1. the stars, added up (`lighter`): a thin rectangle from the tail to the head, filled with one gradient that
//      runs from nothing at the tail to full ink at the head. One gradient is made once, in a unit box; each star is a
//      transform that stretches that box to its length and thickness, so a frame makes no gradient and no path.
//      A near star has a fainter, thicker one behind it, for a little bloom; nothing is blurred by the canvas itself
//   2. the mark, last: everything above is cut to the supplied path in one pass (`destination-in`), so the stars
//      end exactly on the bridge's edges and in its fillets, and the edge is anti-aliased once
//
// The base fill of the bridge and the blocks are the SVG's (MarketingHeroStage.tsx), under the canvas: this canvas
// is transparent where there is no star. The colour is the stage's ink token, read from the page once.
//
// Like LongExposureField.tsx: the canvas is created after the page has painted (the server renders an empty wrapper
// and a still frame with it), is fresh on every mount, and fades in over the still's stars once its first frame is
// drawn, a frame that is the still's own. With no 2D context the still stays, and the loop runs only while the stage
// says it may.

const MAX_DPR = 2;
const FRAME_MS = 1000 / 60;
/** A stalled frame (a long task, a tab coming back) never moves the clock on by more than this. */
const MAX_STEP = 0.1;
/** The ink, if the page's token cannot be read. */
const FALLBACK_INK = [244, 244, 242] as const;

export interface WarpCanvas {
  /** Starts or stops the frame loop. The last frame stays on the canvas. */
  setRunning(running: boolean): void;
  dispose(): void;
}

/** The three channels of a computed `rgb(…)` colour. */
function channelsOf(colour: string): readonly [number, number, number] {
  const match = /rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/.exec(colour);
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : FALLBACK_INK;
}

/** Builds the canvas in `host` once the page is idle, and gives back the loop's switch. */
export function startWarpCanvas(host: HTMLElement): WarpCanvas {
  const field = createStarField();
  const mark = new Path2D(HYPHER_MARK_PATH);

  let canvas: HTMLCanvasElement | null = null;
  let ctx: CanvasRenderingContext2D | null = null;
  let tail: CanvasGradient | null = null;
  let resizeObserver: ResizeObserver | null = null;
  let disposed = false;
  let ready = false;
  let wanted = false;
  let raf = 0;
  let lastFrame = 0;
  /** Where the clock stands: the still's own moment to begin with, then seconds of running. */
  let clock = STILL_TIME;
  /** Device pixels per mark unit, across and down. */
  let scaleX = 1;
  let scaleY = 1;

  function draw() {
    if (!canvas || !ctx || !tail) return;
    const stars = field.frame(clock);

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // 1. The stars, each a unit box stretched to its streak: x from its tail to its head, y across its thickness.
    ctx.globalCompositeOperation = "lighter";
    ctx.fillStyle = tail;
    for (const star of stars) {
      if (!isShown(star)) continue;
      const left = (star.tail - FIELD.x) * scaleX;
      const long = star.length * scaleX;
      if (star.glow) {
        const thick = star.width * GLOW.scale;
        ctx.globalAlpha = star.alpha * GLOW.alpha;
        ctx.setTransform(long, 0, 0, thick * scaleY, left, (star.y - thick / 2 - FIELD.y) * scaleY);
        ctx.fillRect(0, 0, 1, 1);
      }
      ctx.globalAlpha = star.alpha;
      ctx.setTransform(long, 0, 0, star.width * scaleY, left, (star.y - star.width / 2 - FIELD.y) * scaleY);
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

  /** The first frame, the still's own, as soon as there is a size to draw at. */
  function begin() {
    if (ready || disposed || !canvas || canvas.width < 2) return;
    ready = true;
    draw();
    void canvas.offsetHeight; // commit opacity: 0 first, so the fade-in runs
    host.setAttribute("data-ready", "true");
    sync();
  }

  function tick(now: number) {
    raf = requestAnimationFrame(tick);
    if (!frameDue(now, lastFrame, FRAME_MS)) return;
    const dt = lastFrame === 0 ? 0 : Math.min(MAX_STEP, (now - lastFrame) / 1000);
    lastFrame = now;
    clock += dt;
    draw();
  }

  /** The loop runs when the stage says so and there is a first frame to build on. Otherwise it stops completely. */
  function sync() {
    const run = ready && wanted && !disposed;
    if (run && !raf) {
      lastFrame = 0;
      raf = requestAnimationFrame(tick);
    } else if (!run && raf) {
      cancelAnimationFrame(raf);
      raf = 0;
    }
  }

  function build() {
    if (disposed) return;
    const element = document.createElement("canvas");
    element.className = "ws-canvas";
    element.setAttribute("aria-hidden", "true");
    const context = element.getContext("2d");
    if (!context) return; // no 2D context: the still stays
    canvas = element;
    ctx = context;
    // One gradient for every star, in a unit box: nothing at the tail, the stage's ink at the head.
    const [red, green, blue] = channelsOf(getComputedStyle(host).color);
    tail = ctx.createLinearGradient(0, 0, 1, 0);
    for (const [offset, opacity] of TAIL_STOPS) tail.addColorStop(offset, `rgba(${red}, ${green}, ${blue}, ${opacity})`);
    host.appendChild(element);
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
    dispose() {
      disposed = true;
      cancelBuild();
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      resizeObserver?.disconnect();
      canvas?.remove();
      host.removeAttribute("data-ready");
    },
  };
}
