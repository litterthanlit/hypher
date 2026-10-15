"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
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
import { stageVars } from "./handoffMotion";
import { buildTrails, type TrailLayout } from "./lightTrails";

export type DemoPhase = HandoffPhase;

/** The loop that advances the phases wakes at most this often. */
const FRAME_MS = 1000 / 30;

/** Narrower than this (the stage's own width, as in the CSS container query) the chips sit in a row below. */
const NARROW_MAX_PX = 940;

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

/** False while the tab is in the background: nothing should advance there. */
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

const AGENT_STATE: Record<HandoffPhase, { from: string; to: string }> = {
  working: { from: "working", to: "idle" },
  saving: { from: "saving", to: "idle" },
  holding: { from: "stopped", to: "idle" },
  resuming: { from: "stopped", to: "resuming" },
  done: { from: "stopped", to: "continuing" },
};

// The two clip-paths, the box they cut, where the chips sit and every duration, set once on the stage
// for the CSS (see handoffMotion.ts).
const STAGE_VARS = stageVars() as CSSProperties;

/** The ribbons of the fan inside the orb; their colours, angles and sways are in the CSS. */
const RIBBONS = ["a", "b", "c", "d", "e", "f", "g"] as const;
/** The fine filaments that run through the mark. */
const STREAKS = ["a", "b", "c"] as const;

interface Clock {
  phase: HandoffPhase;
  directionIndex: number;
  /** Ms into the phase, counted only while the demo runs. */
  elapsed: number;
}

/** Where everything is, measured from the field: the trails are drawn to fit it. */
function measureLayout(field: HTMLElement, core: HTMLElement): TrailLayout | null {
  const box = field.getBoundingClientRect();
  const card = field.querySelector<HTMLElement>(".handoff__agent");
  if (box.width < 2 || box.height < 2 || !card) return null;
  const centre = core.getBoundingClientRect();
  const agent = card.getBoundingClientRect();
  const scale = Number.parseFloat(getComputedStyle(core).scale);
  const cy = centre.top + centre.height / 2 - box.top;
  return {
    width: Math.round(box.width),
    height: Math.round(box.height),
    core: { x: Math.round(box.width) / 2, y: Math.round(cy) },
    scale: Number.isFinite(scale) && scale > 0 ? Math.round(scale * 1000) / 1000 : 1,
    // The dot is centred in its card and sits on the rail.
    agent: { x: Math.round(agent.left + agent.width / 2 - box.left), y: Math.round(cy) },
    narrow: box.width <= NARROW_MAX_PX,
  };
}

const sameLayout = (a: TrailLayout | null, b: TrailLayout | null) => JSON.stringify(a) === JSON.stringify(b);

// One note carries between two agents. It loops, alternating direction, and stops when off screen or
// when asked to. In the middle sits a light: an orb of slow gradients in the colours of a long
// exposure. On a save every chip turns into a trail of light that races into it and the orb becomes
// the Hypher mark, still full of moving light; on a resume trails leave the mark and the chips re-form
// where they land. The DOM chips are the readable text; all the light is decoration.
//
// The light is CSS (gradients, transforms, opacity and one clip-path) and an SVG grain tile: keyframes
// keyed on `data-phase` (globals.css, `.handoff`), no canvas and no per-frame script. This component
// only moves the state machine on, in one requestAnimationFrame loop that runs while the stage is on
// screen, the tab is open and the demo is not paused, and it measures the field once (and on resize)
// so the trails fit it. Every CSS animation pauses with `data-running="false"`, so off screen or
// paused nothing in the stage moves or is scheduled.
export function MarketingHeroStage() {
  const reducedMotion = usePrefersReducedMotion();
  const pageVisible = usePageVisible();
  const [directionIndex, setDirectionIndex] = useState(0);
  const [phase, setPhase] = useState<HandoffPhase>("working");
  const [looped, setLooped] = useState(false);
  const [paused, setPaused] = useState(false);
  const [visible, setVisible] = useState(false);
  const [layout, setLayout] = useState<TrailLayout | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const fieldRef = useRef<HTMLDivElement>(null);
  const coreRef = useRef<HTMLDivElement>(null);
  const clockRef = useRef<Clock>({ phase: "working", directionIndex: 0, elapsed: 0 });

  const direction = DEMO_DIRECTIONS[directionIndex];
  const source = AGENTS[direction.from];
  const destination = AGENTS[direction.to];
  const rtl = directionIndex === 1;
  const running = visible && pageVisible && !paused && !reducedMotion;
  const shownPhase: HandoffPhase = reducedMotion ? "done" : phase;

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

  // Measure the field now and whenever it changes size, so the trails run between the real things.
  useEffect(() => {
    const field = fieldRef.current;
    const core = coreRef.current;
    if (!field || !core) return;
    const measure = () => {
      const next = measureLayout(field, core);
      setLayout((previous) => (sameLayout(previous, next) ? previous : next));
    };
    measure();
    const resize = new ResizeObserver(measure);
    resize.observe(field);
    return () => resize.disconnect();
  }, []);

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
      clock.elapsed += Math.min(dt, 100);
      if (clock.elapsed < HANDOFF_PHASE_MS[clock.phase]) return;
      clock.elapsed -= HANDOFF_PHASE_MS[clock.phase];
      const next = HANDOFF_PHASES.indexOf(clock.phase) + 1;
      if (next < HANDOFF_PHASES.length) {
        clock.phase = HANDOFF_PHASES[next];
      } else {
        clock.phase = "working";
        clock.directionIndex = (clock.directionIndex + 1) % DEMO_DIRECTIONS.length;
        setDirectionIndex(clock.directionIndex);
        setLooped(true);
      }
      setPhase(clock.phase);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [running]);

  const togglePause = useCallback(() => setPaused((value) => !value), []);

  const caption = handoffCaption(shownPhase, source.name, destination.name, source.save, destination.resume);
  // With no script the stage shows its finished frame: the mark, and the chips beside the second agent.
  const stillCaption = handoffCaption("done", source.name, destination.name, source.save, destination.resume);
  const step = HANDOFF_PHASES.indexOf(shownPhase);
  const trails = useMemo(() => (layout ? buildTrails(layout) : []), [layout]);

  const agentCard = (side: "from" | "to") => {
    const agent = side === "from" ? source : destination;
    const state = AGENT_STATE[shownPhase][side];
    const lit = state !== "idle" && state !== "stopped";
    return (
      <div className={`handoff__agent${lit ? " is-lit" : ""}`} data-side={side} data-state={state}>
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
      data-loop={looped ? "next" : "first"}
      style={STAGE_VARS}
    >
      <div ref={fieldRef} className="handoff__field">
        <div className="handoff__rail" aria-hidden />

        {/* Decoration: the light trails, laid out to fit the field. Each is a comet: a soft tail and a hot head, moved by transforms. */}
        {layout ? (
          <div className="handoff__trails" aria-hidden="true">
            {trails.map((trail) => (
              <span
                key={`${trail.mode}-${trail.group}`}
                className={`comet comet--${trail.mode}`}
                style={
                  {
                    "--x0": `${trail.from.x}px`,
                    "--y0": `${trail.from.y}px`,
                    "--dx": `${trail.dx}px`,
                    "--dy": `${trail.dy}px`,
                    "--tilt": `${trail.tilt}deg`,
                    "--delay": `${trail.delayMs}ms`,
                  } as CSSProperties
                }
              >
                <span className="comet__y">
                  <span className="comet__aim">
                    <span className="comet__tail" />
                    <span className="comet__head" />
                  </span>
                </span>
              </span>
            ))}
          </div>
        ) : null}

        <div className="handoff__agents">
          {rtl ? agentCard("to") : agentCard("from")}
          {rtl ? agentCard("from") : agentCard("to")}
        </div>

        {/* Decoration: an orb of slow light that becomes the Hypher mark. The finished mark is its default
            (no script, reduced motion); the stage's CSS turns it into an orb only while it animates. */}
        <div ref={coreRef} className="handoff__core" aria-hidden="true">
          <span className="core__halo" />
          <span className="core__bloom" />
          <span className="core__shape">
            <span className="core__glow" />
            <span className="core__clip">
              <span className="core__mesh">
                <i className="blob blob--pale" />
                <span className="core__fan">
                  {RIBBONS.map((name) => (
                    <i key={name} className={`ribbon ribbon--${name}`} />
                  ))}
                  <i className="blob blob--dark" />
                  <i className="blob blob--hot" />
                </span>
              </span>
              <span className="core__streaks">
                {STREAKS.map((name) => (
                  <i key={name} className={`streak streak--${name}`} />
                ))}
              </span>
              <i className="core__sweep" />
              <i className="core__shade" />
              <i className="core__flash" />
              <i className="core__grain" />
            </span>
          </span>
          <i className="core__flare" />
        </div>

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
        <p key={`${shownPhase}-${directionIndex}`} className="handoff__caption handoff__caption--live" aria-live="polite">
          {caption}
        </p>
        <noscript>
          <p className="handoff__caption">{stillCaption}</p>
        </noscript>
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
