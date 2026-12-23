import { Fragment, type CSSProperties, type ReactNode } from "react";
import { AgentMark } from "./agentLogos";
import { LANDING_LOOP } from "./landingCopy";
import { MarketingPhoto } from "./MarketingPhoto";
import { ILLUSTRATION_NOTE, SAMPLE_NOTE } from "./marketingVisuals";

const COMMAND = /([/$]hypher-[a-z]+|hypher status --last)/;

/** Text with its commands set apart, and never broken across two lines. */
export function WithCommands({ text }: { text: string }) {
  return text.split(COMMAND).map((part, i) =>
    COMMAND.test(part) ? (
      <code key={i} className="marketing-command">
        {part}
      </code>
    ) : (
      <Fragment key={i}>{part}</Fragment>
    ),
  );
}

const at = (i: number) => ({ "--i": i }) as CSSProperties;

/** The top of a small window: whose it is, and what was typed in it. */
function MockHead({ agent, command }: { agent: string; command: string }) {
  return (
    <p className="mock__head">
      <AgentMark name={agent} className="mock__mark" />
      {agent}
      <WithCommands text={command} />
    </p>
  );
}

const { constraint, decision, next } = SAMPLE_NOTE.lines;

/** What each step looks like, by the line of the note it is about. */
const MOCKS: Record<(typeof LANDING_LOOP.beats)[number]["line"], { photo: "rule" | "change" | "resume"; card: ReactNode }> = {
  constraint: {
    photo: "rule",
    card: (
      <>
        <p className="mock__label">Capture</p>
        <p className="mock__field">
          {constraint.text}
          <span className="mock__caret" />
        </p>
        <p className="mock__files">
          <span style={at(1)}>empty-state.png</span>
          <span style={at(2)}>chat-export.md</span>
        </p>
      </>
    ),
  },
  decision: {
    photo: "change",
    card: (
      <>
        <MockHead agent="Claude Code" command="/hypher-save" />
        <div className="mock__changed">
          <del>{decision.replaces}</del>
          <ins>{decision.text}</ins>
          <p className="mock__why">{decision.why}</p>
        </div>
      </>
    ),
  },
  next: {
    photo: "resume",
    card: (
      <>
        <MockHead agent="Codex CLI" command="$hypher-resume" />
        <dl className="mock__rows">
          {[
            ["Rule", constraint.text],
            ["Decision", decision.text],
            ["Next", next.text],
          ].map(([label, text], i) => (
            <div key={label} style={at(i + 1)}>
              <dt>{label}</dt>
              <dd>{text}</dd>
            </div>
          ))}
        </dl>
      </>
    ),
  },
};

/** Three steps, each a small window over a photograph. The pictures are decorative: the words under each say the same thing. */
export function NoteSteps() {
  return (
    <>
      <ol className="marketing-steps">
        {LANDING_LOOP.beats.map((beat) => {
          const { photo, card } = MOCKS[beat.line];
          return (
            <li key={beat.line} className="marketing-step" data-reveal>
              <div className="marketing-step__tile" aria-hidden="true">
                <MarketingPhoto where={photo} />
                <div className="mock">{card}</div>
              </div>
              <h3>{beat.title}</h3>
              <p className="tw-text-pretty">
                <WithCommands text={beat.body} />
              </p>
            </li>
          );
        })}
      </ol>
      <p className="marketing-steps__note">{ILLUSTRATION_NOTE}</p>
    </>
  );
}
