// Agent marks for the landing hero preview and the "Where it works" cards.
//
// Cursor, Claude Code and Codex: path data from @lobehub/icons-static-svg 1.95.1
// (MIT) on a 24x24 grid, in each brand's own colours: Claude Code's mark in
// Claude's terracotta, Codex's in its white tile with the violet-to-blue
// gradient (the package's `-color` variants). Cursor's mark is monochrome by
// design, so it stays `currentColor`, in ink.
//
// Gemini, Grok and Windsurf: monochrome geometric marks in `currentColor` used
// only in the hero's open-standards MCP preview ("via MCP"); they are not
// listed as tested doors in #doors or #support until tested.
//
// "Any other agent" (MCP / CLI): our open-protocol connector glyph — two
// interlocking diagonal arcs with symmetric terminal nodes on the 24x24 grid,
// drawn in `currentColor`.
//
// The marks are trademarks of their owners and do not imply endorsement.
// Every mark is decorative (aria-hidden); the surrounding text provides the
// accessible name.

import { useId, type ReactNode, type SVGProps } from "react";

const CLAUDE_CODE_PATH =
  "M20.998 10.949H24v3.102h-3v3.028h-1.487V20H18v-2.921h-1.487V20H15v-2.921H9V20H7.488v-2.921H6V20H4.487v-2.921H3V14.05H0V10.95h3V5h17.998v5.949zM6 10.949h1.488V8.102H6v2.847zm10.51 0H18V8.102h-1.49v2.847z";

/** Codex's tile and its mark, from the package's `codex-color` variant. */
const CODEX_TILE_PATH =
  "M19.503 0H4.496A4.496 4.496 0 000 4.496v15.007A4.496 4.496 0 004.496 24h15.007A4.496 4.496 0 0024 19.503V4.496A4.496 4.496 0 0019.503 0z";

const CODEX_COLOUR_PATH =
  "M9.064 3.344a4.578 4.578 0 012.285-.312c1 .115 1.891.54 2.673 1.275.01.01.024.017.037.021a.09.09 0 00.043 0 4.55 4.55 0 013.046.275l.047.022.116.057a4.581 4.581 0 012.188 2.399c.209.51.313 1.041.315 1.595a4.24 4.24 0 01-.134 1.223.123.123 0 00.03.115c.594.607.988 1.33 1.183 2.17.289 1.425-.007 2.71-.887 3.854l-.136.166a4.548 4.548 0 01-2.201 1.388.123.123 0 00-.081.076c-.191.551-.383 1.023-.74 1.494-.9 1.187-2.222 1.846-3.711 1.838-1.187-.006-2.239-.44-3.157-1.302a.107.107 0 00-.105-.024c-.388.125-.78.143-1.204.138a4.441 4.441 0 01-1.945-.466 4.544 4.544 0 01-1.61-1.335c-.152-.202-.303-.392-.414-.617a5.81 5.81 0 01-.37-.961 4.582 4.582 0 01-.014-2.298.124.124 0 00.006-.056.085.085 0 00-.027-.048 4.467 4.467 0 01-1.034-1.651 3.896 3.896 0 01-.251-1.192 5.189 5.189 0 01.141-1.6c.337-1.112.982-1.985 1.933-2.618.212-.141.413-.251.601-.33.215-.089.43-.164.646-.227a.098.098 0 00.065-.066 4.51 4.51 0 01.829-1.615 4.535 4.535 0 011.837-1.388zm3.482 10.565a.637.637 0 000 1.272h3.636a.637.637 0 100-1.272h-3.636zM8.462 9.23a.637.637 0 00-1.106.631l1.272 2.224-1.266 2.136a.636.636 0 101.095.649l1.454-2.455a.636.636 0 00.005-.64L8.462 9.23z";

/** The mark's gradient, top to bottom: violet to blue. */
const CODEX_GRADIENT = [
  ["0", "#B1A7FF"],
  [".5", "#7A9DFF"],
  ["1", "#3941FF"],
] as const;

const CURSOR_PATH =
  "M22.106 5.68L12.5.135a.998.998 0 00-.998 0L1.893 5.68a.84.84 0 00-.419.726v11.186c0 .3.16.577.42.727l9.607 5.547a.999.999 0 00.998 0l9.608-5.547a.84.84 0 00.42-.727V6.407a.84.84 0 00-.42-.726zm-.603 1.176L12.228 22.92c-.063.108-.228.064-.228-.061V12.34a.59.59 0 00-.295-.51l-9.11-5.26c-.107-.062-.063-.228.062-.228h18.55c.264 0 .428.286.296.514z";

/** Four-point astroid star on the 24x24 grid. */
const GEMINI_PATH = "M12 1.5C12 7.3 7.3 12 1.5 12C7.3 12 12 16.7 12 22.5C12 16.7 16.7 12 22.5 12C16.7 12 12 7.3 12 1.5Z";

/** Interlocking diagonal protocol connector arcs + symmetric terminal nodes on the 24x24 grid. */
const MCP_BRIDGE_PATHS = [
  "M4.5 15.5L12.5 7.5A3.54 3.54 0 0 1 17.5 12.5L12.5 17.5",
  "M19.5 8.5L11.5 16.5A3.54 3.54 0 0 1 6.5 11.5L11.5 6.5",
] as const;

const MCP_BRIDGE_NODES: ReadonlyArray<readonly [number, number]> = [
  [4.5, 15.5],
  [19.5, 8.5],
];

type MarkProps = Omit<SVGProps<SVGSVGElement>, "children" | "viewBox">;

function Mark({ children, ...props }: MarkProps & { children: ReactNode }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false" {...props}>
      {children}
    </svg>
  );
}

/** Claude's terracotta, as in the package's `claudecode-color` mark. */
const CLAUDE_CODE_COLOUR = "#D97757";

export function ClaudeCodeLogo(props: MarkProps) {
  return (
    <Mark {...props}>
      <path fillRule="evenodd" clipRule="evenodd" d={CLAUDE_CODE_PATH} fill={CLAUDE_CODE_COLOUR} />
    </Mark>
  );
}

export function CodexLogo(props: MarkProps) {
  // The gradient's id is unique to this instance, so two marks on a page never share one.
  const gradient = `codex-${useId().replace(/:/g, "")}`;
  return (
    <Mark {...props}>
      <defs>
        <linearGradient id={gradient} gradientUnits="userSpaceOnUse" x1="12" x2="12" y1="3" y2="21">
          {CODEX_GRADIENT.map(([offset, colour]) => (
            <stop key={offset} offset={offset} stopColor={colour} />
          ))}
        </linearGradient>
      </defs>
      <path d={CODEX_TILE_PATH} fill="#fff" />
      <path d={CODEX_COLOUR_PATH} fill={`url(#${gradient})`} />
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

export function GeminiLogo(props: MarkProps) {
  return (
    <Mark {...props}>
      <path d={GEMINI_PATH} />
    </Mark>
  );
}

export function GrokLogo(props: MarkProps) {
  return (
    <Mark {...props}>
      <path d="M18.4 6.6A8.4 8.4 0 1 0 19.7 15.5" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" />
      <path d="M4.5 19.5L19.5 4.5" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
    </Mark>
  );
}

export function WindsurfLogo(props: MarkProps) {
  return (
    <Mark {...props}>
      <path
        d="M3.2 16.4C6.2 16.4 7.2 8 10.2 8C12.6 8 12.6 15.6 14.9 15.6C17.4 15.6 18 7.6 20.8 7.6"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Mark>
  );
}

/** Redesigned open-protocol MCP connector glyph: two interlocking diagonal arcs and symmetric terminal nodes. */
export function PlugGlyph(props: MarkProps) {
  return (
    <Mark {...props}>
      {MCP_BRIDGE_PATHS.map((d) => (
        <path key={d} d={d} fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
      ))}
      {MCP_BRIDGE_NODES.map(([cx, cy]) => (
        <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r="1.65" />
      ))}
    </Mark>
  );
}

const MARKS: Record<string, (props: MarkProps) => ReactNode> = {
  Cursor: CursorLogo,
  "Claude Code": ClaudeCodeLogo,
  "Codex CLI": CodexLogo,
  Gemini: GeminiLogo,
  Grok: GrokLogo,
  Windsurf: WindsurfLogo,
  "Any other agent": PlugGlyph,
};

/** Every agent name registered in AgentMark. */
export const AGENT_MARK_NAMES: readonly string[] = Object.keys(MARKS);

export type AgentMarkName = keyof typeof MARKS;

/** The mark for a door or MCP agent by its name, or nothing for a name we have no mark for. */
export function AgentMark({ name, ...props }: MarkProps & { name: string }) {
  const Component = MARKS[name];
  return Component ? <>{Component(props)}</> : null;
}
