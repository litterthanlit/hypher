import { HYPHER_LOCKUP_MARK_PATH, HYPHER_LOCKUP_VIEWBOX, HYPHER_WORDMARK_PATHS } from "./hypherLockupPath";

/**
 * The full lockup, the mark and the word "hypher", in two inks: the mark's is `--lockup-mark` and the word's is `--lockup-word`, both
 * set in CSS on `.hypher-lockup` (the owner's: a dark grey mark and a black word) and both falling back to the page's text colour
 * (`currentColor`). A header over a dark photo re-inks them; nothing is drawn in a colour of its own here. Its box is its own; size it
 * by height.
 */
export function HypherLockup({ className = "" }: { className?: string }) {
  return (
    <svg
      className={`hypher-lockup${className ? ` ${className}` : ""}`}
      viewBox={HYPHER_LOCKUP_VIEWBOX}
      fill="currentColor"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden
      focusable="false"
    >
      <path className="hypher-lockup__mark" d={HYPHER_LOCKUP_MARK_PATH} />
      <g className="hypher-lockup__word">
        {HYPHER_WORDMARK_PATHS.map((d) => (
          <path key={d} d={d} />
        ))}
      </g>
    </svg>
  );
}
