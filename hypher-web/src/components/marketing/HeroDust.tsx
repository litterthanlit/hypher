"use client";

import { useEffect, useRef, useState } from "react";
import { FRAGMENT, grains, sceneAt, STEPS, STILL, STRIDE, VERTEX } from "./dustStory";

/** The page's black, --lx-bg. */
const BLACK = 5 / 255;

function program(gl: WebGLRenderingContext): WebGLProgram | null {
  const made = gl.createProgram();
  if (!made) return null;
  for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(made, shader);
  }
  gl.linkProgram(made);
  return gl.getProgramParameter(made, gl.LINK_STATUS) ? made : null;
}

/** Everything the card needs of WebGL: a function that draws one moment, or null if this browser cannot. */
function painter(canvas: HTMLCanvasElement, box: HTMLElement) {
  const gl = canvas.getContext("webgl", { alpha: false, antialias: false, depth: false, powerPreference: "low-power" });
  const made = gl && program(gl);
  if (!gl || !made) return null;
  const wide = canvas.clientWidth >= 768;
  const count = wide ? 52000 : 24000;
  gl.useProgram(made);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, grains(count), gl.STATIC_DRAW);
  let offset = 0;
  for (const [name, size] of [["aHome", 4], ["aGo", 3], ["aOwn", 3]] as const) {
    const where = gl.getAttribLocation(made, name);
    gl.enableVertexAttribArray(where);
    gl.vertexAttribPointer(where, size, gl.FLOAT, false, STRIDE * 4, offset * 4);
    offset += size;
  }
  const at = (name: string) => gl.getUniformLocation(made, name);
  const [uBox, uSize, uScene, uTime] = ["uBox", "uSize", "uScene", "uTime"].map(at);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE);
  gl.clearColor(BLACK, BLACK, BLACK, 1);

  const fit = () => {
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const [outer, inner] = [canvas.getBoundingClientRect(), box.getBoundingClientRect()];
    canvas.width = Math.round(outer.width * ratio);
    canvas.height = Math.round(outer.height * ratio);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform2f(uSize, canvas.width, canvas.height);
    gl.uniform4f(uBox, (inner.left - outer.left) * ratio, (inner.top - outer.top) * ratio, (inner.width / 446) * ratio, ratio);
  };
  const draw = (t: number) => {
    const scene = sceneAt(t);
    gl.uniform4f(uScene, scene.first, scene.bridge, scene.second, scene.turn);
    gl.uniform1f(uTime, t);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.POINTS, 0, count);
    return scene;
  };
  return { fit, draw };
}

/**
 * The dust, behind the copy, and the button that stops it (WCAG 2.2.2). It sets `data-canvas` on the card: "on" while it draws, "off" if it
 * cannot, and the stylesheet shows the plain mark instead. A `hero:seek` event on the canvas draws one moment and holds it, for photographs.
 */
export function HeroDust() {
  const ref = useRef<HTMLCanvasElement>(null);
  const pausedRef = useRef(false);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    const canvas = ref.current;
    const card = canvas?.closest<HTMLElement>(".marketing-hero__card");
    const box = card?.querySelector<HTMLElement>(".hero-mark__box");
    if (!canvas || !card || !box) return;
    const labels = STEPS.map((step) => card.querySelector<HTMLElement>(`[data-step="${step}"]`));
    const still = window.matchMedia("(prefers-reduced-motion: reduce)");
    let paint = painter(canvas, box);
    let time = 0;
    let last = 0;
    let frame = 0;
    let held = false;
    let seen = true;

    const show = () => {
      if (!paint) return;
      const scene = paint.draw(still.matches && !held ? STILL : time);
      STEPS.forEach((step, i) => {
        if (still.matches && !held) labels[i]?.style.removeProperty("--lit");
        else labels[i]?.style.setProperty("--lit", scene.steps[step].toFixed(3));
      });
    };
    const tick = (now: number) => {
      // A slow frame, or a tab that was away, does not skip the story.
      if (!pausedRef.current) time += Math.min(0.05, last ? (now - last) / 1000 : 0);
      last = now;
      show();
      frame = requestAnimationFrame(tick);
    };
    const run = () => {
      cancelAnimationFrame(frame);
      last = 0;
      card.dataset.canvas = paint ? "on" : "off";
      if (!paint) return;
      show();
      if (!still.matches && !held && seen && !document.hidden) frame = requestAnimationFrame(tick);
    };
    const refit = () => {
      paint?.fit();
      show();
    };
    const seek = (event: Event) => {
      held = true;
      time = (event as CustomEvent<number>).detail;
      run();
    };
    const lost = (event: Event) => {
      event.preventDefault();
      paint = null;
      run();
    };
    const restored = () => {
      paint = painter(canvas, box);
      paint?.fit();
      run();
    };
    const size = new ResizeObserver(refit);
    size.observe(canvas);
    size.observe(box);
    const sight = new IntersectionObserver(([entry]) => {
      seen = entry.isIntersecting;
      run();
    });
    sight.observe(canvas);
    paint?.fit();
    run();
    canvas.addEventListener("hero:seek", seek);
    canvas.addEventListener("webglcontextlost", lost);
    canvas.addEventListener("webglcontextrestored", restored);
    document.addEventListener("visibilitychange", run);
    still.addEventListener("change", run);
    return () => {
      cancelAnimationFrame(frame);
      size.disconnect();
      sight.disconnect();
      canvas.removeEventListener("hero:seek", seek);
      canvas.removeEventListener("webglcontextlost", lost);
      canvas.removeEventListener("webglcontextrestored", restored);
      document.removeEventListener("visibilitychange", run);
      still.removeEventListener("change", run);
    };
  }, []);

  return (
    <>
      <canvas ref={ref} className="hero-dust" aria-hidden="true" />
      <button
        type="button"
        className="hero-pause"
        onClick={() => {
          pausedRef.current = !paused;
          setPaused(!paused);
        }}
        aria-label={paused ? "Play animation" : "Pause animation"}
      >
        <svg viewBox="0 0 16 16" width="14" height="14" fill="currentColor" aria-hidden="true" focusable="false">
          <path d={paused ? "M4.5 2.8v10.4L13 8z" : "M4 3h3v10H4zM9 3h3v10H9z"} />
        </svg>
      </button>
    </>
  );
}
