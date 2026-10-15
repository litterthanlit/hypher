import { describe, expect, it } from "vitest";
import {
  AGENT_GROUP,
  chipLandMs,
  fitsPhases,
  headMs,
  MOTION,
  phaseBusyUntilMs,
  stageVars,
  trailArriveMs,
  trailDelayMs,
  TRAIL_GROUPS,
} from "./handoffMotion";
import { CHIP_FAR_PCT, CHIP_NEAR_PCT, CHIP_PITCH_PX, DEMO_CARRIED, HANDOFF_PHASE_MS } from "./marketingHeroDemo";
import { MARK_CLIPS, MARK_STAGE } from "./hypherMarkMorph";

describe("trail groups", () => {
  it("is one trail per carried item and one more along the rail for the agent", () => {
    expect(TRAIL_GROUPS).toBe(DEMO_CARRIED.length + 1);
    expect(AGENT_GROUP).toBe(DEMO_CARRIED.length);
  });

  it("starts the agent's at once and the chips' one after another, in order", () => {
    for (const mode of ["save", "resume"] as const) {
      expect(trailDelayMs(mode, AGENT_GROUP)).toBe(0);
      const chips = DEMO_CARRIED.map((_, index) => trailDelayMs(mode, index));
      expect(chips[0]).toBe(MOTION[mode].launch);
      for (let i = 1; i < chips.length; i++) expect(chips[i] - chips[i - 1]).toBe(MOTION.stagger);
    }
  });

  it("lands each head `headShare` of the way through its run, and the tail folds in over the rest", () => {
    for (const mode of ["save", "resume"] as const) {
      expect(headMs(mode)).toBe(Math.round(MOTION[mode].run * MOTION.headShare));
      expect(headMs(mode)).toBeLessThan(MOTION[mode].run);
      for (let g = 0; g < TRAIL_GROUPS; g++) expect(trailArriveMs(mode, g)).toBe(trailDelayMs(mode, g) + headMs(mode));
    }
  });

  it("re-forms a chip just before its trail's head lands on it", () => {
    for (let i = 0; i < DEMO_CARRIED.length; i++) {
      expect(chipLandMs(i)).toBe(trailArriveMs("resume", i) - MOTION.landLead);
      expect(chipLandMs(i)).toBeGreaterThan(trailDelayMs("resume", i));
    }
    // One after another, like the trails.
    expect(chipLandMs(1) - chipLandMs(0)).toBe(MOTION.stagger);
  });
});

describe("the script against the phases", () => {
  it("finishes everything a phase starts before the phase ends", () => {
    expect(fitsPhases()).toBe(true);
    expect(phaseBusyUntilMs("saving")).toBeLessThanOrEqual(HANDOFF_PHASE_MS.saving);
    expect(phaseBusyUntilMs("holding")).toBeLessThanOrEqual(HANDOFF_PHASE_MS.holding);
    expect(phaseBusyUntilMs("resuming")).toBeLessThanOrEqual(HANDOFF_PHASE_MS.resuming);
  });

  it("is busy until the orb has become the mark, and the last trail has run, in a save", () => {
    expect(phaseBusyUntilMs("saving")).toBeGreaterThanOrEqual(MOTION.morphDelay + MOTION.morph);
    expect(phaseBusyUntilMs("saving")).toBeGreaterThanOrEqual(trailDelayMs("save", DEMO_CARRIED.length - 1) + MOTION.save.run);
  });

  it("starts the morph as the first heads land: the agent's, then the chips'", () => {
    const first = trailArriveMs("save", AGENT_GROUP);
    expect(Math.abs(MOTION.morphDelay - first)).toBeLessThanOrEqual(120);
    // Every chip's head lands during the morph, so the orb is taking the light while it changes.
    for (let i = 0; i < DEMO_CARRIED.length; i++) {
      const lands = trailArriveMs("save", i);
      expect(lands).toBeGreaterThanOrEqual(MOTION.morphDelay);
      expect(lands).toBeLessThanOrEqual(MOTION.morphDelay + MOTION.morph);
    }
  });

  it("holds the sweep inside the holding phase", () => {
    expect(MOTION.glintDelay + MOTION.glint).toBeLessThanOrEqual(HANDOFF_PHASE_MS.holding);
  });

  it("gives a chip time to leave before its trail's head is far, and to settle after it lands", () => {
    expect(MOTION.chipExit).toBeLessThan(MOTION.save.run * MOTION.headShare);
    const lastLand = chipLandMs(DEMO_CARRIED.length - 1) + MOTION.chipLand;
    expect(lastLand).toBeLessThanOrEqual(HANDOFF_PHASE_MS.resuming);
  });
});

describe("stageVars", () => {
  const vars = stageVars();

  it("carries the two clip-paths and the box they cut", () => {
    expect(vars["--orb-clip"]).toBe(MARK_CLIPS.orb);
    expect(vars["--mark-clip"]).toBe(MARK_CLIPS.mark);
    expect(vars["--core-w"]).toBe(`${MARK_STAGE.width}px`);
    expect(vars["--core-h"]).toBe(`${MARK_STAGE.height}px`);
  });

  it("carries where the chips sit", () => {
    expect(vars["--chip-near"]).toBe(String(CHIP_NEAR_PCT));
    expect(vars["--chip-far"]).toBe(String(CHIP_FAR_PCT));
    expect(vars["--chip-pitch"]).toBe(String(CHIP_PITCH_PX));
  });

  it("writes every time as whole milliseconds", () => {
    const times = Object.entries(vars).filter(([name]) => name.startsWith("--t-"));
    expect(times.length).toBeGreaterThanOrEqual(12);
    for (const [name, value] of times) expect(value, name).toMatch(/^\d+ms$/);
    expect(vars["--t-stagger"]).toBe(`${MOTION.stagger}ms`);
    expect(vars["--t-head-save"]).toBe(`${headMs("save")}ms`);
    expect(vars["--t-land"]).toBe(`${chipLandMs(0)}ms`);
  });
});
