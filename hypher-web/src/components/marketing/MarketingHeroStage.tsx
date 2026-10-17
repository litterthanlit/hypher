"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AGENTS, DEMO_BEATS, DEMO_CARRIED, DEMO_DIRECTIONS, DEMO_TREE, heroIllustrationDescription } from "./marketingHeroDemo";
import { startWarpCanvas, type WarpCanvas } from "./warpCanvas";
import { WarpStill } from "./WarpStill";

// The hero's illustration: "Warp". The Hypher mark is cut into parts: the left block is the agent you leave (Claude
// Code, and /hypher-save), the right block is the agent you start in (Codex CLI, and $hypher-resume), and the bridge
// between them is a channel of warp light. Context leaves one field, jumps through the channel as a streak and lands in
// the other as a speck of ink; once in a while the streak is ember, the decision that changed. The mark's outline is
// the supplied mark, exactly.
//
// Two layers share one box: the still frame (WarpStill.tsx), plain SVG, which is what the server sends, what a visitor
// with no script sees and what reduced motion sees, and a canvas (warpCanvas.ts) that is built after the page has
// painted, fades in over it and runs the picture (warpField.ts is what happens in it). This component decides whether
// anything moves and nothing else: the one frame loop is in the canvas module, and it runs only when the stage is on
// screen, the tab is visible, the visitor has not paused it and motion is allowed. Otherwise the loop is stopped
// completely, and the stage costs nothing.
//
// The picture is decoration, so it is hidden from assistive technology and replaced by one static description.

const [DIRECTION] = DEMO_DIRECTIONS;
const FROM = AGENTS[DIRECTION.from];
const TO = AGENTS[DIRECTION.to];
const DESCRIPTION = heroIllustrationDescription(DIRECTION.from, DIRECTION.to);
const META = `Handoff · ${DEMO_TREE.branch} @ ${DEMO_TREE.commit}`;
const NOTE = DEMO_BEATS[1];
const KINDS = DEMO_CARRIED.map((item) => item.kind).join(" · ");

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setReduced(media.matches);
    sync();
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, []);
  return reduced;
}

/** False while the tab is in the background: nothing should run there. */
function usePageVisible(): boolean {
  const [visible, setVisible] = useState(true);
  useEffect(() => {
    const sync = () => setVisible(document.visibilityState !== "hidden");
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => document.removeEventListener("visibilitychange", sync);
  }, []);
  return visible;
}

function Label({ side, name, command }: { side: "from" | "to"; name: string; command: string }) {
  return (
    <div className={`wp-label wp-label--${side}`}>
      <span className="wp-label__name">{name}</span>
      <span className="wp-label__cmd">{command}</span>
    </div>
  );
}

export function MarketingHeroStage() {
  const reducedMotion = usePrefersReducedMotion();
  const pageVisible = usePageVisible();
  const [visible, setVisible] = useState(false);
  const [paused, setPaused] = useState(false);
  const [node, setNode] = useState<HTMLDivElement | null>(null);
  const liveRef = useRef<HTMLDivElement>(null);
  const warpRef = useRef<WarpCanvas | null>(null);
  const runningRef = useRef(false);

  const running = visible && pageVisible && !paused && !reducedMotion;

  useEffect(() => {
    if (!node) return;
    const observer = new IntersectionObserver((entries) => {
      setVisible(entries.some((entry) => entry.isIntersecting));
    }, { threshold: 0.2 });
    observer.observe(node);
    return () => observer.disconnect();
  }, [node]);

  // The canvas is built where there is motion to show. With reduced motion there is none: the still stays, as it is.
  useEffect(() => {
    const host = liveRef.current;
    if (!host || reducedMotion) return;
    const warp = startWarpCanvas(host);
    warpRef.current = warp;
    warp.setRunning(runningRef.current);
    return () => {
      warp.dispose();
      warpRef.current = null;
    };
  }, [reducedMotion]);

  useEffect(() => {
    runningRef.current = running;
    warpRef.current?.setRunning(running);
  }, [running]);

  const toggle = useCallback(() => setPaused((value) => !value), []);

  return (
    <div ref={setNode} className="wp" data-running={running ? "true" : "false"}>
      <p className="sr-only">{DESCRIPTION}</p>
      <div className="wp-stage" aria-hidden="true">
        <p className="wp-meta">{META}</p>
        <div className="wp-figure">
          <div className="wp-mark">
            <div ref={liveRef} className="wp-live" />
            <WarpStill />
          </div>
          <div className="wp-labels">
            <Label side="from" name={FROM.name} command={FROM.save} />
            <div className="wp-label wp-label--note">
              <span className="wp-label__name">{NOTE}</span>
              <span className="wp-label__kinds">{KINDS}</span>
            </div>
            <Label side="to" name={TO.name} command={TO.resume} />
          </div>
        </div>
      </div>
      {reducedMotion ? null : (
        <button type="button" className="wp-pause" onClick={toggle} aria-label={paused ? "Play animation" : "Pause animation"}>
          {paused ? "Play" : "Pause"}
        </button>
      )}
    </div>
  );
}
