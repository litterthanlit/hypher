import { Fragment } from "react";
import { LANDING_LOOP } from "./landingCopy";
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

/** The note, at reading size. Each line is beside who put it there. The changed decision has the bar an editor puts on a changed line. */
export function AnnotatedNote() {
  return (
    <div className="marketing-note" data-reveal>
      <p className="marketing-note__head">
        <span>{SAMPLE_NOTE.repository}</span>
        <span>{ILLUSTRATION_NOTE}</span>
      </p>
      <ol className="marketing-note__lines">
        {LANDING_LOOP.beats.map((beat) => {
          const { text, replaces, why } = SAMPLE_NOTE.lines[beat.line];
          return (
            <li key={beat.line} className={`marketing-note__row${replaces ? " marketing-note__row--changed" : ""}`} data-reveal={replaces ? "" : undefined}>
              <h3>{beat.title}</h3>
              <p className="marketing-note__line tw-text-pretty">
                {replaces ? (
                  <>
                    <del>
                      <span className="sr-only">Replaced: </span>
                      {replaces}
                    </del>{" "}
                    <ins>
                      {text} <span className="marketing-note__why">{why}</span>
                    </ins>
                  </>
                ) : (
                  <span className="marketing-note__text">{text}</span>
                )}
              </p>
              <p className="marketing-note__how tw-text-balance">
                <WithCommands text={beat.body} />
              </p>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
