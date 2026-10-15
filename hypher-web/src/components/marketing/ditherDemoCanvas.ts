// The browser side of the hero demo's dither: measure the stage, build the scene (ditherDemo.ts),
// and put each frame's ink on a canvas. It never starts a loop of its own; the stage component
// decides when a frame is drawn (see MarketingHeroStage.tsx), so a stage that is off screen or
// paused costs nothing.
//
// The ink lives on a grid of cells about 3.5 CSS px wide. A frame is written one byte per cell
// into a small bitmap, then scaled up by a whole number of device pixels with smoothing off, so every
// edge stays hard at any pixel ratio. The pixel ratio is capped at 2.

import { createDemoScene, INK, paintDemo, PAPER, type DemoGeometry, type DemoScene } from "./ditherDemo";
import type { DemoFrame } from "./ditherTimeline";
import { CHIP_PITCH_PX } from "./marketingHeroDemo";

const DPR_CAP = 2;
/** CSS px per cell, on a wide stage and on a narrow one. */
const CELL_WIDE = 3.5;
const CELL_NARROW = 3;

export interface DemoCanvas {
  /** Measure the stage and rebuild the scene. False when a canvas cannot be had. */
  layout(): boolean;
  /** Paint a frame. Does nothing before a successful layout. */
  draw(frame: DemoFrame): void;
  dispose(): void;
}

/** "#rrggbb", "#rgb" or "rgb(r, g, b)" to bytes; null when it is none of those. */
export function parseInk(value: string): [number, number, number] | null {
  const v = value.trim();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(v);
  if (hex) {
    const h = hex[1].length === 3 ? hex[1].replace(/./g, "$&$&") : hex[1];
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }
  const rgb = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/i.exec(v);
  return rgb ? [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])] : null;
}

/** The numbers the scene needs, read from the laid-out stage. Null when the stage has no size yet. */
function measure(stage: HTMLElement, cell: number): DemoGeometry | null {
  const field = stage.querySelector<HTMLElement>(".handoff__field");
  const dots = Array.from(stage.querySelectorAll<HTMLElement>(".handoff__agent-dot"));
  const items = Array.from(stage.querySelectorAll<HTMLElement>(".handoff__item"));
  if (!field || dots.length < 2) return null;
  const width = field.clientWidth;
  const height = field.clientHeight;
  if (width < 80 || height < 60) return null;

  const origin = field.getBoundingClientRect();
  const centres = dots
    .map((dot) => {
      const r = dot.getBoundingClientRect();
      // The name and the state under the dot are wider than it: the burst keeps clear of those too.
      const labels = Array.from(dot.parentElement?.querySelectorAll<HTMLElement>(".handoff__agent-name, .handoff__agent-state") ?? []);
      const half = Math.max(0, ...labels.map((label) => label.getBoundingClientRect().width / 2));
      return { x: r.left - origin.left + r.width / 2, y: r.top - origin.top + r.height / 2, r: r.width / 2, clear: Math.max(r.width / 2, half) + 6 };
    })
    .sort((a, b) => a.x - b.x);
  const left = centres[0];
  const right = centres[centres.length - 1];
  const railY = (left.y + right.y) / 2;
  const gap = right.x - left.x - left.r - right.r;

  // The chips sit on the rail only on a wide stage; narrow, they are a row under it.
  const onRail = items.length > 0 && getComputedStyle(items[0]).position === "absolute";
  const markWidth = onRail ? Math.min(310, Math.max(120, gap * 0.32)) : Math.min(200, Math.max(90, gap * 0.62));
  return {
    width,
    height,
    cell,
    centre: { x: width / 2, y: railY },
    markWidth,
    railY,
    agents: { left: left.x, right: right.x, radius: left.r, clear: Math.max(left.clear, right.clear) },
    chips: onRail
      ? {
          sizes: items.map((item) => ({ width: item.offsetWidth, height: item.offsetHeight })),
          sourceLeftX: width * 0.26,
          sourceRightX: width * 0.74,
          pitch: CHIP_PITCH_PX,
        }
      : null,
  };
}

export function createDemoCanvas(stage: HTMLElement, canvas: HTMLCanvasElement): DemoCanvas | null {
  const ctx = canvas.getContext("2d");
  const low = document.createElement("canvas");
  const lowCtx = low.getContext("2d");
  if (!ctx || !lowCtx) return null;

  let scene: DemoScene | null = null;
  let ink = new Uint8Array(0);
  let image: ImageData | null = null;
  let signature = "";
  let rgb: [number, number, number] = [17, 17, 17];

  const layout = (): boolean => {
    const dpr = Math.min(window.devicePixelRatio || 1, DPR_CAP);
    const narrow = stage.clientWidth < 700;
    // Cells are a whole number of device pixels, so the scaled-up bitmap has no seams.
    const cellDevice = Math.max(2, Math.round((narrow ? CELL_NARROW : CELL_WIDE) * dpr));
    const cell = cellDevice / dpr;
    const geo = measure(stage, cell);
    if (!geo) return scene !== null;

    const next = [geo.width, geo.height, geo.cell, geo.markWidth, geo.chips ? geo.chips.sizes.map((s) => s.width).join(",") : "-"].join("|");
    if (next === signature && scene) return true;
    signature = next;

    scene = createDemoScene(geo);
    ink = new Uint8Array(scene.cols * scene.rows);
    low.width = scene.cols;
    low.height = scene.rows;
    image = lowCtx.createImageData(scene.cols, scene.rows);
    rgb = parseInk(getComputedStyle(stage).getPropertyValue("--m-ink")) ?? [17, 17, 17];
    canvas.width = scene.cols * cellDevice;
    canvas.height = scene.rows * cellDevice;
    canvas.style.width = `${(scene.cols * cellDevice) / dpr}px`;
    canvas.style.height = `${(scene.rows * cellDevice) / dpr}px`;
    return true;
  };

  const draw = (frame: DemoFrame): void => {
    if (!scene || !image) return;
    ink.fill(0);
    paintDemo(scene, frame, ink);
    const data = image.data;
    const [r, g, b] = rgb;
    // Two colours only: the page's ink, and the stage's white paper inside the shape.
    for (let i = 0; i < ink.length; i++) {
      const v = ink[i];
      const o = i * 4;
      if (v === INK) {
        data[o] = r;
        data[o + 1] = g;
        data[o + 2] = b;
        data[o + 3] = 255;
      } else if (v === PAPER) {
        data[o] = 255;
        data[o + 1] = 255;
        data[o + 2] = 255;
        data[o + 3] = 255;
      } else {
        data[o + 3] = 0;
      }
    }
    lowCtx.putImageData(image, 0, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(low, 0, 0, low.width, low.height, 0, 0, canvas.width, canvas.height);
  };

  const dispose = (): void => {
    scene = null;
    image = null;
    ink = new Uint8Array(0);
    low.width = 0;
    low.height = 0;
    canvas.width = 0;
    canvas.height = 0;
  };

  return { layout, draw, dispose };
}
