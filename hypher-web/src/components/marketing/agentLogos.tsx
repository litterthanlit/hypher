// Agent marks for the "Where it works" cards.
//
// Cursor, Claude Code and Codex: path data from @lobehub/icons-static-svg 1.95.1
// (MIT), monochrome `currentColor` marks on a 24x24 grid. The marks are
// trademarks of their owners and are used here only to show which agents
// Hypher works with. They do not imply endorsement.
//
// "Any other agent" has no brand mark. Its glyph is ours: a plug, two prongs over a
// body cut into scan-line bars, with a short cord, in the same 1-bit language as the
// rest of the page.
//
// Every mark is decorative (aria-hidden); the card shows the agent's name as text
// beside it, so the accessible name does not depend on the picture.

import type { ReactNode, SVGProps } from "react";

const CLAUDE_CODE_PATH =
  "M20.998 10.949H24v3.102h-3v3.028h-1.487V20H18v-2.921h-1.487V20H15v-2.921H9V20H7.488v-2.921H6V20H4.487v-2.921H3V14.05H0V10.95h3V5h17.998v5.949zM6 10.949h1.488V8.102H6v2.847zm10.51 0H18V8.102h-1.49v2.847z";

const CODEX_PATH =
  "M8.086.457a6.105 6.105 0 013.046-.415c1.333.153 2.521.72 3.564 1.7a.117.117 0 00.107.029c1.408-.346 2.762-.224 4.061.366l.063.03.154.076c1.357.703 2.33 1.77 2.918 3.198.278.679.418 1.388.421 2.126a5.655 5.655 0 01-.18 1.631.167.167 0 00.04.155 5.982 5.982 0 011.578 2.891c.385 1.901-.01 3.615-1.183 5.14l-.182.22a6.063 6.063 0 01-2.934 1.851.162.162 0 00-.108.102c-.255.736-.511 1.364-.987 1.992-1.199 1.582-2.962 2.462-4.948 2.451-1.583-.008-2.986-.587-4.21-1.736a.145.145 0 00-.14-.032c-.518.167-1.04.191-1.604.185a5.924 5.924 0 01-2.595-.622 6.058 6.058 0 01-2.146-1.781c-.203-.269-.404-.522-.551-.821a7.74 7.74 0 01-.495-1.283 6.11 6.11 0 01-.017-3.064.166.166 0 00.008-.074.115.115 0 00-.037-.064 5.958 5.958 0 01-1.38-2.202 5.196 5.196 0 01-.333-1.589 6.915 6.915 0 01.188-2.132c.45-1.484 1.309-2.648 2.577-3.493.282-.188.55-.334.802-.438.286-.12.573-.22.861-.304a.129.129 0 00.087-.087A6.016 6.016 0 015.635 2.31C6.315 1.464 7.132.846 8.086.457zm-.804 7.85a.848.848 0 00-1.473.842l1.694 2.965-1.688 2.848a.849.849 0 001.46.864l1.94-3.272a.849.849 0 00.007-.854l-1.94-3.393zm5.446 6.24a.849.849 0 000 1.695h4.848a.849.849 0 000-1.696h-4.848z";

const CURSOR_PATH =
  "M22.106 5.68L12.5.135a.998.998 0 00-.998 0L1.893 5.68a.84.84 0 00-.419.726v11.186c0 .3.16.577.42.727l9.607 5.547a.999.999 0 00.998 0l9.608-5.547a.84.84 0 00.42-.727V6.407a.84.84 0 00-.42-.726zm-.603 1.176L12.228 22.92c-.063.108-.228.064-.228-.061V12.34a.59.59 0 00-.295-.51l-9.11-5.26c-.107-.062-.063-.228.062-.228h18.55c.264 0 .428.286.296.514z";

/**
 * The plug, in whole units on the 24 grid and centred on x 12: x, y, width, height. Two prongs, then a body cut into
 * scan-line bars (every bar is 2 tall with a 1 gap, the last two narrower), then a short cord.
 */
const PLUG_RECTS: ReadonlyArray<readonly [number, number, number, number]> = [
  [7, 1, 3, 5],
  [14, 1, 3, 5],
  [4, 7, 16, 2],
  [4, 10, 16, 2],
  [4, 13, 16, 2],
  [6, 16, 12, 2],
  [11, 19, 2, 4],
];

type MarkProps = Omit<SVGProps<SVGSVGElement>, "children" | "viewBox">;

function Mark({ children, ...props }: MarkProps & { children: ReactNode }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false" {...props}>
      {children}
    </svg>
  );
}

export function ClaudeCodeLogo(props: MarkProps) {
  return (
    <Mark {...props}>
      <path fillRule="evenodd" clipRule="evenodd" d={CLAUDE_CODE_PATH} />
    </Mark>
  );
}

export function CodexLogo(props: MarkProps) {
  return (
    <Mark {...props}>
      <path fillRule="evenodd" clipRule="evenodd" d={CODEX_PATH} />
    </Mark>
  );
}

export function CursorLogo(props: MarkProps) {
  return (
    <Mark {...props}>
      <path fillRule="evenodd" d={CURSOR_PATH} />
    </Mark>
  );
}

export function PlugGlyph(props: MarkProps) {
  return (
    <Mark shapeRendering="crispEdges" {...props}>
      {PLUG_RECTS.map(([x, y, w, h]) => (
        <rect key={`${x}-${y}`} x={x} y={y} width={w} height={h} />
      ))}
    </Mark>
  );
}

const MARKS: Record<string, (props: MarkProps) => ReactNode> = {
  Cursor: CursorLogo,
  "Claude Code": ClaudeCodeLogo,
  "Codex CLI": CodexLogo,
  "Any other agent": PlugGlyph,
};

/** Names (as in LANDING_DOORS) that have a mark. */
export const AGENT_MARK_NAMES: readonly string[] = Object.keys(MARKS);

/** The mark for a door by its name, or nothing for a name we have no mark for. */
export function AgentMark({ name, ...props }: MarkProps & { name: string }) {
  const Component = MARKS[name];
  return Component ? <>{Component(props)}</> : null;
}
