import { HYPHER_MARK_PATH } from "../hypherMarkPath";
import { frameDue } from "./longExposureLayout";
import { BLOOM, bloomAt, createStarField, CYCLE, FIELD, GLOW, GLOW_NAMES, glowOpacity, isShown, LIVE, pointThickness, START_OFFSET, TAIL_STOPS, TIMES, turnTime, type GlowName, type Star } from "./warpStars";

// The live half of the hero "Warp stars": one <canvas>, drawn with Canvas 2D, over the bridge and a margin all round it
// (the box LIVE in warpStars.ts: the mark's whole height and the bridge's width, and a little more), and the one frame loop
// of the stage. What happens is warpStars.ts's: this file keeps the story's clock, paints the stars with it, and hands the
// same clock to the other thing that changes with the story, so everything is on one timeline:
//   - the glows: the opacity of each block's tight glow and of its wider bloom. Each is a layer that was blurred once, and its
//     opacity is all that ever changes
// A frame is painted in this order, in the mark's own units (so one transform per star places it):
//   1. the star layer, an offscreen canvas of the same size: the stars, added up (`lighter`): a thin rectangle from the
//      tail to the head, filled with one gradient that runs from nothing at the tail to full ink at the head. One gradient
//      is made once, in a unit box; each star is a transform that stretches that box to its length and thickness, so a
//      frame makes no gradient and no path. A near star has a fainter, thicker one behind it, for a little glow of its own. Then the
//      points: a star that is slow is also a small solid rectangle at its head, which is all a calm star is
//   2. the crisp stars are painted on the bridge's box only (a clip), made the ink's one colour again (`source-in`: `lighter`
//      adds the colour of stars that overlap, and a saturated bridge must be the mark's ink and not whiter than the blocks), and
//      cut to the supplied path in one pass (`destination-in`), on this layer only, so they end exactly on the bridge's edges and
//      in its fillets, and the edge is anti-aliased once
//   3. the bloom: the cut layer is drawn into smaller and smaller copies of itself, each half the size of the last (so each
//      step is a plain average of two by two pixels and a copy never shimmers as a star moves), and the copies a quarter
//      and a sixteenth of the canvas's CSS size are the soft ones. The sixteenth is drawn up onto the quarter (added, each at
//      its own gain), so the whole bloom is one small canvas. Nothing is blurred by the canvas itself
//   4. the canvas: the star layer as it is, then the bloom drawn up over it once, at a strength that grows with the
//      intensity (bloomAt). It is not cut, so the bloom spills a little past the bridge's top and bottom edges onto the dark
//      stage. Over the blocks it lands on ink of the same colour, and cannot be seen
//
// The blocks are the SVG's (MarketingHeroStage.tsx), and the bridge is open to the stage at every moment: this canvas
// is transparent where there is no star and no bloom. The colour is the stage's ink token, read from the page once.
//
// The story loops: the clock goes round one turn (CYCLE) and starts again, with nothing in the picture that can jump at the
// wrap. The first turn of a mount begins START_OFFSET seconds in (warpStars.ts says why), so the first frame drawn already has
// stars in flight; the clock wraps to 0 at the end of that turn, as it does at the end of every one, and every later turn is
// whole. In the rest at the end of the turn there is only the two blocks, and nothing changes, so no frame is painted then.
// The canvas is created after the page has painted (the server renders an empty wrapper and the stage's first frame), and
// is fresh on every mount. With no 2D context there is no story, and the stage shows its whole mark (`onUnavailable`). The loop
// runs only while the stage says it may, and it picks up where it left off: pausing never skips ahead or starts over.
//
// A hook for stepping the story by hand (a screenshot, a test): the host listens for a "ws:seek" event whose `detail` is a
// time in seconds, and paints that moment, whether or not the loop is running. It starts nothing and moves nothing else.

const MAX_DPR = 2;
const FRAME_MS = 1000 / 60;
/** A stalled frame (a long task, a tab coming back) never moves the clock on by more than this. */
const MAX_STEP = 0.1;
/** A streak or a point shorter than this (mark units) is not drawn: it would be less than a hundredth of a pixel. */
const MIN_STREAK = 0.01;
/** A bloom this faint (a 250th of full) is not drawn, and its smaller copies are not made. */
const MIN_BLOOM = 0.004;
/** Whether the clock is in the rest at the end of the turn, when nothing is lit and a frame would paint what is already there. */
const resting = (t: number) => t >= TIMES.dark;
/**
 * How far under a block the crisp stars reach (mark units). The mask that cuts the bridge open ends on the block's side, and
 * both its edge and a star's would be anti-aliased there: with the stars a unit under the block, which is ink on ink and cannot
 * be seen, the edge has ink on both sides and no hairline.
 */
const SEAM = 1;
/** The ink, if the page's token cannot be read. */
const FALLBACK_INK = [244, 244, 242] as const;
/** How the story is stepped by hand: dispatch this event on the host with a time in seconds as its `detail`. */
export const SEEK_EVENT = "ws:seek";

/** The parts of the stage the story changes besides the canvas. Any may be missing; the story just does not change that. */
export interface WarpParts {
  /** The glows: each block's tight glow and its wider bloom. */
  glows: Record<GlowName, HTMLElement | SVGElement | null>;
}

export interface WarpHooks {
  /** There is no 2D context, so there will be no story. */
  onUnavailable(): void;
}

export interface WarpCanvas {
  /** Starts or stops the frame loop. The last frame stays on the canvas, and the story goes on from there. */
  setRunning(running: boolean): void;
  dispose(): void;
}

/** An offscreen canvas and its context, of a known size. */
interface Surface {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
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
  /** The bridge and its fillets, and a unit under each block: the only place the crisp stars are painted. */
  const bridge = new Path2D();
  bridge.rect(FIELD.x - SEAM, FIELD.y, FIELD.width + 2 * SEAM, FIELD.height);

  let canvas: HTMLCanvasElement | null = null;
  let ctx: CanvasRenderingContext2D | null = null;
  /** The star layer: the crisp stars, cut to the mark. */
  let layer: Surface | null = null;
  /** The star layer, halved again and again: `steps[0]` is half the layer, `steps[1]` a quarter, and so on as far as the bloom needs. */
  let steps: Surface[] = [];
  /** Which of the steps each bloom copy is, in the order of BLOOM. */
  let copies: number[] = [];
  /** The bloom: its copies drawn onto one canvas of the size of the sharpest of them. */
  let soft: Surface | null = null;
  let tail: CanvasGradient | null = null;
  let channels: readonly [number, number, number] = FALLBACK_INK;
  let ink = "";
  let resizeObserver: ResizeObserver | null = null;
  let disposed = false;
  let ready = false;
  let wanted = false;
  let raf = 0;
  let lastFrame = 0;
  /** Where the story stands, in seconds from the start of the turn: the first turn of a mount begins partway in, and the wrap sends it to 0. */
  let clock = turnTime(START_OFFSET);
  /** Device pixels per mark unit, across and down. */
  let scaleX = 1;
  let scaleY = 1;
  /** What each glow was last set to, so a value that has not changed (to the step it is set in) is not written again. */
  const lit = Object.fromEntries(GLOW_NAMES.map((name) => [name, ""])) as Record<GlowName, string>;

  /** An offscreen canvas of a size. */
  function surface(width: number, height: number): Surface | null {
    const element = document.createElement("canvas");
    element.width = width;
    element.height = height;
    const context = element.getContext("2d");
    if (!context) return null;
    context.imageSmoothingEnabled = true;
    return { canvas: element, ctx: context, width, height };
  }

  /** Hands the clock to the glows. */
  function setStage() {
    for (const name of GLOW_NAMES) {
      const glow = parts.glows[name];
      const opacity = glowOpacity(name, clock).toFixed(3);
      if (glow && opacity !== lit[name]) {
        lit[name] = opacity;
        glow.style.opacity = opacity;
      }
    }
  }

  /** Paints the crisp stars into the star layer, on the bridge and nowhere else, in one colour, and cuts them to the supplied path. */
  function paintStars(target: Surface, stars: Star[]) {
    const g = target.ctx;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalCompositeOperation = "source-over";
    g.globalAlpha = 1;
    g.clearRect(0, 0, target.width, target.height);

    // The stars are painted on the bridge's box only (and a seam's width under each block): their tails under the blocks, and past the
    // right edge, are not painted at all.
    g.save();
    g.setTransform(scaleX, 0, 0, scaleY, -LIVE.x * scaleX, -LIVE.y * scaleY);
    g.clip(bridge);

    // 1. The streaks, each a unit box stretched to its streak: x from its tail to its head, y across its thickness.
    g.globalCompositeOperation = "lighter";
    g.fillStyle = tail!;
    for (const star of stars) {
      if (star.alpha <= 0 || star.length < MIN_STREAK || !isShown(star)) continue;
      const left = (star.tail - LIVE.x) * scaleX;
      if (star.glow) {
        const thick = star.width * GLOW.scale;
        g.globalAlpha = star.alpha * GLOW.alpha;
        g.setTransform(star.length * scaleX, 0, 0, thick * scaleY, left, (star.y - thick / 2 - LIVE.y) * scaleY);
        g.fillRect(0, 0, 1, 1);
      }
      g.globalAlpha = star.alpha;
      g.setTransform(star.length * scaleX, 0, 0, star.width * scaleY, left, (star.y - star.width / 2 - LIVE.y) * scaleY);
      g.fillRect(0, 0, 1, 1);
    }

    // ...and the points, solid, at the stars' heads. None once the field is fast, so the loop passes them by.
    g.fillStyle = ink;
    for (const star of stars) {
      if (star.alpha <= 0 || star.point < MIN_STREAK || !isShown(star)) continue;
      const left = (star.x - star.point - LIVE.x) * scaleX;
      const thick = pointThickness(star);
      if (star.glow) {
        const wide = thick * GLOW.scale;
        g.globalAlpha = star.alpha * GLOW.alpha;
        g.setTransform(star.point * scaleX, 0, 0, wide * scaleY, left, (star.y - wide / 2 - LIVE.y) * scaleY);
        g.fillRect(0, 0, 1, 1);
      }
      g.globalAlpha = star.alpha;
      g.setTransform(star.point * scaleX, 0, 0, thick * scaleY, left, (star.y - thick / 2 - LIVE.y) * scaleY);
      g.fillRect(0, 0, 1, 1);
    }

    // One colour: where stars add up to more than full, `lighter` would take the ink past itself (to white). The light is the
    // alpha; every pixel is made the ink again, keeping its alpha (`source-in`), so a saturated bridge is the mark's own colour.
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalAlpha = 1;
    g.globalCompositeOperation = "source-in";
    g.fillStyle = ink;
    g.fillRect(0, 0, target.width, target.height);

    // 2. The mark, last, on this layer alone: what is outside the bridge and its fillets goes, and the edge is the supplied path's.
    g.setTransform(scaleX, 0, 0, scaleY, -LIVE.x * scaleX, -LIVE.y * scaleY);
    g.globalCompositeOperation = "destination-in";
    g.fillStyle = "#000";
    g.fill(mark);
    g.restore();
  }

  /** 3. The star layer, halved step by step as far as the bloom's softest copy, and the copies added into the one soft canvas. */
  function bloomUp() {
    if (!layer || !soft) return;
    let from: Surface = layer;
    for (const step of steps) {
      step.ctx.clearRect(0, 0, step.width, step.height);
      step.ctx.drawImage(from.canvas, 0, 0, from.width, from.height, 0, 0, step.width, step.height);
      from = step;
    }
    soft.ctx.clearRect(0, 0, soft.width, soft.height);
    soft.ctx.globalCompositeOperation = "lighter";
    for (let index = 0; index < BLOOM.length; index++) {
      const copy = steps[copies[index]];
      soft.ctx.globalAlpha = BLOOM[index].gain;
      soft.ctx.drawImage(copy.canvas, 0, 0, copy.width, copy.height, 0, 0, soft.width, soft.height);
    }
    soft.ctx.globalAlpha = 1;
    soft.ctx.globalCompositeOperation = "source-over";
  }

  function draw() {
    setStage();
    if (!canvas || !ctx || !layer || !tail || !soft) return;
    const stars = field.frame(clock);
    const bloom = bloomAt(clock);
    const blooming = bloom >= MIN_BLOOM;

    paintStars(layer, stars);
    if (blooming) bloomUp();

    // 4. The canvas: the crisp stars, and over them the bloom, added.
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(layer.canvas, 0, 0);
    if (blooming) {
      // Laid over the stars as light of the same ink (a plain `source-over`: coverage adds up, the colour never goes past the ink).
      ctx.globalAlpha = bloom;
      ctx.drawImage(soft.canvas, 0, 0, soft.width, soft.height, 0, 0, canvas.width, canvas.height);
      ctx.globalAlpha = 1;
    }
  }

  /** The story cannot be told: stop, take the canvas down and tell the stage, which shows the whole mark. */
  function abandon() {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    ready = false;
    disposed = true;
    resizeObserver?.disconnect();
    host.removeEventListener(SEEK_EVENT, seek);
    canvas?.remove();
    hooks.onUnavailable();
  }

  /** Sizes the canvas, the star layer and the bloom's copies to the host. Returns whether the canvas changed (so it needs a redraw). */
  function layout(): boolean {
    if (!canvas) return false;
    const cssWidth = host.clientWidth;
    const cssHeight = host.clientHeight;
    if (cssWidth < 1 || cssHeight < 1) return false; // not laid out yet (or hidden): nothing to draw on
    const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
    const width = Math.max(1, Math.round(cssWidth * dpr));
    const height = Math.max(1, Math.round(cssHeight * dpr));
    const changed = canvas.width !== width || canvas.height !== height || !layer;
    if (changed) {
      canvas.width = width; // resizing clears the canvas
      canvas.height = height;
      // Each copy is half the one before it, and a bloom copy is the one nearest its divisor of the CSS size: at a pixel
      // ratio of 2 a quarter is the third halving, so the bloom reaches as far on a sharp screen as on a plain one.
      copies = BLOOM.map((pass) => Math.max(1, Math.round(Math.log2(pass.divisor * dpr))) - 1);
      const made = [surface(width, height)];
      let size = { width, height };
      for (let step = 0; step <= Math.max(...copies); step++) {
        size = { width: Math.max(1, Math.ceil(size.width / 2)), height: Math.max(1, Math.ceil(size.height / 2)) };
        made.push(surface(size.width, size.height));
      }
      if (made.includes(null)) {
        abandon(); // a second canvas could not be made: no story, and the stage shows the whole mark
        return false;
      }
      [layer, ...steps] = made as Surface[];
      const sharpest = steps[Math.min(...copies)];
      soft = surface(sharpest.width, sharpest.height);
      if (!soft) {
        abandon();
        return false;
      }
      // One gradient for every star, in a unit box: nothing at the tail, the stage's ink at the head.
      const [red, green, blue] = channels;
      tail = layer.ctx.createLinearGradient(0, 0, 1, 0);
      for (const [offset, opacity] of TAIL_STOPS) tail.addColorStop(offset, `rgba(${red}, ${green}, ${blue}, ${opacity})`);
    }
    scaleX = width / LIVE.width;
    scaleY = height / LIVE.height;
    return changed;
  }

  /** The first frame, at the first turn's start (START_OFFSET), as soon as there is a size to draw at. */
  function begin() {
    if (ready || disposed || !canvas || canvas.width < 2) return;
    ready = true;
    draw();
    host.setAttribute("data-ready", "true");
    sync();
  }

  function tick(now: number) {
    raf = requestAnimationFrame(tick);
    if (!frameDue(now, lastFrame, FRAME_MS)) return;
    const dt = lastFrame === 0 ? 0 : Math.min(MAX_STEP, (now - lastFrame) / 1000);
    lastFrame = now;
    const before = clock;
    clock = (clock + dt) % CYCLE;
    if (!(resting(before) && resting(clock))) draw();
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

  function seek(event: Event) {
    const time = (event as CustomEvent<number>).detail;
    if (!Number.isFinite(time)) return;
    clock = Math.min(CYCLE, Math.max(0, time)) % CYCLE;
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
    ctx.imageSmoothingEnabled = true;
    channels = channelsOf(getComputedStyle(host).color);
    ink = `rgb(${channels[0]}, ${channels[1]}, ${channels[2]})`;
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
    dispose() {
      disposed = true;
      cancelBuild();
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      resizeObserver?.disconnect();
      host.removeEventListener(SEEK_EVENT, seek);
      canvas?.remove();
      host.removeAttribute("data-ready");
      // The stage goes back to what the server sent: the glows at nothing.
      for (const name of GLOW_NAMES) parts.glows[name]?.style.removeProperty("opacity");
    },
  };
}
