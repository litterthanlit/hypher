"use client";

import { useEffect, useRef } from "react";
import {
  buildDitherFragmentShader,
  DITHER_TUNING,
  DITHER_UNIFORMS,
  DITHER_VERTEX_SHADER,
} from "./ditherFieldShader";
import {
  bandFor,
  computeVoidGeometry,
  fieldHeight,
  parseCssColor,
  type Box,
} from "./ditherGeometry";

// Hero background: a 1-bit, WebGL "dither" field with a void carved around the
// hero copy (the gap between two agents, bridged). Raw WebGL1, no dependencies.
// The server renders only an empty wrapper; the canvas is created in the
// effect, so there is nothing heavy to hydrate and a fresh GL context on every
// mount (React strict mode mounts twice, and a lost context cannot be reused).

const DPR_CAP = 2;
const FRAME_MS = 1000 / 30; // the drift is slow; 30 fps is plenty and halves GPU work
const INK_ALPHA = 0.9;
const STILL_TIME = 13.7; // seconds into the loop used for the still frame (and the first animated one)
const SEED = 3;

type UniformName = (typeof DITHER_UNIFORMS)[number];

interface GlResources {
  gl: WebGLRenderingContext;
  program: WebGLProgram;
  buffer: WebGLBuffer;
  uniforms: Record<UniformName, WebGLUniformLocation | null>;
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
  if (!buffer) {
    gl.deleteProgram(program);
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

  gl.disable(gl.BLEND);
  gl.disable(gl.DEPTH_TEST);
  gl.clearColor(0, 0, 0, 0);
  return { gl, program, buffer, uniforms };
}

function disposeResources(res: GlResources | null) {
  if (!res) return;
  const { gl } = res;
  if (gl.isContextLost()) return;
  gl.deleteBuffer(res.buffer);
  gl.deleteProgram(res.program);
}

function startDither(wrap: HTMLElement, copySelector: string): () => void {
  const section = wrap.parentElement;
  const copyEl = section?.querySelector<HTMLElement>(copySelector) ?? null;
  if (!section || !copyEl) return () => {};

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
    // No WebGL, or it would not build: leave the page paper alone.
    if (gl) gl.getExtension("WEBGL_lose_context")?.loseContext();
    return () => {};
  }
  wrap.appendChild(canvas);
  const loseContext = gl.getExtension("WEBGL_lose_context");

  const ink = parseCssColor(getComputedStyle(wrap).getPropertyValue("--m-ink"), INK_ALPHA);
  const reducedQuery = window.matchMedia("(prefers-reduced-motion: reduce)");

  let reduced = reducedQuery.matches;
  let contextLost = false;
  let visible = true; // until the observer says otherwise
  let raf = 0;
  let lastFrame = 0;
  let clock = STILL_TIME;
  let ready = false;

  let cssW = 0;
  let cssH = 0;
  let geometry = computeVoidGeometry({ x: 0, y: 0, width: 1, height: 1 }, { width: 1, height: 1 });
  let band = bandFor({ x: 0, y: 0, width: 1, height: 1 });

  // Pointer, eased in JS: where it is (client px) and how strongly it counts.
  let pointerClient: { x: number; y: number } | null = null;
  let pointerX = -9999;
  let pointerY = -9999;
  let pointerAmt = 0;

  /** Measure the copy, size the wrapper and canvas. Returns false if nothing is laid out yet. */
  function layout(): boolean {
    if (!section || !copyEl) return false;
    const sr = section.getBoundingClientRect();
    const cr = copyEl.getBoundingClientRect();
    if (sr.width < 1 || cr.width < 1 || cr.height < 1) return false;

    const copy: Box = { x: cr.left - sr.left, y: cr.top - sr.top, width: cr.width, height: cr.height };
    const height = fieldHeight(copy);
    wrap.style.height = `${height}px`;

    const dpr = Math.min(window.devicePixelRatio || 1, DPR_CAP);
    const bufferW = Math.max(1, Math.round(sr.width * dpr));
    const bufferH = Math.max(1, Math.round(height * dpr));
    if (canvas.width !== bufferW || canvas.height !== bufferH) {
      canvas.width = bufferW; // clears the canvas, so the caller draws right after
      canvas.height = bufferH;
    }
    cssW = sr.width;
    cssH = height;
    geometry = computeVoidGeometry(copy, { width: cssW, height: cssH });
    band = bandFor(copy);
    return true;
  }

  function render(time: number) {
    if (!res || contextLost) return;
    const { gl: g, uniforms: u } = res;
    g.viewport(0, 0, canvas.width, canvas.height);
    g.uniform2f(u.uRes, canvas.width, canvas.height);
    g.uniform2f(u.uSize, cssW, cssH);
    g.uniform1f(u.uTime, time);
    g.uniform1f(u.uSeed, SEED);
    g.uniform4f(u.uInk, ink[0], ink[1], ink[2], ink[3]);
    g.uniform2f(u.uPointer, pointerX, pointerY);
    g.uniform1f(u.uPointerAmt, reduced ? 0 : pointerAmt);
    g.uniform2f(u.uBand, band.y, band.sigma);
    g.uniform2f(u.uVoidC, geometry.center[0], geometry.center[1]);
    g.uniform2f(u.uLobeHalf, geometry.lobeHalf[0], geometry.lobeHalf[1]);
    g.uniform1f(u.uLobeX, geometry.lobeX);
    g.uniform2f(u.uNeckHalf, geometry.neckHalf[0], geometry.neckHalf[1]);
    g.uniform1f(u.uRadius, geometry.radius);
    g.uniform2f(u.uGuardHalf, geometry.guardHalf[0], geometry.guardHalf[1]);
    g.uniform1f(u.uGuardR, geometry.guardRadius);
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
  resizeObserver.observe(section);
  resizeObserver.observe(copyEl);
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
    sync();
  };
  const onContextRestored = () => {
    res = createResources(gl);
    contextLost = false;
    if (!res) return; // would not rebuild: stay empty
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
    wrap.style.removeProperty("height");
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
