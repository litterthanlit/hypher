"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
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
import { MARK_CLIPS, MARK_STAGE } from "./hypherMarkMorph";

export type DemoPhase = HandoffPhase;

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

// The clip-paths and the box size the centre piece needs, set once on the stage. The circle and the
// mark are two paths with the same commands, so CSS can animate one into the other.
const STAGE_VARS = {
  "--orb-clip": MARK_CLIPS.orb,
  "--mark-clip": MARK_CLIPS.mark,
  "--stage-w": `${MARK_STAGE.width}px`,
  "--stage-h": `${MARK_STAGE.height}px`,
} as CSSProperties;

// One light carries the handoff from one agent to the other. It loops,
// alternating direction, and pauses when off screen or when asked to. In the
// middle it resolves into the Hypher mark while the note is held.
export function MarketingHeroStage() {
  const reducedMotion = usePrefersReducedMotion();
  const [directionIndex, setDirectionIndex] = useState(0);
  const [phase, setPhase] = useState<HandoffPhase>("working");
  const [paused, setPaused] = useState(false);
  const [visible, setVisible] = useState(false);
  const stageRef = useRef<HTMLDivElement>(null);

  const direction = DEMO_DIRECTIONS[directionIndex];
  const source = AGENTS[direction.from];
  const destination = AGENTS[direction.to];
  const rtl = directionIndex === 1;
  const running = visible && !paused && !reducedMotion;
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

  useEffect(() => {
    if (!running) return;
    const timer = window.setTimeout(() => {
      const next = HANDOFF_PHASES.indexOf(phase) + 1;
      if (next < HANDOFF_PHASES.length) {
        setPhase(HANDOFF_PHASES[next]);
      } else {
        setDirectionIndex((index) => (index + 1) % DEMO_DIRECTIONS.length);
        setPhase("working");
      }
    }, HANDOFF_PHASE_MS[phase]);
    return () => window.clearTimeout(timer);
  }, [phase, running]);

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
      style={STAGE_VARS}
    >
      <div className="handoff__field">
        <div className="handoff__rail" aria-hidden />
        <div className="handoff__agents">
          {rtl ? agentCard("to") : agentCard("from")}
          {rtl ? agentCard("from") : agentCard("to")}
        </div>

        <div className="handoff__orb" aria-hidden>
          <span className="handoff__orb-glow" />
          <span className="handoff__orb-core">
            <span className="handoff__orb-ink" />
            <span className="handoff__orb-sheen" />
          </span>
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
