"use client";

import { useCallback, useEffect, useRef, useState, type Ref } from "react";
import { HYPHER_MARK_PATH, HYPHER_MARK_VIEWBOX } from "../hypherMarkPath";
import { AGENTS, DEMO_DIRECTIONS, DEMO_TREE, heroIllustrationDescription } from "./marketingHeroDemo";
import { startWarpCanvas, type WarpCanvas } from "./warpCanvas";
import { FIELD, HALO, PAINT, type PulseName } from "./warpStars";

// The hero's illustration: "Warp stars", in one light colour on a near-black stage. It is a short story, told once, and
// it ends on the whole Hypher mark: the context travelling from one agent to the other builds the bridge.
//
// The Hypher mark is cut into parts: the left block is the agent you leave (Claude Code, and /hypher-save), the right
// block is the agent you start in (Codex CLI, and $hypher-resume), and the bridge between them is open to the stage. It
// starts as two halves, not connected. Claude Code's block pulses, stars come out from under it, jump to lightspeed and
// race across as a river of warp light, slow to a stop spread over the bridge and lock into a solid bridge; Codex's
// block answers with a pulse; and the mark, exactly the supplied mark, is left still. The mark's outline is the supplied
// mark, exactly, at every moment: its path is written once and the picture is cut from it.
//
// Two layers share one box: the SVG (below), which is what the server sends and holds the blocks and, in a mask, the
// bridge's cut; and a canvas (warpCanvas.ts) over the bridge, built after the page has painted, which paints the stars
// (warpStars.ts is what happens in them). The server's frame, and the one a visitor sees until the story starts, is
// Apart: the blocks, an empty bridge, no glow. With no script, and with reduced motion, it is the end frame instead: the
// whole mark, nothing else (the stylesheet does that, so there is no flash of the other). This component decides whether
// anything moves and nothing else: the one frame loop is in the canvas module, and it runs only when the stage is on
// screen, the tab is visible, the visitor has not paused it and motion is allowed, and the story is not over. Otherwise
// the loop is stopped completely, and the stage costs nothing. The story starts the first time the stage is mostly on
// screen, plays once, and stays on the whole mark; the button replays it.
//
// Each block also pulses once: a soft glow of its own, behind the mark (see Glow). Claude Code, the sender, goes first
// and Codex, the receiver, answers at the end. They are two more small layers in the same box, and the story's clock
// moves their opacity and nothing else, from the same frame loop as the stars.
//
// The picture is decoration, so it is hidden from assistive technology and replaced by one static description.

const [DIRECTION] = DEMO_DIRECTIONS;
const FROM = AGENTS[DIRECTION.from];
const TO = AGENTS[DIRECTION.to];
const DESCRIPTION = heroIllustrationDescription(DIRECTION.from, DIRECTION.to);
const META = `Handoff · ${DEMO_TREE.branch} @ ${DEMO_TREE.commit}`;
/** The story starts when this much of the stage is on screen. */
const ON_SCREEN = 0.4;

/** The button: it pauses and plays the story while it plays, and replays it once it has ended. */
const BUTTON = {
  pause: { text: "Pause", label: "Pause animation" },
  play: { text: "Play", label: "Play animation" },
  replay: { text: "Replay", label: "Replay animation" },
} as const;

/** Which button the stage shows: Replay once the story has ended, otherwise Pause or Play by whether the visitor has paused it. */
export function heroButton(state: { ended: boolean; paused: boolean }) {
  return state.ended ? BUTTON.replay : state.paused ? BUTTON.play : BUTTON.pause;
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
 * mask: white over the whole box, and over it in black the bridge and its fillets (the seal), which is what cuts the
 * mark open. The story fades the seal out as the bridge locks (its opacity, 1 to 0); with the seal gone the mask is white
 * all over, and when the story is over the stylesheet takes the mask off, so the mark is the plain supplied path.
 */
function Mark({ sealRef }: { sealRef: Ref<SVGRectElement> }) {
  return (
    <svg className="ws-svg" viewBox={HYPHER_MARK_VIEWBOX} focusable="false">
      <defs>
        <path id="ws-outline" d={HYPHER_MARK_PATH} />
        <mask id="ws-cut" maskUnits="userSpaceOnUse" {...PAINT}>
          <rect {...PAINT} fill="#fff" />
          <rect ref={sealRef} className="ws-seal" {...FIELD} fill="#000" />
        </mask>
      </defs>
      <use className="ws-body" href="#ws-outline" mask="url(#ws-cut)" />
    </svg>
  );
}

/**
 * One block's glow: its silhouette (the supplied path, cut at the bridge's edge, reused from the mark and not copied)
 * blurred once, in an svg of the mark's own size and viewBox, behind the mark. Its opacity is all that ever changes
 * (the story's clock sets it, warpCanvas.ts), so the blur is painted once. It is a layer of its own, so the halo may
 * reach past the mark's box.
 */
function Glow({ side, glowRef }: { side: PulseName; glowRef: Ref<SVGSVGElement> }) {
  return (
    <svg ref={glowRef} className={`ws-glow ws-glow--${side}`} viewBox={HYPHER_MARK_VIEWBOX} focusable="false" aria-hidden="true">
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
  const [ended, setEnded] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [node, setNode] = useState<HTMLDivElement | null>(null);
  const liveRef = useRef<HTMLDivElement>(null);
  const sealRef = useRef<SVGRectElement>(null);
  const fromRef = useRef<SVGSVGElement>(null);
  const toRef = useRef<SVGSVGElement>(null);
  const wholeRef = useRef<SVGSVGElement>(null);
  const warpRef = useRef<WarpCanvas | null>(null);
  const runningRef = useRef(false);

  // Nothing runs before the stage is mostly on screen, so the story starts there; it pauses where it is when the stage
  // scrolls away or the tab is hidden, and goes on from the same place. Once it is over, nothing runs.
  const running = visible && pageVisible && !paused && !ended && !reducedMotion;
  // The whole mark is shown when the story is over, and where there is no story: no canvas to build.
  const whole = ended || unavailable;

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
      { seal: sealRef.current, glows: { from: fromRef.current, to: toRef.current, whole: wholeRef.current } },
      { onEnd: () => setEnded(true), onUnavailable: () => setUnavailable(true) },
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

  const press = useCallback(() => {
    if (ended) {
      setEnded(false);
      setPaused(false);
      warpRef.current?.replay();
    } else {
      setPaused((value) => !value);
    }
  }, [ended]);

  const button = heroButton({ ended, paused });

  return (
    <div ref={setNode} className="ws" data-running={running ? "true" : "false"} data-ended={whole ? "true" : "false"}>
      <p className="sr-only">{DESCRIPTION}</p>
      <div className="ws-stage" aria-hidden="true">
        <p className="ws-meta">{META}</p>
        <div className="ws-figure">
          <div className="ws-mark">
            <Glow side="from" glowRef={fromRef} />
            <Glow side="to" glowRef={toRef} />
            <Glow side="whole" glowRef={wholeRef} />
            <div ref={liveRef} className="ws-live" />
            <Mark sealRef={sealRef} />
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
