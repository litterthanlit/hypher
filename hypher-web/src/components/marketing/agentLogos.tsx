// Agent marks for the landing hero preview and the "Where it works" cards.
//
// Claude (Anthropic starburst in terracotta #D97757), ChatGPT / Codex (OpenAI
// hexagonal knot in currentColor), and Cursor (monochrome prism in currentColor)
// are the primary kit marks.
//
// Gemini, Grok, Muse, Copilot, and Windsurf are monochrome geometric marks in
// currentColor used in the hero's open-standards MCP preview ("via MCP"); they
// are not listed as tested doors in #doors or #support until tested.
//
// "Any other agent" (MCP / CLI): our open-protocol connector glyph — two
// interlocking diagonal arcs with symmetric terminal nodes on the 24x24 grid,
// drawn in currentColor.
//
// The marks are trademarks of their owners and do not imply endorsement.
// Every mark is decorative (aria-hidden); the surrounding text provides the
// accessible name.

import type { ReactNode, SVGProps } from "react";

/** Anthropic Claude starburst mark on a 24x24 viewBox. */
const CLAUDE_PATH =
  "M4.709 15.955l4.72-2.647.08-.23-.08-.128H9.2l-.79-.048-2.698-.073-2.339-.097-2.266-.122-.571-.121L0 11.784l.055-.352.48-.321.686.06 1.52.103 2.278.158 1.652.097 2.449.255h.389l.055-.157-.134-.098-.103-.097-2.358-1.596-2.552-1.688-1.336-.972-.724-.491-.364-.462-.158-1.008.656-.722.881.06.225.061.893.686 1.908 1.476 2.491 1.833.365.304.145-.103.019-.073-.164-.274-1.355-2.446-1.446-2.49-.644-1.032-.17-.619a2.97 2.97 0 01-.104-.729L6.283.134 6.696 0l.996.134.42.364.62 1.414 1.002 2.229 1.555 3.03.456.898.243.832.091.255h.158V9.01l.128-1.706.237-2.095.23-2.695.08-.76.376-.91.747-.492.584.28.48.685-.067.444-.286 1.851-.559 2.903-.364 1.942h.212l.243-.242.985-1.306 1.652-2.064.73-.82.85-.904.547-.431h1.033l.76 1.129-.34 1.166-1.064 1.347-.881 1.142-1.264 1.7-.79 1.36.073.11.188-.02 2.856-.606 1.543-.28 1.841-.315.833.388.091.395-.328.807-1.969.486-2.309.462-3.439.813-.042.03.049.061 1.549.146.662.036h1.622l3.02.225.79.522.474.638-.079.485-1.215.62-1.64-.389-3.829-.91-1.312-.329h-.182v.11l1.093 1.068 2.006 1.81 2.509 2.33.127.578-.322.455-.34-.049-2.205-1.657-.851-.747-1.926-1.62h-.128v.17l.444.649 2.345 3.521.122 1.08-.17.353-.608.213-.668-.122-1.374-1.925-1.415-2.167-1.143-1.943-.14.08-.674 7.254-.316.37-.729.28-.607-.461-.322-.747.322-1.476.389-1.924.315-1.53.286-1.9.17-.632-.012-.042-.14.018-1.434 1.967-2.18 2.945-1.726 1.845-.414.164-.717-.37.067-.662.401-.589 2.388-3.036 1.44-1.882.93-1.086-.006-.158h-.055L4.132 18.56l-1.13.146-.487-.456.061-.746.231-.243 1.908-1.312-.006.006z";

/** OpenAI / ChatGPT hexagonal blossom knot on a 24x24 viewBox. */
const CHATGPT_PATH =
  "M22.282 9.821a5.985 5.985 0 0 0-.516-4.91 6.046 6.046 0 0 0-6.51-2.9A6.065 6.065 0 0 0 4.981 4.18a5.985 5.985 0 0 0-3.998 2.9 6.046 6.046 0 0 0 .743 7.097 5.98 5.98 0 0 0 .51 4.911 6.051 6.051 0 0 0 6.515 2.9A5.985 5.985 0 0 0 13.26 24a6.056 6.056 0 0 0 5.772-4.206 5.99 5.99 0 0 0 3.997-2.9 6.056 6.056 0 0 0-.747-7.073zM13.26 22.43a4.476 4.476 0 0 1-2.876-1.04l.141-.081 4.779-2.758a.795.795 0 0 0 .392-.681v-6.737l2.02 1.168a.071.071 0 0 1 .038.052v5.583a4.504 4.504 0 0 1-4.494 4.494zM3.6 18.304a4.47 4.47 0 0 1-.535-3.014l.142.085 4.783 2.759a.771.771 0 0 0 .78 0l5.843-3.369v2.332a.08.08 0 0 1-.033.062L9.74 19.95a4.5 4.5 0 0 1-6.14-1.646zM2.34 7.896a4.485 4.485 0 0 1 2.366-1.973V11.6a.766.766 0 0 0 .388.676l5.815 3.355-2.02 1.168a.076.076 0 0 1-.071 0l-4.83-2.786A4.504 4.504 0 0 1 2.34 7.872zm16.597 3.855l-5.833-3.387L15.119 7.2a.076.076 0 0 1 .071 0l4.83 2.791a4.494 4.494 0 0 1-.676 8.105v-5.678a.79.79 0 0 0-.407-.667zm2.01-3.023l-.141-.085-4.774-2.782a.776.776 0 0 0-.785 0L9.409 9.23V6.897a.066.066 0 0 1 .028-.061l4.83-2.787a4.5 4.5 0 0 1 6.68 4.66zm-12.64 4.135l-2.02-1.164a.08.08 0 0 1-.038-.057V6.075a4.5 4.5 0 0 1 7.375-3.453l-.142.08L8.704 5.46a.795.795 0 0 0-.393.681zm1.097-2.365l2.602-1.5 2.607 1.5v2.999l-2.597 1.5-2.607-1.5Z";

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

/** Claude's terracotta. */
const CLAUDE_COLOUR = "#D97757";

export function ClaudeCodeLogo(props: MarkProps) {
  return (
    <Mark {...props}>
      <path d={CLAUDE_PATH} fill={CLAUDE_COLOUR} />
    </Mark>
  );
}

export function CodexLogo(props: MarkProps) {
  return (
    <Mark {...props}>
      <path d={CHATGPT_PATH} />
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

export function MuseLogo(props: MarkProps) {
  return (
    <Mark {...props}>
      <path
        d="M4.2 18.2V8.6C4.2 6.8 5.5 5.6 7.1 5.6C8.7 5.6 10.2 6.9 12 9.5C13.8 6.9 15.3 5.6 16.9 5.6C18.5 5.6 19.8 6.8 19.8 8.6V18.2"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="12" cy="14.6" r="1.45" />
    </Mark>
  );
}

export function CopilotLogo(props: MarkProps) {
  return (
    <Mark {...props}>
      <rect x="2.5" y="6.8" width="19" height="10.4" rx="5.2" fill="none" stroke="currentColor" strokeWidth="2" />
      <line x1="8.6" y1="10.4" x2="8.6" y2="13.6" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" />
      <line x1="15.4" y1="10.4" x2="15.4" y2="13.6" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" />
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
  Muse: MuseLogo,
  Copilot: CopilotLogo,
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
