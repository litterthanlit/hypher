"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { HYPHER_MARK_PATH, HYPHER_MARK_VIEWBOX } from "../hypherMarkPath";
import { AGENTS, DEMO_DIRECTIONS, DEMO_TREE, heroIllustrationDescription } from "./marketingHeroDemo";
import { startWarpCanvas, type WarpCanvas } from "./warpCanvas";
import { FIELD, HALO, PAINT, stillGroups, stillStars, TAIL_STOPS } from "./warpStars";

// The hero's illustration: "Warp stars", in one light colour on a near-black stage. The Hypher mark is cut into parts:
// the left block is the agent you leave (Claude Code, and /hypher-save), the right block is the agent you start in
// (Codex CLI, and $hypher-resume), and the bridge between them is a starfield at warp speed. Hundreds of tiny stars
// race from left to right, out from under the left block and into the right one; where they are thick the bridge
// reads as part of the mark. The mark's outline is the supplied mark, exactly.
//
// Two layers share one box: the SVG (below), which is what the server sends, what a visitor with no script sees and
// what reduced motion sees: the blocks and a still frame of the stars, a fixed
// moment of the same field; and a canvas (warpCanvas.ts) over the bridge, built after the page has painted, which
// fades in over the still's stars and runs the picture (warpStars.ts is what happens in it). This component decides
// whether anything moves and nothing else: the one frame loop is in the canvas module, and it runs only when the
// stage is on screen, the tab is visible, the visitor has not paused it and motion is allowed. Otherwise the loop is
// stopped completely, and the stage costs nothing.
//
// Each block also pulses: a soft glow of its own, behind the mark, that swells and fades (see Glow). Claude Code, the
// sender, goes first and Codex, the receiver, answers a star's crossing later. It is two more small layers in the same
// box and not a line of script: the stylesheet moves their opacity, and stops it with the stars (data-running).
//
// The picture is decoration, so it is hidden from assistive technology and replaced by one static description.

const [DIRECTION] = DEMO_DIRECTIONS;
const FROM = AGENTS[DIRECTION.from];
const TO = AGENTS[DIRECTION.to];
const DESCRIPTION = heroIllustrationDescription(DIRECTION.from, DIRECTION.to);
const META = `Handoff · ${DEMO_TREE.branch} @ ${DEMO_TREE.commit}`;
const STILL = stillStars();
const STILL_GROUPS = stillGroups(STILL);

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

/**
 * The Hypher mark, its bridge cut open to the stage, with a still frame of the stars in it. The
 * supplied path is written once (`ws-outline`) and used twice: the mask that cuts the blocks, and the clip that
 * cuts the stars to the bridge, so the outline, fillets and all, is the mark's and nothing else's.
 */
function Mark() {
  return (
    <svg className="ws-svg" viewBox={HYPHER_MARK_VIEWBOX} focusable="false">
      <defs>
        <path id="ws-outline" d={HYPHER_MARK_PATH} />
        {/* The mark in white; the bridge and its fillets in black: what is cut out is transparent. */}
        <mask id="ws-cut" maskUnits="userSpaceOnUse" {...PAINT}>
          <use href="#ws-outline" fill="#fff" />
          <rect {...FIELD} fill="#000" />
        </mask>
        <clipPath id="ws-bridge">
          <use href="#ws-outline" />
        </clipPath>
        <clipPath id="ws-box">
          <rect {...FIELD} />
        </clipPath>
        {/* A streak: nothing at its tail, full ink at its head. Each star's own box is the gradient's. */}
        <linearGradient id="ws-tail" className="ws-tail">
          {TAIL_STOPS.map(([offset, opacity]) => (
            <stop key={offset} offset={offset} stopOpacity={opacity} />
          ))}
        </linearGradient>
      </defs>
      <rect className="ws-body" {...PAINT} mask="url(#ws-cut)" />
      <g clipPath="url(#ws-bridge)">
        <g className="ws-stars" clipPath="url(#ws-box)" fill="url(#ws-tail)">
          {STILL_GROUPS.map((group) => (
            <g key={`${group.glow}${group.opacity}`} fillOpacity={group.opacity}>
              {group.paths.map((d, index) => (
                <path key={index} d={d} />
              ))}
            </g>
          ))}
        </g>
      </g>
    </svg>
  );
}

/**
 * One block's glow: its silhouette (the supplied path, cut at the bridge's edge, reused from the mark and not copied)
 * blurred once, in an svg of the mark's own size and viewBox, behind the mark. Its opacity is all that ever changes
 * (globals.css, `.ws-glow`), so the blur is painted once and the pulse is the compositor's. It is a layer of its own, so
 * the halo may reach past the mark's box.
 */
function Glow({ side }: { side: "from" | "to" }) {
  return (
    <svg className={`ws-glow ws-glow--${side}`} viewBox={HYPHER_MARK_VIEWBOX} focusable="false" aria-hidden="true">
      <defs>
        <clipPath id={`ws-block-${side}`}>
          <rect {...HALO[side]} />
        </clipPath>
        <filter id={`ws-halo-${side}`} filterUnits="userSpaceOnUse" colorInterpolationFilters="sRGB" {...HALO.region}>
          <feGaussianBlur stdDeviation={HALO.blur} />
        </filter>
      </defs>
      <g filter={`url(#ws-halo-${side})`}>
        <use href="#ws-outline" clipPath={`url(#ws-block-${side})`} />
      </g>
    </svg>
  );
}

function Label({ side, name, command }: { side: "from" | "to"; name: string; command: string }) {
  return (
    <div className={`ws-label ws-label--${side}`}>
      <span className="ws-label__name">{name}</span>
      <span className="ws-label__cmd">{command}</span>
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
    <div ref={setNode} className="ws" data-running={running ? "true" : "false"}>
      <p className="sr-only">{DESCRIPTION}</p>
      <div className="ws-stage" aria-hidden="true">
        <p className="ws-meta">{META}</p>
        <div className="ws-figure">
          <div className="ws-mark">
            <Glow side="from" />
            <Glow side="to" />
            <div ref={liveRef} className="ws-live" />
            <Mark />
          </div>
          <div className="ws-labels">
            <Label side="from" name={FROM.name} command={FROM.save} />
            <Label side="to" name={TO.name} command={TO.resume} />
          </div>
        </div>
      </div>
      {reducedMotion ? null : (
        <button type="button" className="ws-pause" onClick={toggle} aria-label={paused ? "Play animation" : "Pause animation"}>
          {paused ? "Play" : "Pause"}
        </button>
      )}
    </div>
  );
}
