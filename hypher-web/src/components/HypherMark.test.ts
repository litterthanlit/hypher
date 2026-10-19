import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { HYPHER_MARK_PATH, HYPHER_MARK_VIEWBOX } from "./hypherMarkPath";
import { bounds, numbersShiftedInY, parsePath, suppliedLockup } from "./svgPath.testkit";

const read = (file: string) => readFileSync(path.resolve(__dirname, file), "utf8");

describe("canonical Hypher mark", () => {
  it("keeps public SVGs on the same path and native aspect as HypherMark", () => {
    const files = [
      path.resolve(__dirname, "../../public/hypher-logo.svg"),
      path.resolve(__dirname, "../../public/brand/hypher-mark.svg"),
    ];
    for (const file of files) {
      const svg = readFileSync(file, "utf8");
      expect(svg, file).toContain(`viewBox="${HYPHER_MARK_VIEWBOX}"`);
      expect(svg, file).toContain(HYPHER_MARK_PATH);
    }
  });

  it("is the supplied lockup's mark moved up by 5.25 in y and nothing else: the same commands, the same x, every y 5.25 less (to within 0.0005)", () => {
    const supplied = parsePath(suppliedLockup().paths[0]);
    const canonical = parsePath(HYPHER_MARK_PATH);
    expect(canonical.map((segment) => segment.command)).toEqual(supplied.map((segment) => segment.command));
    const expected = numbersShiftedInY(supplied, -5.25);
    expect(canonical).toHaveLength(expected.length);
    canonical.forEach((segment, index) => {
      expect(segment.numbers, `${segment.command} #${index}`).toHaveLength(expected[index].length);
      // The standalone mark was cut from an earlier lockup that held the same mark 9.5 lower, and its numbers were rounded then: the
      // supplied file writes some control points to five decimals where the mark has three or four, so a y can differ by 0.0004.
      segment.numbers.forEach((n, i) => expect(Math.abs(n - expected[index][i]), `${segment.command} #${index}.${i}`).toBeLessThan(0.0005));
    });
    // Moved up so that the right block's top is the box's top: it is the highest part of the mark.
    expect(bounds(HYPHER_MARK_PATH).minY).toBe(0);
    expect(bounds(suppliedLockup().paths[0]).minY).toBeCloseTo(5.25, 3);
  });

  it("draws the same path in public/hypher-logo.svg and public/brand/hypher-mark.svg, once, in the owner's ink", () => {
    for (const file of ["../../public/hypher-logo.svg", "../../public/brand/hypher-mark.svg"]) {
      const svg = read(file);
      expect([...svg.matchAll(/<path /g)], file).toHaveLength(1);
      expect(svg, file).toContain(`<path d="${HYPHER_MARK_PATH}" fill="#1C1C1C"/>`);
      const [, , width, height] = HYPHER_MARK_VIEWBOX.split(" ");
      expect(svg, file).toContain(`<svg width="${width}" height="${height}" viewBox="${HYPHER_MARK_VIEWBOX}"`);
    }
  });

  it("has a box that is the mark's true bounds (curves included), rounded out to whole units", () => {
    const [minX, minY, width, height] = HYPHER_MARK_VIEWBOX.split(" ").map(Number);
    const box = bounds(HYPHER_MARK_PATH);
    // The right edge is a curve that reaches past its own end point (445.102): the true bound is about 445.34.
    expect(box.maxX).toBeGreaterThan(445.3);
    expect(box.maxX).toBeLessThan(445.4);
    expect([minX, minY]).toEqual([Math.floor(box.minX), Math.floor(box.minY)]);
    expect([width, height]).toEqual([Math.ceil(box.maxX), Math.ceil(box.maxY)]);
    expect(HYPHER_MARK_VIEWBOX).toBe("0 0 446 94");
  });

  it("uses the mark's native aspect instead of the stretched cousin", () => {
    const [minX, minY, width, height] = HYPHER_MARK_VIEWBOX.split(" ").map(Number);
    expect(minX).toBe(0);
    expect(minY).toBe(0);
    expect(width / height).toBeCloseTo(446 / 94, 5);
  });

  it("tells the page's metadata the same size as the file it points at", () => {
    const [, , width, height] = HYPHER_MARK_VIEWBOX.split(" ");
    for (const file of ["../app/layout.tsx", "../app/page.tsx"]) {
      expect(read(file), file).toContain(`images: [{ url: "/hypher-logo.svg", width: ${width}, height: ${height}, alt: "hypher" }]`);
    }
  });
});
