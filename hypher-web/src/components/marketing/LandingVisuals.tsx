import type { CSSProperties, ReactNode } from "react";
import { HYPHER_MARK_PATH, HYPHER_MARK_VIEWBOX } from "../hypherMarkPath";
import { ClaudeCodeLogo } from "./agentLogos";
import { BRIEF_MOCK, CAPTURE_MOCK, NOTE_MOCK, quoted, TRUST_MOCK, WRITEBACK_MOCK } from "./marketingVisuals";

// The landing page's mock-up tiles: small white product cards on a light-grey tile,
// built from the hero demo's sample project. Every tile is decorative (aria-hidden):
// the text under it says the same thing. Motion is all CSS and starts when the tile's
// card gets `.is-revealed` (see MarketingMotion and the `.vm-` rules in globals.css).
// Without JS, or under reduced motion, each tile simply shows its finished state.

type Idx = CSSProperties & { "--i"?: number; "--n"?: number };
const idx = (i: number): Idx => ({ "--i": i });

function Icon({ children, className = "vm-icon" }: { children: ReactNode; className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 16 16"
      width="14"
      height="14"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

const ImageIcon = () => (
  <Icon>
    <rect x="2" y="2.5" width="12" height="11" rx="2.2" />
    <circle cx="5.7" cy="6" r="1.1" />
    <path d="M2.6 12 6.6 8.4 9 10.6 10.8 9 13.4 11.6" />
  </Icon>
);

const ChatIcon = () => (
  <Icon>
    <path d="M3.2 3h9.6a1.4 1.4 0 0 1 1.4 1.4v5.2a1.4 1.4 0 0 1-1.4 1.4H8L5 13.6V11H3.2a1.4 1.4 0 0 1-1.4-1.4V4.4A1.4 1.4 0 0 1 3.2 3Z" />
  </Icon>
);

const PinIcon = () => (
  <Icon className="vm-icon vm-icon--sm">
    <path d="M9.6 2.2 13.8 6.4 11.5 7 9.8 9.4 9.6 12 4 6.4 6.6 6.2 9 4.5 9.6 2.2Z" />
    <path d="M4.6 11.4 2.2 13.8" />
  </Icon>
);

/** A padlock whose shackle (the `vm-shackle` path) lifts while the tile is waiting to play, and drops shut when it does. */
const LockIcon = () => (
  <Icon className="vm-icon vm-lock__icon">
    <rect x="3" y="7" width="10" height="6.6" rx="1.8" />
    <path className="vm-shackle" d="M5.4 7V5.2a2.6 2.6 0 0 1 5.2 0V7" />
  </Icon>
);

const ArrowRightIcon = () => (
  <Icon className="vm-icon vm-icon--sm">
    <path d="M2.5 8h11M9.5 4l4 4-4 4" />
  </Icon>
);

const MachineIcon = () => (
  <Icon>
    <rect x="2" y="3" width="12" height="8" rx="1.6" />
    <path d="M5.4 13.4h5.2M8 11v2.4" />
  </Icon>
);

function MarkGlyph() {
  return (
    <svg className="vm-mark" viewBox={HYPHER_MARK_VIEWBOX} aria-hidden="true" focusable="false">
      <path fill="currentColor" d={HYPHER_MARK_PATH} />
    </svg>
  );
}

/** How it works, 01: a pasted line types in, then a screenshot and a chat export drop in. */
export function CaptureMock() {
  const m = CAPTURE_MOCK;
  return (
    <div className="vm-card vm-capture">
      <p className="vm-label">{m.label}</p>
      <div className="vm-field">
        <span className="vm-type">
          <span className="vm-type__text" style={{ "--n": m.pasted.length } as Idx}>
            {m.pasted}
          </span>
          <span className="vm-type__caret" style={{ "--n": m.pasted.length } as Idx} />
        </span>
      </div>
      <p className="vm-label vm-label--spaced">{m.dropLabel}</p>
      <div className="vm-chips">
        {m.attachments.map((file, i) => (
          <span key={file.name} className="vm-chip vm-chip--drop" style={idx(i)}>
            {file.kind === "screenshot" ? <ImageIcon /> : <ChatIcon />}
            {file.name}
          </span>
        ))}
      </div>
    </div>
  );
}

/** How it works, 02: the note's rows fill in one by one; the decision gets a pin. */
export function NoteMock() {
  return (
    <div className="vm-card vm-note">
      <div className="vm-note__head">
        <p className="vm-label">{NOTE_MOCK.title}</p>
        <span className="vm-tag">{NOTE_MOCK.branch}</span>
      </div>
      <dl className="vm-rows">
        {NOTE_MOCK.rows.map((row, i) => (
          <div key={row.key} className={`vm-row vm-row--${row.key}`} style={idx(i)}>
            <dt>{row.label}</dt>
            <dd>
              <span className="vm-row__text">{row.text}</span>
              {row.key === "decision" ? <span className="vm-row__replaces">Replaces {quoted(row.replaces)}</span> : null}
            </dd>
            {row.key === "decision" ? (
              <span className="vm-pin">
                <PinIcon />
                Pinned
              </span>
            ) : null}
          </div>
        ))}
      </dl>
    </div>
  );
}

/** How it works, 03: an agent writes back, and a line draws back toward the note. */
export function WritebackMock() {
  const w = WRITEBACK_MOCK;
  const decision = NOTE_MOCK.rows.find((row) => row.key === "decision");
  return (
    <div className="vm-writeback">
      <div className="vm-card vm-stub">
        <p className="vm-label">{w.noteTitle}</p>
        <span className="vm-skel vm-skel--a" />
        <span className="vm-skel vm-skel--b" />
        <span className="vm-stub__new">{decision?.text}</span>
      </div>
      <svg className="vm-arrow" viewBox="0 0 24 46" width="24" height="46" fill="none" aria-hidden="true" focusable="false">
        <path className="vm-arrow__line" d="M12 45V10" pathLength={1} />
        <path className="vm-arrow__head" d="M6.5 15.5 12 9.5l5.5 6" />
      </svg>
      <div className="vm-card vm-wb">
        <div className="vm-wb__head">
          <ClaudeCodeLogo className="vm-wb__logo" width={16} height={16} />
          <p className="vm-wb__title">{w.title}</p>
        </div>
        <p className="vm-wb__tree">{w.tree}</p>
        <p className="vm-wb__line" style={idx(0)}>
          <span className="vm-wb__k">{w.changedLabel}</span>
          {w.changed}
        </p>
        <p className="vm-wb__line" style={idx(1)}>
          <span className="vm-wb__k">{w.nextLabel}</span>
          {w.next}
        </p>
      </div>
    </div>
  );
}

/** Your code never leaves: locked items stay on the machine; only the note's names and IDs travel out. */
export function TrustMock() {
  const t = TRUST_MOCK;
  return (
    <div className="vm-trust">
      <div className="vm-card vm-machine">
        <div className="vm-card__head">
          <MachineIcon />
          <p className="vm-label">{t.machine}</p>
        </div>
        <ul className="vm-locks">
          {t.locked.map((item, i) => (
            <li key={item.name} className="vm-lock" style={idx(i)}>
              <LockIcon />
              <span className="vm-lock__name">{item.name}</span>
              <span className="vm-lock__detail">{item.detail}</span>
            </li>
          ))}
        </ul>
        <p className="vm-badge vm-badge--stays">{t.staysTitle}</p>
      </div>

      <div className="vm-gate" aria-hidden="true">
        <span className="vm-gate__line" />
        <span className="vm-gate__valve">
          <ArrowRightIcon />
        </span>
      </div>

      <div className="vm-card vm-hypher">
        <div className="vm-card__head">
          <MarkGlyph />
          <p className="vm-label">{t.hypher}</p>
        </div>
        <ul className="vm-arrived">
          {t.travelling.map((item, i) => (
            <li key={item.kind} className="vm-chip vm-arrive" style={idx(i)}>
              <span className="vm-chip__kind">{item.kind}</span>
              {item.text}
            </li>
          ))}
        </ul>
        <p className="vm-badge vm-badge--leaves">{t.leavesTitle}</p>
      </div>
    </div>
  );
}

/** The handoff, beside the list: a brief that assembles one section per list item as the list reveals. */
export function BriefMock() {
  return (
    <div className="vm-card vm-brief">
      <div className="vm-brief__head">
        <MarkGlyph />
        <p className="vm-label">{BRIEF_MOCK.title}</p>
      </div>
      <ol className="vm-brief__sections">
        {BRIEF_MOCK.sections.map((section, i) => (
          <li key={section.title} className="vm-section" style={idx(i)}>
            <p className="vm-section__title">{section.title}</p>
            {section.lines.map((line) => (
              <p key={line.text} className="vm-section__text">
                {line.tag ? <span className={`vm-section__tag${line.pinned ? " vm-section__tag--pinned" : ""}`}>{line.tag}</span> : null}
                {line.text}
              </p>
            ))}
          </li>
        ))}
      </ol>
    </div>
  );
}
