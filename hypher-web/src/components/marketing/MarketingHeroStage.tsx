"use client";

import { useCallback, useEffect, useRef, useState, type Ref } from "react";
import { HYPHER_MARK_PATH, HYPHER_MARK_VIEWBOX } from "../hypherMarkPath";
import { AGENTS, DEMO_DIRECTIONS, DEMO_TREE, heroIllustrationDescription } from "./marketingHeroDemo";
import { startWarpCanvas, type WarpCanvas } from "./warpCanvas";
import { FIELD, GLOW_NAMES, GLOWS, glowRegion, HALO, PAINT, type GlowName } from "./warpStars";

// The hero's illustration: "Warp stars", in one light colour on a near-black stage. It is one crescendo, told on a loop:
// the context travelling from one agent to the other, as light.
//
// The Hypher mark is cut into parts: the left block is the agent you leave (Claude Code, and /hypher-save), the right
// block is the agent you start in (Codex CLI, and $hypher-resume), and the bridge between them is open to the stage at every
// moment. It starts calm, as two blocks, not connected, with a sparse trickle of small stars leaving Claude Code's block.
// Then speed and density climb together, the left block glowing more as it goes, until the bridge is so full of racing
// light that it almost reads as the mark itself, though it is still made of streaks. The stream is cut, its tail rushes on
// into Codex's block, which flares as the last light enters, and everything fades. A short rest, and it begins again. The
// mark's outline is the supplied mark, exactly, at every moment: its path is written once and the picture is cut from it.
//
// Two layers share one box: the SVG (below), which is what the server sends and holds the blocks and, in a mask, the
// bridge's cut; and a canvas (warpCanvas.ts) over the bridge and a margin round it, built after the page has painted, which
// paints the stars and their bloom (warpStars.ts is what happens in them). The server's frame is the calm one: the blocks, an
// empty bridge, no glow. The first frame the canvas draws, and the one a visitor sees until the story starts, is already into the
// build (START_OFFSET), with stars in flight, so the stage never opens on two blocks and nothing between them; the story then goes
// on from there, and every turn after that one is whole. With no script, and with reduced motion, it is the whole mark instead:
// nothing else (the stylesheet does that, so there is no flash of the other). This component decides whether anything moves
// and nothing else: the one frame loop is in the canvas module, and it runs only when the stage is on screen, the tab is
// visible, the visitor has not paused it and motion is allowed. Otherwise the loop is stopped completely,
// and the stage costs nothing. The story starts the first time the stage is mostly on screen, pauses where it is when the
// stage leaves it, and goes on from there; the button pauses and plays it. The button is in the page but not on the stage
// for the eye: it is clipped to nothing until it has keyboard focus, like a skip link (WCAG 2.2.2 asks for a way to pause).
//
// Each block also glows: a tight glow of its own and a wider, softer bloom behind it (see Glow). They are more small layers
// in the same box, and the story's clock moves their opacity and nothing else, from the same frame loop as the stars.
//
// The picture is decoration, so it is hidden from assistive technology and replaced by one static description.

const [DIRECTION] = DEMO_DIRECTIONS;
const FROM = AGENTS[DIRECTION.from];
const TO = AGENTS[DIRECTION.to];
const DESCRIPTION = heroIllustrationDescription(DIRECTION.from, DIRECTION.to);
const META = `Handoff · ${DEMO_TREE.branch} @ ${DEMO_TREE.commit}`;
/** The story starts when this much of the stage is on screen. */
const ON_SCREEN = 0.4;

/** The button: it pauses and plays the story. Visually hidden until it has keyboard focus (see .ws-pause). */
const BUTTON = {
  pause: { text: "Pause", label: "Pause animation" },
  play: { text: "Play", label: "Play animation" },
} as const;

/** Which button the stage shows: Play while the visitor has paused it, otherwise Pause. */
export function heroButton(state: { paused: boolean }) {
  return state.paused ? BUTTON.play : BUTTON.pause;
}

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
 * The Hypher mark, its bridge cut open to the stage. The supplied path is written once (`ws-outline`) and used for the
 * mark and for the glows, so the outline, fillets and all, is the mark's and nothing else's. The mark is drawn through a
 * mask: white over the whole box, and over it in black the bridge and its fillets, which is what cuts the mark open, at
 * every moment of the story. Where there is no story (no script, reduced motion, no canvas) the stylesheet takes the mask
 * off, so the mark is the plain supplied path.
 */
function Mark() {
  return (
    <svg className="ws-svg" viewBox={HYPHER_MARK_VIEWBOX} focusable="false">
      <defs>
        <path id="ws-outline" d={HYPHER_MARK_PATH} />
        <mask id="ws-cut" maskUnits="userSpaceOnUse" {...PAINT}>
          <rect {...PAINT} fill="#fff" />
          <rect {...FIELD} fill="#000" />
        </mask>
      </defs>
      <use className="ws-body" href="#ws-outline" mask="url(#ws-cut)" />
    </svg>
  );
}

/**
 * One glow: a block's silhouette (the supplied path, cut at the bridge's edge, reused from the mark and not copied)
 * blurred once, in an svg of the mark's own size and viewBox, behind the mark. A block has two: a tight glow, and a wider,
 * softer bloom of the same silhouette (the bloom reuses the tight glow's cut). Its opacity is all that ever changes (the
 * story's clock sets it, warpCanvas.ts), so the blur is painted once. It is a layer of its own, so the glow may reach past
 * the mark's box.
 */
function Glow({ name, glowRef }: { name: GlowName; glowRef: Ref<SVGSVGElement> }) {
  const { side, blur } = GLOWS[name];
  const { x, y, width, height } = glowRegion(name);
  return (
    <svg ref={glowRef} className={`ws-glow ws-glow--${name}`} viewBox={HYPHER_MARK_VIEWBOX} focusable="false" aria-hidden="true">
      <defs>
        {name === side ? (
          <clipPath id={`ws-block-${side}`}>
            <rect {...HALO[side]} />
          </clipPath>
        ) : null}
        <filter id={`ws-halo-${name}`} filterUnits="userSpaceOnUse" colorInterpolationFilters="sRGB" x={x} y={y} width={width} height={height}>
          <feGaussianBlur stdDeviation={blur} />
        </filter>
      </defs>
      <g filter={`url(#ws-halo-${name})`}>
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
  const [unavailable, setUnavailable] = useState(false);
  const [node, setNode] = useState<HTMLDivElement | null>(null);
  const liveRef = useRef<HTMLDivElement>(null);
  const glowRefs = useRef<Record<GlowName, SVGSVGElement | null>>({ fromBloom: null, from: null, toBloom: null, to: null });
  const warpRef = useRef<WarpCanvas | null>(null);
  const runningRef = useRef(false);

  // Nothing runs before the stage is mostly on screen, so the story starts there; it pauses where it is when the stage
  // scrolls away or the tab is hidden, and goes on from the same place.
  const running = visible && pageVisible && !paused && !reducedMotion;
  // The whole mark is shown where there is no story: no canvas to build.
  const whole = unavailable;

  useEffect(() => {
    if (!node) return;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[entries.length - 1];
        if (entry) setVisible(entry.intersectionRatio >= ON_SCREEN);
      },
      { threshold: ON_SCREEN },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [node]);

  // The canvas is built where there is motion to show. With reduced motion there is none: the whole mark stays, as it is.
  useEffect(() => {
    const host = liveRef.current;
    if (!host || reducedMotion) return;
    const warp = startWarpCanvas(
      host,
      { glows: { ...glowRefs.current } },
      { onUnavailable: () => setUnavailable(true) },
    );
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

  const press = useCallback(() => setPaused((value) => !value), []);

  const button = heroButton({ paused });

  return (
    <div ref={setNode} className="ws" data-running={running ? "true" : "false"} data-ended={whole ? "true" : "false"}>
      <p className="sr-only">{DESCRIPTION}</p>
      <div className="ws-stage" aria-hidden="true">
        <p className="ws-meta">{META}</p>
        <div className="ws-figure">
          <div className="ws-mark">
            {GLOW_NAMES.map((name) => (
              <Glow key={name} name={name} glowRef={(node) => void (glowRefs.current[name] = node)} />
            ))}
            <div ref={liveRef} className="ws-live" />
            <Mark />
          </div>
          <div className="ws-labels">
            <Label side="from" name={FROM.name} command={FROM.save} />
            <Label side="to" name={TO.name} command={TO.resume} />
          </div>
        </div>
      </div>
      {reducedMotion || unavailable ? null : (
        <button type="button" className="ws-pause" onClick={press} aria-label={button.label}>
          {button.text}
        </button>
      )}
    </div>
  );
}
