import type { CSSProperties } from "react";
import { ClaudeCodeLogo, CodexLogo } from "./agentLogos";
import { AGENTS, DEMO_DIRECTIONS, DEMO_TREE, compileDemoNote, heroIllustrationDescription } from "./marketingHeroDemo";
import { PASTED_LINE, quoted } from "./marketingVisuals";

// Dark glass preview of the bounded handoff note for the right side of the split hero.
// Reuses the same sample project as the rest of the page (acme/checkout, token-gate @ 3f2a91c)
// and shows the explicit save -> resume loop (/hypher-save -> $hypher-resume). Illustration only:
// not a recording, and nothing here talks to Hypher.

const [DIRECTION] = DEMO_DIRECTIONS;
const FROM = AGENTS[DIRECTION.from];
const TO = AGENTS[DIRECTION.to];
const NOTE = compileDemoNote(PASTED_LINE);
const DESCRIPTION = heroIllustrationDescription(DIRECTION.from, DIRECTION.to);

export const HERO_NOTE_PREVIEW = {
  from: { name: FROM.name, command: FROM.save },
  to: { name: TO.name, command: TO.resume },
  repository: DEMO_TREE.repository,
  tree: `${DEMO_TREE.branch} @ ${DEMO_TREE.commit}`,
  dirty: `${DEMO_TREE.dirty} dirty`,
  badge: "Bounded note",
  rows: [
    { key: "constraint", label: "Constraint", text: NOTE.constraints[0] },
    {
      key: "decision",
      label: "Decision",
      text: NOTE.decision.now,
      replaces: `Replaces ${quoted(NOTE.decision.replaces)}`,
      tag: "Pinned",
      pinned: true as const,
    },
    {
      key: "unverified",
      label: "Unverified",
      text: NOTE.unverified,
      tag: "Agent report",
    },
    { key: "next", label: "Next", text: NOTE.next },
  ],
  sampleLabel: "Sample handoff · explicit save & resume",
  trustLabel: "No code leaves your machine",
} as const;

type IntroDelay = CSSProperties & { "--d"?: number };

function ArrowGlyph() {
  return (
    <svg className="hero-note__arrow" viewBox="0 0 16 16" width="14" height="14" fill="none" aria-hidden="true" focusable="false">
      <path d="M3 8h10M9.5 4.5 13 8l-3.5 3.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function LockGlyph() {
  return (
    <svg className="hero-note__lock" viewBox="0 0 16 16" width="12" height="12" fill="none" aria-hidden="true" focusable="false">
      <rect x="3.2" y="7" width="9.6" height="6.4" rx="1.6" stroke="currentColor" strokeWidth="1.35" />
      <path d="M5.5 7V5.2a2.5 2.5 0 0 1 5 0V7" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" />
    </svg>
  );
}

export function HeroNotePreview() {
  return (
    <div className="marketing-hero__artifact">
      <p className="sr-only">{DESCRIPTION}</p>
      <div className="hero-note marketing-intro" style={{ "--d": 3 } as IntroDelay} aria-hidden="true">
        <div className="hero-note__route">
          <span className="hero-note__endpoint">
            <ClaudeCodeLogo className="hero-note__logo" width={15} height={15} />
            <span className="hero-note__agent">{HERO_NOTE_PREVIEW.from.name}</span>
            <code className="hero-note__cmd">{HERO_NOTE_PREVIEW.from.command}</code>
          </span>
          <ArrowGlyph />
          <span className="hero-note__endpoint">
            <CodexLogo className="hero-note__logo" width={15} height={15} />
            <span className="hero-note__agent">{HERO_NOTE_PREVIEW.to.name}</span>
            <code className="hero-note__cmd">{HERO_NOTE_PREVIEW.to.command}</code>
          </span>
        </div>

        <div className="hero-note__meta">
          <span className="hero-note__tree">
            <span>{HERO_NOTE_PREVIEW.repository}</span>
            <span className="hero-note__sep">·</span>
            <span>{HERO_NOTE_PREVIEW.tree}</span>
            <span className="hero-note__sep">·</span>
            <span>{HERO_NOTE_PREVIEW.dirty}</span>
          </span>
          <span className="hero-note__kind">{HERO_NOTE_PREVIEW.badge}</span>
        </div>

        <dl className="hero-note__rows">
          {HERO_NOTE_PREVIEW.rows.map((row) => (
            <div key={row.key} className={`hero-note__row hero-note__row--${row.key}`}>
              <dt>{row.label}</dt>
              <dd>
                <span className="hero-note__line">
                  <span className="hero-note__text">{row.text}</span>
                  {"tag" in row ? (
                    "pinned" in row ? (
                      <span className="hero-note__pin">
                        <span className="hero-note__pin-dot" />
                        {row.tag}
                      </span>
                    ) : (
                      <span className="hero-note__tag">{row.tag}</span>
                    )
                  ) : null}
                </span>
                {"replaces" in row ? <span className="hero-note__sub">{row.replaces}</span> : null}
              </dd>
            </div>
          ))}
        </dl>

        <div className="hero-note__foot">
          <span>{HERO_NOTE_PREVIEW.sampleLabel}</span>
          <span className="hero-note__trust">
            <LockGlyph />
            {HERO_NOTE_PREVIEW.trustLabel}
          </span>
        </div>
      </div>
    </div>
  );
}
