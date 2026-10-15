"use client";

import { useEffect, useRef } from "react";
import { fieldDims, fillDensityField, FIELD_CELL, introProgress, type FieldInput } from "./ditherDensity";
import {
  buildDitherFragmentShader,
  DITHER_TUNING,
  DITHER_UNIFORMS,
  DITHER_VERTEX_SHADER,
  GUARD_SLOTS,
} from "./ditherFieldShader";
import {
  GUARD_MARGIN,
  growRect,
  markScale,
  parseCssColor,
  placeBurst,
  POSTER_MIN_WIDTH,
  type Rect,
} from "./ditherGeometry";
import { renderVoidTexture, type VoidTexture } from "./ditherVoid";

// Hero poster: a 1-bit WebGL burst of ink around a void in the shape of the
// Hypher mark, with the copy kept clear of it. Raw WebGL1, no dependencies.
// Without WebGL (or after a lost context) the wrapper gets data-fallback="true"
// and the page shows a still echo of the burst instead (see LandingPage).
// The server renders only an empty wrapper; the canvas is created in the
// effect, so there is nothing heavy to hydrate and a fresh GL context on every
// mount (React strict mode mounts twice, and a lost context cannot be reused).

const DPR_CAP = 2;
const PIXEL_BUDGET = 2_800_000; // drawing-buffer pixels; larger heroes render a little under device resolution
const FRAME_MS = 1000 / 24; // the drift is slow; 24 fps is plenty and saves GPU work
const FIELD_REFRESH = 0.1; // seconds between density refreshes once the intro is over
const INTRO_SECONDS = 1.6;
const STILL_TIME = 13.7; // seconds into the loop used for the still frame (and the first animated one)
const SEED = 3;

type UniformName = (typeof DITHER_UNIFORMS)[number];

interface GlResources {
  gl: WebGLRenderingContext;
  program: WebGLProgram;
  buffer: WebGLBuffer;
  fieldTex: WebGLTexture;
  voidTex: WebGLTexture;
  uniforms: Record<UniformName, WebGLUniformLocation | null>;
  guard: WebGLUniformLocation | null;
}

function compileShader(gl: WebGLRenderingContext, type: number, source: string): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    if (process.env.NODE_ENV !== "production") {
      console.warn("[DitherField] shader compile failed:", gl.getShaderInfoLog(shader));
    }
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

function makeTexture(gl: WebGLRenderingContext, unit: number): WebGLTexture | null {
  const tex = gl.createTexture();
  if (!tex) return null;
  gl.activeTexture(gl.TEXTURE0 + unit);
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return tex;
}

function createResources(gl: WebGLRenderingContext): GlResources | null {
  // The hash functions need real highp floats. Practically every GPU has them.
  const high = gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.HIGH_FLOAT);
  if (!high || high.precision === 0) return null;

  const vs = compileShader(gl, gl.VERTEX_SHADER, DITHER_VERTEX_SHADER);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, buildDitherFragmentShader(DITHER_TUNING));
  const program = gl.createProgram();
  if (!vs || !fs || !program) {
    if (vs) gl.deleteShader(vs);
    if (fs) gl.deleteShader(fs);
    if (program) gl.deleteProgram(program);
    return null;
  }
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.bindAttribLocation(program, 0, "aPos");
  gl.linkProgram(program);
  // Shaders can be flagged for deletion once linked.
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    if (process.env.NODE_ENV !== "production") {
      console.warn("[DitherField] program link failed:", gl.getProgramInfoLog(program));
    }
    gl.deleteProgram(program);
    return null;
  }

  const buffer = gl.createBuffer();
  const fieldTex = makeTexture(gl, 0);
  const voidTex = makeTexture(gl, 1);
  if (!buffer || !fieldTex || !voidTex) {
    gl.deleteProgram(program);
    if (buffer) gl.deleteBuffer(buffer);
    if (fieldTex) gl.deleteTexture(fieldTex);
    if (voidTex) gl.deleteTexture(voidTex);
    return null;
  }
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  // One oversized triangle covers the viewport.
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

  gl.useProgram(program);
  const uniforms = {} as GlResources["uniforms"];
  for (const name of DITHER_UNIFORMS) uniforms[name] = gl.getUniformLocation(program, name);
  gl.uniform1i(uniforms.uField, 0);
  gl.uniform1i(uniforms.uVoid, 1);

  gl.disable(gl.BLEND);
  gl.disable(gl.DEPTH_TEST);
  gl.clearColor(0, 0, 0, 0);
  return { gl, program, buffer, fieldTex, voidTex, uniforms, guard: gl.getUniformLocation(program, "uGuard") };
}

function disposeResources(res: GlResources | null) {
  if (!res) return;
  const { gl } = res;
  if (gl.isContextLost()) return;
  gl.deleteBuffer(res.buffer);
  gl.deleteTexture(res.fieldTex);
  gl.deleteTexture(res.voidTex);
  gl.deleteProgram(res.program);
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
    if (last && Math.abs(last.y0 - line.y0) < line.y1 - line.y0 * 0.5) {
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

function startDither(wrap: HTMLElement, copySelector: string): () => void {
  const poster = wrap.parentElement;
  const copyEl = poster?.querySelector<HTMLElement>(copySelector) ?? null;
  if (!poster || !copyEl) return () => {};

  const canvas = document.createElement("canvas");
  canvas.className = "marketing-dither__canvas";
  canvas.setAttribute("aria-hidden", "true");

  const gl = canvas.getContext("webgl", {
    alpha: true,
    antialias: false,
    depth: false,
    stencil: false,
    premultipliedAlpha: true,
    powerPreference: "low-power",
  });
  let res = gl ? createResources(gl) : null;
  if (!gl || !res) {
    // No WebGL, or it would not build: say so, and the page paints its still fallback.
    if (gl) gl.getExtension("WEBGL_lose_context")?.loseContext();
    wrap.setAttribute("data-fallback", "true");
    return () => wrap.removeAttribute("data-fallback");
  }
  wrap.appendChild(canvas);
  const loseContext = gl.getExtension("WEBGL_lose_context");

  const ink = parseCssColor(getComputedStyle(wrap).getPropertyValue("--m-ink"), 1);
  const reducedQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
  const posterQuery = window.matchMedia(`(min-width: ${POSTER_MIN_WIDTH}px)`);

  let reduced = reducedQuery.matches;
  let contextLost = false;
  let visible = true; // until the observer says otherwise
  let raf = 0;
  let lastFrame = 0;
  let clock = STILL_TIME;
  let introT = 0; // seconds of animation since the intro began; advances only while running
  let lastFieldAt = -1;
  let fieldDirty = true;
  let ready = false;

  let cssW = 0;
  let cssH = 0;
  let scale = 1;
  let fieldInput: FieldInput | null = null;
  let fieldData = new Uint8Array(0);
  let fieldW = 0;
  let fieldH = 0;
  let voidTexture: VoidTexture | null = null;
  let voidKey = "";
  let voidDirty = true;
  const guardData = new Float32Array(GUARD_SLOTS * 4);

  // Pointer, eased in JS: where it is (client px) and how strongly it counts.
  let pointerClient: { x: number; y: number } | null = null;
  let pointerX = -9999;
  let pointerY = -9999;
  let pointerAmt = 0;

  /** Measure the poster and the copy, rebuild what depends on them. False if nothing is laid out yet. */
  function layout(): boolean {
    if (!poster || !copyEl) return false;
    const wr = wrap.getBoundingClientRect();
    if (wr.width < 1 || wr.height < 1) return false;

    // One box per child of the copy; the headline gets one per line, so the guard hugs the type.
    const guards: Rect[] = [];
    for (const child of Array.from(copyEl.children)) {
      if (!(child instanceof HTMLElement)) continue;
      const box = boxIn(child, poster);
      if (!box || box.x1 <= box.x0 || box.y1 <= box.y0) continue;
      if (child.tagName === "H1") {
        const lines = lineRects(child, poster);
        if (lines.length > 0 && lines.length <= 4) {
          guards.push(...lines);
          continue;
        }
      }
      guards.push(box);
    }
    guards.length = Math.min(guards.length, GUARD_SLOTS);
    if (guards.length === 0) return false;

    const dpr = Math.max(0.75, Math.min(window.devicePixelRatio || 1, DPR_CAP, Math.sqrt(PIXEL_BUDGET / (wr.width * wr.height))));
    const bufferW = Math.max(1, Math.round(wr.width * dpr));
    const bufferH = Math.max(1, Math.round(wr.height * dpr));
    if (canvas.width !== bufferW || canvas.height !== bufferH) {
      canvas.width = bufferW; // clears the canvas, so the caller draws right after
      canvas.height = bufferH;
    }
    cssW = wr.width;
    cssH = wr.height;
    scale = markScale(cssW);

    const burst = placeBurst({ width: cssW, height: cssH, guards, poster: posterQuery.matches });
    fieldInput = { width: cssW, height: cssH, burst, guards, scale };

    const key = `${Math.round(burst.cx)}|${Math.round(burst.cy)}|${Math.round(burst.voidW)}`;
    if (key !== voidKey) {
      voidTexture = renderVoidTexture(burst);
      voidKey = key;
      voidDirty = true;
    }

    const { fw, fh } = fieldDims(cssW, cssH);
    if (fw !== fieldW || fh !== fieldH) {
      fieldW = fw;
      fieldH = fh;
      fieldData = new Uint8Array(fw * fh * 4);
    }
    fieldDirty = true;

    guardData.fill(-1e5);
    guards.forEach((g, i) => {
      const e = growRect(g, GUARD_MARGIN);
      guardData.set([e.x0, e.y0, e.x1, e.y1], i * 4);
    });
    return voidTexture !== null;
  }

  function uploadTextures(time: number, reveal: number) {
    if (!res || !fieldInput) return;
    const { gl: g } = res;
    g.pixelStorei(g.UNPACK_ALIGNMENT, 1);
    if (voidDirty && voidTexture) {
      g.activeTexture(g.TEXTURE1);
      g.bindTexture(g.TEXTURE_2D, res.voidTex);
      g.texImage2D(g.TEXTURE_2D, 0, g.LUMINANCE, voidTexture.width, voidTexture.height, 0, g.LUMINANCE, g.UNSIGNED_BYTE, voidTexture.data);
      voidDirty = false;
    }
    if (fieldDirty) {
      fillDensityField(fieldData, fieldInput, time, reveal);
      g.activeTexture(g.TEXTURE0);
      g.bindTexture(g.TEXTURE_2D, res.fieldTex);
      g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, fieldW, fieldH, 0, g.RGBA, g.UNSIGNED_BYTE, fieldData);
      fieldDirty = false;
      lastFieldAt = time;
    }
  }

  function render(time: number) {
    if (!res || contextLost || !fieldInput || !voidTexture) return;
    const reveal = reduced ? 1 : introProgress(introT, INTRO_SECONDS);
    // The density drifts slowly: refresh it every tenth of a second, and every frame during the intro.
    if (fieldDirty || voidDirty || reveal < 1 || lastFieldAt < 0 || time - lastFieldAt >= FIELD_REFRESH) {
      fieldDirty = true;
      uploadTextures(time, reveal);
    }
    const { gl: g, uniforms: u } = res;
    g.viewport(0, 0, canvas.width, canvas.height);
    g.uniform2f(u.uRes, canvas.width, canvas.height);
    g.uniform2f(u.uSize, cssW, cssH);
    g.uniform1f(u.uScale, scale);
    g.uniform1f(u.uTime, time);
    g.uniform1f(u.uSeed, SEED);
    g.uniform4f(u.uInk, ink[0], ink[1], ink[2], ink[3]);
    g.uniform2f(u.uFieldSize, fieldW * FIELD_CELL, fieldH * FIELD_CELL);
    g.uniform2f(u.uVoidOrigin, voidTexture.origin[0], voidTexture.origin[1]);
    g.uniform2f(u.uVoidSize, voidTexture.size[0], voidTexture.size[1]);
    g.uniform4fv(res.guard, guardData);
    g.uniform2f(u.uPointer, pointerX, pointerY);
    g.uniform1f(u.uPointerAmt, reduced ? 0 : pointerAmt);
    g.drawArrays(g.TRIANGLES, 0, 3);

    if (!ready) {
      ready = true;
      void canvas.offsetHeight; // commit opacity: 0 first so the fade-in runs
      wrap.setAttribute("data-ready", "true");
    }
  }

  function redraw() {
    render(reduced ? STILL_TIME : clock);
  }

  function updatePointer(dt: number) {
    let target = 0;
    if (pointerClient && !reduced) {
      const wr = wrap.getBoundingClientRect();
      const tx = pointerClient.x - wr.left;
      const ty = pointerClient.y - wr.top;
      const r = DITHER_TUNING.pointerRadius;
      if (tx > -r && tx < cssW + r && ty > -r && ty < cssH + r) {
        target = 1;
        if (pointerAmt < 0.02) {
          // Entering: start under the pointer rather than swooping across the page.
          pointerX = tx;
          pointerY = ty;
        } else {
          const k = 1 - Math.exp(-dt * 9);
          pointerX += (tx - pointerX) * k;
          pointerY += (ty - pointerY) * k;
        }
      }
    }
    pointerAmt += (target - pointerAmt) * (1 - Math.exp(-dt * 4));
    if (target === 0 && pointerAmt < 0.005) pointerAmt = 0;
  }

  function tick(now: number) {
    raf = requestAnimationFrame(tick);
    if (lastFrame && now - lastFrame < FRAME_MS - 2) return;
    const dt = lastFrame ? Math.min((now - lastFrame) / 1000, 0.25) : 1 / 30;
    lastFrame = now;
    clock += dt; // advances only while running, so a pause never skips ahead
    introT += dt;
    updatePointer(dt);
    render(clock);
  }

  function sync() {
    const run = !contextLost && visible && !document.hidden && !reduced;
    if (run && !raf) {
      lastFrame = 0;
      raf = requestAnimationFrame(tick);
    } else if (!run && raf) {
      cancelAnimationFrame(raf);
      raf = 0;
    }
  }

  function relayout() {
    if (contextLost) return;
    if (layout()) redraw();
  }

  const resizeObserver = new ResizeObserver(relayout);
  resizeObserver.observe(wrap);
  resizeObserver.observe(copyEl);
  for (const child of Array.from(copyEl.children)) resizeObserver.observe(child);
  window.addEventListener("resize", relayout);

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
    if (reduced) {
      pointerAmt = 0;
      pointerClient = null;
    }
    fieldDirty = true;
    redraw();
    sync();
  };
  reducedQuery.addEventListener("change", onReducedChange);

  // Mouse and pen only; touch has no hover to respond to. Tracked on the
  // window because the canvas itself ignores the pointer.
  const onPointerMove = (event: PointerEvent) => {
    if (event.pointerType === "touch") return;
    pointerClient = { x: event.clientX, y: event.clientY };
  };
  const onPointerGone = () => {
    pointerClient = null;
  };
  window.addEventListener("pointermove", onPointerMove, { passive: true });
  window.addEventListener("blur", onPointerGone);
  document.documentElement.addEventListener("pointerleave", onPointerGone);

  const onContextLost = (event: Event) => {
    event.preventDefault(); // allows webglcontextrestored
    contextLost = true;
    ready = false;
    wrap.removeAttribute("data-ready");
    wrap.setAttribute("data-fallback", "true");
    sync();
  };
  const onContextRestored = () => {
    res = createResources(gl);
    contextLost = false;
    if (!res) return; // would not rebuild: stay on the fallback
    wrap.removeAttribute("data-fallback");
    voidDirty = true;
    fieldDirty = true;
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
    window.removeEventListener("resize", relayout);
    window.removeEventListener("pointermove", onPointerMove);
    window.removeEventListener("blur", onPointerGone);
    document.documentElement.removeEventListener("pointerleave", onPointerGone);
    document.removeEventListener("visibilitychange", onVisibility);
    reducedQuery.removeEventListener("change", onReducedChange);
    canvas.removeEventListener("webglcontextlost", onContextLost);
    canvas.removeEventListener("webglcontextrestored", onContextRestored);
    disposeResources(res);
    res = null;
    loseContext?.loseContext();
    canvas.remove();
    wrap.removeAttribute("data-ready");
    wrap.removeAttribute("data-fallback");
  };
}

export function DitherField({ copySelector = ".marketing-hero__copy" }: { copySelector?: string }) {
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    return startDither(wrap, copySelector);
  }, [copySelector]);

  return <div ref={wrapRef} className="marketing-dither" aria-hidden />;
}
