import { describe, expect, it } from "vitest";
import {
  buildPaths,
  CLEAR,
  createDemoScene,
  DEMO_TUNING,
  headProgress,
  INK,
  PAPER,
  paintDemo,
  tailFraction,
  type DemoGeometry,
  type DemoScene,
} from "./ditherDemo";
import { createFrame, frameFor, STREAM_GROUPS, STREAM_IN, STREAM_OUT, staticFrame, AGENT_STREAM, type DemoFrame } from "./ditherTimeline";
import type { HandoffPhase } from "./marketingHeroDemo";

const WIDE: DemoGeometry = {
  width: 1248,
  height: 420,
  cell: 3.5,
  centre: { x: 624, y: 210 },
  markWidth: 310,
  railY: 210,
  agents: { left: 137, right: 1111, radius: 24, clear: 58 },
  chips: {
    sizes: [190, 205, 195, 215].map((width) => ({ width, height: 34 })),
    sourceLeftX: 0.26 * 1248,
    sourceRightX: 0.74 * 1248,
    pitch: 46,
  },
};

const NARROW: DemoGeometry = {
  width: 302,
  height: 176,
  cell: 3,
  centre: { x: 151, y: 88 },
  markWidth: 120,
  railY: 88,
  agents: { left: 36, right: 266, radius: 18, clear: 48 },
  chips: null,
};

const wide = createDemoScene(WIDE, 7);
const narrow = createDemoScene(NARROW, 7);

function render(scene: DemoScene, phase: HandoffPhase, ms: number, o: { firstLoop?: boolean; flip?: boolean; time?: number } = {}): Uint8Array {
  const ink = new Uint8Array(scene.cols * scene.rows);
  const frame = frameFor(createFrame(), phase, ms, { firstLoop: o.firstLoop ?? false, flip: o.flip ?? false, time: o.time ?? 3 });
  paintDemo(scene, frame, ink);
  return ink;
}

const count = (ink: Uint8Array) => ink.reduce((a, b) => a + (b === INK ? 1 : 0), 0);

/** Ink in a box given in px. */
function inBox(scene: DemoScene, ink: Uint8Array, x0: number, y0: number, x1: number, y1: number): { ink: number; cells: number } {
  const c = scene.geo.cell;
  let n = 0;
  let cells = 0;
  for (let y = Math.floor(y0 / c); y < Math.ceil(y1 / c); y++) {
    for (let x = Math.floor(x0 / c); x < Math.ceil(x1 / c); x++) {
      cells++;
      n += ink[y * scene.cols + x] === INK ? 1 : 0;
    }
  }
  return { ink: n, cells };
}

describe("the scene", () => {
  it("has a cell grid covering the field, and a mark map as big", () => {
    expect(wide.cols).toBe(Math.ceil(1248 / 3.5));
    expect(wide.rows).toBe(Math.ceil(420 / 3.5));
    expect(wide.map.cols).toBe(wide.cols);
    expect(wide.map.rows).toBe(wide.rows);
  });

  it("keeps its body and cloud inside a region around the centre, inside the field", () => {
    for (const scene of [wide, narrow]) {
      const r = scene.region;
      expect(r.x0).toBeGreaterThanOrEqual(0);
      expect(r.y0).toBeGreaterThanOrEqual(0);
      expect(r.x0 + r.cols).toBeLessThanOrEqual(scene.cols);
      expect(r.y0 + r.rows).toBeLessThanOrEqual(scene.rows);
      expect(r.cols).toBeGreaterThan(10);
    }
  });

  it("is deterministic", () => {
    const again = createDemoScene(WIDE, 7);
    expect(Buffer.from(render(again, "holding", 900)).equals(Buffer.from(render(wide, "holding", 900)))).toBe(true);
  });
});

describe("the sphere", () => {
  const ink = render(wide, "working", 1200, { firstLoop: true });
  const R = wide.radius;
  const c = WIDE.centre;

  it("is a 1-bit globe: ink only, a silhouette, and nothing far from it", () => {
    for (const v of ink) expect([CLEAR, INK, PAPER]).toContain(v);
    const sphere = inBox(wide, ink, c.x - R, c.y - R, c.x + R, c.y + R);
    expect(sphere.ink / sphere.cells).toBeGreaterThan(0.2);
    expect(inBox(wide, ink, 0, 0, 300, 420).ink).toBe(0);
    expect(inBox(wide, ink, 950, 0, 1248, 420).ink).toBe(0);
  });

  it("is opaque paper where it is not ink, so the rail does not run through the globe", () => {
    const centre = Math.round(c.y / WIDE.cell) * wide.cols + Math.round(c.x / WIDE.cell);
    // Somewhere on the lit side, a cell is paper, not clear.
    const litCell = Math.round((c.y - R * 0.3) / WIDE.cell) * wide.cols + Math.round((c.x - R * 0.3) / WIDE.cell);
    expect([INK, PAPER]).toContain(ink[litCell]);
    expect([INK, PAPER]).toContain(ink[centre]);
    // Outside the silhouette nothing is painted opaque.
    expect(ink[Math.round(c.y / WIDE.cell) * wide.cols + Math.round((c.x - R * 1.6) / WIDE.cell)]).not.toBe(PAPER);
  });

  it("is shaded: the side away from the light holds more ink than the side facing it", () => {
    // The light starts from the upper left, so the shadow is to the lower right.
    const lit = inBox(wide, ink, c.x - R * 0.7, c.y - R * 0.7, c.x - R * 0.1, c.y - R * 0.1);
    const shadow = inBox(wide, ink, c.x + R * 0.1, c.y + R * 0.1, c.x + R * 0.7, c.y + R * 0.7);
    expect(shadow.ink / shadow.cells).toBeGreaterThan(1.5 * (lit.ink / lit.cells));
  });

  it("turns: the shading changes as the clock runs", () => {
    const later = render(wide, "working", 1200, { firstLoop: true, time: 3 + 5 });
    expect(Buffer.from(later).equals(Buffer.from(ink))).toBe(false);
  });

  it("is ringed by a faint halo of marks, which is mostly paper", () => {
    const ring = inBox(wide, ink, c.x - R * 1.5, c.y - R * 1.5, c.x + R * 1.5, c.y + R * 1.5);
    const body = inBox(wide, ink, c.x - R, c.y - R, c.x + R, c.y + R);
    expect(ring.ink).toBeGreaterThan(body.ink);
    expect((ring.ink - body.ink) / (ring.cells - body.cells)).toBeLessThan(0.25);
  });
});

describe("the mark", () => {
  const ink = render(wide, "holding", 1600);
  const c = WIDE.centre;
  const mw = WIDE.markWidth;

  it("is solid ink in its blocks and its bridge", () => {
    // Left block, bridge, right block: boxes well inside each, in px.
    const unit = mw / 395;
    const left = inBox(wide, ink, c.x - mw * 0.46, c.y - 18 * unit, c.x - mw * 0.14, c.y + 18 * unit);
    const bridge = inBox(wide, ink, c.x - 25 * unit, c.y - 8 * unit, c.x + 25 * unit, c.y + 8 * unit);
    expect(left.ink / left.cells).toBeGreaterThan(0.95);
    expect(bridge.ink / bridge.cells).toBeGreaterThan(0.95);
  });

  it("keeps its notches open: paper above and below the bridge, between the blocks", () => {
    const unit = mw / 395;
    // The notch over the bridge is 22 units tall; its middle third, between the blocks.
    const top = inBox(wide, ink, c.x - 40 * unit, c.y - 38 * unit, c.x + 40 * unit, c.y - 28 * unit);
    const bottom = inBox(wide, ink, c.x - 40 * unit, c.y + 28 * unit, c.x + 40 * unit, c.y + 36 * unit);
    expect(top.ink / top.cells).toBeLessThan(0.2);
    expect(bottom.ink / bottom.cells).toBeLessThan(0.2);
  });

  it("has a burst around it, thicker near the mark than far from it", () => {
    const near = inBox(wide, ink, c.x - mw * 0.55, c.y - 150, c.x + mw * 0.55, c.y - 70);
    const far = inBox(wide, ink, c.x - mw * 0.55, c.y - 210, c.x + mw * 0.55, c.y - 175);
    expect(near.ink / near.cells).toBeGreaterThan(2 * (far.ink / far.cells));
  });

  it("holds more ink than the sphere did, then settles back as the burst settles", () => {
    const sphere = count(render(wide, "working", 1200, { firstLoop: true }));
    const held = count(ink);
    const done = count(render(wide, "done", 2600));
    expect(held).toBeGreaterThan(sphere);
    expect(done).toBeLessThan(held);
    // The mark stays: its bridge is still solid.
    const unit = mw / 395;
    const bridge = inBox(wide, render(wide, "done", 2600), c.x - 25 * unit, c.y - 8 * unit, c.x + 25 * unit, c.y + 8 * unit);
    expect(bridge.ink / bridge.cells).toBeGreaterThan(0.95);
  });

  it("drifts: the burst is not the same a few seconds on, and the mark's bridge is", () => {
    const later = render(wide, "holding", 1600, { time: 9 });
    expect(Buffer.from(later).equals(Buffer.from(ink))).toBe(false);
    const unit = mw / 395;
    const a = inBox(wide, ink, c.x - 25 * unit, c.y - 8 * unit, c.x + 25 * unit, c.y + 8 * unit);
    const b = inBox(wide, later, c.x - 25 * unit, c.y - 8 * unit, c.x + 25 * unit, c.y + 8 * unit);
    expect(a.ink).toBe(b.ink);
  });

  it("is mirrored in nothing: the second direction paints the same mark", () => {
    const flipped = render(wide, "holding", 1600, { flip: true });
    const unit = mw / 395;
    const bridge = inBox(wide, flipped, c.x - 25 * unit, c.y - 8 * unit, c.x + 25 * unit, c.y + 8 * unit);
    expect(bridge.ink / bridge.cells).toBeGreaterThan(0.95);
  });
});

describe("the morph", () => {
  it("interpolates the fields: halfway, the shape is between the sphere and the mark, not both drawn over each other", () => {
    const c = WIDE.centre;
    const mw = WIDE.markWidth;
    const frame = createFrame();
    const body = (morph: number): number => {
      frameFor(frame, "holding", 1600, { firstLoop: false, flip: false, time: 3 });
      frame.morph = morph;
      frame.sweep = 0;
      frame.cloud = 0; // body only
      frame.solid = morph;
      const ink = new Uint8Array(wide.cols * wide.rows);
      paintDemo(wide, frame, ink);
      return inBox(wide, ink, c.x - mw, c.y - 140, c.x + mw, c.y + 140).ink;
    };
    const sphere = body(0);
    const half = body(0.5);
    const mark = body(1);
    expect(sphere).toBeGreaterThan(0);
    expect(mark).toBeGreaterThan(0);
    // Not a crossfade: the ink at half is not the sum of the two ends' ink, and not close to either end's value.
    expect(half).toBeLessThan(sphere + mark);
    expect(half).not.toBe(sphere);
    expect(half).not.toBe(mark);
  });

  it("is continuous: a small step in the morph changes only a little ink", () => {
    const frame = createFrame();
    const total = (morph: number): number => {
      frameFor(frame, "saving", 900, { firstLoop: false, flip: false, time: 3 });
      frame.morph = morph;
      frame.streamMode = 0;
      const ink = new Uint8Array(wide.cols * wide.rows);
      paintDemo(wide, frame, ink);
      return count(ink);
    };
    let prev = total(0);
    for (let m = 0.05; m <= 1.0001; m += 0.05) {
      const now = total(m);
      expect(Math.abs(now - prev)).toBeLessThan(0.18 * Math.max(prev, now));
      prev = now;
    }
  });
});

describe("the streams", () => {
  it("accelerate: the head covers more ground each moment", () => {
    let last = 0;
    let lastStep = 0;
    for (let tau = 0.1; tau <= 1; tau += 0.1) {
      const p = headProgress(tau);
      expect(p).toBeGreaterThan(last);
      expect(p - last).toBeGreaterThanOrEqual(lastStep - 1e-9);
      lastStep = p - last;
      last = p;
    }
    expect(headProgress(0)).toBe(0);
    expect(headProgress(1)).toBe(1);
    // After arrival the head runs on at the speed it had, so the tail drains into the target.
    expect(headProgress(1.5)).toBeGreaterThan(1.5);
  });

  it("grow a longer tail as they speed up", () => {
    expect(tailFraction(0)).toBeLessThan(tailFraction(0.5));
    expect(tailFraction(0.5)).toBeLessThan(tailFraction(1));
    expect(tailFraction(2)).toBe(1);
  });

  it("run from a chip or the agent to the centre on a save, and from the centre to the chips and the other agent on a resume", () => {
    const out = new Float32Array(2 * 2 * STREAM_GROUPS * 4);
    buildPaths(WIDE, wide.radius, out);
    const path = (mode: number, flip: number, g: number) => {
      const o = ((mode - 1) * 2 + flip) * STREAM_GROUPS * 4 + g * 4;
      return { x0: out[o], y0: out[o + 1], x1: out[o + 2], y1: out[o + 3] };
    };
    const c = WIDE.centre.x;
    // Save, left to right: starts left of the centre, ends before it.
    for (let g = 0; g < STREAM_GROUPS; g++) {
      const p = path(STREAM_IN, 0, g);
      expect(p.x0).toBeLessThan(p.x1);
      expect(p.x1).toBeLessThan(c);
    }
    // The agent's stream starts at the agent, on the rail.
    const agent = path(STREAM_IN, 0, AGENT_STREAM);
    expect(agent.x0).toBeCloseTo(WIDE.agents.left + WIDE.agents.radius + 6, 5);
    expect(agent.y0).toBe(WIDE.railY);
    // The chips' streams start at the chips' own heights.
    const ys = [0, 1, 2, 3].map((g) => path(STREAM_IN, 0, g).y0);
    expect(ys).toEqual([...ys].sort((a, b) => a - b));
    expect(new Set(ys).size).toBe(4);
    // Resume, left to right: starts at the centre, ends at the right.
    for (let g = 0; g < STREAM_GROUPS; g++) {
      const p = path(STREAM_OUT, 0, g);
      expect(p.x0).toBeGreaterThan(c);
      expect(p.x1).toBeGreaterThan(p.x0);
    }
    expect(path(STREAM_OUT, 0, AGENT_STREAM).x1).toBeCloseTo(WIDE.agents.right - WIDE.agents.radius - 8, 5);
    // The second direction is the mirror image.
    for (let g = 0; g < STREAM_GROUPS; g++) {
      const a = path(STREAM_IN, 0, g);
      const b = path(STREAM_IN, 1, g);
      if (g === AGENT_STREAM) continue;
      expect(b.x1).toBeCloseTo(2 * c - a.x1, 3);
      expect(b.x0).toBeGreaterThan(c);
    }
  });

  it("on a narrow stage, with no chips on the rail, every stream runs along the rail from the agent", () => {
    const out = new Float32Array(2 * 2 * STREAM_GROUPS * 4);
    buildPaths(NARROW, narrow.radius, out);
    for (let g = 0; g < STREAM_GROUPS; g++) {
      const o = g * 4;
      expect(out[o]).toBeCloseTo(NARROW.agents.left + NARROW.agents.radius + 6, 5);
      expect(out[o + 1]).toBe(NARROW.railY);
      expect(out[o + 3]).toBe(NARROW.railY);
    }
  });

  it("paint marks that travel: more ink between the source and the centre mid-save than before it, none past the target", () => {
    const quiet = render(wide, "working", 1200, { firstLoop: true });
    const frame = createFrame();
    const ink = new Uint8Array(wide.cols * wide.rows);
    frameFor(frame, "saving", 520, { firstLoop: true, flip: false, time: 3 });
    paintDemo(wide, frame, ink);
    const lane = [360, 150, 560, 270] as const;
    const during = inBox(wide, ink, lane[0], lane[1], lane[2], lane[3]);
    const before = inBox(wide, quiet, lane[0], lane[1], lane[2], lane[3]);
    expect(during.ink).toBeGreaterThan(before.ink + 20);
    // Nothing flows in the second half of the field, where a save never goes.
    expect(inBox(wide, ink, 900, 0, 1248, 420).ink).toBe(0);
  });

  it("flow the other way in the second direction", () => {
    const ink = render(wide, "saving", 520, { firstLoop: true, flip: true });
    const left = inBox(wide, ink, 0, 150, 300, 270).ink;
    const right = inBox(wide, ink, 700, 150, 1000, 270).ink;
    expect(right).toBeGreaterThan(left);
  });

  it("do not paint when nothing flows", () => {
    const frame: DemoFrame = createFrame();
    staticFrame(frame);
    const a = new Uint8Array(wide.cols * wide.rows);
    paintDemo(wide, frame, a);
    expect(inBox(wide, a, 0, 0, 330, 420).ink).toBe(0);
  });
});

describe("the tuning", () => {
  it("leaves the cloud room: the burst reaches less far than the field's half", () => {
    expect(DEMO_TUNING.burstReachX).toBeLessThan(0.6);
    expect(DEMO_TUNING.moatMark).toBeGreaterThan(DEMO_TUNING.moatSphere);
    expect(DEMO_TUNING.edgeMark).toBeGreaterThan(DEMO_TUNING.edgeSphere);
  });
});
