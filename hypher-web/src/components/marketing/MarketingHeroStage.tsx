"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { createDemoCanvas, type DemoCanvas } from "./ditherDemoCanvas";
import { DISSOLVE_VARS } from "./ditherMask";
import { createFrame, frameFor, staticFrame } from "./ditherTimeline";
import {
  AGENTS,
  DEMO_CARRIED,
  DEMO_DIRECTIONS,
  DEMO_TREE,
  HANDOFF_PHASE_MS,
  HANDOFF_PHASES,
  handoffCaption,
  type HandoffPhase,
} from "./marketingHeroDemo";
import { HYPHER_MARK_PATH, HYPHER_MARK_VIEWBOX } from "../hypherMarkPath";

export type DemoPhase = HandoffPhase;

/** The canvas redraws at most this often. */
const FRAME_MS = 1000 / 30;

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

const AGENT_STATE: Record<HandoffPhase, { from: string; to: string }> = {
  working: { from: "working", to: "idle" },
  saving: { from: "saving", to: "idle" },
  holding: { from: "stopped", to: "idle" },
  resuming: { from: "stopped", to: "resuming" },
  done: { from: "stopped", to: "continuing" },
};

// The steps of the chips' dissolve (a 1-bit mask each), set once on the stage for the CSS keyframes.
const STAGE_VARS = DISSOLVE_VARS as CSSProperties;

type CanvasState = "pending" | "ready" | "failed";

interface Clock {
  phase: HandoffPhase;
  directionIndex: number;
  /** Ms into the phase, counted only while the demo runs. */
  elapsed: number;
  /** Seconds the demo has run, for the slow drift. */
  time: number;
  /** Phases finished so far: the first working phase has no mark yet to dissolve back into the sphere. */
  loops: number;
}

// One note carries between two agents. It loops, alternating direction, and stops when off screen
// or when asked to. A canvas draws the 1-bit ink: a dithered sphere in the middle that resolves into
// the Hypher mark while the note is held, with marks streaming in from one agent and out to the
// other. The DOM chips are the readable text; the canvas is decoration.
//
// The one loop (requestAnimationFrame) runs only while the stage is on screen, not paused and
// motion is allowed, at 30 frames a second at most. It also advances the phases, so the picture and
// the caption never drift apart. Off screen or paused, nothing is scheduled at all.
export function MarketingHeroStage() {
  const reducedMotion = usePrefersReducedMotion();
  const [directionIndex, setDirectionIndex] = useState(0);
  const [phase, setPhase] = useState<HandoffPhase>("working");
  const [paused, setPaused] = useState(false);
  const [visible, setVisible] = useState(false);
  const [canvasState, setCanvasState] = useState<CanvasState>("pending");
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const demoRef = useRef<DemoCanvas | null>(null);
  const frameRef = useRef(createFrame());
  const clockRef = useRef<Clock>({ phase: "working", directionIndex: 0, elapsed: 0, time: 0, loops: 0 });

  const direction = DEMO_DIRECTIONS[directionIndex];
  const source = AGENTS[direction.from];
  const destination = AGENTS[direction.to];
  const rtl = directionIndex === 1;
  const running = visible && !paused && !reducedMotion;
  const shownPhase: HandoffPhase = reducedMotion ? "done" : phase;

  // Paint whatever the clock says, once. The loop calls it every frame; layout and resize call it to refresh.
  const paint = useCallback(() => {
    const demo = demoRef.current;
    if (!demo) return;
    const clock = clockRef.current;
    const frame = frameRef.current;
    if (reducedMotion) staticFrame(frame, false);
    else frameFor(frame, clock.phase, clock.elapsed, { firstLoop: clock.loops === 0, flip: clock.directionIndex === 1, time: clock.time });
    demo.draw(frame);
  }, [reducedMotion]);

  useEffect(() => {
    const node = stageRef.current;
    if (!node) return;
    const observer = new IntersectionObserver(
      (entries) => setVisible(entries.some((entry) => entry.isIntersecting)),
      { threshold: 0.25 },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  // The canvas: built once, rebuilt when the stage changes size, drawn once now (a still frame when idle).
  useEffect(() => {
    const stage = stageRef.current;
    const canvas = canvasRef.current;
    if (!stage || !canvas) return;
    const demo = createDemoCanvas(stage, canvas);
    if (!demo) {
      setCanvasState("failed");
      return;
    }
    demoRef.current = demo;
    const relayout = () => {
      if (demo.layout()) {
        paint();
        setCanvasState("ready");
      }
    };
    relayout();
    const resize = new ResizeObserver(relayout);
    resize.observe(stage);
    return () => {
      resize.disconnect();
      demo.dispose();
      demoRef.current = null;
    };
  }, [paint]);

  useEffect(() => {
    if (!running) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      const dt = now - last;
      if (dt < FRAME_MS - 2) return;
      last = now;
      const clock = clockRef.current;
      // A frame that took long (a busy tab) does not skip ahead in the script.
      const step = Math.min(dt, 100);
      clock.elapsed += step;
      clock.time += step / 1000;
      if (clock.elapsed >= HANDOFF_PHASE_MS[clock.phase]) {
        clock.elapsed -= HANDOFF_PHASE_MS[clock.phase];
        const next = HANDOFF_PHASES.indexOf(clock.phase) + 1;
        if (next < HANDOFF_PHASES.length) {
          clock.phase = HANDOFF_PHASES[next];
        } else {
          clock.phase = "working";
          clock.directionIndex = (clock.directionIndex + 1) % DEMO_DIRECTIONS.length;
          clock.loops += 1;
          setDirectionIndex(clock.directionIndex);
        }
        setPhase(clock.phase);
      }
      paint();
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [running, paint]);

  const togglePause = useCallback(() => setPaused((value) => !value), []);

  const caption = handoffCaption(shownPhase, source.name, destination.name, source.save, destination.resume);
  const step = HANDOFF_PHASES.indexOf(shownPhase);

  const agentCard = (side: "from" | "to") => {
    const agent = side === "from" ? source : destination;
    const state = AGENT_STATE[shownPhase][side];
    const lit = state !== "idle" && state !== "stopped";
    return (
      <div className={`handoff__agent${lit ? " is-lit" : ""}`} data-side={side}>
        <span className="handoff__agent-dot" aria-hidden />
        <span className="handoff__agent-name">{agent.name}</span>
        <span className="handoff__agent-state">{state}</span>
      </div>
    );
  };

  return (
    <div
      ref={stageRef}
      className="handoff"
      data-phase={shownPhase}
      data-dir={rtl ? "rtl" : "ltr"}
      data-running={running ? "true" : "false"}
      data-canvas={canvasState}
      style={STAGE_VARS}
    >
      <div className="handoff__field">
        <div className="handoff__rail" aria-hidden />
        <div className="handoff__agents">
          {rtl ? agentCard("to") : agentCard("from")}
          {rtl ? agentCard("from") : agentCard("to")}
        </div>

        {/* Decoration: 1-bit ink, drawn by ditherDemoCanvas.ts. The mark below is what shows with no script, or if the canvas fails. */}
        <canvas ref={canvasRef} className="handoff__canvas" aria-hidden="true" />
        <svg className="handoff__fallback" viewBox={HYPHER_MARK_VIEWBOX} aria-hidden="true" focusable="false">
          <path fill="currentColor" d={HYPHER_MARK_PATH} />
        </svg>

        <ul className="handoff__items" aria-label="What the handoff carries">
          {DEMO_CARRIED.map((item, index) => (
            <li key={item.kind} className="handoff__item" style={{ "--i": index } as CSSProperties}>
              <span className="handoff__item-kind">{item.kind}</span>
              {item.text}
            </li>
          ))}
        </ul>
      </div>

      <div className="handoff__caption-row">
        <p key={`${shownPhase}-${directionIndex}`} className="handoff__caption" aria-live="polite">
          {caption}
        </p>
        <p className="handoff__tree" aria-hidden={step < 3}>
          {DEMO_TREE.branch} @ {DEMO_TREE.commit} · dirty {DEMO_TREE.dirty} · matches
        </p>
      </div>

      <div className="handoff__controls">
        <ol className="handoff__steps" aria-label="Handoff progress">
          {HANDOFF_PHASES.map((name, index) => (
            <li
              key={name}
              className={index <= step ? "is-done" : undefined}
              aria-current={index === step ? "step" : undefined}
            >
              <span className="sr-only">{name}</span>
            </li>
          ))}
        </ol>
        {reducedMotion ? null : (
          <button type="button" className="handoff__pause" onClick={togglePause} aria-pressed={paused}>
            {paused ? "Play" : "Pause"}
          </button>
        )}
      </div>
    </div>
  );
}
