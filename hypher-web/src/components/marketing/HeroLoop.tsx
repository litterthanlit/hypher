"use client";

import { useEffect, useRef, useState } from "react";
import { light } from "./loopLight";
import { PACE, sceneAt, STEPS, TURN } from "./loopStory";

/** How much of the outline the bright tip of the line covers. */
const TIP = 0.05;

/**
 * Draws the line in HeroFigure.tsx, and is the button that stops it (WCAG 2.2.2). With reduced motion it leaves the picture as the stylesheet
 * has it: the finished mark. A `hero:seek` event on the picture draws one moment and holds it, for photographs.
 */
export function HeroLoop() {
  const ref = useRef<HTMLButtonElement>(null);
  const pausedRef = useRef(false);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    const card = ref.current?.closest<HTMLElement>(".marketing-hero__card");
    const box = card?.querySelector<HTMLElement>(".hero-mark__box");
    const line = box?.querySelector<SVGPathElement>(".hero-mark__line");
    const tip = box?.querySelector<SVGPathElement>(".hero-mark__tip");
    const whole = box?.querySelector<SVGPathElement>(".hero-mark__whole");
    const canvas = box?.querySelector<HTMLCanvasElement>(".hero-mark__light");
    if (!card || !box || !line || !tip || !whole || !canvas) return;
    const glow = light(canvas);
    const length = line.getTotalLength();
    const labels = STEPS.map((step) => card.querySelector<HTMLElement>(`[data-step="${step}"]`));
    const still = window.matchMedia("(prefers-reduced-motion: reduce)");
    let time = 0;
    let last = 0;
    let frame = 0;
    let held = false;
    let seen = true;

    const show = () => {
      if (still.matches && !held) {
        for (const part of [line, tip, whole, ...labels]) part?.removeAttribute("style");
        glow?.clear();
        return;
      }
      const scene = sceneAt(time);
      const lit = Math.min(scene.drawn, TIP);
      line.style.strokeDasharray = `${scene.drawn} 2`;
      line.style.opacity = `${scene.line}`;
      tip.style.strokeDasharray = `${lit} 2`;
      tip.style.strokeDashoffset = `${lit - scene.drawn}`;
      tip.style.opacity = `${scene.tip}`;
      const at = line.getPointAtLength(scene.drawn * length);
      glow?.draw(scene, at.x, at.y);
      whole.style.opacity = `${scene.whole}`;
      STEPS.forEach((step, i) => {
        if (labels[i]) labels[i].style.opacity = `${scene.steps[step]}`;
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
      show();
      if (!still.matches && !held && seen && !document.hidden) frame = requestAnimationFrame(tick);
    };
    const seek = (event: Event) => {
      held = true;
      time = (event as CustomEvent<number>).detail;
      run();
    };
    const sight = new IntersectionObserver(([entry]) => {
      seen = entry.isIntersecting;
      run();
    });
    sight.observe(box);
    const size = new ResizeObserver(() => {
      glow?.fit();
      show();
    });
    size.observe(canvas);
    glow?.fit();
    run();
    box.addEventListener("hero:seek", seek);
    document.addEventListener("visibilitychange", run);
    still.addEventListener("change", run);
    return () => {
      cancelAnimationFrame(frame);
      sight.disconnect();
      size.disconnect();
      box.removeEventListener("hero:seek", seek);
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
        // Stops the light behind the mark too (LongExposureField.tsx).
        ref.current?.closest<HTMLElement>(".marketing-hero__card")?.setAttribute("data-paused", String(!paused));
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
