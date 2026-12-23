"use client";

import { useEffect, useRef, useState } from "react";
import { FRAGMENT, PACE, sceneAt, STEPS, STILL, TURN, VERTEX } from "./screenStory";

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

/** Everything the hero needs of WebGL, or null if this browser cannot. */
function painter(canvas: HTMLCanvasElement, box: HTMLElement) {
  const gl = canvas.getContext("webgl", { alpha: false, antialias: false, depth: false, powerPreference: "low-power" });
  const made = gl && program(gl);
  if (!gl || !made) return null;
  gl.useProgram(made);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const corner = gl.getAttribLocation(made, "a");
  gl.enableVertexAttribArray(corner);
  gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);
  const [uBox, uSize, uT] = ["uBox", "uSize", "uT"].map((name) => gl.getUniformLocation(made, name));
  return {
    fit() {
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      const [outer, inner] = [canvas.getBoundingClientRect(), box.getBoundingClientRect()];
      canvas.width = Math.round(outer.width * ratio);
      canvas.height = Math.round(outer.height * ratio);
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.uniform2f(uSize, canvas.width, canvas.height);
      gl.uniform3f(uBox, (inner.left - outer.left) * ratio, (inner.top - outer.top) * ratio, (inner.width / 446) * ratio);
    },
    draw(t: number) {
      gl.uniform1f(uT, t);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
  };
}

/**
 * Runs the picture in HeroFigure.tsx, and is the button that stops it (WCAG 2.2.2). It sets `data-canvas` on the card: "on" while it draws,
 * "off" if it cannot, and the stylesheet shows the plain mark instead. A `hero:seek` event on the canvas draws one moment and holds it, for
 * photographs.
 */
export function HeroScreen() {
  const ref = useRef<HTMLButtonElement>(null);
  const pausedRef = useRef(false);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    const card = ref.current?.closest<HTMLElement>(".marketing-hero__card");
    const canvas = card?.querySelector<HTMLCanvasElement>(".hero-screen");
    const box = canvas?.parentElement;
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
      const quiet = still.matches && !held;
      const t = quiet ? STILL : time;
      const scene = sceneAt(t);
      paint?.draw(t);
      if (paint) box.style.setProperty("--whole", scene.whole.toFixed(3));
      else box.style.removeProperty("--whole");
      STEPS.forEach((step, i) => {
        if (quiet || !paint) labels[i]?.style.removeProperty("--lit");
        else labels[i]?.style.setProperty("--lit", scene.steps[step].toFixed(3));
      });
    };
    const tick = (now: number) => {
      // A slow frame, or a tab that was away, does not skip the story.
      if (!pausedRef.current) {
        time = (time + Math.min(0.05, last ? (now - last) / 1000 : 0) * PACE) % TURN;
        show();
      }
      last = now;
      frame = requestAnimationFrame(tick);
    };
    const run = () => {
      cancelAnimationFrame(frame);
      last = 0;
      card.dataset.canvas = paint ? "on" : "off";
      show();
      if (paint && !still.matches && !held && seen && !document.hidden) frame = requestAnimationFrame(tick);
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
    <button
      ref={ref}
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
  );
}
