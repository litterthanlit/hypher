// Official agent marks and GitHub mark for the landing hero preview and "Where it works" cards.
//
// Claude (Anthropic starburst in terracotta #D97757), ChatGPT / Codex (OpenAI hexagonal knot),
// and Cursor (prism) are the primary kit marks.
//
// Gemini (Google sparkle), Grok Bot (xAI singularity slash), Muse (Meta flowing M),
// Copilot (GitHub Copilot visor), and Windsurf (W-ribbon) are used in the hero's
// open-standards MCP preview ("via MCP"); they are not listed as tested doors in #doors
// or #support until tested.
//
// "Any other agent" (MCP / CLI): our open-protocol connector glyph — two interlocking
// diagonal arcs with symmetric terminal nodes on the 24x24 grid, drawn in currentColor.
//
// The marks are trademarks of their owners and do not imply endorsement.
// Every mark is decorative (aria-hidden); the surrounding text provides the accessible name.

import { useId, type ReactNode, type SVGProps } from "react";

/** Anthropic Claude starburst mark on a 24x24 viewBox. */
const CLAUDE_PATH =
  "M4.709 15.955l4.72-2.647.08-.23-.08-.128H9.2l-.79-.048-2.698-.073-2.339-.097-2.266-.122-.571-.121L0 11.784l.055-.352.48-.321.686.06 1.52.103 2.278.158 1.652.097 2.449.255h.389l.055-.157-.134-.098-.103-.097-2.358-1.596-2.552-1.688-1.336-.972-.724-.491-.364-.462-.158-1.008.656-.722.881.06.225.061.893.686 1.908 1.476 2.491 1.833.365.304.145-.103.019-.073-.164-.274-1.355-2.446-1.446-2.49-.644-1.032-.17-.619a2.97 2.97 0 01-.104-.729L6.283.134 6.696 0l.996.134.42.364.62 1.414 1.002 2.229 1.555 3.03.456.898.243.832.091.255h.158V9.01l.128-1.706.237-2.095.23-2.695.08-.76.376-.91.747-.492.584.28.48.685-.067.444-.286 1.851-.559 2.903-.364 1.942h.212l.243-.242.985-1.306 1.652-2.064.73-.82.85-.904.547-.431h1.033l.76 1.129-.34 1.166-1.064 1.347-.881 1.142-1.264 1.7-.79 1.36.073.11.188-.02 2.856-.606 1.543-.28 1.841-.315.833.388.091.395-.328.807-1.969.486-2.309.462-3.439.813-.042.03.049.061 1.549.146.662.036h1.622l3.02.225.79.522.474.638-.079.485-1.215.62-1.64-.389-3.829-.91-1.312-.329h-.182v.11l1.093 1.068 2.006 1.81 2.509 2.33.127.578-.322.455-.34-.049-2.205-1.657-.851-.747-1.926-1.62h-.128v.17l.444.649 2.345 3.521.122 1.08-.17.353-.608.213-.668-.122-1.374-1.925-1.415-2.167-1.143-1.943-.14.08-.674 7.254-.316.37-.729.28-.607-.461-.322-.747.322-1.476.389-1.924.315-1.53.286-1.9.17-.632-.012-.042-.14.018-1.434 1.967-2.18 2.945-1.726 1.845-.414.164-.717-.37.067-.662.401-.589 2.388-3.036 1.44-1.882.93-1.086-.006-.158h-.055L4.132 18.56l-1.13.146-.487-.456.061-.746.231-.243 1.908-1.312-.006.006z";

/** OpenAI / ChatGPT hexagonal blossom knot on a 24x24 viewBox. */
const CHATGPT_PATH =
  "M22.282 9.821a5.985 5.985 0 0 0-.516-4.91 6.046 6.046 0 0 0-6.51-2.9A6.065 6.065 0 0 0 4.981 4.18a5.985 5.985 0 0 0-3.998 2.9 6.046 6.046 0 0 0 .743 7.097 5.98 5.98 0 0 0 .51 4.911 6.051 6.051 0 0 0 6.515 2.9A5.985 5.985 0 0 0 13.26 24a6.056 6.056 0 0 0 5.772-4.206 5.99 5.99 0 0 0 3.997-2.9 6.056 6.056 0 0 0-.747-7.073zM13.26 22.43a4.476 4.476 0 0 1-2.876-1.04l.141-.081 4.779-2.758a.795.795 0 0 0 .392-.681v-6.737l2.02 1.168a.071.071 0 0 1 .038.052v5.583a4.504 4.504 0 0 1-4.494 4.494zM3.6 18.304a4.47 4.47 0 0 1-.535-3.014l.142.085 4.783 2.759a.771.771 0 0 0 .78 0l5.843-3.369v2.332a.08.08 0 0 1-.033.062L9.74 19.95a4.5 4.5 0 0 1-6.14-1.646zM2.34 7.896a4.485 4.485 0 0 1 2.366-1.973V11.6a.766.766 0 0 0 .388.676l5.815 3.355-2.02 1.168a.076.076 0 0 1-.071 0l-4.83-2.786A4.504 4.504 0 0 1 2.34 7.872zm16.597 3.855l-5.833-3.387L15.119 7.2a.076.076 0 0 1 .071 0l4.83 2.791a4.494 4.494 0 0 1-.676 8.105v-5.678a.79.79 0 0 0-.407-.667zm2.01-3.023l-.141-.085-4.774-2.782a.776.776 0 0 0-.785 0L9.409 9.23V6.897a.066.066 0 0 1 .028-.061l4.83-2.787a4.5 4.5 0 0 1 6.68 4.66zm-12.64 4.135l-2.02-1.164a.08.08 0 0 1-.038-.057V6.075a4.5 4.5 0 0 1 7.375-3.453l-.142.08L8.704 5.46a.795.795 0 0 0-.393.681zm1.097-2.365l2.602-1.5 2.607 1.5v2.999l-2.597 1.5-2.607-1.5Z";

/** Cursor monochrome prism on a 24x24 viewBox. */
const CURSOR_PATH =
  "M22.106 5.68L12.5.135a.998.998 0 00-.998 0L1.893 5.68a.84.84 0 00-.419.726v11.186c0 .3.16.577.42.727l9.607 5.547a.999.999 0 00.998 0l9.608-5.547a.84.84 0 00.42-.727V6.407a.84.84 0 00-.42-.726zm-.603 1.176L12.228 22.92c-.063.108-.228.064-.228-.061V12.34a.59.59 0 00-.295-.51l-9.11-5.26c-.107-.062-.063-.228.062-.228h18.55c.264 0 .428.286.296.514z";

/** Official Google Gemini rounded-tip 4-point star on a 296x298 viewBox. */
const GEMINI_PATH =
  "M141.201 4.886c2.282-6.17 11.042-6.071 13.184.148l5.985 17.37a184.004 184.004 0 0 0 111.257 113.049l19.304 6.997c6.143 2.227 6.156 10.91.02 13.155l-19.35 7.082a184.001 184.001 0 0 0-109.495 109.385l-7.573 20.629c-2.241 6.105-10.869 6.121-13.133.025l-7.908-21.296a184 184 0 0 0-109.02-108.658l-19.698-7.239c-6.102-2.243-6.118-10.867-.025-13.132l20.083-7.467A183.998 183.998 0 0 0 133.291 26.28l7.91-21.394Z";

/** Official Meta Muse flowing script M mark on a 24x24 viewBox. */
const MUSE_PATH =
  "M5.91 3.869C6.777 3.869 7.396 4.546 7.396 5.607 7.396 6.669 7.225 7.626 6.941 9.659 6.738 11.084 6.389 13.258 6.243 14.162 6.523 13.628 7.178 12.378 7.294 12.144 8.666 9.375 10.096 6.901 10.508 6.246 11.054 5.372 11.535 5.021 12.278 5.021 12.664 5.022 13.124 5.217 13.352 5.477 13.66 5.829 13.725 6.398 13.714 7.019 13.698 7.97 13.574 9.486 13.405 11.177 13.33 11.929 13.185 13.466 13.087 14.496 13.965 12.925 15.591 10.035 16.246 9.025 16.817 8.146 17.392 7.579 18.164 7.579 18.83 7.579 19.651 8.05 19.603 9.302 19.531 11.149 19.264 15.174 19.143 16.979 19.96 15.79 21.033 14.029 21.436 13.367 21.842 12.698 22.26 12.157 22.894 12.139 23.544 12.12 23.979 12.562 23.999 13.244 24.019 13.927 23.612 14.694 23.072 15.565 22.486 16.511 21.831 17.523 21.033 18.468 20.236 19.413 19.502 20.131 18.384 20.131 17.382 20.131 16.677 19.465 16.628 18.246 16.602 17.607 16.723 16.234 16.814 15.16 16.92 13.917 17.048 12.717 17.137 11.923 16.256 13.535 14.402 16.912 13.568 18.23 12.752 19.52 12.355 19.974 11.493 19.975 10.631 19.975 10.253 19.354 10.241 18.42 10.227 17.407 10.988 11.324 11.246 9.297 10.828 10.191 9.801 12.385 9.157 13.69 8.534 14.953 7.489 17.135 6.73 18.393 6.184 19.298 5.57 19.975 4.66 19.975 3.75 19.975 3.236 19.363 3.236 18.379 3.236 17.395 3.521 15.756 3.827 13.723 3.98 12.739 4.155 11.667 4.352 10.53 4.496 9.708 4.746 8.26 4.9 7.371 4.2 8.461 2.941 10.423 2.558 11.014 2.131 11.671 1.749 12.15 1.115 12.15 0.416 12.15 0 11.605 0 10.971 0 10.337 0.322 9.848 0.846 8.988 1.518 7.883 2.726 6.377 3.388 5.586 4.168 4.654 4.947 3.869 5.91 3.869Z";

/** Official GitHub Copilot goggles/visor mark on a 256x208 viewBox. */
const COPILOT_PATH =
  "M205.3 31.4c14 14.8 20 35.2 22.5 63.6 6.6 0 12.8 1.5 17 7.2l7.8 10.6c2.2 3 3.4 6.6 3.4 10.4v28.7a12 12 0 0 1-4.8 9.5C215.9 187.2 172.3 208 128 208c-49 0-98.2-28.3-123.2-46.6a12 12 0 0 1-4.8-9.5v-28.7c0-3.8 1.2-7.4 3.4-10.5l7.8-10.5c4.2-5.7 10.4-7.2 17-7.2 2.5-28.4 8.4-48.8 22.5-63.6C77.3 3.2 112.6 0 127.6 0h.4c14.7 0 50.4 2.9 77.3 31.4ZM128 78.7c-3 0-6.5.2-10.3.6a27.1 27.1 0 0 1-6 12.1 45 45 0 0 1-32 13c-6.8 0-13.9-1.5-19.7-5.2-5.5 1.9-10.8 4.5-11.2 11-.5 12.2-.6 24.5-.6 36.8 0 6.1 0 12.3-.2 18.5 0 3.6 2.2 6.9 5.5 8.4C79.9 185.9 105 192 128 192s48-6 74.5-18.1a9.4 9.4 0 0 0 5.5-8.4c.3-18.4 0-37-.8-55.3-.4-6.6-5.7-9.1-11.2-11-5.8 3.7-13 5.1-19.7 5.1a45 45 0 0 1-32-12.9 27.1 27.1 0 0 1-6-12.1c-3.4-.4-6.9-.5-10.3-.6Zm-27 44c5.8 0 10.5 4.6 10.5 10.4v19.2a10.4 10.4 0 0 1-20.8 0V133c0-5.8 4.6-10.4 10.4-10.4Zm53.4 0c5.8 0 10.4 4.6 10.4 10.4v19.2a10.4 10.4 0 0 1-20.8 0V133c0-5.8 4.7-10.4 10.4-10.4Zm-73-94.4c-11.2 1.1-20.6 4.8-25.4 10-10.4 11.3-8.2 40.1-2.2 46.2A31.2 31.2 0 0 0 75 91.7c6.8 0 19.6-1.5 30.1-12.2 4.7-4.5 7.5-15.7 7.2-27-.3-9.1-2.9-16.7-6.7-19.9-4.2-3.6-13.6-5.2-24.2-4.3Zm69 4.3c-3.8 3.2-6.4 10.8-6.7 19.9-.3 11.3 2.5 22.5 7.2 27a41.7 41.7 0 0 0 30 12.2c8.9 0 17-2.9 21.3-7.2 6-6.1 8.2-34.9-2.2-46.3-4.8-5-14.2-8.8-25.4-9.9-10.6-1-20 .7-24.2 4.3ZM128 56c-2.6 0-5.6.2-9 .5.4 1.7.5 3.7.7 5.7 0 1.5 0 3-.2 4.5 3.2-.3 6-.3 8.5-.3 2.6 0 5.3 0 8.5.3-.2-1.6-.2-3-.2-4.5.2-2 .3-4 .7-5.7-3.4-.3-6.4-.5-9-.5Z";

/** Official Windsurf flowing W-ribbon mark on a 1024x1024 viewBox. */
const WINDSURF_PATH =
  "M897.246 286.869H889.819C850.735 286.808 819.017 318.46 819.017 357.539V515.589C819.017 547.15 792.93 572.716 761.882 572.716C743.436 572.716 725.02 563.433 714.093 547.85L552.673 317.304C539.28 298.16 517.486 286.747 493.895 286.747C457.094 286.747 423.976 318.034 423.976 356.657V515.619C423.976 547.181 398.103 572.746 366.842 572.746C348.335 572.746 329.949 563.463 319.021 547.881L138.395 289.882C134.316 284.038 125.154 286.93 125.154 294.052V431.892C125.154 438.862 127.285 445.619 131.272 451.34L309.037 705.2C319.539 720.204 335.033 731.344 352.9 735.392C397.616 745.557 438.77 711.135 438.77 667.278V508.406C438.77 476.845 464.339 451.279 495.904 451.279H495.995C515.02 451.279 532.857 460.562 543.785 476.145L705.235 706.661C718.659 725.835 739.327 737.218 763.983 737.218C801.606 737.218 833.841 705.9 833.841 667.308V508.376C833.841 476.815 859.41 451.249 890.975 451.249H897.276C901.233 451.249 904.43 448.053 904.43 444.097V294.021C904.43 290.065 901.233 286.869 897.276 286.869H897.246Z";

/** Official GitHub Invertocat mark on a 16x16 viewBox. */
const GITHUB_PATH =
  "M8 0C3.58 0 0 3.58 0 8C0 11.54 2.29 14.53 5.47 15.59C5.87 15.66 6.02 15.42 6.02 15.21C6.02 15.02 6.01 14.39 6.01 13.72C4 14.09 3.48 13.23 3.32 12.78C3.23 12.55 2.84 11.84 2.5 11.65C2.22 11.5 1.82 11.13 2.49 11.12C3.12 11.11 3.57 11.7 3.72 11.94C4.44 13.15 5.59 12.81 6.05 12.6C6.12 12.08 6.33 11.73 6.56 11.53C4.78 11.33 2.92 10.64 2.92 7.58C2.92 6.71 3.23 5.99 3.74 5.43C3.66 5.23 3.38 4.41 3.82 3.31C3.82 3.31 4.49 3.1 6.02 4.13C6.66 3.95 7.34 3.86 8.02 3.86C8.7 3.86 9.38 3.95 10.02 4.13C11.55 3.09 12.22 3.31 12.22 3.31C12.66 4.41 12.38 5.23 12.3 5.43C12.81 5.99 13.12 6.7 13.12 7.58C13.12 10.65 11.25 11.33 9.47 11.53C9.76 11.78 10.01 12.26 10.01 13.01C10.01 14.08 10 14.94 10 15.21C10 15.42 10.15 15.67 10.55 15.59C13.71 14.53 16 11.53 16 8C16 3.58 12.42 0 8 0Z";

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

function Mark({ children, viewBox = "0 0 24 24", ...props }: MarkProps & { children: ReactNode; viewBox?: string }) {
  return (
    <svg viewBox={viewBox} fill="currentColor" aria-hidden="true" focusable="false" {...props}>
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
  const id = useId();
  return (
    <Mark viewBox="0 0 296 298" {...props}>
      <defs>
        <linearGradient id={id} x1="28" y1="26" x2="268" y2="272" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#4796E3" />
          <stop offset="52%" stopColor="#9177C7" />
          <stop offset="100%" stopColor="#CA6673" />
        </linearGradient>
      </defs>
      <path d={GEMINI_PATH} fill={`url(#${id})`} />
    </Mark>
  );
}

export function GrokLogo(props: MarkProps) {
  const baseId = useId();
  const clipId = `${baseId}-clip`;
  const gradId = `${baseId}-grad`;
  return (
    <Mark {...props}>
      <defs>
        <clipPath id={clipId}>
          <rect x="0" y="0" width="24" height="24" rx="5.4" />
        </clipPath>
        <radialGradient id={gradId} cx="58%" cy="56%" r="64%">
          <stop offset="0%" stopColor="#f5f5f5" />
          <stop offset="68%" stopColor="#d4d4d4" />
          <stop offset="100%" stopColor="#9c9c9c" />
        </radialGradient>
      </defs>
      <g clipPath={`url(#${clipId})`}>
        <rect x="0" y="0" width="24" height="24" fill="#151515" />
        <circle cx="9.5" cy="19.5" r="14.67" fill={`url(#${gradId})`} />
        <rect
          x="7.13"
          y="12.65"
          width="7.86"
          height="3.66"
          rx="1.83"
          fill="#0d0d0d"
          transform="rotate(54.9 11.06 14.48)"
        />
        <rect
          x="13.85"
          y="10.1"
          width="7.92"
          height="2.45"
          rx="1.22"
          fill="#0d0d0d"
          transform="rotate(54.3 17.81 11.33)"
        />
      </g>
    </Mark>
  );
}

export function MuseLogo(props: MarkProps) {
  const id = useId();
  return (
    <Mark {...props}>
      <defs>
        <linearGradient id={id} x1="22" y1="21" x2="3" y2="3" gradientUnits="userSpaceOnUse">
          <stop offset="15%" stopColor="#3B9EFF" />
          <stop offset="65%" stopColor="#0082FB" />
          <stop offset="100%" stopColor="#005CE6" />
        </linearGradient>
      </defs>
      <path d={MUSE_PATH} fill={`url(#${id})`} />
    </Mark>
  );
}

export function CopilotLogo(props: MarkProps) {
  return (
    <Mark viewBox="0 0 256 208" {...props}>
      <path d={COPILOT_PATH} />
    </Mark>
  );
}

export function WindsurfLogo(props: MarkProps) {
  return (
    <Mark viewBox="0 0 1024 1024" {...props}>
      <path d={WINDSURF_PATH} />
    </Mark>
  );
}

export function GitHubLogo(props: MarkProps) {
  return (
    <Mark viewBox="0 0 16 16" {...props}>
      <path fillRule="evenodd" clipRule="evenodd" d={GITHUB_PATH} />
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
  return Component ? <Component {...props} /> : null;
}
