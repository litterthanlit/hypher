"use client";

import { useCallback, useEffect, useState, type CSSProperties } from "react";
import { HYPHER_MARK_PATH, HYPHER_MARK_VIEWBOX } from "../hypherMarkPath";
import { AGENTS, DEMO_DIRECTIONS, DEMO_TREE, heroIllustrationDescription } from "./marketingHeroDemo";
import { BRIDGE, CLIP, DASHARRAY, FLOW, FLOW_NAME, GAPS, LANES, LANE_HEIGHT, LINE, PAINT, SKEW_TRANSFORM, durationMs, ribbonCss, round } from "./ribbonGeometry";

// The hero's illustration: "Ribbon", in one light colour on a near-black stage. The Hypher mark is cut into parts:
// the left block is the agent you leave (Claude Code, and /hypher-save), the right block is the agent you start in
// (Codex CLI, and $hypher-resume), and the bridge between them is five parallel lanes. Context flies along every lane
// from left to right, as particles, for ever, all together at one speed; each particle leans forward, so they stack on
// a diagonal. The mark's outline is the supplied mark, exactly.
//
// It is all CSS (globals.css, `.rb`): one stroke-dashoffset keyframe, and static SVG. The numbers (lanes, particles,
// slant, speed) and the keyframes live in ribbonGeometry.ts, which hands the page one <style> (below). This component
// only sets what the CSS reads, and decides whether anything moves: there is no frame loop, no timer and no measuring.
// Off screen, in a background tab, paused or with reduced motion every animation is paused (`data-running="false"`),
// and the stage costs nothing.
//
// With no script, or with reduced motion, nothing moves: every line stands at its offset, a composed frame of the real
// thing. The animation is decoration, so it is hidden from assistive technology and replaced by one static description.

const CSS_KEYFRAMES = ribbonCss();

const [DIRECTION] = DEMO_DIRECTIONS;
const FROM = AGENTS[DIRECTION.from];
const TO = AGENTS[DIRECTION.to];
const DESCRIPTION = heroIllustrationDescription(DIRECTION.from, DIRECTION.to);
const META = `Handoff · ${DEMO_TREE.branch} @ ${DEMO_TREE.commit}`;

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

/** The Hypher mark, its bridge cut into lanes, with a line of particles on each. */
function Mark() {
  return (
    <svg className="rb-mark" viewBox={HYPHER_MARK_VIEWBOX} focusable="false">
      <defs>
        {/* The mark in white; the bridge and the gaps between lanes in black: what is cut out is transparent. */}
        <mask id="rb-cut" maskUnits="userSpaceOnUse" {...PAINT}>
          <path d={HYPHER_MARK_PATH} fill="#fff" />
          <rect {...BRIDGE} fill="#000" />
          {GAPS.map((gap) => (
            <rect key={gap.y} {...gap} fill="#000" />
          ))}
        </mask>
        <clipPath id="rb-bridge">
          <rect {...CLIP} />
        </clipPath>
      </defs>
      <rect className="rb-body" {...PAINT} mask="url(#rb-cut)" />
      {/* The clip is upright; the lines inside it are skewed, so the particles lean and the ends of the bridge do not. */}
      <g clipPath="url(#rb-bridge)">
        <g
          className="rb-flow"
          transform={SKEW_TRANSFORM}
          strokeWidth={round(LANE_HEIGHT)}
          style={{ "--run": FLOW_NAME, "--dur": `${durationMs()}ms` } as CSSProperties}
        >
          {LANES.map((lane) => (
            <line
              key={lane.id}
              className="rb-line"
              x1={LINE.x1}
              x2={LINE.x2}
              y1={lane.y}
              y2={lane.y}
              strokeDasharray={DASHARRAY}
              strokeDashoffset={FLOW.offset}
            />
          ))}
        </g>
      </g>
    </svg>
  );
}

function Label({ side, name, command }: { side: "from" | "to"; name: string; command: string }) {
  return (
    <div className={`rb-label rb-label--${side}`}>
      <span className="rb-label__name">{name}</span>
      <span className="rb-label__cmd">{command}</span>
    </div>
  );
}

export function MarketingHeroStage() {
  const reducedMotion = usePrefersReducedMotion();
  const pageVisible = usePageVisible();
  const [visible, setVisible] = useState(false);
  const [paused, setPaused] = useState(false);
  const [node, setNode] = useState<HTMLDivElement | null>(null);

  const running = visible && pageVisible && !paused && !reducedMotion;

  useEffect(() => {
    if (!node) return;
    const observer = new IntersectionObserver((entries) => {
      setVisible(entries.some((entry) => entry.isIntersecting));
    }, { threshold: 0.2 });
    observer.observe(node);
    return () => observer.disconnect();
  }, [node]);

  const toggle = useCallback(() => setPaused((value) => !value), []);

  return (
    <div ref={setNode} className="rb" data-running={running ? "true" : "false"}>
      <style>{CSS_KEYFRAMES}</style>
      <p className="sr-only">{DESCRIPTION}</p>
      <div className="rb-stage" aria-hidden="true">
        <p className="rb-meta">{META}</p>
        <div className="rb-figure">
          <Mark />
          <div className="rb-labels">
            <Label side="from" name={FROM.name} command={FROM.save} />
            <Label side="to" name={TO.name} command={TO.resume} />
          </div>
        </div>
      </div>
      {reducedMotion ? null : (
        <button type="button" className="rb-pause" onClick={toggle} aria-label={paused ? "Play animation" : "Pause animation"}>
          {paused ? "Play" : "Pause"}
        </button>
      )}
    </div>
  );
}
