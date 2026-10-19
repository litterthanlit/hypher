import { HYPHER_LOCKUP_MARK_PATH, HYPHER_LOCKUP_VIEWBOX, HYPHER_WORDMARK_PATHS } from "./hypherLockupPath";

/** The full lockup, the mark and the word "hypher", in one ink (the page's text colour: `currentColor`). Its box is its own; size it by height. */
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
      {HYPHER_WORDMARK_PATHS.map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}
