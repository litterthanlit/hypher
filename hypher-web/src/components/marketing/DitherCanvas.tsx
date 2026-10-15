"use client";

import { useEffect, useRef } from "react";
import { HYPHER_MARK_PATH } from "../hypherMarkPath";
import { parseCssColor } from "./ditherGeometry";
import {
  echoBurst,
  paintCorner,
  paintEcho,
  paintEdge,
  paintHalo,
  paintSphere,
  type Bitmap,
  type Corner,
  type Edge,
} from "./ditherPaint";

// A small static dither texture: a burst in a card's corner, a band hanging off
// an edge, a dithered sphere, or a smaller echo of the hero. The marks come from
// ditherPaint.ts (the hero's vocabulary, painted once on the CPU) and are shown
// on a plain 2D canvas at an integer scale with `image-rendering: pixelated`, so
// every pixel stays 1-bit at any device pixel ratio.
//
// Nothing runs per frame. The canvas is painted once, when it first comes near
// the viewport, and again only if its box is resized or the ink colour changes.
// It is decorative: aria-hidden, and it never takes the pointer.

const MARK_VIEWBOX_W = 397;

export interface DitherCanvasProps {
  variant: "corner" | "edge" | "sphere" | "halo" | "echo";
  /** corner: which corner of the box the burst comes out of. */
  corner?: Corner;
  /** edge: which edge the band hangs off. */
  edge?: Edge;
  /** How much ink, 0..1.2. */
  level?: number;
  seed?: number;
  /** Mark size, 1 = the hero's at 1440 px wide. */
  scale?: number;
  /** CSS px per canvas pixel. Bigger is chunkier. */
  pixel?: number;
  /** edge, echo: thin toward both ends (edge) or both sides (echo). */
  fade?: boolean;
  /** echo: width of the Hypher-mark void as a share of the box's width (default: about a fifth, 220 to 340 px). */
  voidShare?: number;
  /** halo: radius of the sphere it surrounds, as a share of the box's half width. */
  inner?: number;
  className?: string;
}

/** 1 where the Hypher mark is, in a w x h box, with the mark `voidW` wide and centred where the echo's burst is. */
function rasterizeMark(w: number, h: number, voidW: number): Uint8Array | null {
  if (typeof document === "undefined" || typeof Path2D === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  const burst = echoBurst(w, h, voidW);
  const k = voidW / MARK_VIEWBOX_W;
  ctx.setTransform(k, 0, 0, k, burst.cx - burst.voidW / 2, burst.cy - burst.voidH / 2);
  ctx.fillStyle = "#000";
  ctx.fill(new Path2D(HYPHER_MARK_PATH));
  try {
    const rgba = ctx.getImageData(0, 0, w, h).data;
    const mask = new Uint8Array(w * h);
    for (let i = 0; i < mask.length; i++) mask[i] = rgba[i * 4 + 3] > 127 ? 1 : 0;
    return mask;
  } catch {
    return null;
  }
}

function paint(props: DitherCanvasProps, w: number, h: number): Bitmap {
  const seed = props.seed ?? 1;
  const level = props.level ?? 1;
  switch (props.variant) {
    case "corner":
      return paintCorner(w, h, props.corner ?? "tr", { seed, level, scale: props.scale });
    case "edge":
      return paintEdge(w, h, props.edge ?? "bottom", { seed, level, scale: props.scale, fadeEnds: props.fade });
    case "sphere":
      return paintSphere(w, h, { seed, level });
    case "halo":
      return paintHalo(w, h, (Math.min(w, h) / 2) * (props.inner ?? 0.69), { seed, level, scale: props.scale });
    case "echo": {
      const voidWidth = props.voidShare ? w * props.voidShare : w < 700 ? w * 0.56 : Math.min(340, Math.max(220, w * 0.21));
      return paintEcho(w, h, {
        seed,
        level,
        scale: props.scale,
        fadeEnds: props.fade,
        voidWidth,
        voidMask: rasterizeMark(w, h, voidWidth),
      });
    }
  }
}

export function DitherCanvas(props: DitherCanvasProps) {
  const { variant, corner, edge, level, seed, scale, pixel = 1, inner, fade, voidShare, className = "" } = props;
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;

    let near = false;
    let raf = 0;
    let shown = "";

    const draw = () => {
      raf = 0;
      // Layout size, unaffected by any transform a parent is animating.
      const cssW = canvas.offsetWidth;
      const cssH = canvas.offsetHeight;
      if (!near || cssW < 4 || cssH < 4) return;
      const w = Math.max(1, Math.round(cssW / pixel));
      const h = Math.max(1, Math.round(cssH / pixel));
      const ink = parseCssColor(getComputedStyle(canvas).getPropertyValue("--m-ink"), 1, [0.93, 0.93, 0.93]);
      const key = `${w}x${h}|${ink.join(",")}`;
      if (key === shown) return;
      shown = key;

      const bm = paint({ variant, corner, edge, level, seed, scale, inner, fade, voidShare }, w, h);
      if (canvas.width !== bm.width || canvas.height !== bm.height) {
        canvas.width = bm.width;
        canvas.height = bm.height;
      }
      const image = ctx.createImageData(bm.width, bm.height);
      const r = Math.round(ink[0] * 255);
      const g = Math.round(ink[1] * 255);
      const b = Math.round(ink[2] * 255);
      for (let i = 0; i < bm.data.length; i++) {
        if (!bm.data[i]) continue;
        image.data[i * 4] = r;
        image.data[i * 4 + 1] = g;
        image.data[i * 4 + 2] = b;
        image.data[i * 4 + 3] = 255;
      }
      ctx.putImageData(image, 0, 0);
      canvas.setAttribute("data-drawn", "true");
    };
    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(draw);
    };

    const resize = new ResizeObserver(schedule);
    resize.observe(canvas);
    const intersect = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        near = true;
        intersect.disconnect();
        schedule();
      },
      { rootMargin: "240px 0px" },
    );
    intersect.observe(canvas);

    return () => {
      if (raf) cancelAnimationFrame(raf);
      resize.disconnect();
      intersect.disconnect();
    };
  }, [variant, corner, edge, level, seed, scale, pixel, inner, fade, voidShare]);

  return <canvas ref={ref} className={`dk-canvas${className ? ` ${className}` : ""}`} aria-hidden="true" />;
}
