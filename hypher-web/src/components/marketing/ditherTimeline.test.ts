import { describe, expect, it } from "vitest";
import {
  AGENT_STREAM,
  CLOUD_HALO,
  CLOUD_PEAK,
  createFrame,
  frameFor,
  STREAM_GROUPS,
  STREAM_IN,
  STREAM_NONE,
  STREAM_OUT,
  STREAM_TRAVEL_MS,
  staticFrame,
  streamStartMs,
  type DemoFrame,
} from "./ditherTimeline";
import { CHIP_DISSOLVE_MS, CHIP_STAGGER_MS, HANDOFF_PHASE_MS, type HandoffPhase } from "./marketingHeroDemo";

const opts = { firstLoop: false, flip: false, time: 1 };
const at = (phase: HandoffPhase, ms: number, o = opts): DemoFrame => frameFor(createFrame(), phase, ms, o);

describe("the script", () => {
  it("starts as the sphere, with a faint halo and nothing flowing", () => {
    const f = at("working", 1000, { ...opts, firstLoop: true });
    expect(f.morph).toBe(0);
    expect(f.solid).toBe(0);
    expect(f.cloud).toBeCloseTo(CLOUD_HALO, 6);
    expect(f.streamMode).toBe(STREAM_NONE);
    expect(f.glint).toBe(-1);
  });

  it("after the first loop, dissolves the mark back into the sphere as working begins", () => {
    const start = at("working", 0);
    const mid = at("working", 600);
    const end = at("working", 1300);
    expect(start.morph).toBe(1);
    expect(mid.morph).toBeGreaterThan(0.2);
    expect(mid.morph).toBeLessThan(0.8);
    expect(end.morph).toBe(0);
  });

  it("carries the sphere into the mark while saving, and never back", () => {
    let last = -1;
    for (let ms = 0; ms <= HANDOFF_PHASE_MS.saving; ms += 50) {
      const f = at("saving", ms, { ...opts, firstLoop: true });
      expect(f.morph).toBeGreaterThanOrEqual(last);
      last = f.morph;
    }
    expect(at("saving", 0).morph).toBe(0);
    expect(last).toBe(1);
  });

  it("interpolates smoothly: no step bigger than a few percent between frames at 30 fps", () => {
    for (const phase of ["working", "saving", "holding", "resuming", "done"] as const) {
      let prev = at(phase, 0);
      for (let ms = 33; ms <= HANDOFF_PHASE_MS[phase]; ms += 33) {
        const f = at(phase, ms);
        expect(Math.abs(f.morph - prev.morph)).toBeLessThan(0.1);
        expect(Math.abs(f.cloud - prev.cloud)).toBeLessThan(0.1);
        expect(Math.abs(f.solid - prev.solid)).toBeLessThan(0.15);
        prev = f;
      }
    }
  });

  it("swells the burst when the marks land and settles it after", () => {
    expect(at("saving", HANDOFF_PHASE_MS.saving).cloud).toBeCloseTo(CLOUD_PEAK, 1);
    expect(at("saving", HANDOFF_PHASE_MS.saving).reach).toBeGreaterThan(1.3);
    expect(at("holding", HANDOFF_PHASE_MS.holding).reach).toBeCloseTo(1, 1);
    expect(at("resuming", HANDOFF_PHASE_MS.resuming).cloud).toBeLessThan(at("holding", 0).cloud);
    expect(at("done", HANDOFF_PHASE_MS.done).cloud).toBeLessThan(at("resuming", 0).cloud);
  });

  it("keeps the mark solid ink once it is held", () => {
    for (const phase of ["holding", "resuming", "done"] as const) {
      const f = at(phase, 500);
      expect(f.morph).toBe(1);
      expect(f.solid).toBe(1);
    }
  });

  it("crosses a glint over the mark while it is held, and only then", () => {
    expect(at("holding", 100).glint).toBe(-1);
    const mid = at("holding", 900).glint;
    expect(mid).toBeGreaterThan(0.2);
    expect(mid).toBeLessThan(0.8);
    expect(at("holding", HANDOFF_PHASE_MS.holding).glint).toBe(-1);
    expect(at("resuming", 500).glint).toBe(-1);
  });
});

describe("the streams", () => {
  it("flow in on a save, out on a resume, and not otherwise", () => {
    expect(at("working", 500).streamMode).toBe(STREAM_NONE);
    expect(at("saving", 500).streamMode).toBe(STREAM_IN);
    expect(at("holding", 500).streamMode).toBe(STREAM_NONE);
    expect(at("resuming", 500).streamMode).toBe(STREAM_OUT);
    expect(at("done", 500).streamMode).toBe(STREAM_NONE);
  });

  it("start one chip after another, in step with the chips' dissolve, and the agent's at once", () => {
    expect(streamStartMs(AGENT_STREAM)).toBe(0);
    for (let g = 1; g < AGENT_STREAM; g++) expect(streamStartMs(g) - streamStartMs(g - 1)).toBe(CHIP_STAGGER_MS);
    const f = at("saving", 600);
    expect(f.groupMs[AGENT_STREAM]).toBe(600);
    expect(f.groupMs[0]).toBe(600 - streamStartMs(0));
    expect(f.groupMs).toHaveLength(STREAM_GROUPS);
    // A group that has not started is negative.
    expect(at("saving", 20).groupMs[AGENT_STREAM - 1]).toBeLessThan(0);
  });

  it("all arrive before the phase ends, and the chips have broken up by then", () => {
    const lastStart = streamStartMs(AGENT_STREAM - 1);
    expect(lastStart + STREAM_TRAVEL_MS + 150).toBeLessThan(HANDOFF_PHASE_MS.saving);
    expect((AGENT_STREAM - 1) * CHIP_STAGGER_MS + CHIP_DISSOLVE_MS).toBeLessThan(HANDOFF_PHASE_MS.saving);
  });

  it("re-form the chips before the resume ends", () => {
    // CSS: calc(560ms + var(--i) * 110ms) + 480ms for the last of four chips.
    expect(560 + (AGENT_STREAM - 1) * CHIP_STAGGER_MS + CHIP_DISSOLVE_MS).toBeLessThan(HANDOFF_PHASE_MS.resuming);
  });
});

describe("frames", () => {
  it("are written into the frame given, so the loop allocates nothing", () => {
    const frame = createFrame();
    const groups = frame.groupMs;
    const out = frameFor(frame, "saving", 400, opts);
    expect(out).toBe(frame);
    expect(frame.groupMs).toBe(groups);
  });

  it("carry the direction and the clock", () => {
    const f = frameFor(createFrame(), "holding", 500, { firstLoop: false, flip: true, time: 4.2 });
    expect(f.flip).toBe(true);
    expect(f.time).toBe(4.2);
  });

  it("have a still frame for reduced motion: the mark and its burst, nothing streaming", () => {
    const f = staticFrame(createFrame());
    expect(f.morph).toBe(1);
    expect(f.solid).toBe(1);
    expect(f.cloud).toBeGreaterThan(0.6);
    expect(f.cloud).toBeLessThan(at("holding", 0).cloud);
    expect(f.reach).toBeLessThan(1);
    expect(f.streamMode).toBe(STREAM_NONE);
    expect(f.glint).toBe(-1);
  });
});
