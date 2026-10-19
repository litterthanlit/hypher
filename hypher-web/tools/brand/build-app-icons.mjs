#!/usr/bin/env node
/**
 * Draws every app icon from one geometry: the lean-split glyph in
 * tools/brand/mark-geometry.mjs, on an ink tile. The full Hypher mark stays
 * the logo; the icons draw only the glyph.
 *
 *   node tools/brand/build-app-icons.mjs                write every output
 *   node tools/brand/build-app-icons.mjs --check        regenerate in memory, fail if any output differs
 *   --root <dir>                                        write or read <dir>/<output path> (default: the repo root)
 *
 * The outputs are listed in OUTPUTS below. docs/icons.md ("App icons") says where each one shows.
 *
 * --check compares SVG text exactly. It compares PNG and ICO files by decoded
 * pixels (same size, every channel within 2), so a new sharp release that
 * encodes or anti-aliases a little differently does not fail CI.
 *
 * Depends on sharp, to turn SVG into PNG. The ICO container is written here.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import sharp from "sharp";
import { GLYPH_LARGE, GLYPH_SMALL, glyphBounds, glyphInkBounds, leanSplit, roundedPath } from "./mark-geometry.mjs";

// ─── Colours and rules ──────────────────────────────────────────────────

/** Tile ink and glyph paper: --text-primary and --bg-primary in docs/design-tokens.md. */
export const INK = "#111111";
export const PAPER = "#F4F4F1";
/** The fill of public/brand/hypher-mark.svg, kept for the standalone glyph. */
const MARK_FILL = "#171717";

/** Largest tile that gets the SMALL drawing and the favicon rules. Above this: the LARGE drawing. */
export const SMALL_MAX = 32;
/** Largest tile that is pixel-snapped. Above this the tile is drawn at its exact fractions. */
export const SNAP_MAX = 48;
/** Glyph width in a maskable icon: inside Android's safe zone (a circle of 80% of the icon). */
export const MASKABLE_WIDTH_FRACTION = 0.56;
export const PIXEL_TOLERANCE = 2;

/**
 * Glyph width and tile corner radius, as fractions of the tile, by tile size
 * in px. Favicon sizes fill more of the tile so the glyph stays readable.
 *
 * @param {number} tile
 */
export function tileRules(tile) {
  return tile <= SMALL_MAX ? { widthFraction: 0.76, radiusFraction: 0.2 } : { widthFraction: 0.62, radiusFraction: 0.225 };
}

// ─── Glyph placement ────────────────────────────────────────────────────

const GLYPH_LARGE_POLYGONS = leanSplit(GLYPH_LARGE);
const GLYPH_SMALL_POLYGONS = leanSplit(GLYPH_SMALL);

/**
 * The glyph's drawing for a tile: SMALL up to 32px, LARGE from 48px. Both are
 * [left, right] polygons in glyph units.
 *
 * @param {number} tile
 */
export function glyphFor(tile) {
  return tile <= SMALL_MAX ? GLYPH_SMALL_POLYGONS : GLYPH_LARGE_POLYGONS;
}

const round3 = (n) => Math.round(n * 1000) / 1000;
const fmt = (n) => String(round3(n));
/** Rounds halves down, so a glyph that cannot be centred exactly sits half a pixel high. */
const snapToPixel = (n) => Math.ceil(n - 0.5);

/** One path's data for a glyph: a subpath per polygon. */
const glyphPath = (polygons) => polygons.map(roundedPath).join("");

/**
 * The glyph's polygons, scaled and moved into a tile.
 *
 * The width is `widthFraction` of the tile, measured on the glyph's box (both
 * blocks together). The glyph is centred on its drawn ink, so rounded corners
 * do not pull it off centre. With `snap`, the scale makes the ink's height a
 * whole number of pixels and the ink box's top-left lands on whole pixels.
 * That keeps the top, bottom, and left edges of small icons crisp. The gap is
 * diagonal, so it cannot be snapped; SMALL's wider gap keeps it open instead.
 * The drawing is chosen by the tile's size; see glyphFor. The build never
 * overrides it; `drawing` is for tests that show what the other drawing would
 * look like at a size.
 *
 * @param {{ x?: number, y?: number, size: number, widthFraction: number, snap?: boolean, drawing?: ReturnType<typeof glyphFor> }} tile x, y: the tile's top-left on its canvas
 */
export function placeGlyph({ x = 0, y = 0, size, widthFraction, snap = false, drawing }) {
  const glyph = drawing ?? glyphFor(size);
  const box = glyphBounds(glyph);
  const ink = glyphInkBounds(glyph);
  const inkHeight = ink.maxY - ink.minY;
  let scale = (size * widthFraction) / (box.maxX - box.minX);
  if (snap) scale = Math.max(1, Math.round(scale * inkHeight)) / inkHeight;

  const inkWidthPx = (ink.maxX - ink.minX) * scale;
  const inkHeightPx = inkHeight * scale;
  let left = (size - inkWidthPx) / 2;
  let top = (size - inkHeightPx) / 2;
  if (snap) {
    left = snapToPixel(left);
    top = snapToPixel(top);
  }
  const tx = x + left - ink.minX * scale;
  const ty = y + top - ink.minY * scale;
  return {
    scale,
    polygons: glyph.map((polygon) => polygon.map(([cx, cy, r]) => [cx * scale + tx, cy * scale + ty, r * scale])),
  };
}

// ─── SVG ────────────────────────────────────────────────────────────────

const SVG_NS = "http://www.w3.org/2000/svg";

/**
 * @param {number} width
 * @param {number} height
 * @param {string[]} children already-indented lines
 * @param {{ namespaceFirst?: boolean, extra?: string }} [options] namespaceFirst: the Cursor logo's attribute order
 */
function svgFile(width, height, children, { namespaceFirst = false, extra = "" } = {}) {
  const size = `width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" fill="none"`;
  const open = namespaceFirst ? `<svg xmlns="${SVG_NS}" ${size}${extra}>` : `<svg ${size} xmlns="${SVG_NS}">`;
  return `${[open, ...children, "</svg>"].join("\n")}\n`;
}

/** The mark's SVG is 84 high with its drawing between y 2 and 82. */
const MARK_BOX_HEIGHT = 84;

/**
 * The LARGE glyph alone, in mark units, with no tile: 84 high with the ink
 * between y 2 and 82 like public/brand/hypher-mark.svg, so the two line up when
 * set at the same height. The box is as wide as the glyph's box, rounded up.
 */
export function glyphSvg() {
  const box = glyphBounds(GLYPH_LARGE_POLYGONS);
  const top = (MARK_BOX_HEIGHT - (box.maxY - box.minY)) / 2;
  const moved = GLYPH_LARGE_POLYGONS.map((polygon) => polygon.map(([x, y, r]) => [x, y + top, r]));
  return svgFile(Math.ceil(round3(box.maxX)), MARK_BOX_HEIGHT, [`<path d="${glyphPath(moved)}" fill="${MARK_FILL}"/>`]);
}

/**
 * An ink tile with the glyph in paper.
 *
 * @param {object} spec
 * @param {number} spec.canvas SVG width and height
 * @param {number} [spec.tile] the tile's size; the tile is centred on the canvas (default: all of it)
 * @param {number} [spec.radius] corner radius in px, 0 for full bleed
 * @param {number} spec.widthFraction glyph width as a fraction of the tile
 * @param {boolean} [spec.snap] pixel-snap the glyph; see placeGlyph
 * @param {ReturnType<typeof glyphFor>} [spec.drawing] see placeGlyph
 * @param {boolean} [spec.cursor] the Cursor logo's markup: role, label, indented children
 */
export function tileSvg({ canvas, tile = canvas, radius = 0, widthFraction, snap = false, drawing, cursor = false }) {
  const offset = (canvas - tile) / 2;
  const { polygons } = placeGlyph({ x: offset, y: offset, size: tile, widthFraction, snap, drawing });
  const position = offset ? ` x="${fmt(offset)}" y="${fmt(offset)}"` : "";
  const rounding = radius ? ` rx="${fmt(radius)}"` : "";
  const indent = cursor ? "  " : "";
  return svgFile(
    canvas,
    canvas,
    [
      `${indent}<rect${position} width="${fmt(tile)}" height="${fmt(tile)}"${rounding} fill="${INK}"/>`,
      `${indent}<path d="${glyphPath(polygons)}" fill="${PAPER}"/>`,
    ],
    cursor ? { namespaceFirst: true, extra: ' role="img" aria-label="Hypher"' } : {},
  );
}

// ─── PNG and ICO ────────────────────────────────────────────────────────

/**
 * @param {string} svg
 * @param {{ opaque?: boolean }} [options] opaque: no alpha channel (iOS rounds the corners itself)
 * @returns {Promise<Buffer>}
 */
export async function renderPng(svg, { opaque = false } = {}) {
  let image = sharp(Buffer.from(svg), { density: 72 });
  if (opaque) image = image.removeAlpha();
  return image.png({ compressionLevel: 9 }).toBuffer();
}

/**
 * A Windows icon whose entries are PNG files. Header (6 bytes), one directory
 * entry per image (16 bytes), then the PNG payloads.
 *
 * @param {{ size: number, data: Buffer }[]} images square images
 */
export function packIco(images) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type: icon
  header.writeUInt16LE(images.length, 4);

  let offset = 6 + 16 * images.length;
  const directory = images.map(({ size, data }) => {
    const entry = Buffer.alloc(16);
    entry.writeUInt8(size >= 256 ? 0 : size, 0); // width; 0 means 256
    entry.writeUInt8(size >= 256 ? 0 : size, 1); // height
    entry.writeUInt8(0, 2); // palette colours: none
    entry.writeUInt8(0, 3); // reserved
    entry.writeUInt16LE(1, 4); // colour planes
    entry.writeUInt16LE(32, 6); // bits per pixel
    entry.writeUInt32LE(data.length, 8);
    entry.writeUInt32LE(offset, 12);
    offset += data.length;
    return entry;
  });
  return Buffer.concat([header, ...directory, ...images.map((image) => image.data)]);
}

/**
 * Reads an icon file's directory.
 *
 * @param {Buffer} file
 * @returns {{ type: number, entries: { width: number, height: number, bitCount: number, data: Buffer }[] }}
 */
export function parseIco(file) {
  if (file.length < 6) throw new Error("not an ICO file: shorter than its header");
  const type = file.readUInt16LE(2);
  const count = file.readUInt16LE(4);
  if (file.readUInt16LE(0) !== 0 || type !== 1) throw new Error("not an ICO file: bad header");
  const entries = [];
  for (let i = 0; i < count; i += 1) {
    const at = 6 + 16 * i;
    if (at + 16 > file.length) throw new Error("not an ICO file: directory runs past the end");
    const bytes = file.readUInt32LE(at + 8);
    const offset = file.readUInt32LE(at + 12);
    if (offset + bytes > file.length) throw new Error(`ICO entry ${i} runs past the end of the file`);
    entries.push({
      width: file.readUInt8(at) || 256,
      height: file.readUInt8(at + 1) || 256,
      bitCount: file.readUInt16LE(at + 6),
      data: file.subarray(offset, offset + bytes),
    });
  }
  return { type, entries };
}

/**
 * Compares two images by decoded pixels.
 *
 * @param {Buffer} expected
 * @param {Buffer} actual
 * @returns {Promise<string | null>} null when they match, otherwise why not
 */
export async function diffImages(expected, actual) {
  const [a, b] = await Promise.all(
    [expected, actual].map(async (file) => {
      const { data, info } = await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
      const { hasAlpha } = await sharp(file).metadata();
      return { data, info, hasAlpha };
    }),
  );
  if (a.info.width !== b.info.width || a.info.height !== b.info.height) {
    return `size is ${b.info.width}×${b.info.height}, expected ${a.info.width}×${a.info.height}`;
  }
  if (a.hasAlpha !== b.hasAlpha) return a.hasAlpha ? "has no alpha channel, expected one" : "has an alpha channel, expected none";
  let max = 0;
  for (let i = 0; i < a.data.length; i += 1) max = Math.max(max, Math.abs(a.data[i] - b.data[i]));
  return max > PIXEL_TOLERANCE ? `pixels differ by up to ${max} (limit ${PIXEL_TOLERANCE})` : null;
}

// ─── Outputs ────────────────────────────────────────────────────────────

/** A rounded tile for a raster icon. Raster tiles up to SNAP_MAX are pixel-snapped. */
function rasterTile({ canvas, tile = canvas, ...rest }) {
  const rules = tileRules(tile);
  return {
    canvas,
    tile,
    radius: rules.radiusFraction * tile,
    widthFraction: rules.widthFraction,
    snap: tile <= SNAP_MAX,
    ...rest,
  };
}

const FAVICON_SIZES = [16, 32, 48];

/**
 * Every file the script writes, as paths from the repo root. `render` gives
 * the file's content: a string for SVG, a Buffer otherwise.
 *
 * @type {{ path: string, kind: "svg" | "png" | "ico", render: () => string | Buffer | Promise<Buffer> }[]}
 */
export const OUTPUTS = [
  { path: "hypher-web/public/brand/hypher-glyph.svg", kind: "svg", render: () => glyphSvg() },
  {
    // The master: full bleed, no rounding. Platforms mask it.
    path: "hypher-web/public/brand/hypher-app-icon.svg",
    kind: "svg",
    render: () => tileSvg({ canvas: 1024, widthFraction: tileRules(1024).widthFraction }),
  },
  {
    path: "hypher-web/src/app/icon.svg",
    kind: "svg",
    render: () => tileSvg({ canvas: 32, radius: tileRules(32).radiusFraction * 32, widthFraction: tileRules(32).widthFraction }),
  },
  {
    path: "hypher-web/src/app/favicon.ico",
    kind: "ico",
    render: async () =>
      packIco(
        await Promise.all(
          FAVICON_SIZES.map(async (size) => ({ size, data: await renderPng(tileSvg(rasterTile({ canvas: size }))) })),
        ),
      ),
  },
  {
    // Full bleed and opaque: iOS rounds the corners itself and turns transparency black.
    path: "hypher-web/src/app/apple-icon.png",
    kind: "png",
    render: () => renderPng(tileSvg({ canvas: 180, widthFraction: tileRules(180).widthFraction }), { opaque: true }),
  },
  ...[192, 512].map((size) => ({
    path: `hypher-web/public/brand/app-icon-${size}.png`,
    kind: /** @type {const} */ ("png"),
    render: () => renderPng(tileSvg(rasterTile({ canvas: size }))),
  })),
  {
    path: "hypher-web/public/brand/app-icon-maskable-512.png",
    kind: "png",
    render: () => renderPng(tileSvg({ canvas: 512, widthFraction: MASKABLE_WIDTH_FRACTION }), { opaque: true }),
  },
  ...FAVICON_SIZES.map((size) => ({
    path: `extensions/chrome/icons/${size}.png`,
    kind: /** @type {const} */ ("png"),
    render: () => renderPng(tileSvg(rasterTile({ canvas: size }))),
  })),
  {
    // Chrome's guideline: a 96px tile with 16px of transparent margin.
    path: "extensions/chrome/icons/128.png",
    kind: "png",
    render: () => renderPng(tileSvg(rasterTile({ canvas: 128, tile: 96 }))),
  },
  {
    // Keeps the logo's existing corner radius, 28 of 128.
    path: "extensions/cursor/assets/logo.svg",
    kind: "svg",
    render: () => tileSvg({ canvas: 128, radius: 28, widthFraction: tileRules(128).widthFraction, cursor: true }),
  },
];

/** @returns {Promise<{ path: string, kind: "svg" | "png" | "ico", content: string | Buffer }[]>} */
export async function generateOutputs() {
  return Promise.all(OUTPUTS.map(async ({ path: file, kind, render }) => ({ path: file, kind, content: await render() })));
}

/**
 * Writes the outputs under `root`. Files whose bytes already match are left alone.
 *
 * @param {string} root
 * @param {Awaited<ReturnType<typeof generateOutputs>>} outputs
 * @returns {{ written: string[], unchanged: string[] }}
 */
export function writeOutputs(root, outputs) {
  const written = [];
  const unchanged = [];
  for (const { path: file, content } of outputs) {
    const target = path.join(root, file);
    const bytes = typeof content === "string" ? Buffer.from(content) : content;
    if (existsSync(target) && readFileSync(target).equals(bytes)) {
      unchanged.push(file);
      continue;
    }
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, bytes);
    written.push(file);
  }
  return { written, unchanged };
}

/**
 * Why a file on disk differs from its regenerated content, or null.
 * SVG: exact text. PNG: decoded pixels. ICO: the same directory, each image by pixels.
 */
async function differences(kind, expected, actual) {
  if (kind === "svg") return actual.toString("utf8") === expected ? null : "text differs";
  if (kind === "png") return diffImages(expected, actual);
  let want;
  let got;
  try {
    want = parseIco(expected).entries;
    got = parseIco(actual).entries;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  const sizes = (entries) => entries.map((e) => `${e.width}×${e.height}`).join(", ");
  if (sizes(want) !== sizes(got)) return `holds ${sizes(got) || "no images"}, expected ${sizes(want)}`;
  for (let i = 0; i < want.length; i += 1) {
    const why = await diffImages(want[i].data, got[i].data);
    if (why) return `${want[i].width}px image: ${why}`;
  }
  return null;
}

/**
 * Regenerates in memory and compares with the files under `root`.
 *
 * @param {string} root
 * @param {Awaited<ReturnType<typeof generateOutputs>>} [outputs]
 * @returns {Promise<string[]>} one line per file that is missing or differs; empty when all match
 */
export async function checkOutputs(root, outputs) {
  const expected = outputs ?? (await generateOutputs());
  const problems = [];
  for (const { path: file, kind, content } of expected) {
    const target = path.join(root, file);
    if (!existsSync(target)) {
      problems.push(`${file}: missing`);
      continue;
    }
    let why;
    try {
      why = await differences(kind, content, readFileSync(target));
    } catch (error) {
      why = `cannot be read as ${kind}: ${error instanceof Error ? error.message : error}`;
    }
    if (why) problems.push(`${file}: ${why}`);
  }
  return problems;
}

// ─── CLI ────────────────────────────────────────────────────────────────

const DEFAULT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const USAGE = "Usage: node tools/brand/build-app-icons.mjs [--check] [--root <dir>]";

/** @param {string[]} argv */
export function parseArgs(argv) {
  const options = { check: false, root: DEFAULT_ROOT, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (flag === "--check") options.check = true;
    else if (flag === "--help" || flag === "-h") options.help = true;
    else if (flag === "--root") {
      const value = argv[i + 1];
      if (!value || value.startsWith("--")) throw new Error("Missing value for --root");
      i += 1;
      options.root = path.resolve(value);
    } else throw new Error(`Unexpected argument: ${flag}`);
  }
  return options;
}

/**
 * Runs the CLI. Returns the exit code instead of exiting, so tests can call it.
 *
 * @param {string[]} argv
 * @param {{ log?: (line: string) => void, error?: (line: string) => void }} [io]
 */
export async function main(argv, io = {}) {
  const log = io.log ?? console.log;
  const error = io.error ?? console.error;
  let options;
  try {
    options = parseArgs(argv);
  } catch (err) {
    error(`${err instanceof Error ? err.message : err}\n${USAGE}`);
    return 2;
  }
  if (options.help) {
    log(USAGE);
    return 0;
  }

  const outputs = await generateOutputs();
  if (options.check) {
    const problems = await checkOutputs(options.root, outputs);
    if (problems.length) {
      error(`${problems.length} app ${problems.length === 1 ? "icon is" : "icons are"} out of date. Run \`npm run app-icons\`.`);
      for (const line of problems) error(`  ${line}`);
      return 1;
    }
    log(`App icons OK: ${outputs.length} files match the geometry.`);
    return 0;
  }

  const { written, unchanged } = writeOutputs(options.root, outputs);
  log(`App icons: wrote ${written.length}, ${unchanged.length} unchanged.`);
  for (const file of written) log(`  ${file}`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2));
}
