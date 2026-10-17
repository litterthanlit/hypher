// The hero "Conduit" as a timetable. Pure, so the choreography can be tested; the stage's CSS holds how
// things look and this file holds when they happen.
//
// One loop of LOOP_MS repeats without a seam: every animation in the stage has a period that divides it, and
// every keyframe set below is generated from the tables in this file and handed to the page as one <style>.
//
// Four things ride the stream, STAGGER_MS apart. Each one lives the same journey (times in ms from when it
// leaves; the table is `JOURNEY`):
//
//   ride     a hot point leaves the first agent and rides stream A toward the mark
//   form     it crystallises into a crisp chip, near the mark
//   hold     the chip is crisp
//   absorb   the chip is drawn into the mark; the mark pulses once, softly
//   cross    a hot core carries it through the mark
//   emerge   a hot point leaves the mark's far side and rides stream B toward the second agent
//   land     it crystallises into a crisp chip, near the second agent
//   rest     the chip is crisp
//   fade     the chip is taken in by the second agent
//
// A journey is shorter than the loop, so each one starts, ends and is invisible for a while; the next is
// STAGGER_MS behind it, so about three are in flight at once: one nearing the mark, one in it, one arriving.
//
// Animations come in three kinds:
//   per item   period LOOP_MS, delayed by the item's place in the line: sparks and chips
//   shared     period STAGGER_MS, one event per item (a pulse, a flare, the hot core): one element serves all four
//   ambient    streams of plain light that carry nothing, on periods of LOOP_MS / 2 and LOOP_MS
//
// All of them turn over at the same few instants. A CSS animation costs the main thread a style recalculation each
// time it starts an iteration, so every period is a whole number of staggers and every delay is the pose plus a
// whole number of staggers (and the shared events begin on a stagger, or just before one): the stage then does its
// housekeeping about once every STAGGER_MS, however many things are moving, and nothing in between.

import { DEMO_CARRIED } from "./marketingHeroDemo";
import { SKEW, curveFor, runSamples, tAtShare, CHIP_AT } from "./conduitGeometry";

export const LOOP_MS = 12000;
export const ITEM_COUNT = DEMO_CARRIED.length;
/** Time between one item leaving and the next. */
export const STAGGER_MS = LOOP_MS / ITEM_COUNT;

export interface Window {
  /** ms from when the item leaves. */
  at: number;
  ms: number;
}

export const JOURNEY = {
  ride: { at: 0, ms: 1500 },
  form: { at: 1300, ms: 500 },
  hold: { at: 1800, ms: 900 },
  absorb: { at: 2700, ms: 480 },
  cross: { at: 3000, ms: 2850 },
  emerge: { at: 5700, ms: 1500 },
  land: { at: 7000, ms: 500 },
  rest: { at: 7500, ms: 1500 },
  fade: { at: 9000, ms: 700 },
} as const satisfies Record<string, Window>;

export type Step = keyof typeof JOURNEY;

/** The steps in the order they happen. */
export const STEPS = Object.keys(JOURNEY) as Step[];

export const endOf = (w: Window) => w.at + w.ms;

/** When an item's journey is over (it is invisible from then until it leaves again). */
export const JOURNEY_END_MS = endOf(JOURNEY.fade);

/**
 * Where the loop is when the page first paints, and what the still frame shows (no script, reduced motion).
 * In ms since item 0 left: a chip has just become crisp beside the mark, a hot core is carrying another through it
 * and another chip is crisp beside the second agent.
 */
export const POSE_MS = 1650;

/** When item `index` leaves, in the loop. */
export const itemStartMs = (index: number) => index * STAGGER_MS;

const mod = (n: number, m: number) => ((n % m) + m) % m;

/** Where item `index` is in its own journey at loop time `loopMs`. */
export function itemTimeMs(index: number, loopMs: number): number {
  return mod(loopMs - itemStartMs(index), LOOP_MS);
}

/**
 * The `animation-delay` that puts an animation of period `periodMs`, whose event begins `eventMs` into an item's
 * journey, where it belongs when the loop stands at `poseMs`. Negative: the animation starts part-way in.
 */
export function delayMs(eventMs: number, periodMs: number, poseMs: number = POSE_MS): number {
  const phase = mod(poseMs - eventMs, periodMs);
  return phase === 0 ? 0 : -phase;
}

/** The delay of per-item animation (period LOOP_MS) for item `index`. */
export const itemDelayMs = (index: number, poseMs: number = POSE_MS) => delayMs(itemStartMs(index), LOOP_MS, poseMs);

// ── Ambient light ──────────────────────────────────────────────────────────────────────────────────

/**
 * An ambient comet's period, how long a run lasts, and where in the period a run may begin (its two slots).
 * Periods are whole staggers.
 */
export const AMBIENT_PACE = {
  swift: { periodMs: LOOP_MS / 2, runMs: 2400, slots: [0, 1500] },
  drift: { periodMs: LOOP_MS, runMs: 3800, slots: [0, 1500] },
} as const;

export type AmbientPace = keyof typeof AMBIENT_PACE;

/** The name of the keyframes of an ambient comet: stream, pace and slot. */
export const ambientName = (side: "a" | "b", pace: AmbientPace, slot: 0 | 1) => `cd-amb-${side}-${pace}-${slot}`;

/** The keyframes of the comets that carry the chips: along stream A, along stream B. */
export const ITEM_RUN = { a: "cd-run-in", b: "cd-run-out" } as const;

/**
 * Stream B ends steeply, where its ribbons pinch into the second agent. Plain light on it stops short of that
 * (as a share of the lane's parameter) so a tail is never laid straight across a tight bend.
 */
export const STREAM_B_AMBIENT_END = 0.88;

/** The `animation-delay` of an ambient comet put `step` staggers along its period, at the pose. */
export function ambientDelayMs(pace: AmbientPace, step: number, poseMs: number = POSE_MS): number {
  const phase = mod(poseMs + step * STAGGER_MS, AMBIENT_PACE[pace].periodMs);
  return phase === 0 ? 0 : -phase;
}

// ── Easing ─────────────────────────────────────────────────────────────────────────────────────────

export type Bezier = readonly [number, number, number, number];

/** CSS's cubic-bezier(): progress as a function of time, solved by bisection. */
export function bezier([x1, y1, x2, y2]: Bezier): (p: number) => number {
  const at = (t: number, a: number, b: number) => 3 * (1 - t) * (1 - t) * t * a + 3 * (1 - t) * t * t * b + t * t * t;
  return (p) => {
    if (p <= 0) return 0;
    if (p >= 1) return 1;
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 40; i++) {
      const mid = (lo + hi) / 2;
      if (at(mid, x1, x2) < p) lo = mid;
      else hi = mid;
    }
    return at((lo + hi) / 2, y1, y2);
  };
}

export const css = (b: Bezier) => `cubic-bezier(${b.join(", ")})`;

export const EASE = {
  /** A hot point leaves slowly, gathers speed, and settles as it crystallises. */
  ride: [0.4, 0, 0.12, 1] as Bezier,
  /** A light thrown out of the mark: fast at first, then it settles. */
  emerge: [0.1, 0.55, 0.2, 1] as Bezier,
  /** Ambient light: even, unhurried. */
  glide: [0.42, 0, 0.58, 1] as Bezier,
  out: [0.16, 1, 0.3, 1] as Bezier,
  in: [0.5, 0, 0.9, 0.5] as Bezier,
  inOut: [0.45, 0, 0.55, 1] as Bezier,
  /** The core through the mark: nearly even, so it is in the mark most of the time it takes. */
  cross: [0.3, 0.1, 0.7, 0.9] as Bezier,
} as const;

// ── Keyframes ──────────────────────────────────────────────────────────────────────────────────────

export type Style = Readonly<Record<string, string | number>>;

export interface Stop {
  /** ms into the animation's period. */
  at: number;
  style: Style;
  /** The easing from this stop to the next one that sets the same property. */
  ease?: string;
}

const num = (n: number) => String(Math.round(n * 1000) / 1000);

/**
 * One `@keyframes` rule. Stops are in ms; a stop at 0 and one at the period are added (as copies of the first and
 * last) when missing, so an animation holds its first state until its event and its last until the period is up.
 */
export function keyframes(name: string, periodMs: number, stops: readonly Stop[]): string {
  if (stops.length === 0) throw new Error(`keyframes ${name}: no stops`);
  const list = [...stops];
  if (list[0].at > 0) list.unshift({ at: 0, style: list[0].style });
  if (list[list.length - 1].at < periodMs) list.push({ at: periodMs, style: list[list.length - 1].style });
  let previous = -1;
  const body = list.map((stop) => {
    if (stop.at < previous || stop.at > periodMs) throw new Error(`keyframes ${name}: stop at ${stop.at}ms is out of order or past ${periodMs}ms`);
    previous = stop.at;
    const decls = Object.entries(stop.style).map(([prop, value]) => `${prop}: ${typeof value === "number" ? num(value) : value};`);
    if (stop.ease) decls.push(`animation-timing-function: ${stop.ease};`);
    return `  ${num((stop.at / periodMs) * 100)}% { ${decls.join(" ")} }`;
  });
  return `@keyframes ${name} {\n${body.join("\n")}\n}`;
}

/** An event of `ms` that begins at the start of a shared period (see `delayMs`), as stops. */
const event = (stops: readonly Stop[]): Stop[] => stops.map((s) => ({ ...s }));

// How a comet is lit over its run: it fades in over the first 2/16 of it and out over the last 3/16.
const RUN_STEPS = 16;
const FADE_IN = 2 / RUN_STEPS;
const FADE_OUT = 1 - 3 / RUN_STEPS;

interface RunSpec {
  name: string;
  periodMs: number;
  startMs: number;
  runMs: number;
  skew: number;
  /** Share of the lane the run covers, as the parameter it stops at. */
  tEnd: number;
  ease: Bezier;
  /** What the comet shrinks to as its run ends: a chip crystallises there (< 1), or it runs on under something (1). */
  endScale: number;
}

/** A share of a length in px, to four places (and never in scientific notation, which a stray 1e-13 would give). */
const unit = (n: number) => `calc(${String(Math.round(n * 10000) / 10000)} * 1px)`;

// A comet's tail grows out of its head as it picks up speed, and folds back into it as it settles, so a
// comet never trails behind the place it started.
const TAIL_MIN = 0.04;
const TAIL_GROWN = 0.34;
const TAIL_FOLD = 0.55;
const TAIL_END = 0.12;
const smooth = (p: number) => p * p * (3 - 2 * p);

/** How much of its length a comet's tail shows at `at`, a share of the run. */
export function tailScale(at: number): number {
  if (at < TAIL_GROWN) return TAIL_MIN + (1 - TAIL_MIN) * smooth(at / TAIL_GROWN);
  if (at > TAIL_FOLD) return 1 - (1 - TAIL_END) * smooth((at - TAIL_FOLD) / (1 - TAIL_FOLD));
  return 1;
}

/**
 * Keyframes of a comet that runs a lane (translate along it, lean along its tangent, fade in and out), and of its
 * tail (`<name>-tail`).
 */
export function runKeyframes(spec: RunSpec): [run: string, tail: string] {
  const curve = curveFor(spec.skew);
  const samples = runSamples(curve, spec.tEnd, bezier(spec.ease), RUN_STEPS);
  const stops: Stop[] = samples.map((s) => {
    const opacity = s.at < FADE_IN ? s.at / FADE_IN : s.at > FADE_OUT ? (1 - s.at) / (1 - FADE_OUT) : 1;
    const shrink = s.at > FADE_OUT ? 1 - (1 - spec.endScale) * ((s.at - FADE_OUT) / (1 - FADE_OUT)) : 1;
    return {
      at: spec.startMs + s.at * spec.runMs,
      style: {
        // x is a share of the lane's length (--lk px), y a share of its bulge (--hk px); the lean is the angle of the
        // lane's own direction there.
        translate: `calc(var(--lk) * ${unit(s.x)}) calc(var(--hk) * ${unit(s.y)})`,
        rotate: `atan2(calc(var(--hk) * ${unit(s.dy)}), calc(var(--lk) * ${unit(s.dx)}))`,
        opacity: opacity,
        scale: shrink,
      },
    };
  });
  const tail: Stop[] = samples.map((s) => ({ at: spec.startMs + s.at * spec.runMs, style: { scale: `${num(tailScale(s.at))} 1` } }));
  return [keyframes(spec.name, spec.periodMs, stops), keyframes(`${spec.name}-tail`, spec.periodMs, tail)];
}

// ── The page's keyframes ───────────────────────────────────────────────────────────────────────────

/** Every keyframe set the stage uses, by name. */
export function conduitKeyframes(): Record<string, string> {
  const { ride, form, absorb, emerge, land, fade } = JOURNEY;
  const out: Record<string, string> = {};
  const add = (...sheets: string[]) => {
    for (const sheet of sheets) out[/@keyframes ([\w-]+)/.exec(sheet)![1]] = sheet;
  };

  // Along the stream. The chips stop where the share of the lane is CHIP_AT.
  add(
    ...runKeyframes({
      name: ITEM_RUN.a,
      periodMs: LOOP_MS,
      startMs: ride.at,
      runMs: ride.ms,
      skew: SKEW.a,
      tEnd: tAtShare(curveFor(SKEW.a), CHIP_AT),
      ease: EASE.ride,
      endScale: 0.4,
    }),
  );
  add(
    ...runKeyframes({
      name: ITEM_RUN.b,
      periodMs: LOOP_MS,
      startMs: emerge.at,
      runMs: emerge.ms,
      skew: SKEW.b,
      tEnd: tAtShare(curveFor(SKEW.b), CHIP_AT),
      ease: EASE.emerge,
      endScale: 0.4,
    }),
  );
  for (const [pace, { periodMs, runMs, slots }] of Object.entries(AMBIENT_PACE)) {
    for (const side of ["a", "b"] as const) {
      slots.forEach((startMs, slot) => {
        add(
          ...runKeyframes({
            name: ambientName(side, pace as AmbientPace, slot as 0 | 1),
            periodMs,
            startMs,
            runMs,
            skew: SKEW[side],
            tEnd: side === "a" ? 1 : STREAM_B_AMBIENT_END,
            ease: EASE.glide,
            endScale: 1,
          }),
        );
      });
    }
  }

  // A chip crystallises out of a hot point, is crisp for a while, then leaves: into the mark, or into the agent.
  const arrive = (win: Window): Stop[] => [
    { at: win.at, style: { opacity: 0, scale: "1.3 0.8", translate: "calc(var(--ux) * -28px) calc(var(--uy) * -28px)" }, ease: css(EASE.out) },
    { at: win.at + win.ms * 0.6, style: { opacity: 1, scale: "0.985 1.02", translate: "0 0" }, ease: css(EASE.inOut) },
    { at: endOf(win), style: { opacity: 1, scale: "1 1", translate: "0 0" } },
  ];
  const idle: Style = { opacity: 0, scale: "0.9 0.9", translate: "0 0" };
  add(
    keyframes("cd-chip-in", LOOP_MS, [
      { at: 0, style: idle },
      ...arrive(form),
      { at: absorb.at, style: { opacity: 1, scale: "1 1", translate: "0 0" }, ease: css(EASE.in) },
      { at: endOf(absorb), style: { opacity: 0, scale: "0.12 0.5", translate: "var(--ax) var(--ay)" } },
    ]),
  );
  add(
    keyframes("cd-chip-out", LOOP_MS, [
      { at: 0, style: idle },
      ...arrive(land),
      { at: fade.at, style: { opacity: 1, scale: "1 1", translate: "0 0" }, ease: css(EASE.in) },
      { at: endOf(fade), style: { opacity: 0, scale: "0.94 0.94", translate: "calc(var(--ux) * 40px) calc(var(--uy) * 40px)" } },
    ]),
  );
  // The soft light a chip forms out of: it blooms as the hot point arrives and goes as the chip is crisp.
  const glow = (arrives: number, win: Window): Stop[] => [
    { at: 0, style: { opacity: 0, scale: 0.25 } },
    { at: arrives, style: { opacity: 0, scale: 0.25 }, ease: css(EASE.out) },
    { at: win.at + win.ms * 0.35, style: { opacity: 1, scale: 1 }, ease: css(EASE.inOut) },
    { at: endOf(win) + 350, style: { opacity: 0, scale: 1.3 } },
  ];
  add(keyframes("cd-glow-in", LOOP_MS, glow(ride.at + ride.ms * 0.7, form)));
  add(keyframes("cd-glow-out", LOOP_MS, glow(emerge.at + emerge.ms * 0.6, land)));

  // One event per item, on one element (period STAGGER_MS): each begins at 0, and `sharedDelayMs` puts it in the loop.
  const { core, entry, exit, pulse, nodeA } = SHARED;
  const event = (win: Window, shape: ReadonlyArray<readonly [share: number, style: Style, ease?: Bezier]>): Stop[] =>
    shape.map(([share, style, ease]) => ({ at: share * win.ms, style, ease: ease && css(ease) }));

  add(
    keyframes(
      "cd-core",
      STAGGER_MS,
      event(core, [
        [0, { translate: "calc(var(--cu) * -0.56) 0", opacity: 0 }, EASE.cross],
        [0.07, { opacity: 1 }],
        [0.84, { opacity: 1 }, EASE.inOut],
        [1, { translate: "calc(var(--cu) * 0.56) 0", opacity: 0 }],
      ]),
    ),
  );
  // A light enters the mark and leaves it: a flare that opens and thins away.
  add(
    keyframes(
      "cd-entry",
      STAGGER_MS,
      event(entry, [
        [0, { opacity: 0, scale: 0.4 }, EASE.out],
        [0.15, { opacity: 1, scale: 1 }, EASE.inOut],
        [1, { opacity: 0, scale: 1.7 }],
      ]),
    ),
  );
  add(
    keyframes(
      "cd-exit",
      STAGGER_MS,
      event(exit, [
        [0, { opacity: 0, scale: 0.4 }, EASE.out],
        [0.16, { opacity: 1, scale: 1 }, EASE.inOut],
        [1, { opacity: 0, scale: 1.8 }],
      ]),
    ),
  );
  // The mark pulses once, softly: a bloom of light over it, and the mark itself swells a hair.
  add(
    keyframes(
      "cd-pulse",
      STAGGER_MS,
      event(pulse, [
        [0, { opacity: 0, scale: 0.92 }, EASE.out],
        [0.29, { opacity: 0.8, scale: 1 }, EASE.inOut],
        [1, { opacity: 0, scale: 1.06 }],
      ]),
    ),
  );
  add(
    keyframes(
      "cd-swell",
      STAGGER_MS,
      event(pulse, [
        [0, { scale: 1 }, EASE.out],
        [0.3, { scale: 1.014 }, EASE.inOut],
        [1, { scale: 1 }],
      ]),
    ),
  );
  // An agent answers: a flash of its glow and a ring that leaves it. The first agent's answers as a light leaves it,
  // the second's as a chip is taken in.
  add(
    keyframes(
      "cd-node-flash",
      STAGGER_MS,
      // Both agents answer with these keyframes, so their windows are as long as each other.
      event(nodeA, [
        [0, { opacity: 0 }, EASE.out],
        [0.15, { opacity: 1 }, EASE.inOut],
        [1, { opacity: 0 }],
      ]),
    ),
  );
  add(
    keyframes(
      "cd-node-ring",
      STAGGER_MS,
      event(nodeA, [
        [0, { opacity: 0.9, scale: 1 }, EASE.out],
        [1, { opacity: 0, scale: 2.1 }],
      ]),
    ),
  );
  // A hair of motion in the still parts: the ribbons breathe.
  add(
    keyframes("cd-breathe", LOOP_MS / 2, [
      { at: 0, style: { opacity: 0.82 }, ease: css(EASE.inOut) },
      { at: LOOP_MS / 4, style: { opacity: 1 }, ease: css(EASE.inOut) },
      { at: LOOP_MS / 2, style: { opacity: 0.82 } },
    ]),
  );
  return out;
}

/**
 * The events that happen once per item on one shared element: when each begins in an item's journey, and how long
 * it lasts. They begin with the steps they belong to.
 */
export const SHARED = {
  /** The hot core crosses the mark. */
  core: { at: JOURNEY.cross.at, ms: JOURNEY.cross.ms },
  /** A light enters the mark, and leaves it. */
  entry: { at: JOURNEY.absorb.at, ms: 800 },
  exit: { at: JOURNEY.emerge.at, ms: 900 },
  /** The mark pulses as the chip goes in. */
  pulse: { at: JOURNEY.absorb.at, ms: 1400 },
  /** The first agent answers as a light leaves it; the second as a chip is taken in. */
  nodeA: { at: JOURNEY.ride.at, ms: 1100 },
  nodeB: { at: JOURNEY.fade.at, ms: 1100 },
} as const satisfies Record<string, Window>;

export type SharedEvent = keyof typeof SHARED;

/** The `animation-delay` of a shared element's event: period STAGGER_MS, placed at `poseMs`. */
export const sharedDelayMs = (event: SharedEvent, poseMs: number = POSE_MS) => delayMs(SHARED[event].at, STAGGER_MS, poseMs);

/** The whole `<style>` the stage needs. */
export function conduitCss(): string {
  return Object.values(conduitKeyframes()).join("\n");
}
