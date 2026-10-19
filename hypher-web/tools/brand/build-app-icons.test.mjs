import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HYPHER_MARK_PATH } from "../../src/components/hypherMarkPath";
import manifest from "../../src/app/manifest";
import {
  INK,
  MASKABLE_WIDTH_FRACTION,
  OUTPUTS,
  PAPER,
  PIXEL_TOLERANCE,
  SMALL_MAX,
  SNAP_MAX,
  checkOutputs,
  diffImages,
  generateOutputs,
  glyphFor,
  glyphSvg,
  main,
  packIco,
  parseIco,
  placeGlyph,
  renderPng,
  tileRules,
  tileSvg,
  writeOutputs,
} from "./build-app-icons.mjs";
import {
  GLYPH_LARGE,
  GLYPH_SMALL,
  LEAN,
  ORIGINAL_WIDTHS,
  bounds,
  glyphBounds,
  glyphInkBounds,
  inkBounds,
  leanSplit,
  markPolygon,
  roundedPath,
} from "./mark-geometry.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const webRoot = path.join(repoRoot, "hypher-web");
const read = (file) => readFileSync(path.join(repoRoot, file));

/** Endpoints of a path made of M, L, A, Z: { point, arc?: { r, sweep } }. */
function parseSegments(d) {
  const tokens = d.match(/[MLAZ]|-?\d*\.?\d+/g);
  const segments = [];
  for (let i = 0; i < tokens.length; ) {
    const command = tokens[i++];
    if (command === "Z") continue;
    const count = command === "A" ? 7 : 2;
    const n = tokens.slice(i, i + count).map(Number);
    i += count;
    segments.push(command === "A" ? { point: [n[5], n[6]], arc: { r: n[0], sweep: n[4] } } : { point: [n[0], n[1]] });
  }
  return segments;
}

/**
 * The ring of segments, starting at the vertex (x, y). A path that closes onto
 * its own start (ours ends with the arc into its first point) drops the
 * leading move, so every vertex appears once and keeps the type of the
 * segment that reaches it.
 */
function ringFrom(segments, [x, y]) {
  const ring = [...segments];
  const first = ring[0].point;
  const last = ring[ring.length - 1].point;
  if (first[0] === last[0] && first[1] === last[1]) ring.shift();
  const at = ring.findIndex((s) => s.point[0] === x && s.point[1] === y);
  return [...ring.slice(at), ...ring.slice(0, at)];
}

async function decode(file) {
  const { data, info } = await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const pixel = (x, y) => Array.from(data.subarray((y * info.width + x) * 4, (y * info.width + x) * 4 + 4));
  return { data, width: info.width, height: info.height, pixel };
}

const hex = (rgba) => `#${rgba.slice(0, 3).map((v) => v.toString(16).padStart(2, "0")).join("").toUpperCase()}`;

/** Bounding box of the paper-coloured glyph pixels: luminance above the midpoint of ink and paper, and mostly opaque. */
function glyphBox({ data, width, height }) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      if (data[i + 3] > 127 && data[i] > 0x88) {
        minX = Math.min(minX, x);
        maxX = Math.max(maxX, x);
        minY = Math.min(minY, y);
        maxY = Math.max(maxY, y);
      }
    }
  }
  return { minX, minY, maxX: maxX + 1, maxY: maxY + 1 };
}

describe("mark geometry", () => {
  it("rebuilds HYPHER_MARK_PATH from the original widths", () => {
    const ours = ringFrom(parseSegments(roundedPath(markPolygon(ORIGINAL_WIDTHS))), [0, 6]);
    const theirs = ringFrom(parseSegments(HYPHER_MARK_PATH), [0, 6]);
    expect(ours).toHaveLength(theirs.length);
    ours.forEach((segment, i) => {
      const want = theirs[i];
      // The original path is hand-rounded to two decimals; 0.01 is its own precision.
      expect(Math.abs(segment.point[0] - want.point[0]), `segment ${i} x`).toBeLessThanOrEqual(0.01);
      expect(Math.abs(segment.point[1] - want.point[1]), `segment ${i} y`).toBeLessThanOrEqual(0.01);
      // The segment into the start vertex is a line here and the path's closing line there.
      if (i > 0) {
        expect(Boolean(segment.arc), `segment ${i} is an arc`).toBe(Boolean(want.arc));
        if (want.arc) expect(segment.arc).toEqual(want.arc);
      }
    });
  });

  it("reads LEAN from the shipped mark's own right edge", () => {
    const ring = ringFrom(parseSegments(HYPHER_MARK_PATH), [0, 6]);
    const at = ([x, y]) => ring.find((s) => s.point[0] === x && s.point[1] === y).point;
    // The right block's right edge runs between two of the path's own points.
    const [rightTop, rightBottom] = [at([368.97, 4.61]), at([395.03, 74.7])];
    expect(LEAN).toBeCloseTo((rightBottom[0] - rightTop[0]) / (rightBottom[1] - rightTop[1]), 9);
    // The rebuilt polygon (which the first test pins to the path) has the same line: right edge 5 → 6.
    const p = markPolygon(ORIGINAL_WIDTHS);
    expect(LEAN).toBeCloseTo((p[6][0] - p[5][0]) / (p[6][1] - p[5][1]), 9);
    // About 20.4° of lean.
    expect((Math.atan(LEAN) * 180) / Math.PI).toBeCloseTo(20.4, 1);
  });

  it("measures the drawn ink inside the polygon's box", () => {
    const original = markPolygon(ORIGINAL_WIDTHS);
    expect(bounds(original).maxX).toBeCloseTo(397, 2); // the original viewBox
    const ink = inkBounds(original);
    expect(ink.minX).toBeCloseTo(0, 6);
    expect(ink.maxX).toBeCloseTo(395.28, 1); // the lower-right corner is rounded: the path's own maximum is 395.03 at an arc end
    expect(ink.maxX).toBeLessThan(bounds(original).maxX);
  });
});

/** Distance from a point to the infinite line through a and b. */
function distanceToLine([px, py], [ax, ay], [bx, by]) {
  return Math.abs((bx - ax) * (ay - py) - (ax - px) * (by - ay)) / Math.hypot(bx - ax, by - ay);
}

/** Twice the signed area: above 0 is clockwise on screen (y down). */
const shoelace = (polygon) => polygon.reduce((sum, [x, y], i) => {
  const [nx, ny] = polygon[(i + 1) % polygon.length];
  return sum + (x * ny - nx * y);
}, 0);

/** Cross product of the edge into corner i and the edge out of it: above 0 is a right (clockwise) turn on screen. */
function turn(polygon, i) {
  const [a, p, b] = [polygon[(i + polygon.length - 1) % polygon.length], polygon[i], polygon[(i + 1) % polygon.length]];
  return (p[0] - a[0]) * (b[1] - p[1]) - (p[1] - a[1]) * (b[0] - p[0]);
}

describe("the lean-split glyph", () => {
  const bridgeHeight = markPolygon(ORIGINAL_WIDTHS)[9][1] - markPolygon(ORIGINAL_WIDTHS)[2][1]; // the bridge's bottom edge (64) minus its top edge (24)
  /** Run per unit of height from corner a to corner b. */
  const slope = (a, b) => (b[0] - a[0]) / (b[1] - a[1]);

  it("pins the two drawings", () => {
    expect(bridgeHeight).toBe(40);
    expect(GLYPH_LARGE).toEqual({ unit: 40, gap: 10 });
    expect(GLYPH_SMALL).toEqual({ unit: 40, gap: 16 });
  });

  describe.each([["LARGE", GLYPH_LARGE], ["SMALL", GLYPH_SMALL]])("%s", (_name, measures) => {
    const { unit, gap } = measures;
    const [left, right] = leanSplit(measures);
    // Both blocks, clockwise from the top-left: 0 top-left, 1 top-right, 2 bottom-right, 3 bottom-left.

    it("is two blocks, as tall as the mark: 2 × the bridge height", () => {
      expect(unit).toBe(bridgeHeight);
      expect(leanSplit(measures)).toHaveLength(2);
      for (const [name, block] of [["left", left], ["right", right]]) {
        expect(block, `${name} block corners`).toHaveLength(4);
        expect(block[0][1], `${name} top`).toBe(0);
        expect(block[1][1], `${name} top`).toBe(0);
        expect(block[2][1], `${name} bottom`).toBe(2 * bridgeHeight);
        expect(block[3][1], `${name} bottom`).toBe(2 * bridgeHeight);
      }
      const box = glyphBounds([left, right]);
      expect([box.minX, box.minY, box.maxY]).toEqual([0, 0, 80]);
    });

    it("sets both top widths to the mark's bridge height", () => {
      expect(left[1][0] - left[0][0], "left block").toBe(bridgeHeight);
      expect(right[1][0] - right[0][0], "right block").toBeCloseTo(bridgeHeight, 9);
    });

    it("draws the left block's left edge vertical", () => {
      expect(left[0][0]).toBe(0);
      expect(left[3][0]).toBe(0);
    });

    it("leans all three slanted edges like the mark's right block", () => {
      expect(slope(left[1], left[2]), "left block's right edge").toBeCloseTo(LEAN, 9);
      expect(slope(right[0], right[3]), "right block's left edge").toBeCloseTo(LEAN, 9);
      expect(slope(right[1], right[2]), "right block's right edge").toBeCloseTo(LEAN, 9);
      // The left block's bottom-right is a full height of lean past its top-right.
      expect(left[2][0]).toBeCloseTo(unit + 2 * unit * LEAN, 9);
    });

    it("sets the gap between the blocks, measured across the lean, to the gap, from top to bottom", () => {
      // The right block's left edge against the line of the left block's right edge, at both ends.
      expect(distanceToLine(right[0], left[1], left[2]), "top").toBeCloseTo(gap, 2);
      expect(distanceToLine(right[3], left[1], left[2]), "bottom").toBeCloseTo(gap, 2);
      // And the other way round.
      expect(distanceToLine(left[1], right[0], right[3]), "top, from the left block").toBeCloseTo(gap, 2);
      expect(distanceToLine(left[2], right[0], right[3]), "bottom, from the left block").toBeCloseTo(gap, 2);
      // The same distance at the top and at the bottom, along a row too.
      expect(right[3][0] - left[2][0], "row gap at the bottom").toBeCloseTo(right[0][0] - left[1][0], 9);
    });

    it("rounds every corner to 4, the mark's outer radius, with no concave corner", () => {
      expect(new Set(markPolygon(ORIGINAL_WIDTHS).map((c) => c[2]))).toEqual(new Set([4, 2]));
      for (const block of [left, right]) {
        expect(block.map((c) => c[2])).toEqual([4, 4, 4, 4]);
        // A clockwise polygon turns right at every convex corner.
        block.forEach((_corner, i) => expect(turn(block, i), `corner ${i}`).toBeGreaterThan(0));
      }
    });

    it("draws both blocks clockwise, the right block clear of the left", () => {
      expect(shoelace(left)).toBeGreaterThan(0);
      expect(shoelace(right)).toBeGreaterThan(0);
      expect(right[0][0]).toBeGreaterThan(left[1][0]);
      expect(right[3][0]).toBeGreaterThan(left[2][0]);
    });
  });

  it("shares the left block between the drawings and moves only the right block, along a row", () => {
    const [largeLeft, largeRight] = leanSplit(GLYPH_LARGE);
    const [smallLeft, smallRight] = leanSplit(GLYPH_SMALL);
    expect(smallLeft).toEqual(largeLeft);
    const shift = (GLYPH_SMALL.gap - GLYPH_LARGE.gap) * Math.hypot(1, LEAN);
    smallRight.forEach(([x, y, r], i) => {
      expect(x - largeRight[i][0], `corner ${i}`).toBeCloseTo(shift, 9);
      expect([y, r]).toEqual([largeRight[i][1], largeRight[i][2]]);
    });
  });

  it("measures the box and the drawn ink: both blocks, the ink inside the box where a corner is rounded", () => {
    // [measures, box width, ink width / height]
    for (const [measures, boxWidth, ratio] of [[GLYPH_LARGE, 120.41, 1.48], [GLYPH_SMALL, 126.81, 1.56]]) {
      const polygons = leanSplit(measures);
      const box = glyphBounds(polygons);
      const ink = glyphInkBounds(polygons);
      expect(box.maxX - box.minX).toBeCloseTo(boxWidth, 2);
      expect((ink.maxX - ink.minX) / (ink.maxY - ink.minY)).toBeCloseTo(ratio, 2);
      expect(ink.maxX).toBeLessThan(box.maxX); // the right block's bottom-right tip is rounded
      expect(ink.minX).toBeCloseTo(box.minX, 6);
      expect(ink.minY).toBeCloseTo(box.minY, 6);
      expect(ink.maxY).toBeCloseTo(box.maxY, 6);
    }
  });
});

describe("glyph placement", () => {
  const sizes = [16, 32, 48, 96, 180, 192, 512, 1024];

  it("draws SMALL up to 32px and LARGE from 48px", () => {
    expect(SMALL_MAX).toBe(32);
    for (const size of [16, 24, 32]) expect(glyphFor(size), `${size}px`).toEqual(leanSplit(GLYPH_SMALL));
    for (const size of [48, 96, 180, 512, 1024]) expect(glyphFor(size), `${size}px`).toEqual(leanSplit(GLYPH_LARGE));
    // placeGlyph draws what glyphFor names: the same gap, scaled.
    for (const size of [16, 32, 48, 512]) {
      const { scale, polygons } = placeGlyph({ size, widthFraction: tileRules(size).widthFraction });
      const [left, right] = polygons;
      const { gap } = size <= SMALL_MAX ? GLYPH_SMALL : GLYPH_LARGE;
      expect(distanceToLine(right[0], left[1], left[2]), `${size}px`).toBeCloseTo(gap * scale, 6);
    }
  });

  it.each(sizes)("centres the drawn glyph in a %ipx tile", (size) => {
    const { widthFraction } = tileRules(size);
    const snap = size <= SNAP_MAX;
    const { polygons } = placeGlyph({ size, widthFraction, snap });
    const ink = glyphInkBounds(polygons);
    // Snapped glyphs sit on whole pixels, so their centre may be up to half a pixel off; the rest are exact.
    const limit = snap ? 0.5 : 1e-6;
    expect(Math.abs((ink.minX + ink.maxX) / 2 - size / 2)).toBeLessThanOrEqual(limit + 1e-9);
    expect(Math.abs((ink.minY + ink.maxY) / 2 - size / 2)).toBeLessThanOrEqual(limit + 1e-9);
  });

  it.each([16, 32, 48])("snaps the %ipx glyph: whole ink height, whole top-left", (size) => {
    const { widthFraction } = tileRules(size);
    const { polygons } = placeGlyph({ size, widthFraction, snap: true });
    const ink = glyphInkBounds(polygons);
    // The gap is diagonal, so only the outer edges can sit on pixel edges: top, bottom, and the left block's left edge.
    for (const value of [ink.maxY - ink.minY, ink.minX, ink.minY]) {
      expect(Math.abs(value - Math.round(value)), `${value}`).toBeLessThan(1e-3);
    }
  });

  it("leaves the larger sizes unsnapped, at their exact fractions", () => {
    const { widthFraction } = tileRules(512);
    const { polygons } = placeGlyph({ size: 512, widthFraction });
    const ink = glyphInkBounds(polygons);
    expect(Math.abs(ink.maxY - ink.minY - Math.round(ink.maxY - ink.minY))).toBeGreaterThan(0.01);
  });

  it.each([48, 96, 180, 192, 512, 1024])("sets the glyph box to the width fraction of a %ipx tile", (size) => {
    const { widthFraction } = tileRules(size);
    const { polygons } = placeGlyph({ size, widthFraction });
    const box = glyphBounds(polygons);
    expect((box.maxX - box.minX) / size).toBeCloseTo(widthFraction, 3);
  });

  it("makes SMALL's gap wider than LARGE's at 16px, by the ratio of the gaps", () => {
    const { widthFraction } = tileRules(16);
    const small = placeGlyph({ size: 16, widthFraction, snap: true });
    const large = placeGlyph({ size: 16, widthFraction, snap: true, drawing: leanSplit(GLYPH_LARGE) });
    const across = ([left, right]) => distanceToLine(right[0], left[1], left[2]);
    expect(across(small.polygons)).toBeCloseTo(GLYPH_SMALL.gap * small.scale, 6);
    expect(across(large.polygons)).toBeCloseTo(GLYPH_LARGE.gap * large.scale, 6);
    expect(across(small.polygons)).toBeGreaterThan(across(large.polygons));
    // 1.6px against 1.0px: SMALL clears a pixel with room to spare, LARGE's has none to spare.
    expect(across(small.polygons)).toBeGreaterThan(1.5);
    expect(across(large.polygons)).toBeLessThan(1.1);
  });

  it("uses the favicon fraction up to 32px and the standard one from 48px", () => {
    expect(tileRules(16)).toEqual({ widthFraction: 0.76, radiusFraction: 0.2 });
    expect(tileRules(32)).toEqual({ widthFraction: 0.76, radiusFraction: 0.2 });
    expect(tileRules(48)).toEqual({ widthFraction: 0.62, radiusFraction: 0.225 });
    expect(tileRules(512)).toEqual({ widthFraction: 0.62, radiusFraction: 0.225 });
  });
});

describe("SVG outputs", () => {
  it("draws the LARGE glyph alone in a 121 × 84 box, ink between y 2 and 82 like the mark's, with the brand mark's fill", () => {
    const svg = glyphSvg();
    expect(svg).toContain('width="121" height="84" viewBox="0 0 121 84" fill="none"');
    // Both blocks in one path, the LARGE drawing, moved down 2 so its 80 of height sits at the mark's y 2 to 82.
    const moved = leanSplit(GLYPH_LARGE).map((polygon) => polygon.map(([x, y, r]) => [x, y + 2, r]));
    expect(svg).toContain(`d="${moved.map(roundedPath).join("")}" fill="#171717"`);
    const markBox = bounds(markPolygon(ORIGINAL_WIDTHS));
    const glyphBox = glyphBounds(moved);
    expect(glyphBox.minY).toBeCloseTo(markBox.minY, 2);
    expect(glyphBox.maxY).toBeCloseTo(markBox.maxY, 2); // the mark's sharp lower-right corner sits 0.0004 below 82
    const mark = read("hypher-web/public/brand/hypher-mark.svg").toString();
    expect(mark).toContain('height="84"');
    expect(mark).toContain('fill="#171717"');
    // Same attribute style as the mark: width, height, viewBox, fill, then the namespace.
    expect(svg.split("\n")[0].replace(/"[^"]*"/g, '""')).toBe(mark.split("\n")[0].replace(/"[^"]*"/g, '""'));
  });

  it("draws the master full bleed, with no rounding", () => {
    const svg = read("hypher-web/public/brand/hypher-app-icon.svg").toString();
    expect(svg).toContain('viewBox="0 0 1024 1024"');
    expect(svg).toContain(`<rect width="1024" height="1024" fill="${INK}"/>`);
    expect(svg).not.toContain("rx=");
    expect(svg).toContain(`fill="${PAPER}"`);
  });

  it("rounds the favicon tile at 0.2 of 32", () => {
    expect(read("hypher-web/src/app/icon.svg").toString()).toContain('viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg">\n<rect width="32" height="32" rx="6.4"');
  });

  it("keeps the Cursor logo's markup: rx 28, role, and label", () => {
    const svg = read("extensions/cursor/assets/logo.svg").toString();
    expect(svg).toContain('<rect width="128" height="128" rx="28" fill="#111111"/>');
    expect(svg).toContain('role="img" aria-label="Hypher"');
    expect(svg).toContain('fill="#F4F4F1"');
  });

  it("centres a tile with a margin and offsets its rect", () => {
    const svg = tileSvg({ canvas: 128, tile: 96, radius: 21.6, widthFraction: 0.62 });
    expect(svg).toContain('<rect x="16" y="16" width="96" height="96" rx="21.6"');
  });
});

describe("ICO container", () => {
  it("writes a 6-byte header, 16-byte entries, then the payloads", () => {
    const a = Buffer.from("aaaa");
    const b = Buffer.from("bbbbbb");
    const ico = packIco([{ size: 16, data: a }, { size: 256, data: b }]);
    expect(ico.length).toBe(6 + 32 + a.length + b.length);
    expect([ico.readUInt16LE(0), ico.readUInt16LE(2), ico.readUInt16LE(4)]).toEqual([0, 1, 2]);
    const { entries } = parseIco(ico);
    expect(entries.map((e) => [e.width, e.height, e.bitCount])).toEqual([[16, 16, 32], [256, 256, 32]]);
    expect(entries[0].data.equals(a)).toBe(true);
    expect(entries[1].data.equals(b)).toBe(true);
  });

  it("rejects what is not an ICO file", () => {
    expect(() => parseIco(Buffer.from("PNG"))).toThrow(/not an ICO/);
    expect(() => parseIco(Buffer.from([0, 0, 2, 0, 1, 0]))).toThrow(/not an ICO/);
  });
});

describe("outputs on disk", () => {
  /** @type {Awaited<ReturnType<typeof generateOutputs>>} */
  let generated;
  beforeAll(async () => {
    generated = await generateOutputs();
  });

  it("lists every output once", () => {
    const files = OUTPUTS.map((o) => o.path);
    expect(new Set(files).size).toBe(files.length);
    expect([...files].sort()).toEqual(
      [
        "extensions/chrome/icons/128.png",
        "extensions/chrome/icons/16.png",
        "extensions/chrome/icons/32.png",
        "extensions/chrome/icons/48.png",
        "extensions/cursor/assets/logo.svg",
        "hypher-web/public/brand/app-icon-192.png",
        "hypher-web/public/brand/app-icon-512.png",
        "hypher-web/public/brand/app-icon-maskable-512.png",
        "hypher-web/public/brand/hypher-app-icon.svg",
        "hypher-web/public/brand/hypher-glyph.svg",
        "hypher-web/src/app/apple-icon.png",
        "hypher-web/src/app/favicon.ico",
        "hypher-web/src/app/icon.svg",
      ].sort(),
    );
  });

  it("has every output on disk, and --check passes", async () => {
    for (const { path: file } of OUTPUTS) expect(existsSync(path.join(repoRoot, file)), file).toBe(true);
    expect(await checkOutputs(repoRoot, generated)).toEqual([]);
  });

  it("sizes every PNG as its name says", () => {
    const sizes = {
      "hypher-web/src/app/apple-icon.png": 180,
      "hypher-web/public/brand/app-icon-192.png": 192,
      "hypher-web/public/brand/app-icon-512.png": 512,
      "hypher-web/public/brand/app-icon-maskable-512.png": 512,
      "extensions/chrome/icons/16.png": 16,
      "extensions/chrome/icons/32.png": 32,
      "extensions/chrome/icons/48.png": 48,
      "extensions/chrome/icons/128.png": 128,
    };
    for (const [file, size] of Object.entries(sizes)) {
      const png = read(file);
      expect(png.subarray(1, 4).toString(), file).toBe("PNG");
      // IHDR: width and height are big-endian 32-bit integers at bytes 16 and 20.
      expect([png.readUInt32BE(16), png.readUInt32BE(20)], file).toEqual([size, size]);
    }
  });

  it("lists exactly the 16, 32, and 48 PNG images in favicon.ico", () => {
    const { type, entries } = parseIco(read("hypher-web/src/app/favicon.ico"));
    expect(type).toBe(1);
    expect(entries.map((e) => [e.width, e.height])).toEqual([[16, 16], [32, 32], [48, 48]]);
    for (const entry of entries) {
      expect(entry.data.subarray(1, 4).toString()).toBe("PNG");
      expect([entry.data.readUInt32BE(16), entry.data.readUInt32BE(20)]).toEqual([entry.width, entry.height]);
      expect(entry.bitCount).toBe(32);
    }
  });

  it("uses the Chrome extension's 16, 32, 48 as the favicon's images", async () => {
    const { entries } = parseIco(read("hypher-web/src/app/favicon.ico"));
    for (const entry of entries) {
      expect(await diffImages(read(`extensions/chrome/icons/${entry.width}.png`), entry.data)).toBeNull();
    }
  });

  it("makes apple-icon.png opaque: no alpha channel, no transparent pixel", async () => {
    const file = read("hypher-web/src/app/apple-icon.png");
    expect((await sharp(file).metadata()).hasAlpha).toBe(false);
    const { data } = await decode(file);
    for (let i = 3; i < data.length; i += 4) expect(data[i]).toBe(255);
  });

  it("bleeds the maskable icon to every edge, with the glyph inside the safe zone", async () => {
    const image = await decode(read("hypher-web/public/brand/app-icon-maskable-512.png"));
    expect((await sharp(read("hypher-web/public/brand/app-icon-maskable-512.png")).metadata()).hasAlpha).toBe(false);
    for (const [x, y] of [[0, 0], [511, 0], [0, 511], [511, 511], [255, 0], [0, 255], [511, 255], [255, 511]]) {
      expect(hex(image.pixel(x, y)), `(${x}, ${y})`).toBe(INK);
    }
    const box = glyphBox(image);
    expect((box.maxX - box.minX) / 512).toBeCloseTo(MASKABLE_WIDTH_FRACTION, 1);
    // Android keeps a circle of 40% radius. Every corner of the glyph's box must be inside it.
    for (const [x, y] of [[box.minX, box.minY], [box.maxX, box.minY], [box.minX, box.maxY], [box.maxX, box.maxY]]) {
      expect(Math.hypot(x - 256, y - 256)).toBeLessThanOrEqual(0.4 * 512);
    }
  });

  it("rounds the 192 and 512 tiles to transparent corners", async () => {
    for (const size of [192, 512]) {
      const image = await decode(read(`hypher-web/public/brand/app-icon-${size}.png`));
      expect(image.pixel(0, 0)[3]).toBe(0);
      expect(image.pixel(size - 1, size - 1)[3]).toBe(0);
      expect(image.pixel(size / 2, 0)[3]).toBe(255); // the middle of an edge is not rounded
      expect(hex(image.pixel(size / 2, 2))).toBe(INK);
    }
  });

  it("puts Chrome's 128 icon in a 96px tile with 16px of transparent margin", async () => {
    const image = await decode(read("extensions/chrome/icons/128.png"));
    for (let y = 0; y < 128; y += 1) {
      for (let x = 0; x < 128; x += 1) {
        if (x < 16 || x >= 112 || y < 16 || y >= 112) expect(image.pixel(x, y)[3], `(${x}, ${y})`).toBe(0);
      }
    }
    expect(image.pixel(64, 16)[3]).toBe(255);
    expect(image.pixel(16, 64)[3]).toBe(255);
    expect(image.pixel(111, 64)[3]).toBe(255);
    expect(image.pixel(64, 111)[3]).toBe(255);
    expect(image.pixel(16, 16)[3]).toBe(0); // the tile's own corner is rounded
  });

  it("centres the drawn glyph in every raster icon within a pixel", async () => {
    const tiles = [
      ["extensions/chrome/icons/16.png", 0, 16],
      ["extensions/chrome/icons/32.png", 0, 32],
      ["extensions/chrome/icons/48.png", 0, 48],
      ["extensions/chrome/icons/128.png", 16, 96],
      ["hypher-web/src/app/apple-icon.png", 0, 180],
      ["hypher-web/public/brand/app-icon-192.png", 0, 192],
      ["hypher-web/public/brand/app-icon-512.png", 0, 512],
      ["hypher-web/public/brand/app-icon-maskable-512.png", 0, 512],
    ];
    for (const [file, offset, size] of tiles) {
      const box = glyphBox(await decode(read(file)));
      expect(Math.abs(box.minX - offset - (offset + size - box.maxX)), `${file} horizontal`).toBeLessThanOrEqual(1.5);
      expect(Math.abs(box.minY - offset - (offset + size - box.maxY)), `${file} vertical`).toBeLessThanOrEqual(1.5);
    }
  });

  it("snaps the 16, 32, and 48 glyphs to whole pixels: hard top, bottom, and left edges", async () => {
    for (const size of [16, 32, 48]) {
      const image = await decode(read(`extensions/chrome/icons/${size}.png`));
      const box = glyphBox(image);
      // The left block's top and bottom rows are fully paper-coloured where its corners are not rounded.
      const x = Math.round(box.minX + (box.maxX - box.minX) * 0.15);
      expect(image.pixel(x, box.minY)[0], `${size}px top row at x ${x}`).toBeGreaterThan(0xee);
      expect(image.pixel(x, box.minY - 1)[0], `${size}px row above`).toBeLessThan(0x20);
      expect(image.pixel(x, box.maxY - 1)[0], `${size}px bottom row at x ${x}`).toBeGreaterThan(0xee);
      expect(image.pixel(x, box.maxY)[0], `${size}px row below`).toBeLessThan(0x20);
      // The left block's vertical left edge sits on a pixel edge: paper in the first column, ink just outside it.
      const y = Math.floor((box.minY + box.maxY) / 2);
      expect(image.pixel(box.minX, y)[0], `${size}px left column at y ${y}`).toBeGreaterThan(0xee);
      expect(image.pixel(box.minX - 1, y)[0], `${size}px column left of it`).toBeLessThan(0x20);
    }
  });

  /**
   * The darkest pixel on row y between the glyph's first and last paper pixel.
   * Inside a block every pixel is paper, so the minimum is the gap: ink (0x11)
   * when a pixel of it is fully open, higher where anti-aliasing fills it in.
   */
  const gapFloor = (image, y, box) => {
    const row = Array.from({ length: box.maxX - box.minX }, (_, i) => image.pixel(box.minX + i, y)[0]);
    const first = row.findIndex((v) => v > 0xaa);
    const last = row.length - 1 - [...row].reverse().findIndex((v) => v > 0xaa);
    return Math.min(...row.slice(first, last + 1));
  };
  const OPEN = 0x40;

  it("keeps the diagonal gap open at 16, 32, and 48: a row-crossing of ink between the blocks on every row", async () => {
    for (const size of [16, 32, 48]) {
      const image = await decode(read(`extensions/chrome/icons/${size}.png`));
      const box = glyphBox(image);
      const middle = Math.floor((box.minY + box.maxY) / 2);
      // Along the scanline through the glyph's middle: paper, then ink, then paper.
      expect(gapFloor(image, middle, box), `${size}px middle row`).toBeLessThanOrEqual(OPEN);
      for (let y = box.minY; y < box.maxY; y += 1) {
        expect(gapFloor(image, y, box), `${size}px row ${y - box.minY}`).toBeLessThanOrEqual(OPEN);
      }
    }
  });

  it("closes LARGE's gap on some rows at 16px, which is why SMALL's is wider", async () => {
    const tile = { canvas: 16, radius: 0.2 * 16, widthFraction: tileRules(16).widthFraction, snap: true };
    const render = async (drawing) => decode(await renderPng(tileSvg({ ...tile, drawing })));
    const small = await render(leanSplit(GLYPH_SMALL));
    const large = await render(leanSplit(GLYPH_LARGE));
    const rows = (image) => {
      const box = glyphBox(image);
      return Array.from({ length: box.maxY - box.minY }, (_, i) => gapFloor(image, box.minY + i, box));
    };
    expect(Math.max(...rows(small))).toBeLessThanOrEqual(OPEN); // every row open
    expect(Math.max(...rows(large))).toBeGreaterThan(OPEN); // at least one row where the gap is filled in
    // The shipped 16px icon is the SMALL drawing.
    expect(await diffImages(await renderPng(tileSvg({ ...tile, drawing: undefined })), read("extensions/chrome/icons/16.png"))).toBeNull();
  });
});

describe("--check", () => {
  /** @type {string} */
  let root;
  /** @type {Awaited<ReturnType<typeof generateOutputs>>} */
  let generated;
  beforeAll(async () => {
    generated = await generateOutputs();
    root = mkdtempSync(path.join(os.tmpdir(), "app-icons-"));
    writeOutputs(root, generated);
  });
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it("passes on a fresh write and leaves identical files alone", async () => {
    expect(await checkOutputs(root, generated)).toEqual([]);
    expect(writeOutputs(root, generated).written).toEqual([]);
  });

  it("lists a missing file", async () => {
    const copy = mkdtempSync(path.join(os.tmpdir(), "app-icons-empty-"));
    try {
      const problems = await checkOutputs(copy, generated);
      expect(problems).toHaveLength(OUTPUTS.length);
      expect(problems[0]).toMatch(/: missing$/);
    } finally {
      rmSync(copy, { recursive: true, force: true });
    }
  });

  it("fails an SVG that differs by one character", async () => {
    const file = path.join(root, "hypher-web/src/app/icon.svg");
    const text = readFileSync(file, "utf8");
    writeFileSync(file, text.replace("6.4", "6.5"));
    try {
      expect(await checkOutputs(root, generated)).toEqual(["hypher-web/src/app/icon.svg: text differs"]);
    } finally {
      writeFileSync(file, text);
    }
  });

  it("fails a PNG of another size and one whose pixels moved more than the tolerance", async () => {
    const expected = generated.find((o) => o.path === "extensions/chrome/icons/32.png").content;
    const wrongSize = await sharp(expected).resize(33, 33).png().toBuffer();
    expect(await diffImages(expected, wrongSize)).toMatch(/size is 33×33, expected 32×32/);

    const { data, info } = await sharp(expected).raw().toBuffer({ resolveWithObject: true });
    const nudge = async (by) => {
      const copy = Buffer.from(data);
      copy[(16 * info.width + 16) * info.channels] = Math.min(255, copy[(16 * info.width + 16) * info.channels] + by);
      return sharp(copy, { raw: { width: info.width, height: info.height, channels: info.channels } }).png().toBuffer();
    };
    expect(await diffImages(expected, await nudge(PIXEL_TOLERANCE))).toBeNull();
    expect(await diffImages(expected, await nudge(PIXEL_TOLERANCE + 1))).toMatch(/pixels differ by up to 3/);
  });

  it("fails an ICO that holds other sizes, and one that is not an ICO", async () => {
    const ico = path.join(root, "hypher-web/src/app/favicon.ico");
    const original = readFileSync(ico);
    const sixteen = generated.find((o) => o.path === "extensions/chrome/icons/16.png").content;
    try {
      writeFileSync(ico, packIco([{ size: 16, data: sixteen }]));
      expect(await checkOutputs(root, generated)).toEqual([
        "hypher-web/src/app/favicon.ico: holds 16×16, expected 16×16, 32×32, 48×48",
      ]);
      writeFileSync(ico, "not an icon");
      expect((await checkOutputs(root, generated))[0]).toMatch(/favicon\.ico: not an ICO file/);
    } finally {
      writeFileSync(ico, original);
    }
  });

  it("runs from the CLI entry point", async () => {
    const lines = [];
    const errors = [];
    const io = { log: (l) => lines.push(l), error: (l) => errors.push(l) };
    expect(await main(["--check", "--root", root], io)).toBe(0);
    expect(lines[0]).toMatch(/^App icons OK: 13 files/);

    const empty = mkdtempSync(path.join(os.tmpdir(), "app-icons-cli-"));
    try {
      expect(await main(["--check", "--root", empty], io)).toBe(1);
      expect(errors[0]).toMatch(/^13 app icons are out of date/);
      expect(errors).toContain("  hypher-web/src/app/favicon.ico: missing");
      expect(await main(["--root", empty], io)).toBe(0);
      expect(await checkOutputs(empty, generated)).toEqual([]);
    } finally {
      rmSync(empty, { recursive: true, force: true });
    }
    expect(await main(["--nope"], io)).toBe(2);
  });
});

describe("where the icons are wired in", () => {
  it("points every manifest icon at a file with the size and purpose it declares", async () => {
    const icons = manifest().icons ?? [];
    expect(icons.map((i) => i.purpose)).toEqual(["any", "any", "maskable"]);
    for (const icon of icons) {
      expect(icon.src.startsWith("/brand/")).toBe(true);
      const file = path.join(webRoot, "public", icon.src);
      expect(existsSync(file), icon.src).toBe(true);
      const { width, height, format } = await sharp(file).metadata();
      expect(`${width}x${height}`).toBe(icon.sizes);
      expect(`image/${format}`).toBe(icon.type);
    }
  });

  it("carries the site's name, description, start page, and colours", () => {
    const m = manifest();
    expect(m).toMatchObject({
      name: "Hypher",
      short_name: "Hypher",
      start_url: "/app",
      display: "standalone",
      background_color: "#EAEBE6",
      theme_color: "#EAEBE6",
    });
    const layout = readFileSync(path.join(webRoot, "src/app/layout.tsx"), "utf8");
    const description = layout.match(/description:\s*"([^"]+)"/)?.[1];
    expect(description).toBeTruthy();
    expect(m.description).toBe(description);
  });

  it("leaves the icons to Next's file conventions: no icons entry in layout metadata", () => {
    const layout = readFileSync(path.join(webRoot, "src/app/layout.tsx"), "utf8");
    expect(layout).not.toMatch(/\bicons\s*:/);
    for (const file of ["icon.svg", "favicon.ico", "apple-icon.png", "manifest.ts"]) {
      expect(existsSync(path.join(webRoot, "src/app", file)), file).toBe(true);
    }
  });

  it("points the Chrome extension manifest at icons that exist at their declared sizes", () => {
    const chrome = JSON.parse(read("extensions/chrome/manifest.json").toString());
    const declared = { ...chrome.icons, ...chrome.action.default_icon };
    expect(Object.keys(declared).sort()).toEqual(["128", "16", "32", "48"]);
    for (const [size, file] of Object.entries(declared)) {
      const full = path.join(repoRoot, "extensions/chrome", file);
      expect(existsSync(full), file).toBe(true);
      const png = readFileSync(full);
      expect([png.readUInt32BE(16), png.readUInt32BE(20)], file).toEqual([Number(size), Number(size)]);
    }
  });

  it("points the Cursor plugin at its logo", () => {
    const plugin = JSON.parse(read("extensions/cursor/.cursor-plugin/plugin.json").toString());
    expect(existsSync(path.join(repoRoot, "extensions/cursor", plugin.logo))).toBe(true);
  });
});
