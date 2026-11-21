"use client";

import { useEffect, useState, type CSSProperties } from "react";
import { AgentMark } from "./agentLogos";
import { DEMO_TREE, compileDemoNote, heroIllustrationDescription } from "./marketingHeroDemo";
import { PASTED_LINE } from "./marketingVisuals";

// Minimal dark-glass preview of the bounded handoff note for the right side of the split hero.
// Reuses the same sample project as the rest of the page (token-gate, "Don't widen OAuth.",
// "Hash tokens at rest.") and rotates calmly across the documented Hypher doors (Claude Code,
// Codex CLI, Cursor, and Any MCP agent via open standards). Illustration only; not a recording.

export type HeroDoor = {
  /** Key passed to AgentMark (matches AGENT_MARK_NAMES). */
  mark: "Claude Code" | "Codex CLI" | "Cursor" | "Any other agent";
  label: string;
};

export const HERO_AGENT_PAIRS: readonly { from: HeroDoor; to: HeroDoor }[] = [
  {
    from: { mark: "Claude Code", label: "Claude Code" },
    to: { mark: "Codex CLI", label: "Codex CLI" },
  },
  {
    from: { mark: "Codex CLI", label: "Codex CLI" },
    to: { mark: "Claude Code", label: "Claude Code" },
  },
  {
    from: { mark: "Cursor", label: "Cursor" },
    to: { mark: "Claude Code", label: "Claude Code" },
  },
  {
    from: { mark: "Claude Code", label: "Claude Code" },
    to: { mark: "Any other agent", label: "Any MCP agent" },
  },
] as const;

const ROTATE_MS = 3200;
const NOTE = compileDemoNote(PASTED_LINE);
const DESCRIPTION = heroIllustrationDescription();

export const HERO_NOTE_PREVIEW = {
  branch: DEMO_TREE.branch,
  rows: [
    { key: "constraint", label: "Constraint", text: NOTE.constraints[0] },
    { key: "decision", label: "Decision", text: NOTE.decision.now, pinned: true as const },
    { key: "next", label: "Next", text: NOTE.next },
  ],
  footer: "Sample note · No code leaves your machine",
} as const;

type IntroDelay = CSSProperties & { "--d"?: number };

function ArrowGlyph() {
  return (
    <svg className="hero-note__arrow" viewBox="0 0 16 16" width="14" height="14" fill="none" aria-hidden="true" focusable="false">
      <path d="M3 8h10M9.5 4.5 13 8l-3.5 3.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function HeroNotePreview() {
  const [index, setIndex] = useState(0);

  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (media.matches) return;

    const timer = window.setInterval(() => {
      if (document.visibilityState === "hidden") return;
      setIndex((current) => (current + 1) % HERO_AGENT_PAIRS.length);
    }, ROTATE_MS);

    const onMotionChange = () => {
      if (media.matches) {
        window.clearInterval(timer);
        setIndex(0);
      }
    };
    media.addEventListener("change", onMotionChange);

    return () => {
      window.clearInterval(timer);
      media.removeEventListener("change", onMotionChange);
    };
  }, []);

  const pair = HERO_AGENT_PAIRS[index];

  return (
    <div className="marketing-hero__artifact">
      <p className="sr-only">{DESCRIPTION}</p>
      <div className="hero-note marketing-intro" style={{ "--d": 3 } as IntroDelay} aria-hidden="true">
        <div className="hero-note__head">
          <div key={index} className="hero-note__pair">
            <span className="hero-note__endpoint">
              <AgentMark name={pair.from.mark} className="hero-note__logo" width={15} height={15} />
              <span className="hero-note__agent">{pair.from.label}</span>
            </span>
            <ArrowGlyph />
            <span className="hero-note__endpoint">
              <AgentMark name={pair.to.mark} className="hero-note__logo" width={15} height={15} />
              <span className="hero-note__agent">{pair.to.label}</span>
            </span>
          </div>
          <span className="hero-note__branch">{HERO_NOTE_PREVIEW.branch}</span>
        </div>

        <dl className="hero-note__rows">
          {HERO_NOTE_PREVIEW.rows.map((row) => (
            <div key={row.key} className={`hero-note__row hero-note__row--${row.key}`}>
              <dt>{row.label}</dt>
              <dd>
                <span className="hero-note__text">{row.text}</span>
                {"pinned" in row ? (
                  <span className="hero-note__pin">
                    <span className="hero-note__pin-dot" />
                    Pinned
                  </span>
                ) : null}
              </dd>
            </div>
          ))}
        </dl>

        <p className="hero-note__foot">{HERO_NOTE_PREVIEW.footer}</p>
      </div>
    </div>
  );
}
