import { describe, expect, it } from "vitest";
import { AGENT_GROUP, TRAIL_GROUPS, trailDelayMs } from "./handoffMotion";
import { buildTrails, chipOffsetY, coreSizes, MAX_TILT, orbEdge, trailTilt, type Trail, type TrailLayout } from "./lightTrails";
import { CHIP_FAR_PCT, CHIP_NEAR_PCT, CHIP_PITCH_PX, DEMO_CARRIED } from "./marketingHeroDemo";
import { MARK_CLIPS, MARK_STAGE } from "./hypherMarkMorph";

const wide: TrailLayout = {
  width: 1246,
  height: 420,
  core: { x: 623, y: 210 },
  scale: 1,
  agent: { x: 137, y: 210 },
  narrow: false,
};

const narrow: TrailLayout = {
  width: 300,
  height: 330,
  core: { x: 150, y: 100 },
  scale: 0.46,
  agent: { x: 36, y: 100 },
  narrow: true,
};

const pick = (trails: Trail[], mode: Trail["mode"], group: number) => {
  const trail = trails.find((t) => t.mode === mode && t.group === group);
  if (!trail) throw new Error(`no ${mode} trail for group ${group}`);
  return trail;
};

describe("trailTilt", () => {
  it("leans toward where the trail goes: down for a trail that descends, up for one that climbs", () => {
    expect(trailTilt(200, 40)).toBeGreaterThan(0);
    expect(trailTilt(200, -40)).toBeLessThan(0);
    expect(trailTilt(200, 40)).toBeCloseTo(-trailTilt(200, -40), 6);
  });

  it("is level for a trail along the rail, and for no trail at all", () => {
    expect(trailTilt(300, 0)).toBe(0);
    expect(trailTilt(0, 0)).toBe(0);
  });

  it("leans more for a steeper run, never past the limit", () => {
    expect(trailTilt(200, 60)).toBeGreaterThan(trailTilt(200, 20));
    expect(trailTilt(10, 500)).toBe(MAX_TILT);
    expect(trailTilt(10, -500)).toBe(-MAX_TILT);
  });

  it("does not lean backwards for a run to the left (the stage mirrors the drawing instead)", () => {
    expect(trailTilt(-200, 40)).toBe(trailTilt(200, 40));
  });
});

describe("chipOffsetY", () => {
  it("stacks the chips on the rail, centred, one pitch apart", () => {
    const rows = DEMO_CARRIED.map((_, i) => chipOffsetY(i));
    expect(rows).toEqual([-1.5 * CHIP_PITCH_PX, -0.5 * CHIP_PITCH_PX, 0.5 * CHIP_PITCH_PX, 1.5 * CHIP_PITCH_PX]);
    expect(rows.reduce((a, b) => a + b, 0)).toBeCloseTo(0, 9);
  });
});

describe("coreSizes", () => {
  it("scales the orb and the mark with the stage", () => {
    const full = coreSizes(1);
    const half = coreSizes(0.5);
    expect(full.orb).toBe(MARK_STAGE.orbRadius);
    expect(full.markHalf).toBe(MARK_STAGE.markWidth / 2);
    expect(full.markHalfHeight).toBeCloseTo(MARK_CLIPS.markSize.height / 2, 9);
    expect(half.orb).toBe(full.orb / 2);
    expect(half.markHalf).toBe(full.markHalf / 2);
    expect(half.markHalfHeight).toBeCloseTo(full.markHalfHeight / 2, 9);
  });
});

describe("orbEdge", () => {
  const core = { x: 500, y: 200 };

  it("sits on the near (left) side of the orb, `inset` px inside its edge", () => {
    const edge = orbEdge(core, 100, 0, 14);
    expect(edge).toEqual({ x: 500 - 100 + 14, y: 200 });
    const off = orbEdge(core, 100, 60, 0);
    expect(Math.hypot(off.x - core.x, off.y - core.y)).toBeCloseTo(100, 6);
    expect(off.x).toBeLessThan(core.x);
  });

  it("keeps its height inside the circle, however far it is asked to go", () => {
    for (const dy of [-500, -95, 95, 500]) {
      const edge = orbEdge(core, 100, dy, 0);
      expect(Math.abs(edge.y - core.y)).toBeLessThanOrEqual(90 + 1e-9);
      expect(Number.isFinite(edge.x)).toBe(true);
    }
  });
});

describe("buildTrails on a wide stage", () => {
  const trails = buildTrails(wide);

  it("makes one trail of each mode for each group", () => {
    expect(trails).toHaveLength(TRAIL_GROUPS * 2);
    for (const mode of ["save", "resume"] as const) {
      expect(trails.filter((t) => t.mode === mode).map((t) => t.group).sort()).toEqual([0, 1, 2, 3, 4]);
    }
  });

  it("starts each save at its chip's centre and lands it on the orb's near edge", () => {
    const { orb } = coreSizes(wide.scale);
    for (let g = 0; g < DEMO_CARRIED.length; g++) {
      const t = pick(trails, "save", g);
      expect(t.from.x).toBeCloseTo((wide.width * CHIP_NEAR_PCT) / 100, 0);
      expect(t.from.y).toBeCloseTo(wide.core.y + chipOffsetY(g), 0);
      const end = { x: t.from.x + t.dx, y: t.from.y + t.dy };
      expect(end.x).toBeLessThan(wide.core.x);
      expect(Math.hypot(end.x - wide.core.x, end.y - wide.core.y)).toBeLessThan(orb);
      expect(Math.hypot(end.x - wide.core.x, end.y - wide.core.y)).toBeGreaterThan(orb * 0.7);
    }
  });

  it("starts each resume inside the mark and lands it on its chip's new centre", () => {
    const { markHalf } = coreSizes(wide.scale);
    for (let g = 0; g < DEMO_CARRIED.length; g++) {
      const t = pick(trails, "resume", g);
      expect(t.from.x).toBeGreaterThan(wide.core.x);
      expect(t.from.x).toBeLessThan(wide.core.x + markHalf);
      const end = { x: t.from.x + t.dx, y: t.from.y + t.dy };
      expect(end.x).toBeCloseTo((wide.width * CHIP_FAR_PCT) / 100, 0);
      expect(end.y).toBeCloseTo(wide.core.y + chipOffsetY(g), 0);
    }
  });

  it("runs the agent's trail straight down the rail, between the agent and the orb or the other agent", () => {
    const save = pick(trails, "save", AGENT_GROUP);
    expect(save.from).toEqual({ x: wide.agent.x, y: wide.agent.y });
    expect(save.dy).toBe(0);
    expect(save.tilt).toBe(0);
    const resume = pick(trails, "resume", AGENT_GROUP);
    expect(resume.from.y).toBe(wide.core.y);
    expect(resume.from.x + resume.dx).toBeCloseTo(wide.width - wide.agent.x, 0);
    expect(resume.dy).toBe(0);
  });

  it("fans out: the outer chips travel further across than the middle ones, and lean the other way", () => {
    expect(Math.abs(pick(trails, "save", 0).dy)).toBeGreaterThan(Math.abs(pick(trails, "save", 1).dy));
    expect(pick(trails, "save", 0).tilt).toBeGreaterThan(0);
    expect(pick(trails, "save", 3).tilt).toBeLessThan(0);
    expect(pick(trails, "save", 0).tilt).toBeCloseTo(-pick(trails, "save", 3).tilt, 6);
  });

  it("always goes toward the other side of the stage, and ends inside it", () => {
    for (const t of trails) {
      expect(t.dx).toBeGreaterThan(0);
      const end = { x: t.from.x + t.dx, y: t.from.y + t.dy };
      expect(end.x).toBeGreaterThanOrEqual(0);
      expect(end.x).toBeLessThanOrEqual(wide.width);
      expect(end.y).toBeGreaterThanOrEqual(0);
      expect(end.y).toBeLessThanOrEqual(wide.height);
      expect(Math.abs(t.tilt)).toBeLessThanOrEqual(MAX_TILT);
    }
  });

  it("gives every trail the delay the script says", () => {
    for (const t of trails) expect(t.delayMs).toBe(trailDelayMs(t.mode, t.group));
  });
});

describe("buildTrails on a narrow stage", () => {
  const trails = buildTrails(narrow);

  it("runs every stream from the agent, since the chips are in a row below", () => {
    for (let g = 0; g < TRAIL_GROUPS; g++) {
      const save = pick(trails, "save", g);
      expect(save.from.x).toBe(narrow.agent.x);
      expect(Math.abs(save.from.y - narrow.agent.y)).toBeLessThan(10);
      const resume = pick(trails, "resume", g);
      expect(resume.from.x + resume.dx).toBeCloseTo(narrow.width - narrow.agent.x, 0);
    }
  });

  it("scales the orb it lands on with the stage", () => {
    const { orb } = coreSizes(narrow.scale);
    const t = pick(trails, "save", AGENT_GROUP);
    const end = t.from.x + t.dx;
    expect(end).toBeCloseTo(narrow.core.x - orb + orb * 0.14, 0);
  });

  it("goes toward the other side, and stays on the stage", () => {
    for (const t of trails) {
      expect(t.dx).toBeGreaterThan(0);
      expect(t.from.x + t.dx).toBeLessThanOrEqual(narrow.width);
      expect(Number.isFinite(t.tilt)).toBe(true);
    }
  });
});
