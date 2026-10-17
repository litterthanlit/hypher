import { HYPHER_MARK_PATH, HYPHER_MARK_VIEWBOX } from "../hypherMarkPath";
import { BRIDGE, GLOW_PASSES, MARK_BOX, MOUTH, PALETTE, PHOTOS, RGB, TUNNEL, photoRect, stillFrame, type Side, type StreakFrame } from "./warpField";

// The still frame of the hero "Warp": the field at time 0, drawn as plain SVG. It is what the server sends, what a
// visitor with no script sees, and exactly what a visitor with reduced motion sees; with script and motion the canvas
// (warpCanvas.ts) fades in over it, starting from this very frame. It is the real thing, not a placeholder: the photos
// cut to the blocks, the dark bridge with the streaks that are in flight at time 0 (a long ember one among them), and
// the specks. Light adds up (`mix-blend-mode: plus-lighter`, in the stylesheet), as it does on the canvas.
//
// One <clipPath> cuts everything to the supplied mark, so the outline is the mark's, exactly.

const FRAME = stillFrame();

/** What goes into the markup: rounded, so the server and the client write the same thing. */
const n = (value: number) => Math.round(value * 100) / 100;

const rgb = (channels: readonly number[]) => `rgb(${channels[0]} ${channels[1]} ${channels[2]})`;

/** A streak's gradient runs from its tail, where it is nothing, to its head, where it is brightest. */
function Gradient({ id, streak, colour, stops }: { id: string; streak: StreakFrame; colour: readonly number[]; stops: readonly (readonly [number, number])[] }) {
  return (
    <linearGradient id={id} gradientUnits="userSpaceOnUse" x1={n(streak.tail.x)} y1={n(streak.tail.y)} x2={n(streak.head.x)} y2={n(streak.head.y)}>
      {stops.map(([offset, opacity]) => (
        <stop key={offset} offset={offset} stopColor={rgb(colour)} stopOpacity={opacity} />
      ))}
    </linearGradient>
  );
}

/** A head's small bright point: white at the middle, the halo's colour around it, nothing at the edge. */
function Spark({ id, core, halo }: { id: string; core: readonly number[]; halo: readonly number[] }) {
  return (
    <radialGradient id={id}>
      <stop offset={0} stopColor={rgb(core)} stopOpacity={0.8} />
      <stop offset={0.3} stopColor={rgb(halo)} stopOpacity={0.28} />
      <stop offset={1} stopColor={rgb(halo)} stopOpacity={0} />
    </radialGradient>
  );
}

const HALO_STOPS = [[0, 0], [0.45, 0.4], [1, 1]] as const;
const CORE_STOPS = [[0, 0], [0.5, 0.38], [0.92, 1], [1, 1]] as const;

function Streak({ streak }: { streak: StreakFrame }) {
  const ember = streak.tone === "ember";
  const halo = ember ? RGB.ember : RGB.halo;
  const core = ember ? RGB.emberCore : RGB.white;
  const id = `wp-s${streak.id}`;
  const d = `M${n(streak.tail.x)} ${n(streak.tail.y)}Q${n(streak.control.x)} ${n(streak.control.y)} ${n(streak.head.x)} ${n(streak.head.y)}`;
  const w = streak.width;
  return (
    <g className="wp-streak" data-tone={streak.tone}>
      <Gradient id={`${id}h`} streak={streak} colour={halo} stops={HALO_STOPS} />
      <Gradient id={`${id}c`} streak={streak} colour={core} stops={CORE_STOPS} />
      {GLOW_PASSES.map((pass) => (
        <path key={pass.scale} d={d} stroke={`url(#${id}h)`} strokeWidth={n(w * pass.scale)} opacity={n(streak.intensity * pass.alpha)} strokeLinecap="round" />
      ))}
      <path d={d} stroke={`url(#${id}c)`} strokeWidth={n(w)} opacity={n(streak.intensity)} strokeLinecap="round" />
      <circle cx={n(streak.head.x)} cy={n(streak.head.y)} r={n(w * 3.8)} fill={`url(#wp-spark-${ember ? "ember" : "ink"})`} opacity={n(streak.intensity * 0.8)} />
    </g>
  );
}

/** A photo, cut to its block and drawn where the drift has it at time 0. */
function Photo({ side }: { side: Side }) {
  const rect = photoRect(side, FRAME.time);
  return (
    <g clipPath={`url(#wp-${side})`}>
      <rect className="wp-milk" x={side === "left" ? -2 : MOUTH.right} y={-2} width={side === "left" ? MOUTH.left + 2 : MARK_BOX.width + 2 - MOUTH.right} height={MARK_BOX.height + 4} />
      <image href={PHOTOS[side].small} x={n(rect.x)} y={n(rect.y)} width={n(rect.size)} height={n(rect.size)} preserveAspectRatio="none" />
    </g>
  );
}

export function WarpStill() {
  return (
    <svg className="wp-still" viewBox={HYPHER_MARK_VIEWBOX} focusable="false">
      <defs>
        <clipPath id="wp-mark">
          <path d={HYPHER_MARK_PATH} />
        </clipPath>
        <clipPath id="wp-left">
          <rect x={-2} y={-2} width={MOUTH.left + 2} height={MARK_BOX.height + 4} />
        </clipPath>
        <clipPath id="wp-right">
          <rect x={MOUTH.right} y={-2} width={MARK_BOX.width + 2 - MOUTH.right} height={MARK_BOX.height + 4} />
        </clipPath>
        <linearGradient id="wp-tunnel" gradientUnits="userSpaceOnUse" x1={0} y1={BRIDGE.y - 4} x2={0} y2={BRIDGE.y + BRIDGE.height + 4}>
          <stop offset={0} stopColor={PALETTE.tunnelEdge} />
          <stop offset={0.5} stopColor={PALETTE.tunnelMiddle} />
          <stop offset={1} stopColor={PALETTE.tunnelEdge} />
        </linearGradient>
        <radialGradient id="wp-axis">
          <stop offset={0} stopColor={rgb(RGB.halo)} stopOpacity={TUNNEL.axis.alpha} />
          <stop offset={1} stopColor={rgb(RGB.halo)} stopOpacity={0} />
        </radialGradient>
        <linearGradient id="wp-mouth-left">
          <stop offset={0} stopColor={rgb(RGB.halo)} stopOpacity={TUNNEL.mouth.left} />
          <stop offset={1} stopColor={rgb(RGB.halo)} stopOpacity={0} />
        </linearGradient>
        <linearGradient id="wp-mouth-right">
          <stop offset={0} stopColor={rgb(RGB.halo)} stopOpacity={0} />
          <stop offset={1} stopColor={rgb(RGB.halo)} stopOpacity={TUNNEL.mouth.right} />
        </linearGradient>
        <Spark id="wp-spark-ink" core={RGB.white} halo={RGB.halo} />
        <Spark id="wp-spark-ember" core={RGB.emberCore} halo={RGB.ember} />
      </defs>
      <g clipPath="url(#wp-mark)">
        <rect x={MOUTH.left - 2} y={-2} width={BRIDGE.width + 4} height={MARK_BOX.height + 4} fill="url(#wp-tunnel)" />
        <ellipse cx={(MOUTH.left + MOUTH.right) / 2} cy={BRIDGE.y + BRIDGE.height / 2} rx={TUNNEL.axis.reachX} ry={TUNNEL.axis.reachY} fill="url(#wp-axis)" />
        <rect x={MOUTH.left} y={BRIDGE.y - 4} width={TUNNEL.mouth.reach} height={BRIDGE.height + 8} fill="url(#wp-mouth-left)" />
        <rect x={MOUTH.right - TUNNEL.mouth.reach} y={BRIDGE.y - 4} width={TUNNEL.mouth.reach} height={BRIDGE.height + 8} fill="url(#wp-mouth-right)" />
        <g className="wp-light" fill="none">
          {FRAME.streaks
            .filter((streak) => streak.length > 1)
            .map((streak) => (
              <Streak key={streak.id} streak={streak} />
            ))}
        </g>
        <Photo side="left" />
        <Photo side="right" />
        <g className="wp-specks">
          {FRAME.specks.map((speck) => (
            <circle
              key={`${speck.id}${speck.side}`}
              cx={n(speck.x)}
              cy={n(speck.y)}
              r={0.6}
              fill={speck.tone === "ember" ? PALETTE.ember : PALETTE.ink}
              opacity={n(speck.alpha)}
            />
          ))}
        </g>
      </g>
    </svg>
  );
}
