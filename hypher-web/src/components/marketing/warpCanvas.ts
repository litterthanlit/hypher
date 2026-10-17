import { HYPHER_MARK_PATH } from "../hypherMarkPath";
import { frameDue } from "./longExposureLayout";
import {
  BRIDGE,
  createWarpField,
  GLOW_PASSES,
  MARK_BOX,
  MOUTH,
  PALETTE,
  photoRect,
  PHOTOS,
  RGB,
  seeded,
  TUNNEL,
  type FlashFrame,
  type Side,
  type SpeckFrame,
  type StreakFrame,
} from "./warpField";

// The live half of the hero "Warp": one <canvas>, drawn with Canvas 2D, sized to the mark's box. What happens is
// warpField.ts's: this file paints it, and owns the one frame loop of the stage.
//
// Each frame is painted in this order, in the mark's own units (so one transform scales everything):
//   1. the bridge's tunnel, deep ink that is darker at its top and bottom edges
//   2. the light in it, added up (`lighter`): each streak is a wide pale halo, a narrower one and a white core, all
//      under one gradient that runs from a bright head to a tail that fades out. Wide low-alpha passes make the glow,
//      so nothing is blurred by the canvas itself
//   3. the fields: the two photos, drift and all, over the blocks and nothing else (their edges are on whole device
//      pixels, so the joins with the bridge are never a hairline), and fine film grain, a tile of noise that moves to a
//      new place. The photos drift a few pixels a second, so this layer is painted a dozen times a second into a canvas
//      of its own and blitted every frame: the grain stays fine and steady, and the frame stays cheap
//   4. the specks and the soft rings, sharp
//   5. the mark itself, last: everything above is cut to the supplied path in one pass (`destination-in`), so the
//      outline is the mark's, exactly, and is anti-aliased once
//
// Like LongExposureField.tsx: the canvas is created after the page has painted (the server renders an empty wrapper
// and a still frame behind it), is fresh on every mount, and fades in over the still once its first frame is drawn.
// With no 2D context, or photos that will not load, the still stays. It paints nothing until the photos have decoded,
// so it never draws a half-made frame, and the loop runs only while the stage says it may.

const MAX_DPR = 2;
const FRAME_MS = 1000 / 60;
/** A stalled frame (a long task, a tab coming back) never moves the clock on by more than this. */
const MAX_STEP = 0.1;
/** A photo is drawn at most this large, in device pixels, from the small file; larger asks for the full one. */
const SMALL_PHOTO_PX = 640;

/**
 * The film grain: a square tile of noise, and how strong it is on the photos and (less) in the tunnel. A grain is one
 * device pixel, which is a whole CSS pixel on a standard display and coarser to the eye, so it is weaker there.
 */
const GRAIN = { tile: 192, amount: 0.085, tunnel: 0.5, standardDisplay: 0.65 } as const;
/** How often the fields (the photos' drift and the grain) are painted afresh. */
const FIELDS_PER_SECOND = 12;

/** The size of a speck of ink, in CSS pixels: a point, one to two across. */
const SPECK_PX = 0.95;
const EMBER_SPECK_PX = 1.25;

export interface WarpCanvas {
  /** Starts or stops the frame loop. The last frame stays on the canvas. */
  setRunning(running: boolean): void;
  dispose(): void;
}

const rgba = (channels: readonly number[], alpha: number) => `rgba(${channels[0]}, ${channels[1]}, ${channels[2]}, ${alpha})`;

function loadPhoto(src: string): Promise<HTMLImageElement> {
  const image = new Image();
  image.decoding = "async";
  image.src = src;
  return image.decode().then(() => image);
}

/** A tile of triangular noise: lighter and darker grains, one device pixel each, stronger or weaker with `amount`. */
function makeGrainTile(): HTMLCanvasElement | null {
  const tile = document.createElement("canvas");
  tile.width = GRAIN.tile;
  tile.height = GRAIN.tile;
  const context = tile.getContext("2d");
  if (!context) return null;
  const rand = seeded(1789);
  const data = context.createImageData(GRAIN.tile, GRAIN.tile);
  for (let i = 0; i < data.data.length; i += 4) {
    const grain = rand() + rand() - 1; // -1 to 1, mostly small
    const light = grain >= 0;
    data.data[i] = light ? 255 : 10;
    data.data[i + 1] = light ? 255 : 14;
    data.data[i + 2] = light ? 255 : 24;
    data.data[i + 3] = Math.round(Math.abs(grain) * GRAIN.amount * 255);
  }
  context.putImageData(data, 0, 0);
  return tile;
}

function paintStreak(ctx: CanvasRenderingContext2D, streak: StreakFrame, unit: number) {
  if (streak.intensity < 0.004) return;
  const ember = streak.tone === "ember";
  const halo = ember ? RGB.ember : RGB.halo;
  const core = ember ? RGB.emberCore : RGB.white;
  const width = Math.max(streak.width, streak.minPx * unit);
  const { head, tail, control } = streak;

  if (streak.length > width * 0.5) {
    const haloGradient = ctx.createLinearGradient(tail.x, tail.y, head.x, head.y);
    haloGradient.addColorStop(0, rgba(halo, 0));
    haloGradient.addColorStop(0.45, rgba(halo, 0.4));
    haloGradient.addColorStop(1, rgba(halo, 1));
    const coreGradient = ctx.createLinearGradient(tail.x, tail.y, head.x, head.y);
    coreGradient.addColorStop(0, rgba(core, 0));
    coreGradient.addColorStop(0.5, rgba(core, 0.38));
    coreGradient.addColorStop(0.92, rgba(core, 1));
    coreGradient.addColorStop(1, rgba(core, 1));
    ctx.beginPath();
    ctx.moveTo(tail.x, tail.y);
    ctx.quadraticCurveTo(control.x, control.y, head.x, head.y);
    ctx.lineCap = "round";
    ctx.strokeStyle = haloGradient;
    for (const pass of GLOW_PASSES) {
      ctx.globalAlpha = streak.intensity * pass.alpha;
      ctx.lineWidth = width * pass.scale;
      ctx.stroke();
    }
    ctx.strokeStyle = coreGradient;
    ctx.globalAlpha = streak.intensity;
    ctx.lineWidth = width;
    ctx.stroke();
  }

  // The head, a small bright point: a streak that is only a point at a mouth is only this.
  const spark = width * 3.8;
  const glow = ctx.createRadialGradient(head.x, head.y, 0, head.x, head.y, spark);
  glow.addColorStop(0, rgba(core, 0.8));
  glow.addColorStop(0.3, rgba(halo, 0.28));
  glow.addColorStop(1, rgba(halo, 0));
  ctx.globalAlpha = streak.intensity * 0.8;
  ctx.fillStyle = glow;
  ctx.fillRect(head.x - spark, head.y - spark, spark * 2, spark * 2);
}

/** The tunnel's own light: a faint glow along its middle line, and the light at each mouth. */
function paintTunnelLight(ctx: CanvasRenderingContext2D, left: number, right: number) {
  const { axis, mouth } = TUNNEL;
  ctx.save();
  ctx.translate((MOUTH.left + MOUTH.right) / 2, BRIDGE.y + BRIDGE.height / 2);
  ctx.scale(1, axis.reachY / axis.reachX);
  const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, axis.reachX);
  glow.addColorStop(0, rgba(RGB.halo, axis.alpha));
  glow.addColorStop(1, rgba(RGB.halo, 0));
  ctx.fillStyle = glow;
  ctx.fillRect(-axis.reachX, -axis.reachX, axis.reachX * 2, axis.reachX * 2);
  ctx.restore();
  for (const [x, direction, alpha] of [[left, 1, mouth.left], [right, -1, mouth.right]] as const) {
    const light = ctx.createLinearGradient(x, 0, x + direction * mouth.reach, 0);
    light.addColorStop(0, rgba(RGB.halo, alpha));
    light.addColorStop(1, rgba(RGB.halo, 0));
    ctx.fillStyle = light;
    ctx.fillRect(Math.min(x, x + direction * mouth.reach), BRIDGE.y - 4, mouth.reach, BRIDGE.height + 8);
  }
}

function paintFlash(ctx: CanvasRenderingContext2D, flash: FlashFrame) {
  const ember = flash.tone === "ember";
  const halo = ember ? RGB.ember : RGB.halo;
  const core = ember ? RGB.emberCore : RGB.white;
  const glow = ctx.createRadialGradient(flash.x, flash.y, 0, flash.x, flash.y, flash.radius);
  glow.addColorStop(0, rgba(core, 0.9));
  glow.addColorStop(0.3, rgba(halo, 0.35));
  glow.addColorStop(1, rgba(halo, 0));
  ctx.globalAlpha = flash.alpha;
  ctx.fillStyle = glow;
  ctx.fillRect(flash.x - flash.radius, flash.y - flash.radius, flash.radius * 2, flash.radius * 2);
}

function paintSpeck(ctx: CanvasRenderingContext2D, speck: SpeckFrame, unit: number) {
  if (speck.alpha < 0.004) return;
  const ember = speck.tone === "ember";
  if (speck.ring && speck.ring.alpha > 0.004) {
    // A soft ring: one thin line and a wider, fainter one, in the ink (a darker blue than the smoke) or the ember.
    ctx.strokeStyle = ember ? PALETTE.ember : PALETTE.ring;
    ctx.beginPath();
    ctx.arc(speck.x, speck.y, speck.ring.radius, 0, Math.PI * 2);
    ctx.globalAlpha = speck.ring.alpha * 0.28 * speck.alpha;
    ctx.lineWidth = unit * 3.2;
    ctx.stroke();
    ctx.globalAlpha = speck.ring.alpha * speck.alpha;
    ctx.lineWidth = unit * 0.9;
    ctx.stroke();
  }
  if (ember) {
    const reach = unit * 5.5;
    const glow = ctx.createRadialGradient(speck.x, speck.y, 0, speck.x, speck.y, reach);
    glow.addColorStop(0, rgba(RGB.ember, 0.4));
    glow.addColorStop(1, rgba(RGB.ember, 0));
    ctx.globalAlpha = speck.alpha;
    ctx.fillStyle = glow;
    ctx.fillRect(speck.x - reach, speck.y - reach, reach * 2, reach * 2);
  }
  ctx.globalAlpha = speck.alpha;
  ctx.fillStyle = ember ? PALETTE.ember : PALETTE.ink;
  ctx.beginPath();
  ctx.arc(speck.x, speck.y, (ember ? EMBER_SPECK_PX : SPECK_PX) * unit, 0, Math.PI * 2);
  ctx.fill();
}

/** Builds the canvas in `host` once the page is idle, and gives back the loop's switch. */
export function startWarpCanvas(host: HTMLElement): WarpCanvas {
  const field = createWarpField();
  const mark = new Path2D(HYPHER_MARK_PATH);
  const grainRand = seeded(4101);

  let canvas: HTMLCanvasElement | null = null;
  let ctx: CanvasRenderingContext2D | null = null;
  let grain: CanvasPattern | null = null;
  let fields: HTMLCanvasElement | null = null;
  let fieldsContext: CanvasRenderingContext2D | null = null;
  let fieldsStale = true;
  let resizeObserver: ResizeObserver | null = null;
  const photos: Partial<Record<Side, { src: string; image: HTMLImageElement }>> = {};
  const loading: Partial<Record<Side, boolean>> = {};
  let disposed = false;
  let laidOut = false;
  let ready = false;
  let wanted = false;
  let raf = 0;
  let lastFrame = 0;
  /** Device pixels per mark unit, and mark units per CSS pixel. */
  let scale = 1;
  let unit = 1;
  let grainStrength: number = GRAIN.standardDisplay;
  let fieldsClock = 0;
  const grainAt = { x: 0, y: 0 };

  function draw() {
    if (!canvas || !ctx || !ready) return;
    const frame = field.frame();
    const width = canvas.width;
    const height = canvas.height;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, width, height);
    ctx.setTransform(scale, 0, 0, scale, 0, 0);

    // The joins with the blocks sit on whole device pixels, so a seam can never be a hairline.
    const left = Math.round(MOUTH.left * scale) / scale;
    const right = Math.round(MOUTH.right * scale) / scale;

    // 1. The tunnel.
    const tunnel = ctx.createLinearGradient(0, BRIDGE.y - 4, 0, BRIDGE.y + BRIDGE.height + 4);
    tunnel.addColorStop(0, PALETTE.tunnelEdge);
    tunnel.addColorStop(0.5, PALETTE.tunnelMiddle);
    tunnel.addColorStop(1, PALETTE.tunnelEdge);
    ctx.fillStyle = tunnel;
    ctx.fillRect(left - 2, -2, right - left + 4, MARK_BOX.height + 4);
    paintTunnelLight(ctx, left, right);

    // 2. The light.
    ctx.globalCompositeOperation = "lighter";
    for (const flash of frame.flashes) paintFlash(ctx, flash);
    for (const streak of frame.streaks) paintStreak(ctx, streak, unit);
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 1;

    // 3. The fields, blitted over the blocks (and the grain, over everything).
    if (fieldsStale) paintFields(frame.time, left, right);
    if (fields) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(fields, 0, 0);
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
    }

    // 4. The specks.
    for (const speck of frame.specks) paintSpeck(ctx, speck, unit);
    ctx.globalAlpha = 1;

    // 5. The mark, last: what is outside it goes, and its edge is the supplied path's.
    ctx.globalCompositeOperation = "destination-in";
    ctx.fillStyle = "#000";
    ctx.fill(mark);
    ctx.globalCompositeOperation = "source-over";
  }

  /** The photos, drift and all, over the blocks, and the grain over everything: painted into the fields layer. */
  function paintFields(time: number, left: number, right: number) {
    if (!fields || !fieldsContext) return;
    fieldsStale = false;
    const c = fieldsContext;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.globalCompositeOperation = "source-over";
    c.globalAlpha = 1;
    c.clearRect(0, 0, fields.width, fields.height);
    c.setTransform(scale, 0, 0, scale, 0, 0);
    (["left", "right"] as const).forEach((side) => {
      const photo = photos[side];
      if (!photo) return;
      const rect = photoRect(side, time);
      c.save();
      c.beginPath();
      if (side === "left") c.rect(-2, -2, left + 2, MARK_BOX.height + 4);
      else c.rect(right, -2, MARK_BOX.width + 2 - right, MARK_BOX.height + 4);
      c.clip();
      c.drawImage(photo.image, rect.x, rect.y, rect.size, rect.size);
      c.restore();
    });
    // Grain, in device pixels: full on the photos, softer in the tunnel.
    if (grain) {
      const bridgeLeft = Math.round(MOUTH.left * scale);
      const bridgeRight = Math.round(MOUTH.right * scale);
      c.setTransform(1, 0, 0, 1, grainAt.x, grainAt.y);
      c.fillStyle = grain;
      c.globalAlpha = grainStrength;
      c.fillRect(-grainAt.x, -grainAt.y, bridgeLeft, fields.height);
      c.fillRect(bridgeRight - grainAt.x, -grainAt.y, fields.width - bridgeRight, fields.height);
      c.globalAlpha = grainStrength * GRAIN.tunnel;
      c.fillRect(bridgeLeft - grainAt.x, -grainAt.y, bridgeRight - bridgeLeft, fields.height);
      c.globalAlpha = 1;
    }
  }

  /** Sizes the canvas to the host and picks the photos to match. Returns whether the canvas changed (so it needs a redraw). */
  function layout(): boolean {
    if (!canvas) return false;
    const cssWidth = host.clientWidth;
    if (cssWidth < 1 || host.clientHeight < 1) return false; // not laid out yet (or hidden): nothing to draw on
    const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
    const width = Math.round(cssWidth * dpr);
    const height = Math.round(host.clientHeight * dpr);
    const changed = canvas.width !== width || canvas.height !== height;
    if (changed) {
      canvas.width = width; // resizing clears the canvas
      canvas.height = height;
      if (fields) {
        fields.width = width;
        fields.height = height;
      }
      fieldsStale = true;
    }
    scale = width / MARK_BOX.width;
    unit = MARK_BOX.width / cssWidth;
    grainStrength = Math.min(1, GRAIN.standardDisplay + (1 - GRAIN.standardDisplay) * (dpr - 1));
    laidOut = true;
    for (const side of ["left", "right"] as const) wantPhoto(side);
    return changed;
  }

  /** Loads the photo the stage's size asks for. A bigger one replaces a smaller; a smaller never replaces a bigger. */
  function wantPhoto(side: Side) {
    const spec = PHOTOS[side];
    const src = spec.size * scale > SMALL_PHOTO_PX ? spec.src : spec.small;
    const have = photos[side];
    if (loading[side] || have?.src === src || have?.src === spec.src) return;
    loading[side] = true;
    loadPhoto(src).then(
      (image) => {
        loading[side] = false;
        if (disposed) return;
        photos[side] = { src, image };
        fieldsStale = true;
        if (!ready) begin();
        else if (!raf) draw();
      },
      () => {
        loading[side] = false;
        // A photo that will not load: before the first frame the still stays; after it the old photo does.
      },
    );
  }

  /** The first frame, once both photos are there. */
  function begin() {
    if (ready || disposed || !canvas || !laidOut || !photos.left || !photos.right) return;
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
    field.step(dt);
    fieldsClock += dt;
    if (fieldsClock >= 1 / FIELDS_PER_SECOND) {
      fieldsClock = 0;
      fieldsStale = true;
      grainAt.x = Math.floor(grainRand() * GRAIN.tile);
      grainAt.y = Math.floor(grainRand() * GRAIN.tile);
    }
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
    element.className = "wp-canvas";
    element.setAttribute("aria-hidden", "true");
    const context = element.getContext("2d");
    if (!context) return; // no 2D context: the still stays
    canvas = element;
    ctx = context;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    const layer = document.createElement("canvas");
    const layerContext = layer.getContext("2d");
    if (!layerContext) return;
    fields = layer;
    fieldsContext = layerContext;
    fieldsContext.imageSmoothingEnabled = true;
    fieldsContext.imageSmoothingQuality = "high";
    const tile = makeGrainTile();
    grain = tile ? fieldsContext.createPattern(tile, "repeat") : null;
    host.appendChild(element);
    resizeObserver = new ResizeObserver(() => {
      if (layout()) draw();
      begin(); // a stage that was not laid out yet may be now
    });
    resizeObserver.observe(host);
    layout(); // loads the photos; the first frame is drawn when they are in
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
      fields = null;
      fieldsContext = null;
      host.removeAttribute("data-ready");
    },
  };
}
