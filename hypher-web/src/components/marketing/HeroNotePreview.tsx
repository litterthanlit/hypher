"use client";

import { useEffect, useState, type CSSProperties } from "react";
import { HYPHER_MARK_PATH, HYPHER_MARK_VIEWBOX } from "../hypherMarkPath";
import { AgentMark, GitHubLogo } from "./agentLogos";
import { compileDemoNote, heroIllustrationDescription } from "./marketingHeroDemo";
import { PASTED_LINE } from "./marketingVisuals";

// Friendly, sans-serif preview of a Hypher handoff for the right column of the split hero.
// Shows the Hypher project note, GitHub repo connection, and silky crossfading handoffs
// across popular coding agents (Claude, ChatGPT, Cursor, Muse, Grok Bot, Gemini, Copilot,
// Windsurf, and Any MCP agent via open standards). Non-kit agents are clearly badged
// "via MCP". Illustration only; not a recording.

export type HeroDoorMark =
  | "Claude Code"
  | "Codex CLI"
  | "Cursor"
  | "Muse"
  | "Grok"
  | "Gemini"
  | "Copilot"
  | "Windsurf"
  | "Any other agent";

export type HeroDoor = {
  mark: HeroDoorMark;
  label: string;
};

export const HERO_DOCK_AGENTS: readonly HeroDoor[] = [
  { mark: "Claude Code", label: "Claude" },
  { mark: "Codex CLI", label: "ChatGPT" },
  { mark: "Cursor", label: "Cursor" },
  { mark: "Muse", label: "Muse" },
  { mark: "Grok", label: "Grok Bot" },
  { mark: "Gemini", label: "Gemini" },
  { mark: "Copilot", label: "Copilot" },
  { mark: "Windsurf", label: "Windsurf" },
  { mark: "Any other agent", label: "Any MCP" },
] as const;

export const HERO_AGENT_PAIRS: readonly { from: HeroDoor; to: HeroDoor; via: string }[] = [
  { from: { mark: "Claude Code", label: "Claude" }, to: { mark: "Codex CLI", label: "ChatGPT" }, via: "Pilot" },
  { from: { mark: "Codex CLI", label: "ChatGPT" }, to: { mark: "Claude Code", label: "Claude" }, via: "Pilot" },
  { from: { mark: "Claude Code", label: "Claude" }, to: { mark: "Muse", label: "Muse" }, via: "via MCP" },
  { from: { mark: "Codex CLI", label: "ChatGPT" }, to: { mark: "Grok", label: "Grok Bot" }, via: "via MCP" },
  { from: { mark: "Cursor", label: "Cursor" }, to: { mark: "Claude Code", label: "Claude" }, via: "Plugin" },
  { from: { mark: "Claude Code", label: "Claude" }, to: { mark: "Gemini", label: "Gemini" }, via: "via MCP" },
  { from: { mark: "Cursor", label: "Cursor" }, to: { mark: "Copilot", label: "Copilot" }, via: "via MCP" },
  { from: { mark: "Claude Code", label: "Claude" }, to: { mark: "Windsurf", label: "Windsurf" }, via: "via MCP" },
  { from: { mark: "Claude Code", label: "Claude" }, to: { mark: "Any other agent", label: "Any MCP agent" }, via: "Open MCP" },
] as const;

const ROTATE_MS = 3600;
const EXIT_MS = 600;
const NOTE = compileDemoNote(PASTED_LINE);
const DESCRIPTION = heroIllustrationDescription();

export const HERO_NOTE_PREVIEW = {
  title: "Checkout token gate",
  repo: "acme/checkout",
  connectLabel: "Connect repo",
  subtitle: "Shared project note",
  constraint: NOTE.constraints[0],
  decision: NOTE.decision.now,
  decisionSub: "Replaced keeping the session cookie",
  next: NOTE.next,
  footer: "Sample preview · Your code stays on your machine.",
} as const;

type IntroDelay = CSSProperties & { "--d"?: number };
type StepState = { current: number; previous: number | null; tick: number };

function CheckGlyph() {
  return (
    <svg className="hero-ui__check" viewBox="0 0 16 16" width="15" height="15" fill="none" aria-hidden="true" focusable="false">
      <circle cx="8" cy="8" r="6.25" stroke="currentColor" strokeWidth="1.3" opacity="0.45" />
      <path d="M5.4 8.1 7.1 9.8 10.7 6.2" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function HeroNotePreview() {
  const [step, setStep] = useState<StepState>({ current: 0, previous: null, tick: 0 });

  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (media.matches) return;

    const timer = window.setInterval(() => {
      if (document.visibilityState === "hidden") return;
      setStep((state) => ({
        current: (state.current + 1) % HERO_AGENT_PAIRS.length,
        previous: state.current,
        tick: state.tick + 1,
      }));
    }, ROTATE_MS);

    const onMotionChange = () => {
      if (media.matches) {
        window.clearInterval(timer);
        setStep({ current: 0, previous: null, tick: 0 });
      }
    };
    media.addEventListener("change", onMotionChange);

    return () => {
      window.clearInterval(timer);
      media.removeEventListener("change", onMotionChange);
    };
  }, []);

  useEffect(() => {
    if (step.previous === null) return;
    const clear = window.setTimeout(() => {
      setStep((state) => (state.tick === step.tick ? { ...state, previous: null } : state));
    }, EXIT_MS);
    return () => window.clearTimeout(clear);
  }, [step.previous, step.tick]);

  const pair = HERO_AGENT_PAIRS[step.current];
  const prevPair = step.previous !== null ? HERO_AGENT_PAIRS[step.previous] : null;
  const enterPhase = step.tick === 0 ? "rest" : "enter";

  return (
    <div className="marketing-hero__artifact">
      <p className="sr-only">{DESCRIPTION}</p>
      <div className="hero-ui marketing-intro" style={{ "--d": 3 } as IntroDelay} aria-hidden="true">
        <div className="hero-ui__shell">
          <div className="hero-ui__head">
            <div className="hero-ui__brand">
              <span className="hero-ui__mark-box">
                <svg className="hero-ui__mark" viewBox={HYPHER_MARK_VIEWBOX} aria-hidden="true" focusable="false">
                  <path d={HYPHER_MARK_PATH} fill="currentColor" />
                </svg>
              </span>
              <div className="hero-ui__title-group">
                <p className="hero-ui__title">{HERO_NOTE_PREVIEW.title}</p>
                <p className="hero-ui__subtitle">
                  <span className="hero-ui__repo-dot" />
                  <span>{HERO_NOTE_PREVIEW.repo}</span>
                  <span className="hero-ui__sep">·</span>
                  <span>{HERO_NOTE_PREVIEW.subtitle}</span>
                </p>
              </div>
            </div>
            <span className="hero-ui__connect">
              <GitHubLogo className="hero-ui__github" width={14} height={14} />
              <span>{HERO_NOTE_PREVIEW.connectLabel}</span>
            </span>
          </div>

          <div className="hero-ui__relay">
            <div className="hero-ui__relay-meta">
              <span className="hero-ui__relay-label">Active handoff</span>
              <span className="hero-ui__slot hero-ui__slot--right">
                {prevPair && (
                  <span key={`via-out-${step.tick}`} className="hero-ui__via hero-ui__slot-item" data-motion="exit">
                    {prevPair.via}
                  </span>
                )}
                <span key={`via-in-${step.tick}`} className="hero-ui__via hero-ui__slot-item" data-motion={enterPhase}>
                  {pair.via}
                </span>
              </span>
            </div>

            <div className="hero-ui__pair">
              <span className="hero-ui__pill">
                <span className="hero-ui__slot">
                  {prevPair && (
                    <span key={`from-out-${step.tick}`} className="hero-ui__pill-inner hero-ui__slot-item" data-motion="exit">
                      <AgentMark name={prevPair.from.mark} className="hero-ui__logo" width={16} height={16} />
                      <span>{prevPair.from.label}</span>
                    </span>
                  )}
                  <span key={`from-in-${step.tick}`} className="hero-ui__pill-inner hero-ui__slot-item" data-motion={enterPhase}>
                    <AgentMark name={pair.from.mark} className="hero-ui__logo" width={16} height={16} />
                    <span>{pair.from.label}</span>
                  </span>
                </span>
              </span>

              <span className="hero-ui__bridge">
                <span className="hero-ui__bridge-track" />
                <span className="hero-ui__bridge-dot" />
              </span>

              <span className="hero-ui__pill hero-ui__pill--to">
                <span className="hero-ui__slot">
                  {prevPair && (
                    <span key={`to-out-${step.tick}`} className="hero-ui__pill-inner hero-ui__slot-item" data-motion="exit">
                      <AgentMark name={prevPair.to.mark} className="hero-ui__logo" width={16} height={16} />
                      <span>{prevPair.to.label}</span>
                    </span>
                  )}
                  <span key={`to-in-${step.tick}`} className="hero-ui__pill-inner hero-ui__slot-item" data-motion={enterPhase}>
                    <AgentMark name={pair.to.mark} className="hero-ui__logo" width={16} height={16} />
                    <span>{pair.to.label}</span>
                  </span>
                </span>
              </span>
            </div>
          </div>

          <div className="hero-ui__items">
            <div className="hero-ui__item">
              <CheckGlyph />
              <div className="hero-ui__item-body">
                <p className="hero-ui__text">{HERO_NOTE_PREVIEW.constraint}</p>
                <p className="hero-ui__sub">Team rule</p>
              </div>
            </div>

            <div className="hero-ui__item">
              <span className="hero-ui__approved-dot" />
              <div className="hero-ui__item-body">
                <div className="hero-ui__text-row">
                  <p className="hero-ui__text">{HERO_NOTE_PREVIEW.decision}</p>
                  <span className="hero-ui__pin">Approved</span>
                </div>
                <p className="hero-ui__sub">{HERO_NOTE_PREVIEW.decisionSub}</p>
              </div>
            </div>

            <div className="hero-ui__next">
              <p className="hero-ui__next-label">Up next</p>
              <p className="hero-ui__next-text">{HERO_NOTE_PREVIEW.next}</p>
              <div className="hero-ui__slot hero-ui__pickup-slot">
                {prevPair && (
                  <div key={`pickup-out-${step.tick}`} className="hero-ui__pickup hero-ui__slot-item" data-motion="exit">
                    <AgentMark name={prevPair.to.mark} className="hero-ui__pickup-logo" width={14} height={14} />
                    <span>{prevPair.to.label} picks up right here — no recap needed.</span>
                  </div>
                )}
                <div key={`pickup-in-${step.tick}`} className="hero-ui__pickup hero-ui__slot-item" data-motion={enterPhase}>
                  <AgentMark name={pair.to.mark} className="hero-ui__pickup-logo" width={14} height={14} />
                  <span>{pair.to.label} picks up right here — no recap needed.</span>
                </div>
              </div>
            </div>
          </div>

          <div className="hero-ui__footer">
            <div className="hero-ui__dock">
              {HERO_DOCK_AGENTS.map((agent) => {
                const active = agent.mark === pair.from.mark || agent.mark === pair.to.mark;
                return (
                  <span key={agent.mark} className="hero-ui__dock-item" data-active={active ? "true" : "false"} title={agent.label}>
                    <AgentMark name={agent.mark} className="hero-ui__dock-logo" width={14} height={14} />
                  </span>
                );
              })}
            </div>
            <p className="hero-ui__note">{HERO_NOTE_PREVIEW.footer}</p>
          </div>
        </div>
      </div>
    </div>
  );
}
