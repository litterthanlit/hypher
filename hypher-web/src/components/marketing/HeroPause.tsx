"use client";

import { useState } from "react";

/** Stops the work between the hero's blocks (WCAG 2.2.2). The stylesheet reads its state, and hides it where nothing moves. */
export function HeroPause() {
  const [paused, setPaused] = useState(false);
  return (
    <button
      type="button"
      className="hero-pause"
      data-paused={paused}
      onClick={() => setPaused(!paused)}
      aria-label={paused ? "Play animation" : "Pause animation"}
    >
      <svg viewBox="0 0 16 16" width="14" height="14" fill="currentColor" aria-hidden="true" focusable="false">
        <path d={paused ? "M4.5 2.8v10.4L13 8z" : "M4 3h3v10H4zM9 3h3v10H9z"} />
      </svg>
    </button>
  );
}
