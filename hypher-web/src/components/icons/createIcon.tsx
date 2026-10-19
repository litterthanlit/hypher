import { createElement, type SVGProps } from "react";

/** From this rendered size up, an icon uses its 24 drawing when it has one. See docs/icons.md. */
export const LARGE_GRID_MIN = 22;

/** One shape of a drawing. Attribute names are the SVG ones (`cx`, `d`, `fill`, ...). */
export type IconNode = readonly [
  tag: "path" | "circle" | "rect" | "line" | "polyline",
  attrs: Record<string, string | number>,
];

export type IconProps = Omit<SVGProps<SVGSVGElement>, "children" | "strokeWidth" | "width" | "height" | "viewBox"> & {
  /** Rendered width and height in px. Also picks the grid. Defaults to 16. */
  size?: number;
  /** Set only for an icon that carries meaning on its own; otherwise the icon is decorative. */
  label?: string;
};

type Grid = 16 | 24;

/** One stroke width per grid, in that grid's own units. */
const STROKE_WIDTH: Record<Grid, number> = { 16: 1.25, 24: 1.5 };

function exportName(name: string) {
  return `${name.split("-").map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join("")}Icon`;
}

/**
 * Builds the component for one icon. `generated.tsx` calls this once per
 * drawing set; nothing else should.
 */
export function createIcon(name: string, drawings: { 16: readonly IconNode[]; 24?: readonly IconNode[] }) {
  function Icon({ size = 16, label, ...rest }: IconProps) {
    const large = size >= LARGE_GRID_MIN ? drawings[24] : undefined;
    const grid: Grid = large ? 24 : 16;
    const nodes = large ?? drawings[16];
    const accessibility = label
      ? { role: "img", "aria-label": label }
      : { "aria-hidden": true, focusable: false };

    return (
      <svg
        {...rest}
        width={size}
        height={size}
        viewBox={`0 0 ${grid} ${grid}`}
        fill="none"
        stroke="currentColor"
        strokeWidth={STROKE_WIDTH[grid]}
        strokeLinecap="round"
        strokeLinejoin="round"
        data-icon={name}
        {...accessibility}
      >
        {nodes.map(([tag, attrs], index) => createElement(tag, { key: `${tag}-${index}`, ...attrs }))}
      </svg>
    );
  }
  Icon.displayName = exportName(name);
  return Icon;
}
