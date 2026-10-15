import { describe, expect, it } from "vitest";
import { HYPHER_MARK_PATH, HYPHER_MARK_VIEWBOX } from "../hypherMarkPath";
import {
  buildMarkClips,
  circleLike,
  formatPathData,
  MARK_CLIPS,
  MARK_STAGE,
  parsePathData,
  pathBounds,
  pathSignature,
  placePath,
  type PathCommand,
} from "./hypherMarkMorph";

const mark = parsePathData(HYPHER_MARK_PATH);
const arcs = (cmds: PathCommand[]) => cmds.filter((c): c is Extract<PathCommand, { cmd: "A" }> => c.cmd === "A");
const dataOf = (clip: string) => /^path\("([^"]+)"\)$/.exec(clip)?.[1] ?? "";

describe("parsePathData", () => {
  it("reads the canonical mark: 12 arcs (8 corners, 4 inner fillets), 11 lines, closed", () => {
    expect(mark[0]).toEqual({ cmd: "M", x: 0, y: 6 });
    expect(mark.at(-1)).toEqual({ cmd: "Z" });
    expect(arcs(mark)).toHaveLength(12);
    expect(arcs(mark).filter((a) => a.sweep === 1)).toHaveLength(8);
    expect(arcs(mark).filter((a) => a.sweep === 0)).toHaveLength(4);
    expect(mark.filter((c) => c.cmd === "L")).toHaveLength(11);
  });

  it("round-trips: writing the mark back out and reading it again changes nothing", () => {
    expect(parsePathData(formatPathData(mark, 4))).toEqual(mark);
  });

  it("keeps the mark inside its viewBox", () => {
    const [, , w, h] = HYPHER_MARK_VIEWBOX.split(" ").map(Number);
    const b = pathBounds(mark);
    expect(b.x0).toBeGreaterThanOrEqual(0);
    expect(b.y0).toBeGreaterThanOrEqual(0);
    expect(b.x1).toBeLessThanOrEqual(w);
    expect(b.y1).toBeLessThanOrEqual(h);
  });

  it("fails loudly on what it does not support", () => {
    expect(() => parsePathData("M0 0h10")).toThrow(/unsupported/);
    expect(() => parsePathData("M0")).toThrow(/bad arguments/);
    expect(() => parsePathData("M0 0A1 1 0 2 1 5 5")).toThrow(/flags/);
  });
});

describe("placePath", () => {
  it("scales, then moves; arc radii scale and flags stay", () => {
    const moved = placePath(mark, { scale: 2, x: 10, y: -4 });
    expect(moved[0]).toEqual({ cmd: "M", x: 10, y: 8 });
    const first = arcs(moved)[0];
    expect(first.rx).toBe(8);
    expect(first.sweep).toBe(1);
    expect(first.x).toBe(18);
    expect(first.y).toBe(0);
  });
});

describe("circleLike", () => {
  const centre = { x: 100, y: 60 };
  const R = 50;
  const circle = circleLike(mark, centre, R);
  const angleOf = (c: { x: number; y: number }) => {
    // clockwise from the west point, 0..360
    const a = Math.atan2(c.y - centre.y, c.x - centre.x) - Math.PI;
    return ((((a * 180) / Math.PI) % 360) + 360) % 360;
  };
  const ends = circle.filter((c): c is Exclude<PathCommand, { cmd: "Z" }> => c.cmd !== "Z");

  it("has exactly the mark's commands in the same order, so CSS can animate between them", () => {
    expect(pathSignature(circle)).toBe(pathSignature(mark));
    expect(circle).toHaveLength(mark.length);
  });

  it("puts every command's end point on the circle", () => {
    for (const c of ends) expect(Math.hypot(c.x - centre.x, c.y - centre.y)).toBeCloseTo(R, 6);
  });

  it("starts at the west point and goes clockwise, never doubling back", () => {
    const m = circle[0] as { x: number; y: number };
    expect(m.x).toBeCloseTo(50, 6);
    expect(m.y).toBeCloseTo(60, 6);
    let prev = 0;
    ends.slice(1).forEach((c, i, all) => {
      let a = angleOf(c);
      if (i === all.length - 1 && a < 1e-6) a = 360; // the last corner closes the circle
      expect(a).toBeGreaterThanOrEqual(prev - 1e-6);
      prev = a;
    });
    expect(prev).toBeCloseTo(360, 4);
  });

  it("gives the eight rounded corners equal slices, each a proper (under 180 degrees) arc of the circle", () => {
    const corners = arcs(circle).filter((a) => a.sweep === 1);
    expect(corners).toHaveLength(8);
    for (const c of corners) {
      expect(c.rx).toBe(R);
      expect(c.ry).toBe(R);
      expect(c.rot).toBe(0);
      expect(c.large).toBe(0);
    }
    // Between the bridge's edges the corners are 40 degrees apart (8 corners and two 20 degree windows).
    const cornerAngles = corners.map(angleOf);
    expect(cornerAngles[1] - cornerAngles[0]).toBeCloseTo(40, 4);
    expect(cornerAngles[3] - cornerAngles[2]).toBeCloseTo(40, 4);
  });

  it("opens the bridge around the top and the bottom of the circle, symmetrically", () => {
    const top = circle.slice(circle.findIndex((c) => c.cmd === "A" && c.sweep === 0) - 1).slice(0, 5); // L, A, L, A, L
    expect(top.map((c) => c.cmd)).toEqual(["L", "A", "L", "A", "L"]);
    const angles = top.map((c) => angleOf(c as { x: number; y: number }));
    const mid = (angles[0] + angles[4]) / 2;
    expect(mid).toBeCloseTo(90, 4); // north: 90 degrees clockwise from west
    expect(angles[4] - angles[0]).toBeLessThan(20);
    for (let i = 1; i < 5; i++) expect(angles[i]).toBeGreaterThan(angles[i - 1]);

    const bottom = circle.slice(circle.map((c, i) => (c.cmd === "A" && c.sweep === 0 ? i : -1)).filter((i) => i > 0)[2] - 1).slice(0, 5);
    const bottomAngles = bottom.map((c) => angleOf(c as { x: number; y: number }));
    expect((bottomAngles[0] + bottomAngles[4]) / 2).toBeCloseTo(270, 4); // south
  });

  it("keeps the fillets as concave arcs, like the mark's, across a few degrees only", () => {
    const fillets = arcs(circle).filter((a) => a.sweep === 0);
    expect(fillets).toHaveLength(4);
    for (const f of fillets) {
      expect(f.large).toBe(0);
    }
  });

  it("leaves a single straight edge between two corners with no length", () => {
    const first = circle[1] as { x: number; y: number }; // corner 1 ends where its edge begins and ends
    const edge = circle[2] as { x: number; y: number };
    expect(edge.x).toBeCloseTo(first.x, 9);
    expect(edge.y).toBeCloseTo(first.y, 9);
  });

  it("refuses a path with nothing to round, or a spread with no room left", () => {
    expect(() => circleLike(parsePathData("M0 0L5 5L0 5Z"), centre, 10)).toThrow(/rounded corners/);
    expect(() => circleLike(mark, centre, R, 180)).toThrow(/no room/);
  });
});

describe("buildMarkClips", () => {
  it("builds two clip-path values that CSS can animate between", () => {
    expect(MARK_CLIPS.orb).toMatch(/^path\("M[^"]+Z"\)$/);
    expect(MARK_CLIPS.mark).toMatch(/^path\("M[^"]+Z"\)$/);
    expect(pathSignature(parsePathData(dataOf(MARK_CLIPS.orb)))).toBe(MARK_CLIPS.signature);
    expect(pathSignature(parsePathData(dataOf(MARK_CLIPS.mark)))).toBe(MARK_CLIPS.signature);
    expect(MARK_CLIPS.signature).toBe(pathSignature(mark));
  });

  it("places the finished mark in the middle of the box at the stage's width, with the mark's proportions", () => {
    const placed = parsePathData(dataOf(MARK_CLIPS.mark));
    const b = pathBounds(placed);
    expect(b.x1 - b.x0).toBeCloseTo(MARK_STAGE.markWidth, 2);
    expect((b.x0 + b.x1) / 2).toBeCloseTo(MARK_STAGE.width / 2, 2);
    expect((b.y0 + b.y1) / 2).toBeCloseTo(MARK_STAGE.height / 2, 2);
    const original = pathBounds(mark);
    expect((b.x1 - b.x0) / (b.y1 - b.y0)).toBeCloseTo((original.x1 - original.x0) / (original.y1 - original.y0), 2);
    expect(MARK_CLIPS.markSize.height).toBeCloseTo(b.y1 - b.y0, 2);
    expect(b.x0).toBeGreaterThanOrEqual(0);
    expect(b.x1).toBeLessThanOrEqual(MARK_STAGE.width);
  });

  it("is the same shape as the canonical mark, only scaled and moved", () => {
    const placed = parsePathData(dataOf(MARK_CLIPS.mark));
    const k = placed[2].cmd === "L" && mark[2].cmd === "L" ? (placed[2].x - (placed[0] as { x: number }).x) / (mark[2].x - (mark[0] as { x: number }).x) : NaN;
    expect(k).toBeGreaterThan(0);
    placed.forEach((c, i) => {
      const m = mark[i];
      if (c.cmd === "Z" || m.cmd === "Z") return;
      expect(c.cmd).toBe(m.cmd);
      if (c.cmd === "A" && m.cmd === "A") expect(c.rx / m.rx).toBeCloseTo(k, 2);
    });
  });

  it("centres the circle on the same point, inside the box, and as tall as the mark's blocks are not wide", () => {
    const orb = parsePathData(dataOf(MARK_CLIPS.orb));
    const b = pathBounds(orb);
    expect((b.x0 + b.x1) / 2).toBeCloseTo(MARK_STAGE.width / 2, 2);
    expect((b.y0 + b.y1) / 2).toBeCloseTo(MARK_STAGE.height / 2, 2);
    expect(b.x1 - b.x0).toBeCloseTo(MARK_STAGE.orbRadius * 2, 2);
    expect(b.y1 - b.y0).toBeCloseTo(MARK_STAGE.orbRadius * 2, 2);
    expect(b.y0).toBeGreaterThanOrEqual(0);
    expect(b.y1).toBeLessThanOrEqual(MARK_STAGE.height);
  });

  it("rejects a mark that leaves its viewBox", () => {
    expect(() => buildMarkClips(MARK_STAGE, HYPHER_MARK_PATH, "0 0 300 84")).toThrow(/viewBox/);
  });
});
