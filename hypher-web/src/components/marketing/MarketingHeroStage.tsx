"use client";

import { useCallback, useEffect, useState, type CSSProperties } from "react";
import { AgentMark } from "./agentLogos";
import {
  AMBIENT_PACE,
  ITEM_RUN,
  POSE_MS,
  LOOP_MS,
  STAGGER_MS,
  ambientDelayMs,
  ambientName,
  conduitCss,
  sharedDelayMs,
  itemDelayMs,
} from "./conduitMotion";
import {
  LAYOUTS,
  LABEL_HEIGHT,
  HAZE,
  RIBBONS,
  ambientFor,
  buildScene,
  crescentPath,
  type LayoutSpec,
  type Point,
  type Scene,
  type StreamSpec,
} from "./conduitGeometry";
import { MARK_CLIPS, MARK_STAGE } from "./hypherMarkMorph";
import { AGENTS, DEMO_DIRECTIONS, heroIllustrationDescription } from "./marketingHeroDemo";

// The hero's illustration: "Conduit". One agent passes what it knows through Hypher to the other, as light,
// in a loop that never stops and never shows a seam. On the left, Claude Code (its node, its name, and
// /hypher-save); on the right, Codex CLI (and $hypher-resume); between them the Hypher mark, filled with
// long-exposure light. Ribbons of light stream into the mark and fan out of it. Four small chips ride the
// stream, one behind another: each leaves as a hot point, crystallises into a crisp chip near the mark, is
// drawn into it (the mark pulses once, softly), and comes out the far side, lands beside Codex and fades.
//
// It is all CSS (globals.css, `.cd`): transform, opacity, clip-path and static SVG and gradients. The timetable
// and the shape of the stream live in conduitMotion.ts and conduitGeometry.ts, which also generate the
// keyframes (one <style>, below). This component only sets what the CSS reads, and decides whether anything
// moves: there is no frame loop, no timer and no measuring. Off screen, in a background tab, paused or with
// reduced motion every animation is paused (`data-running="false"`), and the stage costs nothing.
//
// With no script, or with reduced motion, nothing moves: every animation is paused at the loop's POSE, a
// composed frame of the real thing. The animation is decoration, so it is hidden from assistive technology
// and replaced by one static description.

const CSS_KEYFRAMES = conduitCss();

const [DIRECTION] = DEMO_DIRECTIONS;
const FROM = AGENTS[DIRECTION.from];
const TO = AGENTS[DIRECTION.to];
const DESCRIPTION = heroIllustrationDescription(DIRECTION.from, DIRECTION.to);

const px = (n: number) => `${n}px`;
const ms = (n: number) => `${Math.round(n * 10) / 10}ms`;
const at = (point: Point): CSSProperties => ({ left: px(point.x), top: px(point.y) });
const delayed = (n: number): CSSProperties => ({ animationDelay: ms(n) });

/** The stage's own timetable, as custom properties: the CSS never repeats a duration. */
const STAGE_VARS = {
  "--orb-clip": MARK_CLIPS.orb,
  "--mark-clip": MARK_CLIPS.mark,
  "--cd-pose": ms(POSE_MS),
  "--cd-loop": ms(LOOP_MS),
  "--cd-stagger": ms(STAGGER_MS),
  "--cd-swift": ms(AMBIENT_PACE.swift.periodMs),
  "--box-w": px(MARK_STAGE.width),
  "--box-h": px(MARK_STAGE.height),
} as CSSProperties;

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setReduced(media.matches);
    sync();
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, []);
  return reduced;
}

/** False while the tab is in the background: nothing should run there. */
function usePageVisible(): boolean {
  const [visible, setVisible] = useState(true);
  useEffect(() => {
    const sync = () => setVisible(document.visibilityState !== "hidden");
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => document.removeEventListener("visibilitychange", sync);
  }, []);
  return visible;
}

type Tone = "hot" | "cool";

function Comet({ tone, style }: { tone: Tone; style: CSSProperties }) {
  return (
    <div className="cd-run" data-tone={tone} style={style}>
      <i className="cd-tail" />
      <i className="cd-head" />
    </div>
  );
}

const TONES = ["cool", "deep", "pale", "hot", "dark"] as const;

/** One stream: its ribbons (static crescents), the ambient light that runs along them, and the sparks that carry the chips. */
function Stream({ scene, side }: { scene: Scene; side: "a" | "b" }) {
  const { layout, items } = scene;
  const stream: StreamSpec = scene.streams[side];
  const reach = Math.ceil(Math.max(...RIBBONS.map((r) => Math.abs(r.h) + r.half)) * layout.spread) + 12;
  const prefix = `cd-${layout.id}-${side}`;
  // Stream B reads the same gradients backwards: the hot end is at the mark, which is where it starts.
  const flip = side === "b";
  const lane = (h: number) => ({ "--hk": h }) as CSSProperties;

  return (
    <div
      className={`cd-lane cd-lane--${side}`}
      style={{ ...at(stream.origin), rotate: `${layout.frame}deg`, "--lk": stream.length } as CSSProperties}
    >
      <svg
        className="cd-haze"
        width={stream.length}
        height={reach * 2}
        viewBox={`0 ${-reach} ${stream.length} ${reach * 2}`}
        style={{ top: px(-reach) }}
        focusable="false"
      >
        {HAZE.map((ribbon, index) => (
          <path
            key={index}
            d={crescentPath(stream.curve, stream.length, ribbon.h * layout.spread, ribbon.half * layout.spread)}
            fill={`url(#${prefix}-${ribbon.tone})`}
            opacity={ribbon.alpha}
          />
        ))}
      </svg>
      <svg
        className="cd-ribbons"
        width={stream.length}
        height={reach * 2}
        viewBox={`0 ${-reach} ${stream.length} ${reach * 2}`}
        style={{ top: px(-reach) }}
        focusable="false"
      >
        <defs>
          {TONES.map((tone) => (
            <linearGradient key={tone} id={`${prefix}-${tone}`} x1={flip ? 1 : 0} x2={flip ? 0 : 1} y1={0} y2={0}>
              {GRADIENT_STOPS[tone].map(([offset, color]) => (
                <stop key={offset} offset={offset} stopColor={color} />
              ))}
            </linearGradient>
          ))}
          <linearGradient id={`${prefix}-thread`} x1={flip ? 1 : 0} x2={flip ? 0 : 1} y1={0} y2={0}>
            {GRADIENT_STOPS.thread.map(([offset, color]) => (
              <stop key={offset} offset={offset} stopColor={color} />
            ))}
          </linearGradient>
        </defs>
        {RIBBONS.map((ribbon, index) => {
          const h = ribbon.h * layout.spread;
          const half = ribbon.half * (0.55 + 0.45 * layout.spread);
          return (
            <g key={index} opacity={ribbon.alpha}>
              <path d={crescentPath(stream.curve, stream.length, h, half)} fill={`url(#${prefix}-${ribbon.tone})`} />
              {ribbon.tone === "dark" ? null : (
                <path d={crescentPath(stream.curve, stream.length, h, half * 0.34)} fill={`url(#${prefix}-thread)`} />
              )}
            </g>
          );
        })}
      </svg>

      {ambientFor(layout, side).map((comet, index) => {
        const run = ambientName(side, comet.pace, comet.slot);
        return (
          <Comet
            key={`amb-${index}`}
            tone="cool"
            style={
              {
                ...lane(comet.h),
                "--tail": px(comet.tail),
                "--run": run,
                "--tail-run": `${run}-tail`,
                "--dur": ms(AMBIENT_PACE[comet.pace].periodMs),
                ...delayed(ambientDelayMs(comet.pace, comet.step)),
              } as CSSProperties
            }
          />
        );
      })}

      {items.map((item, index) => (
        <Comet
          key={`spark-${index}`}
          tone="hot"
          style={
            {
              ...lane(item.h),
              "--tail": px(190),
              "--run": ITEM_RUN[side],
              "--tail-run": `${ITEM_RUN[side]}-tail`,
              "--dur": ms(LOOP_MS),
              ...delayed(itemDelayMs(index)),
            } as CSSProperties
          }
        />
      ))}
    </div>
  );
}

/** Where a gradient steps: (offset, colour). Along a stream; the hot end is the mark's. */
const GRADIENT_STOPS: Record<(typeof TONES)[number] | "thread", ReadonlyArray<readonly [string, string]>> = {
  cool: [
    ["0", "rgba(71,131,172,0)"],
    ["0.22", "rgba(71,131,172,0.62)"],
    ["0.66", "rgba(104,143,179,0.9)"],
    ["0.94", "rgba(214,229,233,0.95)"],
    ["1", "rgba(255,246,236,0.95)"],
  ],
  deep: [
    ["0", "rgba(51,83,104,0)"],
    ["0.25", "rgba(51,83,104,0.55)"],
    ["0.74", "rgba(64,119,154,0.85)"],
    ["1", "rgba(156,196,215,0.85)"],
  ],
  pale: [
    ["0", "rgba(156,196,215,0)"],
    ["0.26", "rgba(156,196,215,0.62)"],
    ["0.64", "rgba(214,229,233,0.95)"],
    ["1", "rgba(255,255,255,1)"],
  ],
  hot: [
    ["0", "rgba(255,226,196,0)"],
    ["0.3", "rgba(255,226,196,0.55)"],
    ["0.72", "rgba(255,196,160,0.95)"],
    ["0.92", "rgba(236,128,92,0.95)"],
    ["1", "rgba(218,104,73,0.9)"],
  ],
  dark: [
    ["0", "rgba(29,41,32,0)"],
    ["0.3", "rgba(29,41,32,0.3)"],
    ["0.72", "rgba(16,23,16,0.5)"],
    ["1", "rgba(16,23,16,0)"],
  ],
  thread: [
    ["0", "rgba(255,255,255,0)"],
    ["0.3", "rgba(255,255,255,0.7)"],
    ["0.8", "rgba(255,255,255,1)"],
    ["1", "rgba(255,255,255,1)"],
  ],
};

const STREAKS = ["a", "b", "c", "d"] as const;

/** The Hypher mark: a box scaled onto the canvas, cut by the mark's own outline and filled with light. */
function Mark({ scene }: { scene: Scene }) {
  const { layout, mark, entry, exit } = scene;
  // Lights enter and leave at the mark's near and far edge (its notch, on the tall layout), in the box's own px.
  const inBox = (point: Point): CSSProperties => ({
    left: px(MARK_STAGE.width / 2 + (point.x - mark.x) / layout.markScale),
    top: px(MARK_STAGE.height / 2 + (point.y - mark.y) / layout.markScale),
  });
  const coreDelay = delayed(sharedDelayMs("core"));

  return (
    <div className="cd-mark" style={{ ...at(mark), "--ms": layout.markScale } as CSSProperties}>
      <i className="cd-mark__halo" />
      <i className="cd-mark__bloom" style={delayed(sharedDelayMs("pulse"))} />
      <div className="cd-mark__shape" style={delayed(sharedDelayMs("pulse"))}>
        <i className="cd-mark__glow" />
        <div className="cd-mark__clip">
          <div className="cd-fill">
            <i className="cd-fill__base" />
            <i className="cd-fill__haze" />
            <div className="cd-fill__anchor">
              <i className="cd-fill__fan" />
              <i className="cd-fill__ember" />
            </div>
            <i className="cd-fill__dark cd-fill__dark--a" />
            <i className="cd-fill__dark cd-fill__dark--b" />
            <i className="cd-fill__sweep cd-fill__sweep--a" />
            <i className="cd-fill__sweep cd-fill__sweep--b" />
            {STREAKS.map((name) => (
              <i key={name} className={`cd-fill__streak cd-fill__streak--${name}`} />
            ))}
            <div
              className="cd-core-frame"
              style={{ "--crot": `${layout.core.rotation}deg`, "--cu": px(layout.core.length) } as CSSProperties}
            >
              <div className="cd-core" style={coreDelay}>
                <i className="cd-core__fan" />
                <i className="cd-core__thread" />
                <i className="cd-core__hot" />
              </div>
            </div>
          </div>
          <i className="cd-mark__sheen" />
          <i className="cd-mark__shade" />
          <i className="cd-mark__flash" />
          <i className="cd-mark__grain" />
        </div>
      </div>
      <i className="cd-flare cd-flare--entry" style={{ ...inBox(entry), ...delayed(sharedDelayMs("entry")) }} />
      <i className="cd-flare cd-flare--exit" style={{ ...inBox(exit), ...delayed(sharedDelayMs("exit")) }} />
    </div>
  );
}

function Node({ point, name, side }: { point: Point; name: string; side: "a" | "b" }) {
  const delay = delayed(sharedDelayMs(side === "a" ? "nodeA" : "nodeB"));
  return (
    <div className={`cd-node cd-node--${side}`} style={at(point)}>
      <i className="cd-node__halo" />
      <i className="cd-node__flash" style={delay} />
      <i className="cd-node__ring" style={delay} />
      <span className="cd-node__orb">
        <AgentMark name={name} className="cd-node__logo" />
      </span>
    </div>
  );
}

function Label({ point, name, command, className = "" }: { point: Point; name: string; command?: string; className?: string }) {
  return (
    <div className={`cd-label ${className}`.trim()} style={{ ...at(point), height: px(LABEL_HEIGHT) }}>
      <span className="cd-label__name">{name}</span>
      {command ? <span className="cd-label__cmd">{command}</span> : null}
    </div>
  );
}

function Chips({ scene }: { scene: Scene }) {
  const { layout, items } = scene;
  const entryU = layout.markNear;
  return (
    <div className="cd-chips">
      {items.map((item, index) => {
        const delay = delayed(itemDelayMs(index));
        // How far the chip travels to be drawn into the mark: from where it formed to the mark's near edge.
        const toMark = entryU - (layout.dir.x * (item.chipA.x - layout.origin.x) + layout.dir.y * (item.chipA.y - layout.origin.y)) + 8;
        const kind = item.kind.toLowerCase();
        const chip = (variant: "in" | "out", point: Point) => (
          <div
            key={variant}
            className="cd-chip-pos"
            style={{
              ...at(point),
              "--ax": px(layout.dir.x * toMark),
              "--ay": px(layout.dir.y * toMark),
            } as CSSProperties}
          >
            <i className={`cd-glow cd-glow--${variant}`} style={delay} />
            <div className={`cd-chip cd-chip--${variant}`} data-kind={kind} style={delay}>
              <span className="cd-chip__kind">{item.kind}</span>
              <span className="cd-chip__text">{item.text}</span>
            </div>
          </div>
        );
        return (
          <div key={item.kind} className="cd-item">
            {chip("in", item.chipA)}
            {chip("out", item.chipB)}
          </div>
        );
      })}
    </div>
  );
}

const SCENES: Scene[] = (Object.values(LAYOUTS) as LayoutSpec[]).map(buildScene);

function ConduitScene({ scene }: { scene: Scene }) {
  const { layout } = scene;
  return (
    <div
      className="cd-scene"
      data-layout={layout.id}
      style={
        {
          "--cw": layout.width,
          "--ch": layout.height,
          "--nr": layout.nodeRadius,
          "--ux": layout.dir.x,
          "--uy": layout.dir.y,
        } as CSSProperties
      }
    >
      <div className="cd-canvas">
        <div className="cd-air">
          <i className="cd-air__photo" />
          <i className="cd-air__sweep cd-air__sweep--a" />
          <i className="cd-air__sweep cd-air__sweep--b" />
          <i className="cd-air__sweep cd-air__sweep--c" />
          <i className="cd-air__grain" />
        </div>
        <div className="cd-streams">
          <Stream scene={scene} side="a" />
          <Stream scene={scene} side="b" />
        </div>
        <Mark scene={scene} />
        <Node point={scene.nodeA} name={FROM.name} side="a" />
        <Node point={scene.nodeB} name={TO.name} side="b" />
        <Label point={scene.labelA} name={FROM.name} command={FROM.save} />
        <Label point={scene.labelB} name={TO.name} command={TO.resume} />
        {scene.labelMark ? <Label point={scene.labelMark} name="Hypher" className="cd-label--mark" /> : null}
        <Chips scene={scene} />
      </div>
    </div>
  );
}

export function MarketingHeroStage() {
  const reducedMotion = usePrefersReducedMotion();
  const pageVisible = usePageVisible();
  const [visible, setVisible] = useState(false);
  const [seen, setSeen] = useState(false);
  const [paused, setPaused] = useState(false);
  const [node, setNode] = useState<HTMLDivElement | null>(null);

  const running = visible && pageVisible && !paused && !reducedMotion;

  useEffect(() => {
    if (!node) return;
    const observer = new IntersectionObserver((entries) => {
      const on = entries.some((entry) => entry.isIntersecting);
      setVisible(on);
      if (on) setSeen(true);
    }, { threshold: 0.2 });
    observer.observe(node);
    return () => observer.disconnect();
  }, [node]);

  const toggle = useCallback(() => setPaused((value) => !value), []);

  return (
    <div
      ref={setNode}
      className="cd"
      data-running={running ? "true" : "false"}
      data-intro={seen ? "play" : "wait"}
      style={STAGE_VARS}
    >
      <style>{CSS_KEYFRAMES}</style>
      <p className="sr-only">{DESCRIPTION}</p>
      <div className="cd-scenes" aria-hidden="true">
        {SCENES.map((scene) => (
          <ConduitScene key={scene.layout.id} scene={scene} />
        ))}
      </div>
      {reducedMotion ? null : (
        <button type="button" className="cd-pause" onClick={toggle} aria-label={paused ? "Play animation" : "Pause animation"}>
          <svg viewBox="0 0 12 12" width="10" height="10" aria-hidden="true" focusable="false">
            {paused ? <path d="M3 1.8v8.4L10.4 6z" /> : <path d="M2.6 1.6h2.4v8.8H2.6zM7 1.6h2.4v8.8H7z" />}
          </svg>
        </button>
      )}
    </div>
  );
}
