"use client";

import { useEffect, useState, type CSSProperties } from "react";
import { HYPHER_MARK_PATH, HYPHER_MARK_VIEWBOX } from "../hypherMarkPath";
import { AgentMark } from "./agentLogos";
import { DEMO_TREE, compileDemoNote, heroIllustrationDescription } from "./marketingHeroDemo";
import { PASTED_LINE, quoted } from "./marketingVisuals";

// Elevated Hypher Pulse window preview for the right column of the split hero.
// Mirrors Hypher's real numbered loop (01 Capture, 02 Decision ledger, 03 Next with the
// single warm-edge live accent from docs/design-tokens.md) using the shared acme/checkout
// sample story. Rotates across Hypher's pilot/supported doors and open-standard MCP agents
// (clearly labeled "via MCP"). Illustration only; not a recording.

export type HeroDoorMark = "Claude Code" | "Codex CLI" | "Cursor" | "Gemini" | "Grok" | "Windsurf" | "Any other agent";

export type HeroDoor = {
  mark: HeroDoorMark;
  label: string;
};

export const HERO_DOCK_AGENTS: readonly HeroDoor[] = [
  { mark: "Claude Code", label: "Claude Code" },
  { mark: "Codex CLI", label: "Codex CLI" },
  { mark: "Cursor", label: "Cursor" },
  { mark: "Gemini", label: "Gemini" },
  { mark: "Grok", label: "Grok" },
  { mark: "Windsurf", label: "Windsurf" },
  { mark: "Any other agent", label: "Any MCP agent" },
] as const;

export const HERO_AGENT_PAIRS: readonly { from: HeroDoor; to: HeroDoor; via: string }[] = [
  { from: { mark: "Claude Code", label: "Claude Code" }, to: { mark: "Codex CLI", label: "Codex CLI" }, via: "Pilot" },
  { from: { mark: "Codex CLI", label: "Codex CLI" }, to: { mark: "Claude Code", label: "Claude Code" }, via: "Pilot" },
  { from: { mark: "Cursor", label: "Cursor" }, to: { mark: "Claude Code", label: "Claude Code" }, via: "Plugin" },
  { from: { mark: "Claude Code", label: "Claude Code" }, to: { mark: "Gemini", label: "Gemini" }, via: "via MCP" },
  { from: { mark: "Codex CLI", label: "Codex CLI" }, to: { mark: "Grok", label: "Grok" }, via: "via MCP" },
  { from: { mark: "Cursor", label: "Cursor" }, to: { mark: "Windsurf", label: "Windsurf" }, via: "via MCP" },
  { from: { mark: "Claude Code", label: "Claude Code" }, to: { mark: "Any other agent", label: "Any MCP agent" }, via: "Open MCP" },
] as const;

const ROTATE_MS = 3200;
const NOTE = compileDemoNote(PASTED_LINE);
const DESCRIPTION = heroIllustrationDescription();

export const HERO_NOTE_PREVIEW = {
  repository: DEMO_TREE.repository,
  branch: DEMO_TREE.branch,
  commit: DEMO_TREE.commit,
  revision: "r7",
  steps: [
    {
      index: "01",
      key: "capture",
      label: "Capture",
      text: NOTE.constraints[0],
      meta: "Constraint",
    },
    {
      index: "02",
      key: "decision",
      label: "Decision",
      id: "d-4",
      text: NOTE.decision.now,
      sub: `Replaces ${quoted(NOTE.decision.replaces)}`,
      approved: true as const,
    },
    {
      index: "03",
      key: "next",
      label: "Next",
      text: NOTE.next,
      sub: `Working tree checked · ${DEMO_TREE.commit}`,
    },
  ],
  sampleLabel: "Sample brief · explicit handoff",
  trustLabel: "No code leaves your machine",
} as const;

type IntroDelay = CSSProperties & { "--d"?: number };

function ArrowGlyph() {
  return (
    <svg className="hero-ui__arrow" viewBox="0 0 16 16" width="14" height="14" fill="none" aria-hidden="true" focusable="false">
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
      <div className="hero-ui marketing-intro" style={{ "--d": 3 } as IntroDelay} aria-hidden="true">
        <div className="hero-ui__shell">
          <div className="hero-ui__topbar">
            <span className="hero-ui__project">
              <svg className="hero-ui__mark" viewBox={HYPHER_MARK_VIEWBOX} aria-hidden="true" focusable="false">
                <path fill="currentColor" d={HYPHER_MARK_PATH} />
              </svg>
              <span className="hero-ui__repo">{HERO_NOTE_PREVIEW.repository}</span>
              <span className="hero-ui__slash">/</span>
              <span className="hero-ui__branch">{HERO_NOTE_PREVIEW.branch}</span>
            </span>
            <span className="hero-ui__rev">
              <span>Pulse</span>
              <span className="hero-ui__slash">·</span>
              <span>{HERO_NOTE_PREVIEW.revision}</span>
            </span>
          </div>

          <div className="hero-ui__relay">
            <div className="hero-ui__relay-top">
              <div key={index} className="hero-ui__pair">
                <span className="hero-ui__endpoint">
                  <AgentMark name={pair.from.mark} className="hero-ui__logo" width={15} height={15} />
                  <span className="hero-ui__agent">{pair.from.label}</span>
                </span>
                <ArrowGlyph />
                <span className="hero-ui__endpoint">
                  <AgentMark name={pair.to.mark} className="hero-ui__logo" width={15} height={15} />
                  <span className="hero-ui__agent">{pair.to.label}</span>
                </span>
              </div>
              <span key={`via-${index}`} className="hero-ui__via">
                {pair.via}
              </span>
            </div>

            <div className="hero-ui__dock">
              {HERO_DOCK_AGENTS.map((agent) => {
                const active = agent.mark === pair.from.mark || agent.mark === pair.to.mark;
                return (
                  <span key={agent.mark} className="hero-ui__dock-item" data-active={active ? "true" : "false"} title={agent.label}>
                    <AgentMark name={agent.mark} className="hero-ui__dock-logo" width={13} height={13} />
                  </span>
                );
              })}
            </div>
          </div>

          <ol className="hero-ui__loop">
            {HERO_NOTE_PREVIEW.steps.map((step) => (
              <li key={step.key} className={`hero-ui__step hero-ui__step--${step.key}`}>
                <div className="hero-ui__step-head">
                  <span className="hero-ui__step-label">
                    <span className="hero-ui__step-num">{step.index}</span>
                    <span>{step.label}</span>
                    {"id" in step ? <span className="hero-ui__id">{step.id}</span> : null}
                  </span>
                  {"approved" in step ? (
                    <span className="hero-ui__pin">
                      <span className="hero-ui__pin-dot" />
                      Approved
                    </span>
                  ) : "meta" in step ? (
                    <span className="hero-ui__chip">{step.meta}</span>
                  ) : null}
                </div>
                <p className="hero-ui__text">{step.text}</p>
                {"sub" in step ? <p className="hero-ui__sub">{step.sub}</p> : null}
              </li>
            ))}
          </ol>

          <div className="hero-ui__foot">
            <span>{HERO_NOTE_PREVIEW.sampleLabel}</span>
            <span>{HERO_NOTE_PREVIEW.trustLabel}</span>
          </div>
        </div>
      </div>
    </div>
  );
}
