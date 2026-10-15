// The hero demo's light show, as numbers. Pure, so the timing can be tested against the phases.
//
// The stage is driven by CSS. The state machine (MarketingHeroStage.tsx) only says which phase it is
// in (`data-phase`); every keyframe, delay and duration below reaches the CSS as a custom property on
// the stage (`stageVars`), so this file is the one place the choreography is tuned.
//
// Times are milliseconds since the phase began. They are fitted to `HANDOFF_PHASE_MS`:
//
//   saving    0      the agent's light leaves along the rail
//             90     the first chip lights, slides out and leaves as a trail; the others follow
//                    `stagger` apart. A trail's head lands on the orb 72% of the way through its run.
//             560    the orb starts to become the mark (a clip-path morph, 880ms), as the first heads land
//   holding   350    a white sweep crosses the mark
//   resuming  0      the mark lets go: trails leave it for the agent and each chip's new place
//             head   a chip re-forms where its trail's head lands

import { CHIP_FAR_PCT, CHIP_NEAR_PCT, CHIP_PITCH_PX, DEMO_CARRIED, HANDOFF_PHASE_MS } from "./marketingHeroDemo";
import { MARK_CLIPS, MARK_STAGE } from "./hypherMarkMorph";

export type TrailMode = "save" | "resume";

export const MOTION = {
  /** Between one chip's trail and the next. */
  stagger: 110,
  /** Where a trail's run begins after its phase began, and how long the whole run is (head, then tail). */
  save: { launch: 90, run: 900 },
  resume: { launch: 70, run: 800 },
  /** The share of a run at which its head lands; the tail then folds into the head over the rest. */
  headShare: 0.72,
  /** The orb becomes the mark. */
  morphDelay: 560,
  morph: 880,
  /** A chip slides out and fades as its trail leaves (a save); a chip re-forms (a resume). */
  chipExit: 380,
  chipLand: 520,
  /** A chip starts to re-form this long before its trail's head arrives. */
  landLead: 60,
  /** The sweep that crosses the mark while it is held. */
  glintDelay: 350,
  glint: 1400,
} as const;

/** One trail per carried item, and one more along the rail from or to the agent. */
export const AGENT_GROUP = DEMO_CARRIED.length;
export const TRAIL_GROUPS = DEMO_CARRIED.length + 1;

/** When trail `group` starts its run: the agent's at once, the chips' one after another. */
export function trailDelayMs(mode: TrailMode, group: number): number {
  return group === AGENT_GROUP ? 0 : MOTION[mode].launch + group * MOTION.stagger;
}

/** How long a trail's head travels, from leaving to landing. */
export function headMs(mode: TrailMode): number {
  return Math.round(MOTION[mode].run * MOTION.headShare);
}

/** When trail `group`'s head arrives. */
export function trailArriveMs(mode: TrailMode, group: number): number {
  return trailDelayMs(mode, group) + headMs(mode);
}

/** When the last thing in `phase` finishes: the latest trail, chip or morph the script puts there. */
export function phaseBusyUntilMs(phase: "saving" | "holding" | "resuming"): number {
  const items = Array.from({ length: TRAIL_GROUPS }, (_, g) => g);
  if (phase === "saving") {
    const trails = Math.max(...items.map((g) => trailDelayMs("save", g) + MOTION.save.run));
    const chips = Math.max(...items.filter((g) => g !== AGENT_GROUP).map((g) => trailDelayMs("save", g) + MOTION.chipExit));
    return Math.max(trails, chips, MOTION.morphDelay + MOTION.morph);
  }
  if (phase === "holding") return MOTION.glintDelay + MOTION.glint;
  const trails = Math.max(...items.map((g) => trailDelayMs("resume", g) + MOTION.resume.run));
  const chips = Math.max(...items.filter((g) => g !== AGENT_GROUP).map((g) => chipLandMs(g) + MOTION.chipLand));
  return Math.max(trails, chips);
}

/** When chip `index` starts to re-form: just before its trail's head arrives. */
export function chipLandMs(index: number): number {
  return trailArriveMs("resume", index) - MOTION.landLead;
}

const ms = (value: number) => `${value}ms`;

/**
 * The custom properties the stage's CSS reads: the two clip-paths and the box they cut, where the
 * chips sit, and every duration and delay above. Set once, as the stage's inline style.
 */
export function stageVars(): Record<string, string> {
  return {
    "--orb-clip": MARK_CLIPS.orb,
    "--mark-clip": MARK_CLIPS.mark,
    "--core-w": `${MARK_STAGE.width}px`,
    "--core-h": `${MARK_STAGE.height}px`,
    "--chip-near": String(CHIP_NEAR_PCT),
    "--chip-far": String(CHIP_FAR_PCT),
    "--chip-pitch": String(CHIP_PITCH_PX),
    "--t-stagger": ms(MOTION.stagger),
    "--t-launch-save": ms(MOTION.save.launch),
    "--t-run-save": ms(MOTION.save.run),
    "--t-head-save": ms(headMs("save")),
    "--t-run-resume": ms(MOTION.resume.run),
    "--t-head-resume": ms(headMs("resume")),
    "--t-morph-delay": ms(MOTION.morphDelay),
    "--t-morph": ms(MOTION.morph),
    "--t-chip-exit": ms(MOTION.chipExit),
    "--t-chip-land": ms(MOTION.chipLand),
    "--t-land": ms(chipLandMs(0)),
    "--t-glint-delay": ms(MOTION.glintDelay),
    "--t-glint": ms(MOTION.glint),
  };
}

/** True when everything the script starts in a phase has finished by the time the phase ends. */
export function fitsPhases(): boolean {
  return (
    phaseBusyUntilMs("saving") <= HANDOFF_PHASE_MS.saving &&
    phaseBusyUntilMs("holding") <= HANDOFF_PHASE_MS.holding &&
    phaseBusyUntilMs("resuming") <= HANDOFF_PHASE_MS.resuming
  );
}
